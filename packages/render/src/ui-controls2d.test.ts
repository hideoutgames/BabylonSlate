import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, parseUIControl2DProperties, walkOverlayPointerHits } from "@haptic/core";
import { UIControls2DInput, type SceneLayerControlEvent } from "./ui-controls2d-input";
import { createUIControl2DMesh, refreshUIControl2DMaterials, uiControl2DMesh } from "./ui-controls2d-mesh";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { SNAPSHOT_FLAG_VISIBLE } from "@haptic/bridge";
import { applyAssignMesh, applySnapshotToScene, applyUIControl2DCommand, createSnapshotSceneBinding, type AssignMeshCommand } from "./snapshot-apply";
import { actorVisualFingerprint, applySceneToBabylonScene } from "./scene-loader";
import type { MeshAssetContext } from "./mesh-assets";
import type { TextureResources } from "./resource-cache";
import { layerCanvas } from "./scene-layer-canvas-fixtures";
import { isUnlitMaterial } from "./unlit-material";
import { unlitBinding } from "./unlit-material-blocks";
import { text2DMeshLayout } from "./text2d-mesh";
import { OverlayLayoutRenderer, overlayClipOf } from "./overlay-layout-render";

describe("SceneLayer controls", () => {
  const engines: NullEngine[] = [];
  afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

  function setup(classId = "2DSliderComponent", properties: Record<string, unknown> = {}) {
    const engine = new NullEngine({ renderWidth: 800, renderHeight: 450, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 });
    engines.push(engine);
    const compositor = new SceneLayerCompositor({ engine });
    const layer = compositor.create({ type: "sceneLayerCreate", layerId: "controls", assetGuid: "controls", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    const binding = createSnapshotSceneBinding();
    binding.liveSlots.add(1);
    const command: AssignMeshCommand = {
      type: "assignMesh", slotId: 1, actorGuid: "control-actor", sceneLayerId: "controls", meshKind: "2dcontrol", meshAssetGuid: null, hitTest: "block",
      parts: [{ componentId: "control", meshKind: "2dcontrol", meshAssetGuid: null, parentId: null,
        position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
        uiControl: { classId, properties: parseUIControl2DProperties(classId, { width: 4, height: 1, min: 0, max: 10, step: 1, ...properties }) } }],
    };
    applyAssignMesh(layer.scene, binding, command);
    const root = binding.meshes.get(1)!;
    const visual = uiControl2DMesh(root.getChildMeshes().find(child => uiControl2DMesh(child))!)!;
    const events: SceneLayerControlEvent[] = [];
    const input = new UIControls2DInput(() => compositor.layers(), () => ({ width: 800, height: 450 }), event => events.push(event));
    const hits = (x = 400, y = 225) => walkOverlayPointerHits(compositor.pickHits(x, y)).targets;
    const key = (key: string, shiftKey = false, repeat = false) => input.keyDown({ key, shiftKey, repeat, preventDefault() {}, stopPropagation() {} });
    return { layer, compositor, binding, command, root, visual, input, hits, events, key };
  }

  it("picks the component, snaps drag values through transformed local coordinates and commits once", () => {
    const { root, visual, input, hits, events } = setup();
    root.scaling.set(2, 2, 1); root.rotation.z = Math.PI / 2;
    expect(input.down(1, hits(), 400, 225)).toBe(true);
    input.move(1, 400, 175); // world +2 Y -> local +1 X; 75% rounds to 8.
    expect(visual.properties.value).toBe(8);
    expect(visual.surfaces.find(part => part.role === "thumb")!.mesh.position.x).toBeCloseTo(1.08); // The thumb is 0.4 of the track's 4, so its center travels 3.6.
    input.move(1, 400, -500);
    input.release(1);
    expect(events.filter(event => event.action === "commit")).toEqual([
      { layerId: "controls", actorGuid: "control-actor", componentId: "control", action: "commit", value: 10, serial: expect.any(Number) },
    ]);
  });

  it("keeps the focus where the player put it last while the simulation still answers the press before", () => {
    const { layer, binding, command, visual: first, input, events } = setup("2DCheckboxComponent");
    binding.liveSlots.add(2);
    applyAssignMesh(layer.scene, binding, { ...command, slotId: 2, actorGuid: "second-actor", parts: [{ ...command.parts![0]!, componentId: "second" }] });
    const second = uiControl2DMesh(binding.meshes.get(2)!.getChildMeshes().find(child => uiControl2DMesh(child))!)!;
    const press = (visual: typeof first, actorGuid: string, componentId: string) => {
      input.down(1, [{ layerId: "controls", actorGuid, componentId, controlMeshName: visual.mesh.name } as never], 400, 225); input.release(1, true);
    };
    press(first, "control-actor", "control"); press(second, "second-actor", "second");
    const left = events.find(event => event.action === "blur")!;
    expect([left.componentId, first.focused, second.focused]).toEqual(["control", false, true]);
    // The simulation goes through both presses in turn.
    input.syncFocus(first.mesh, true); input.syncFocus(first.mesh, false); input.syncValue(first.mesh, left.serial);
    expect([first.focused, second.focused]).toEqual([false, true]);
    // What a graph asks for after that counts.
    input.syncFocus(first.mesh, true);
    expect([first.focused, second.focused]).toEqual([true, false]);
  });

  it.each([
    ["2DNumericInputComponent", { value: 0 }, "value"], ["2DSliderComponent", { value: 0 }, "value"], ["2DDropdownComponent", { options: ["a", "b", "c", "d"], selectedIndex: 0 }, "selectedIndex"],
  ] as const)("keeps every step of quick arrow presses on a %s while the simulation's answers to earlier ones arrive", (classId, start, shown) => {
    const { visual, input, hits, events, key } = setup(classId, start);
    input.down(1, hits(380), 380, 225); input.release(1);
    if (visual.expanded) { input.down(1, hits(380), 380, 225); input.release(1); }
    const say = (value: number, answers?: number) => {
      visual.update({ classId, properties: { ...visual.properties, [shown]: value } });
      input.syncValue(visual.mesh, answers);
    };
    say(0, events.filter(event => event.value !== undefined).at(-1)?.serial);
    events.length = 0;
    const value = () => visual.properties[shown];
    key("ArrowRight"); key("ArrowRight");
    const sent = events.filter(event => event.action === "commit").map(event => event.serial!);
    // The answer to the first press, and what the simulation sent with it, are older than the second.
    say(1); say(1, sent[0]);
    expect(value()).toBe(2);
    key("ArrowRight");
    expect([value(), events.at(-1)!.value]).toEqual([3, 3]);
    // Once it has heard everything its word counts: a graph took the last step back.
    say(2, events.at(-1)!.serial);
    expect(value()).toBe(2);
    say(1);
    expect(value()).toBe(1);
  });

  it("drags through a moved, turned and zoomed layer camera", () => {
    const { compositor, visual, input, hits } = setup();
    // 50 px per unit; turned 90° counter-clockwise, the slider centre is 1 unit right of the view centre.
    compositor.setCamera("controls", { x: 0, y: -1, rotation: 90, zoom: 2 });
    expect(input.down(1, hits(450, 225), 450, 225)).toBe(true);
    input.move(1, 450, 250); // half a unit down the view: layer +X, 62.5% of the track.
    expect(visual.properties.value).toBe(6);
  });

  it.each(["2DSliderComponent", "2DRangeSliderComponent"].flatMap((classId) => ["horizontal", "vertical"].map((orientation) => ({ classId, orientation }))))(
    "keeps the thumbs of a $orientation $classId inside the track, and drags to both ends", ({ classId, orientation }) => {
    const vertical = orientation === "vertical";
    const { visual, input, hits } = setup(classId, { orientation, value: 0, lowerValue: 0, upperValue: 10, ...(vertical ? { width: 1, height: 4 } : {}) });
    const reach = () => visual.surfaces.filter((part) => part.role === "thumb" && part.mesh.isEnabled())
      .map(({ mesh }) => vertical ? Math.abs(mesh.position.y) + mesh.scaling.y / 2 : Math.abs(mesh.position.x) + mesh.scaling.x / 2);
    for (const past of [500, -500]) {
      for (const edge of reach()) expect(edge).toBeCloseTo(2);
      input.down(1, hits(), 400, 225);
      input.move(1, vertical ? 400 : 400 + past, vertical ? 225 - past : 225); input.release(1);
    }
    expect(visual.properties[classId === "2DSliderComponent" ? "value" : "lowerValue"]).toBe(0);
    for (const edge of reach()) expect(edge).toBeCloseTo(2);
  });

  it("retains capture across runtime state updates, rejects second-finger stealing and cancels hidden controls", () => {
    const { binding, visual, root, input, hits, events } = setup();
    input.down(1, hits(), 400, 225);
    applyUIControl2DCommand(binding, { type: "setUIControl2D", slotId: 1, componentId: "control",
      uiControl: { classId: "2DSliderComponent", properties: { ...visual.properties, max: 20, value: 8 } } });
    expect(input.down(2, hits(), 400, 225)).toBe(true);
    input.move(2, 800, 225); input.release(2);
    expect(visual.properties.value).toBe(8);
    input.move(1, 425, 225);
    expect(visual.properties.value).toBe(16);
    root.setEnabled(false); input.refresh();
    expect(input.owns(1)).toBe(false);
    expect(events.some(event => event.action === "commit")).toBe(false);
  });

  it.each([
    ["2DNumericInputComponent", { value: 3 }, { value: 42 }],
    ["2DDropdownComponent", { options: ["Low", "High"], selectedIndex: 0 }, { options: ["Low", "High"], selectedIndex: 1 }],
    ["2DTextInputComponent", { text: "" }, { text: "Player One" }],
  ])("keeps a hidden %s hidden when a script sets its value", (classId, before, after) => {
    const { layer, binding } = setup(classId, before);
    const show = (frameId: number, flags: number) => applySnapshotToScene(layer.scene, binding, { frameId, tickIndex: frameId, actorCount: 1,
      actors: [{ slotId: 1, flags, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }] });
    const labels = () => layer.scene.meshes.filter((mesh) => mesh.name.includes(":label") && mesh.isVisible && mesh.isEnabled() && mesh.getTotalVertices() > 0).length;
    show(1, 0);
    applyUIControl2DCommand(binding, { type: "setUIControl2D", slotId: 1, componentId: "control",
      uiControl: { classId, properties: parseUIControl2DProperties(classId, { width: 4, height: 1, ...after }) } });
    show(2, 0);
    expect(labels()).toBe(0);
    show(3, SNAPSHOT_FLAG_VISIBLE);
    expect(labels()).toBeGreaterThan(0);
  });

  it("keeps range thumbs ordered and lets keyboard adjustments target the upper thumb with Shift", () => {
    const { input, visual, hits, key } = setup("2DRangeSliderComponent", { lowerValue: 2, upperValue: 7 });
    input.down(1, hits(375, 225), 375, 225);
    input.move(1, 600, 225); input.release(1);
    expect([visual.properties.lowerValue, visual.properties.upperValue]).toEqual([7, 7]);
    key("ArrowRight", true);
    expect([visual.properties.lowerValue, visual.properties.upperValue]).toEqual([7, 8]);
  });

  it.each([
    { value: 0, start: 350, move: 425, expected: [0, 8] },
    { value: 10, start: 450, move: 375, expected: [2, 10] },
    { value: 5, start: 400, move: 375, expected: [2, 5] },
  ])("expands coincident range handles at $value in the first drag direction", ({ value, start, move, expected }) => {
    const { input, visual, hits } = setup("2DRangeSliderComponent", { lowerValue: value, upperValue: value });
    input.down(1, hits(), start, 225);
    expect([visual.properties.lowerValue, visual.properties.upperValue]).toEqual([value, value]);
    input.move(1, move, 225); input.release(1);
    expect([visual.properties.lowerValue, visual.properties.upperValue]).toEqual(expected);
  });

  it("withholds keyboard edits while Tab awaits an authoritative eligible focus target", () => {
    const { compositor, visual } = setup("2DSliderComponent", { value: 3 });
    const requests: boolean[] = [];
    const changes: SceneLayerControlEvent[] = [];
    const input = new UIControls2DInput(() => compositor.layers(), () => ({ width: 800, height: 450 }), event => changes.push(event), undefined, reverse => requests.push(reverse));
    const key = (key: string, shiftKey = false) => input.keyDown({ key, shiftKey, preventDefault() {}, stopPropagation() {} });
    input.syncFocus(visual.mesh, true);
    expect(key("Tab", true)).toBe(true);
    expect(requests).toEqual([true]);
    expect(key("ArrowRight")).toBe(false);
    expect(visual.properties.value).toBe(3);
    expect(changes).toEqual([]);
    input.syncFocus(visual.mesh, true);
    key("ArrowRight");
    expect(visual.properties.value).toBe(4);
  });

  it.each(["2DCheckboxComponent", "2DToggleComponent", "2DRadioButtonComponent"])("changes %s once without a second activation request", classId => {
    const { input, visual, hits, events, key } = setup(classId);
    input.down(1, hits(), 400, 225); input.release(1);
    expect(visual.properties.checked).toBe(true);
    expect(events.filter(event => event.action === "change")).toHaveLength(1);
    expect(events.some(event => event.action === "activate")).toBe(false);
    key(" ");
    expect(visual.properties.checked).toBe(classId === "2DRadioButtonComponent");
  });

  it.each(["2DCheckboxComponent", "2DToggleComponent", "2DRadioButtonComponent", "2DDropdownComponent", "2DSliderComponent"])("acts once on a held Space or Enter on a focused %s, and repeats a held arrow on values", classId => {
    const { input, visual, events, key } = setup(classId, { options: ["a", "b", "c"], selectedIndex: 0, value: 3 });
    input.syncFocus(visual.mesh, true);
    const hold = (name: string) => { events.length = 0; key(name); expect([key(name, false, true), key(name, false, true)]).toEqual([true, true]); return events.map(event => event.action); };
    const once = [...{ "2DDropdownComponent": ["expand"], "2DSliderComponent": [] }[classId] ?? ["change", "commit"], "activate"];
    expect(hold("Enter")).toEqual(once);
    if (classId === "2DDropdownComponent") { hold("ArrowDown"); expect(visual.properties.selectedIndex).toBe(2); }
    if (classId === "2DSliderComponent") { hold("ArrowRight"); expect(visual.properties.value).toBe(6); }
    if (once.length === 3) expect(visual.properties.checked).toBe(true);
  });

  it("keeps a Toggle's knob inside a Toggle that is taller than wide", () => {
    const { visual } = setup("2DToggleComponent", { width: 0.4 });
    const [track, thumb] = ["track", "thumb"].map((role) => visual.surfaces.find((part) => part.role === role)!.mesh);
    expect(thumb!.scaling.x).toBeLessThan(track!.scaling.x);
    expect(thumb!.scaling.y).toBe(thumb!.scaling.x);
  });

  it("keeps a Toggle's knob as far from the end of its track when a slot stretches it", () => {
    const gap = (width: number, checked: boolean) => {
      const { visual } = setup("2DToggleComponent", { width, checked });
      const [track, thumb] = ["track", "thumb"].map((role) => visual.surfaces.find((part) => part.role === role)!.mesh);
      expect(Math.sign(thumb!.position.x)).toBe(checked ? 1 : -1);
      return track!.scaling.x / 2 - Math.abs(thumb!.position.x) - thumb!.scaling.x / 2;
    };
    // 2:1 is the size a new Toggle has.
    const own = gap(2, false);
    expect(own).toBeCloseTo(0.175);
    expect([gap(10, false), gap(10, true), gap(2, true)].map((value) => value.toFixed(5))).toEqual(Array(3).fill(own.toFixed(5)));
  });

  it("opens native dropdown rows, picks their component and selects the clicked option", () => {
    const { input, visual, hits, events } = setup("2DDropdownComponent", { options: ["First", "Second", "Third"] });
    input.down(1, hits(), 400, 225); input.release(1);
    expect(visual.expanded).toBe(true);
    const optionHits = hits(400, 275); // second row, two layer units below the root.
    expect(optionHits[0]).toMatchObject({ componentId: "control", controlMeshName: visual.mesh.name });
    input.down(2, optionHits, 400, 275); input.release(2);
    expect(visual.properties.selectedIndex).toBe(1);
    expect(visual.expanded).toBe(false);
    expect(events.filter(event => event.action === "change").at(-1)?.value).toBe(1);
  });

  describe("a Dropdown's list with too little room", () => {
    const options = ["a", "b", "c", "d", "e", "f"];
    /** A Dropdown `y` units above the middle of a view 18 high, whose rows are 1 high, with its list open. */
    const opened = (y: number, extra: Record<string, unknown> = {}) => {
      const set = setup("2DDropdownComponent", { options, ...extra });
      set.visual.mesh.position.y = y;
      const at = (row: number) => 225 - (y + row) * 25;
      const tap = (row: number, pointer: number) => { set.input.down(pointer, set.hits(400, at(row)), 400, at(row)); set.input.release(pointer); };
      const rows = () => set.visual.mesh.getChildMeshes().flatMap((mesh) => {
        const index = /:option:(\d+)$/.exec(mesh.name)?.[1];
        return index && mesh.isEnabled() ? [[options[Number(index)], Math.round(mesh.position.y)] as const] : [];
      });
      tap(0, 1);
      return { ...set, at, tap, rows };
    };

    it("opens below where it fits, and above in the same order where only that has room", () => {
      expect(opened(0).rows()).toEqual([["a", -1], ["b", -2], ["c", -3], ["d", -4], ["e", -5], ["f", -6]]);
      const { rows, tap, visual } = opened(-6);
      expect(rows()).toEqual([["a", 6], ["b", 5], ["c", 4], ["d", 3], ["e", 2], ["f", 1]]);
      tap(4, 2);
      expect([visual.properties.selectedIndex, visual.expanded]).toEqual([2, false]);
    });

    it("shows as many rows as fit where neither side has room for all, and scrolls to the others by wheel, by drag and to the one selected by key", () => {
      const { rows, tap, input, hits, at, key, visual } = opened(0.5, { height: 3 });
      // Two rows of 3 fit above and below; it opens below.
      const shown = () => rows().map(([option]) => option);
      expect(shown()).toEqual(["a", "b"]);
      expect(input.scrollList(400, at(-3), 75, () => hits(400, at(-3))[0])).toBe(true);
      expect(shown()).toEqual(["b", "c"]);
      expect(input.scrollList(400, at(0), 75, () => hits(400, at(0))[0])).toBe(false);
      input.down(2, hits(400, at(-3)), 400, at(-3)); input.move(2, 400, at(0.5)); input.release(2, false, 400, at(0.5));
      expect([shown(), visual.expanded, visual.properties.selectedIndex]).toEqual([["c", "d"], true, 0]);
      input.syncFocus(visual.mesh, true);
      key("End");
      expect(shown()).toEqual(["e", "f"]);
      key("ArrowUp"); key("ArrowUp");
      expect([shown(), visual.properties.selectedIndex]).toEqual([["d", "e"], 3]);
      tap(-6, 3);
      expect([visual.properties.selectedIndex, visual.expanded]).toEqual([4, false]);
    });

    it("draws and takes taps outside a Scroll Box or Clip that cuts its control", () => {
      const { layer, hits, input, visual } = setup("2DDropdownComponent", { options });
      const layouts = new OverlayLayoutRenderer(() => layer.scene);
      layouts.apply({ type: "sceneLayerLayout", layerId: "controls", entries: [{ actorId: "control-actor", componentId: "control", slotId: 1, rect: { x: 0, y: 0, width: 4, height: 1 }, clip: { x: 0, y: 0, width: 6, height: 2 }, scrollAncestors: [] }] });
      input.down(1, hits(), 400, 225); input.release(1);
      layer.scene.onBeforeRenderObservable.notifyObservers(layer.scene);
      expect(hits(400, 300)).toHaveLength(1);
      const third = visual.mesh.getChildMeshes().find((mesh) => mesh.name.endsWith(":option:2"))!;
      expect([overlayClipOf(third), overlayClipOf(visual.mesh)]).toEqual([null, { x: 0, y: 0, width: 6, height: 2 }]);
      layouts.dispose();
    });
  });

  it("cuts a long Dropdown option, and the one selected, to one line with an ellipsis inside the control", () => {
    const long = "A Very Long Option Name That Will Not Fit In The Control";
    const { input, visual, hits } = setup("2DDropdownComponent", { width: 200, options: ["Low", long], selectedIndex: 1 });
    input.down(1, hits(), 400, 225); input.release(1);
    const texts = visual.mesh.getScene().meshes.flatMap((mesh) => {
      const layout = text2DMeshLayout(mesh as Mesh);
      return layout ? [{ text: layout.items.flatMap((item) => (item.kind === "glyph" ? [item.ch] : [])).join(""), lines: layout.lines.length, width: layout.width }] : [];
    });
    const cut = texts.filter(({ text }) => text.startsWith("A"));
    expect(cut).toHaveLength(2);
    for (const { text, lines, width } of cut) {
      expect(text).toMatch(/^A V.*…$/);
      expect(lines).toBe(1);
      expect(width).toBeLessThanOrEqual(200);
    }
    expect(texts.some(({ text }) => text === "Low")).toBe(true);
  });

  it.each([
    ["2DSliderComponent", { value: 3 }, "value", { ArrowRight: 4, ArrowLeft: 2, ArrowUp: null, ArrowDown: null }],
    ["2DSliderComponent", { value: 3, orientation: "vertical" }, "value", { ArrowRight: null, ArrowLeft: null, ArrowUp: 4, ArrowDown: 2 }],
    ["2DRangeSliderComponent", { lowerValue: 3, upperValue: 7 }, "lowerValue", { ArrowRight: 4, ArrowLeft: 2, ArrowUp: null, ArrowDown: null }],
    ["2DNumericInputComponent", { value: 3 }, "value", { ArrowRight: 4, ArrowLeft: 2, ArrowUp: null, ArrowDown: null }],
    ["2DDropdownComponent", { options: ["a", "b", "c"], selectedIndex: 1 }, "selectedIndex", { ArrowRight: 2, ArrowLeft: 0, ArrowUp: null, ArrowDown: null }],
  ] as const)("steps a focused %s with %o along its axis and leaves the arrows across it to focus navigation", (classId, properties, field, expected) => {
    for (const [arrow, value] of Object.entries(expected)) {
      const { visual, input, key } = setup(classId, properties);
      input.syncFocus(visual.mesh, true);
      expect([arrow, key(arrow), visual.properties[field]]).toEqual([arrow, value !== null, value ?? (properties as Record<string, unknown>)[field]]);
    }
  });

  it("marks the selected option's row in an open Dropdown, and follows the selection", () => {
    const { visual } = setup("2DDropdownComponent", { height: 60, options: ["a", "b", "c"], selectedIndex: 1 });
    const mark = visual.mesh.getChildMeshes().find((child) => child.name.endsWith(":selected-option"))!;
    const row = (index: number) => visual.mesh.getChildMeshes().find((child) => child.name.endsWith(`:option:${index}`))!;
    expect(mark.isEnabled()).toBe(false);
    visual.setExpanded(true);
    expect(mark.isEnabled()).toBe(true);
    expect(mark.position.y).toBe(row(1).position.y);
    // Over the row's own look, whatever Material it has, and under its text.
    const text = visual.mesh.getChildMeshes().filter((child) => child.name.includes("option-label:1:glyphs"));
    expect(text.length).toBeGreaterThan(0);
    expect(mark.alphaIndex).toBeGreaterThan(row(1).alphaIndex);
    for (const glyphs of text) expect(glyphs.alphaIndex).toBeGreaterThan(mark.alphaIndex);
    visual.update({ classId: "2DDropdownComponent", properties: { ...visual.properties, selectedIndex: 2 } });
    expect(mark.position.y).toBe(row(2).position.y);
    visual.update({ classId: "2DDropdownComponent", properties: { ...visual.properties, selectedIndex: -1 } });
    expect(mark.isEnabled()).toBe(false);
  });

  it("shows just the parts and labels each state draws, whatever the control showed before", () => {
    const { visual } = setup("2DSliderComponent", { value: 5 });
    const shown = () => visual.mesh.getChildMeshes(true).filter((child) => child.isEnabled(false)).map((child) => child.name.slice(visual.mesh.name.length + 1)).sort();
    const state = (classId: string, properties: Record<string, unknown> = {}) => {
      visual.update({ classId, properties: { width: 4, height: 1, min: 0, max: 10, options: ["a", "b"], ...properties } });
      return shown();
    };
    expect(shown()).toEqual(["fill", "thumb", "track"]);
    expect(state("2DRangeSliderComponent", { lowerValue: 2, upperValue: 8 })).toEqual(["fill", "thumb", "track", "upper-thumb"]);
    expect(state("2DProgressBarComponent", { value: 0 })).toEqual(["track"]);
    expect(state("2DCheckboxComponent", { checked: true })).toEqual(["indicator"]);
    expect(state("2DCheckboxComponent", { checked: false })).toEqual([]);
    expect(state("2DNumericInputComponent", { value: 3 })).toEqual(["decrement", "increment", "label"]);
    visual.setFocused(true);
    visual.setEditing("12", 2);
    expect(shown()).toEqual(["caret", "decrement", "increment", "label"]);
    visual.setEditing("12", 0, 2);
    expect(shown()).toEqual(["decrement", "increment", "label", "selection"]);
    visual.setEditing(null);
    expect(state("2DDropdownComponent", { selectedIndex: 1 })).toEqual(["arrow", "label"]);
    visual.setExpanded(true);
    const open = ["arrow", "label", "option-label:0", "option-label:1", "option:0", "option:1", "selected-option"];
    expect(shown()).toEqual(open);
    // The list stays open through another selection, and through one of none.
    expect(state("2DDropdownComponent", { selectedIndex: 0 })).toEqual(open);
    expect(state("2DDropdownComponent", { selectedIndex: -1 })).toEqual(open.slice(0, -1));
    visual.setExpanded(false);
    expect(shown()).toEqual(["arrow", "label"]);
    expect(state("2DToggleComponent", { checked: true })).toEqual(["fill", "thumb", "track"]);
  });

  it("walks an open Dropdown's list with Up and Down, stopping at its first and last option", () => {
    const { visual, input, key } = setup("2DDropdownComponent", { options: ["a", "b", "c"], selectedIndex: 0 });
    input.syncFocus(visual.mesh, true);
    key("Enter");
    const after = (arrow: string) => { expect(key(arrow)).toBe(true); return visual.properties.selectedIndex; };
    expect(["ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowUp", "ArrowUp"].map(after)).toEqual([1, 2, 2, 1, 1, 0, 0]);
  });

  it("tells the simulation when the player opens or closes a Dropdown's list, and follows it without an echo", () => {
    const { visual, input, key, events } = setup("2DDropdownComponent", { options: ["a", "b"], selectedIndex: 0 });
    input.syncFocus(visual.mesh, true);
    input.syncExpanded(visual.mesh, true);
    expect([visual.expanded, events]).toEqual([true, []]);
    input.syncExpanded(visual.mesh, false);
    expect([visual.expanded, events]).toEqual([false, []]);
    for (const press of ["Enter", "Escape", " ", " "]) key(press);
    expect(events.map(({ action }) => action)).toEqual(["expand", "activate", "collapse", "expand", "activate", "collapse", "activate"]);
  });

  it("reports that Escape closes something only while the focused Dropdown is open", () => {
    // Editor Play leaves every other Escape to the host, which stops Play.
    const { input, visual, key } = setup("2DDropdownComponent", { options: ["First", "Second"] });
    expect(input.escapeCloses()).toBe(false);
    input.syncFocus(visual.mesh, true);
    expect(input.escapeCloses()).toBe(false);
    key(" ");
    expect(visual.expanded).toBe(true);
    expect(input.escapeCloses()).toBe(true);
    key("Escape");
    expect(visual.expanded).toBe(false);
    expect(input.escapeCloses()).toBe(false);
  });

  it("does not optimistically edit read-only sliders or interact with disabled controls and progress meters", () => {
    const readonly = setup("2DSliderComponent", { readOnly: true, value: 3 });
    readonly.input.down(1, readonly.hits(), 400, 225); readonly.input.move(1, 800, 225); readonly.input.release(1);
    expect(readonly.visual.properties.value).toBe(3);
    expect(readonly.events.some(event => event.action === "change")).toBe(false);
    for (const { input, hits } of [setup("2DCheckboxComponent", { enabled: false }), setup("2DProgressBarComponent")]) {
      expect(input.down(1, hits(), 400, 225)).toBe(false);
    }
  });

  it("keeps taps from what is behind a disabled control, as a disabled 2D Button does, also after a script switches it off", () => {
    const { binding, visual, compositor } = setup("2DCheckboxComponent");
    const blocked = () => walkOverlayPointerHits(compositor.pickHits(400, 225)).blocked;
    expect(blocked()).toBe(true);
    applyUIControl2DCommand(binding, { type: "setUIControl2D", slotId: 1, componentId: "control", uiControl: { classId: visual.classId, properties: { ...visual.properties, enabled: false } } });
    expect(blocked()).toBe(true);
    expect(walkOverlayPointerHits(setup("2DCheckboxComponent", { enabled: false }).compositor.pickHits(400, 225)).blocked).toBe(true);
  });

  it("accepts graph focus without echoing navigation and edits numeric values through keyboard and spinner buttons", () => {
    const { visual, input, key, events, hits } = setup("2DNumericInputComponent", { value: 3 });
    input.syncFocus(visual.mesh, true);
    expect(visual.focused).toBe(true);
    expect(events).toEqual([]);
    key("ArrowRight");
    expect(visual.properties.value).toBe(4);
    input.down(1, hits(440, 220), 440, 220); input.release(1);
    expect(visual.properties.value).toBe(5);
    input.syncFocus(visual.mesh, false);
    expect(key("ArrowRight")).toBe(false);
    expect(events.some(event => event.action === "focus" || event.action === "blur")).toBe(false);
  });

  it("lets pointers pass a Not Hit-Testable control, its open list included, also after a script changes its value", () => {
    const { layer, binding, command, visual, hits } = setup("2DDropdownComponent", { options: ["a", "b"], selectedIndex: 0 });
    visual.setExpanded(true);
    expect([hits(), hits(400, 275)].map(({ length }) => length)).toEqual([1, 1]);
    applyAssignMesh(layer.scene, binding, { ...command, hitTest: "ignore", notHitTestable: true });
    applyUIControl2DCommand(binding, { type: "setUIControl2D", slotId: 1, componentId: "control", uiControl: { classId: visual.classId, properties: { ...visual.properties, selectedIndex: 1 } } });
    expect([hits(), hits(400, 275)].map(({ length }) => length)).toEqual([0, 0]);
    applyAssignMesh(layer.scene, binding, { ...command, hitTest: "block", notHitTestable: undefined });
    expect(hits()).toHaveLength(1);
  });

  it("works by pointer on a control the simulation gives no focus, which draws unfocused and leaves the keys to the game", () => {
    const { visual, input, key, events, hits } = setup("2DDropdownComponent", { options: ["a", "b"], selectedIndex: 0 });
    const tap = (y: number) => { input.down(1, hits(400, y), 400, y); input.refuseFocus(visual.mesh); input.release(1, false, 400, y); };
    tap(225);
    expect([visual.expanded, visual.focused, input.escapeCloses()]).toEqual([true, false, false]);
    expect([" ", "Enter", "ArrowDown", "Home", "Escape", "Tab"].map((name) => key(name))).toEqual([false, false, false, false, false, false]);
    tap(275);
    expect([visual.expanded, visual.properties.selectedIndex]).toEqual([false, 1]);
    // A press asks again, and draws no focus before the answer.
    input.down(2, [], 0, 0); input.syncValue(visual.mesh, events.at(-1)!.serial); events.length = 0;
    input.down(1, hits(), 400, 225);
    expect([events.map(({ action }) => action), visual.focused]).toEqual([["focus"], false]);
    input.syncFocus(visual.mesh, true);
    expect([visual.focused, key("ArrowLeft"), visual.properties.selectedIndex]).toEqual([true, true, 0]);
  });

  it("changes a value without swapping the Material a part draws, and draws the part plainly once that Material is gone", () => {
    const { layer } = setup();
    const own = Object.assign(new StandardMaterial("own", layer.scene), { metadata: { materialDomain: "ui" } });
    const assets = { resolveMaterial: (guid: string) => (guid === "material" ? own : null) } as MeshAssetContext;
    const bar = (value: number, trackMaterialGuid: string | null = "material") =>
      ({ classId: "2DProgressBarComponent", properties: { value, min: 0, max: 10, trackMaterialGuid, fillMaterialGuid: "material" } });
    const visual = uiControl2DMesh(createUIControl2DMesh(layer.scene, "bar", bar(2), assets))!;
    const part = (role: string) => visual.surfaces.find((surface) => surface.role === role)!.mesh;
    expect([part("track").material, part("fill").material]).toEqual([own, own]);
    const width = part("fill").scaling.x;
    let swaps = 0;
    for (const { mesh } of visual.surfaces) mesh.onMaterialChangedObservable.add(() => { swaps++; });
    visual.update(bar(8));
    expect(part("fill").scaling.x).toBeGreaterThan(width);
    expect(swaps).toBe(0);
    visual.update(bar(8, null));
    expect(isUnlitMaterial(part("track").material)).toBe(true);
    expect(part("fill").material).toBe(own);
  });

  it("draws the Disabled Material in place of a disabled control's background, on a square also where the control is round, in the view and in the editor", () => {
    const { layer } = setup();
    const own = (name: string) => Object.assign(new StandardMaterial(name, layer.scene), { metadata: { materialDomain: "ui" } });
    const materials = new Map(["gray", "normal"].map((name) => [name, own(name)]));
    const resolveMaterial = (guid: string) => materials.get(guid) ?? null;
    const radio = (enabled: boolean, properties: Record<string, unknown> = {}) => ({ classId: "2DRadioButtonComponent", properties: { enabled, disabledMaterialGuid: "gray", ...properties } });
    const visual = uiControl2DMesh(createUIControl2DMesh(layer.scene, "radio", radio(true), { resolveMaterial } as MeshAssetContext))!;
    const look = () => [visual.mesh.material?.name, visual.mesh.getTotalVertices() === 4];
    const plain = look();
    expect(plain[1]).toBe(false);
    visual.update(radio(false));
    expect(look()).toEqual(["gray", true]);
    visual.update(radio(true));
    expect(look()).toEqual(plain);
    visual.update(radio(false, { disabledMaterialGuid: null, backgroundMaterialGuid: "normal" }));
    expect(look()).toEqual(["normal", true]);

    const scene = createDefaultScene();
    scene.actors = [createActor("editor-control", "Checkbox", { classId: "SceneLayerActor", components: [{ id: "check", classId: "2DCheckboxComponent", properties: { enabled: false, disabledMaterialGuid: "gray" } }] })];
    applySceneToBabylonScene(layer.scene, scene, { resolveMaterial });
    expect(layer.scene.meshes.find((mesh) => mesh.name.includes("editor-control") && uiControl2DMesh(mesh))!.material).toBe(materials.get("gray"));
  });

  it("draws the Disabled Material of a control that is on in a 2D Button that is off, in the view and in the editor", () => {
    const { layer } = setup();
    const gray = Object.assign(new StandardMaterial("gray", layer.scene), { metadata: { materialDomain: "ui" } });
    const resolveMaterial = (guid: string) => (guid === "gray" ? gray : null);
    const check = { id: "check", classId: "2DCheckboxComponent", parentId: "box", properties: { disabledMaterialGuid: "gray" } };
    const visual = uiControl2DMesh(createUIControl2DMesh(layer.scene, "check", check, { resolveMaterial } as MeshAssetContext))!;
    const plain = visual.mesh.material;
    visual.setTurnedOff(true);
    expect([visual.enabled, visual.mesh.material]).toEqual([false, gray]);
    visual.update({ ...check, properties: { ...check.properties, checked: true } });
    expect(visual.mesh.material).toBe(gray);
    visual.setTurnedOff(false);
    expect([visual.enabled, visual.mesh.material === gray, visual.mesh.material?.name]).toEqual([true, false, plain?.name]);

    const actor = (enabled: boolean) => createActor("editor-menu", "Menu", { classId: "SceneLayerActor",
      components: [{ id: "button", classId: "2DButtonComponent", properties: { enabled } }, { id: "box", classId: "2DVerticalBoxComponent", parentId: "button", properties: {} }, check] });
    const drawn = (enabled: boolean) => {
      const scene = createDefaultScene();
      scene.actors = [actor(enabled)];
      applySceneToBabylonScene(layer.scene, scene, { resolveMaterial });
      return layer.scene.meshes.find((mesh) => mesh.name.includes("editor-menu") && uiControl2DMesh(mesh))!.material === gray;
    };
    expect([drawn(true), drawn(false)]).toEqual([false, true]);
    expect(actorVisualFingerprint(actor(true))).not.toBe(actorVisualFingerprint(actor(false)));
  });

  it("renders controls in the editor, refreshes borrowed per-part materials, and releases texture leases on disposal", () => {
    const { layer } = setup();
    const userInterface = (name: string, domain = "ui") => Object.assign(new StandardMaterial(name, layer.scene), { metadata: { materialDomain: domain } });
    const material = userInterface("authored");
    const nextMaterial = userInterface("reloaded");
    let selected = material;
    const resolveMaterial = () => selected;
    const scene = createDefaultScene();
    scene.actors = [createActor("editor-control", "Slider", { classId: "SceneLayerActor", components: [{ id: "slider", classId: "2DSliderComponent",
      properties: { thumbMaterialGuid: "material", width: 6, height: 1 } }] })];
    applySceneToBabylonScene(layer.scene, scene, { resolveMaterial });
    const mesh = layer.scene.meshes.find(candidate => candidate.name.includes("editor-control") && uiControl2DMesh(candidate))!;
    const visual = uiControl2DMesh(mesh)!;
    expect(visual.surfaces.find(part => part.role === "thumb")?.mesh.material).toBe(material);
    selected = nextMaterial; refreshUIControl2DMaterials(visual.mesh, { resolveMaterial });
    expect(visual.surfaces.find(part => part.role === "thumb")?.mesh.material).toBe(nextMaterial);
    // A Surface Material is not drawn: the thumb takes its own unlit look, as without a Material.
    const surface = userInterface("surface", "surface");
    selected = surface; refreshUIControl2DMaterials(visual.mesh, { resolveMaterial });
    const thumb = visual.surfaces.find(part => part.role === "thumb")!.mesh;
    expect(isUnlitMaterial(thumb.material)).toBe(true);
    expect(unlitBinding(thumb).color).toEqual([238 / 255, 238 / 255, 238 / 255]);
    selected = nextMaterial; refreshUIControl2DMaterials(visual.mesh, { resolveMaterial });
    visual.mesh.dispose();
    expect(layer.scene.materials).toEqual(expect.arrayContaining([material, nextMaterial, surface]));

    const texture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, layer.scene);
    const release = vi.fn();
    const acquireTexture = vi.fn(() => ({ resource: texture, release }));
    const assets = { textureBytes: new Map([["texture", new Uint8Array([1])]]), resourceCache: { acquireTexture } as unknown as TextureResources, resolveMaterial };
    const textured = createUIControl2DMesh(layer.scene, "textured", { classId: "2DSliderComponent", properties: { trackTextureGuid: "texture", thumbTextureGuid: "texture", thumbMaterialGuid: "material" } }, assets);
    expect(acquireTexture).toHaveBeenCalledTimes(1); // The material suppresses its thumb texture.
    expect(uiControl2DMesh(textured)?.surfaces.find(part => part.role === "thumb")?.mesh.material).toBe(nextMaterial);
    textured.dispose();
    expect(release).toHaveBeenCalledTimes(1);
    expect(layer.scene.materials).toContain(nextMaterial);
  });
});

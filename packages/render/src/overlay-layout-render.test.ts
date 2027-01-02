import { Camera } from "@babylonjs/core/Cameras/camera";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, createSeededRng, identitySerializedTransform, resolveOverlayLayout, type OverlayLayoutRect, type SerializedActor, type SerializedComponent } from "@haptic/core";
import { createInProcessRuntime } from "@haptic/runtime";
import { countMade } from "@haptic/test-kit/made-objects";
import { createTestEngine } from "./test-support/test-engine";
import { EditorSceneSync } from "./editor-scene-sync";
import { applyEditorLayoutClips, OverlayLayoutRenderer, overlayClipAllowsPoint, overlayClipOf, overlayClipPixels, overlayDrawClip } from "./overlay-layout-render";
import { canCacheShadowMaterial } from "./shadow-material-policy";
import { openRenderChangeReader } from "./render-change-journal";
import { applySceneToBabylonScene, editorComponentMeshName, editorMeshName, helperBillboardIconOf } from "./scene-loader";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { applyAssignMesh, applyComponentTransformsCommand, createSnapshotSceneBinding } from "./snapshot-apply";
import { encodeTriangleGlb } from "./glb-test-fixtures";
import * as modelContainer from "./model-container";
import { layerCanvas } from "./scene-layer-canvas-fixtures";


const cleanup: Array<() => void> = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); vi.restoreAllMocks(); });

describe("SceneLayer layout rendering", () => {
  it("measures a clip's pixels where Babylon projects its corners, for any camera, viewport and turn", () => {
    const { engine, scene } = createTestEngine(), rng = createSeededRng(7), between = (from: number, to: number) => from + rng.nextFloat() * (to - from);
    cleanup.push(() => { scene.dispose(); engine.dispose(); });
    const camera = new UniversalCamera("camera", new Vector3(0, 0, -10), scene), into = { x: 0, y: 0, width: 0, height: 0 }, seen = new Set<string>();
    scene.activeCamera = camera;
    const width = engine.getRenderWidth(), height = engine.getRenderHeight();
    for (let round = 0; round < 400; round += 1) {
      camera.mode = round % 2 ? Camera.ORTHOGRAPHIC_CAMERA : Camera.PERSPECTIVE_CAMERA;
      camera.orthoRight = between(3, 9); camera.orthoLeft = -camera.orthoRight; camera.orthoTop = between(2, 6); camera.orthoBottom = -camera.orthoTop;
      camera.position.set(between(-2, 2), between(-2, 2), between(-14, -6));
      camera.rotation.set(0, round % 3 ? 0 : between(-0.3, 0.3), round % 4 < 2 ? 0 : between(-1, 1));
      camera.viewport = round % 5 ? new Viewport(0, 0, 1, 1) : new Viewport(between(0, 0.3), between(0, 0.3), between(0.3, 0.7), between(0.3, 0.7));
      scene.updateTransformMatrix(true);
      const box = { x: between(-3, 3), y: between(-2, 2), width: between(0.2, 6), height: between(0.2, 4) }, angle = between(-1, 1);
      const clip: OverlayLayoutRect = round % 7 < 3 ? { ...box, turned: { ...box, width: box.width * 0.7, height: box.height * 0.7, angle } } : box;
      const view = scene.getTransformMatrix(), turned = Math.abs(view.m[1]!) > 1e-9 || Math.abs(view.m[4]!) > 1e-9 ? clip.turned : undefined, drawn = turned ?? clip, turn = turned?.angle ?? 0;
      const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([right, up]) => {
        const x = right! * drawn.width / 2, y = up! * drawn.height / 2;
        return Vector3.Project(new Vector3(drawn.x + x * Math.cos(turn) - y * Math.sin(turn), drawn.y + x * Math.sin(turn) + y * Math.cos(turn), 0), Matrix.Identity(), view, camera.viewport.toGlobal(width, height));
      });
      const hair = turned ? 1e-3 : 0, held = (value: number, most: number) => Math.max(0, Math.min(most, value)), xs = corners.map(({ x }) => x), ys = corners.map(({ y }) => y);
      const left = held(Math.floor(Math.min(...xs) + hair), width), top = held(Math.floor(Math.min(...ys) + hair), height);
      const right = Math.max(left, held(Math.ceil(Math.max(...xs) - hair), width)), bottom = Math.max(top, held(Math.ceil(Math.max(...ys) - hair), height));
      expect(overlayClipPixels(scene, clip, into)).toBe(true);
      expect(into, `round ${round}`).toEqual({ x: left, y: height - bottom, width: right - left, height: bottom - top });
      seen.add(Object.values(into).join());
    }
    expect(seen.size).toBeGreaterThan(300);
  });

  it("makes nothing for each of a layer's entries, neither as they move nor as the layer's meshes change", () => {
    const applied = (count: number) => {
      const { engine, scene } = createTestEngine(), layout = new OverlayLayoutRenderer(() => scene);
      cleanup.push(() => { layout.dispose(); scene.dispose(); engine.dispose(); });
      for (let slot = 0; slot < count; slot += 1) MeshBuilder.CreatePlane(`actor-${slot}|part`, { size: 1 }, scene).parent = MeshBuilder.CreatePlane(`actor-${slot}`, { size: 1 }, scene);
      let at = 0;
      const command = (): Extract<CommandMessage, { type: "sceneLayerLayout" }> => {
        at += 1;
        return { type: "sceneLayerLayout", layerId: "hud", entries: Array.from({ length: count }, (_, slotId) => ({
          slotId, actorId: `actor-${slotId}`, componentId: "part", rect: { x: 0, y: 0, width: 4, height: 2 }, clip: { x: at, y: 0, width: 4, height: 2 }, scrollAncestors: [],
          transform: { position: [at, slotId, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        })) };
      };
      for (let round = 0; round < 3; round += 1) layout.apply(command());
      const moves = command(), moved = countMade(() => { layout.apply(moves); });
      expect(scene.getMeshByName("actor-1|part")!.position.x).toBe(at);
      const joins = command();
      // Another mesh: every entry finds its own again.
      MeshBuilder.CreatePlane("another", { size: 1 }, scene);
      const synced = countMade(() => { layout.apply(joins); });
      return { moved: moved.total, synced: synced.total, names: [...moved.sites.keys(), ...synced.sites.keys()] };
    };
    const few = applied(4), many = applied(40);
    expect({ moved: many.moved, synced: many.synced }, many.names.join("\n")).toEqual({ moved: few.moved, synced: few.synced });
  });

  it("keeps nothing of a layer's actors that have gone, however many came and went while it is up", () => {
    const { engine, scene } = createTestEngine(), layout = new OverlayLayoutRenderer(() => scene);
    cleanup.push(() => { layout.dispose(); scene.dispose(); engine.dispose(); });
    // The largest Map that took a key of an actor that had gone when it did.
    let largest = 0;
    const set = Map.prototype.set;
    vi.spyOn(Map.prototype, "set").mockImplementation(function (this: Map<unknown, unknown>, key, value) {
      const result = set.call(this, key, value);
      if (typeof key === "string" && key.startsWith("toast-")) largest = Math.max(largest, this.size);
      return result;
    });
    let removed: string[] = [];
    for (let round = 0; round < 120; round += 1) {
      const actors = Array.from({ length: 10 }, (_, index) => `toast-${round}-${index}`);
      const meshes = actors.map((_, index) => MeshBuilder.CreatePlane(`actor-${index}`, { size: 1 }, scene));
      layout.apply({ type: "sceneLayerLayout", layerId: "hud", removed, entries: actors.map((actorId, slotId) => ({ slotId, actorId, rect: { x: 0, y: 0, width: 1, height: 1 }, clip: null, scrollAncestors: [] })) });
      removed = actors;
      for (const mesh of meshes) mesh.dispose();
    }
    // 1,200 came and went. A table of names lets go of old ones from 256 on.
    expect(largest).toBeGreaterThan(9);
    expect(largest).toBeLessThan(400);
  });

  it("lays top-level elements out for a Preview Size's view by their Canvas slots, and back on the canvas", () => {
    const { engine, scene } = createTestEngine();
    const sync = new EditorSceneSync(scene);
    cleanup.push(() => { sync.dispose(); scene.dispose(); engine.dispose(); });
    const document = { ...createDefaultScene("2d"), overlayEditor: true };
    const badge = createActor("badge", "Badge", { components: [{ id: "panel", classId: "2DPanelComponent", properties: {}, transform: identitySerializedTransform() }] });
    badge.transform.position = [1.5, -1, 0];
    badge.canvasSlot = { anchorMinX: 1, anchorMinY: 1, anchorMaxX: 1, anchorMaxY: 1 };
    document.actors = [badge];
    sync.apply(document);
    const x = () => sync.meshForActor("badge")!.position.x;
    expect(x()).toBeCloseTo(1.5);
    const design = { width: 4, height: 3, center: [0, 0] as const };
    sync.setOverlayCanvas({ design, view: { width: 16 / 3, height: 3, center: [0, 0] } });
    expect(sync.overlayLayoutOptions().canvas?.view.width).toBeCloseTo(16 / 3);
    // The canvas's right edge moved 2/3 right: so does the bottom-right anchored badge, while the document keeps its design pose.
    expect(x()).toBeCloseTo(1.5 + 2 / 3);
    expect(sync.serializedScene()!.actors[0]!.transform.position[0]).toBe(1.5);
    sync.setOverlayCanvas(null);
    expect(sync.overlayLayoutOptions().canvas).toBeUndefined();
    expect(x()).toBeCloseTo(1.5);
  });

  it.each(["editor", "runtime"] as const)("retires offscreen authored virtual items from %s drawing and restores them on scroll", (mode) => {
    const { engine, scene } = createTestEngine();
    const renderer = new OverlayLayoutRenderer(() => scene);
    cleanup.push(() => { renderer.dispose(); scene.dispose(); engine.dispose(); });
    const root = new Mesh(mode === "editor" ? "editorActor:item" : "actor-1", scene);
    const child = MeshBuilder.CreatePlane("visual", {}, scene); child.parent = root;
    const rect = { x: 0, y: 0, width: 1, height: 1 };
    const apply = (realized: boolean) => {
      const entry = { actorId: "item", slotId: 1, rect, clip: rect, scrollAncestors: [], realized };
      if (mode === "editor") applyEditorLayoutClips(scene, new Map([["item", entry]]));
      else renderer.apply({ type: "sceneLayerLayout", layerId: "layer", entries: [entry] });
    };
    apply(false);
    expect(child.isEnabled()).toBe(false);
    apply(true);
    expect(child.isEnabled()).toBe(true);
    apply(false);
    if (mode === "editor") applyEditorLayoutClips(scene, new Map());
    else renderer.remove("layer");
    expect(child.isEnabled()).toBe(true);
    root.setEnabled(false);
    apply(false); apply(true);
    expect(root.isEnabled()).toBe(false);
  });

  it("clips only the first editor mesh that carries a duplicated name", () => {
    const { engine, scene } = createTestEngine();
    cleanup.push(() => { applyEditorLayoutClips(scene, new Map()); scene.dispose(); engine.dispose(); });
    const first = MeshBuilder.CreatePlane("editorActor:item", {}, scene);
    const duplicate = MeshBuilder.CreatePlane("editorActor:item", {}, scene);
    const rect = { x: 0, y: 0, width: 1, height: 1 };
    applyEditorLayoutClips(scene, new Map([["item", { actorId: "item", slotId: 1, rect, clip: rect, scrollAncestors: [], realized: false }]]));
    expect(overlayClipAllowsPoint(first, 5, 5)).toBe(false);
    expect(overlayClipAllowsPoint(duplicate, 5, 5)).toBe(true);
    expect(first.isEnabled()).toBe(false);
    expect(duplicate.isEnabled()).toBe(true);
  });

  it.each(["editor", "runtime"] as const)("restores shadow caching when %s clipping is cleared or a mesh leaves its clip", (mode) => {
    const { engine, scene } = createTestEngine();
    const renderer = new OverlayLayoutRenderer(() => scene);
    cleanup.push(() => { renderer.dispose(); scene.dispose(); engine.dispose(); });
    const rootName = mode === "editor" ? "editorActor:panel" : "actor-1";
    const root = MeshBuilder.CreatePlane(rootName, {}, scene);
    const glyph = MeshBuilder.CreatePlane("glyph", {}, scene);
    glyph.parent = root;
    const unclipped = MeshBuilder.CreatePlane(`${rootName}|unclipped`, {}, scene);
    unclipped.parent = root;
    const world = MeshBuilder.CreateBox("world", {}, scene);
    const material = new StandardMaterial("opaque", scene);
    for (const mesh of [root, glyph, unclipped, world]) mesh.material = material;
    const afterDraw = vi.fn();
    glyph.onAfterRenderObservable.add(afterDraw);
    const beforeScene = vi.fn();
    const unrelatedSceneObserver = scene.onBeforeRenderObservable.add(beforeScene);
    const rect = { x: 0, y: 0, width: 2, height: 2 };
    const entries = [
      { actorId: "panel", slotId: 1, rect, clip: rect, scrollAncestors: ["scroll"] },
      { actorId: "panel", componentId: "unclipped", slotId: 1, rect, clip: null, scrollAncestors: [] },
    ];
    const apply = (clipped: boolean) => {
      const current = clipped ? entries : [];
      if (mode === "editor") applyEditorLayoutClips(scene, new Map(current.map((entry, index) => [String(index), entry])));
      else renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: current, ...(clipped ? {} : { removed: ["panel", "panel/unclipped"] }) });
    };
    apply(true);
    expect(canCacheShadowMaterial(material, glyph)).toBe(false);
    expect(canCacheShadowMaterial(material, unclipped)).toBe(true);
    expect(canCacheShadowMaterial(material, world)).toBe(true);
    glyph.parent = null;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(canCacheShadowMaterial(material, glyph)).toBe(true);
    glyph.parent = root;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(canCacheShadowMaterial(material, glyph)).toBe(false);
    apply(false);
    expect(canCacheShadowMaterial(material, root)).toBe(true);
    expect(canCacheShadowMaterial(material, glyph)).toBe(true);
    glyph.onAfterRenderObservable.notifyObservers(glyph);
    expect(afterDraw).toHaveBeenCalledOnce();
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(beforeScene).toHaveBeenCalled();
    scene.onBeforeRenderObservable.remove(unrelatedSceneObserver);
    apply(true);
    expect(canCacheShadowMaterial(material, glyph)).toBe(false);
    if (mode === "runtime") renderer.remove("hud");
    else apply(false);
    expect(canCacheShadowMaterial(material, glyph)).toBe(true);
  });

  it("preserves layout and clipping when an asynchronous editor model replaces a primitive", async () => {
    const { engine, scene } = createTestEngine();
    const sync = new EditorSceneSync(scene);
    const originalLoad = modelContainer.loadModelContainer;
    let release!: () => void;
    const admission = new Promise<void>(resolve => { release = resolve; });
    let loaded!: () => void;
    const ready = new Promise<void>(resolve => { loaded = resolve; });
    vi.spyOn(modelContainer, "loadModelContainer").mockImplementation(async (...args) => {
      const container = await originalLoad(...args);
      loaded();
      await admission;
      return container;
    });
    cleanup.push(() => { release(); sync.dispose(); scene.dispose(); engine.dispose(); });
    sync.setMeshAssets({ modelBytes: new Map([["model", encodeTriangleGlb()]]) });
    const document = createDefaultScene("2d");
    const component = createMeshComponent("visual", "box");
    const content = createActor("content", "Content", { parentId: "panel", components: [component] });
    content.transform.position = [3, 4, 0];
    document.actors = [createActor("panel", "Panel", { components: [{ id: "scroll", classId: "2DScrollBoxComponent", properties: { width: 4, height: 4 } }] }), content];
    sync.apply(document);
    const previous = sync.meshForActor("content")!;
    const arranged = previous.position.asArray();
    expect(arranged).not.toEqual(content.transform.position);
    expect(overlayClipAllowsPoint(previous, 3, 0)).toBe(false);
    component.properties.assetGuid = "model";
    sync.apply(document);
    await ready;
    expect(sync.meshForActor("content")).toBe(previous);
    release();
    await sync.whenEditorModelsReady();
    const adopted = sync.meshForActor("content")!;
    expect(adopted).not.toBe(previous);
    expect(previous.isDisposed()).toBe(true);
    expect(adopted.position.asArray()).toEqual(arranged);
    expect(overlayClipAllowsPoint(adopted, 0, 0)).toBe(true);
    expect(overlayClipAllowsPoint(adopted, 3, 0)).toBe(false);
    expect(sync.serializedScene()!.actors[1]!.transform.position).toEqual([3, 4, 0]);
  });

  it("routes scroll to the deepest available viewport within its inherited clip", () => {
    const renderer = new OverlayLayoutRenderer(() => undefined);
    cleanup.push(() => renderer.dispose());
    const rect = { x: 0, y: 0, width: 4, height: 4 };
    const scroll = { x: 0, y: 0, maxX: 0, maxY: 10, axis: "vertical" as const, viewport: rect, scaleX: 1, scaleY: 1 };
    const outer = { actorId: "outer", slotId: 1, rect, clip: null, scrollAncestors: [], scroll };
    const inner = { actorId: "inner", slotId: 2, rect, clip: { ...rect, width: 2 }, scrollAncestors: ["outer"], scroll, interactive: true };
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [outer, inner] });
    expect(renderer.scrollAt("hud", 0, 0)?.actorId).toBe("inner");
    expect(renderer.scrollAt("hud", 1.5, 0)?.actorId).toBe("outer");
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [outer, { ...inner, interactive: false }] });
    expect(renderer.scrollAt("hud", 0, 0)?.actorId).toBe("outer");
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [outer, { ...inner, hitTestable: false }] });
    expect(renderer.scrollAt("hud", 0, 0)?.actorId).toBe("outer");
  });

  it("gives a scroll two boxes take as well to the first in layout order, though its actor came later", () => {
    const renderer = new OverlayLayoutRenderer(() => undefined);
    cleanup.push(() => renderer.dispose());
    const rect = { x: 0, y: 0, width: 4, height: 4 };
    const scroll = { x: 0, y: 0, maxX: 0, maxY: 10, axis: "vertical" as const, viewport: rect, scaleX: 1, scaleY: 1 };
    const box = (actorId: string, slotId: number, scrollOrder: readonly [number, number]) => ({ actorId, slotId, rect, clip: null, scrollAncestors: [], scroll, scrollOrder });
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [box("list", 1, [2, 0])] });
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [box("popup", 2, [1, 3])] });
    expect(renderer.scrollAt("hud", 0, 0)?.actorId).toBe("popup");
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [box("menu", 3, [1, 1])] });
    expect(renderer.scrollAt("hud", 0, 0)?.actorId).toBe("menu");
  });

  const part = (id: string, classId: string, parentId: string | null, properties: Record<string, unknown> = {}, at: [number, number] = [0, 0]): SerializedComponent =>
    ({ id, classId, parentId, properties, transform: { ...identitySerializedTransform(), position: [...at, 0] } });
  /** A Menu actor of `components` (and child actors) as Play runs and draws it. Its events Move and Resize run `scripts`. */
  async function played(components: SerializedComponent[], children: SerializedActor[] = [], scripts: { move?: string; resize?: string } = {}) {
    const { engine, scene } = createTestEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(1920);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(1080);
    const compositor = new SceneLayerCompositor({ engine }), binding = createSnapshotSceneBinding();
    const renderer = new OverlayLayoutRenderer(id => compositor.layers().find(entry => entry.layerId === id)?.scene);
    const hud = { ...createDefaultSceneLayer(), actors: [createActor("menu", "Menu", { classId: "Menu", components }), ...children] };
    let menuSlot = -1;
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud }, onCommand: (command: CommandMessage) => {
      if (command.type === "sceneLayerCreate") compositor.create(command);
      if (command.type === "assignMesh" && command.sceneLayerId) {
        if (command.actorGuid?.endsWith(":menu")) menuSlot = command.slotId;
        binding.liveSlots.add(command.slotId); applyAssignMesh(compositor.layers()[0]!.scene, binding, command);
      }
      if (command.type === "setComponentTransforms") applyComponentTransformsCommand(binding, command);
      if (command.type === "setOverlayPaintOrder") compositor.setPaintOrder(command);
      if (command.type === "sceneLayerLayout") renderer.apply(command);
    } });
    cleanup.push(() => { runtime.stop(); renderer.dispose(); compositor.dispose(); scene.dispose(); engine.dispose(); });
    await runtime.loadScripts([{ assetGuid: "menu", classId: "Menu", parentClassId: "SceneLayerActor", anchors: [],
      source: `export function move(ctx) { ${scripts.move ?? ""} }\nexport function resize(ctx) { ${scripts.resize ?? ""} }`,
      entryPoints: [{ name: "move", event: "Move", isAsync: false }, { name: "resize", event: "Resize", isAsync: false }] }]);
    runtime.realizePlayWorld(); runtime.start(); runtime.applySceneLayerResize(1920, 1080, 1920, 1080);
    const live = runtime.createSceneLayer("hud")!, menu = runtime.getWorld().findActor(`${live.guid}:menu`)!;
    /** Runs `event`, then puts the actor's root at its laid-out pose, as a snapshot does. */
    const run = (event?: string) => {
      if (event) runtime.invokeScriptEvent("Menu", event, menu);
      runtime.tick(); runtime.tick();
      const root = binding.meshes.get(menuSlot)!;
      root.scaling.set(menu.transform.scale.x, menu.transform.scale.y, 1); root.computeWorldMatrix(true);
    };
    run();
    const at = (x: number, y: number) => compositor.pickHits(960 + x, 540 - y).map(hit => hit.componentId ?? hit.hitTest);
    /** The width and height a component's 100 × 100 quad is drawn at. */
    const drawn = (id: string) => { const { m } = compositor.layers()[0]!.scene.getMeshByName(`actor-${menuSlot}|${id}`)!.computeWorldMatrix(true); return [Math.round(m[0]! * 100), Math.round(m[5]! * 100)]; };
    return { run, at, drawn };
  }

  it("gives a press anywhere on a labelled button of a menu built in one Class to that button, and one beside it to the panel behind", async () => {
    const padding = { paddingLeft: 40, paddingRight: 40, paddingTop: 40, paddingBottom: 40 };
    const { at } = await played([
      part("panel", "2DPanelComponent", null, { hitTest: "block", layoutContainer: { sizeToContent: true, ...padding } }),
      part("column", "2DVerticalBoxComponent", "panel", { width: 300, heightMode: "content", gap: 20 }),
      // Three 300 × 60 buttons at y 80, 0 and -80.
      ...["play", "options", "quit"].flatMap(id => [part(id, "2DButtonComponent", "column", { layoutSize: { minHeight: 60, maxHeight: 60 } }),
        part(`${id}-label`, "2DTextComponent", id, { text: id, size: 32 })]),
    ]);
    // Just inside each edge, on the letters, and just outside.
    expect([80, 0, -80].map(y => [at(-148, y), at(148, y), at(0, y + 28), at(0, y), at(-152, y)].flat())).toEqual([
      ["play", "play", "play", "play", "block"], ["options", "options", "options", "options", "block"], ["quit", "quit", "quit", "quit", "block"]]);
  });

  /** A 240 × 40 picture, which lets a press through. */
  const picture = (id: string, parentId: string | null) => part(id, "2DTextureComponent", parentId, { layoutSize: { minWidth: 240, maxWidth: 240, minHeight: 40, maxHeight: 40 } });

  it("draws a second root element at its own size and place beside a panel its content sizes", async () => {
    const { at } = await played([part("card", "2DPanelComponent", null, { hitTest: "block", layoutContainer: { sizeToContent: true } }), picture("picture", "card"),
      part("slider", "2DSliderComponent", null, { width: 400, height: 60 }, [0, -150])]);
    expect([[-118, 0], [118, 0], [-123, 0], [-198, -150], [198, -150], [0, -122], [-203, -150]].map(([x, y]) => at(x!, y!))).toEqual([["block"], ["block"], [], ["slider"], ["slider"], ["slider"], []]);
  });

  it("draws an actor's only visual at its content's size where a script moves it, and as that content changes", async () => {
    const held = createActor("held", "Held", { classId: "SceneLayerActor", parentId: "menu", components: [picture("picture", null)] });
    const { at, run } = await played([part("card", "2DMaterialComponent", null, { hitTest: "block", layoutContainer: { sizeToContent: true } })], [held], {
      move: 'ctx.setComponentTransform(ctx.self.components[0], "position", { x: 300, y: 0, z: 0 }, "local");',
      resize: 'ctx.setLayoutBlock(ctx.getAllActorsOfClass("SceneLayerActor").find((actor) => actor !== ctx.self).components[0], "size", { minWidth: 100, maxWidth: 100 });',
    });
    const across = (x: number, half: number) => [at(x - half + 2, 0), at(x + half - 2, 0), at(x - half - 3, 0), at(x + half + 3, 0)];
    expect(across(0, 120)).toEqual([["block"], ["block"], [], []]);
    run("Move");
    expect(across(300, 120)).toEqual([["block"], ["block"], [], []]);
    run("Resize");
    expect(across(300, 50)).toEqual([["block"], ["block"], [], []]);
  });

  it("draws a placed element as layout sizes it after a script writes the scale it was designed with", async () => {
    const padding = { paddingLeft: 20, paddingRight: 20, paddingTop: 20, paddingBottom: 20 };
    const { drawn, run } = await played([part("card", "2DPanelComponent", null, { layoutContainer: { sizeToContent: true, ...padding } }), picture("picture", "card")], [], {
      move: 'ctx.setComponentTransform(ctx.self.components[1], "scale", { x: 1, y: 1, z: 1 }, "local");' });
    run("Move");
    expect([drawn("card"), drawn("picture")]).toEqual([[280, 80], [240, 40]]);
  });

  it("clips normal and expanded touch picks through imported transform nodes, and clears a removed layout", () => {
    const { engine, scene } = createTestEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const compositor = new SceneLayerCompositor({ engine });
    const layer = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0,
      ownerSceneGuid: null, canvas: layerCanvas(2, 2) });
    const renderer = new OverlayLayoutRenderer(id => id === "hud" ? layer.scene : undefined);
    cleanup.push(() => { renderer.dispose(); compositor.dispose(); scene.dispose(); engine.dispose(); });
    const root = new Mesh("actor-1", layer.scene);
    root.isPickable = false;
    const importedTransform = new TransformNode("imported", layer.scene);
    importedTransform.parent = root;
    const button = MeshBuilder.CreatePlane("button", { size: 1.5 }, layer.scene);
    button.parent = importedTransform;
    button.metadata = { overlayActorGuid: "button", overlayHitTest: "block", overlayHasButton: true };
    button.computeWorldMatrix(true);
    const entry = { actorId: "button", slotId: 1, rect: { x: 0, y: 0, width: 2, height: 2 },
      clip: { x: 0, y: 0.5, width: 2, height: 1 }, scrollAncestors: ["scroll"] };
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [entry] });
    expect(compositor.pickHits(128, 64).map(hit => hit.actorGuid)).toEqual(["button"]);
    expect(compositor.pickHits(128, 192)).toEqual([]);
    // This misses the physical quad but reaches it through the touch floor.
    const touch = { minTargetPx: 240, canvasCssHeight: 256 };
    expect(compositor.pickHits(240, 64, touch).map(hit => hit.actorGuid)).toEqual(["button"]);
    expect(compositor.pickHits(240, 192, touch)).toEqual([]);
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [], removed: ["button"] });
    expect(compositor.pickHits(128, 192).map(hit => hit.actorGuid)).toEqual(["button"]);
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [entry] });
    renderer.remove("hud");
    expect(compositor.pickHits(128, 192).map(hit => hit.actorGuid)).toEqual(["button"]);
  });

  it("applies a command to the elements it names alone, and lets go of the ones it removes", () => {
    const { engine, scene } = createTestEngine();
    const renderer = new OverlayLayoutRenderer(() => scene);
    cleanup.push(() => { renderer.dispose(); scene.dispose(); engine.dispose(); });
    const [first, second] = [1, 2].map((slot) => new Mesh(`actor-${slot}|text`, scene));
    const at = (actorId: string, slotId: number, x: number, clip: OverlayLayoutRect | null = null) => ({ actorId, componentId: "text", slotId, scrollAncestors: [], clip,
      rect: { x, y: 0, width: 2, height: 2 }, transform: { ...identitySerializedTransform(), position: [x, 0, 0] as [number, number, number] } });
    const clip = { x: 0, y: 0, width: 1, height: 1 };
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [at("a", 1, 1, clip), at("b", 2, 2)] });
    // What is not named keeps its pose, its clip and whatever else wrote to its mesh since.
    first!.position.x = 40;
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [at("b", 2, 5)] });
    expect([first!.position.x, second!.position.x]).toEqual([40, 5]);
    expect([overlayClipOf(first!), overlayClipOf(second!)]).toEqual([clip, null]);
    // Two actors that swap render slots each take the other's mesh, clips included.
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [at("a", 2, 1, clip), at("b", 1, 5)] });
    expect([overlayClipOf(first!), overlayClipOf(second!)]).toEqual([null, clip]);
    expect([first!.position.x, second!.position.x]).toEqual([5, 1]);
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [], removed: ["a/text"] });
    expect(overlayClipOf(second!)).toBeNull();
    // A new visual takes the entries kept for it, whichever command brought them.
    second!.dispose();
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [at("c", 3, 7, clip)] });
    const late = new Mesh("actor-3|text", scene);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect([late.position.x, overlayClipOf(late)]).toEqual([7, clip]);
  });

  it("keeps a row's clip when the render slot was another row's, whose entry goes only later", () => {
    const { engine, scene } = createTestEngine();
    const renderer = new OverlayLayoutRenderer(() => scene);
    cleanup.push(() => { renderer.dispose(); scene.dispose(); engine.dispose(); });
    const rect = { x: 0, y: 0, width: 4, height: 4 }, first = { ...rect, height: 1 }, second = { ...rect, height: 2 };
    const entry = (actorId: string, slotId: number, clip: OverlayLayoutRect | null, realized = true) => ({ actorId, slotId, rect, clip, scrollAncestors: [], realized });
    const apply = (entries: ReturnType<typeof entry>[], removed?: string[]) => renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries, ...(removed ? { removed } : {}) });
    new UniversalCamera("camera", Vector3.Zero(), scene);
    for (const slot of [1, 2]) new Mesh(`actor-${slot}`, scene);
    const old = new Mesh("actor-13", scene);
    apply([entry("one", 1, null), entry("row-a", 13, first), entry("two", 2, null), entry("mover", 7, second)]);
    scene.render();
    expect(overlayClipOf(old)).toEqual(first);
    // A list let its row go and another list's row took the slot: the layout of the first list comes after.
    old.dispose();
    const mesh = new Mesh("actor-13", scene);
    apply([entry("two", 2, null), entry("row-b", 13, second)]);
    scene.render();
    expect(overlayClipOf(mesh)).toEqual(second);
    apply([entry("one", 1, null)], ["row-a"]);
    scene.render();
    expect(overlayClipOf(mesh)).toEqual(second);
    // The same with an actor that had another slot, and was laid out before the row whose slot it takes.
    apply([entry("mover", 13, first)]);
    new Mesh("unrelated", scene);
    scene.render();
    expect(overlayClipOf(mesh)).toEqual(first);
    apply([], ["row-b"]);
    scene.render();
    expect(overlayClipOf(mesh)).toEqual(first);
    apply([], ["mover"]);
    expect(overlayClipOf(mesh)).toBeNull();
  });

  it("installs retained clips on a visual that arrives after the layout command", () => {
    const { engine, scene } = createTestEngine();
    const renderer = new OverlayLayoutRenderer(() => scene);
    cleanup.push(() => { renderer.dispose(); scene.dispose(); engine.dispose(); });
    renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries: [{ actorId: "text", slotId: 7,
      rect: { x: 0, y: 0, width: 2, height: 2 }, clip: { x: 0, y: 0, width: 1, height: 1 }, scrollAncestors: ["scroll"] }] });
    const root = new Mesh("actor-7", scene);
    const glyph = MeshBuilder.CreatePlane("glyph", {}, scene);
    glyph.parent = root;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(overlayClipAllowsPoint(glyph, 0, 0)).toBe(true);
    expect(overlayClipAllowsPoint(glyph, 1, 0)).toBe(false);
    renderer.dispose();
    expect(overlayClipAllowsPoint(glyph, 1, 0)).toBe(true);
  });

  it("preserves cached transforms on unchanged frames and reapplies layout to replacement visuals", () => {
    const { engine, scene } = createTestEngine();
    const renderer = new OverlayLayoutRenderer(() => scene);
    cleanup.push(() => { renderer.dispose(); scene.dispose(); engine.dispose(); });
    const mesh = new Mesh("actor-7|text", scene);
    const transform = identitySerializedTransform();
    transform.position = [2, 3, 0];
    const command = { type: "sceneLayerLayout" as const, layerId: "hud", entries: [{ actorId: "text", componentId: "text", slotId: 7,
      rect: { x: 2, y: 3, width: 2, height: 2 }, clip: { x: 2, y: 3, width: 1, height: 1 }, scrollAncestors: [], transform }] };
    renderer.apply(command);
    mesh.freezeWorldMatrix();
    const lookup = vi.spyOn(scene, "getMeshByName");
    for (let i = 0; i < 3; i += 1) scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(mesh.isWorldMatrixFrozen).toBe(true);
    expect(lookup).not.toHaveBeenCalled();
    renderer.apply(command);
    expect(mesh.isWorldMatrixFrozen).toBe(true);

    mesh.dispose();
    const replacement = new Mesh("actor-7|text", scene);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(replacement.position.asArray()).toEqual([2, 3, 0]);
    expect(overlayClipAllowsPoint(replacement, 2, 3)).toBe(true);
    expect(overlayClipAllowsPoint(replacement, 0, 0)).toBe(false);
  });

  it.each(["full", "incremental"] as const)("updates invisible editor box pick bounds and child clips during %s apply", (mode) => {
    const { engine, scene } = createTestEngine();
    const sync = new EditorSceneSync(scene);
    cleanup.push(() => { sync.dispose(); scene.dispose(); engine.dispose(); });
    const document = createDefaultScene("2d");
    const box = { id: "scroll", classId: "2DScrollBoxComponent", properties: { width: 4, height: 4 }, transform: identitySerializedTransform() };
    const child = { id: "content", classId: "2DMaterialComponent", parentId: "scroll", properties: {}, transform: identitySerializedTransform() };
    document.actors = [createActor("panel", "Panel", { components: [box, child] })];
    const apply = () => mode === "full" ? applySceneToBabylonScene(scene, document) : sync.apply(document);
    apply();
    expect(helperBillboardIconOf(document.actors[0]!)).toBeNull();
    const pickBox = scene.getMeshByName(editorComponentMeshName("panel", "scroll"))!;
    expect(pickBox.visibility).toBe(0);
    expect(pickBox.isPickable).toBe(true);
    expect(pickBox.getBoundingInfo().boundingBox.extendSize.x * 2).toBe(4);
    expect(overlayClipAllowsPoint(scene.getMeshByName(editorComponentMeshName("panel", "content"))!, 1.5, 0)).toBe(true);
    box.properties.width = 2;
    apply();
    const resized = scene.getMeshByName(editorComponentMeshName("panel", "scroll"))!;
    expect(resized.visibility).toBe(0);
    expect(resized.getBoundingInfo().boundingBox.extendSize.x * 2).toBe(2);
    expect(overlayClipAllowsPoint(scene.getMeshByName(editorComponentMeshName("panel", "content"))!, 1.5, 0)).toBe(false);
  });

  it.each(["full", "incremental"] as const)("matches arranged bounds through transformed boxes during %s apply", (mode) => {
    const { engine, scene } = createTestEngine();
    const sync = new EditorSceneSync(scene);
    cleanup.push(() => { sync.dispose(); scene.dispose(); engine.dispose(); });
    const document = createDefaultScene("2d");
    const box = { id: "column", classId: "2DVerticalBoxComponent", properties: { width: 400, height: 400 }, transform: identitySerializedTransform() };
    box.transform.position = [100, -100, 0];
    box.transform.scale = [2, 1, 1];
    const parent = createActor("panel", "Panel", { components: [box] });
    parent.transform.position = [500, 300, 0];
    parent.transform.scale = [2, 2, 1];
    parent.transform.rotation = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
    const content = createActor("content", "Content", { parentId: "panel", layoutSlot: { horizontalAlignment: "left" }, components: [{ id: "visual", classId: "2DMaterialComponent", properties: {} }] });
    document.actors = [parent, content];
    const authored = structuredClone(document.actors);
    const apply = () => mode === "full" ? applySceneToBabylonScene(scene, document) : sync.apply(document);
    // The content is slotted in the turned, scaled column: it keeps its own 100 × 100 size at the column's top left.
    const expectPosition = (expectedY: number) => {
      const mesh = scene.getMeshByName(editorMeshName("content"))!;
      expect(mesh.parent).toBe(scene.getMeshByName(editorMeshName("panel")));
      mesh.computeWorldMatrix(true);
      const position = mesh.getAbsolutePosition();
      expect(position.x).toBeCloseTo(350);
      expect(position.y).toBeCloseTo(expectedY);
      const rect = resolveOverlayLayout(document.actors).entries.get("content/visual")!.rect;
      expect(rect.x).toBeCloseTo(position.x);
      expect(rect.y).toBeCloseTo(position.y);
      expect(rect.width).toBeCloseTo(100);
      expect(rect.height).toBeCloseTo(100);
      const scale = new Vector3();
      mesh.getWorldMatrix().decompose(scale);
      expect(Math.abs(scale.x)).toBeCloseTo(1);
      expect(Math.abs(scale.y)).toBeCloseTo(1);
    };
    apply();
    expectPosition(-250);
    expect(document.actors).toEqual(authored);
    box.transform.position[0] = 200;
    apply();
    expectPosition(-50);
    expect(content.parentId).toBe("panel");
    expect(content.transform.position).toEqual([0, 0, 0]);
  });
});

describe("slotted children in the editor viewport", () => {
  it.each(["full", "incremental"] as const)("draws a child text at its own size inside a scaled parent and fills by wrap during %s apply", (mode) => {
    const { engine, scene } = createTestEngine();
    const sync = new EditorSceneSync(scene);
    cleanup.push(() => { sync.dispose(); scene.dispose(); engine.dispose(); });
    const document = createDefaultScene("2d");
    const button = createActor("button", "Button", { components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] });
    button.transform.scale = [6, 3, 1];
    // Lines wider than its 100 px Wrap Width: a 100 px wide text.
    const text = { id: "text", classId: "2DTextComponent", properties: { text: "Go go go go go", wrapWidth: 100, wrapHeight: 50 } };
    const label = createActor("label", "Label", { parentId: "button", components: [text],
      layoutSlot: { horizontalAlignment: "left", paddingLeft: 50, paddingRight: 0, paddingTop: 0, paddingBottom: 0 } });
    document.actors = [button, label];
    const apply = () => mode === "full" ? applySceneToBabylonScene(scene, document) : sync.apply(document);
    const world = () => {
      const mesh = scene.getMeshByName(editorMeshName("label"))!;
      mesh.computeWorldMatrix(true);
      const scale = new Vector3(), position = new Vector3();
      mesh.getWorldMatrix().decompose(scale, undefined, position);
      return { scale, position };
    };
    apply();
    expect(world().scale.x).toBeCloseTo(1);
    expect(world().scale.y).toBeCloseTo(1);
    expect(world().position.x).toBeCloseTo(-300 + 50 + 50);
    document.actors = [{ ...button, transform: { ...button.transform, scale: [10, 2, 1] } }, label];
    apply();
    expect(world().scale.x).toBeCloseTo(1);
    expect(world().scale.y).toBeCloseTo(1);
    expect(world().position.x).toBeCloseTo(-500 + 50 + 50);
    document.actors = [document.actors[0]!, { ...label, layoutSlot: { horizontalAlignment: "fill", paddingLeft: 50, paddingRight: 50, paddingTop: 0, paddingBottom: 0 } }];
    apply();
    const glyphBox = scene.getMeshByName(editorMeshName("label"))!.metadata as { text2dWrapWidth?: number };
    expect(glyphBox.text2dWrapWidth).toBe(900);
    expect(world().scale.x).toBeCloseTo(1);
    expect(text.properties.wrapWidth).toBe(100);
  });
});

describe("components a slot resizes in the editor viewport", () => {
  // Layout writes a Fill child's Width, Height or Radius back in pixels, which the meshes draw: a 400 × 200 px panel's
  // Fill children draw 400 × 200 (a Joystick 200 × 200, its smaller side). A Painter's mesh draws its Width and Height
  // the same way (painter2d-mesh.test.ts), but needs a canvas this engine lacks.
  it("draws a Fill slider and Joystick at their cell's size", () => {
    const { engine, scene } = createTestEngine();
    cleanup.push(() => { scene.dispose(); engine.dispose(); });
    const document = createDefaultScene("2d");
    const panel = createActor("panel", "Panel", { components: [{ id: "surface", classId: "2DPanelComponent", properties: {} }] });
    panel.transform.scale = [4, 2, 1];
    const fill = { horizontalAlignment: "fill", verticalAlignment: "fill" } as const;
    const child = (id: string, classId: string, properties: Record<string, unknown>) =>
      createActor(id, id, { parentId: "panel", layoutSlot: fill, components: [{ id: "part", classId, properties }] });
    document.actors = [panel, child("slider", "2DSliderComponent", { width: 10, height: 10 }), child("stick", "2DJoystickComponent", { radius: 10 })];
    applySceneToBabylonScene(scene, document);
    const size = (id: string) => {
      const mesh = scene.getMeshByName(editorMeshName(id)) as Mesh;
      mesh.computeWorldMatrix(true);
      mesh.refreshBoundingInfo();
      const box = mesh.getBoundingInfo().boundingBox;
      return [box.extendSizeWorld.x * 2, box.extendSizeWorld.y * 2].map((value) => Math.round(value * 1000) / 1000);
    };
    expect(size("slider")).toEqual([400, 200]);
    expect(size("stick")).toEqual([200, 200]);
  });
});

describe("slotted components in the editor viewport", () => {
  it.each(["full", "incremental"] as const)("draws a text component inside its actor's scaled button component at its own size during %s apply", (mode) => {
    const { engine, scene } = createTestEngine();
    const sync = new EditorSceneSync(scene);
    cleanup.push(() => { sync.dispose(); scene.dispose(); engine.dispose(); });
    const document = createDefaultScene("2d");
    const label = { id: "label", classId: "2DTextComponent", parentId: "hit", transform: identitySerializedTransform(),
      // Lines wider than its 100 px Wrap Width: a 100 px wide text.
      properties: { text: "Go go go go go", wrapWidth: 100, wrapHeight: 50, layoutSlot: { horizontalAlignment: "right", paddingLeft: 0, paddingRight: 50, paddingTop: 0, paddingBottom: 0 } } };
    const button = createActor("button", "Button", { components: [{ id: "hit", classId: "2DPanelComponent", properties: {} }, label] });
    button.transform.scale = [6, 2, 1];
    document.actors = [button];
    const apply = () => mode === "full" ? applySceneToBabylonScene(scene, document) : sync.apply(document);
    const world = () => {
      const mesh = scene.getMeshByName(editorComponentMeshName("button", "label"))!;
      mesh.computeWorldMatrix(true);
      const scale = new Vector3(), position = new Vector3();
      mesh.getWorldMatrix().decompose(scale, undefined, position);
      return { scale, position };
    };
    apply();
    expect(world().scale.x).toBeCloseTo(1);
    expect(world().scale.y).toBeCloseTo(1);
    expect(world().position.x).toBeCloseTo(300 - 50 - 50);
    document.actors = [{ ...button, transform: { ...button.transform, scale: [10, 3, 1] } }];
    apply();
    expect(world().scale.x).toBeCloseTo(1);
    expect(world().scale.y).toBeCloseTo(1);
    expect(world().position.x).toBeCloseTo(500 - 50 - 50);
  });
});

describe("SceneLayer clip draw hooks", () => {
  type Mode = "editor" | "runtime";
  const modes: Mode[] = ["editor", "runtime"];
  const rect = { x: 0, y: 0, width: 4, height: 4 };
  // A 16-unit orthographic view on a 128 px target is 8 px per unit, so the
  // 4-unit clip above covers pixels 48..80 on both axes (bottom-left origin).
  const clipped = [48, 48, 32, 32];

  function clippedPanel(mode: Mode) {
    const { engine, scene } = createTestEngine();
    const renderer = new OverlayLayoutRenderer(() => scene);
    cleanup.push(() => { renderer.dispose(); scene.dispose(); engine.dispose(); });
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(128);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(128);
    const scissor = vi.spyOn(engine, "enableScissor").mockImplementation(() => {});
    vi.spyOn(engine, "disableScissor").mockImplementation(() => {});
    const camera = new UniversalCamera("camera", new Vector3(0, 0, -10), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = -8; camera.orthoRight = 8; camera.orthoTop = 8; camera.orthoBottom = -8;
    scene.activeCamera = camera;
    scene.updateTransformMatrix(true);
    const root = new Mesh(mode === "editor" ? "editorActor:panel" : "actor-1", scene);
    const glyph = MeshBuilder.CreatePlane("glyph", {}, scene);
    glyph.parent = root;
    // A second clipped actor without children: it owns a clip but is no one's descendant.
    const leaf = new Mesh(mode === "editor" ? "editorActor:leaf" : "actor-2", scene);
    const apply = (clip: OverlayLayoutRect | null) => {
      const entries = [
        { actorId: "panel", slotId: 1, rect, clip, scrollAncestors: [] },
        { actorId: "leaf", slotId: 2, rect, clip, scrollAncestors: [] },
      ];
      if (mode === "editor") applyEditorLayoutClips(scene, new Map(entries.map((entry) => [entry.actorId, entry])));
      else renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries });
    };
    const frame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
    /** The scissor rectangle a draw of the mesh sets, or null when that draw is not clipped. */
    const drawn = (mesh: Mesh) => {
      scissor.mockClear();
      mesh.onBeforeBindObservable.notifyObservers(mesh);
      mesh.onAfterRenderObservable.notifyObservers(mesh);
      return scissor.mock.calls.at(-1) ?? null;
    };
    return { scene, root, glyph, leaf, apply, frame, drawn };
  }

  it.each(modes)("cuts along a turned container where the view turns with it, as a turned Post-Processing Panel's does, and to the upright box around it elsewhere (%s)", (mode) => {
    const { scene, glyph, apply, frame, drawn } = clippedPanel(mode);
    const angle = Math.PI / 6, across = 4 * (Math.cos(angle) + Math.sin(angle));
    apply({ x: 0, y: 0, width: across, height: across, turned: { x: 0, y: 0, width: 4, height: 4, angle } });
    frame();
    const [x, y, width, height] = drawn(glyph)!;
    // 5.46 units at 8 px each, out to whole pixels.
    expect([x, y, width, height]).toEqual([42, 42, 44, 44]);
    scene.activeCamera!.getViewMatrix(true);
    (scene.activeCamera as UniversalCamera).rotation.z = angle;
    scene.updateTransformMatrix(true);
    expect(drawn(glyph)).toEqual(clipped);
    // What the turned box cuts away takes no pick there: a corner of the upright one.
    expect([overlayClipAllowsPoint(glyph, 2.5, 2.5), overlayClipAllowsPoint(glyph, 2.5, 2.5, true), overlayClipAllowsPoint(glyph, 1, 1, true)]).toEqual([true, false, true]);
  });

  it.each(modes)("notes a turned clip's change where the upright rectangle around it stays (%s)", (mode) => {
    const { scene, glyph, apply, frame } = clippedPanel(mode);
    const side = 6 * Math.SQRT1_2, turned = (width: number, height: number) => ({ x: 0, y: 0, width: side, height: side, turned: { x: 0, y: 0, width, height, angle: Math.PI / 4 } });
    apply(turned(4, 2)); frame();
    const reader = openRenderChangeReader(scene), noted = () => { const names: string[] = []; reader.drain((node) => { names.push(node.name); }); return names.includes(glyph.name); };
    noted();
    apply(turned(4, 2)); frame();
    expect(noted()).toBe(false);
    apply(turned(2, 4)); frame();
    expect(noted()).toBe(true);
    expect(overlayDrawClip(glyph)?.turned).toMatchObject({ width: 2, height: 4 });
    reader.dispose();
  });

  it.each(modes)("does not walk the scene's meshes on frames where nothing changed (%s)", async (mode) => {
    const { scene, apply, frame, drawn, glyph } = clippedPanel(mode);
    apply(rect);
    // Let Babylon announce the meshes created above, then settle on one frame.
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    frame();
    expect(drawn(glyph)).toEqual(clipped);
    let walks = 0;
    const iterate = scene.meshes[Symbol.iterator].bind(scene.meshes);
    Object.defineProperty(scene.meshes, Symbol.iterator, {
      configurable: true,
      value: () => { walks += 1; return iterate(); },
    });
    for (let index = 0; index < 5; index += 1) frame();
    expect(walks).toBe(0);
  });

  it.each(modes)("clips a mesh that arrives under a clip before Babylon announces it (%s)", (mode) => {
    const { scene, root, leaf, apply, frame, drawn } = clippedPanel(mode);
    apply(rect);
    frame();
    const added = MeshBuilder.CreatePlane("added", {}, scene);
    added.parent = root;
    frame();
    expect(drawn(added)).toEqual(clipped);
    // One mesh leaves as another arrives, so the mesh count alone cannot show it.
    const swapped = MeshBuilder.CreatePlane("swapped", {}, scene);
    swapped.parent = root;
    leaf.dispose();
    frame();
    expect(drawn(swapped)).toEqual(clipped);
  });

  it.each(modes)("follows meshes and transform nodes reparented into or out of a clip (%s)", (mode) => {
    const { scene, root, glyph, apply, frame, drawn } = clippedPanel(mode);
    const loose = MeshBuilder.CreatePlane("loose", {}, scene);
    const carrier = new TransformNode("carrier", scene);
    const carried = MeshBuilder.CreatePlane("carried", {}, scene);
    carried.parent = carrier;
    apply(rect);
    frame();
    expect(drawn(loose)).toBeNull();
    expect(drawn(carried)).toBeNull();
    loose.parent = root;
    carrier.parent = root;
    frame();
    expect(drawn(loose)).toEqual(clipped);
    expect(drawn(carried)).toEqual(clipped);
    glyph.parent = null;
    carrier.parent = null;
    frame();
    expect(drawn(glyph)).toBeNull();
    expect(drawn(carried)).toBeNull();
    expect(drawn(loose)).toEqual(clipped);
  });

  it.each(modes)("follows the layout when the clip moves, disappears or returns (%s)", (mode) => {
    const { apply, glyph, drawn } = clippedPanel(mode);
    apply(rect);
    expect(drawn(glyph)).toEqual(clipped);
    apply({ ...rect, x: 2 });
    // The clip is centred on x = 2, so it now covers world 0..4, pixels 64..96.
    expect(drawn(glyph)).toEqual([64, 48, 32, 32]);
    apply(null);
    expect(drawn(glyph)).toBeNull();
    apply(rect);
    expect(drawn(glyph)).toEqual(clipped);
  });

  describe("Clipping containers", () => {
    /** An editor viewport on a 1600-unit (pixel) view, `clippedPanel`'s scaled to layer pixels: 0.08 px per unit, scissors bottom-left. */
    function editorViewport() {
      const { engine, scene } = createTestEngine();
      const sync = new EditorSceneSync(scene);
      cleanup.push(() => { sync.dispose(); scene.dispose(); engine.dispose(); });
      vi.spyOn(engine, "getRenderWidth").mockReturnValue(128);
      vi.spyOn(engine, "getRenderHeight").mockReturnValue(128);
      const scissor = vi.spyOn(engine, "enableScissor").mockImplementation(() => {});
      vi.spyOn(engine, "disableScissor").mockImplementation(() => {});
      const camera = new UniversalCamera("camera", new Vector3(0, 0, -10), scene);
      camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
      camera.orthoLeft = -800; camera.orthoRight = 800; camera.orthoTop = 800; camera.orthoBottom = -800;
      scene.activeCamera = camera;
      scene.updateTransformMatrix(true);
      /** The scissor of every mesh an actor draws (its own, its components' and their glyphs'), null for an unclipped draw. */
      const drawn = (actorId: string) => {
        const root = scene.getMeshByName(editorMeshName(actorId))!;
        const meshes = [root, ...root.getChildMeshes(false)].filter((mesh): mesh is Mesh => mesh instanceof Mesh);
        return meshes.map((mesh) => {
          scissor.mockClear();
          mesh.onBeforeBindObservable.notifyObservers(mesh);
          mesh.onAfterRenderObservable.notifyObservers(mesh);
          return scissor.mock.calls.at(-1) ?? null;
        });
      };
      return { scene, sync, drawn, frame: () => scene.onBeforeRenderObservable.notifyObservers(scene) };
    }
    const panel = (id: string, scale: [number, number], extra: Partial<ReturnType<typeof createActor>> = {}) =>
      createActor(id, id, { components: [{ id: "quad", classId: "2DPanelComponent", properties: {} }], ...extra,
        transform: { ...identitySerializedTransform(), scale: [scale[0], scale[1], 1] } });
    const title = (parentId: string) => createActor("title", "Title", { parentId,
      components: [{ id: "text", classId: "2DTextComponent", properties: { text: "An overflowing title", size: 40, wrapWidth: 0, wrapHeight: 0 } }] });

    it("scissors an overflowing text's glyphs to a Clip panel's rectangle, draws it whole under Inherit, and notes the change", () => {
      const { scene, sync, drawn, frame } = editorViewport();
      const document = createDefaultScene("2d");
      document.actors = [panel("panel", [4, 2]), title("panel")];
      sync.apply(document);
      const glyphs = drawn("title");
      expect(glyphs.length).toBeGreaterThan(1);
      expect(glyphs.every((scissor) => scissor === null)).toBe(true);
      const reader = openRenderChangeReader(scene);
      cleanup.push(() => reader.dispose());
      reader.drain(() => {});
      document.actors = [panel("panel", [4, 2], { layoutContainer: { clipping: "clip" } }), title("panel")];
      sync.apply(document);
      frame();
      // The panel (100 px square at scale 4 × 2) spans world -200..200 × -100..100: pixels 48..80 × 56..72. Its own quad stays unclipped.
      expect(drawn("title").every((scissor) => JSON.stringify(scissor) === JSON.stringify([48, 56, 32, 16]))).toBe(true);
      const quad = scene.getMeshByName(editorComponentMeshName("panel", "quad")) as Mesh;
      expect(overlayDrawClip(quad) ?? null).toBeNull();
      expect(overlayDrawClip(scene.getMeshByName(editorMeshName("panel"))!) ?? null).toBeNull();
      // The batcher reads again what now draws through a scissor.
      const noted = new Set<string>();
      reader.drain((node) => { noted.add(node.name); });
      const textMeshes = [scene.getMeshByName(editorMeshName("title"))!, ...scene.getMeshByName(editorMeshName("title"))!.getChildMeshes(false)];
      expect(textMeshes.filter((mesh) => mesh instanceof Mesh).every((mesh) => noted.has(mesh.name))).toBe(true);
    });

    it("intersects a nested Inherit container's clip with its Clip parent's, and keeps it off the render transform", () => {
      const { sync, drawn } = editorViewport();
      const document = createDefaultScene("2d");
      // The inner panel is wider than its parent (its Min Width passes the cell): its own clip (6 × 1) meets the parent's (4 × 2) in 4 × 1.
      const wide = { parentId: "outer", layoutSlot: { horizontalAlignment: "center" as const, verticalAlignment: "center" as const }, layoutSize: { minWidth: 600 } };
      document.actors = [panel("outer", [4, 2], { layoutContainer: { clipping: "clip" } }), panel("inner", [6, 1], wide), title("inner")];
      sync.apply(document);
      expect(drawn("title").every((scissor) => JSON.stringify(scissor) === JSON.stringify([48, 60, 32, 8]))).toBe(true);
      // A render transform moves what the container draws, never the rectangle it clips to.
      document.actors = [panel("outer", [4, 2], { layoutContainer: { clipping: "clip" }, renderTransform: { translation: [300, 100], rotation: 20, scale: [1, 1], shear: [0, 0], pivot: [0.5, 0.5] } }),
        panel("inner", [6, 1], wide), title("inner")];
      sync.apply(document);
      expect(drawn("title").every((scissor) => JSON.stringify(scissor) === JSON.stringify([48, 60, 32, 8]))).toBe(true);
    });

    it("misses a Play pick on content its Clip parent clips away and hits what still shows", () => {
      const { engine, scene } = createTestEngine();
      vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
      vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
      const compositor = new SceneLayerCompositor({ engine });
      const layer = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(200, 200) });
      const renderer = new OverlayLayoutRenderer(id => id === "hud" ? layer.scene : undefined);
      cleanup.push(() => { renderer.dispose(); compositor.dispose(); scene.dispose(); engine.dispose(); });
      // A 200 × 50 button in a 100 × 100 panel: world x 80 is on the button, outside the panel.
      const button = MeshBuilder.CreatePlane("actor-2", { width: 200, height: 50 }, layer.scene);
      button.metadata = { overlayActorGuid: "button", overlayHitTest: "block", overlayHasButton: true };
      button.computeWorldMatrix(true);
      const apply = (clipping?: "clip") => {
        const actors = [panel("panel", [1, 1], clipping ? { layoutContainer: { clipping } } : {}), panel("button", [2, 0.5], { parentId: "panel" })];
        const entries = [...resolveOverlayLayout(actors).entries.values()].map((entry) => ({ ...entry, slotId: entry.actorId === "panel" ? 1 : 2 }));
        renderer.apply({ type: "sceneLayerLayout", layerId: "hud", entries });
      };
      apply();
      expect(compositor.pickHits(230, 128).map(hit => hit.actorGuid)).toEqual(["button"]);
      apply("clip");
      expect(compositor.pickHits(230, 128)).toEqual([]);
      expect(compositor.pickHits(128, 128).map(hit => hit.actorGuid)).toEqual(["button"]);
    });
  });

  it("bounds a clip seen through a turned Scene Layer camera by all four of its corners", () => {
    const { scene, apply, glyph, drawn } = clippedPanel("runtime");
    (scene.activeCamera as UniversalCamera).rotation.z = Math.PI / 4;
    scene.updateTransformMatrix(true);
    apply(rect);
    // The 4-unit square turned 45° spans 4√2 units (pixels 41.4..86.6) on both axes.
    expect(drawn(glyph)).toEqual([41, 41, 46, 46]);
  });
});

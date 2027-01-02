import type { SceneLayerCanvasDesign } from "@haptic/core";
import { describe, expect, it, vi } from "vitest";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, measureText2DFontMetricsTable, overlayLayoutKey, overlayTextSize, resolveOverlayLayout,
  text2DGlyphRequests, text2DLayoutFontCatalog, type SerializedActor, type Text2DFontSource, type Text2DLayoutFonts,
} from "@haptic/core";
import { scriptLayoutBlock, setScriptLayoutBlock } from "./scene-layer-layout-script";
import { readSnapshotHeader, snapshotDirtyView, snapshotFloatCount, type CommandMessage } from "@haptic/bridge";
import { readActorSlot } from "@haptic/bridge/read-actor-slot";
import { actorWorldTransform } from "./actor-world-transform";
import { createInProcessRuntime } from "./driver";
import { SceneLayerLayout } from "./scene-layer-layout";
import type { SceneLayers } from "./scene-layers";

/** A Custom canvas of `width` × `height` design pixels, Root Center, fitted to the screen. */
function customCanvas(width: number, height: number): SceneLayerCanvasDesign {
  return { sizeMode: "custom", customSizePx: { width, height }, rootAnchor: "center", scaling: "fitToScreen" };
}


describe("SceneLayer layout runtime", () => {
  it("retires a virtual row's nested virtual items and attached actor descendants when it leaves the window", async () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
      { id: "list", classId: "2DVirtualizedListComponent", properties: { width: 400, height: 100, itemClassId: "Row", itemCount: 10, overscan: 0 } },
    ] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer }, onCommand: command => commands.push(command) });
    try {
      await runtime.loadScripts([
        { assetGuid: "row-class", classId: "Row", parentClassId: "SceneLayerActor", source: "", anchors: [], entryPoints: [], components: [
          { id: "nested", classId: "2DVirtualizedListComponent", properties: { width: 100, height: 100, itemClassId: "Cell", itemCount: 3, overscan: 0 } },
        ] },
        { assetGuid: "cell-class", classId: "Cell", parentClassId: "SceneLayerActor", source: "", anchors: [], entryPoints: [], components: [
          { id: "surface", classId: "2DMaterialComponent", properties: {} },
        ] },
      ]);
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("menu")!;
      runtime.start(); runtime.tick(); runtime.tick();
      const world = runtime.getWorld();
      const row = world.getActors().find(actor => actor.classId === "Row")!;
      const cell = world.getActors().find(actor => actor.classId === "Cell" && actor.getVariable("parentId") === row.guid)!;
      expect(cell).toBeDefined();
      const attached = world.createActor({ classId: "SceneLayerActor", sceneLayerId: liveLayer.guid, variables: { parentId: cell.guid } });
      const component = world.createComponent({ classId: "2DMaterialComponent" });
      attached.attachComponent(component); world.spawnActorNow(attached);
      runtime.applySceneLayerScroll(liveLayer.guid, liveLayer.guid + ":menu", "list", 0, 100);
      world.flushPending();
      expect(row.destroyed).toBe(true);
      expect(cell.destroyed).toBe(true);
      expect(attached.destroyed).toBe(true);
      expect(component.destroyed).toBe(true);
      expect(commands.some(command => command.type === "despawn" && command.actorGuid === cell.guid)).toBe(true);
      expect(world.getActors().some(actor => actor.classId === "Row" && actor.getVariable("itemIndex") === 1)).toBe(true);
    } finally { runtime.stop(); }
  });

  it("realizes a bounded prefab actor window for a large virtual list and disposes it with the layer", async () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
      { id: "list", classId: "2DVirtualizedListComponent", properties: { width: 400, height: 300, itemClassId: "Row", itemCount: 10_000, overscan: 1 } },
    ] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, maxActors: 32, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer }, onCommand: command => commands.push(command) });
    try {
      await runtime.loadScripts([{ assetGuid: "row-class", classId: "Row", parentClassId: "SceneLayerActor", source: "", anchors: [], entryPoints: [],
        components: [{ id: "surface", classId: "2DMaterialComponent", properties: {} }] }]);
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("menu")!;
      runtime.start(); runtime.tick();
      const rows = () => runtime.getWorld().getActors().filter(actor => actor.classId === "Row");
      expect(rows().map(actor => actor.getVariable("itemIndex"))).toEqual([0, 1, 2, 3]);
      expect(commands.filter(command => command.type === "assignMesh" && command.sceneLayerId === liveLayer.guid && rows().some(row => row.guid === command.actorGuid))).toHaveLength(4);
      const retired = rows()[0]!, survivor = rows()[2]!;
      runtime.applySceneLayerScroll(liveLayer.guid, liveLayer.guid + ":menu", "list", 0, 200);
      runtime.tick();
      expect(rows().map(actor => actor.getVariable("itemIndex"))).toEqual([1, 2, 3, 4, 5]);
      expect(rows()).toContain(survivor);
      expect(retired.destroyed).toBe(true);
      expect(commands.some(command => command.type === "despawn" && command.actorGuid === retired.guid)).toBe(true);
      runtime.removeSceneLayer(liveLayer.guid);
      expect(rows()).toHaveLength(0);
    } finally { runtime.stop(); }
  });

  it("arranges an actor spawned into the layer after earlier layouts", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
      { id: "column", classId: "2DVerticalBoxComponent", properties: { width: 400, heightMode: "content", gap: 100 } },
    ] })];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer }, onCommand: () => {} });
    try {
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("menu")!;
      runtime.start(); runtime.tick();
      const world = runtime.getWorld();
      const menu = world.findActor(liveLayer.guid + ":menu")!;
      const addLabel = (guid: string) => {
        const label = world.createActor({ guid, classId: "SceneLayerActor", sceneLayerId: liveLayer.guid, variables: { parentId: menu.guid } });
        label.attachComponent(world.createComponent({ guid: `${guid}-text`, classId: "2DTextComponent", variables: { text: guid, wrapWidth: 200, wrapHeight: 100 } }));
        world.spawnActorNow(label);
        return label;
      };
      const first = addLabel("first");
      runtime.tick();
      const second = addLabel("second");
      runtime.tick();
      expect(second.transform.position.y).toBeLessThan(first.transform.position.y);
    } finally { runtime.stop(); }
  });

  it("publishes a layer's layout again only after an input it reads changes, including in-place pose edits", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
      { id: "column", classId: "2DVerticalBoxComponent", properties: { width: 400, heightMode: "content", gap: 100 } },
      { id: "label", classId: "2DTextComponent", parentId: "column", properties: { text: "Score", wrapWidth: 200, wrapHeight: 100 } },
    ] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer }, onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("menu")!;
      runtime.start(); runtime.tick(); runtime.tick();
      const menu = runtime.getWorld().findActor(liveLayer.guid + ":menu")!;
      const label = menu.components.find(component => component.guid === "label")!;
      const published = () => commands.filter(command => command.type === "sceneLayerLayout").length;
      const ticked = (action: () => void) => { const before = published(); action(); runtime.tick(); return published() - before; };
      expect(ticked(() => {})).toBe(0);
      expect(ticked(() => label.setVariable("text", "Score"))).toBe(0);
      expect(ticked(() => label.setVariable("text", "Score 100"))).toBe(1);
      expect(ticked(() => {})).toBe(0);
      expect(ticked(() => { menu.transform.position.x += 1; })).toBe(1);
      expect(ticked(() => {})).toBe(0);
      expect(ticked(() => { label.transform.scale.x = 2; })).toBe(1);
      expect(ticked(() => {})).toBe(0);
    } finally { runtime.stop(); }
  });

  it("places a slotted text by its slot without the parent's scale, again after a parent resize, a slot edit and a Fill", () => {
    const layer = createDefaultSceneLayer();
    // Lines wider than its 100 px Wrap Width: the text asks for that width, and as high as its lines at it.
    const words = "Go go go go go";
    layer.actors = [
      createActor("button", "Button", { classId: "SceneLayerActor", transform: { position: [100, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] },
        components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] }),
      createActor("label", "Label", { classId: "SceneLayerActor", parentId: "button", transform: { position: [500, 500, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        layoutSlot: { horizontalAlignment: "right", paddingLeft: 0, paddingRight: 50, paddingTop: 0, paddingBottom: 0 },
        components: [{ id: "text", classId: "2DTextComponent", properties: { text: words, wrapWidth: 100, wrapHeight: 50 } }] }),
    ];
    const lineHeight = overlayTextSize({ text: words }, "2DTextComponent", {}, 800, true)[1];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("hud")!;
      runtime.start(); runtime.tick();
      const world = runtime.getWorld();
      const button = world.findActor(liveLayer.guid + ":button")!, label = world.findActor(liveLayer.guid + ":label")!;
      const pose = () => actorWorldTransform(label, world.liveActorsByGuid())!;
      expect(pose().scale).toMatchObject({ x: 1, y: 1 });
      expect(pose().position.x).toBeCloseTo(100 + 200 - 50 - 50);
      expect(pose().position.y).toBeCloseTo(0);
      button.transform.scale.x = 8; button.transform.scale.y = 4;
      runtime.tick();
      expect(pose().scale.x).toBeCloseTo(1);
      expect(pose().scale.y).toBeCloseTo(1);
      expect(pose().position.x).toBeCloseTo(100 + 400 - 50 - 50);
      label.setVariable("layoutSlot", { verticalAlignment: "top", paddingLeft: 0, paddingRight: 0, paddingTop: 25, paddingBottom: 0 });
      runtime.tick();
      // A panel's child fills its width by default: one line across the 800 px wide button, at its top.
      expect(pose().position.x).toBeCloseTo(100);
      expect(pose().position.y).toBeCloseTo(200 - 25 - lineHeight / 2);
      const text = label.components[0]!;
      const assigned = () => commands.filter(command => command.type === "assignMesh" && command.actorGuid === label.guid).length;
      const before = assigned();
      label.setVariable("layoutSlot", { horizontalAlignment: "fill", paddingLeft: 100, paddingRight: 100, paddingTop: 0, paddingBottom: 0 });
      runtime.tick();
      expect(text.getVariable("wrapWidth")).toBe(600);
      expect(pose().scale.x).toBeCloseTo(1);
      expect(assigned()).toBe(before + 1);
      label.setVariable("layoutSlot", { horizontalAlignment: "center", verticalAlignment: "center" });
      runtime.tick();
      expect(text.getVariable("wrapWidth")).toBe(100);
    } finally { runtime.stop(); }
  });

  it("places a text component slotted in its actor's button component at its own size in Play, also after a resize", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("button", "Button", { classId: "SceneLayerActor", transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] },
      components: [
        { id: "hit", classId: "2DButtonComponent", properties: {} },
        { id: "label", classId: "2DTextComponent", parentId: "hit", transform: { position: [300, 300, -0.1], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
          properties: { text: "Go go go go go", wrapWidth: 100, wrapHeight: 50, layoutSlot: { horizontalAlignment: "left", paddingLeft: 25, paddingRight: 0, paddingTop: 0, paddingBottom: 0 } } },
      ] })];
    // Wider than its 100 px Wrap Width: 100 px wide, as high as its lines there.
    const height = overlayTextSize({ text: "Go go go go go" }, "2DTextComponent", {}, 100, true)[1];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("hud")!;
      runtime.start(); runtime.tick();
      const button = runtime.getWorld().findActor(liveLayer.guid + ":button")!;
      const label = button.components.find(component => component.guid === "label")!;
      const rect = () => commands.filter((command): command is Extract<CommandMessage, { type: "sceneLayerLayout" }> => command.type === "sceneLayerLayout")
        .flatMap(command => command.entries).filter(entry => entry.componentId === "label").at(-1)!.rect;
      expect(rect()).toEqual({ x: -200 + 25 + 50, y: 0, width: 100, height });
      expect(label.transform.scale).toMatchObject({ x: 0.25, y: 0.5 });
      button.transform.scale.x = 8;
      runtime.tick();
      expect(rect()).toEqual({ x: -400 + 25 + 50, y: 0, width: 100, height });
      expect(label.transform.scale.x).toBeCloseTo(0.125);
    } finally { runtime.stop(); }
  });

  it("keeps runtime writes to a free actor's and a free root component's transforms through later layouts of a slotted layer", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("free", "Free", { classId: "SceneLayerActor", transform: { position: [-800, -300, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] },
        components: [{ id: "quad", classId: "2DMaterialComponent", properties: {}, transform: { position: [100, 100, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }] }),
      // A slot parent with a slotted child elsewhere in the layer, so its layout runs on every change.
      createActor("button", "Button", { classId: "SceneLayerActor", transform: { position: [600, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] },
        components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] }),
      createActor("label", "Label", { classId: "SceneLayerActor", parentId: "button", components: [{ id: "text", classId: "2DTextComponent", properties: { wrapWidth: 100, wrapHeight: 50 } }] }),
    ];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: () => {} });
    try {
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("hud")!;
      runtime.start(); runtime.tick();
      const world = runtime.getWorld();
      const free = world.findActor(liveLayer.guid + ":free")!, quad = free.components[0]!;
      const button = world.findActor(liveLayer.guid + ":button")!;
      free.transform.position.x = 800;
      quad.transform.position.x = 300;
      quad.transform.scale.x = 2;
      for (let pass = 0; pass < 3; pass++) {
        runtime.tick();
        // Another layout input changes, so the layer is laid out again.
        button.transform.scale.x += 1;
      }
      runtime.tick();
      expect(free.transform.position).toMatchObject({ x: 800, y: -300 });
      expect(quad.transform.position).toMatchObject({ x: 300, y: 100 });
      expect(quad.transform.scale.x).toBe(2);
    } finally { runtime.stop(); }
  });

  it("lays a layer out for the canvas and view it had until its design or the output's size changes", () => {
    const layer = createDefaultSceneLayer();
    layer.settings.canvas = customCanvas(400, 200);
    layer.actors = [createActor("label", "Label", { classId: "SceneLayerActor", components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] })];
    const update = vi.spyOn(SceneLayerLayout.prototype, "update");
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: () => {} });
    try {
      runtime.realizePlayWorld();
      const live = runtime.createSceneLayer("hud")!, actor = () => runtime.getWorld().getActors().find((entry) => entry.sceneLayerId === live.guid)!;
      runtime.start();
      /** The canvases the layouts of a tick in which the actor moved were given. */
      const given = () => {
        update.mockClear();
        actor().transform.position = { x: actor().transform.position.x + 1, y: 0, z: 0 };
        runtime.tick();
        return update.mock.calls.filter(([id]) => id === live.guid).map(([, , , , , canvas]) => canvas!);
      };
      const first = given(), next = given();
      expect(first.length).toBeGreaterThan(0);
      expect(next.length).toBeGreaterThan(0);
      expect(new Set([...first, ...next]).size).toBe(1);
      expect(first[0]).toMatchObject({ design: { width: 400, height: 200 } });
      runtime.applySceneLayerResize(800, 800, 800, 800);
      const resized = given().at(-1)!;
      expect(resized).not.toBe(first[0]);
      expect(resized.view.height).toBeCloseTo(400);
      live.canvas = customCanvas(300, 200);
      expect(given().at(-1)).toMatchObject({ design: { width: 300, height: 200 } });
    } finally { update.mockRestore(); runtime.stop(); }
  });

  it("converts browser safe insets using each layer's bounds and reapplies them after resize", () => {
    const layer = (id: string, extent: number) => {
      const document = createDefaultSceneLayer();
      document.settings.canvas = customCanvas(extent, extent);
      document.actors = [createActor(id, id, { classId: "SceneLayerActor", components: [
        { id: `${id}-safe`, classId: "2DSafeAreaComponent", properties: { width: 1000, height: 1000 } },
        { id: `${id}-content`, classId: "2DMaterialComponent", parentId: `${id}-safe`, properties: { layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "fill" } } },
      ] })];
      return document;
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: createDefaultScene(), sceneLayerLibrary: { small: layer("small", 1000), large: layer("large", 2000) },
      onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld(); runtime.createSceneLayer("small"); runtime.createSceneLayer("large");
      runtime.applySceneLayerResize(50, 50, 100, 100, { left: 10, top: 20 });
      const rect = (id: string) => commands.filter((command) => command.type === "sceneLayerLayout")
        .flatMap((command) => command.entries).filter((entry) => entry.componentId === `${id}-content`).at(-1)?.rect;
      expect(rect("small")).toEqual({ x: 50, y: -100, width: 900, height: 800 });
      expect(rect("large")).toEqual({ x: 100, y: -200, width: 800, height: 600 });
      runtime.applySceneLayerResize(50, 50, 200, 200, { left: 10, top: 20 });
      expect(rect("small")).toEqual({ x: 25, y: -50, width: 950, height: 900 });
      expect(rect("large")).toEqual({ x: 50, y: -100, width: 900, height: 800 });
      runtime.applySceneLayerResize(50, 50, 200, 200, { left: 0, top: 0 });
      expect(rect("small")).toEqual({ x: 0, y: 0, width: 1000, height: 1000 });
    } finally { runtime.stop(); }
  });

  it("updates nested component transforms and clips after scrolling, retaining design size across ticks", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
      { id: "viewport", classId: "2DScrollBoxComponent", properties: { width: 400, height: 400 } },
      { id: "column", classId: "2DVerticalBoxComponent", parentId: "viewport", properties: { width: 400, heightMode: "content", gap: 100 } },
      { id: "a", classId: "2DPainterComponent", parentId: "column", properties: { width: 400, height: 300 } },
      { id: "b", classId: "2DPainterComponent", parentId: "column", properties: { width: 400, height: 300 } },
    ] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer }, onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("menu")!;
      runtime.start(); runtime.tick();
      // Scene Layer actor guids are scoped to their layer instance.
      const menu = runtime.getWorld().findActor(liveLayer.guid + ":menu")!;
      const column = menu.components.find(c => c.guid === "column")!;
      expect(column.transform.position.y).toBe(-150);
      runtime.applySceneLayerScroll(liveLayer.guid, menu.guid, "viewport", 0, 9900);
      expect(column.transform.position.y).toBe(150);
      // The drag stores the offset clamped to the 300 px the 700 px of content runs past its 400 px viewport.
      const viewport = menu.components.find(c => c.guid === "viewport")!;
      expect(viewport.getVariable("scrollY")).toBe(300);
      runtime.applySceneLayerScroll(liveLayer.guid, menu.guid, "viewport", 0, -1);
      expect(viewport.getVariable("scrollY")).toBe(299);
      runtime.applySceneLayerScroll(liveLayer.guid, menu.guid, "viewport", 0, 1);
      for (let i = 0; i < 3; i++) runtime.tick();
      expect(column.transform.position.y).toBe(150);
      expect(menu.components.find(c => c.guid === "b")!.transform.scale).toEqual({ x: 1, y: 1, z: 1 });
      const layouts = commands.filter((c): c is Extract<CommandMessage, { type: "sceneLayerLayout" }> => c.type === "sceneLayerLayout");
      expect(layouts.at(-1)?.entries.find(e => e.componentId === "b")?.clip).toEqual({ x: 0, y: 0, width: 400, height: 400 });
      runtime.removeSceneLayer(liveLayer.guid);
      expect(runtime.getWorld().findActor(menu.guid)).toBeUndefined();
    } finally { runtime.stop(); }
  });
});

describe("Scene Layer slots in Play", () => {
  /** A Size to Content panel holding a content-sized column: a title, a weighted Fill row of two buttons, a sized button. */
  function flexLayer(label = "A longer label") {
    const layer = createDefaultSceneLayer();
    const padding = { paddingLeft: 10, paddingTop: 10, paddingRight: 10, paddingBottom: 10 };
    const text = (id: string, parentId: string, value: string, classId = "2DTextComponent", extra: Record<string, unknown> = {}) =>
      createActor(id, id, { classId: "SceneLayerActor", parentId, components: [{ id: "text", classId, properties: { text: value, size: 32, wrapWidth: 0, wrapHeight: 0, ...extra } }] });
    const panel = (id: string, parentId: string | null, extra: Partial<SerializedActor> = {}) =>
      createActor(id, id, { classId: "SceneLayerActor", parentId, ...extra, components: [{ id: "surface", classId: "2DPanelComponent", properties: { layoutContainer: { ...padding, sizeToContent: true } } }] });
    layer.actors = [
      panel("panel", null, { transform: { position: [100, 200, 0], rotation: [0, 0, 0, 1], scale: [9, 9, 1] } }),
      createActor("column", "column", { classId: "SceneLayerActor", parentId: "panel", components: [{ id: "box", classId: "2DVerticalBoxComponent", properties: { widthMode: "content", heightMode: "content", gap: 10 } }] }),
      text("title", "column", "Title"),
      createActor("row", "row", { classId: "SceneLayerActor", parentId: "column", components: [{ id: "box", classId: "2DHorizontalBoxComponent", properties: { widthMode: "content", heightMode: "content", gap: 10 } }] }),
      panel("one", "row", { layoutSlot: { size: "fill" } }), text("one-label", "one", "One"),
      panel("two", "row", { layoutSlot: { size: "fill", fillWeight: 2 } }), text("two-label", "two", "Two"),
      panel("button", "column", { layoutSlot: { horizontalAlignment: "center" } }), text("label", "button", label),
      panel("typing", "column", { layoutSlot: { horizontalAlignment: "center" } }), text("reveal", "typing", "Typing out", "2DRichTextComponent", { appearModes: ["fade"], appearStart: "play", appearInterval: 0.05, appearSizeToRevealed: true }),
    ];
    return layer;
  }
  function play(layer: ReturnType<typeof createDefaultSceneLayer>, options: { text2dLayoutFonts?: Text2DLayoutFonts; text2dLayoutFontsPending?: boolean } = {}) {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: command => commands.push(command), ...options });
    runtime.realizePlayWorld();
    const liveLayer = runtime.createSceneLayer("hud")!;
    runtime.start(); runtime.tick();
    const layouts = () => commands.filter((command): command is Extract<CommandMessage, { type: "sceneLayerLayout" }> => command.type === "sceneLayerLayout");
    const entry = (actorId: string, componentId: string) =>
      layouts().flatMap(command => command.entries).filter(entry => entry.actorId === `${liveLayer.guid}:${actorId}` && entry.componentId === componentId).at(-1)!;
    const rect = (actorId: string, componentId: string) => entry(actorId, componentId).rect;
    const clip = (actorId: string, componentId: string) => entry(actorId, componentId).clip;
    const glyphRequests = () => commands.filter((command): command is Extract<CommandMessage, { type: "requestText2DGlyphs" }> => command.type === "requestText2DGlyphs");
    /** The live layer's readiness, which its host and its layout fonts acknowledge. */
    const ready = () => (runtime as unknown as { layers: SceneLayers }).layers.get(liveLayer.guid)?.ready === true;
    return { runtime, liveLayer, world: runtime.getWorld(), rect, clip, published: () => layouts().length, glyphRequests, ready };
  }

  /** A host's canvas, as a font source: every glyph 0.5 em wide, a snowman 2 em. */
  const hostCanvas: Text2DFontSource = {
    glyph: (_stack, ch) => ({ width: ch === "☃" ? 200 : 50, ascent: 80, descent: 20 }),
    pixelGlyph: () => null,
    pixelLine: () => null,
  };
  /** The layout fonts that host measured at load: the base characters of the default face, which hold no snowman. */
  function hostFonts(): Text2DLayoutFonts {
    return {
      fontDefaultGuid: null, fontCssStack: "Body", fontCssStackByGuid: {}, fontPixelSize: 0, fontPixelSizeByGuid: {}, msdf: {},
      table: measureText2DFontMetricsTable(hostCanvas, text2DGlyphRequests([{ stack: "Body", pixelSize: 0 }])),
    };
  }
  /** A Size to Content panel around one label. */
  function labelLayer(text: string) {
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("panel", "panel", { classId: "SceneLayerActor",
        components: [{ id: "surface", classId: "2DPanelComponent", properties: { layoutContainer: { paddingLeft: 10, paddingTop: 10, paddingRight: 10, paddingBottom: 10, sizeToContent: true } } }] }),
      createActor("label", "label", { classId: "SceneLayerActor", parentId: "panel", components: [{ id: "text", classId: "2DTextComponent", properties: { text, size: 40, wrapWidth: 0, wrapHeight: 0 } }] }),
    ];
    return layer;
  }

  it("asks its host once for a glyph its layout fonts lack, then lays out once more exactly as the host measures it", () => {
    const layer = labelLayer("Hi");
    const session = play(layer, { text2dLayoutFonts: hostFonts() });
    try {
      const label = session.world.findActor(`${session.liveLayer.guid}:label`)!.components[0]!;
      label.setVariable("text", "Hi ☃");
      session.runtime.tick();
      // The snowman is estimated for this layout, and asked for once.
      const estimated = session.rect("label", "text").width;
      expect(session.glyphRequests()).toHaveLength(1);
      expect(session.glyphRequests()[0]!.requests).toEqual([{ stack: "Body", pixelSize: 0, ch: "☃", variant: 0 }]);
      for (let tick = 0; tick < 3; tick++) session.runtime.tick();
      expect(session.glyphRequests()).toHaveLength(1);
      // The host answers with what it measured: one layout more, matching the editor laying the same text out.
      const published = session.published();
      session.runtime.addText2DGlyphs(measureText2DFontMetricsTable(hostCanvas, session.glyphRequests()[0]!.requests));
      session.runtime.tick();
      expect(session.published()).toBe(published + 1);
      layer.actors[1]!.components[0]!.properties.text = "Hi ☃";
      const editor = resolveOverlayLayout(layer.actors, { text: { fonts: text2DLayoutFontCatalog(hostFonts()), source: hostCanvas } }).entries;
      expect(session.rect("label", "text")).toEqual(editor.get(overlayLayoutKey("label", "text"))!.rect);
      expect(session.rect("panel", "surface")).toEqual(editor.get(overlayLayoutKey("panel", "surface"))!.rect);
      expect(session.rect("label", "text").width).toBeGreaterThan(estimated);
      // Nothing more to ask or lay out; writing the same glyph again asks nothing either.
      for (let tick = 0; tick < 3; tick++) session.runtime.tick();
      expect(session.published()).toBe(published + 1);
      label.setVariable("text", "☃");
      session.runtime.tick();
      expect(session.glyphRequests()).toHaveLength(1);
    } finally { session.runtime.stop(); }
  });

  it("holds a layer's readiness until a host that measures the layout fonts after the load sends them", () => {
    const layer = labelLayer("Hi ☃");
    const session = play(layer, { text2dLayoutFontsPending: true });
    try {
      for (let tick = 0; tick < 3; tick++) session.runtime.tick();
      expect(session.ready()).toBe(false);
      session.runtime.addText2DLayoutFonts(hostFonts());
      session.runtime.addText2DGlyphs(measureText2DFontMetricsTable(hostCanvas, [{ stack: "Body", pixelSize: 0, ch: "☃", variant: 0 }]));
      expect(session.ready()).toBe(true);
      // The first layout after it is the host's measure, not an estimate.
      session.runtime.tick();
      const editor = resolveOverlayLayout(layer.actors, { text: { fonts: text2DLayoutFontCatalog(hostFonts()), source: hostCanvas } }).entries;
      expect(session.rect("label", "text")).toEqual(editor.get(overlayLayoutKey("label", "text"))!.rect);
      expect(session.glyphRequests()).toHaveLength(0);
    } finally { session.runtime.stop(); }
  });

  it("readies a held layer when its host measures no layout fonts", () => {
    const session = play(labelLayer("Hi"), { text2dLayoutFontsPending: true });
    try {
      session.runtime.tick();
      expect(session.ready()).toBe(false);
      session.runtime.addText2DLayoutFonts(null);
      expect(session.ready()).toBe(true);
    } finally { session.runtime.stop(); }
  });

  it("sends every panel component of an actor to the renderer sliced for its own drawn size", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("owner", "owner", { classId: "SceneLayerActor", transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] }, components: [
      { id: "back", classId: "2DPanelComponent", properties: {} },
      { id: "inset", classId: "2DPanelComponent", parentId: "back", properties: { layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "center", paddingLeft: 50, paddingRight: 50 }, layoutSize: { minHeight: 100 } } },
    ] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      runtime.createSceneLayer("hud");
      runtime.start(); runtime.tick();
      const assignment = commands.filter((command): command is Extract<CommandMessage, { type: "assignMesh" }> => command.type === "assignMesh" && !!command.parts).at(-1)!;
      const dest = (componentId: string) => assignment.parts!.find(part => part.componentId === componentId)?.overlayPanel;
      expect(dest("back")).toMatchObject({ destWidth: 4, destHeight: 2 });
      expect(dest("inset")).toMatchObject({ destWidth: 3, destHeight: 1 });
    } finally { runtime.stop(); }
  });

  it("lays a layer out in Play exactly as the editor does", () => {
    const layer = flexLayer();
    const session = play(layer);
    try {
      // The editor lays the authored document out, with every reveal whole; the typing text is still revealing in Play.
      const editor = resolveOverlayLayout(layer.actors).entries;
      for (const [actorId, componentId] of [["title", "text"], ["one", "surface"], ["two", "surface"], ["button", "surface"], ["label", "text"]] as const) {
        expect(session.rect(actorId, componentId)).toEqual(editor.get(overlayLayoutKey(actorId, componentId))!.rect);
      }
    } finally { session.runtime.stop(); }
  });

  it("lays a placed button out to its text in Play as the editor does, whatever its scale or Size to Content", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("box", "box", { classId: "SceneLayerActor", components: [{ id: "overlay", classId: "2DOverlayBoxComponent", properties: { width: 1000, height: 1000 } }] }),
      createActor("button", "button", { classId: "SceneLayerActor", parentId: "box", transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [3, 2, 1] },
        components: [{ id: "hit", classId: "2DButtonComponent", properties: {} }] }),
      createActor("label", "label", { classId: "SceneLayerActor", parentId: "button",
        components: [{ id: "text", classId: "2DTextComponent", properties: { text: "A longer label", size: 32, wrapWidth: 0, wrapHeight: 0, autoWrap: true } }] }),
    ];
    const session = play(layer);
    try {
      const editor = resolveOverlayLayout(layer.actors).entries;
      for (const [actorId, componentId] of [["button", "hit"], ["label", "text"]] as const) {
        expect(session.rect(actorId, componentId)).toEqual(editor.get(overlayLayoutKey(actorId, componentId))!.rect);
      }
      const hugged = session.rect("button", "hit");
      expect(hugged.width).toBeCloseTo(session.rect("label", "text").width);
      const button = session.world.findActor(`${session.liveLayer.guid}:button`)!;
      const write = (owner: { setVariable(name: string, value: unknown): void }, name: string, value: unknown) => owner.setVariable(name, value);
      // Placed, its content always sizes it: Size to Content reads true and a write of it changes nothing.
      expect(scriptLayoutBlock(session.world, button, "container")).toMatchObject({ sizeToContent: true });
      expect(scriptLayoutBlock(session.world, button.components[0]!, "container")).toMatchObject({ sizeToContent: true });
      setScriptLayoutBlock(button, "container", { sizeToContent: false }, write, session.world);
      session.runtime.tick();
      expect(button.components[0]!.getVariable("layoutContainer")).toBeUndefined();
      expect(button.getVariable("layoutContainer")).toBeUndefined();
      expect(session.rect("button", "hit")).toEqual(hugged);
      // The actor and its button share one Content Padding: set on the actor it is stored on the button, read from
      // either, and grows the button around its placed label.
      setScriptLayoutBlock(button, "container", { padding: { x: 50, y: 20, z: 50, w: 20 } }, write, session.world);
      session.runtime.tick();
      expect(button.getVariable("layoutContainer")).toBeUndefined();
      expect(button.components[0]!.getVariable("layoutContainer")).toEqual({ paddingLeft: 50, paddingTop: 20, paddingRight: 50, paddingBottom: 20 });
      expect(scriptLayoutBlock(session.world, button, "container")).toMatchObject({ padding: { x: 50, y: 20, z: 50, w: 20 } });
      expect(session.rect("button", "hit").width).toBeCloseTo(hugged.width + 100);
      expect(session.rect("button", "hit").height).toBeCloseTo(hugged.height + 40);
      // Set on the button component, the actor reads the same value and the label follows.
      setScriptLayoutBlock(button.components[0]!, "container", { padding: { x: 10, y: 0, z: 10, w: 0 } }, write, session.world);
      session.runtime.tick();
      expect(scriptLayoutBlock(session.world, button, "container")).toMatchObject({ padding: { x: 10, y: 0, z: 10, w: 0 } });
      expect(session.rect("button", "hit").width).toBeCloseTo(hugged.width + 20);
    } finally { session.runtime.stop(); }
  });

  it("sets the padding of an actor's root layout box through the actor, as through the box", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("list", "list", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DVerticalBoxComponent", properties: { width: 400, height: 300, paddingLeft: 5 } }] }),
      createActor("item", "item", { classId: "SceneLayerActor", parentId: "list", components: [{ id: "slider", classId: "2DSliderComponent", properties: {} }] }),
    ];
    const session = play(layer);
    try {
      const list = session.world.findActor(`${session.liveLayer.guid}:list`)!, box = list.components[0]!;
      expect(scriptLayoutBlock(session.world, list, "container")).toMatchObject({ padding: { x: 5, y: 0, z: 0, w: 0 }, sizeToContent: false });
      setScriptLayoutBlock(list, "container", { padding: { x: 50, y: 40, z: 50, w: -1 } }, (owner, name, value) => owner.setVariable(name, value), session.world);
      session.runtime.tick();
      expect(list.getVariable("layoutContainer")).toBeUndefined();
      for (const target of [list, box]) expect(scriptLayoutBlock(session.world, target, "container")).toMatchObject({ padding: { x: 50, y: 40, z: 50, w: 0 } });
      // The item fills the box's width less its padding, from the top less its padding.
      expect(session.rect("item", "slider")).toMatchObject({ width: 300, y: 80 });
    } finally { session.runtime.stop(); }
  });

  it("reads the defaults for an object that is no layer element, such as a Scene Layer Script's Self", () => {
    const session = play(createDefaultSceneLayer());
    try {
      for (const target of [session.liveLayer, null, undefined]) {
        expect(scriptLayoutBlock(session.world, target, "slot")).toEqual({
          horizontalAlignment: "center", verticalAlignment: "center", padding: { x: 0, y: 0, z: 0, w: 0 }, size: "auto", fillWeight: 1,
          fillEmptySpace: false, row: 0, column: 0, rowSpan: 1, columnSpan: 1, slotName: "",
        });
        expect(scriptLayoutBlock(session.world, target, "container")).toEqual({ padding: { x: 0, y: 0, z: 0, w: 0 }, sizeToContent: false, clipping: "inherit" });
        expect(scriptLayoutBlock(session.world, target, "size")).toEqual({ minWidth: -1, maxWidth: -1, minHeight: -1, maxHeight: -1 });
        expect(scriptLayoutBlock(session.world, target, "canvas")).toEqual({ anchorMin: { x: 0.5, y: 0.5 }, anchorMax: { x: 0.5, y: 0.5 }, alignment: { x: 0.5, y: 0.5 } });
      }
    } finally { session.runtime.stop(); }
  });

  it("reads a top-level actor's Canvas slot with the Root Anchor for unset anchors, and a child's as the centre", () => {
    const layer = createDefaultSceneLayer();
    layer.settings.canvas = { ...layer.settings.canvas, rootAnchor: "topLeft" };
    layer.actors = [
      createActor("bar", "bar", { classId: "SceneLayerActor", canvasSlot: { anchorMinX: 0, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0, alignmentY: 0 } }),
      createActor("plain", "plain", { classId: "SceneLayerActor" }),
      createActor("child", "child", { classId: "SceneLayerActor", parentId: "bar" }),
    ];
    const session = play(layer);
    try {
      const actor = (id: string) => session.world.findActor(`${session.liveLayer.guid}:${id}`)!;
      expect(scriptLayoutBlock(session.world, actor("bar"), "canvas")).toEqual({ anchorMin: { x: 0, y: 0 }, anchorMax: { x: 1, y: 0 }, alignment: { x: 0.5, y: 0 } });
      expect(scriptLayoutBlock(session.world, actor("plain"), "canvas")).toEqual({ anchorMin: { x: 0, y: 0 }, anchorMax: { x: 0, y: 0 }, alignment: { x: 0.5, y: 0.5 } });
      expect(scriptLayoutBlock(session.world, actor("child"), "canvas")).toMatchObject({ alignment: { x: 0.5, y: 0.5 } });
      // A write clamps to the canvas and keeps Max at least Min.
      const warnings: string[] = [];
      setScriptLayoutBlock(actor("plain"), "canvas", { anchorMin: { x: 0.8, y: -1 }, anchorMax: { x: 0.2, y: 2 } }, (owner, name, value) => owner.setVariable(name, value), session.world, (message) => warnings.push(message));
      expect(actor("plain").getVariable("canvasSlot")).toEqual({ anchorMinX: 0.8, anchorMinY: 0, anchorMaxX: 0.8, anchorMaxY: 1 });
      setScriptLayoutBlock(actor("child"), "canvas", { alignment: { x: 0, y: 0 } }, (owner, name, value) => owner.setVariable(name, value), session.world, (message) => warnings.push(message));
      expect(warnings).toHaveLength(1);
    } finally { session.runtime.stop(); }
  });

  it("reads and writes a free button's Size to Content on its visual", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("button", "button", { classId: "SceneLayerActor", transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [3, 2, 1] },
        components: [{ id: "hit", classId: "2DButtonComponent", properties: { layoutContainer: { sizeToContent: true } } }] }),
      createActor("label", "label", { classId: "SceneLayerActor", parentId: "button",
        components: [{ id: "text", classId: "2DTextComponent", properties: { text: "A longer label", size: 32, wrapWidth: 0, wrapHeight: 0, autoWrap: true } }] }),
    ];
    const session = play(layer);
    try {
      expect(session.rect("button", "hit").width).toBeCloseTo(session.rect("label", "text").width);
      const button = session.world.findActor(`${session.liveLayer.guid}:button`)!;
      const write = (owner: { setVariable(name: string, value: unknown): void }, name: string, value: unknown) => owner.setVariable(name, value);
      // The actor and its button are one element: its Size to Content is read from the button and written to it.
      expect(scriptLayoutBlock(session.world, button, "container")).toMatchObject({ sizeToContent: true });
      setScriptLayoutBlock(button, "container", { sizeToContent: false }, write, session.world);
      session.runtime.tick();
      expect(button.components[0]!.getVariable("layoutContainer")).toBeUndefined();
      expect(scriptLayoutBlock(session.world, button, "container")).toMatchObject({ sizeToContent: false });
      // Its own 300 × 200 px again, the text wrapping inside it.
      expect(session.rect("button", "hit")).toMatchObject({ width: 300, height: 200 });
      expect(session.rect("label", "text").width).toBeLessThanOrEqual(300);
    } finally { session.runtime.stop(); }
  });

  it("grows and shrinks a Size to Content button as a script sets its text", () => {
    const session = play(flexLayer("Go"));
    try {
      const label = session.world.findActor(`${session.liveLayer.guid}:label`)!.components[0]!;
      const width = () => session.rect("button", "surface").width;
      const short = width();
      label.setVariable("text", "A much longer label");
      session.runtime.tick();
      const long = width();
      expect(long).toBeGreaterThan(short);
      // Its parents grow with it: the column and the panel around it.
      expect(session.rect("panel", "surface").width).toBeCloseTo(Math.max(long, session.rect("row", "box").width) + 20);
      label.setVariable("text", "Go");
      session.runtime.tick();
      expect(width()).toBe(short);
    } finally { session.runtime.stop(); }
  });

  it("lays out again as a Size to Revealed text reveals, only on ticks that start a character, until it is whole", () => {
    const session = play(flexLayer());
    try {
      const widths: number[] = [];
      let published = session.published(), ticks = 0, layoutsWhileRevealing = 0;
      for (; ticks < 60; ticks++) {
        session.runtime.tick();
        if (session.published() > published) layoutsWhileRevealing++;
        published = session.published();
        widths.push(session.rect("typing", "surface").width);
      }
      // "Typing out": ten characters, one every 0.05 s, three ticks each: far fewer layouts than ticks.
      expect(layoutsWhileRevealing).toBeGreaterThan(3);
      expect(layoutsWhileRevealing).toBeLessThan(15);
      expect(widths.every((width, index) => index === 0 || width >= widths[index - 1]!)).toBe(true);
      const whole = resolveOverlayLayout(flexLayer().actors).entries.get(overlayLayoutKey("typing", "surface"))!.rect.width;
      expect(widths.at(-1)).toBeCloseTo(whole);
      expect(widths[0]).toBeLessThan(whole);
      // Steady once whole: nothing lays out again.
      for (let tick = 0; tick < 5; tick++) session.runtime.tick();
      expect(session.published()).toBe(published);
    } finally { session.runtime.stop(); }
  });

  it("lays out again after a script writes a slot or a size limit in pixels, and not after an unrelated write", () => {
    const session = play(flexLayer());
    try {
      for (let tick = 0; tick < 60; tick++) session.runtime.tick();
      const button = session.world.findActor(`${session.liveLayer.guid}:button`)!, title = session.world.findActor(`${session.liveLayer.guid}:title`)!;
      const write = (owner: { setVariable(name: string, value: unknown): void }, name: string, value: unknown) => owner.setVariable(name, value);
      const before = session.published(), width = session.rect("title", "text").width;
      button.setVariable("score", 10);
      session.runtime.tick();
      expect(session.published()).toBe(before);
      // The title fills the column's width by default; Left gives it its own.
      setScriptLayoutBlock(title, "slot", { horizontalAlignment: "left" }, write);
      session.runtime.tick();
      expect(session.published()).toBe(before + 1);
      expect(session.rect("title", "text").width).toBeLessThan(width);
      expect(scriptLayoutBlock(session.world, title, "slot")).toMatchObject({ horizontalAlignment: "left", verticalAlignment: "fill", size: "auto" });
      // Slot Padding is pixels: 30 px on the left moves it 30 px, and reads back as written.
      const left = session.rect("title", "text").x;
      setScriptLayoutBlock(title, "slot", { padding: { x: 30, y: 0, z: 0, w: 0 } }, write);
      session.runtime.tick();
      expect(session.rect("title", "text").x).toBeCloseTo(left + 30);
      expect(scriptLayoutBlock(session.world, title, "slot")).toMatchObject({ padding: { x: 30, y: 0, z: 0, w: 0 } });
      setScriptLayoutBlock(button, "size", { maxWidth: 50 }, write);
      session.runtime.tick();
      expect(session.rect("button", "surface").width).toBe(50);
      expect(scriptLayoutBlock(session.world, button, "size")).toMatchObject({ maxWidth: 50, minWidth: -1 });
    } finally { session.runtime.stop(); }
  });

  it("lays out again as a script sets a Grid Panel's Column Fill or a Scale Box's Stretch, and not for the same values", () => {
    const layer = createDefaultSceneLayer();
    const cell = (id: string, parentId: string, column: number) => createActor(id, id, { classId: "SceneLayerActor", parentId,
      layoutSlot: { column, horizontalAlignment: "fill", verticalAlignment: "fill" }, components: [{ id: "surface", classId: "2DPanelComponent", properties: {} }] });
    layer.actors = [
      createActor("grid", "grid", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DGridPanelComponent", properties: { width: 400, height: 100, columnFill: [1, 1] } }] }),
      cell("left", "grid", 0), cell("right", "grid", 1),
      createActor("scaler", "scaler", { classId: "SceneLayerActor", transform: { position: [0, 300, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        components: [{ id: "box", classId: "2DScaleBoxComponent", properties: { width: 400, height: 200, stretch: "none" } }] }),
      createActor("label", "label", { classId: "SceneLayerActor", parentId: "scaler", components: [{ id: "text", classId: "2DTextComponent", properties: { text: "Hi", size: 32, wrapWidth: 0, wrapHeight: 0 } }] }),
    ];
    const session = play(layer);
    try {
      expect(session.rect("left", "surface").width).toBeCloseTo(200);
      const grid = session.world.findActor(`${session.liveLayer.guid}:grid`)!.components[0]!;
      const scaler = session.world.findActor(`${session.liveLayer.guid}:scaler`)!.components[0]!;
      const label = session.world.findActor(`${session.liveLayer.guid}:label`)!;
      const before = session.published();
      grid.setVariable("columnFill", [1, 3]);
      session.runtime.tick();
      expect(session.published()).toBe(before + 1);
      expect(session.rect("left", "surface").width).toBeCloseTo(100);
      expect(session.rect("right", "surface").width).toBeCloseTo(300);
      grid.setVariable("columnFill", [1, 3]);
      session.runtime.tick();
      expect(session.published()).toBe(before + 1);
      const unscaled = actorWorldTransform(label, session.world.liveActorsByGuid())!.scale.x;
      scaler.setVariable("stretch", "userSpecified");
      scaler.setVariable("userSpecifiedScale", 2);
      session.runtime.tick();
      expect(session.published()).toBe(before + 2);
      // The text is laid out at its own size and drawn twice as large.
      expect(actorWorldTransform(label, session.world.liveActorsByGuid())!.scale.x).toBeCloseTo(unscaled * 2);
    } finally { session.runtime.stop(); }
  });

  it("moves a grid child as a script sets its cell, and reads a slot's cell, spans and Fill Empty Space back", () => {
    const layer = createDefaultSceneLayer();
    const cell = (id: string, layoutSlot: Record<string, unknown>) => createActor(id, id, { classId: "SceneLayerActor", parentId: "grid",
      layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "fill", ...layoutSlot }, components: [{ id: "surface", classId: "2DPanelComponent", properties: {} }] });
    layer.actors = [
      createActor("grid", "grid", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DGridPanelComponent", properties: { width: 400, height: 200, columnFill: [1, 1], rowFill: [1, 1] } }] }),
      cell("a", {}), cell("b", { column: 1 }),
    ];
    const session = play(layer);
    try {
      const a = session.world.findActor(`${session.liveLayer.guid}:a`)!;
      const write = (owner: { setVariable(name: string, value: unknown): void }, name: string, value: unknown) => owner.setVariable(name, value);
      expect(scriptLayoutBlock(session.world, a, "slot")).toMatchObject({ row: 0, column: 0, rowSpan: 1, columnSpan: 1, fillEmptySpace: false });
      expect(session.rect("a", "surface").width).toBeCloseTo(200);
      const before = session.published();
      setScriptLayoutBlock(a, "slot", { row: 1, columnSpan: 2 }, write);
      session.runtime.tick();
      expect(session.published()).toBe(before + 1);
      expect(session.rect("a", "surface").width).toBeCloseTo(400);
      expect(session.rect("a", "surface").y).toBeLessThan(session.rect("b", "surface").y);
      // A negative row or a span below 1 leaves the field. Fill Empty Space is stored for a Wrap Box parent; a grid reads it as off.
      setScriptLayoutBlock(a, "slot", { row: -1, rowSpan: 0, fillEmptySpace: true }, write);
      expect(scriptLayoutBlock(session.world, a, "slot")).toMatchObject({ row: 1, column: 0, rowSpan: 1, columnSpan: 2, fillEmptySpace: false });
      expect(a.getVariable("layoutSlot")).toMatchObject({ row: 1, columnSpan: 2, fillEmptySpace: true });
    } finally { session.runtime.stop(); }
  });

  describe("2D Named Slots", () => {
    const text = (id: string, value: string) => ({ id: "text", classId: "2DTextComponent", properties: { text: value, size: 32, wrapWidth: 0, wrapHeight: 0 } });
    /** A card: a fixed Vertical Box holding a header and the Named Slots "Content" and "Footer", and children asking for them. */
    function cardLayer() {
      const layer = createDefaultSceneLayer();
      const left = { layoutSlot: { horizontalAlignment: "left" } };
      layer.actors = [
        createActor("card", "card", { classId: "SceneLayerActor", components: [
          { id: "frame", classId: "2DVerticalBoxComponent", properties: { width: 400, height: 300 } },
          { id: "header", classId: "2DTextComponent", parentId: "frame", properties: { ...text("header", "Ab").properties, ...left } },
          { id: "content", classId: "2DNamedSlotComponent", parentId: "frame", properties: { slotName: "Content", ...left } },
          { id: "footer", classId: "2DNamedSlotComponent", parentId: "frame", properties: { slotName: "Footer", ...left } },
        ] }),
        createActor("item", "item", { classId: "SceneLayerActor", parentId: "card", layoutSlot: { slotName: "Footer" }, components: [text("text", "Xyz")] }),
        createActor("plain", "plain", { classId: "SceneLayerActor", parentId: "card", components: [text("text", "Q")] }),
      ];
      return layer;
    }

    it("routes children into Named Slots in Play exactly as the editor does", () => {
      const layer = cardLayer();
      const session = play(layer);
      try {
        const editor = resolveOverlayLayout(layer.actors, {}).entries;
        for (const [actorId, componentId] of [["card", "header"], ["card", "content"], ["card", "footer"], ["item", "text"], ["plain", "text"]] as const) {
          expect(session.rect(actorId, componentId)).toEqual(editor.get(overlayLayoutKey(actorId, componentId))!.rect);
        }
        expect(session.rect("item", "text").y).toBeCloseTo(session.rect("card", "footer").y);
      } finally { session.runtime.stop(); }
    });

    it("routes an actor spawned with a slot name, and moves a child as a script sets or clears its Slot Name", () => {
      const session = play(cardLayer());
      try {
        const world = session.world, guid = session.liveLayer.guid;
        const card = world.findActor(`${guid}:card`)!;
        const spawned = world.createActor({ guid: `${guid}:spawned`, classId: "SceneLayerActor", sceneLayerId: guid, variables: { parentId: card.guid, layoutSlot: { slotName: "Content" } } });
        spawned.attachComponent(world.createComponent({ guid: "spawned-text", classId: "2DTextComponent", variables: { text: "Spawned", size: 32, wrapWidth: 0, wrapHeight: 0 } }));
        world.spawnActorNow(spawned);
        session.runtime.tick();
        // The empty slot now hugs the spawned text, which sits in it (a Left / Top cell the text fills exactly).
        const content = () => session.rect("card", "content");
        expect(content().width).toBeGreaterThan(0);
        const at = actorWorldTransform(spawned, world.liveActorsByGuid())!.position;
        expect([at.x, at.y]).toEqual([expect.closeTo(content().x, 6), expect.closeTo(content().y, 6)]);

        const item = world.findActor(`${guid}:item`)!;
        const write = (owner: { setVariable(name: string, value: unknown): void }, name: string, value: unknown) => owner.setVariable(name, value);
        expect(scriptLayoutBlock(world, item, "slot")).toMatchObject({ slotName: "Footer", horizontalAlignment: "left", verticalAlignment: "top" });
        setScriptLayoutBlock(item, "slot", { slotName: "" }, write);
        session.runtime.tick();
        expect(item.getVariable("layoutSlot")).toBeUndefined();
        expect(scriptLayoutBlock(world, item, "slot")).toMatchObject({ slotName: "", horizontalAlignment: "fill" });
        expect(session.rect("card", "footer").width).toBe(0);
        setScriptLayoutBlock(item, "slot", { slotName: "Content" }, write);
        session.runtime.tick();
        expect(session.rect("item", "text").y).toBeCloseTo(content().y);
      } finally { session.runtime.stop(); }
    });
  });

  it("gives an unwrapped Ellipsis text its cell's box in Play as the editor does, and sends its renderer the box and line wrap", () => {
    const layer = labelLayer("A label much wider than its panel");
    layer.actors[0] = { ...layer.actors[0]!, components: [{ id: "surface", classId: "2DPanelComponent", properties: {} }], transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 0.5, 1] } };
    Object.assign(layer.actors[1]!.components[0]!.properties, { autoWrap: false, overflowPolicy: "ellipsis" });
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const live = runtime.createSceneLayer("hud")!;
      runtime.start(); runtime.tick();
      const text2d = () => commands.filter((command): command is Extract<CommandMessage, { type: "assignMesh" }> => command.type === "assignMesh" && command.text2d !== undefined).at(-1)!.text2d!;
      const editor = resolveOverlayLayout(layer.actors, {});
      const laid = editor.actors.find(actor => actor.id === "label")!.components[0]!.properties;
      // The panel's 100-pixel cell is the text's box; its lines break nowhere.
      expect(laid).toMatchObject({ wrapWidth: 100, layoutLineWrap: 0 });
      expect(text2d()).toMatchObject({ wrapWidth: 100, layoutLineWrap: 0, overflowPolicy: "ellipsis" });
      // Back to Overflow (a script write): the text keeps its lines' size again and the line wrap goes.
      const label = runtime.getWorld().findActor(`${live.guid}:label`)!.components[0]!;
      label.setVariable("overflowPolicy", "overflow");
      runtime.tick();
      expect(text2d()).not.toHaveProperty("layoutLineWrap");
      expect(text2d()).not.toHaveProperty("overflowPolicy");
      expect(text2d().wrapWidth).toBe(0);
      expect(label.getVariable("layoutLineWrap")).toBeUndefined();
    } finally { runtime.stop(); }
  });

  it("carries a Clip container's clip on its contents' layout entries, and lays out again when a script sets Clipping", () => {
    const layer = labelLayer("A label much wider than its panel");
    layer.actors[0] = { ...layer.actors[0]!, components: [{ id: "surface", classId: "2DPanelComponent", properties: {} }], transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 0.5, 1] } };
    // A text that does not wrap automatically keeps its size in the smaller panel.
    layer.actors[1]!.components[0]!.properties.autoWrap = false;
    const session = play(layer);
    try {
      const panel = session.world.findActor(`${session.liveLayer.guid}:panel`)!;
      const write = (owner: { setVariable(name: string, value: unknown): void }, name: string, value: unknown) => owner.setVariable(name, value);
      expect(scriptLayoutBlock(session.world, panel, "container")).toMatchObject({ clipping: "inherit" });
      const before = session.published();
      setScriptLayoutBlock(panel, "container", { clipping: "clip" }, write);
      session.runtime.tick();
      expect(session.published()).toBe(before + 1);
      expect(scriptLayoutBlock(session.world, panel, "container")).toMatchObject({ clipping: "clip" });
      // The label keeps its laid-out size: only what draws of it is clipped to the panel.
      expect(session.rect("label", "text").width).toBeGreaterThan(100);
      expect(session.clip("label", "text")).toEqual({ x: 0, y: 0, width: 100, height: 50 });
      expect(session.clip("panel", "surface")).toBeNull();
      setScriptLayoutBlock(panel, "container", { clipping: "overflow" }, write);
      session.runtime.tick();
      expect(session.published()).toBe(before + 2);
      expect(session.clip("label", "text")).toBeNull();
      // An unknown value leaves it as it was.
      setScriptLayoutBlock(panel, "container", { clipping: "sometimes" }, write);
      session.runtime.tick();
      expect(session.published()).toBe(before + 2);
    } finally { session.runtime.stop(); }
  });
});

describe("Scene Layer layouts and scripts", () => {
  /** Plays the `layers` (their actors by asset guid) with a Class "Probe" whose events run `bodies`, each given `ctx`, and an empty Class "Row". */
  async function scripted(layers: Record<string, SerializedActor[]>, bodies: Record<string, string> = {}) {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), onCommand: command => commands.push(command),
      sceneLayerLibrary: Object.fromEntries(Object.entries(layers).map(([guid, actors]) => [guid, { ...createDefaultSceneLayer(), actors }])),
    });
    await runtime.loadScripts([
      { assetGuid: "probe", classId: "Probe", parentClassId: "SceneLayerActor", anchors: [],
        source: Object.entries(bodies).map(([event, body]) => `export function ${event}(ctx) { ${body} }`).join("\n"),
        entryPoints: Object.keys(bodies).map(event => ({ name: event, event, isAsync: false })) },
      { assetGuid: "row", classId: "Row", parentClassId: "SceneLayerActor", source: "", anchors: [], entryPoints: [] },
    ]);
    runtime.realizePlayWorld();
    runtime.start();
    const show = (guid: string) => {
      const layer = runtime.createSceneLayer(guid)!;
      runtime.tick(); runtime.tick();
      const layouts = () => commands.filter((command): command is Extract<CommandMessage, { type: "sceneLayerLayout" }> => command.type === "sceneLayerLayout" && command.layerId === layer.guid);
      const actor = (id: string) => runtime.getWorld().findActor(`${layer.guid}:${id}`)!;
      return {
        layer, layouts, actor,
        rect: (id: string) => layouts().at(-1)!.entries.find(entry => entry.actorId === `${layer.guid}:${id}` && !entry.componentId)!.rect,
        /** Runs a Probe event outside a tick, as a click does. */
        call: (id: string, event: string) => runtime.invokeScriptEvent("Probe", event, actor(id)),
      };
    };
    return { runtime, commands, show };
  }
  const element = (id: string, classId: string, properties: Record<string, unknown> = {}, extra: Partial<SerializedActor> = {}) =>
    createActor(id, id, { classId: "SceneLayerActor", ...extra, components: [{ id: `${id}-part`, classId, properties }] });
  const label = (id: string, parentId: string | null = null, text = "1") => element(id, "2DTextComponent", { text, size: 32, wrapWidth: 0, wrapHeight: 0 }, { parentId });

  it("lays a layer out once for every text a script sets in a tick or an event, and first when it reads Get Canvas Position", async () => {
    const setAll = (text: string) => `for (const label of ctx.getAllComponentsOfType("2DTextComponent")) ctx.callComponentFunction(label, "setText", { text: "${text}" });`;
    const { runtime, show } = await scripted({
      hud: [element("list", "2DVerticalBoxComponent", { widthMode: "content", heightMode: "content" }, { classId: "Probe" }),
        ...Array.from({ length: 20 }, (_, index) => label(`row${index}`, "list"))],
    }, {
      onTick: `if (ctx.$getVariable("pending")) { ctx.$setVariable("pending", false); ${setAll("20")} }`,
      Fill: setAll("300"),
      Measure: `${setAll("4000")} ctx.$setVariable("width", ctx.getCanvasPosition(ctx.self).size.x);`,
    });
    try {
      const hud = show("hud"), before = hud.layouts().length;
      hud.actor("list").setVariable("pending", true);
      runtime.tick();
      expect(hud.layouts()).toHaveLength(before + 1);
      // Outside a tick it lays out when the event is over, a tick coming or not (a paused session).
      hud.call("list", "Fill");
      await Promise.resolve();
      expect(hud.layouts()).toHaveLength(before + 2);
      const width = hud.rect("list").width;
      hud.call("list", "Measure");
      expect(hud.actor("list").getVariable("width")).toBeGreaterThan(width);
      expect(hud.actor("list").getVariable("width")).toBe(hud.rect("list").width);
      await Promise.resolve();
      runtime.tick();
      expect(hud.layouts()).toHaveLength(before + 3);
    } finally { runtime.stop(); }
  });

  it.each([
    ["Set Element Visibility on a component", 'ctx.setElementVisibility(gap, "collapsed");', -120],
    ["Set Visibility", "ctx.setComponentVisible(gap, false, false);", -120],
    ["Set Actor Hidden in Game", "ctx.setActorHidden(gap.owner, true);", -120],
    ["Set Slot Padding on an actor", 'ctx.setLayoutBlock(icon, "slot", { padding: { x: 30, y: 0, z: 0, w: 0 } });', 30],
  ])("lays out what %s changed before Get Canvas Position reads it in the same graph", async (_node, write, moved) => {
    const { runtime, show } = await scripted({
      hud: [element("bar", "2DHorizontalBoxComponent", { width: 200, height: 40 }, { classId: "Probe" }),
        element("gap", "2DSpacerComponent", { width: 120, height: 40 }, { parentId: "bar" }), element("icon", "2DTextureComponent", {}, { parentId: "bar" })],
    }, {
      Write: `const gap = ctx.getFirstComponentOfType("2DSpacerComponent"), icon = ctx.getFirstComponentOfType("2DTextureComponent").owner;
        const before = ctx.getCanvasPosition(icon).position.x; ${write} ctx.$setVariable("moved", ctx.getCanvasPosition(icon).position.x - before);`,
    });
    try {
      const hud = show("hud");
      hud.call("bar", "Write");
      expect(hud.actor("bar").getVariable("moved")).toBe(moved);
    } finally { runtime.stop(); }
  });

  it.each(["2DVirtualizedListComponent", "2DVirtualizedGridComponent"])("makes the items of a %s in the graph that sets its Item Count", async (classId) => {
    const { runtime, show } = await scripted({
      hud: [element("items", classId, { width: 300, height: 120, itemWidth: 300, itemHeight: 40, itemClassId: "Row", itemCount: 0, columns: 1, overscan: 0 }, { classId: "Probe" })],
    }, { Fill: 'ctx.$setVariableOn(ctx.getComponentById(ctx.self, "items-part"), "itemCount", 3); ctx.$setVariable("rows", ctx.getAllActorsOfClass("Row").length);' });
    try {
      const hud = show("hud");
      hud.call("items", "Fill");
      expect(hud.actor("items").getVariable("rows")).toBe(3);
    } finally { runtime.stop(); }
  });

  it("removes and adds a Virtualized List's items between ticks, naming the last pose that still lists each one", async () => {
    const { runtime, commands, show } = await scripted({
      hud: [element("items", "2DVirtualizedListComponent", { width: 300, height: 120, itemHeight: 40, itemClassId: "Row", itemCount: 3, overscan: 0 }, { classId: "Probe" })],
    }, Object.fromEntries([1, 2].map((count) => [`Show${count}`, `ctx.$setVariableOn(ctx.getComponentById(ctx.self, "items-part"), "itemCount", ${count});`])));
    /** What a post sends now: the last pose written. */
    const pose = () => {
      const buffer = new Float32Array(snapshotFloatCount(runtime.snapshotCapacity));
      expect(runtime.copySnapshot(buffer)).toBe(true);
      return { serial: snapshotDirtyView(buffer, runtime.snapshotCapacity)![0]!,
        slots: Array.from({ length: readSnapshotHeader(buffer).actorCount }, (_, row) => readActorSlot(buffer, row).slotId) };
    };
    try {
      const hud = show("hud");
      commands.length = 0;
      hud.call("items", "Show1");
      const despawns = commands.filter((command) => command.type === "despawn");
      const late = pose();
      expect(despawns).toHaveLength(2);
      for (const despawn of despawns) {
        expect(late.slots).toContain(despawn.slotId);
        expect(despawn.serial).toBe(late.serial);
      }
      runtime.tick();
      const next = pose();
      expect(next.serial).toBeGreaterThan(late.serial);
      // The next item takes a slot that pose has left out.
      hud.call("items", "Show2");
      const spawn = commands.find((command) => command.type === "spawn")!;
      expect(despawns.map((despawn) => despawn.slotId)).toContain(spawn.slotId);
      expect(pose()).toEqual(next);
      expect(next.slots).not.toContain(spawn.slotId);
    } finally { runtime.stop(); }
  });

  it("lays out only the layer whose Size to Revealed text reveals letters", async () => {
    const { runtime, show } = await scripted({
      hud: [label("score"), element("hint", "2DRichTextComponent", { text: "Press [b]Start[/b]", size: 32 })],
      talk: [element("line", "2DRichTextComponent", { text: "Typing out", size: 32, appearModes: ["fade"], appearStart: "play", appearInterval: 0.05, appearSizeToRevealed: true })],
    });
    try {
      const hud = show("hud"), still = hud.layouts().length;
      const talk = show("talk"), before = talk.layouts().length;
      for (let tick = 0; tick < 30; tick++) runtime.tick();
      expect(talk.layouts().length).toBeGreaterThan(before + 5);
      expect(hud.layouts()).toHaveLength(still);
    } finally { runtime.stop(); }
  });

  it("lays a box stretched across the screen out at its own size again when a script scales it back", async () => {
    const { runtime, show } = await scripted({
      hud: [element("bar", "2DOverlayBoxComponent", { width: 600, height: 100 }, { classId: "Probe", canvasSlot: { anchorMinX: 0, anchorMinY: 0.5, anchorMaxX: 1, anchorMaxY: 0.5 } })],
    }, { Scale: 'const by = ctx.$getVariable("by"); ctx.setActorScale(ctx.self, { x: by, y: by, z: 1 });' });
    try {
      runtime.applySceneLayerResize(2560, 1080);
      const hud = show("hud"), bar = hud.actor("bar");
      const heights = [1, 1.5, 1].map((by) => {
        bar.setVariable("by", by);
        hud.call("bar", "Scale");
        runtime.tick();
        return hud.rect("bar").height;
      });
      expect(heights).toEqual([100, 150, 100]);
    } finally { runtime.stop(); }
  });

  it("gives an element detached from its slot its own size, also when the same graph moves it", async () => {
    const { runtime, show } = await scripted({
      hud: [element("row", "2DHorizontalBoxComponent", { width: 64, height: 64 }),
        element("icon", "2DTextureComponent", {}, { classId: "Probe", parentId: "row", layoutSlot: { size: "fill" } })],
    }, { Free: "ctx.detachActor(ctx.self); ctx.setActorLocation(ctx.self, { x: 300, y: 0, z: 0 });" });
    try {
      const hud = show("hud");
      expect(hud.rect("icon")).toMatchObject({ width: 64, height: 64 });
      hud.call("icon", "Free");
      runtime.tick();
      expect(hud.rect("icon")).toMatchObject({ x: 300, width: 100, height: 100 });
    } finally { runtime.stop(); }
  });

  it("reads a scroll box's offset where the box stands once it holds less", async () => {
    const { runtime, show } = await scripted({
      hud: [element("list", "2DScrollBoxComponent", { width: 200, height: 100 }, { classId: "Probe" }),
        ...Array.from({ length: 10 }, (_, index) => element(`row${index}`, "2DSpacerComponent", { width: 50, height: 50 }, { parentId: "list" }))],
    }, { Read: 'ctx.$setVariable("read", ctx.$getVariableFrom(ctx.getComponentById(ctx.self, "list-part"), "scrollY"));' });
    try {
      const hud = show("hud"), read = () => { hud.call("list", "Read"); return hud.actor("list").getVariable("read"); };
      runtime.applySceneLayerScroll(hud.layer.guid, hud.actor("list").guid, "list-part", 0, 10_000);
      expect(read()).toBe(400);
      for (let index = 3; index < 10; index++) runtime.getWorld().destroyActor(hud.actor(`row${index}`).guid);
      runtime.tick();
      expect(read()).toBe(50);
    } finally { runtime.stop(); }
  });

  it.each(["2DVirtualizedListComponent", "2DVirtualizedGridComponent"])("tweens the scroll offset of a %s", async (classId) => {
    const { runtime, show } = await scripted({
      hud: [element("items", classId, { width: 300, height: 120, itemWidth: 300, itemHeight: 40, itemClassId: "Row", itemCount: 50, columns: 1, overscan: 0 }, { classId: "Probe" })],
    }, { Slide: 'const to = { x: 0, y: 200 }; void ctx.tweenProperty(ctx.getComponentById(ctx.self, "items-part"), "scroll.offset", "vec2", to, to, 0, null);' });
    try {
      const hud = show("hud");
      const shown = () => runtime.getWorld().getActors().filter(actor => actor.classId === "Row").map(actor => actor.getVariable("itemIndex"));
      expect(shown()).toEqual([0, 1, 2]);
      hud.call("items", "Slide");
      runtime.tick();
      expect(hud.actor("items").components[0]!.getVariable("scrollY")).toBe(200);
      expect(shown()).toEqual([5, 6, 7]);
    } finally { runtime.stop(); }
  });
});

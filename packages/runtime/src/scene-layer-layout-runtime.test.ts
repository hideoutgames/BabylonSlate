import type { SceneLayerCanvasDesign } from "@haptic/core";
import { describe, expect, it } from "vitest";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, measureText2DFontMetricsTable, overlayLayoutKey, overlayTextSize, resolveOverlayLayout,
  text2DGlyphRequests, text2DLayoutFontCatalog, type SerializedActor, type Text2DFontSource, type Text2DLayoutFonts,
} from "@haptic/core";
import { scriptLayoutBlock, setScriptLayoutBlock } from "./scene-layer-layout-script";
import type { CommandMessage } from "@haptic/bridge";
import { actorWorldTransform } from "./actor-world-transform";
import { createInProcessRuntime } from "./driver";
import type { SceneLayers } from "./scene-layers";

/** A Custom canvas of `width` × `height` layer units at 100 Pixels Per Unit, Root Center, fitted to the screen. */
function customCanvas(width: number, height: number): SceneLayerCanvasDesign {
  return { sizeMode: "custom", customSizePx: { width: width * 100, height: height * 100 }, rootAnchor: "center", scaling: "fitToScreen" };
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
      runtime.applySceneLayerScroll(liveLayer.guid, liveLayer.guid + ":menu", "list", 0, 1);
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
      runtime.applySceneLayerScroll(liveLayer.guid, liveLayer.guid + ":menu", "list", 0, 2);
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
    // Lines wider than its 100 px Wrap Width: the text asks for that width (1 unit), and as high as its lines at it.
    const words = "Go go go go go";
    layer.actors = [
      createActor("button", "Button", { classId: "SceneLayerActor", transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] },
        components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] }),
      createActor("label", "Label", { classId: "SceneLayerActor", parentId: "button", transform: { position: [5, 5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        layoutSlot: { horizontalAlignment: "right", paddingLeft: 0, paddingRight: 50, paddingTop: 0, paddingBottom: 0 },
        components: [{ id: "text", classId: "2DTextComponent", properties: { text: words, wrapWidth: 100, wrapHeight: 50 } }] }),
    ];
    const lineHeight = overlayTextSize({ text: words }, "2DTextComponent", { pixelsPerUnit: 100 }, 8, true)[1];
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
      expect(pose().position.x).toBeCloseTo(1 + 2 - 0.5 - 0.5);
      expect(pose().position.y).toBeCloseTo(0);
      button.transform.scale.x = 8; button.transform.scale.y = 4;
      runtime.tick();
      expect(pose().scale.x).toBeCloseTo(1);
      expect(pose().scale.y).toBeCloseTo(1);
      expect(pose().position.x).toBeCloseTo(1 + 4 - 0.5 - 0.5);
      label.setVariable("layoutSlot", { verticalAlignment: "top", paddingLeft: 0, paddingRight: 0, paddingTop: 25, paddingBottom: 0 });
      runtime.tick();
      // A panel's child fills its width by default: one line across the 8 wide button, at its top.
      expect(pose().position.x).toBeCloseTo(1);
      expect(pose().position.y).toBeCloseTo(2 - 0.25 - lineHeight / 2);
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
        { id: "label", classId: "2DTextComponent", parentId: "hit", transform: { position: [3, 3, -0.1], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
          properties: { text: "Go go go go go", wrapWidth: 100, wrapHeight: 50, layoutSlot: { horizontalAlignment: "left", paddingLeft: 25, paddingRight: 0, paddingTop: 0, paddingBottom: 0 } } },
      ] })];
    // Wider than its 100 px Wrap Width: 1 unit wide, as high as its lines there.
    const height = overlayTextSize({ text: "Go go go go go" }, "2DTextComponent", { pixelsPerUnit: 100 }, 1, true)[1];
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
      expect(rect()).toEqual({ x: -2 + 0.25 + 0.5, y: 0, width: 1, height });
      expect(label.transform.scale).toMatchObject({ x: 0.25, y: 0.5 });
      button.transform.scale.x = 8;
      runtime.tick();
      expect(rect()).toEqual({ x: -4 + 0.25 + 0.5, y: 0, width: 1, height });
      expect(label.transform.scale.x).toBeCloseTo(0.125);
    } finally { runtime.stop(); }
  });

  it("keeps runtime writes to a free actor's and a free root component's transforms through later layouts of a slotted layer", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("free", "Free", { classId: "SceneLayerActor", transform: { position: [-8, -3, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] },
        components: [{ id: "quad", classId: "2DMaterialComponent", properties: {}, transform: { position: [1, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }] }),
      // A slot parent with a slotted child elsewhere in the layer, so its layout runs on every change.
      createActor("button", "Button", { classId: "SceneLayerActor", transform: { position: [6, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] },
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
      free.transform.position.x = 8;
      quad.transform.position.x = 3;
      quad.transform.scale.x = 2;
      for (let pass = 0; pass < 3; pass++) {
        runtime.tick();
        // Another layout input changes, so the layer is laid out again.
        button.transform.scale.x += 1;
      }
      runtime.tick();
      expect(free.transform.position).toMatchObject({ x: 8, y: -3 });
      expect(quad.transform.position).toMatchObject({ x: 3, y: 1 });
      expect(quad.transform.scale.x).toBe(2);
    } finally { runtime.stop(); }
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
      playScene: createDefaultScene(), sceneLayerLibrary: { small: layer("small", 10), large: layer("large", 20) },
      onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld(); runtime.createSceneLayer("small"); runtime.createSceneLayer("large");
      runtime.applySceneLayerResize(50, 50, 100, 100, { left: 10, top: 20 });
      const rect = (id: string) => commands.filter((command) => command.type === "sceneLayerLayout")
        .flatMap((command) => command.entries).filter((entry) => entry.componentId === `${id}-content`).at(-1)?.rect;
      expect(rect("small")).toEqual({ x: 0.5, y: -1, width: 9, height: 8 });
      expect(rect("large")).toEqual({ x: 1, y: -2, width: 8, height: 6 });
      runtime.applySceneLayerResize(50, 50, 200, 200, { left: 10, top: 20 });
      expect(rect("small")).toEqual({ x: 0.25, y: -0.5, width: 9.5, height: 9 });
      expect(rect("large")).toEqual({ x: 0.5, y: -1, width: 9, height: 8 });
      runtime.applySceneLayerResize(50, 50, 200, 200, { left: 0, top: 0 });
      expect(rect("small")).toEqual({ x: 0, y: 0, width: 10, height: 10 });
    } finally { runtime.stop(); }
  });

  it.each([[100, 1.5, 4], [50, 3, 8]])("updates nested component transforms and clips after scrolling at %i Pixels Per Unit, retaining design size across ticks", (pixelsPerUnit, top, side) => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
      { id: "viewport", classId: "2DScrollBoxComponent", properties: { width: 400, height: 400 } },
      { id: "column", classId: "2DVerticalBoxComponent", parentId: "viewport", properties: { width: 400, heightMode: "content", gap: 100 } },
      { id: "a", classId: "2DPainterComponent", parentId: "column", properties: { width: 400, height: 300 } },
      { id: "b", classId: "2DPainterComponent", parentId: "column", properties: { width: 400, height: 300 } },
    ] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, pixelsPerUnit, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer }, onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("menu")!;
      runtime.start(); runtime.tick();
      // Scene Layer actor guids are scoped to their layer instance.
      const menu = runtime.getWorld().findActor(liveLayer.guid + ":menu")!;
      const column = menu.components.find(c => c.guid === "column")!;
      const viewport = menu.components.find(c => c.guid === "viewport")!;
      expect(column.transform.position.y).toBe(-top);
      // A drag or wheel moves in layer units, clamped to the content; Scroll Y stores pixels: 700 px of content in 400.
      runtime.applySceneLayerScroll(liveLayer.guid, menu.guid, "viewport", 0, 99);
      expect(column.transform.position.y).toBe(top);
      expect(viewport.getVariable("scrollY")).toBe(300);
      runtime.applySceneLayerScroll(liveLayer.guid, menu.guid, "viewport", 0, -1);
      expect(viewport.getVariable("scrollY")).toBe(300 - pixelsPerUnit);
      runtime.applySceneLayerScroll(liveLayer.guid, menu.guid, "viewport", 0, 1);
      for (let i = 0; i < 3; i++) runtime.tick();
      expect(column.transform.position.y).toBe(top);
      expect(menu.components.find(c => c.guid === "b")!.transform.scale).toEqual({ x: 1, y: 1, z: 1 });
      const layouts = commands.filter((c): c is Extract<CommandMessage, { type: "sceneLayerLayout" }> => c.type === "sceneLayerLayout");
      expect(layouts.at(-1)?.entries.find(e => e.componentId === "b")?.clip).toEqual({ x: 0, y: 0, width: side, height: side });
      runtime.removeSceneLayer(liveLayer.guid);
      expect(runtime.getWorld().findActor(menu.guid)).toBeUndefined();
    } finally { runtime.stop(); }
  });
});

describe("Scene Layer slots in Play", () => {
  /** A Size To Content panel holding a content-sized column: a title, a weighted Fill row of two buttons, a sized button. */
  function flexLayer(label = "A longer label") {
    const layer = createDefaultSceneLayer();
    const padding = { paddingLeft: 10, paddingTop: 10, paddingRight: 10, paddingBottom: 10 };
    const text = (id: string, parentId: string, value: string, classId = "2DTextComponent", extra: Record<string, unknown> = {}) =>
      createActor(id, id, { classId: "SceneLayerActor", parentId, components: [{ id: "text", classId, properties: { text: value, size: 32, wrapWidth: 0, wrapHeight: 0, ...extra } }] });
    const panel = (id: string, parentId: string | null, extra: Partial<SerializedActor> = {}) =>
      createActor(id, id, { classId: "SceneLayerActor", parentId, layoutContainer: { ...padding, sizeToContent: true }, ...extra, components: [{ id: "surface", classId: "2DPanelComponent", properties: {} }] });
    layer.actors = [
      panel("panel", null, { transform: { position: [1, 2, 0], rotation: [0, 0, 0, 1], scale: [9, 9, 1] } }),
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
  /** A Size To Content panel around one label. */
  function labelLayer(text: string) {
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("panel", "panel", { classId: "SceneLayerActor", layoutContainer: { paddingLeft: 10, paddingTop: 10, paddingRight: 10, paddingBottom: 10, sizeToContent: true },
        components: [{ id: "surface", classId: "2DPanelComponent", properties: {} }] }),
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
      const editor = resolveOverlayLayout(layer.actors, { pixelsPerUnit: 100, text: { fonts: text2DLayoutFontCatalog(hostFonts()), source: hostCanvas } }).entries;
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
      const editor = resolveOverlayLayout(layer.actors, { pixelsPerUnit: 100, text: { fonts: text2DLayoutFontCatalog(hostFonts()), source: hostCanvas } }).entries;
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
      const editor = resolveOverlayLayout(layer.actors, { pixelsPerUnit: 100 }).entries;
      for (const [actorId, componentId] of [["title", "text"], ["one", "surface"], ["two", "surface"], ["button", "surface"], ["label", "text"]] as const) {
        expect(session.rect(actorId, componentId)).toEqual(editor.get(overlayLayoutKey(actorId, componentId))!.rect);
      }
    } finally { session.runtime.stop(); }
  });

  it("lays a placed button out to its text in Play as the editor does, whatever its scale or Size To Content", () => {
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
      const editor = resolveOverlayLayout(layer.actors, { pixelsPerUnit: 100 }).entries;
      for (const [actorId, componentId] of [["button", "hit"], ["label", "text"]] as const) {
        expect(session.rect(actorId, componentId)).toEqual(editor.get(overlayLayoutKey(actorId, componentId))!.rect);
      }
      const hugged = session.rect("button", "hit");
      expect(hugged.width).toBeCloseTo(session.rect("label", "text").width);
      const button = session.world.findActor(`${session.liveLayer.guid}:button`)!;
      const write = (owner: { setVariable(name: string, value: unknown): void }, name: string, value: unknown) => owner.setVariable(name, value);
      // Placed, its content always sizes it: Size To Content reads true and a write of it changes nothing.
      expect(scriptLayoutBlock(session.world, button, "container")).toMatchObject({ sizeToContent: true });
      expect(scriptLayoutBlock(session.world, button.components[0]!, "container")).toMatchObject({ sizeToContent: true });
      setScriptLayoutBlock(button, "container", { sizeToContent: false }, write, session.world);
      session.runtime.tick();
      expect(button.components[0]!.getVariable("layoutContainer")).toBeUndefined();
      expect(button.getVariable("layoutContainer")).toBeUndefined();
      expect(session.rect("button", "hit")).toEqual(hugged);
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

  it("reads and writes a free button's Size To Content on its visual", () => {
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
      // The actor and its button are one element: its Size To Content is read from the button and written to it.
      expect(scriptLayoutBlock(session.world, button, "container")).toMatchObject({ sizeToContent: true });
      setScriptLayoutBlock(button, "container", { sizeToContent: false }, write, session.world);
      session.runtime.tick();
      expect(button.components[0]!.getVariable("layoutContainer")).toBeUndefined();
      expect(scriptLayoutBlock(session.world, button, "container")).toMatchObject({ sizeToContent: false });
      // Its own 3 × 2 again, the text wrapping inside it.
      expect(session.rect("button", "hit")).toMatchObject({ width: 3, height: 2 });
      expect(session.rect("label", "text").width).toBeLessThanOrEqual(3);
    } finally { session.runtime.stop(); }
  });

  it("grows and shrinks a Size To Content button as a script sets its text", () => {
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
      expect(session.rect("panel", "surface").width).toBeCloseTo(Math.max(long, session.rect("row", "box").width) + 0.2);
      label.setVariable("text", "Go");
      session.runtime.tick();
      expect(width()).toBe(short);
    } finally { session.runtime.stop(); }
  });

  it("lays out again as a Size To Revealed text reveals, only on ticks that start a character, until it is whole", () => {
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
      const whole = resolveOverlayLayout(flexLayer().actors, { pixelsPerUnit: 100 }).entries.get(overlayLayoutKey("typing", "surface"))!.rect.width;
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
      // Slot Padding is pixels: 30 px on the left moves it 0.3 layer units at 100 Pixels Per Unit, and reads back as written.
      const left = session.rect("title", "text").x;
      setScriptLayoutBlock(title, "slot", { padding: { x: 30, y: 0, z: 0, w: 0 } }, write);
      session.runtime.tick();
      expect(session.rect("title", "text").x).toBeCloseTo(left + 0.3);
      expect(scriptLayoutBlock(session.world, title, "slot")).toMatchObject({ padding: { x: 30, y: 0, z: 0, w: 0 } });
      setScriptLayoutBlock(button, "size", { maxWidth: 50 }, write);
      session.runtime.tick();
      expect(session.rect("button", "surface").width).toBe(0.5);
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
      createActor("scaler", "scaler", { classId: "SceneLayerActor", transform: { position: [0, 3, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        components: [{ id: "box", classId: "2DScaleBoxComponent", properties: { width: 400, height: 200, stretch: "none" } }] }),
      createActor("label", "label", { classId: "SceneLayerActor", parentId: "scaler", components: [{ id: "text", classId: "2DTextComponent", properties: { text: "Hi", size: 32, wrapWidth: 0, wrapHeight: 0 } }] }),
    ];
    const session = play(layer);
    try {
      expect(session.rect("left", "surface").width).toBeCloseTo(2);
      const grid = session.world.findActor(`${session.liveLayer.guid}:grid`)!.components[0]!;
      const scaler = session.world.findActor(`${session.liveLayer.guid}:scaler`)!.components[0]!;
      const label = session.world.findActor(`${session.liveLayer.guid}:label`)!;
      const before = session.published();
      grid.setVariable("columnFill", [1, 3]);
      session.runtime.tick();
      expect(session.published()).toBe(before + 1);
      expect(session.rect("left", "surface").width).toBeCloseTo(1);
      expect(session.rect("right", "surface").width).toBeCloseTo(3);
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
      expect(session.rect("a", "surface").width).toBeCloseTo(2);
      const before = session.published();
      setScriptLayoutBlock(a, "slot", { row: 1, columnSpan: 2 }, write);
      session.runtime.tick();
      expect(session.published()).toBe(before + 1);
      expect(session.rect("a", "surface").width).toBeCloseTo(4);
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
        const editor = resolveOverlayLayout(layer.actors, { pixelsPerUnit: 100 }).entries;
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
    layer.actors[0] = { ...layer.actors[0]!, layoutContainer: undefined, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 0.5, 1] } };
    Object.assign(layer.actors[1]!.components[0]!.properties, { autoWrap: false, overflowPolicy: "ellipsis" });
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const live = runtime.createSceneLayer("hud")!;
      runtime.start(); runtime.tick();
      const text2d = () => commands.filter((command): command is Extract<CommandMessage, { type: "assignMesh" }> => command.type === "assignMesh" && command.text2d !== undefined).at(-1)!.text2d!;
      const editor = resolveOverlayLayout(layer.actors, { pixelsPerUnit: 100 });
      const laid = editor.actors.find(actor => actor.id === "label")!.components[0]!.properties;
      // The panel's 1-unit cell is the text's box; its lines break nowhere.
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
    layer.actors[0] = { ...layer.actors[0]!, layoutContainer: undefined, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 0.5, 1] } };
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
      expect(session.rect("label", "text").width).toBeGreaterThan(1);
      expect(session.clip("label", "text")).toEqual({ x: 0, y: 0, width: 1, height: 0.5 });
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

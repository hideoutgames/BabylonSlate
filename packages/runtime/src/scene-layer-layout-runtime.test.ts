import type { SceneLayerCanvasDesign } from "@haptic/core";
import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { actorWorldTransform } from "./actor-world-transform";
import { createInProcessRuntime } from "./driver";

/** A Custom canvas of `width` × `height` layer units at 100 Pixels Per Unit, Root Center, fitted to the screen. */
function customCanvas(width: number, height: number): SceneLayerCanvasDesign {
  return { sizeMode: "custom", customSizePx: { width: width * 100, height: height * 100 }, rootAnchor: "center", scaling: "fitToScreen" };
}


describe("SceneLayer layout runtime", () => {
  it("retires a virtual row's nested virtual items and attached actor descendants when it leaves the window", async () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
      { id: "list", classId: "2DVirtualizedListComponent", properties: { width: 4, height: 1, itemClassId: "Row", itemCount: 10, overscan: 0 } },
    ] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer }, onCommand: command => commands.push(command) });
    try {
      await runtime.loadScripts([
        { assetGuid: "row-class", classId: "Row", parentClassId: "SceneLayerActor", source: "", anchors: [], entryPoints: [], components: [
          { id: "nested", classId: "2DVirtualizedListComponent", properties: { width: 1, height: 1, itemClassId: "Cell", itemCount: 3, overscan: 0 } },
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
      { id: "list", classId: "2DVirtualizedListComponent", properties: { width: 4, height: 3, itemClassId: "Row", itemCount: 10_000, overscan: 1 } },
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
      { id: "column", classId: "2DVerticalBoxComponent", properties: { width: 4, heightMode: "content", gap: 1 } },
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
      { id: "column", classId: "2DVerticalBoxComponent", properties: { width: 4, heightMode: "content", gap: 1 } },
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
    layer.actors = [
      createActor("button", "Button", { classId: "SceneLayerActor", transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] },
        components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] }),
      createActor("label", "Label", { classId: "SceneLayerActor", parentId: "button", transform: { position: [5, 5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        layoutSlot: { horizontalAlignment: "right", marginLeft: 0, marginRight: 0.5, marginTop: 0, marginBottom: 0 },
        components: [{ id: "text", classId: "2DTextComponent", properties: { text: "Go", wrapWidth: 100, wrapHeight: 50 } }] }),
    ];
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
      label.setVariable("layoutSlot", { verticalAlignment: "top", marginLeft: 0, marginRight: 0, marginTop: 0.25, marginBottom: 0 });
      runtime.tick();
      expect(pose().position.x).toBeCloseTo(1);
      expect(pose().position.y).toBeCloseTo(2 - 0.25 - 0.25);
      const text = label.components[0]!;
      const assigned = () => commands.filter(command => command.type === "assignMesh" && command.actorGuid === label.guid).length;
      const before = assigned();
      label.setVariable("layoutSlot", { horizontalAlignment: "fill", marginLeft: 1, marginRight: 1, marginTop: 0, marginBottom: 0 });
      runtime.tick();
      expect(text.getVariable("wrapWidth")).toBe(600);
      expect(pose().scale.x).toBeCloseTo(1);
      expect(assigned()).toBe(before + 1);
      label.setVariable("layoutSlot", undefined);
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
          properties: { text: "Go", wrapWidth: 100, wrapHeight: 50, layoutSlot: { horizontalAlignment: "left", marginLeft: 0.25, marginRight: 0, marginTop: 0, marginBottom: 0 } } },
      ] })];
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
      expect(rect()).toEqual({ x: -2 + 0.25 + 0.5, y: 0, width: 1, height: 0.5 });
      expect(label.transform.scale).toMatchObject({ x: 0.25, y: 0.5 });
      button.transform.scale.x = 8;
      runtime.tick();
      expect(rect()).toEqual({ x: -4 + 0.25 + 0.5, y: 0, width: 1, height: 0.5 });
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
        { id: `${id}-safe`, classId: "2DSafeAreaComponent", properties: { width: 10, height: 10 } },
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

  it("updates nested component transforms and clips after scrolling, retaining design size across ticks", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
      { id: "viewport", classId: "2DScrollBoxComponent", properties: { width: 4, height: 4 } },
      { id: "column", classId: "2DVerticalBoxComponent", parentId: "viewport", properties: { width: 4, heightMode: "content", gap: 1 } },
      { id: "a", classId: "2DTextComponent", parentId: "column", properties: { text: "One", wrapWidth: 200, wrapHeight: 300 } },
      { id: "b", classId: "2DTextComponent", parentId: "column", properties: { text: "Two", wrapWidth: 200, wrapHeight: 300 } },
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
      expect(column.transform.position.y).toBe(-1.5);
      runtime.applySceneLayerScroll(liveLayer.guid, menu.guid, "viewport", 0, 99);
      expect(column.transform.position.y).toBe(1.5);
      for (let i = 0; i < 3; i++) runtime.tick();
      expect(column.transform.position.y).toBe(1.5);
      expect(menu.components.find(c => c.guid === "b")!.transform.scale).toEqual({ x: 1, y: 1, z: 1 });
      const layouts = commands.filter((c): c is Extract<CommandMessage, { type: "sceneLayerLayout" }> => c.type === "sceneLayerLayout");
      expect(layouts.at(-1)?.entries.find(e => e.componentId === "b")?.clip).toEqual({ x: 0, y: 0, width: 4, height: 4 });
      runtime.removeSceneLayer(liveLayer.guid);
      expect(runtime.getWorld().findActor(menu.guid)).toBeUndefined();
    } finally { runtime.stop(); }
  });
});

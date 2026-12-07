import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, renderTransformOf } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { actorWorldTransform } from "./actor-world-transform";
import { createInProcessRuntime } from "./driver";

type RenderTransforms = Extract<CommandMessage, { type: "setRenderTransforms" }>;

describe("Scene Layer render transforms", () => {
  it("sends each slot's transforms, names the parent a child follows, and lays nothing out or rebuilds for a write", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("button", "Button", { classId: "SceneLayerActor", transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] },
        renderTransform: renderTransformOf({ rotation: 15, scale: [1.2, 1.2] }),
        components: [{ id: "panel", classId: "2DPanelComponent", properties: { renderTransform: renderTransformOf({ shear: [10, 0] }) } }] }),
      createActor("label", "Label", { classId: "SceneLayerActor", parentId: "button",
        components: [{ id: "text", classId: "2DTextComponent", properties: { text: "Go", wrapWidth: 100, wrapHeight: 50 } }] }),
      createActor("score", "Score", { classId: "SceneLayerActor", components: [{ id: "text", classId: "2DTextComponent", properties: { text: "0" } }] }),
    ];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("hud")!;
      runtime.start(); runtime.tick();
      const world = runtime.getWorld();
      const button = world.findActor(liveLayer.guid + ":button")!, label = world.findActor(liveLayer.guid + ":label")!;
      const slotOf = (guid: string) => commands.find((command): command is Extract<CommandMessage, { type: "spawn" }> => command.type === "spawn" && command.actorGuid === guid)!.slotId;
      const sent = () => commands.filter((command): command is RenderTransforms => command.type === "setRenderTransforms");
      const lastFor = (guid: string) => sent().filter((command) => command.slotId === slotOf(guid)).at(-1);
      expect(lastFor(button.guid)).toEqual({ type: "setRenderTransforms", slotId: slotOf(button.guid),
        actor: renderTransformOf({ rotation: 15, scale: [1.2, 1.2] }),
        components: [{ componentId: "panel", transform: renderTransformOf({ shear: [10, 0] }) }] });
      expect(lastFor(label.guid)).toEqual({ type: "setRenderTransforms", slotId: slotOf(label.guid), inheritSlotId: slotOf(button.guid) });
      expect(lastFor(liveLayer.guid + ":score")).toBeUndefined();

      // Unchanged: nothing more is sent.
      const count = sent().length;
      runtime.tick();
      expect(sent()).toHaveLength(count);

      // A write sends the new state alone: no layout, no visual rebuild, and the laid-out pose scripts read is unchanged.
      const layouts = () => commands.filter((command) => command.type === "sceneLayerLayout").length;
      const assigned = () => commands.filter((command) => command.type === "assignMesh").length;
      const before = { layouts: layouts(), assigned: assigned(), pose: actorWorldTransform(label, world.liveActorsByGuid()) };
      button.setVariable("renderTransform", renderTransformOf({ translation: [2, 0] }));
      runtime.tick();
      expect(lastFor(button.guid)?.actor).toEqual(renderTransformOf({ translation: [2, 0] }));
      expect(layouts()).toBe(before.layouts);
      expect(assigned()).toBe(before.assigned);
      expect(actorWorldTransform(label, world.liveActorsByGuid())).toEqual(before.pose);

      // Cleared everywhere: the parent keeps its component's, the child follows nothing.
      button.setVariable("renderTransform", undefined);
      runtime.tick();
      expect(lastFor(button.guid)).toEqual({ type: "setRenderTransforms", slotId: slotOf(button.guid),
        components: [{ componentId: "panel", transform: renderTransformOf({ shear: [10, 0] }) }] });
      expect(lastFor(label.guid)).toEqual({ type: "setRenderTransforms", slotId: slotOf(label.guid) });
    } finally { runtime.stop(); }
  });

  it.each(["2DVirtualizedListComponent", "2DVirtualizedGridComponent"])("puts every realized item of a %s under the list's own render transform", async (classId) => {
    const transform = renderTransformOf({ rotation: 12, scale: [0.9, 0.9] });
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("list", "List", { classId: "SceneLayerActor", components: [{ id: "items", classId, properties: {
        width: 400, height: 300, itemClassId: "Row", itemCount: 50, itemWidth: 100, itemHeight: 100, overscan: 0, renderTransform: transform,
      } }] }),
    ];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: command => commands.push(command) });
    try {
      await runtime.loadScripts([{ assetGuid: "row-class", classId: "Row", parentClassId: "SceneLayerActor", source: "", anchors: [], entryPoints: [],
        components: [{ id: "surface", classId: "2DMaterialComponent", properties: {} }] }]);
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("hud")!;
      runtime.start(); runtime.tick(); runtime.tick();
      const world = runtime.getWorld();
      const list = world.findActor(liveLayer.guid + ":list")!;
      const slots = new Map(commands.flatMap((command) => command.type === "spawn" ? [[command.actorGuid, command.slotId] as const] : []));
      const items = world.getActors().filter((actor) => !actor.destroyed && actor.getVariable("virtualizedContainerId") === "items");
      expect(items.length).toBeGreaterThan(2);
      for (const item of items) {
        const sent = commands.filter((command): command is RenderTransforms => command.type === "setRenderTransforms" && command.slotId === slots.get(item.guid)).at(-1);
        expect(sent?.boxes).toEqual([{ componentId: "items", transform, slotId: slots.get(list.guid), poses: [expect.any(Object)], size: [4, 3] }]);
      }
    } finally { runtime.stop(); }
  });

  it("sends a Post Processing Panel's own transform as its whole actor's, which its child actors follow", () => {
    const transform = renderTransformOf({ rotation: 30 });
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("panel", "Panel", { classId: "SceneLayerActor", transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [8, 6, 1] },
        components: [{ id: "pp", classId: "2DPostProcessingPanelComponent", properties: { enabled: true, renderTransform: transform } }] }),
      createActor("fill", "Fill", { classId: "SceneLayerActor", parentId: "panel", components: [{ id: "quad", classId: "2DMaterialComponent", properties: {} }] }),
    ];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("hud")!;
      runtime.start(); runtime.tick();
      const slotOf = (id: string) => commands.find((command): command is Extract<CommandMessage, { type: "spawn" }> => command.type === "spawn" && command.actorGuid === `${liveLayer.guid}:${id}`)!.slotId;
      const lastFor = (id: string) => commands.filter((command): command is RenderTransforms => command.type === "setRenderTransforms" && command.slotId === slotOf(id)).at(-1);
      expect(lastFor("panel")).toEqual({ type: "setRenderTransforms", slotId: slotOf("panel"), components: [{ componentId: "pp", transform, wholeActor: true }] });
      expect(lastFor("fill")).toEqual({ type: "setRenderTransforms", slotId: slotOf("fill"), inheritSlotId: slotOf("panel") });
    } finally { runtime.stop(); }
  });

  it("turns a layout box's contents about its laid-out rectangle: its components with its size, child actors it places with its pose", () => {
    const boxTransform = renderTransformOf({ rotation: 30, scale: [1.5, 1.5] });
    const identity = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };
    const layer = createDefaultSceneLayer();
    layer.actors = [
      // A root Vertical Box 6 × 4 holding a quad component, and a child actor it places.
      createActor("list", "List", { classId: "SceneLayerActor", transform: { position: [2, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [
        { id: "box", classId: "2DVerticalBoxComponent", properties: { width: 600, height: 400, renderTransform: boxTransform } },
        { id: "quad", classId: "2DMaterialComponent", parentId: "box", properties: {} },
      ] }),
      createActor("row", "Row", { classId: "SceneLayerActor", parentId: "list", components: [{ id: "fill", classId: "2DMaterialComponent", properties: {} }] }),
      createActor("cell", "Cell", { classId: "SceneLayerActor", parentId: "row", components: [{ id: "fill", classId: "2DMaterialComponent", properties: {} }] }),
    ];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("hud")!;
      runtime.start(); runtime.tick();
      const world = runtime.getWorld();
      const list = world.findActor(liveLayer.guid + ":list")!;
      const slotOf = (guid: string) => commands.find((command): command is Extract<CommandMessage, { type: "spawn" }> => command.type === "spawn" && command.actorGuid === guid)!.slotId;
      const lastFor = (id: string) => commands.filter((command): command is RenderTransforms => command.type === "setRenderTransforms" && command.slotId === slotOf(liveLayer.guid + ":" + id)).at(-1);
      expect(lastFor("list")).toEqual({ type: "setRenderTransforms", slotId: slotOf(list.guid), components: [{ componentId: "box", transform: boxTransform, size: [6, 4] }] });
      // The child actor draws as the box's child: the box's transform, its pose under the list and its size.
      expect(lastFor("row")).toEqual({ type: "setRenderTransforms", slotId: slotOf(liveLayer.guid + ":row"),
        boxes: [{ componentId: "box", transform: boxTransform, slotId: slotOf(list.guid), poses: [identity], size: [6, 4] }] });
      // Its own child follows it.
      expect(lastFor("cell")).toEqual({ type: "setRenderTransforms", slotId: slotOf(liveLayer.guid + ":cell"), inheritSlotId: slotOf(liveLayer.guid + ":row") });

      // A write to the box's transform lays nothing out: hit rectangles and the laid-out pose stay.
      const layouts = () => commands.filter((command) => command.type === "sceneLayerLayout").length;
      const before = { layouts: layouts(), pose: actorWorldTransform(world.findActor(liveLayer.guid + ":row")!, world.liveActorsByGuid()) };
      const box = list.components.find((component) => component.guid === "box")!;
      box.setVariable("renderTransform", renderTransformOf({ shear: [20, 0] }));
      runtime.tick();
      expect(layouts()).toBe(before.layouts);
      expect(actorWorldTransform(world.findActor(liveLayer.guid + ":row")!, world.liveActorsByGuid())).toEqual(before.pose);
      expect(lastFor("row")?.boxes?.[0]?.transform).toEqual(renderTransformOf({ shear: [20, 0] }));
      expect(lastFor("list")?.components).toEqual([{ componentId: "box", transform: renderTransformOf({ shear: [20, 0] }), size: [6, 4] }]);

      // A resized box sends its new rectangle.
      box.setVariable("height", 500);
      runtime.tick();
      expect(lastFor("row")?.boxes?.[0]?.size).toEqual([6, 5]);
      expect(lastFor("list")?.components?.[0]?.size).toEqual([6, 5]);

      // Cleared: nothing follows it any more.
      box.setVariable("renderTransform", undefined);
      runtime.tick();
      expect(lastFor("row")).toEqual({ type: "setRenderTransforms", slotId: slotOf(liveLayer.guid + ":row") });
      expect(lastFor("cell")).toEqual({ type: "setRenderTransforms", slotId: slotOf(liveLayer.guid + ":cell") });
    } finally { runtime.stop(); }
  });
});

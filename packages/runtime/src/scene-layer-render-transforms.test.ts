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
});

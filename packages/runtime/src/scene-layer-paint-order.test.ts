import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { createInProcessRuntime } from "./driver";

type PaintOrder = Extract<CommandMessage, { type: "setOverlayPaintOrder" }>;

describe("Scene Layer paint order", () => {
  it("sends each slot's place in the hierarchy and component order, and again only for a slot whose place changed", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [
      // A child listed before its parent, and a component attached under one listed before it.
      createActor("label", "Label", { classId: "SceneLayerActor", parentId: "panel",
        components: [{ id: "text", classId: "2DTextComponent", properties: { text: "Go" } }] }),
      createActor("panel", "Panel", { classId: "SceneLayerActor", components: [
        { id: "icon", classId: "2DTextureComponent", parentId: "background", properties: {} },
        { id: "background", classId: "2DPanelComponent", properties: {} },
      ] }),
      createActor("score", "Score", { classId: "SceneLayerActor", components: [{ id: "text", classId: "2DTextComponent", properties: { text: "0" } }] }),
    ];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("hud")!;
      runtime.start(); runtime.tick();
      const world = runtime.getWorld();
      const guid = (id: string) => `${liveLayer.guid}:${id}`;
      const slotOf = (actorGuid: string) => commands.find((command): command is Extract<CommandMessage, { type: "spawn" }> =>
        command.type === "spawn" && command.actorGuid === actorGuid)!.slotId;
      const sent = () => commands.filter((command): command is PaintOrder => command.type === "setOverlayPaintOrder");
      const lastFor = (id: string) => sent().filter((command) => command.slotId === slotOf(guid(id))).at(-1);
      /** The actors by the ranks last sent for them. */
      const painted = (...ids: string[]) => ids.sort((a, b) => lastFor(a)!.rank - lastFor(b)!.rank);
      expect(lastFor("panel")).toEqual({ type: "setOverlayPaintOrder", slotId: slotOf(guid("panel")), rank: expect.any(Number), components: ["background", "icon"] });
      expect([lastFor("label")!.components, lastFor("score")!.components]).toEqual([["text"], ["text"]]);
      expect(painted("label", "panel", "score")).toEqual(["panel", "label", "score"]);

      // Unchanged: nothing more is sent.
      const count = sent().length;
      runtime.tick();
      expect(sent()).toHaveLength(count);

      // Re-parented under Score: the label moves after it; the others keep their places and are not sent again.
      world.findActor(guid("label"))!.setVariable("parentId", guid("score"));
      runtime.tick();
      expect(sent().slice(count).map((command) => command.slotId)).toEqual([slotOf(guid("label"))]);
      expect(painted("label", "panel", "score")).toEqual(["panel", "score", "label"]);
      // One that goes moves no other.
      world.destroyActorInstance(world.findActor(guid("panel"))!);
      runtime.tick();
      expect(sent()).toHaveLength(count + 1);
    } finally { runtime.stop(); }
  });
});

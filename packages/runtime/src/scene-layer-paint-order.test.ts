import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { createInProcessRuntime } from "./driver";

type PaintOrder = Extract<CommandMessage, { type: "setOverlayPaintOrder" }>;

describe("Scene Layer paint order", () => {
  it("sends each slot's hierarchy rank and component order, and again only for a slot whose place changed", () => {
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
      expect(lastFor("panel")).toEqual({ type: "setOverlayPaintOrder", slotId: slotOf(guid("panel")), rank: 0, components: ["background", "icon"] });
      expect(lastFor("label")).toMatchObject({ rank: 1, components: ["text"] });
      expect(lastFor("score")).toMatchObject({ rank: 2, components: ["text"] });

      // Unchanged: nothing more is sent.
      const count = sent().length;
      runtime.tick();
      expect(sent()).toHaveLength(count);

      // Re-parented under Score: the label moves after it; the panel keeps its place and is not sent again.
      world.findActor(guid("label"))!.setVariable("parentId", guid("score"));
      runtime.tick();
      const moved = sent().slice(count);
      expect(moved.map((command) => command.slotId).sort()).toEqual([slotOf(guid("label")), slotOf(guid("score"))].sort());
      expect(lastFor("score")).toMatchObject({ rank: 1 });
      expect(lastFor("label")).toMatchObject({ rank: 2 });
    } finally { runtime.stop(); }
  });
});

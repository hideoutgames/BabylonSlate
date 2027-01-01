import { describe, expect, it, vi } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, type SerializedActor } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import { sceneLayerTurnedOff } from "./scene-layer-turned-off";

const MATERIALS = { normalMaterialGuid: "normal", disabledMaterialGuid: "gray" };
const button = (id: string, properties: Record<string, unknown> = {}, parentId: string | null = null) => ({ id, classId: "2DButtonComponent", parentId, properties: { ...MATERIALS, ...properties } });

/** A game with one layer of `actors`, and what it tells the view. */
async function play(actors: SerializedActor[]) {
  const layer = createDefaultSceneLayer(), commands: CommandMessage[] = [];
  layer.actors = actors;
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: (command) => commands.push(command) });
  await runtime.loadScripts([{ assetGuid: "item", classId: "Item", parentClassId: "SceneLayerActor", anchors: [], source: "", entryPoints: [] }, { assetGuid: "menu", classId: "Menu", parentClassId: "SceneLayerActor", anchors: [],
    source: ["On", "Off"].map((name) => `export function ${name}(ctx) { ctx.$setVariableOn(ctx.getComponentById(ctx.self, "outer"), "enabled", ${name === "On"}); }`).join("\n"),
    entryPoints: ["On", "Off"].map((name) => ({ name, event: name, isAsync: false })) }]);
  runtime.realizePlayWorld();
  const { guid } = runtime.createSceneLayer("hud")!;
  runtime.start(); runtime.tick();
  const world = runtime.getWorld(), actor = (id: string) => world.findActor(`${guid}:${id}`)!;
  const component = (id: string) => world.getActors().flatMap((entry) => entry.components).find((entry) => (entry.sourceId ?? entry.guid) === id)!;
  /** The Material a button was last sent: with its actor's visual, or on its own. */
  const material = (id: string) => {
    const target = component(id), slot = commands.flatMap((command) => command.type === "spawn" && command.actorGuid === target.owner!.guid ? [command.slotId] : [])[0];
    return commands.flatMap((command) => {
      if (command.type === "assignMaterial" && command.slotId === slot && (command.componentId === undefined || command.componentId === target.guid)) return [command.materialAssetGuid];
      if (command.type !== "assignMesh" || command.slotId !== slot) return [];
      return [command.parts ? command.parts.find((part) => part.componentId === target.guid)?.meshAssetGuid : command.meshAssetGuid];
    }).at(-1);
  };
  const run = (event: string) => { runtime.invokeScriptEvent("Menu", event, actor("menu")); runtime.tick(); };
  return { runtime, world, actor, component, material, run };
}

describe("what a 2D Button that is off turns off in a game", () => {
  it("draws the Disabled Material of each button it holds, on its actor and on child actors, from the start and as it is turned off and on", async () => {
    for (const enabled of [true, false]) {
      const game = await play([createActor("menu", "Menu", { classId: "Menu", components: [button("outer", { enabled }), button("inner", {}, "outer")] }),
        createActor("row", "Row", { classId: "SceneLayerActor", parentId: "menu", components: [button("middle")] }), createActor("deep", "Deep", { classId: "SceneLayerActor", parentId: "row", components: [button("last")] }),
        createActor("beside", "Beside", { classId: "SceneLayerActor", components: [button("other")] })]);
      try {
        const all = () => ["outer", "inner", "middle", "last", "other"].map(game.material);
        const on = Array.from({ length: 5 }, () => "normal"), off = ["gray", "gray", "gray", "gray", "normal"];
        expect(all()).toEqual(enabled ? on : off);
        game.run(enabled ? "Off" : "On");
        expect(all()).toEqual(enabled ? off : on);
        game.run(enabled ? "On" : "Off");
        expect(all()).toEqual(enabled ? on : off);
      } finally { game.runtime.stop(); }
    }
  });

  it("keeps the items of a Virtualized List, which it turns off", async () => {
    for (const held of [true, false]) {
      const list = { id: "list", classId: "2DVirtualizedListComponent", parentId: held ? "outer" : null, properties: { width: 200, height: 100, itemClassId: "Item", itemCount: 3, itemHeight: 20 } };
      const game = await play(held ? [createActor("menu", "Menu", { classId: "Menu", components: [button("outer"), list] })]
        : [createActor("menu", "Menu", { classId: "Menu", components: [button("outer")] }), createActor("card", "Card", { classId: "SceneLayerActor", parentId: "menu", components: [list] })]);
      try {
        const items = () => game.world.getActors().filter((entry) => entry.classId === "Item" && !entry.destroyed).length;
        expect(items()).toBe(3);
        game.run("Off"); game.runtime.tick();
        expect([items(), sceneLayerTurnedOff(game.world).has(game.component("list"))]).toEqual([3, true]);
      } finally { game.runtime.stop(); }
    }
  });

  it("is settled for what changed, as an Enabled or the tree changes, and not by a tick or another write", async () => {
    const rows = Array.from({ length: 20 }, (_, index) => createActor(`row${index}`, "Row", { classId: "SceneLayerActor", parentId: "box", components: [button(`button${index}`)] }));
    const game = await play([createActor("menu", "Menu", { classId: "Menu", components: [button("outer", { enabled: false })] }), createActor("held", "Held", { classId: "SceneLayerActor", parentId: "menu", components: [button("inner")] }),
      createActor("box", "Box", { classId: "SceneLayerActor", components: [{ id: "list", classId: "2DVerticalBoxComponent", properties: {} }] }), ...rows]);
    try {
      const resolve = vi.spyOn(sceneLayerTurnedOff(game.world) as unknown as { resolve(...args: unknown[]): void }, "resolve");
      for (let tick = 0; tick < 5; tick++) {
        game.component("button3").setVariable("hovered", tick % 2 === 0); game.component("outer").setVariable("hitTest", tick % 2 ? "block" : "ignore");
        game.runtime.tick();
      }
      expect(resolve).not.toHaveBeenCalled();
      game.run("On");
      // The button's actor and the one it holds.
      expect(resolve).toHaveBeenCalledTimes(2);
      resolve.mockClear();
      game.world.destroyActor(game.actor("row7").guid); game.runtime.tick();
      expect(resolve).toHaveBeenCalledTimes(1);
    } finally { game.runtime.stop(); }
  });
});

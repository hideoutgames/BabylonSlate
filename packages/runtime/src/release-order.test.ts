import { expect, it, vi } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent } from "@haptic/core";
import { createInProcessRuntime, type RuntimeDriver } from "./driver";

/**
 * In which order the page hears that assets are let go of and that the actors which use them went. What a page holds for
 * its game (`source-scopes.ts`) waits before it loads for actors that lost what they share: the first case is why.
 */
async function start() {
  const order: string[] = [];
  const layer = { ...createDefaultSceneLayer(), actors: [createActor("text", "Text", { classId: "SceneLayerActor" })] };
  const level = (name: string) => {
    const scene = { ...createDefaultScene(), name, actors: [createActor(`${name}-box`, "Box", { components: [createMeshComponent("mesh", "box")] })] };
    return { ...scene, settings: { ...scene.settings, sceneLayers: [{ assetGuid: "hud", zOrder: 0, enabled: true }] } };
  };
  const door = createActor("door", "Door", { classId: "SceneStreamingActor",
    components: [{ id: "stream", classId: "SceneStreamingComponent", properties: { sceneGuid: "room", loadOnStart: false } }] });
  const spawner = createActor("spawner", "Spawner", { classId: "Spawner" });
  const names = new Map<number, string>();
  const runtime: RuntimeDriver = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
    playScene: { ...createDefaultScene(), actors: [door, spawner] }, playSceneGuid: "world", sceneLayerLibrary: { hud: layer },
    sceneGuidByKey: { one: "one", two: "two", room: "room" }, classAssetGuids: { Item: "item-class", Spawner: "spawner-class" },
    acquireScene: async (guid) => ({ scene: level(guid), release: () => { order.push(`release ${guid}`); } }),
    onCommand(command) {
      if (command.type === "spawn") names.set(command.slotId, command.actorName ?? "");
      else if (command.type === "despawn") order.push(`despawn ${names.get(command.slotId)}`);
      else if (command.type === "assetPreload") queueMicrotask(() => { runtime.notifyAssetPreloadResult({ preloadId: command.preloadId, success: true }); });
      else if (command.type === "assetPreloadRelease") order.push("release Class");
      else if (command.type === "activeScene") order.push(`active ${command.sceneAssetGuid}`);
    } });
  await runtime.loadScripts([{ classId: "Item", parentClassId: "Actor", assetGuid: "item-class", anchors: [], source: "", entryPoints: [] },
    { classId: "Spawner", parentClassId: "Actor", assetGuid: "spawner-class", anchors: [],
      source: `export function begin(ctx) { ctx.$setVariable("item", ctx.spawnActorAsync("Item")); }
        export function kill(ctx) { ctx.destroyActor(ctx.$getVariable("item")); }`,
      entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }, { name: "kill", event: "kill", isAsync: false }] }]);
  // The Class is ready, so the Item spawns at once and holds a load of its own.
  runtime.setAssetLoadStates([{ guid: "item-class", state: "ready" }]);
  await runtime.realizePlayWorld();
  runtime.start();
  runtime.tick();
  await Promise.resolve();
  order.length = 0;
  return { runtime, order, world: runtime.getWorld() };
}

it("an actor that is destroyed lets go of its Class before the page hears that it went, both in one tick", async () => {
  const { runtime, order, world } = await start();
  try {
    runtime.invokeScriptEvent("Spawner", "kill", world.findActor("spawner")!);
    runtime.tick();
    expect(order).toEqual(["release Class", "despawn Item"]);
  } finally { runtime.stop(); }
});

it("a Scene's sources go after all its actors, in a Change Scene and with a stream", async () => {
  const { runtime, order, world } = await start();
  try {
    const door = world.findActor("door")!;
    void runtime.loadSceneStream(door).catch(() => {});
    await vi.waitFor(() => { expect(world.getActors().some((actor) => actor.guid.includes("room-box"))).toBe(true); });
    await runtime.unloadSceneStream(door);
    runtime.tick();
    expect(order.splice(0)).toEqual(["despawn Box", "release room"]);
    for (const next of ["one", "two"]) {
      runtime.executeConsoleCommand(`changescene ${next}`);
      await vi.waitFor(() => { expect(order).toContain(`active ${next}`); });
      await runtime.realizePlayWorld();
      if (next === "one") order.length = 0;
    }
    runtime.tick();
    expect(order).toEqual(["despawn Box", "despawn Text", "release one", "active two"]);
  } finally { runtime.stop(); }
});

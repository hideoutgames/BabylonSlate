import { expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, type SerializedComponent } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";

const STEP = 1 / 60;
/** Notes the game time of its Begin Play, and counts the physics steps since. */
const counter: CompiledScript = { assetGuid: "counter", classId: "Counter", parentClassId: "Actor", anchors: [],
  source: `export function begin(ctx) { ctx.self.setVariable("began", ctx.getGameTimeSeconds()); ctx.self.setVariable("steps", 0); }
    export function step(ctx) { ctx.self.setVariable("steps", ctx.self.getVariable("steps") + 1); }`,
  entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }, { name: "step", event: "onPhysicsTick", isAsync: false }] };

// How far into a step the frames that showed the loading screen ended, which each run of a game does otherwise.
it.each([0, 0.3, 0.9, 1.6])("makes the first step one step of game time after Begin Play, whatever the loading took: %f steps", async (loading) => {
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid: "level", cooperativeSceneLoading: true, deferSceneModelsReady: true,
    playScene: { ...createDefaultScene(), actors: [createActor("counter", "Counter", { classId: "Counter" })] } });
  await runtime.loadScripts([counter]);
  try {
    runtime.beginPlayLoading();
    await runtime.realizePlayWorld();
    runtime.finishPlayLoading();
    for (const frame of [1, loading]) runtime.frame(frame * STEP);
    runtime.notifySceneModelsReady("level", 1);
    const counted = runtime.getWorld().findActor("counter")!, made: number[] = [];
    expect(counted.getVariable("steps")).toBe(0);
    // Frames of a quarter of a step: the first three hold no whole one.
    for (let frame = 0; frame < 12; frame++) { runtime.frame(STEP / 4); made.push(Number(counted.getVariable("steps"))); }
    expect(made).toEqual([0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3]);
  } finally { runtime.stop(); }
});

it("lets a body of a Scene Layer that stays over Change Scene fall on, as if nothing had happened", async () => {
  const layer = createDefaultSceneLayer();
  const hud = { ...layer, settings: { ...layer.settings, physicsEnabled: true }, actors: [createActor("drop", "Drop", { classId: "SceneLayerActor", components: [
    { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, linearDamping: 0 } },
    { id: "shape", classId: "ColliderComponent", properties: { shape: { kind: "circle", radius: 5 } } }] as SerializedComponent[] })] };
  /** Where the body is drawn after each frame, with a Change Scene in the middle or without one. */
  const falls = async (change: boolean) => {
    const empty = () => ({ ...createDefaultScene(), actors: [] });
    const runtime = createInProcessRuntime({ seed: 1, playSceneGuid: "level", deferSceneModelsReady: change, sceneLayerLibrary: { hud }, sceneLibrary: { level: empty(), next: empty() }, playScene: empty() });
    try {
      await runtime.loadPhysics();
      await runtime.realizePlayWorld();
      runtime.start();
      if (change) runtime.notifySceneModelsReady("level", 1);
      const shown = runtime.createSceneLayer("hud")!;
      if (change) runtime.notifySceneLayerReady(shown.guid, 1);
      const drop = runtime.getWorld().getActors().find((actor) => actor.sceneLayerId)!, drawn: number[] = [];
      const frames = (count: number) => { for (let frame = 0; frame < count; frame++) { runtime.frame(STEP * 0.7); drawn.push(drop.transform.position.y); } };
      frames(10);
      if (change) await runtime.changeSceneAsync("next");
      frames(7);
      if (change) runtime.notifySceneModelsReady("next", 2);
      frames(10);
      return drawn;
    } finally { runtime.stop(); }
  };
  const drawn = await falls(true);
  expect(drawn[16]).toBeLessThan(drawn[9]!);
  expect(drawn).toEqual(await falls(false));
});

import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer } from "@haptic/core";
import { createInProcessRuntime, type RuntimeDriver } from "./driver";

/** Lets chunked realization and promise continuations run; only the deadline's own timers are faked. */
const settle = async () => { for (let turn = 0; turn < 40; turn++) await new Promise((resolve) => setImmediate(resolve)); };

let runtime: RuntimeDriver | undefined;
afterEach(() => { runtime?.stop(); runtime = undefined; vi.useRealTimers(); });

/** A running game whose host has yet to answer every load it is asked to show. */
async function game() {
  const commands: CommandMessage[] = [];
  runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid: "start",
    playScene: { ...createDefaultScene(), actors: [createActor("start-actor", "Start")] },
    sceneLibrary: { next: { ...createDefaultScene(), actors: [createActor("next-actor", "Next")] } },
    sceneLayerLibrary: { hud: createDefaultSceneLayer() },
    cooperativeSceneLoading: true, deferSceneLoadingPaint: true, deferSceneModelsReady: true,
    onCommand: (command) => commands.push(command) });
  await runtime.realizePlayWorld();
  runtime.notifySceneModelsReady("start", 1);
  runtime.start();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  return { runtime, last: <T extends CommandMessage["type"]>(type: T) => commands.filter((command) => command.type === type).at(-1) as unknown as Extract<CommandMessage, { type: T }> };
}

describe("loading deadlines on a hidden page", () => {
  it("gives a Scene change its whole deadline to paint once the page shows again", async () => {
    const { runtime, last } = await game();
    const changed = runtime.changeSceneAsync("next");
    await settle();
    runtime.pause("lifecycle");
    vi.advanceTimersByTime(300_000);
    runtime.resume("lifecycle");
    vi.advanceTimersByTime(29_000);
    await settle();
    runtime.notifySceneLoadingPainted("next", last("sceneLoading").sceneLoadId);
    await settle();
    runtime.notifySceneModelsReady("next", last("sceneRealized").sceneLoadId);
    await changed;
    expect(runtime.getWorld().getActors().map((actor) => actor.guid)).toEqual(["next-actor"]);
  });

  it("gives a Scene Layer its whole deadline to paint, then to become ready, once the page shows again", async () => {
    const { runtime, last } = await game();
    const layers = (runtime as unknown as { layers: { createAsync(guid: string, zOrder: number, owner: null): Promise<unknown> } }).layers;
    const created = layers.createAsync("hud", 0, null);
    await settle();
    runtime.pause("lifecycle");
    vi.advanceTimersByTime(300_000);
    runtime.resume("lifecycle");
    vi.advanceTimersByTime(29_000);
    await settle();
    const { layerId, layerLoadId } = last("sceneLayerLoading");
    runtime.notifySceneLayerLoadingPainted(layerId, layerLoadId);
    await settle();
    // Painted: the layer's models, textures and shaders are still to come when the page hides again.
    runtime.pause("lifecycle");
    vi.advanceTimersByTime(300_000);
    runtime.resume("lifecycle");
    await settle();
    runtime.notifySceneLayerReady(layerId, layerLoadId);
    await created;
    expect(runtime.getWorld().getSceneLayers()).toHaveLength(1);
  });

  it("still fails a load the shown page never answers", async () => {
    const { runtime } = await game();
    const changed = expect(runtime.changeSceneAsync("next")).rejects.toThrow("did not paint before the loading deadline");
    await settle();
    runtime.pause("lifecycle");
    vi.advanceTimersByTime(300_000);
    runtime.resume("lifecycle");
    vi.advanceTimersByTime(30_000);
    await changed;
  });
});

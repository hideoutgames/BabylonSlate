import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isPlayEngineCommandType, snapshotFloatCount, type CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, createText2DComponent, identitySerializedTransform, type SerializedComponent } from "@haptic/core";
import { createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { createEngine } from "./editor-engine";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { waitForGameLoadingPaint } from "./game-scene-loading";
import { createSceneLoadReadiness } from "./scene-load-readiness";
import { mockCubeTextureIO } from "./texture-test-fixtures";

const cleanup: Array<() => void> = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const component = (id: string, classId: string): SerializedComponent => ({ id, classId, properties: {}, transform: identitySerializedTransform() });

/** A pause menu: a panel, two texts and two buttons. */
function menuLayer() {
  return { ...createDefaultSceneLayer(), actors: [
    createActor("panel", "Panel", { components: [component("panel", "2DPanelComponent")] }),
    createActor("title", "Title", { components: [createText2DComponent("text")] }),
    createActor("hint", "Hint", { components: [createText2DComponent("text")] }),
    createActor("resume", "Resume", { components: [component("button", "2DButtonComponent")] }),
    createActor("quit", "Quit", { components: [component("button", "2DButtonComponent")] }),
  ] };
}

/**
 * A Play session as its hosts wire it: the real runtime (cooperative loading, with the paint and readiness
 * acknowledgements deferred to the host), the real Play view on a NullEngine, and the load readiness between them.
 * `frame` is one host frame as a playing Engine runs it (`engine-frame-phase.ts`): the page's animation frame callbacks
 * and their tasks, then the game frame, its pose and the view's draw, then the tasks and timers before the next.
 */
async function playSession(frameMs: number) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  const engine = adaptNullEngineFrameGraph(new NullEngine());
  engine.customAnimationFrameRequester = { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} };
  mockCubeTextureIO(engine);
  Object.assign(engine.getCaps(), { maxTextureSize: 4096, maxDrawBuffers: 4, drawBuffersExtension: true,
    depthTextureExtension: true, textureFloatRender: true, textureHalfFloatRender: true });
  const canvas = { width: 320, height: 200, clientWidth: 320, clientHeight: 200, style: { cursor: "", touchAction: "" }, focus() {},
    addEventListener() {}, removeEventListener() {}, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 200 }),
    getContext: (kind: string) => kind === "2d" ? { clearRect() {}, drawImage() {} } : null } as unknown as HTMLCanvasElement;
  vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(canvas);
  const animationFrames = new Map<number, () => void>();
  let lastAnimationFrame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => { animationFrames.set(++lastAnimationFrame, callback); return lastAnimationFrame; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { animationFrames.delete(id); });
  const handle = createEngine(canvas, { sharedEngine: engine, playMode: true });
  const scene = { ...createDefaultScene(), actors: [] };
  let frames = 0;
  const events: string[] = [];
  const note = (event: string) => { if (events.at(-1)?.split("@")[0] !== event) events.push(`${event}@${frames}`); };
  const failures: unknown[] = [];
  let worldReady = false;
  const readyLayers = new Set<string>();
  let snapshot = new Float32Array(snapshotFloatCount(8));
  const heldRealized: CommandMessage[] = [];
  const readiness = createSceneLoadReadiness({
    handle,
    loading: {
      acquire: () => () => {},
      progress: (state) => { if (state) note(`${state.layerId ? "layer" : "world"}:${state.phase}`); },
      paint: (signal) => waitForGameLoadingPaint(engine, signal),
      layerPainted: ({ layerId, layerLoadId }) => { note("painted"); runtime.notifySceneLayerLoadingPainted(layerId, layerLoadId); },
      painted: ({ sceneAssetGuid, sceneLoadId }) => runtime.notifySceneLoadingPainted(sceneAssetGuid, sceneLoadId),
    },
    activate: ({ sceneAssetGuid }) => { handle.loadScene(scene, { sceneAssetGuid }); handle.applySceneEnvironment(scene); },
    onReady: ({ sceneAssetGuid, sceneLoadId }) => { note("worldReady"); worldReady = true; runtime.notifySceneModelsReady(sceneAssetGuid, sceneLoadId); },
    onLayerReady: ({ layerId, layerLoadId }) => { note("ready"); readyLayers.add(layerId); runtime.notifySceneLayerReady(layerId, layerLoadId); },
    onFailed: (_scene, error) => { failures.push(error); },
  });
  const runtime: RuntimeDriver = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: scene, playSceneGuid: "world",
    sceneLayerLibrary: { menu: menuLayer() }, cooperativeSceneLoading: true, deferSceneLoadingPaint: true, deferSceneModelsReady: true,
    onCommand(command) {
      if (command.type === "snapshotLayout") {
        snapshot = new Float32Array(snapshotFloatCount(Number(command.capacity)));
        handle.applyCommand(command);
      } else if (isPlayEngineCommandType(command.type)) handle.applyCommand(command);
      const realized = command.type === "sceneRealized" || command.type === "sceneLayerRealized";
      if (realized && !copyPose()) { heldRealized.push(command); return; }
      if (realized) handle.pushSnapshot(snapshot);
      readiness.receive(command);
    },
  });
  const copyPose = () => {
    const size = snapshotFloatCount(runtime.snapshotCapacity);
    if (snapshot.length !== size) snapshot = new Float32Array(size);
    return runtime.copySnapshot(snapshot);
  };
  cleanup.push(() => { readiness.dispose(); runtime.stop(); handle.dispose(); engine.dispose(); vi.unstubAllGlobals(); });
  /** Message tasks (cooperative realization, the paint barrier) and the continuations behind them. */
  const settle = async () => { for (let round = 0; round < 8; round += 1) await new Promise<void>((resolve) => setImmediate(resolve)); };
  const frame = async () => {
    frames += 1;
    const callbacks = [...animationFrames.values()];
    animationFrames.clear();
    for (const callback of callbacks) callback();
    await settle();
    runtime.tick();
    if (copyPose()) {
      handle.pushSnapshot(snapshot);
      for (const command of heldRealized.splice(0)) readiness.receive(command);
    }
    engine._renderViews();
    engine.onEndFrameObservable.notifyObservers(engine);
    await settle();
    await vi.advanceTimersByTimeAsync(frameMs);
    await settle();
  };
  void runtime.realizePlayWorld();
  runtime.start();
  for (let count = 0; count < 200 && !worldReady; count += 1) await frame();
  if (failures.length) throw failures[0];
  expect(worldReady).toBe(true);
  for (let count = 0; count < 20; count += 1) await frame();
  /** Create Scene Layer; the frames until the host presented it and the runtime knows it is ready. */
  const open = async () => {
    await settle();
    events.length = 0;
    const from = frames;
    const layer = runtime.createSceneLayer("menu")!;
    for (let count = 0; count < 200 && !readyLayers.has(layer.guid); count += 1) await frame();
    if (failures.length) throw failures[0];
    expect(readyLayers.has(layer.guid)).toBe(true);
    return { layer, frames: frames - from, events: events.map((event) => { const [name, at] = event.split("@"); return `${name}@${Number(at) - from}`; }) };
  };
  return { runtime, handle, open, frame };
}

describe("Create Scene Layer", () => {
  // At 4 ms a frame ends well before Babylon's 16 ms compile poll: a warm-up left to that poll shows the layer at its
  // fifth frame.
  it.each([1000 / 60, 4])("shows a small layer within three frames once its programs exist, the first time and every time after (%d ms frames)", async (frameMs) => {
    const { runtime, open, frame } = await playSession(frameMs);
    const cold = await open();
    // The paint barrier's frame, then the frame that presents it: no phase of the load adds a frame of its own.
    expect(cold.frames).toBeLessThanOrEqual(3);
    expect(cold.events.map((event) => event.split("@")[0])).toEqual(["layer:Preparing Scene", "layer:Realizing Scene", "painted",
      "layer:Loading Models", "layer:Loading Textures", "layer:Compiling Shaders", "layer:Presenting First Frame", "ready"]);
    let shown = cold.layer;
    for (let repeat = 0; repeat < 3; repeat += 1) {
      runtime.removeSceneLayer(shown.guid);
      await frame();
      const warm = await open();
      expect(warm.frames).toBeLessThanOrEqual(3);
      shown = warm.layer;
    }
  });
});

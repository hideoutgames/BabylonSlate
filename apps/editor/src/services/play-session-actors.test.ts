import { afterEach, describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, resetSessionTrail, sessionTrailEvents } from "@haptic/core";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import { createDefaultBehaviourTree } from "@haptic/behaviour-tree";
import type { CommandMessage, ControlMessage, GameFrameSource, ScriptBundleEntry } from "@haptic/bridge";
import {
  applyRuntimeSourceControl,
  compiledScriptKey,
  createInProcessRuntime,
  createPlayBootCoordinator,
  createRuntimeFromLoad,
  runtimeOptionsFromLoadControl,
  type RuntimeDriver,
} from "@haptic/runtime";
import { createEngine, RenderingContextLostError } from "@haptic/render";
import { TEXTURE_COVERAGE } from "../testing/play-source-coverage";
import { createGameWorkerHost } from "./game-worker-host";
import { startPlaySession, type PlaySceneSourceLoader, type PlaySession } from "./play-session";
import { replacedWait } from "@haptic/runtime/test-support/ended-waits";
import { installDiagnosticLog, recentDiagnosticLog } from "../lib/diagnostic-info";
import { installPageErrorTrail } from "../lib/page-error-trail";

vi.mock("@haptic/render", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/render")>()),
  createEngine: vi.fn(),
  // Actor tests drive ticks explicitly; browser paint is covered by the host tests.
  waitForGameLoadingPaint: () => Promise.resolve(),
}));
vi.mock("@haptic/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/runtime")>()),
  createRuntimeFromLoad: vi.fn(),
}));
vi.mock("./game-worker-host", () => ({ createGameWorkerHost: vi.fn() }));
const build = vi.hoisted(() => ({ replaced: false }));
vi.mock("../lib/build-staleness", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/build-staleness")>()),
  editorBuildReplaced: async () => build.replaced,
}));
const capture = vi.hoisted(() => ({ setSuppressed: vi.fn<(suppressed: boolean) => void>() }));
vi.mock("./input-capture", () => ({
  attachInputCapture: () => ({
    dispose() {}, setSuppressed: capture.setSuppressed, neutralize() {}, setTick() {}, pollGamepads() {}, ring: { drain: () => [] },
  }),
}));

const mainScript: ScriptBundleEntry = {
  assetGuid: "main-class",
  classId: "main",
  parentClassId: "Actor",
  source:
    "export function onBeginPlay(ctx) { ctx.$setVariable('began', true); }",
  anchors: [],
  entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
  components: [
    { id: "model", classId: "MeshComponent", properties: { meshKind: "box" } },
  ],
};

let session: PlaySession | undefined;
afterEach(() => {
  session?.stop();
  session = undefined;
  capture.setSuppressed.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each(["worker", "in-process"] as const)(
  "%s Play actor creation",
  (mode) => {
    async function play(
      options: {
        actors?: ReturnType<typeof createActor>[];
        scripts?: ScriptBundleEntry[];
        gameInstanceClass?: string;
        presentFirstFrame?: () => Promise<void>;
        onFatalDiagnostic?: () => void;
        onSceneLoadFailed?: () => void;
        onSessionEnded?: () => void;
        onRuntimeLog?: (entry: { category: string; severity: string; message: string }) => void;
        onLog?: (message: string) => void;
        scenes?: Parameters<typeof startPlaySession>[0]["scenes"];
        prepareSceneStream?: () => Promise<void>;
        applyCommand?: (command: CommandMessage) => void;
        pushSnapshot?: (buffer: Float32Array) => void;
        captureFrame?: () => Promise<unknown>;
        onGameTimePaused?: (paused: boolean) => void;
        acquireAssetSources?: Parameters<typeof startPlaySession>[0]["acquireAssetSources"];
        /** The merged source controls the session publishes after each acquisition and release. */
        getSourceControls?: () => ControlMessage[];
        acquireSceneSources?: (sources: unknown, options: { prepare?: boolean; priority?: string }) => Promise<() => void>;
        onSceneStreamingPaused?: (paused: boolean) => void;
        /** Collects the Play view's game frames, one callback per frame (each queues the next), instead of dropping them. */
        frames?: FrameRequestCallback[];
        onRuntime?: (runtime: RuntimeDriver) => void;
        /** In-process mode: a worker that starts but cannot accept its boot controls. */
        failingWorkerTerminate?: () => void;
        /** Worker mode: a worker that never runs; receives the host's failure report to raise. */
        silentWorker?: (fail: (message: string) => void) => void;
        /** Worker mode: observes the host terminating the worker. */
        workerTerminate?: () => void;
        /** Worker mode: deliver output as the worker would, including after Stop. */
        onWorker?: (worker: { command(command: CommandMessage): void; snapshot(buffer: Float32Array): void }) => void;
        /** In-process mode: prepares Scenes for scene changes. */
        sceneSources?: PlaySceneSourceLoader;
        audioReverbByScene?: ReadonlyMap<string, Uint8Array>;
        onAudioReverbField?: (field: Uint8Array | null) => void;
        retainTexturesForNextPlay?: boolean;
        pauseOnPlay?: boolean;
        /** Observes the Play view's texture handover and retention at Stop, in call order. */
        onTextureKeep?: (kind: "handOver" | "retain") => void;
      } = {},
    ): Promise<RuntimeDriver> {
      vi.stubGlobal("window", Object.assign(new EventTarget(), { location: new URL("http://localhost/") }));
      vi.mocked(createEngine).mockReturnValue({
        applySceneEnvironment() {},
        engine: {},
        scalabilityStatus: () => null,
        captureFrame: options.captureFrame,
        cancelFrameCapture() {},
        setGameTimePaused: options.onGameTimePaused ?? (() => {}),
        scheduler: { invalidate() {}, acquireObstruction: () => () => {}, gateState: () => ({ frameCap: 60 }), stats: () => ({ renderedFps: 0 }), gameFrameIntervalMs: () => 1000 / 60 },
        liveObjectCounts: () => ({ meshes: 0, textures: 0 }),
        sceneLayerScenes: () => [],
        ownedScenes: () => [],
        applyCommand: options.applyCommand ?? (() => {}),
        pushSnapshot: options.pushSnapshot ?? (() => {}),
        releaseSnapshotFrame() {},
        // The view's game-frame cadence: each collected callback runs one tick around the frame's sample.
        attachGameFrames(source: GameFrameSource | null) {
          if (!source || !options.frames) return;
          const frame = (now: number) => {
            source.beforeSample(now);
            source.afterSample(now);
            options.frames!.push(frame);
          };
          options.frames.push(frame);
        },
        setGameInputEnabled() {},
        publishSceneLayerSize() {},
        setSimulationEditMode() {},
        loadScene() {},
        startAudioScene() {},
        resetParticleSession() {},
        setAudioReverbField: options.onAudioReverbField ?? (() => {}),
        whenEditorModelsReady: () => Promise.resolve(),
        whenMaterialTexturesReady: () => Promise.resolve(),
        prewarmSceneMaterials: () => Promise.resolve(),
        presentFirstFrame: options.presentFirstFrame ?? (() => Promise.resolve()),
        prepareSceneStream: options.prepareSceneStream ?? (() => Promise.resolve()),
        acquireSceneSources: options.acquireSceneSources ?? (async () => () => {}),
        releaseInitialSources() {},
        setCommandSourceLoader() {},
        setSceneStreamingPaused: options.onSceneStreamingPaused ?? (() => {}),
        handOverTextures() { options.onTextureKeep?.("handOver"); },
        retainTexturesForNextPlay() { options.onTextureKeep?.("retain"); },
        dispose() {},
        whenReleased: () => Promise.resolve(),
      } as unknown as ReturnType<typeof createEngine>);

      let runtime!: RuntimeDriver;
      let finishBoot!: () => void;
      let failBoot!: (error: unknown) => void;
      const booted = new Promise<void>((resolve, reject) => {
        finishBoot = resolve;
        failBoot = reject;
      });
      vi.mocked(createRuntimeFromLoad).mockImplementation((load, onCommand, _storage, sourceHost) => {
        runtime = createInProcessRuntime({
          ...runtimeOptionsFromLoadControl(load),
          ...sourceHost,
          onCommand,
          preferSoftwarePhysics: true,
        });
        options.onRuntime?.(runtime);
        const finishLoading = runtime.finishPlayLoading.bind(runtime);
        vi.spyOn(runtime, "finishPlayLoading").mockImplementation(() => {
          finishLoading();
          finishBoot();
        });
        const reportError = runtime.reportError.bind(runtime);
        vi.spyOn(runtime, "reportError").mockImplementation((...args) => {
          const diagnostic = reportError(...args);
          failBoot(args[0]);
          return diagnostic;
        });
        return runtime;
      });
      if (mode === "in-process" && options.failingWorkerTerminate) {
        vi.mocked(createGameWorkerHost).mockReturnValue({
          onCommand() {}, onSnapshot() {}, onFailure() {}, postFrame() {}, onFrameDone() {}, terminate: options.failingWorkerTerminate,
          postControl() { throw new DOMException("The load could not be cloned.", "DataCloneError"); },
        });
      } else if (mode === "in-process") {
        vi.mocked(createGameWorkerHost).mockImplementation(() => {
          throw new Error("Worker unavailable");
        });
      } else {
        const boot = createPlayBootCoordinator();
        let onCommand: (command: CommandMessage) => void = () => {};
        let onSnapshot: (buffer: Float32Array) => void = () => {};
        options.onWorker?.({ command: (command) => onCommand(command), snapshot: (buffer) => onSnapshot(buffer) });
        const silent = options.silentWorker;
        if (silent) vi.mocked(createGameWorkerHost).mockReturnValue({
          onCommand() {}, onSnapshot() {}, postFrame() {}, onFrameDone() {}, postControl() {}, terminate: options.workerTerminate ?? (() => {}),
          onFailure: (handler) => silent(handler),
        });
        else vi.mocked(createGameWorkerHost).mockReturnValue({
          onFailure() {},
          onCommand: (handler) => {
            onCommand = handler;
          },
          onSnapshot: (handler) => {
            onSnapshot = handler;
          },
          postFrame() {},
          onFrameDone() {},
          terminate: options.workerTerminate ?? (() => {}),
          postControl(control) {
            // The session posts its boot controls before installing its handlers, as a real worker's replies are
            // tasks that arrive after the session has started.
            if (control.type === "load")
              runtime = createRuntimeFromLoad(control, (command) => onCommand(command));
            if (control.type === "loadScripts") {
              const ready = boot.queueScripts(runtime, control.scripts, control.spawn ?? [], control.replace, control.retain);
              const { requestId } = control;
              if (requestId !== undefined) void ready.then(() => onCommand({ type: "assetSourcesReady", requestId, success: true }));
            }
            if (["loadModels", "loadSceneContent", "loadAnimGraphs", "loadBehaviourTrees"].includes(control.type))
              void applyRuntimeSourceControl(runtime, control);
            if (control.type === "play") void boot.play(runtime).catch(failBoot);
            if (control.type === "sceneLoadingPainted")
              runtime.notifySceneLoadingPainted(control.sceneAssetGuid, control.sceneLoadId);
            if (control.type === "sceneModelsReady")
              runtime.notifySceneModelsReady(control.sceneAssetGuid, control.sceneLoadId);
            if (control.type === "sceneStreamReady") runtime.notifySceneStreamReady(control.actorGuid, control.streamLoadId);
            if (control.type === "sceneStreamProgress") runtime.notifySceneStreamProgress(control.actorGuid, control.streamLoadId, control.progress);
            if (control.type === "sceneStreamFailed") runtime.notifySceneStreamFailed(control.actorGuid, control.streamLoadId, control.message);
            if (control.type === "assetPreloadResult") runtime.notifyAssetPreloadResult(control);
            if (control.type === "assetLoadStates") runtime.setAssetLoadStates(control.states);
            if (control.type === "sessionBoundary") void runtime.requestSessionBoundary(control).then(result => onCommand({ type: "sessionBoundaryResult", ...result }));
            if (control.type === "diagnosticOperation") void runtime.requestDiagnosticOperation(control).then(result => onCommand({ type: "diagnosticOperationResult", ...result }));
            if (control.type === "stop") {
              boot.reset();
              runtime.stop();
            }
          },
        });
      }
      session = startPlaySession({
        canvas: new EventTarget() as HTMLCanvasElement,
        sharedEngine: {
          getLoadedTexturesCache: () => [],
        } as unknown as Parameters<typeof startPlaySession>[0]["sharedEngine"],
        sceneAssetGuid: "scene",
        scene: { ...createDefaultScene(), actors: options.actors ?? [] },
        scenes: options.scenes,
        scripts: [mainScript, ...(options.scripts ?? [])],
        gameInstanceClass: options.gameInstanceClass,
        onFatalDiagnostic: options.onFatalDiagnostic,
        onSceneLoadFailed: options.onSceneLoadFailed,
        onSessionEnded: options.onSessionEnded,
        onRuntimeLog: options.onRuntimeLog,
        onLog: options.onLog,
        acquireAssetSources: options.acquireAssetSources,
        getSourceControls: options.getSourceControls,
        acquireSceneSources: options.sceneSources,
        audioReverbByScene: options.audioReverbByScene,
        retainTexturesForNextPlay: options.retainTexturesForNextPlay,
        pauseOnPlay: options.pauseOnPlay,
      });
      // A silent worker never boots: the caller drives its failure.
      if (options.silentWorker) return undefined as unknown as RuntimeDriver;
      await booted;
      runtime.tick();
      return runtime;
    }

    it("captures after an acknowledged normal Play pause without clearing another hold or ticking", async () => {
      let renderPaused = false;
      const captureFrame = vi.fn(async () => {
        expect(renderPaused).toBe(true);
        return { coherent: true };
      });
      const runtime = await play({ captureFrame, onGameTimePaused: paused => { renderPaused = paused; } });
      const before = runtime.getWorld().clock.tickIndex;
      session!.setPaused(true);
      await expect(session!.diagnostics!.captureFrame()).resolves.toEqual({ coherent: true });
      expect(runtime.getWorld().clock.tickIndex).toBe(before);
      await session!.setPauseReason("lifecycle", true);
      const resumeUser = await session!.setPauseReason("user", false);
      expect(resumeUser).toMatchObject({ paused: true, pauseReasons: ["lifecycle"] });
      runtime.frame(1 / 30);
      expect(runtime.getWorld().clock.tickIndex).toBe(before);
      expect(captureFrame).toHaveBeenCalledTimes(1);
      await session!.setPauseReason("lifecycle", false);
      expect(renderPaused).toBe(false);
    });

    it("returns keyboard, pointer and gamepad input to the game after a Play pause", async () => {
      await play();
      await session!.setPauseReason("user", true);
      expect(capture.setSuppressed).toHaveBeenLastCalledWith(true);
      await session!.setPauseReason("user", false);
      expect(capture.setSuppressed).toHaveBeenLastCalledWith(false);
    });

    it.runIf(mode === "in-process")("runs a Start Paused session that was resumed while it still booted", async () => {
      let finishScripts!: () => void;
      const scripts = new Promise<void>((resolve) => { finishScripts = resolve; });
      const booting = play({ pauseOnPlay: true, onRuntime: (runtime) => {
        const load = runtime.loadScripts.bind(runtime);
        vi.spyOn(runtime, "loadScripts").mockImplementation(async (bundles) => { await scripts; return load(bundles); });
      } });
      await session!.setPauseReason("user", true);
      expect(await session!.setPauseReason("user", false)).toMatchObject({ success: true, paused: false });
      finishScripts();
      const runtime = await booting;
      const at = runtime.getWorld().clock.tickIndex;
      runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(at + 1);
    });

    it("returns input to the game when the console resumes a Play pause", async () => {
      const runtime = await play();
      await session!.setPauseReason("user", true);
      expect(capture.setSuppressed).toHaveBeenLastCalledWith(true);
      runtime.executeConsoleCommand("resume");
      await vi.waitFor(() => expect(capture.setSuppressed).toHaveBeenLastCalledWith(false));
    });

    it("logs no error for a pause that Stop left unanswered", async () => {
      const onLog = vi.fn();
      await play({ onLog });
      onLog.mockClear();
      session!.setPaused(true);
      session!.stop();
      session = undefined;
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(onLog).not.toHaveBeenCalled();
    });

    it("stops game time for a render hold without taking input from the game", async () => {
      const gameTime: boolean[] = [];
      await play({ onGameTimePaused: paused => gameTime.push(paused) });
      capture.setSuppressed.mockClear();
      gameTime.length = 0;
      const held = await session!.setPauseReason("rendering", true);
      expect(held).toMatchObject({ paused: true, pauseReasons: ["rendering"] });
      expect(capture.setSuppressed).not.toHaveBeenCalledWith(true);
      expect(gameTime).not.toContain(true);
      // Any other reason on top of the hold still takes input and stops the Engine's own game time.
      await session!.setPauseReason("user", true);
      expect(capture.setSuppressed).toHaveBeenLastCalledWith(true);
      expect(gameTime.at(-1)).toBe(true);
      await session!.setPauseReason("user", false);
      expect(capture.setSuppressed).toHaveBeenLastCalledWith(false);
      await session!.setPauseReason("rendering", false);
    });

    it.runIf(mode === "worker")("does not present worker output that arrives after Stop", async () => {
      const applyCommand = vi.fn();
      const pushSnapshot = vi.fn();
      let worker!: { command(command: CommandMessage): void; snapshot(buffer: Float32Array): void };
      await play({ applyCommand, pushSnapshot, onWorker: (output) => { worker = output; } });
      session!.stop();
      session = undefined;
      applyCommand.mockClear();
      pushSnapshot.mockClear();
      worker.command({ type: "setFreeCam", enabled: true });
      worker.snapshot(new Float32Array(16));
      expect(applyCommand).not.toHaveBeenCalled();
      expect(pushSnapshot).not.toHaveBeenCalled();
    });

    it.runIf(mode === "worker")("keeps a stopped worker running End Play until it reports the stop finished", async () => {
      const terminate = vi.fn();
      let worker!: { command(command: CommandMessage): void; snapshot(buffer: Float32Array): void };
      await play({ workerTerminate: terminate, onWorker: (output) => { worker = output; } });
      const { released } = session!.stop();
      session = undefined;
      let settled = false;
      void released.then(() => { settled = true; });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(terminate).not.toHaveBeenCalled();
      // The next session waits for release, so End Play saves cannot land in it.
      expect(settled).toBe(false);
      worker.command({ type: "runtimeStopped" });
      expect(terminate).toHaveBeenCalledOnce();
      await expect(released).resolves.toMatchObject({ quarantined: false });
      worker.command({ type: "runtimeStopped" });
      expect(terminate).toHaveBeenCalledOnce();
    });

    it.runIf(mode === "worker")("reports the errors End Play raises while the worker stops, beside those Play raised", async () => {
      let worker!: { command(command: CommandMessage): void; snapshot(buffer: Float32Array): void };
      await play({ onWorker: (output) => { worker = output; } });
      const error = (message: string): CommandMessage =>
        ({ type: "diagnostic", severity: "error", code: "runtime.script_error", message, assetGuid: message, frameId: 1 });
      worker.command(error("Tick failed"));
      const result = session!.stop();
      session = undefined;
      expect(result.diagnostics.map((entry) => entry.message)).toEqual(["Tick failed"]);
      worker.command(error("End Play failed"));
      worker.command({ type: "runtimeStopped" });
      expect((await result.lateDiagnostics)?.diagnostics.map((entry) => entry.message)).toEqual(["Tick failed", "End Play failed"]);
    });

    it.runIf(mode === "worker")("confirms the view's release before End Play finishes, and keeps the trace the stopping worker finalizes", async () => {
      let worker!: { command(command: CommandMessage): void; snapshot(buffer: Float32Array): void };
      const runtime = await play({ onWorker: (output) => { worker = output; } });
      await runtime.executeConsoleCommandAsync("snapshot start");
      runtime.tick();
      // Stop asks the game nothing first: the recording still runs when the view stops.
      const result = session!.stop();
      session = undefined;
      await expect(result.viewReleased).resolves.toBe(true);
      let trace: unknown = "pending";
      void result.lastTrace.then((value) => { trace = value; });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(trace).toBe("pending");
      worker.command({ type: "runtimeStopped" });
      await result.lastTrace;
      expect(trace).toMatchObject({ retention: { stopReason: "session-ended" } });
      expect((trace as { frames: unknown[] }).frames.length).toBeGreaterThan(0);
    });

    it.runIf(mode === "in-process")("keeps the trace the stopped runtime finalizes", async () => {
      const runtime = await play();
      await runtime.executeConsoleCommandAsync("snapshot start");
      runtime.tick();
      const result = session!.stop();
      session = undefined;
      await expect(result.lastTrace).resolves.toMatchObject({ retention: { stopReason: "session-ended" } });
    });

    it.runIf(mode === "worker")("terminates a stopped worker that never reports the stop finished", async () => {
      const terminate = vi.fn();
      await play({ workerTerminate: terminate });
      vi.useFakeTimers();
      try {
        const { released } = session!.stop();
        session = undefined;
        let settled = false;
        void released.then(() => { settled = true; });
        await vi.advanceTimersByTimeAsync(2999);
        expect(terminate).not.toHaveBeenCalled();
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(terminate).toHaveBeenCalledOnce();
        await expect(released).resolves.toMatchObject({ quarantined: false });
      } finally { vi.useRealTimers(); }
    });

    it.runIf(mode === "in-process")("applies each Scene's baked reverb on every later scene change", async () => {
      const reverbs: Record<string, Uint8Array> = { scene: new Uint8Array([1]), other: new Uint8Array([2]) };
      const fields: Array<Uint8Array | null> = [];
      const frames: FrameRequestCallback[] = [];
      const runtime = await play({
        frames,
        audioReverbByScene: new Map([["scene", reverbs.scene!]]),
        onAudioReverbField: (field) => fields.push(field),
        sceneSources: async (guid) => ({
          sources: {} as never, coverage: TEXTURE_COVERAGE, release() {}, scene: { ...createDefaultScene(), actors: [] }, audioReverb: reverbs[guid] ?? null,
        }),
      });
      const change = async (guid: string) => {
        let done = false;
        const work = runtime.changeSceneAsync(guid).finally(() => { done = true; });
        await vi.waitFor(() => {
          frames.shift()?.(performance.now());
          expect(done).toBe(true);
        }, { timeout: 4000 });
        await work;
      };
      await change("other");
      await change("scene");
      await change("other");
      expect(fields).toEqual([reverbs.other, reverbs.scene, reverbs.other]);
    });

    it("does not create the default model actor when its class is merely loaded", async () => {
      const runtime = await play();
      expect(runtime.getWorld().getActors()).toHaveLength(0);
      expect(session!.spawnedActorGuids()).toEqual([]);
    });

    it("delivers capture lens edits and explicit capture requests to the renderer", async () => {
      const applyCommand = vi.fn();
      await play({
        actors: [createActor("capture", "Capture", { classId: "Monitor", components: [
          { id: "lens", classId: "RenderTargetCaptureComponent", properties: { renderTargetGuid: "screen", captureEveryFrame: false } },
        ] })],
        scripts: [{
          assetGuid: "monitor", classId: "Monitor", parentClassId: "RenderTargetCapture",
          anchors: [], entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
          source: `export function onBeginPlay(ctx) {
            ctx.setRenderTargetCaptureProperty(ctx.self, "fieldOfView", 45);
            ctx.captureRenderTarget(ctx.self);
          }`,
        }],
        applyCommand,
      });
      await vi.waitFor(() => {
        expect(applyCommand).toHaveBeenCalledWith(expect.objectContaining({
          type: "configureRenderTargetCapture", actorGuid: "capture",
          settings: expect.objectContaining({ renderTargetGuid: "screen", captureEveryFrame: false, fieldOfView: 45 }),
        }));
        expect(applyCommand).toHaveBeenCalledWith({ type: "captureRenderTarget", actorGuid: "capture" });
      });
    });

    it("keeps stream readiness isolated while the host pauses and resumes a blocking graph load", async () => {
      let finish!: () => void;
      const prepare = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
      const applyCommand = vi.fn();
      const runtime = await play({ actors: [createActor("streamer", "Streamer", { classId: "SceneStreamingActor", components: [
        { id: "stream", classId: "SceneStreamingComponent", properties: { sceneGuid: "child", sceneName: "Child" } },
      ] })], scenes: [{ guid: "child", scene: { ...createDefaultScene(), actors: [createActor("child", "Child", { classId: "main" })] } }],
      prepareSceneStream: prepare, applyCommand });
      const target = runtime.getWorld().findActor("streamer")!;
      const loading = runtime.loadSceneStream(target, true);
      await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
      const loadingCommand = applyCommand.mock.calls.map(([command]) => command as CommandMessage).find((command) => command.type === "sceneStreamLoading");
      expect(loadingCommand).toEqual({ type: "sceneStreamLoading", actorGuid: "streamer", streamLoadId: expect.any(Number) });
      const before = runtime.getWorld().clock.tickIndex;
      runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(before);
      expect(runtime.getSceneState(target)).toBe("Loading");
      finish();
      await loading;
      expect(runtime.getSceneState(target)).toBe("Loaded");
      runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(before + 1);
      await runtime.unloadSceneStream(target);
      expect(applyCommand).toHaveBeenCalledWith({ ...loadingCommand, type: "sceneStreamRemoved" });
      expect(runtime.getWorld().getActors().map((actor) => actor.guid)).toEqual(["streamer"]);
    });

    const loaderScript = (source: string): ScriptBundleEntry => ({
      assetGuid: "loader", classId: "Loader", parentClassId: "Actor", anchors: [], source,
      entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: source.includes("await") }],
    });

    it.each([["Low", "background"], ["Normal", "preload"], ["High", "gameplay"]] as const)(
      "schedules a script's %s priority asset load as %s in source and renderer preparation",
      async (priority, scheduled) => {
        const acquireAssetSources = vi.fn(async () => ({ sources: {} as never, coverage: TEXTURE_COVERAGE, release() {} }));
        const acquireSceneSources = vi.fn(async () => () => {});
        await play({
          actors: [createActor("loader", "Loader", { classId: "Loader" })],
          scripts: [loaderScript(`export function onBeginPlay(ctx) { ctx.requestAssetLoad(["cold"], { priority: "${priority}" }); }`)],
          acquireAssetSources, acquireSceneSources,
        });
        await vi.waitFor(() => expect(acquireAssetSources).toHaveBeenCalledOnce());
        expect(acquireAssetSources).toHaveBeenCalledWith(["cold"], expect.objectContaining({ consumer: "loader", priority: scheduled }));
        await vi.waitFor(() => expect(acquireSceneSources).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ prepare: true, priority: scheduled })));
      },
    );

    it("hands the runtime only the scripts and source content a slot changes", async () => {
      const entry = (classId: string, source: string, events: string[]): ScriptBundleEntry => ({
        assetGuid: classId.toLowerCase(), classId, parentClassId: "Actor", anchors: [], source,
        entryPoints: events.map((event) => ({ name: event, event, isAsync: false })),
      });
      // Begin Play asks for one slot; a tick after `more` is set asks for another.
      const loader = entry("Loader", 'export function onBeginPlay(ctx) { ctx.requestAssetLoad(["held"]); }\n' +
        'export function onTick(ctx) { if (ctx.$getVariable("more") === true) { ctx.$setVariable("more", false); ctx.requestAssetLoad(["new"]); } }',
      ["onBeginPlay", "onTick"]);
      const extra = entry("Extra", "export function onBeginPlay(ctx) {}", ["onBeginPlay"]);
      let union = [mainScript, loader];
      // Both slots' unions hold the same Model, as separately merged controls.
      const crate = { meshes: [] };
      const replaced: Array<{ classIds: string[]; retain?: readonly string[] }> = [];
      const registeredModels: string[][] = [];
      const ready: string[] = [];
      const runtime = await play({
        actors: [createActor("loader", "Loader", { classId: "Loader" })],
        scripts: [loader],
        acquireAssetSources: vi.fn(async (guids: string[]) => ({ sources: {} as never, coverage: TEXTURE_COVERAGE, release() {}, required: new Set(guids) })),
        getSourceControls: () => [
          { type: "loadScripts", scripts: [...union], spawn: [], replace: true },
          { type: "loadModels", models: [{ guid: "crate", document: crate }], complexMeshes: [] },
        ],
        onRuntime: (created) => {
          const registerModels = created.registerModelContent.bind(created);
          vi.spyOn(created, "registerModelContent").mockImplementation((content) => {
            registeredModels.push([...(content.models instanceof Map ? content.models.keys() : Object.keys(content.models))]);
            registerModels(content);
          });
          const replace = created.replaceScriptSources.bind(created);
          vi.spyOn(created, "replaceScriptSources").mockImplementation((scripts, retain) => {
            replaced.push({ classIds: scripts.map((script) => script.classId), retain });
            return replace(scripts, retain);
          });
          const notify = created.notifyAssetPreloadResult.bind(created);
          vi.spyOn(created, "notifyAssetPreloadResult").mockImplementation((result) => {
            if (result.success && result.progress === 1) ready.push(result.preloadId);
            notify(result);
          });
        },
      });
      await vi.waitFor(() => expect(ready).toHaveLength(1));
      // The boot loaded exactly this union.
      expect(replaced).toEqual([]);
      union = [mainScript, loader, extra];
      runtime.getWorld().findActor("loader")!.setVariable("more", true);
      runtime.tick();
      await vi.waitFor(() => expect(ready).toHaveLength(2));
      expect(replaced).toEqual([{ classIds: ["Extra"], retain: [compiledScriptKey(mainScript), compiledScriptKey(loader)] }]);
      // The first slot applied the Model; the second's equal content was not sent again.
      expect(registeredModels).toEqual([["crate"]]);
      const classes = runtime.getWorld().classRegistry;
      expect(["main", "Loader", "Extra"].every((classId) => classes.has(classId))).toBe(true);
    });

    it("sends an Animation Graph and Behaviour Tree again after a scene content change dropped them", async () => {
      // Each tick reports the loader's Animation Graph state, and asks for the slot `slot` names.
      const loader: ScriptBundleEntry = {
        assetGuid: "loader", classId: "Loader", parentClassId: "Actor", anchors: [],
        source: 'export function onBeginPlay(ctx) { ctx.requestAssetLoad(["u1"]); }\n' +
          "export function onTick(ctx) {\n" +
          '  const state = ctx.getAnimGraphCurrentState(ctx.getComponent(ctx.self, "AnimationGraphComponent"));\n' +
          '  ctx.$setVariable("animState", state ? state.id : null);\n' +
          '  const slot = ctx.$getVariable("slot");\n' +
          '  if (slot) { ctx.$setVariable("slot", null); ctx.requestAssetLoad([slot]); }\n' +
          "}",
        entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }, { name: "onTick", event: "onTick", isAsync: false }],
      };
      const graph = { guid: "g1", document: createDefaultAnimGraph() };
      const tree = { guid: "bt1", document: createDefaultBehaviourTree() };
      // As `packedSourceControls` builds them: a union without Animation Graphs or Behaviour Trees has no control for them.
      const holding = (): ControlMessage[] => [
        { type: "loadSceneContent", assetGuids: ["g1", "bt1"] },
        { type: "loadAnimGraphs", graphs: [graph] },
        { type: "loadBehaviourTrees", trees: [tree], blackboards: [] },
      ];
      const without = (): ControlMessage[] => [{ type: "loadSceneContent", assetGuids: [] }];
      let union = holding;
      const trees: string[] = [];
      const ready: string[] = [];
      const runtime = await play({
        actors: [createActor("loader", "Loader", { classId: "Loader", components: [
          { id: "anim", classId: "AnimationGraphComponent", properties: { graphGuid: "g1" } },
        ] })],
        scripts: [loader],
        acquireAssetSources: vi.fn(async (guids: string[]) => ({ sources: {} as never, coverage: TEXTURE_COVERAGE, release() {}, required: new Set(guids) })),
        getSourceControls: () => union(),
        onRuntime: (created) => {
          const registerTree = created.registerBehaviourTree.bind(created);
          vi.spyOn(created, "registerBehaviourTree").mockImplementation((guid, document) => {
            trees.push(guid);
            registerTree(guid, document);
          });
          const notify = created.notifyAssetPreloadResult.bind(created);
          vi.spyOn(created, "notifyAssetPreloadResult").mockImplementation((result) => {
            if (result.success && result.progress === 1) ready.push(result.preloadId);
            notify(result);
          });
        },
      });
      const actor = runtime.getWorld().findActor("loader")!;
      /** The loader's Animation Graph state once slot `count`, its `guid`, has prepared. */
      const stateAfterSlot = async (count: number, guid?: string) => {
        if (guid) { actor.setVariable("slot", guid); runtime.tick(); }
        await vi.waitFor(() => expect(ready).toHaveLength(count));
        runtime.tick();
        return actor.getVariable("animState");
      };
      expect(await stateAfterSlot(1)).toBe("idle");
      union = without;
      expect(await stateAfterSlot(2, "u2")).toBeNull();
      // Equal to the first union's controls: the runtime dropped them in between, so they are sent again.
      union = holding;
      const state = await stateAfterSlot(3, "u3");
      expect(trees).toEqual(["bt1", "bt1"]);
      expect(state).toBe("idle");
    });

    it("pauses render game time while a blocking asset load holds the simulation", async () => {
      let finish!: () => void;
      const acquireAssetSources = vi.fn(() => new Promise<{ sources: never; coverage: typeof TEXTURE_COVERAGE; release(): void }>((resolve) => {
        finish = () => resolve({ sources: {} as never, coverage: TEXTURE_COVERAGE, release() {} });
      }));
      const onSceneStreamingPaused = vi.fn();
      const runtime = await play({
        actors: [createActor("loader", "Loader", { classId: "Loader" })],
        scripts: [loaderScript('export async function onBeginPlay(ctx) { await ctx.waitForAssetLoad(ctx.requestAssetLoad(["cold"]), { blocking: true }); ctx.$setVariable("done", true); }')],
        acquireAssetSources, onSceneStreamingPaused,
      });
      await vi.waitFor(() => expect(onSceneStreamingPaused).toHaveBeenCalledWith(true));
      const before = runtime.getWorld().clock.tickIndex;
      runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(before);
      finish();
      await vi.waitFor(() => expect(onSceneStreamingPaused).toHaveBeenLastCalledWith(false));
      await vi.waitFor(() => expect(runtime.getWorld().findActor("loader")!.getVariable("done")).toBe(true));
    });

    it("keeps Game Instance ticking and withholds scene finish until the renderer presents", async () => {
      let present!: () => void;
      const presentFirstFrame = vi.fn(() => new Promise<void>((resolve) => { present = resolve; }));
      const runtime = await play({
        gameInstanceClass: "LoadingGame",
        presentFirstFrame,
        scripts: [{
          assetGuid: "loading-game", classId: "LoadingGame", parentClassId: "GameInstance",
          source: [
            "export function onTick(ctx) { ctx.$setVariable('ticked', true); }",
            "export function onSceneFinishLoading(ctx) { ctx.$setVariable('finished', true); }",
          ].join("\n"),
          anchors: [],
          entryPoints: [
            { name: "onTick", event: "onTick", isAsync: false },
            { name: "onSceneFinishLoading", event: "onSceneFinishLoading", isAsync: false },
          ],
        }],
      });
      await vi.waitFor(() => expect(presentFirstFrame).toHaveBeenCalledOnce());
      runtime.tick();
      expect(runtime.getWorld().gameInstance?.getVariable("ticked")).toBe(true);
      expect(runtime.getWorld().gameInstance?.getVariable("finished")).not.toBe(true);
      present();
      await vi.waitFor(() => expect(runtime.getWorld().gameInstance?.getVariable("finished")).toBe(true));
    });

    for (const [cause, failure, code] of [
      ["a failed load", new Error("First frame shader pipeline unavailable"), "scene.loading.failed"],
      ["a lost graphics context", new RenderingContextLostError("Rendering context was lost during scene loading."), "scene.loading.contextLost"],
    ] as const) it(`tells the host a scene load failed and retains its diagnostics after the Play overlay closes, for ${cause}`, async () => {
      let rejectPresentation!: (error: Error) => void;
      const presentFirstFrame = vi.fn(() => new Promise<void>((_resolve, reject) => { rejectPresentation = reject; }));
      let stopped: ReturnType<PlaySession["stop"]> | undefined;
      const onFatalDiagnostic = vi.fn(() => {
        stopped = session!.stop();
        session = undefined;
      });
      // The failed load stays pending until the session stops, so the host learns of it here, not from progress.
      const onSceneLoadFailed = vi.fn();
      await play({ presentFirstFrame, onFatalDiagnostic, onSceneLoadFailed });
      await vi.waitFor(() => expect(presentFirstFrame).toHaveBeenCalledOnce());
      expect(onSceneLoadFailed).not.toHaveBeenCalled();
      rejectPresentation(failure);
      await vi.waitFor(() => expect(onFatalDiagnostic).toHaveBeenCalledOnce());
      expect(onSceneLoadFailed).toHaveBeenCalledOnce();
      expect(stopped?.diagnostics).toEqual([expect.objectContaining({
        code, assetGuid: "scene", severity: "error", message: `Scene loading failed: ${failure.message}`, stack: failure.stack,
      })]);
    });

    it.runIf(mode === "worker")("ends the session with the cause when its worker never runs, instead of waiting at Preparing Scene", async () => {
      let fail!: (message: string) => void;
      let stopped: ReturnType<PlaySession["stop"]> | undefined;
      const onFatalDiagnostic = vi.fn(() => {
        stopped = session!.stop();
        session = undefined;
      });
      const onSceneLoadFailed = vi.fn();
      await play({ silentWorker: (handler) => { fail = handler; }, onFatalDiagnostic, onSceneLoadFailed });
      expect(onFatalDiagnostic).not.toHaveBeenCalled();
      const cause = "The Play worker failed to start: SyntaxError: Unexpected token (worker-entry.js:3:7)";
      fail(cause);
      await vi.waitFor(() => expect(onFatalDiagnostic).toHaveBeenCalledOnce());
      expect(onSceneLoadFailed).toHaveBeenCalledOnce();
      expect(stopped?.diagnostics).toEqual([expect.objectContaining({ code: "runtime.worker.failed", severity: "error", message: cause })]);
    });

    it.runIf(mode === "worker")("says the editor is out of date when a newer deploy replaced the build its worker came from", async () => {
      build.replaced = true;
      try {
        let fail!: (message: string) => void;
        let stopped: ReturnType<PlaySession["stop"]> | undefined;
        const onFatalDiagnostic = vi.fn(() => {
          stopped = session!.stop();
          session = undefined;
        });
        await play({ silentWorker: (handler) => { fail = handler; }, onFatalDiagnostic });
        fail("The Play worker failed to start: Failed to fetch a worker script.");
        await vi.waitFor(() => expect(onFatalDiagnostic).toHaveBeenCalledOnce());
        expect(stopped?.diagnostics).toEqual([expect.objectContaining({
          code: "editor.build.replaced", severity: "error",
          message: "This editor is out of date: a newer Preview replaced its files. Reload to continue. (The Play worker failed to start: Failed to fetch a worker script.)",
        })]);
      } finally { build.replaced = false; }
    });

    it.each([true, false])("at Stop hands its textures over, and keeps them for the next Play only when asked (%s)", async (retain) => {
      const kept: string[] = [];
      await play({ retainTexturesForNextPlay: retain, onTextureKeep: (kind) => kept.push(kind) });
      session!.stop();
      session = undefined;
      await vi.waitFor(() => expect(kept).toContain("handOver"));
      expect(kept).toEqual(retain ? ["handOver", "retain"] : ["handOver"]);
    });

    it("hands a runtime quit to the host once, so the host can stop the session as its Stop control does", async () => {
      const onSessionEnded = vi.fn(() => {
        session!.stop();
        session = undefined;
      });
      const runtime = await play({ onSessionEnded });
      expect(runtime.executeConsoleCommand("quit")).toEqual({ success: true, output: "quit" });
      expect(onSessionEnded).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(onSessionEnded).toHaveBeenCalledOnce());
    });

    it("feeds each script log and script problem to the host's Output Log and console once, and a repeated access only once", async () => {
      const onRuntimeLog = vi.fn();
      const onLog = vi.fn();
      const logger: ScriptBundleEntry = {
        assetGuid: "logger-class", classId: "logger", parentClassId: "Actor",
        source: [
          "export function onBeginPlay(ctx) {",
          "  ctx.log('warning', 'Fuel', 'Low');",
          "  ctx.log('error', 'Fuel', 'Empty');",
          "  ctx.assertFailed('Tank');",
          "  for (let i = 0; i < 2; i++) ctx.nullAccess(null, 'No target');",
          "}",
        ].join("\n"),
        anchors: [],
        entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
      };
      await play({ actors: [createActor("pump", "Pump", { classId: "logger" })], scripts: [logger], onRuntimeLog, onLog });
      // Host-side Play lines (the in-process fallback notice) reach the Output Log under "Play".
      const scriptLines = () => onRuntimeLog.mock.calls.map(([entry]) => entry).filter((entry) => entry.category !== "Play");
      await vi.waitFor(() => expect(scriptLines()).toHaveLength(4));
      // An error also raises a runtime diagnostic, which counts in the Session Report and is not printed again; an access
      // that repeats is printed once.
      expect(scriptLines()).toEqual([
        { category: "Fuel", severity: "warning", message: "Low" },
        { category: "Fuel", severity: "error", message: "Empty" },
        { category: "Assert", severity: "error", message: expect.stringContaining("Tank") },
        { category: "Script", severity: "error", message: "No target" },
      ]);
      const printed = onLog.mock.calls.map(([message]) => String(message));
      for (const message of ["Low", "Empty", "Tank", "No target"]) expect(printed.filter((line) => line.includes(message))).toHaveLength(1);
    });

    it("prints a rejection that nobody handled, but not the end of a wait that Code started without await", async () => {
      const printed: string[] = [];
      await play({ onLog: (message) => { printed.push(String(message)); } });
      printed.length = 0;
      const reject = (reason: unknown) => { const event = Object.assign(new Event("unhandledrejection", { cancelable: true }), { reason }); window.dispatchEvent(event); return event.defaultPrevented; };
      expect([reject(replacedWait()), reject("broken")]).toEqual([true, false]);
      expect(printed).toEqual(["broken"]);
    });

    it("leaves nothing in the console, the error trail or a copied report when Stop ends a wait that Code started without await", async () => {
      const waiter: ScriptBundleEntry = {
        assetGuid: "waiter", classId: "waiter", parentClassId: "Actor", anchors: [], entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
        source: "export function onBeginPlay(ctx) { const wait = async () => { await ctx.delay(60); }; wait(); ctx.$setVariable('began', true); }",
      };
      const lost: unknown[] = [], keep = (reason: unknown) => { lost.push(reason); }, printed: string[] = [];
      process.on("unhandledRejection", keep);
      const runtime = await play({ actors: [createActor("waiter", "Waiter", { classId: "waiter" })], scripts: [waiter], onLog: (message) => { printed.push(String(message)); } });
      resetSessionTrail();
      const stopRecords = [installPageErrorTrail(window), installDiagnosticLog()];
      try {
        await vi.waitFor(() => expect(runtime.getWorld().getActors()[0]!.getVariable("began")).toBe(true));
        printed.length = 0;
        session!.stop();
        // Node tells of a rejection that nobody handles once the microtasks are done; the page hears of it as from the browser.
        await new Promise((resolve) => setImmediate(resolve));
        expect(lost).toHaveLength(1);
        const reject = (reason: unknown) => { const event = Object.assign(new Event("unhandledrejection", { cancelable: true }), { reason }); window.dispatchEvent(event); return event.defaultPrevented; };
        const before = [sessionTrailEvents().length, recentDiagnosticLog().length];
        expect([lost.map(reject), sessionTrailEvents().length, recentDiagnosticLog().length, printed]).toEqual([[true], ...before, []]);
        // Any other rejection is kept as before.
        expect([reject(new Error("broken")), sessionTrailEvents().length, recentDiagnosticLog().length]).toEqual([false, before[0]! + 1, before[1]! + 1]);
      } finally {
        for (const stop of stopRecords) stop();
        process.off("unhandledRejection", keep);
      }
    });

    it("keeps a placed main actor at its authored position and runs Begin Play", async () => {
      const actor = createActor("placed-main", "Main", { classId: "main" });
      actor.transform.position = [4, 5, 6];
      const runtime = await play({ actors: [actor] });
      const actors = runtime.getWorld().getActors();
      expect(actors).toHaveLength(1);
      expect(actors[0]!.guid).toBe("placed-main");
      expect(actors[0]!.transform.position).toEqual({ x: 4, y: 5, z: 6 });
      // Authored Begin Play follows the renderer's completed first-frame ACK.
      await vi.waitFor(() => expect(actors[0]!.getVariable("began")).toBe(true));
    });

    it.runIf(mode === "in-process")("terminates a worker that could not take its boot controls before falling back", async () => {
      const terminate = vi.fn();
      await play({ failingWorkerTerminate: terminate });
      expect(terminate).toHaveBeenCalledOnce();
    });

    it.runIf(mode === "in-process")("delivers a completed Scene with the next pumped snapshot when none was ready at realization", async () => {
      const frames: FrameRequestCallback[] = [];
      let refusedCopies = 0;
      let settled = false;
      const started = play({
        frames,
        onRuntime: (runtime) => {
          const copy = runtime.copySnapshot.bind(runtime);
          vi.spyOn(runtime, "copySnapshot").mockImplementation((out) => {
            if (refusedCopies === 0) {
              refusedCopies += 1;
              return false;
            }
            return copy(out);
          });
        },
      }).finally(() => { settled = true; });
      await vi.waitFor(() => expect(refusedCopies).toBe(1));
      await vi.waitFor(() => {
        frames.shift()?.(performance.now());
        expect(settled).toBe(true);
      }, { timeout: 4000 });
      await expect(started).resolves.toBeDefined();
    });

    it("allows the GameInstance to explicitly SpawnActor without an extra default instance", async () => {
      const runtime = await play({
        gameInstanceClass: "SessionGame",
        scripts: [
          {
            assetGuid: "session-game",
            classId: "SessionGame",
            parentClassId: "GameInstance",
            source:
              "export function onInit(ctx) { ctx.spawnActor('main', { position: { x: 7, y: 8, z: 9 } }); }",
            anchors: [],
            entryPoints: [{ name: "onInit", event: "onInit", isAsync: false }],
          },
        ],
      });
      const actors = runtime.getWorld().getActors();
      expect(runtime.getWorld().gameInstance?.classId).toBe("SessionGame");
      expect(actors).toHaveLength(1);
      expect(actors[0]!.classId).toBe("main");
      expect(actors[0]!.transform.position).toEqual({ x: 7, y: 8, z: 9 });
      // Authored Begin Play follows the renderer's completed first-frame ACK.
      await vi.waitFor(() => expect(actors[0]!.getVariable("began")).toBe(true));
    });
  },
);

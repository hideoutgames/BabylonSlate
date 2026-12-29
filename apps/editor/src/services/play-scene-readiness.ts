import type { SerializedScene } from "@haptic/core";
import { readinessToRuntime, runtimePort, type RuntimeDriver, type SessionDiagnosticAggregator } from "@haptic/runtime";
import {
  createSceneLoadReadiness,
  createSceneStreamingReadiness,
  sceneLoadFailure,
  waitForGameLoadingPaint,
  type EngineHandle,
} from "@haptic/render";
import type { CommandMessage } from "@haptic/bridge";
import { playSceneByGuid } from "../lib/play-content";
import type { GameWorkerHost } from "./game-worker-host";
import { markPlayBootPhase, measurePlayReadinessSpan } from "./play-boot-timings";
import type { PlaySourceTracker } from "./play-session-sources";
import type { PlaySessionOptions } from "./play-session-types";

export function applyPlayActiveScene(options: {
  handle: {
    loadScene: (
      scene: SerializedScene,
      options?: { sceneAssetGuid?: string },
    ) => void;
    applySceneEnvironment: (scene: SerializedScene) => void;
    resetAudioSession: () => void;
    setAudioReverbField?: (bytes: Uint8Array | null) => void;
    resetParticleSession: () => void;
  };
  command: { type: string; sceneAssetGuid?: string };
  scenes: ReadonlyArray<{ guid: string; scene: SerializedScene }>;
  boot: { guid?: string; scene?: SerializedScene };
  currentSceneGuid: string | null;
  forceReload?: boolean;
  audioReverbByScene?: ReadonlyMap<string, Uint8Array>;
}): string | null {
  if (
    options.command.type !== "activeScene" ||
    typeof options.command.sceneAssetGuid !== "string"
  ) {
    return options.currentSceneGuid;
  }
  const guid = options.command.sceneAssetGuid;
  if (!options.forceReload && guid === options.currentSceneGuid) {
    return options.currentSceneGuid;
  }
  const scene = playSceneByGuid(guid, options.scenes, options.boot);
  if (!scene) throw new Error("The requested scene is not available in this Play session.");
  options.handle.loadScene(scene, { sceneAssetGuid: guid });
  options.handle.applySceneEnvironment(scene);
  options.handle.resetAudioSession();
  options.handle.setAudioReverbField?.(options.audioReverbByScene?.get(guid) ?? null);
  options.handle.resetParticleSession();
  return guid;
}

/** What a Play session's Scene readiness reads from the session. */
export interface PlaySceneReadinessContext {
  handle: EngineHandle;
  /** The session's own copy: activation reads the boot Scene when it runs, after a release may have removed it. */
  options: PlaySessionOptions;
  sources: PlaySourceTracker;
  hostDiagnostics: SessionDiagnosticAggregator;
  worker(): Pick<GameWorkerHost, "postControl"> | null;
  runtime(): RuntimeDriver | null;
}

/**
 * A Play session's Scene load and Scene streaming readiness: it activates the
 * Scene the runtime makes active, tells the runtime when a Scene, layer or
 * stream has painted, is ready or failed, and keeps the source states in step.
 */
export function createPlaySceneReadiness(ctx: PlaySceneReadinessContext): {
  receive(command: CommandMessage): void;
  dispose(): void;
  /** The Scene the host shows: the last one activated, else the boot Scene. */
  currentSceneGuid(): string | null;
} {
  const { handle, options, sources, hostDiagnostics } = ctx;
  const tellGame = readinessToRuntime(runtimePort(ctx.worker, ctx.runtime));
  let hostSceneGuid: string | null = options.sceneAssetGuid ?? null;
  let receivedActiveScene = false;
  const sceneReadiness = createSceneLoadReadiness({
    handle: {
      ...handle,
      whenEditorModelsReady: async (owner, onProgress) =>
        measurePlayReadinessSpan(owner ? `layer:${owner.layerId}` : "world", "modelsReady", async () => {
          await sources.sessionSourcesReady;
          await handle.whenEditorModelsReady(owner, onProgress);
        }),
      whenMaterialTexturesReady: async (owner, onProgress) =>
        measurePlayReadinessSpan(owner ? `layer:${owner.layerId}` : "world", "texturesReady", () =>
          handle.whenMaterialTexturesReady(owner, onProgress)),
      prewarmSceneMaterials: async (owner, onProgress) =>
        measurePlayReadinessSpan(owner ? `layer:${owner.layerId}` : "world", "prewarm", () =>
          handle.prewarmSceneMaterials(owner, onProgress)),
      presentFirstFrame: async (owner) =>
        measurePlayReadinessSpan(owner ? `layer:${owner.layerId}` : "world", "presentFirstFrame", () =>
          handle.presentFirstFrame(owner)),
    },
    // As in Preview Build and exported players, Play shows no loading popup and holds no obstruction: authored Scene
    // Layers present loading through Game Instance events, the load admission withholds an unready world, and a layer
    // spawned mid-game leaves the game drawing. The paint barrier crosses an engine frame, so such a layer presents first.
    loading: {
      acquire: () => () => {},
      progress: (state) => options.onSceneLoading?.(state),
      paint: (signal) => waitForGameLoadingPaint(handle.engine, signal),
      layerPainted: tellGame.layerPainted,
      painted: tellGame.painted,
    },
    activate: ({ sceneAssetGuid }) => {
      // Loaded again, a Scene is what that load read; the one Play started with may have been saved since.
      const again = receivedActiveScene && options.acquireSceneSources && sources.preparedScenes.has(sceneAssetGuid);
      hostSceneGuid = applyPlayActiveScene({
        handle,
        command: { type: "activeScene", sceneAssetGuid },
        scenes: [...sources.preparedScenes].map(([guid, scene]) => ({ guid, scene })),
        boot: again ? {} : { guid: options.sceneAssetGuid, scene: options.scene },
        currentSceneGuid: hostSceneGuid,
        forceReload: receivedActiveScene,
        audioReverbByScene: sources.preparedSceneReverbs,
      });
      // The first Scene loaded again still uses what Play started with, unless some of it was saved since.
      if (options.acquireSceneSources && (sceneAssetGuid !== options.sceneAssetGuid || (receivedActiveScene && options.initialSourcesCurrent?.() === false)))
        sources.releaseInitialSources();
      receivedActiveScene = true;
    },
    onProgress: tellGame.progress,
    onReady: (scene) => {
      markPlayBootPhase("worldReadyMs", true);
      sources.sceneReady(scene.sceneAssetGuid);
      tellGame.ready(scene);
    },
    onLayerReady: (layer) => {
      markPlayBootPhase("lastLayerReadyMs", true);
      tellGame.layerReady(layer);
    },
    onFailed: (scene, error) => {
      if (scene.sceneAssetGuid) sources.publishAssetStates([scene.sceneAssetGuid], "failed");
      const failure = sceneLoadFailure(scene, error);
      hostDiagnostics.push({ ...failure, severity: "error", frameId: 0, stack: error instanceof Error ? error.stack : undefined });
      try {
        options.onSceneLoadFailed?.();
        options.onLog?.(failure.message, "error");
      } finally { queueMicrotask(() => options.onFatalDiagnostic?.()); }
    },
  });
  const streamReadiness = createSceneStreamingReadiness({
    handle,
    onProgress: tellGame.streamProgress,
    onReady: (stream) => {
      sources.streamReady(stream.actorGuid, stream.streamLoadId);
      tellGame.streamReady(stream);
    },
    onFailed: (stream, error) => {
      sources.streamFailed(stream.actorGuid, stream.streamLoadId);
      tellGame.streamFailed(stream, error);
    },
  });
  return {
    receive: (command) => {
      sceneReadiness.receive(command);
      streamReadiness.receive(command);
    },
    dispose: () => {
      sceneReadiness.dispose();
      streamReadiness.dispose();
    },
    currentSceneGuid: () => hostSceneGuid,
  };
}

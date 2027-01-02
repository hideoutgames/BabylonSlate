import {
  createAssetPreloadHost,
  createAssetStatePublisher,
  createSceneSourceHost,
  applyRuntimeSourceControl,
  createScriptUnion,
  createSourceScopes,
  type AcquireRuntimeScene,
  type LoadedSources,
  type RuntimeDriver,
  type SourceScope,
} from "@haptic/runtime";
import { risingProgress, sourceFilesProgress, sourcePreparationProgress, type RuntimeAssetPreloadHostResult, type SerializedScene } from "@haptic/core";
import { measureText2DGlyphs, type EngineHandle } from "@haptic/render";
import type { CommandMessage, ControlMessage } from "@haptic/bridge";
import type { GameWorkerHost } from "./game-worker-host";
import { formatPlayAsset, PlayAssetPreparationError, playAssetPreparationErrorOf } from "./play-asset-problems";
import type {
  PlayAssetSourceLoader,
  PlaySceneSourceLoader,
  PlaySessionOptions,
  PlaySourceCoverage,
  PlaySourcePreparation,
} from "./play-session-types";

type PlaySourceScope = SourceScope & { coverage: PlaySourceCoverage };

/** What a Play session's source tracker reads from the session. */
export interface PlaySourceTrackerContext {
  /** The session's own copy, never a snapshot: releasing the initial sources deletes keys from it. */
  options: PlaySessionOptions;
  handle: EngineHandle;
  worker(): GameWorkerHost | null;
  runtime(): RuntimeDriver | null;
  stopped(): boolean;
  /** The session's boot `load` control; read only when the initial sources are released, after boot. */
  loadControl(): Extract<ControlMessage, { type: "load" }>;
}

/**
 * A Play session's render-side sources: the session, Scene, preload and
 * command source scopes it holds, and the asset load states it publishes to
 * the runtime as they load, become ready, fail or are released.
 */
export interface PlaySourceTracker {
  sessionSourcesReady: Promise<void>;
  /** Prepares a Scene's sources when the session has a Scene source loader. */
  acquireScene: AcquireRuntimeScene | undefined;
  preparedScenes: ReadonlyMap<string, SerializedScene>;
  preparedSceneReverbs: ReadonlyMap<string, Uint8Array>;
  prepareSources(
    prepared: PlaySourcePreparation, signal: AbortSignal, prepare?: boolean,
    priority?: import("@haptic/core").RuntimeAssetSchedulerPriority, warm?: boolean,
  ): Promise<() => void>;
  publishAssetStates(guids: readonly string[], fallback: import("@haptic/core").RuntimeAssetLoadState, queryCache?: boolean): void;
  /** An audio asset finished loading. */
  audioAssetReady(guid: string): void;
  /** A Scene finished loading, so it and the initial sources are ready. */
  sceneReady(sceneAssetGuid: string): void;
  streamReady(actorGuid: string, streamLoadId: number): void;
  streamFailed(actorGuid: string, streamLoadId: number): void;
  /** Handles a runtime command about sources; true when it was one. */
  receive(command: CommandMessage): boolean;
  releaseInitialSources(): void;
  releaseSessionSources(): void;
  /** Rejects pending source requests and drops every preload and prepared Scene when the session stops. */
  dispose(): void;
}

/**
 * A failed load request as the game worker reports it: the cause in the user's terms, the requested assets by name
 * and where the cause lies (a node that does not compile, a missing asset's reference), so the runtime names the
 * assets and reports the failure there. Never the requester's object id, which means nothing to the user. `requested`
 * names the assets for an error that does not.
 */
export function preloadFailure(error: unknown, requested: () => string): Pick<RuntimeAssetPreloadHostResult, "error" | "assetLabel" | "sources"> {
  const preparation = playAssetPreparationErrorOf(error);
  if (!preparation) return { error: error instanceof Error ? error.message : String(error), assetLabel: requested() };
  return {
    error: preparation.reason, assetLabel: preparation.assets,
    ...(preparation.diagnostics.length ? { sources: preparation.diagnostics.map((entry) => ({
      code: entry.code, message: entry.message, assetGuid: entry.assetGuid, graphId: entry.graphId,
      ...(entry.nodeId ? { nodeId: entry.nodeId } : {}), ...(entry.bodyLine !== undefined ? { bodyLine: entry.bodyLine } : {}),
    })) } : {}),
  };
}

/**
 * The source union's content controls. Each runtime handler replaces what the previous one of its type
 * registered, so one equal to the last applied changes nothing, except where a `loadSceneContent` pruned it since.
 */
const SOURCE_CONTENT_CONTROLS: ReadonlySet<ControlMessage["type"]> = new Set([
  "loadSceneContent", "loadModels", "loadSprites", "loadTilemaps", "loadWater", "loadAnimGraphs", "loadBehaviourTrees", "loadText2DLayoutFonts",
]);

/**
 * What a content control registers that a `loadSceneContent` drops when its `assetGuids` leave it out: the
 * runtime's Animation Graphs, Behaviour Trees and Blackboards (`registerSceneContent` retains only those it names).
 * A union without any omits these controls, so nothing else would tell the tracker they are gone.
 */
function sceneContentPrunable(control: ControlMessage): readonly string[] {
  if (control.type === "loadAnimGraphs") return control.graphs.map((entry) => entry.guid);
  if (control.type === "loadBehaviourTrees") return [...control.trees, ...control.blackboards ?? []].map((entry) => entry.guid);
  return [];
}

/** Structural equality of plain control data that stops at shared references; binary data compares by identity. */
function sameContent(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b) || a instanceof ArrayBuffer || b instanceof ArrayBuffer) return false;
  if (Array.isArray(a) !== Array.isArray(b) || Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Map || a instanceof Set) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && sameContent((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

export function createPlaySourceTracker(ctx: PlaySourceTrackerContext): PlaySourceTracker {
  const { options, handle } = ctx;
  let releaseSessionSources: (() => void) | undefined;
  const sessionSourcesReady = options.sessionSources ? handle.acquireSceneSources(options.sessionSources).then((release) => {
    if (ctx.stopped()) release(); else releaseSessionSources = release;
  }) : Promise.resolve();
  void sessionSourcesReady.catch((error: unknown) =>
    options.onLog?.(`Session sources could not be prepared: ${error instanceof Error ? error.message : String(error)}`, "error"));
  const preparedScenes = new Map((options.scenes ?? []).map((entry) => [entry.guid, entry.scene]));
  // Baked reverb follows its prepared Scene, so every later activation finds it.
  const preparedSceneReverbs = new Map(options.audioReverbByScene ?? []);
  const sceneSourceOwners = new Map<string, number>();
  let nextSourceRequestId = 0;
  const sourceRequests = new Map<number, { resolve(): void; reject(error: Error): void }>();
  const scriptUnion = createScriptUnion(options.scripts ?? []);
  /** The last content control of each type the runtime applied; a failed delivery forgets its type. */
  const appliedContent = new Map<ControlMessage["type"], ControlMessage>();
  const publishSourceControl = async (requested: ControlMessage) => {
    const control = requested.type === "loadScripts" ? scriptUnion.delta(requested) : requested;
    // The runtime holds exactly this union already.
    if (!control) return;
    const content = SOURCE_CONTENT_CONTROLS.has(control.type);
    if (content && sameContent(appliedContent.get(control.type), control)) return;
    const worker = ctx.worker();
    const runtime = ctx.runtime();
    if (!worker && !runtime) return;
    if (control.type === "loadSceneContent") {
      // Whatever this delivery prunes must be sent again, whichever order the batch posts it in.
      const retained = new Set(control.assetGuids);
      for (const [type, applied] of appliedContent) {
        if (sceneContentPrunable(applied).some((guid) => !retained.has(guid))) appliedContent.delete(type);
      }
    }
    try {
      if (worker && control.type === "loadScripts") {
        const requestId = ++nextSourceRequestId;
        await new Promise<void>((resolve, reject) => {
          sourceRequests.set(requestId, { resolve, reject });
          worker!.postControl({ ...control, requestId });
        });
      } else if (worker) worker.postControl(control);
      else if (runtime && !await applyRuntimeSourceControl(runtime, control))
        throw new Error(`Unsupported source preparation control: ${control.type}.`);
    } catch (error) {
      if (control.type === "loadScripts") scriptUnion.forget();
      if (content) appliedContent.delete(control.type);
      throw error;
    }
    if (requested.type === "loadScripts") scriptUnion.delivered(requested);
    if (content) appliedContent.set(control.type, control);
  };
  // Runtime fallback for a Complex Collision Model the content scan missed. The
  // answer is always asynchronous, so it never re-enters the requesting tick.
  const answerModelTriangles = (assetGuid: string, type: "loadComplexCollision" | "loadModelTriangles") => {
    const what = `${type === "loadComplexCollision" ? "Complex Collision" : "Dynamic NavMesh ground"} for ${assetGuid}`;
    void Promise.resolve()
      .then(() => options.cookComplexCollision?.(assetGuid) ?? null)
      .catch((error: unknown) => {
        options.onLog?.(`${what}: ${error instanceof Error ? error.message : String(error)}`, "warning");
        return null;
      })
      .then((mesh) => ctx.stopped() ? undefined : publishSourceControl(type === "loadModelTriangles"
        // Copies: these are handed over, and the cooked mesh is kept for the next Play.
        ? { type, assetGuid, mesh: mesh && { positions: mesh.positions.slice(), indices: mesh.indices.slice() } }
        : mesh ? { type: "loadComplexCollision", meshes: [{ guid: assetGuid, positions: mesh.positions, indices: mesh.indices }] }
        : { type: "loadComplexCollision", meshes: [], unavailable: [assetGuid] }))
      .catch((error: unknown) => options.onLog?.(`${what}: ${String(error)}`, "error"));
  };
  // Glyphs Scene Layer text met that the load's layout fonts lack: measured here as the renderer draws them, after the
  // requesting tick, and sent back once; the worker lays those layers out again.
  const answerText2DGlyphs = (requests: Extract<CommandMessage, { type: "requestText2DGlyphs" }>["requests"]) => {
    void Promise.resolve()
      .then(() => {
        if (ctx.stopped()) return;
        const table = measureText2DGlyphs(requests);
        return table ? publishSourceControl({ type: "loadText2DGlyphs", table }) : undefined;
      })
      .catch((error: unknown) => options.onLog?.(`2D Text glyphs could not be measured: ${error instanceof Error ? error.message : String(error)}`, "warning"));
  };
  const knownAssetGuids = new Set<string>();
  const preparedAssetGuids = new Set<string>();
  const initialSourceGuids = new Set(options.getSourceControls?.().flatMap((control) => control.type === "loadSceneContent" ? control.assetGuids : []) ?? []);
  let initialSourcesReady = false;
  /** What each preload under way prepares: the assets it asked for and, once known, their requirements. */
  const preparingPreloads = new Map<string, ReadonlySet<string>>();
  const isPreparing = (guid: string) => { for (const guids of preparingPreloads.values()) if (guids.has(guid)) return true; return false; };
  /** Assets whose load failed since they were last asked for or became ready. */
  const failedAssets = new Set<string>();
  const publishedAssetStates = new Map<string, import("@haptic/core").RuntimeAssetLoadState>();
  const preparedSourceScopes = new Map<PlaySourcePreparation, { guids: string[]; ready: boolean }>();
  const sceneSourceScopes = new Map<string, Set<PlaySourcePreparation>>();
  const streamSceneAssets = new Map<string, { guid: string; loadId: number; prepared?: PlaySourcePreparation }>();
  const assetStates = createAssetStatePublisher({ worker: ctx.worker, runtime: ctx.runtime });
  const publishAssetStates = (guids: readonly string[], fallback: import("@haptic/core").RuntimeAssetLoadState, queryCache = false) => {
    for (const guid of guids) {
      knownAssetGuids.add(guid);
      if (!queryCache && fallback === "ready") { preparedAssetGuids.add(guid); failedAssets.delete(guid); }
      if (!queryCache && fallback === "failed") failedAssets.add(guid);
      const cached = queryCache ? options.getAssetLoadState?.(guid) : undefined;
      let state = cached ?? fallback;
      if (cached === "ready" && !preparedAssetGuids.has(guid)) state = "unloaded";
      // The storage says how the newest load of it goes. One that something holds prepared is ready whatever that comes to.
      if ((cached === "loading" || cached === "failed") && preparedAssetGuids.has(guid) && !failedAssets.has(guid)) state = "ready";
      if (state === "unloaded" && failedAssets.has(guid)) state = "failed";
      // Whatever another load of it came to, one that a preload prepares is loading, unless something holds it ready.
      if (state !== "ready" && isPreparing(guid)) state = "loading";
      publishedAssetStates.set(guid, state);
    }
    assetStates.publish(guids, (guid) => publishedAssetStates.get(guid)!);
  };
  /** An asset another scope holds ready stays ready, whatever a further preparation of it comes to. */
  const publishUnlessReady = (guids: readonly string[], state: "loading" | "failed" | "unloaded") =>
    publishAssetStates(guids.filter((guid) => publishedAssetStates.get(guid) !== "ready"), state);
  /**
   * The prepared sources of the game's Scenes, preloads, voices and command loads. A voice's are not prepared for drawing,
   * which is enough: a sound requires only what is heard (its mixer, attenuation and curves), so that is all a command can
   * share of it.
   */
  const sourceScopes = createSourceScopes<PlaySourceScope>({
    closure: (ids, { coverage }) => {
      const closure = new Set<string>();
      const visit = (guid: string) => { if (!closure.has(guid)) { closure.add(guid); coverage.dependencies.get(guid)?.forEach(visit); } };
      ids.forEach(visit);
      return closure;
    },
    isFont: (guid, { coverage }) => coverage.typeOf(guid) === "Font",
    isModel: (guid, { coverage }) => coverage.typeOf(guid) === "Model",
    failed: (guid) => failedAssets.has(guid),
    classes: () => scriptUnion.scripts,
    // After what the game waits for, such as the Scene it is changing to.
    load: (ids, signal) => loadAssets(ids, { consumer: "what the game still uses", signal, priority: "background" }),
    loadFailed: (ids, error) => {
      const { error: reason, assetLabel } = preloadFailure(error, () => describeAssets(ids));
      console.warn(`[play] What was loaded with ${assetLabel} stays loaded, as a load without the rest failed: ${reason}`);
    },
  });
  const markSourceReady = (prepared: PlaySourcePreparation) => {
    const scope = preparedSourceScopes.get(prepared);
    if (!scope) return;
    scope.ready = true;
    publishAssetStates(scope.guids, "ready");
  };
  let sourceControlWork: Promise<void> = Promise.resolve();
  let lastPublishedBatch: readonly ControlMessage[] | null = null;
  const publishSourceBatch = (getControls: () => readonly ControlMessage[] | void): Promise<void> => {
    const work = sourceControlWork.catch(() => {}).then(async () => {
      if (ctx.stopped()) return;
      const controls = options.getSourceControls?.() ?? getControls() ?? [];
      if (controls.length > 0 && controls === lastPublishedBatch && scriptUnion.known) return;
      lastPublishedBatch = null;
      for (const control of controls) {
        await publishSourceControl(control);
      }
      if (scriptUnion.known) lastPublishedBatch = controls;
    });
    sourceControlWork = work;
    return work;
  };
  const publishReleasedSources = (controls: readonly ControlMessage[] | void | (() => readonly ControlMessage[] | void)) => {
    if (ctx.stopped()) return;
    void publishSourceBatch(typeof controls === "function" ? controls : () => controls).catch((error: unknown) => {
      options.onLog?.(`Source release: ${error instanceof Error ? error.message : String(error)}`, "error");
    });
    if (options.getAssetLoadState) publishAssetStates([...knownAssetGuids], "unloaded", true);
  };
  /** Prepares what was read for the renderer and the game. Nothing holds it yet. */
  const loadSources = async (
    prepared: PlaySourcePreparation, signal: AbortSignal, prepare = false,
    priority: import("@haptic/core").RuntimeAssetSchedulerPriority = "gameplay", warm = false,
    onProgress?: (progress: number) => void,
  ): Promise<LoadedSources<PlaySourceScope>> => {
    let releaseRender: (() => void) | undefined;
    const scope = { guids: [...(prepared.required ?? [])], ready: false };
    preparedSourceScopes.set(prepared, scope);
    publishUnlessReady(scope.guids, "loading");
    const releaseState = () => {
      preparedSourceScopes.delete(prepared);
      const remaining = new Set([...preparedSourceScopes.values()].filter((owner) => owner.ready).flatMap((owner) => owner.guids));
      if (initialSourcesReady) for (const guid of initialSourceGuids) remaining.add(guid);
      for (const guid of scope.guids) if (!remaining.has(guid)) preparedAssetGuids.delete(guid);
      publishAssetStates(scope.guids.filter((guid) => !remaining.has(guid)), "unloaded");
    };
    try {
      signal.throwIfAborted();
      releaseRender = await handle.acquireSceneSources(prepared.sources, { prepare, warm, signal, priority, onProgress });
      signal.throwIfAborted();
      await publishSourceBatch(() => prepared.getControls?.() ?? prepared.controls);
      signal.throwIfAborted();
      if (prepare) markSourceReady(prepared);
      const { required: holds = new Set<string>(), coverage } = prepared;
      return { scope: { holds, coverage, current: coverage.current }, release: () => {
        releaseRender?.();
        releaseRender = undefined;
        prepared.release();
        releaseState();
        publishReleasedSources(prepared.controlsAfterRelease);
      } };
    } catch (error) {
      releaseRender?.();
      prepared.release();
      // Whoever asked for it says what failed; what it required did not, and is only let go of.
      releaseState();
      publishReleasedSources(prepared.controlsAfterRelease);
      throw error;
    }
  };
  /** Loads `ids` whole, for a preload or for commands that go on without what loaded their assets. Nothing holds it yet. */
  const loadAssets = async (
    ids: readonly string[],
    request: Parameters<PlayAssetSourceLoader>[1],
    warm = false, prepared?: (share: number) => void,
  ) => {
    const sources = await options.acquireAssetSources!([...ids], request);
    try { return await loadSources(sources, request.signal, true, request.priority, warm, prepared); }
    catch (error) {
      // The loader's errors name their assets themselves; what fails after it, in the renderer or the game, names none.
      const reason = error instanceof Error ? error.message : String(error);
      throw new PlayAssetPreparationError(reason, { assets: sources.coverage.describe(ids), reason, cause: error });
    }
  };
  // Nothing else may happen in the game for long, and it would go on taking the asset for a damaged one.
  const stopListening = options.onAssetFailuresForgotten?.(() => {
    if (!ctx.stopped()) publishAssetStates([...publishedAssetStates].flatMap(([guid, state]) => state === "failed" ? [guid] : []), "unloaded", true);
  });
  const prepareSources = async (...load: Parameters<typeof loadSources>) => sourceScopes.hold(await loadSources(...load));
  const acquireScene: AcquireRuntimeScene | undefined = options.acquireSceneSources ? async (guid, request) => {
    publishAssetStates([guid], "loading");
    if (request.stream) streamSceneAssets.set(request.stream.actorGuid, { guid, loadId: request.stream.streamLoadId });
    let prepared: Awaited<ReturnType<PlaySceneSourceLoader>>;
    let release: () => void;
    const report = risingProgress((progress) => request.onProgress?.(progress));
    try {
      prepared = await options.acquireSceneSources!(guid, { ...request, onProgress: (progress) => report(sourceFilesProgress(progress)) });
      release = await prepareSources(prepared, request.signal, true, undefined, undefined, (progress) => report(sourcePreparationProgress(progress)));
    } catch (error) {
      publishAssetStates([guid], request.signal.aborted ? "unloaded" : "failed");
      throw error;
    }
    preparedScenes.set(guid, prepared.scene);
    if (prepared.audioReverb) preparedSceneReverbs.set(guid, prepared.audioReverb);
    else preparedSceneReverbs.delete(guid);
    let sceneScopes = sceneSourceScopes.get(guid);
    if (!sceneScopes) sceneSourceScopes.set(guid, sceneScopes = new Set());
    sceneScopes.add(prepared);
    if (request.stream) streamSceneAssets.set(request.stream.actorGuid, { guid, loadId: request.stream.streamLoadId, prepared });
    sceneSourceOwners.set(guid, (sceneSourceOwners.get(guid) ?? 0) + 1);
    let released = false;
    return { scene: prepared.scene, release: () => {
      if (released) return;
      released = true;
      sceneSourceScopes.get(guid)?.delete(prepared);
      if (!sceneSourceScopes.get(guid)?.size) sceneSourceScopes.delete(guid);
      const remaining = (sceneSourceOwners.get(guid) ?? 1) - 1;
      if (remaining) sceneSourceOwners.set(guid, remaining);
      else {
        sceneSourceOwners.delete(guid); preparedScenes.delete(guid); preparedSceneReverbs.delete(guid);
        preparedAssetGuids.delete(guid); publishAssetStates([guid], "unloaded");
      }
      release();
    } };
  } : undefined;
  handle.setCommandSourceLoader?.(options.acquireAssetSources ? async (guids, request) => {
    request.signal.throwIfAborted();
    // What a held scope covers stays loaded, prepared and published while it is held: the command uses that.
    return sourceScopes.share(guids, request.fontModes)
      ?? prepareSources(await options.acquireAssetSources!([...guids], request), request.signal, true);
  } : null);
  const sceneSources = acquireScene ? createSceneSourceHost({ acquireScene,
    send: (control) => ctx.worker()?.postControl(control),
  }) : undefined;
  /** How a message names assets by the game's catalog, which a session may lack and which may lack one: never by an id. */
  const describeAssets = (guids: readonly string[]) => guids.map((guid) => {
    const asset = options.assetCatalog?.find((entry) => entry.guid === guid);
    return asset ? formatPlayAsset({ guid, name: asset.name, type: asset.type, path: "" }) : "an asset of this project";
  }).join(", ");
  const preloads = createAssetPreloadHost({
    worker: ctx.worker,
    runtime: ctx.runtime,
    ready: (guid) => publishedAssetStates.get(guid) === "ready",
    unavailable: "This Play session has no asset source loader.",
    // A preload is a latent spawn's (Spawn Actor, a Class load): it resolves with the actor's variants compiled.
    load: options.acquireAssetSources ? async ({ preloadId, assetGuids, ownerId, signal, priority, filesRead, prepared }) => {
      const loaded = await loadAssets(assetGuids, { consumer: ownerId, signal, priority, onProgress: filesRead, onRequired: (guids) => {
        if (!preparingPreloads.has(preloadId)) return;
        preparingPreloads.set(preloadId, guids);
        publishUnlessReady([...guids], "loading");
      } }, true, prepared);
      return sourceScopes.hold(loaded);
    } : null,
    failure: (error, { assetGuids }) => preloadFailure(error, () => describeAssets(assetGuids)),
    started: ({ preloadId, assetGuids }) => {
      preparingPreloads.set(preloadId, new Set(assetGuids));
      for (const guid of assetGuids) failedAssets.delete(guid);
      publishUnlessReady(assetGuids, "loading");
    },
    loaded: ({ preloadId, assetGuids }) => { preparingPreloads.delete(preloadId); publishAssetStates(assetGuids, "ready"); },
    failing: ({ assetGuids }) => { for (const guid of assetGuids) if (publishedAssetStates.get(guid) !== "ready") failedAssets.add(guid); },
    dropped: ({ preloadId, assetGuids }) => {
      const prepared = [...new Set([...assetGuids, ...preparingPreloads.get(preloadId) ?? []])];
      preparingPreloads.delete(preloadId);
      if (options.getAssetLoadState) publishAssetStates(prepared, "unloaded", true);
      else publishUnlessReady(prepared, "unloaded");
    },
    repeated: "ignore",
    waitersFirst: true,
  });
  let initialSourcesReleased = false;
  const releaseInitialSources = () => {
    if (initialSourcesReleased) return;
    initialSourcesReleased = true;
    preloads.afterReliant(dropInitialSources);
  };
  const dropInitialSources = () => {
    handle.releaseInitialSources();
    publishReleasedSources(options.releaseInitialSources?.());
    const scoped = new Set([...preparedSourceScopes.values()].flatMap((scope) => scope.guids));
    const persistent = options.getSourceControls?.().flatMap((control) => control.type === "loadSceneContent" ? control.assetGuids : []) ?? [];
    const unscoped = [...initialSourceGuids].filter((guid) => !scoped.has(guid));
    for (const guid of unscoped) preparedAssetGuids.delete(guid);
    initialSourceGuids.clear();
    for (const guid of persistent) if (!scoped.has(guid)) initialSourceGuids.add(guid);
    if (initialSourcesReady) publishAssetStates([...initialSourceGuids], "ready");
    // Nothing holds the rest any more: a spawn that uses one loads it again first.
    publishAssetStates(unscoped.filter((guid) => !initialSourceGuids.has(guid)), "unloaded", true);
    for (const guid of preparedScenes.keys()) if (!sceneSourceOwners.has(guid)) preparedScenes.delete(guid);
    for (const guid of preparedSceneReverbs.keys()) if (!sceneSourceOwners.has(guid)) preparedSceneReverbs.delete(guid);
    for (const key of ["textureBytes", "modelBytes", "modelPayloads", "complexMeshes", "spritePayloads", "spriteAnimationPayloads",
      "tilemapPayloads", "tilesetPayloads", "waterPayloads", "fontFacetypeBytes", "fontMsdfJson", "fontMsdfPng",
      "fontCssStackByGuid", "fontPixelSizeByGuid", "fontFaceEntries", "materialDocuments", "materialFunctions", "audioLibrary", "particleLibrary",
      "renderTargets", "renderTargetTextures", "areaEmissions", "texturePixelSizes", "modelClipAnimationGuids",
      "retargetAnimationLoads", "animGraphs", "behaviourTrees", "blackboards", "dataAssets", "curveAssets", "cameraShakeAssets", "timelineClipAssets", "sceneNavmeshBytes",
      "sceneComponentChunks", "audioReverbByScene", "navmeshBytes", "audioReverbBytes", "scenes", "scene", "sceneLayers"] as const) delete options[key];
    const loadControl = ctx.loadControl();
    loadControl.scene = undefined;
    loadControl.scenes = undefined;
    loadControl.sceneLayers = undefined;
  };
  const audioAssetReady = (guid: string) => {
    for (const [prepared, scope] of preparedSourceScopes) if (scope.guids.includes(guid)) markSourceReady(prepared);
    publishAssetStates([guid], "ready");
  };
  const sceneReady = (sceneAssetGuid: string) => {
    if (!initialSourcesReleased) { initialSourcesReady = true; publishAssetStates([...initialSourceGuids], "ready"); }
    for (const prepared of sceneSourceScopes.get(sceneAssetGuid) ?? []) markSourceReady(prepared);
    publishAssetStates([sceneAssetGuid], "ready");
  };
  const streamReady = (actorGuid: string, streamLoadId: number) => {
    const source = streamSceneAssets.get(actorGuid);
    if (source?.loadId === streamLoadId) {
      if (source.prepared) markSourceReady(source.prepared);
      publishAssetStates([source.guid], "ready");
    }
  };
  const streamFailed = (actorGuid: string, streamLoadId: number) => {
    const source = streamSceneAssets.get(actorGuid);
    if (source?.loadId === streamLoadId) publishAssetStates([source.guid], "failed");
  };
  const receive = (command: CommandMessage) => {
    if (command.type === "assetSourcesReady") {
      const request = sourceRequests.get(command.requestId);
      sourceRequests.delete(command.requestId);
      if (command.success) request?.resolve();
      else request?.reject(new Error(command.error ?? "Script sources failed to prepare."));
      return true;
    }
    if (command.type === "requestComplexCollision") { answerModelTriangles(command.assetGuid, "loadComplexCollision"); return true; }
    if (command.type === "requestModelTriangles") { answerModelTriangles(command.assetGuid, "loadModelTriangles"); return true; }
    if (command.type === "requestText2DGlyphs") { answerText2DGlyphs(command.requests); return true; }
    if (preloads.receive(command)) return true;
    return sceneSources?.receive(command) ?? false;
  };
  const dispose = () => {
    for (const request of sourceRequests.values()) request.reject(new Error("Play stopped during script preparation."));
    sourceRequests.clear();
    sceneSources?.dispose();
    preloads.dispose();
    sourceScopes.dispose();
    stopListening?.();
    preparedScenes.clear();
    preparedSceneReverbs.clear();
    sceneSourceOwners.clear();
    streamSceneAssets.clear();
    sceneSourceScopes.clear();
    preparedSourceScopes.clear();
  };
  return {
    sessionSourcesReady,
    acquireScene,
    preparedScenes,
    preparedSceneReverbs,
    prepareSources,
    publishAssetStates,
    audioAssetReady,
    sceneReady,
    streamReady,
    streamFailed,
    receive,
    releaseInitialSources,
    releaseSessionSources: () => {
      releaseSessionSources?.();
      releaseSessionSources = undefined;
    },
    dispose,
  };
}

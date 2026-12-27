import {
  createSceneSourceHost,
  applyRuntimeSourceControl,
  compiledScriptKey,
  ReliantLoads,
  type AcquireRuntimeScene,
  type RuntimeDriver,
} from "@haptic/runtime";
import { risingProgress, sourceFilesProgress, sourcePreparationProgress, type RuntimeAssetPreloadHostResult, type SerializedScene } from "@haptic/core";
import { measureText2DGlyphs, type EngineHandle } from "@haptic/render";
import type { CommandMessage, ControlMessage, ScriptBundleEntry } from "@haptic/bridge";
import type { GameWorkerHost } from "./game-worker-host";
import { playAssetPreparationErrorOf } from "./play-asset-problems";
import type {
  PlaySceneSourceLoader,
  PlaySessionOptions,
  PlaySourcePreparation,
} from "./play-session-types";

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
 * assets and reports the failure there. Never the requester's object id, which means nothing to the user.
 */
export function preloadFailure(preloadId: string, error: unknown): RuntimeAssetPreloadHostResult {
  const preparation = playAssetPreparationErrorOf(error);
  if (!preparation) return { preloadId, success: false, error: error instanceof Error ? error.message : String(error) };
  return {
    preloadId, success: false, error: preparation.reason, assetLabel: preparation.assets,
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

/** Same module and metadata: the runtime keeps a held script that compares equal. */
function sameScript(held: ScriptBundleEntry | undefined, next: ScriptBundleEntry): boolean {
  return held === next || (held !== undefined && held.source === next.source &&
    JSON.stringify({ ...held, source: "" }) === JSON.stringify({ ...next, source: "" }));
}

/**
 * A replacing `loadScripts` reduced to the scripts the runtime does not hold, retaining the held ones that stay;
 * null when the runtime already holds exactly this union. Anything else is sent as it is.
 */
function scriptDelta(held: ReadonlyMap<string, ScriptBundleEntry> | null,
  control: Extract<ControlMessage, { type: "loadScripts" }>): Extract<ControlMessage, { type: "loadScripts" }> | null {
  if (!held || !control.replace || control.retain || control.spawn?.length) return control;
  const union = new Set(control.scripts.map(compiledScriptKey));
  const changed = control.scripts.filter((script) => !sameScript(held.get(compiledScriptKey(script)), script));
  if (!changed.length && [...held.keys()].every((key) => union.has(key))) return null;
  const sent = new Set(changed.map(compiledScriptKey));
  return { ...control, scripts: changed, retain: [...union].filter((key) => held.has(key) && !sent.has(key)) };
}

/** What the runtime holds once `control` is delivered. */
function heldScriptsAfter(held: ReadonlyMap<string, ScriptBundleEntry> | null,
  control: Extract<ControlMessage, { type: "loadScripts" }>): Map<string, ScriptBundleEntry> | null {
  if (control.replace) {
    if (control.retain && !held) return null;
    const next = new Map(control.retain?.flatMap((key) => held?.has(key) ? [[key, held.get(key)!] as const] : []) ?? []);
    for (const script of control.scripts) next.set(compiledScriptKey(script), script);
    return next;
  }
  if (!held) return null;
  const next = new Map(held);
  for (const script of control.scripts) next.set(compiledScriptKey(script), script);
  return next;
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
  /**
   * The script union the runtime holds, by `compiledScriptKey`: the boot scripts, then each union a
   * `loadScripts` delivered. Null after a failed delivery, so the next one sends its whole union again.
   */
  let heldScripts: Map<string, ScriptBundleEntry> | null = new Map((options.scripts ?? []).map((script) => [compiledScriptKey(script), script]));
  /** The last content control of each type the runtime applied; a failed delivery forgets its type. */
  const appliedContent = new Map<ControlMessage["type"], ControlMessage>();
  const publishSourceControl = async (requested: ControlMessage) => {
    const control = requested.type === "loadScripts" ? scriptDelta(heldScripts, requested) : requested;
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
      if (control.type === "loadScripts") heldScripts = null;
      if (content) appliedContent.delete(control.type);
      throw error;
    }
    if (requested.type === "loadScripts") heldScripts = heldScriptsAfter(heldScripts, requested);
    if (content) appliedContent.set(control.type, control);
  };
  // Runtime fallback for a Complex Collision Model the content scan missed. The
  // answer is always asynchronous, so it never re-enters the requesting tick.
  const answerComplexCollision = (assetGuid: string) => {
    void Promise.resolve()
      .then(() => options.cookComplexCollision?.(assetGuid) ?? null)
      .catch((error: unknown) => {
        options.onLog?.(`Complex Collision for ${assetGuid}: ${error instanceof Error ? error.message : String(error)}`, "warning");
        return null;
      })
      .then((mesh) => ctx.stopped() ? undefined : publishSourceControl(mesh
        ? { type: "loadComplexCollision", meshes: [{ guid: assetGuid, positions: mesh.positions, indices: mesh.indices }] }
        : { type: "loadComplexCollision", meshes: [], unavailable: [assetGuid] }))
      .catch((error: unknown) => options.onLog?.(`Complex Collision for ${assetGuid}: ${String(error)}`, "error"));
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
  const publishedAssetStates = new Map<string, import("@haptic/core").RuntimeAssetLoadState>();
  const preparedSourceScopes = new Map<PlaySourcePreparation, { guids: string[]; ready: boolean }>();
  const sceneSourceScopes = new Map<string, Set<PlaySourcePreparation>>();
  const streamSceneAssets = new Map<string, { guid: string; loadId: number; prepared?: PlaySourcePreparation }>();
  /**
   * What the current receiver holds of each published state: the runtime merges published states and changes none
   * itself, so each publish posts only the states that changed since its receiver last took one.
   */
  let postedAssetStates = new Map<string, import("@haptic/core").RuntimeAssetLoadState>();
  let postedTo: GameWorkerHost | RuntimeDriver | null = null;
  const publishAssetStates = (guids: readonly string[], fallback: import("@haptic/core").RuntimeAssetLoadState, queryCache = false) => {
    const states = guids.map((guid) => {
      knownAssetGuids.add(guid);
      if (!queryCache && fallback === "ready") preparedAssetGuids.add(guid);
      const cached = queryCache ? options.getAssetLoadState?.(guid) : undefined;
      let state = cached === "ready" && !preparedAssetGuids.has(guid) ? "unloaded" as const : cached ?? fallback;
      if (state === "unloaded" && publishedAssetStates.get(guid) === "failed") state = "failed";
      publishedAssetStates.set(guid, state);
      return { guid, state };
    });
    const worker = ctx.worker();
    const target = worker ?? ctx.runtime();
    if (!target) return;
    if (target !== postedTo) { postedTo = target; postedAssetStates = new Map(); }
    const changed = states.filter(({ guid, state }) => postedAssetStates.get(guid) !== state);
    if (!changed.length) return;
    for (const { guid, state } of changed) postedAssetStates.set(guid, state);
    if (worker) worker.postControl({ type: "assetLoadStates", states: changed });
    else ctx.runtime()?.setAssetLoadStates(changed);
  };
  /** An asset another scope holds ready stays ready, whatever a further preparation of it comes to. */
  const publishUnlessReady = (guids: readonly string[], state: "loading" | "failed" | "unloaded") =>
    publishAssetStates(guids.filter((guid) => publishedAssetStates.get(guid) !== "ready"), state);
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
      if (controls.length > 0 && controls === lastPublishedBatch && heldScripts !== null) return;
      lastPublishedBatch = null;
      for (const control of controls) {
        await publishSourceControl(control);
      }
      if (heldScripts !== null) lastPublishedBatch = controls;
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
  const prepareSources = async (
    prepared: PlaySourcePreparation, signal: AbortSignal, prepare = false,
    priority: import("@haptic/core").RuntimeAssetSchedulerPriority = "gameplay", warm = false,
    onProgress?: (progress: number) => void,
  ) => {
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
      let released = false;
      return () => {
        if (released) return;
        released = true;
        releaseRender?.();
        releaseRender = undefined;
        prepared.release();
        releaseState();
        publishReleasedSources(prepared.controlsAfterRelease);
      };
    } catch (error) {
      releaseRender?.();
      prepared.release();
      publishUnlessReady(scope.guids, signal.aborted ? "unloaded" : "failed");
      releaseState();
      publishReleasedSources(prepared.controlsAfterRelease);
      throw error;
    }
  };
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
  handle.setCommandSourceLoader?.(options.acquireAssetSources ? async (guids, request) =>
    prepareSources(await options.acquireAssetSources!([...guids], request), request.signal, true) : null);
  const sceneSources = acquireScene ? createSceneSourceHost({ acquireScene,
    send: (control) => ctx.worker()?.postControl(control),
  }) : undefined;
  const preloads = new Map<string, { controller: AbortController; release?: () => void; guids: string[] }>();
  /** A global Scene Layer's actor outlives the first Scene, whose sources its own load may still rely on. */
  const reliant = new ReliantLoads();
  const publishPreloadResult = (result: RuntimeAssetPreloadHostResult) => {
    const worker = ctx.worker();
    if (worker) worker.postControl({ type: "assetPreloadResult", ...result });
    else ctx.runtime()?.notifyAssetPreloadResult(result);
  };
  const releasePreload = (preloadId: string) => {
    const request = preloads.get(preloadId);
    if (!request) return;
    preloads.delete(preloadId);
    request.controller.abort(new Error("Asset preload was released."));
    request.release?.();
    reliant.settle(preloadId);
    if (options.getAssetLoadState) publishAssetStates(request.guids, "unloaded", true);
  };
  const receivePreload = (command: CommandMessage) => {
    if (command.type === "assetPreloadRelease") { releasePreload(command.preloadId); return true; }
    if (command.type !== "assetPreload") return false;
    const { preloadId, assetGuids, ownerId, priority } = command;
    if (preloads.has(preloadId)) return true;
    if (!options.acquireAssetSources) {
      publishPreloadResult({ preloadId, success: false, error: "This Play session has no asset source loader." });
      return true;
    }
    const request: { controller: AbortController; release?: () => void; guids: string[] } = {
      controller: new AbortController(), guids: assetGuids,
    };
    preloads.set(preloadId, request);
    if (assetGuids.length && assetGuids.every((guid) => publishedAssetStates.get(guid) === "ready")) reliant.begin(preloadId);
    publishUnlessReady(assetGuids, "loading");
    const report = risingProgress((progress) => { if (preloads.get(preloadId) === request) publishPreloadResult({ preloadId, success: true, progress }); });
    void options.acquireAssetSources(assetGuids, { consumer: ownerId, signal: request.controller.signal, priority,
      onProgress: (progress) => report(sourceFilesProgress(progress)),
    // A preload is a latent spawn's (Spawn Actor, a Class load): it resolves with the actor's variants compiled.
    }).then((prepared) => prepareSources(prepared, request.controller.signal, true, priority, true, (progress) => report(sourcePreparationProgress(progress)))).then((release) => {
      if (preloads.get(preloadId) !== request) { release(); return; }
      request.release = release;
      reliant.settle(preloadId);
      publishAssetStates(assetGuids, "ready");
      publishPreloadResult({ preloadId, success: true, progress: 1 });
    }).catch((error: unknown) => {
      if (preloads.get(preloadId) !== request) return;
      releasePreload(preloadId);
      publishUnlessReady(assetGuids, "failed");
      publishPreloadResult(preloadFailure(preloadId, error));
    });
    return true;
  };
  let initialSourcesReleased = false;
  const releaseInitialSources = () => {
    if (initialSourcesReleased) return;
    initialSourcesReleased = true;
    reliant.after(dropInitialSources);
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
    if (command.type === "requestComplexCollision") { answerComplexCollision(command.assetGuid); return true; }
    if (command.type === "requestText2DGlyphs") { answerText2DGlyphs(command.requests); return true; }
    if (receivePreload(command)) return true;
    return sceneSources?.receive(command) ?? false;
  };
  const dispose = () => {
    for (const request of sourceRequests.values()) request.reject(new Error("Play stopped during script preparation."));
    sourceRequests.clear();
    sceneSources?.dispose();
    for (const preloadId of preloads.keys()) releasePreload(preloadId);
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

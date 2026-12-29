import { defaultGravity } from "@haptic/core";
import type { ControlMessage, ScriptBundleEntry } from "@haptic/bridge";
import { buildMaterialParameterCatalog } from "@haptic/shader-graph";
import { parseAnimGraphDocument, resolveAnimGraphClips } from "@haptic/anim-graph";
import { parseBehaviourTreeDocument } from "@haptic/behaviour-tree";
import {
  bootRuntimeInProcess,
  type RuntimeDriver,
  type SessionDiagnosticAggregator,
} from "@haptic/runtime";
import { buildParticleParameterCatalog, materialParameterTextureAssetGuids } from "@haptic/assets";
import { packedPlayControls } from "@haptic/exporter";
import { editorThirdPartyNoticesUrl } from "../lib/public-engine-assets";
import { snapshotVerificationRequested } from "../lib/snapshot-verification-setting";
import type { GameWorkerHost } from "./game-worker-host";
import { deviceEnvironment } from "@haptic/vfs";
import { newSessionSeed, resolvePlayFrameCap } from "@haptic/core";
import { selectedAudioMixerVolumes } from "@haptic/render";
import { playLoadControl, type PlayLoad } from "./play-physics";
import type { PlaySessionOptions } from "./play-session-types";

const FIXTURE_ASSET = "preview-fixture";
const FIXTURE_NODE = "throw-node";

const parsedAnimGraphCache = new WeakMap<object, ReturnType<typeof parseAnimGraphDocument>>();

function parseAnimGraphCached(document: unknown): ReturnType<typeof parseAnimGraphDocument> {
  if (!document || typeof document !== "object") return parseAnimGraphDocument(document);
  if (parsedAnimGraphCache.has(document)) return parsedAnimGraphCache.get(document) ?? null;
  const parsed = parseAnimGraphDocument(document);
  parsedAnimGraphCache.set(document, parsed);
  return parsed;
}

type MaterialCatalogMemo = {
  documents: ReadonlyMap<string, unknown>;
  functions: ReadonlyMap<string, unknown> | undefined;
  docEntries: Array<[string, unknown]>;
  fnEntries: Array<[string, unknown]>;
  catalog: ReturnType<typeof buildMaterialParameterCatalog>;
};
let materialCatalogMemo: MaterialCatalogMemo | null = null;

function sameMapSnapshot(entries: ReadonlyArray<[string, unknown]>, map: ReadonlyMap<string, unknown> | undefined): boolean {
  const size = map?.size ?? 0;
  if (entries.length !== size) return false;
  if (size === 0) return true;
  for (const [key, value] of entries) {
    if (map!.get(key) !== value) return false;
  }
  return true;
}

function buildMaterialParameterCatalogCached(
  documents: Parameters<typeof buildMaterialParameterCatalog>[0],
  functions: Parameters<typeof buildMaterialParameterCatalog>[1],
): ReturnType<typeof buildMaterialParameterCatalog> {
  if (
    materialCatalogMemo &&
    sameMapSnapshot(materialCatalogMemo.docEntries, documents) &&
    sameMapSnapshot(materialCatalogMemo.fnEntries, functions)
  ) {
    return materialCatalogMemo.catalog;
  }
  const catalog = buildMaterialParameterCatalog(documents, functions);
  materialCatalogMemo = {
    documents,
    functions,
    docEntries: [...documents.entries()],
    fnEntries: [...(functions?.entries() ?? [])],
    catalog,
  };
  return catalog;
}

export function playSessionBootControls(options: {
  load: Extract<ControlMessage, { type: "load" }>;
  scripts?: readonly ScriptBundleEntry[];
  /** The session's content controls (`packedPlayControls`). */
  content?: readonly ControlMessage[];
  navmeshBytes?: Uint8Array | null;
  pauseOnPlay?: boolean;
}): ControlMessage[] {
  const controls: ControlMessage[] = [options.load];
  if ((options.scripts?.length ?? 0) > 0) {
    controls.push({
      type: "loadScripts",
      scripts: [...(options.scripts ?? [])],
      spawn: [],
    });
  }
  controls.push(...options.content ?? []);
  const navmesh = options.navmeshBytes;
  if (navmesh && navmesh.byteLength > 0) {
    // `load` already clones every Scene's mesh into the worker, the startup one included; asking the
    // worker to import that entry avoids a second copy. Otherwise send one private buffer, which the
    // host transfers.
    const catalogued = options.load.sceneNavmeshBytes?.[options.load.sceneAssetGuid] === navmesh;
    controls.push(catalogued ? { type: "loadNavMesh" } : {
      type: "loadNavMesh",
      bytes: navmesh.buffer.slice(navmesh.byteOffset, navmesh.byteOffset + navmesh.byteLength) as ArrayBuffer,
    });
  }
  controls.push({ type: "play" });
  if (options.pauseOnPlay) {
    controls.push({ type: "setPaused", paused: true });
  }
  return controls;
}

/** When Play injects a fixture throw and a tree is loaded, navigate to the task. */
export function previewFixtureThrowHint(
  trees?: ReadonlyArray<{ guid: string; document: unknown }>,
): { assetGuid: string; btNodeId: string } | null {
  const entry = trees?.[0];
  if (!entry) return null;
  const parsed = parseBehaviourTreeDocument(entry.document);
  const task = parsed?.nodes.find((node) => node.kind === "task");
  if (!task) return null;
  return { assetGuid: entry.guid, btNodeId: task.id };
}

/** What a session boots with: its `load` control, its scripts and its Animation Graphs with their clips resolved. */
export type PlaySessionLoad = {
  loadControl: Extract<ControlMessage, { type: "load" }>;
  scripts: readonly ScriptBundleEntry[];
  animGraphs: ReadonlyArray<{ guid: string; document: unknown }> | undefined;
};

/** Build the session's boot load; `sceneSourcesAvailable` is whether Scenes load through the session's source loader. */
export function playSessionLoad(options: PlaySessionOptions, sceneSourcesAvailable: boolean): PlaySessionLoad {
  const scripts = options.scripts ?? [];
  const physics = options.physics ?? {
    physicsWorld: "3d" as const,
    gravity: defaultGravity(),
  };
  const animClipCatalog = options.animClipCatalog && [...options.animClipCatalog];
  const animGraphs = options.animGraphs?.map((entry) => {
    const document = parseAnimGraphCached(entry.document);
    return document && animClipCatalog
      ? { ...entry, document: resolveAnimGraphClips(document, animClipCatalog) }
      : entry;
  });
  const { frameCap, frameCapAutomatic } = resolvePlayFrameCap(options.frameCap);
  const load: PlayLoad = {
    sessionMode: options.mode ?? "play",
    // Play and Simulate run inside the editor and keep Development Only nodes.
    environment: { ...deviceEnvironment(), inEditor: true, developmentBuild: true },
    // Each session draws different random numbers until a graph sets the global seed.
    seed: newSessionSeed(),
    sessionGeneration: options.sessionGeneration,
    simulationAssetGuids: options.simulationAssetGuids ? [...options.simulationAssetGuids] : undefined,
    saveGame: options.saveGame,
    frameCap,
    frameCapAutomatic,
    // The Play view's game-frame cadence paces the worker (`HostFrameDriver`); in-process ignores it.
    frameSource: "host",
    garbageCollectionIntervalSeconds: options.garbageCollectionIntervalSeconds,
    physicsRate: options.physicsRate,
    maxPhysicsStepsPerFrame: options.maxPhysicsStepsPerFrame,
    traceByteBudget: options.traceByteBudget,
    renderSettings: options.consoleRenderSettings ?? options.renderSettings,
    sceneAssetGuid: options.sceneAssetGuid ?? "play-scene",
    scene: options.scene,
    physicsWorld: physics.physicsWorld,
    gravity: physics.gravity,
    project: options.project,
    thirdPartyNoticesUrl: editorThirdPartyNoticesUrl(),
    gameInstanceClass: options.gameInstanceClass,
    scenes: options.scenes,
    sceneCatalog: sceneSourcesAvailable ? options.sceneCatalog ?? [] : undefined,
    sceneNavmeshBytes: Object.fromEntries(options.sceneNavmeshBytes ?? []),
    sceneComponentChunks: options.sceneComponentChunks?.size ? Object.fromEntries(options.sceneComponentChunks) : undefined,
    sceneLayers: options.sceneLayers,
    // Every console command and debug line: Play is a development build.
    includeDebugCommands: undefined,
    traceDebugDraw: undefined,
    infiniteLoopDetection: options.infiniteLoopDetection,
    loopCount: options.loopCount,
    pauseOnErrors: options.pauseOnErrors,
    breakpoints: options.breakpoints,
    inputAssets: options.inputAssets,
    dataAssets: options.dataAssets,
    curveAssets: options.curveAssets,
    cameraShakeAssets: options.cameraShakeAssets,
    timelineClipAssets: options.timelineClipAssets,
    globalParameterCatalog: options.globalParameterCatalog,
    assetCatalog: options.assetCatalog,
    unpackagedAssetCatalog: options.unpackagedAssetCatalog,
    classAssetGuids: options.classAssetGuids,
    consoleCommands: options.consoleCommands,
    extensionLibraries: options.extensionLibraries?.length ? [...options.extensionLibraries] : undefined,
    focusNavigation: options.focusNavigation,
    sceneLayerPostProcessStack: options.sceneLayerPostProcessStack,
    pixelsPerUnit: options.pixelsPerUnit,
    pixelMatchedCameras: options.pixelMatchedCameras,
    collisionPresets: options.collisionPresets,
    colorPalettes: options.colorPalettes,
    audioMixer: selectedAudioMixerVolumes(options.audioLibrary),
    texturePixelSizes: Object.fromEntries(options.texturePixelSizes ?? []),
    // Play measures its layout fonts before the load.
    text2dLayoutFonts: options.text2dLayoutFonts,
    text2dLayoutFontsPending: undefined,
    audioAssetGuids: options.audioAssetGuids ?? [...(options.audioLibrary?.audio.keys() ?? [])],
    materialParameterCatalog: buildMaterialParameterCatalogCached(options.materialDocuments ?? new Map(), options.materialFunctions),
    particleParameterCatalog: options.particleLibrary ? buildParticleParameterCatalog(options.particleLibrary) : {},
    materialTextureAssetGuids: materialParameterTextureAssetGuids(options.textureBytes, options.renderTargetTextures),
    animClipCatalog,
    renderTargets: Object.fromEntries(options.renderTargets ?? []),
    renderTargetTextures: Object.fromEntries(options.renderTargetTextures ?? []),
    verifySnapshotPublishes: snapshotVerificationRequested() || undefined,
  };
  const loadControl = playLoadControl(load);
  return { loadControl, scripts, animGraphs };
}

/** The controls that boot the session's game Worker, in order. */
export function playSessionWorkerControls(
  options: PlaySessionOptions,
  { loadControl, scripts, animGraphs }: PlaySessionLoad,
): ControlMessage[] {
  return playSessionBootControls({
    load: loadControl,
    scripts,
    content: packedPlayControls({
      animGraphs: animGraphs ?? [],
      behaviourTrees: options.behaviourTrees ?? [],
      blackboards: options.blackboards ?? [],
      waterPayloads: options.waterPayloads ?? new Map(),
      tilemapPayloads: options.tilemapPayloads ?? new Map(),
      tilesetPayloads: options.tilesetPayloads ?? new Map(),
      spritePayloads: options.spritePayloads ?? new Map(),
      spriteAnimationPayloads: options.spriteAnimationPayloads ?? new Map(),
      modelPayloads: options.modelPayloads ?? new Map(),
      complexMeshes: options.complexMeshes ?? new Map(),
      pixelsPerUnit: options.pixelsPerUnit ?? 0,
      // Sent below: the load's catalog may not hold it.
      navmeshBytes: null,
    }),
    navmeshBytes: options.navmeshBytes,
    pauseOnPlay: options.pauseOnPlay,
  });
}

/** Boot the session's in-process fallback runtime from the controls its worker would have taken. */
export function bootInProcessPlay(
  inProcess: RuntimeDriver,
  options: PlaySessionOptions,
  load: PlaySessionLoad,
  stopped: () => boolean,
): ReturnType<typeof bootRuntimeInProcess> {
  inProcess.registerAnchors(FIXTURE_ASSET, [
    {
      line: 1,
      column: 0,
      assetGuid: FIXTURE_ASSET,
      graphId: "event-graph",
      nodeId: FIXTURE_NODE,
    },
  ]);
  return bootRuntimeInProcess(inProcess, playSessionWorkerControls(options, load), stopped);
}

/**
 * Preview's injected fixture throw, a microtask after boot, through whichever
 * runtime host the session has then. `options` is the session's live copy.
 */
export function schedulePreviewFixtureThrow(ctx: {
  options: PlaySessionOptions;
  runtime(): RuntimeDriver | null;
  worker(): GameWorkerHost | null;
  workerDiagnostics: SessionDiagnosticAggregator;
}): void {
  const { options, workerDiagnostics } = ctx;
  if (options.injectFixtureThrow) {
    queueMicrotask(() => {
      const hint = previewFixtureThrowHint(options.behaviourTrees);
      const runtime = ctx.runtime();
      if (runtime) {
        const err = new Error("Preview fixture throw");
        err.stack = `Error: Preview fixture throw\n    at run (haptic:///${FIXTURE_ASSET}.js:1:1)`;
        runtime.reportError(err, undefined, hint ?? undefined);
      } else if (ctx.worker()) {
        // Worker path: route through the same aggregator a real worker
        // `diagnostic` command would use, rather than a report shortcut.
        workerDiagnostics.push({
          code: "runtime.uncaught",
          message: "Preview fixture throw",
          severity: "error",
          assetGuid: hint?.assetGuid ?? FIXTURE_ASSET,
          graphId: hint ? undefined : "event-graph",
          nodeId: hint ? undefined : FIXTURE_NODE,
          btNodeId: hint?.btNodeId,
          frameId: 1,
        });
        options.onLog?.("Preview fixture throw", "error");
      }
    });
  }
}

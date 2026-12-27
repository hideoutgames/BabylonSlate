import { DEFAULT_GRAVITY, defaultGravity } from "@haptic/core";
import type { ControlMessage } from "@haptic/bridge";
import {
  normalizeScene,
  type MaterialParameterCatalog,
  type PhysicsWorldKind,
  type SerializedScene,
  type SerializedSceneLayer,
} from "@haptic/core";
import { publicAssetUrl } from "../lib/branding";

/** Public path of the self-hosted Havok wasm (same pattern as `/ktx2/`). */
const EDITOR_HAVOK_WASM_PATH = "/havok/HavokPhysics.wasm";

export type PlayPhysicsSettings = {
  physicsWorld: PhysicsWorldKind;
  gravity: [number, number, number];
};

export function editorHavokWasmUrl(): string {
  const path = publicAssetUrl(EDITOR_HAVOK_WASM_PATH);
  const origin =
    typeof globalThis.location?.origin === "string"
      ? globalThis.location.origin
      : "";
  if (origin && origin !== "null") {
    return new URL(path, origin).href;
  }
  return path;
}

export type PlaySceneDocument = {
  id: string;
  ref: { kind: string; path?: string };
  content: unknown;
};

function settingsFromContent(content: unknown): {
  physicsWorld?: string;
  gravity?: [number, number, number];
} | undefined {
  if (!content || typeof content !== "object") return undefined;
  const settings = (content as { settings?: unknown }).settings;
  if (!settings || typeof settings !== "object") return undefined;
  const record = settings as {
    physicsWorld?: string;
    gravity?: [number, number, number];
  };
  return {
    physicsWorld: record.physicsWorld,
    gravity: record.gravity,
  };
}

export function playPhysicsFromSceneSettings(
  settings?: {
    physicsWorld?: string;
    gravity?: [number, number, number];
  } | null,
): PlayPhysicsSettings {
  const gravity = settings?.gravity;
  return {
    physicsWorld: settings?.physicsWorld === "2d" ? "2d" : "3d",
    gravity:
      Array.isArray(gravity) && gravity.length >= 3
        ? [gravity[0] ?? 0, gravity[1] ?? DEFAULT_GRAVITY[1], gravity[2] ?? 0]
        : defaultGravity(),
  };
}

export function playPhysicsFromOpenDocuments(
  documents: readonly PlaySceneDocument[],
  activeDocumentId: string | null,
): PlayPhysicsSettings {
  const scene = findOpenSceneDocument(documents, activeDocumentId);
  return playPhysicsFromSceneSettings(settingsFromContent(scene?.content));
}

function findOpenSceneDocument(
  documents: readonly PlaySceneDocument[],
  activeDocumentId: string | null,
): PlaySceneDocument | undefined {
  const active = documents.find((entry) => entry.id === activeDocumentId);
  if (active?.ref.kind === "scene") return active;
  return documents.find((entry) => entry.ref.kind === "scene");
}

export type PlaySceneLoad = {
  sceneAssetGuid: string;
  scene: SerializedScene;
  path?: string;
};

/** Prefer the registry guid so `activeScene` resolves in every Play host. */
export function canonicalPlaySceneGuid(
  scene: Pick<PlaySceneLoad, "sceneAssetGuid" | "path">,
  guidForPath: (path: string) => string | null,
): string {
  return scene.path
    ? (guidForPath(scene.path) ?? scene.sceneAssetGuid)
    : scene.sceneAssetGuid;
}

/**
 * Which open scene document Play would load, without reading its content:
 * the same document as `playSceneFromOpenDocuments`, for callers that need
 * only its identity (the Play button, the Scene's guid) and so do not pay to
 * normalize every actor.
 */
export function playSceneRefFromOpenDocuments(
  documents: readonly PlaySceneDocument[],
  activeDocumentId: string | null,
): Pick<PlaySceneLoad, "sceneAssetGuid" | "path"> | null {
  const scene = findOpenSceneDocument(documents, activeDocumentId);
  if (!scene?.content) return null;
  return { sceneAssetGuid: scene.id, path: scene.ref.path };
}

/** Active (or first) open scene document for the Play `load` message. */
export function playSceneFromOpenDocuments(
  documents: readonly PlaySceneDocument[],
  activeDocumentId: string | null,
): PlaySceneLoad | null {
  const scene = findOpenSceneDocument(documents, activeDocumentId);
  if (!scene?.content) return null;
  return {
    sceneAssetGuid: scene.id,
    scene: normalizeScene(scene.content),
    path: scene.ref.path,
  };
}

export function playIsEnabled(
  documents: readonly PlaySceneDocument[],
  activeDocumentId: string | null,
  options?: {
    previewBuild?: boolean;
    playFromScene?: boolean;
    hasStartupScene?: boolean;
  },
): boolean {
  if (options?.previewBuild) return true;
  if (options?.playFromScene !== false) {
    if (playSceneRefFromOpenDocuments(documents, activeDocumentId) !== null) {
      return true;
    }
    return options?.hasStartupScene === true;
  }
  return options?.hasStartupScene === true;
}

/** Open scene when Play from Scene is on; otherwise the startup fallback. */
export function resolvePlayScene(options: {
  documents: readonly PlaySceneDocument[];
  activeDocumentId: string | null;
  playFromScene?: boolean;
  fallback?: PlaySceneLoad | null;
}): PlaySceneLoad | null {
  if (options.playFromScene !== false) {
    const open = playSceneFromOpenDocuments(
      options.documents,
      options.activeDocumentId,
    );
    if (open) return open;
  }
  return options.fallback ?? null;
}

export function resolvePreviewStartupGuid(options: {
  playFromScene: boolean;
  openSceneGuid: string | null | undefined;
  startupSceneGuid: string | null | undefined;
}): string | null {
  if (options.playFromScene) {
    const open = options.openSceneGuid?.trim() ?? "";
    if (open) return open;
  }
  const startup = options.startupSceneGuid?.trim() ?? "";
  return startup || null;
}

export function playLoadControl(options: {
  sessionMode?: import("@haptic/bridge").GameSessionMode;
  simulationAssetGuids?: string[];
  sessionGeneration?: number;
  saveGame?: import("@haptic/core").SaveGameConfiguration;
  frameCap?: number;
  /** `frameCap` is what Automatic gave this device (`resolvePlayFrameCap`). */
  frameCapAutomatic?: boolean;
  /** What paces a worker session's frames (`load.frameSource`). */
  frameSource?: "host" | "self";
  garbageCollectionIntervalSeconds?: number;
  /** Project Physics Rate (Hz) and Max Physics Steps per Frame (`load.physicsRate`, `load.maxPhysicsStepsPerFrame`). */
  physicsRate?: number;
  maxPhysicsStepsPerFrame?: number;
  traceByteBudget?: number;
  renderSettings?: import("@haptic/core").RenderSettings;
  project?: { name: string; version: string; buildNumber: number };
  /** Where the session runs: the editor's device, inside the editor, a development build. */
  environment?: import("@haptic/core").GameEnvironment;
  thirdPartyNoticesUrl?: string;
  inputAssets?: import("@haptic/core").InputAssetDefinition[];
  dataAssets?: import("@haptic/core").DataAssetCatalogEntry[];
  curveAssets?: import("@haptic/core").CurveAssetCatalogEntry[];
  cameraShakeAssets?: import("@haptic/core").CameraShakeCatalogEntry[];
  timelineClipAssets?: import("@haptic/core").TimelineClipAssetCatalogEntry[];
  globalParameterCatalog?: import("@haptic/core").GlobalParameterCatalog;
  /** Packaged authored assets the Asset Registry nodes query. */
  assetCatalog?: import("@haptic/core").RuntimeAssetCatalogEntry[];
  /** Project assets the packaged set leaves out, so a query that misses them warns (Editor Play only). */
  unpackagedAssetCatalog?: import("@haptic/core").RuntimeAssetCatalogEntry[];
  focusNavigation?: import("@haptic/core").FocusNavigationSettings;
  /** Project Scene Layer post-processing: the passes the session's shared layer stack starts with. */
  sceneLayerPostProcessStack?: import("@haptic/core").SceneLayerPostProcessEntry[];
  pixelsPerUnit?: number;
  /** Pixel-Perfect Mode with Nearest Texture Filtering (`pixelMatchedCameras`). */
  pixelMatchedCameras?: boolean;
  texturePixelSizes?: Record<string, { width: number; height: number }>;
  sceneAssetGuid?: string;
  scene?: SerializedScene;
  seed?: number;
  physicsWorld?: PhysicsWorldKind;
  gravity?: [number, number, number];
  collisionPresets?: readonly import("@haptic/core").CollisionPreset[];
  colorPalettes?: readonly import("@haptic/core").ColorPalette[];
  /** The selected Audio Mixer's volumes (`selectedAudioMixerVolumes`). */
  audioMixer?: { globalVolume: number; channels: Array<{ channelGuid: string; volume: number }> } | null;
  gameInstanceClass?: string;
  scenes?: Array<{ guid: string; scene: SerializedScene }>;
  sceneNavmeshBytes?: Record<string, Uint8Array>;
  sceneComponentChunks?: Record<string, Uint8Array>;
  sceneLayers?: Array<{ guid: string; layer: SerializedSceneLayer }>;
  infiniteLoopDetection?: boolean;
  /** Simulation's Pause on Errors. */
  pauseOnErrors?: boolean;
  /** Simulation: the enabled node breakpoints, checked from Begin Play on. */
  breakpoints?: import("@haptic/bridge").BreakpointLocation[];
  loopCount?: number;
  audioAssetGuids?: string[];
  materialParameterCatalog?: MaterialParameterCatalog;
  particleParameterCatalog?: import("@haptic/core").ParticleParameterCatalog;
  materialTextureAssetGuids?: string[];
  renderTargets?: Record<string, import("@haptic/core").RenderTargetPayload>;
  renderTargetTextures?: Record<string, import("@haptic/core").RenderTargetTexturePayload>;
  animClipCatalog?: Array<{
    guid: string;
    type: string;
    name: string;
    clipName?: string;
    durationMs?: number;
    skeletonGuid?: string | null;
    modelGuid?: string;
  }>;
}): Extract<ControlMessage, { type: "load" }> {
  const physics = playPhysicsFromSceneSettings({
    physicsWorld: options.physicsWorld,
    gravity: options.gravity,
  });
  return {
    type: "load",
    sessionMode: options.sessionMode,
    sessionGeneration: options.sessionGeneration,
    deferMaterialEdits: options.sessionMode === "simulate",
    simulationAssetGuids: options.simulationAssetGuids,
    saveGame: options.saveGame,
    frameCap: options.frameCap,
    ...(options.frameCapAutomatic ? { frameCapAutomatic: true } : {}),
    frameSource: options.frameSource,
    ...(options.garbageCollectionIntervalSeconds !== undefined ? { garbageCollectionIntervalSeconds: options.garbageCollectionIntervalSeconds } : {}),
    ...(options.physicsRate !== undefined ? { physicsRate: options.physicsRate } : {}),
    ...(options.maxPhysicsStepsPerFrame !== undefined ? { maxPhysicsStepsPerFrame: options.maxPhysicsStepsPerFrame } : {}),
    traceByteBudget: options.traceByteBudget,
    renderSettings: options.renderSettings,
    ...(options.project ? { project: options.project } : {}),
    ...(options.environment ? { environment: options.environment } : {}),
    ...(options.thirdPartyNoticesUrl ? { thirdPartyNoticesUrl: options.thirdPartyNoticesUrl } : {}),
    inputAssets: options.inputAssets,
    dataAssets: options.dataAssets,
    ...(options.curveAssets ? { curveAssets: options.curveAssets } : {}),
    ...(options.cameraShakeAssets ? { cameraShakeAssets: options.cameraShakeAssets } : {}),
    ...(options.globalParameterCatalog ? { globalParameterCatalog: options.globalParameterCatalog } : {}),
    ...(options.timelineClipAssets ? { timelineClipAssets: options.timelineClipAssets } : {}),
    assetCatalog: options.assetCatalog,
    ...(options.unpackagedAssetCatalog ? { unpackagedAssetCatalog: options.unpackagedAssetCatalog } : {}),
    focusNavigation: options.focusNavigation,
    ...(options.sceneLayerPostProcessStack ? { sceneLayerPostProcessStack: options.sceneLayerPostProcessStack } : {}),
    pixelsPerUnit: options.pixelsPerUnit,
    ...(options.pixelMatchedCameras ? { pixelMatchedCameras: true } : {}),
    texturePixelSizes: options.texturePixelSizes,
    sceneAssetGuid: options.sceneAssetGuid ?? "play-scene",
    scene: options.scene,
    seed: options.seed,
    physicsWorld: physics.physicsWorld,
    gravity: physics.gravity,
    ...(options.collisionPresets ? { collisionPresets: options.collisionPresets.map((preset) => ({ ...preset })) } : {}),
    ...(options.colorPalettes ? { colorPalettes: structuredClone([...options.colorPalettes]) } : {}),
    ...(options.audioMixer ? { audioMixer: options.audioMixer } : {}),
    havokWasmUrl: editorHavokWasmUrl(),
    gameInstanceClass: options.gameInstanceClass,
    scenes: options.scenes,
    sceneNavmeshBytes: options.sceneNavmeshBytes,
    ...(options.sceneComponentChunks ? { sceneComponentChunks: options.sceneComponentChunks } : {}),
    sceneLayers: options.sceneLayers,
    infiniteLoopDetection: options.infiniteLoopDetection,
    ...(options.pauseOnErrors ? { pauseOnErrors: true } : {}),
    ...(options.breakpoints?.length ? { breakpoints: options.breakpoints } : {}),
    loopCount: options.loopCount,
    audioAssetGuids: options.audioAssetGuids,
    materialParameterCatalog: options.materialParameterCatalog,
    particleParameterCatalog: options.particleParameterCatalog,
    materialTextureAssetGuids: options.materialTextureAssetGuids,
    renderTargets: options.renderTargets,
    renderTargetTextures: options.renderTargetTextures,
    animClipCatalog: options.animClipCatalog,
  };
}

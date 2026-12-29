import { DEFAULT_GRAVITY, defaultGravity } from "@haptic/core";
import { gameLoadControl, type ControlMessage, type GameLoad } from "@haptic/bridge";
import {
  normalizeScene,
  type CollisionPreset,
  type ColorPalette,
  type PhysicsWorldKind,
  type SerializedScene,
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

/** What Play gives a game as it starts: every field, but the ones `playLoadControl` settles itself. */
export type PlayLoad = Omit<GameLoad, "deferMaterialEdits" | "havokWasmUrl" | "collisionPresets" | "colorPalettes"> & {
  collisionPresets: readonly CollisionPreset[] | undefined;
  colorPalettes: readonly ColorPalette[] | undefined;
};

/** The `load` control of an editor game. A session gives a whole `PlayLoad`; a headless run gives what it needs. */
export function playLoadControl(load: Partial<PlayLoad>): Extract<ControlMessage, { type: "load" }> {
  const { physicsWorld, gravity } = playPhysicsFromSceneSettings(load);
  const settled = {
    ...load,
    sceneAssetGuid: load.sceneAssetGuid ?? "play-scene",
    deferMaterialEdits: load.sessionMode === "simulate",
    physicsWorld,
    gravity,
    havokWasmUrl: editorHavokWasmUrl(),
    collisionPresets: load.collisionPresets?.map((preset) => ({ ...preset })),
    colorPalettes: load.colorPalettes && structuredClone([...load.colorPalettes]),
    // Off, empty and none are what a load without the field means.
    frameCapAutomatic: load.frameCapAutomatic || undefined,
    pixelMatchedCameras: load.pixelMatchedCameras || undefined,
    pauseOnErrors: load.pauseOnErrors || undefined,
    thirdPartyNoticesUrl: load.thirdPartyNoticesUrl || undefined,
    breakpoints: load.breakpoints?.length ? load.breakpoints : undefined,
    audioMixer: load.audioMixer ?? undefined,
  };
  // A session's load is whole by its type (`PlayLoad`); a headless run's need not be.
  return gameLoadControl(settled as GameLoad);
}

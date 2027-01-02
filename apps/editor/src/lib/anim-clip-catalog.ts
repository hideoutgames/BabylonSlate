import type { AnimClipCatalogEntry, AnimClipRootMotion } from "@haptic/anim-graph";
import {
  animationClipEvents,
  animationRootMotionBone,
  normalizeAnimationPayload,
  spriteAnimationClipEvents,
  normalizeBlendSpacePayload,
  normalizeSpriteBlendSpacePayload,
  parseSpriteAnimationPayload,
  spriteAnimationDurationMs,
  spriteAnimationFrameStarts,
} from "@haptic/assets";
import { asRecord } from "./as-record";

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function nullableGuid(value: unknown): string | null {
  const guid = trimmed(value);
  return guid.length > 0 ? guid : null;
}

function optionalDurationMs(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return value;
}

type CatalogAsset = {
  header: {
    guid: string;
    type: string;
    name: string;
    dependencies?: string[];
    payload?: unknown;
  };
};

interface CachedCatalogEntry {
  guid: string;
  type: string;
  name: string;
  dependencies: string[] | undefined;
  payload: unknown;
  entry: AnimClipCatalogEntry;
}

const headerCatalogCache = new WeakMap<CatalogAsset["header"], CachedCatalogEntry>();

function buildCatalogEntry(header: CatalogAsset["header"]): AnimClipCatalogEntry {
  const payload = asRecord(header.payload);
  const spriteAnimation =
    header.type === "SpriteAnimation" ? parseSpriteAnimationPayload(payload) : undefined;
  const durationMs =
    spriteAnimation
      ? typeof payload.durationMs === "number" && Number.isFinite(payload.durationMs)
        ? Math.max(1, payload.durationMs)
        : Array.isArray(payload.frames)
          ? spriteAnimationDurationMs(spriteAnimation)
          : undefined
      : header.type === "Animation"
        ? optionalDurationMs(payload.durationMs)
        : undefined;
  const skeletonGuid =
    header.type === "Model" || header.type === "Animation" || header.type === "BlendSpace"
      ? nullableGuid(payload.skeletonGuid)
      : undefined;
  const blendSpace = header.type === "BlendSpace"
    ? normalizeBlendSpacePayload(payload)
    : header.type === "SpriteBlendSpace"
      ? normalizeSpriteBlendSpacePayload(payload)
      : undefined;
  const modelGuid =
    header.type === "Animation" ? trimmed(payload.modelGuid) : "";
  const frameStarts = spriteAnimation && Array.isArray(payload.frames) && spriteAnimation.frames.length > 0 ? spriteAnimationFrameStarts(spriteAnimation) : undefined;
  const animation = header.type === "Animation" ? normalizeAnimationPayload(payload) : undefined;
  const additive = animation?.additive;
  const rootMotionBone = animation ? animationRootMotionBone(payload) : null;
  // The events a player of this clip fires: an Animation's, or a Sprite Animation's frame events at their frames.
  const events =
    animation
      ? animationClipEvents(animation.events)
      : spriteAnimation
        ? spriteAnimationClipEvents(spriteAnimation)
        : [];
  return {
    guid: header.guid,
    type: header.type,
    name: header.name,
    clipName:
      typeof payload.clipName === "string" ? payload.clipName : undefined,
    dependencyGuids: header.dependencies ?? [],
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(frameStarts ? { frameStarts } : {}),
    ...(skeletonGuid ? { skeletonGuid } : {}),
    ...(modelGuid ? { modelGuid } : {}),
    ...(events.length > 0 ? { events } : {}),
    ...(additive ? { additive } : {}),
    ...(rootMotionBone ? { rootMotion: { bone: rootMotionBone } } : {}),
    ...(blendSpace
      ? {
          blendSpace: {
            axes: blendSpace.axes,
            samples: blendSpace.samples,
            ...("hysteresis" in blendSpace
              ? { hysteresis: blendSpace.hysteresis, keepTime: blendSpace.keepTime }
              : { eventMode: blendSpace.eventMode }),
          },
        }
      : {}),
  };
}

/**
 * Build a clip catalog from Content Browser headers: Animation and Sprite Animation clips, the Models and Skeletons an
 * Animation names, and Blend Spaces with their Skeleton, axes and samples. An Animation's root motion is only its bone
 * (`animationHeaderSummary`), which previews hold in place; Play and export catalogs come from documents, with the track.
 */
export function animClipCatalogFromAssets(
  assets: ReadonlyArray<CatalogAsset>,
): AnimClipCatalogEntry[] {
  return assets.map((asset) => {
    const header = asset.header;
    const cached = headerCatalogCache.get(header);
    if (
      cached &&
      cached.guid === header.guid &&
      cached.type === header.type &&
      cached.name === header.name &&
      cached.dependencies === header.dependencies &&
      cached.payload === header.payload
    ) {
      return cached.entry;
    }
    const entry = buildCatalogEntry(header);
    headerCatalogCache.set(header, {
      guid: header.guid,
      type: header.type,
      name: header.name,
      dependencies: header.dependencies,
      payload: header.payload,
      entry,
    });
    return entry;
  });
}

/**
 * A Play session's clip catalog: every clip the headers list, each Animation's root motion and each Model's Import Scale
 * taken from `prepared` (the Play closure's catalog, built from the documents preparation read). An Animation outside the closure has none and costs no read: a slot that plays one loads
 * it on demand first, and the load brings its track in the source union's catalog.
 */
export function playAnimClipCatalog(
  assets: ReadonlyArray<CatalogAsset>,
  prepared: ReadonlyArray<AnimClipCatalogEntry>,
): AnimClipCatalogEntry[] {
  const tracks = new Map<string, AnimClipRootMotion>(), scales = new Map<string, number>();
  for (const entry of prepared) {
    if (entry.type === "Animation" && entry.rootMotion?.track) tracks.set(entry.guid, entry.rootMotion);
    if (entry.type === "Model" && entry.importScale !== undefined) scales.set(entry.guid, entry.importScale);
  }
  return animClipCatalogFromAssets(assets).map((entry) => {
    const importScale = scales.get(entry.guid);
    if (importScale !== undefined) return { ...entry, importScale };
    if (entry.type !== "Animation") return entry;
    const rootMotion = tracks.get(entry.guid);
    if (rootMotion) return { ...entry, rootMotion };
    if (!entry.rootMotion) return entry;
    const { rootMotion: _bone, ...rest } = entry;
    void _bone;
    return rest;
  });
}

/** Asset types a state clip, its label or its skeleton check (an Animation's Model) can name. */
const CLIP_CATALOG_TYPES: ReadonlySet<string> = new Set([
  "Animation",
  "BlendSpace",
  "Model",
  "SpriteBlendSpace",
  "SpriteAnimation",
]);

/** The clips an Animation Graph can name, which its checks read. */
export function animGraphClipCatalog(assets: readonly CatalogAsset[]): AnimClipCatalogEntry[] {
  return animClipCatalogFromAssets(assets.filter((asset) => CLIP_CATALOG_TYPES.has(asset.header.type)));
}

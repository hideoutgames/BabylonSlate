import {
  createLimiter,
  mapBounded,
  resolveGpuTexture,
  type HassetHeader,
  type EditorTextureLod,
} from "@haptic/assets";
import { materialParameterTextureGuidsFromGraph, type SerializedGraph } from "@haptic/core";
import { COLLECTOR_READS } from "./play-content";

export type GpuTextureAsset = {
  path: string;
  header: HassetHeader;
};

export async function collectGpuTextureBytes(options: {
  /**
   * The assets to resolve guids against: a list, or a lookup (the registry's `getByGuid`), which
   * spares a caller that collects a few textures per job (a thumbnail) a copy of the whole registry.
   */
  assets: readonly GpuTextureAsset[] | ((guid: string) => GpuTextureAsset | undefined);
  guids: readonly string[];
  /** Gameplay graphs may select textures that no Material samples at startup. */
  graphs?: readonly SerializedGraph[];
  readChunk: (path: string, chunkId: string) => Promise<Uint8Array | null>;
  editorLod?: EditorTextureLod | null;
  downsampleSource?: (
    bytes: Uint8Array,
    targetEdge: number,
  ) => Promise<Uint8Array>;
  /** Cache-aware downsampler receiving `(bytes, targetEdge, cacheKey)` where `cacheKey` is `${guid}\0${sha256}` of the resized chunk. */
  downsampleSourceCached?: (
    bytes: Uint8Array,
    targetEdge: number,
    cacheKey?: string,
  ) => Promise<Uint8Array>;
  /** Concurrency limit for source downsampling (default 1 on main thread; higher with Worker pool). */
  downsampleConcurrency?: number;
  /** Texture guids (such as color-grading LUTs) that must never be downsampled by Editor Texture LOD. */
  preserveSourceGuids?: ReadonlySet<string>;
  onMissingKtx2?: (guid: string) => void;
}): Promise<Map<string, Uint8Array>> {
  const { assets } = options;
  let lookup: (guid: string) => GpuTextureAsset | undefined;
  if (typeof assets === "function") lookup = assets;
  else {
    const byGuid = new Map(assets.map((asset) => [asset.header.guid, asset] as const));
    lookup = (guid) => byGuid.get(guid);
  }
  const bytes = new Map<string, Uint8Array>();
  const textures = [...new Set([
    ...options.guids,
    ...(options.graphs ?? []).flatMap(materialParameterTextureGuidsFromGraph),
  ])].flatMap((guid) => {
    const asset = guid ? lookup(guid) : undefined;
    return asset && asset.header.type === "Texture" ? [{ guid, asset }] : [];
  });
  // Reads overlap; source downsampling runs under the caller's concurrency limit (1 main-thread, >1 with workers).
  const downsample = createLimiter(Math.max(1, options.downsampleConcurrency ?? 1));
  const resolved = await mapBounded(textures, COLLECTOR_READS, async ({ guid, asset }) => {
    const preserveSource = options.preserveSourceGuids?.has(guid) === true;
    const texture = await resolveGpuTexture({
      header: asset.header,
      readChunk: (chunkId) => options.readChunk(asset.path, chunkId),
      editorLod: preserveSource ? null : options.editorLod,
    });
    if (!texture) return null;
    if (texture.missingPreferred) options.onMissingKtx2?.(guid);
    if (
      !preserveSource &&
      texture.kind !== "ktx2" &&
      texture.targetEdge < texture.sourceEdge &&
      (options.downsampleSourceCached || options.downsampleSource)
    ) {
      try {
        if (options.downsampleSourceCached) {
          const resize = options.downsampleSourceCached;
          // Keyed by the chunk whose bytes are resized, so a changed `pixels` chunk is never served a stale result.
          const resized = asset.header.chunks.find((chunk) => chunk.id === texture.chunkId);
          const cacheKey = resized ? `${guid}\0${resized.sha256}` : undefined;
          return await downsample(() => resize(texture.bytes, texture.targetEdge, cacheKey));
        }
        const resize = options.downsampleSource!;
        return await downsample(() => resize(texture.bytes, texture.targetEdge));
      } catch {
        return texture.bytes;
      }
    }
    return texture.bytes;
  });
  for (const [index, { guid }] of textures.entries()) {
    const payload = resolved[index];
    if (payload) bytes.set(guid, payload);
  }
  return bytes;
}

/** One Texture's authored payload size, or null when the asset is not a sized Texture. */
export function texturePixelSizeFromHeader(
  asset: GpuTextureAsset | undefined,
): { width: number; height: number } | null {
  if (!asset || asset.header.type !== "Texture") return null;
  const width = Number(asset.header.payload.width);
  const height = Number(asset.header.payload.height);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** Authored Texture payload size. Independent of editor LOD / packed GPU bytes. */
export function texturePixelSizesFromHeaders(
  assets: readonly GpuTextureAsset[],
  guids: readonly string[],
): Map<string, { width: number; height: number }> {
  const byGuid = new Map(
    assets.map((asset) => [asset.header.guid, asset] as const),
  );
  const sizes = new Map<string, { width: number; height: number }>();
  const seen = new Set<string>();
  for (const guid of guids) {
    if (!guid || seen.has(guid)) continue;
    seen.add(guid);
    const size = texturePixelSizeFromHeader(byGuid.get(guid));
    if (size) sizes.set(guid, size);
  }
  return sizes;
}

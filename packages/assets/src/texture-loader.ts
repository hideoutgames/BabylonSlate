import type { HassetHeader, ChunkEntry } from "./hasset";
import { isEnvironmentTexturePayload } from "./environment-texture";
import { shouldCompressTexture } from "./texture-compression";

export interface TextureChunkSelection {
  chunk: ChunkEntry;
  kind: "ktx2" | "source";
  reason: string;
}

export interface SelectTextureChunkOptions {
  /** When false, force source bytes (transcoder unavailable). */
  transcoderAvailable?: boolean;
  /** Prefer this `ktx2:<hash>` chunk (authored encode settings), else the one the header commits to (`ktx2ChunkId`). */
  preferredChunkId?: string;
}

/**
 * Prefer the KTX2 chunk when present and the transcoder can run; otherwise
 * fall back to the source `pixels` chunk with an explicit reason (never silent).
 * A Usage that stays uncompressed takes its source: a KTX2 it still has is an
 * earlier Usage's encode. Play, the viewports and export all choose here.
 */
export function selectTextureChunk(
  header: HassetHeader,
  options: SelectTextureChunkOptions = {},
): TextureChunkSelection {
  if (isEnvironmentTexturePayload(header.payload)) {
    const source = header.chunks.find((chunk) => chunk.id === "source" || chunk.kind === "source");
    if (!source) throw new Error(`Environment Texture ${header.guid} has no retained source cube`);
    return { chunk: source, kind: "source", reason: "prefiltered-environment-source" };
  }
  const source = header.chunks.find(
    (chunk) => chunk.id === "pixels" || chunk.kind === "pixels",
  );
  const ktx2Chunks = header.chunks.filter(
    (chunk) => chunk.id.startsWith("ktx2:") || chunk.kind === "ktx2",
  );
  // The committed encode before the others kept beside it, which are older: another Downsample's, Quality's or Usage's.
  const ktx2 =
    ktx2Chunks.find((chunk) => chunk.id === options.preferredChunkId) ??
    ktx2Chunks.find((chunk) => chunk.id === header.payload.ktx2ChunkId) ??
    ktx2Chunks[0];

  if (!source && !ktx2) {
    throw new Error(`Texture ${header.guid} has neither source nor KTX2 chunks`);
  }

  const transcoderAvailable = options.transcoderAvailable !== false;

  if (source && !shouldCompressTexture(String(header.payload.usage ?? "albedo"))) {
    return { chunk: source, kind: "source", reason: "uncompressed-usage" };
  }

  if (ktx2 && transcoderAvailable) {
    return { chunk: ktx2, kind: "ktx2", reason: "ktx2-preferred" };
  }

  if (!source) {
    throw new Error(
      `Texture ${header.guid} needs source fallback but has no pixels chunk`,
    );
  }

  return { chunk: source, kind: "source", reason: ktx2 ? "transcoder-unavailable" : "no-ktx2-chunk" };
}

/** KTX2 identifier (`«KTX 20»` plus the standard control bytes). */
const KTX2_IDENTIFIER = new Uint8Array([
  0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a,
]);

export function isKtx2Bytes(bytes: Uint8Array): boolean {
  if (bytes.length < KTX2_IDENTIFIER.length) return false;
  for (let i = 0; i < KTX2_IDENTIFIER.length; i++) {
    if (bytes[i] !== KTX2_IDENTIFIER[i]) return false;
  }
  return true;
}

/**
 * Browser-decodable MIME for raster bytes (skybox overlay, blob URLs).
 * KTX2 and unknown blobs return null — they must not be labeled `image/png`.
 */
export function sniffRasterImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (isKtx2Bytes(bytes)) return null;
  return null;
}

/** Relative player/export paths for every self-hosted KTX2 transcoder file. */
export const KTX2_TRANSCODER_RELATIVE_FILES = [
  "ktx2/babylon.ktx2Decoder.js",
  "ktx2/msc_basis_transcoder.js",
  "ktx2/msc_basis_transcoder.wasm",
  "ktx2/uastc_astc.wasm",
  "ktx2/uastc_bc7.wasm",
  "ktx2/uastc_rgba8_unorm_v2.wasm",
  "ktx2/uastc_rgba8_srgb_v2.wasm",
  "ktx2/uastc_r8_unorm.wasm",
  "ktx2/uastc_rg8_unorm.wasm",
  "ktx2/zstddec.wasm",
] as const;

/** True when the packed player map includes every transcoder JS and wasm file. */
export function playerFilesHaveKtx2Transcoder(
  files: ReadonlyMap<string, Uint8Array>,
): boolean {
  return KTX2_TRANSCODER_RELATIVE_FILES.every((name) => {
    const bytes = files.get(name);
    return Boolean(bytes && bytes.byteLength > 0);
  });
}

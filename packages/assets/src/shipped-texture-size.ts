import type { HassetHeader } from "./hasset";
import type { ImageSize } from "./image-size";
import { committedEncodeRecord } from "./registry-texture-encoding";
import { clampDimension, textureEncodeBlockAlign } from "./texture-compression";
import { selectTextureChunk } from "./texture-loader";
import { authoredTextureMaxDimension, textureDownsampleFromPayload } from "./texture-lod";

/** Which of a Texture's chunks a packed game holds; null for one with none, which draws nowhere. */
function packedChunk(header: HassetHeader): ReturnType<typeof selectTextureChunk> | null {
  try { return selectTextureChunk(header); } catch { return null; }
}

/**
 * The pixel size each Texture among `assets` has in a packed game, by guid, whatever the editor loads of it: that of its
 * encode, which its Downsample and the project's largest size made, or the image's own where the game ships that, as
 * for a Usage that is not compressed and for a Texture whose encode failed or is still to come.
 */
export function shippedTextureSizes(assets: Iterable<{ header: HassetHeader }>): Map<string, ImageSize> {
  const sizes = new Map<string, ImageSize>();
  for (const { header } of assets) {
    if (header.type !== "Texture") continue;
    const width = Number(header.payload.width), height = Number(header.payload.height);
    const packed = width > 0 && height > 0 ? packedChunk(header) : null;
    if (!packed) continue;
    const size = packed.kind === "ktx2" ? encodedSize(header, packed.chunk.id, width, height) : { width, height };
    // A Particle Texture ships an encode only in whole blocks: one of another size is an earlier Usage's (`packedTextureBytes`).
    const align = packed.kind === "ktx2" ? textureEncodeBlockAlign(String(header.payload.usage ?? "albedo")) : undefined;
    sizes.set(header.guid, align && (size.width % align || size.height % align) ? { width, height } : size);
  }
  return sizes;
}

/** An encode's size as its commit recorded it, or what its Downsample asks for where the record tells of another one. */
function encodedSize(header: HassetHeader, chunkId: string, width: number, height: number): ImageSize {
  const recorded = header.payload.ktx2ChunkId === chunkId ? committedEncodeRecord(header)?.size : null;
  if (recorded) return recorded;
  const fitted = clampDimension(width, height, authoredTextureMaxDimension({ sourceEdge: Math.max(width, height), downsample: textureDownsampleFromPayload(header.payload) }));
  return { width: fitted.width, height: fitted.height };
}

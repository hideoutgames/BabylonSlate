import type { HassetHeader } from "./hasset";
import type { ImageSize } from "./image-size";
import { committedEncodeRecord } from "./registry-texture-encoding";
import { clampDimension } from "./texture-compression";
import { authoredTextureMaxDimension, textureDownsampleFromPayload } from "./texture-lod";

/**
 * The pixel size each Texture among `assets` has in a packed game, by guid: as it was encoded, so after its Downsample
 * and the project's largest size, and whatever Editor Texture LOD loads in the editor.
 */
export function shippedTextureSizes(assets: Iterable<{ header: HassetHeader }>): Map<string, ImageSize> {
  const sizes = new Map<string, ImageSize>();
  for (const { header } of assets) {
    const width = Number(header.payload.width), height = Number(header.payload.height);
    if (header.type !== "Texture" || !(width > 0 && height > 0)) continue;
    const { usage } = header.payload;
    // These two ship their own pixels (`resolveGpuTexture`).
    if (usage === "pixelArt" || usage === "colorGrading") { sizes.set(header.guid, { width, height }); continue; }
    const encoded = committedEncodeRecord(header)?.size;
    const downsample = textureDownsampleFromPayload(header.payload);
    const fitted = clampDimension(width, height, authoredTextureMaxDimension({ sourceEdge: Math.max(width, height), downsample }));
    sizes.set(header.guid, encoded ?? { width: fitted.width, height: fitted.height });
  }
  return sizes;
}

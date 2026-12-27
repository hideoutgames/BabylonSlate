import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { KhronosTextureContainer2 } from "@babylonjs/core/Misc/khronosTextureContainer2";
import { isKtx2Bytes } from "@haptic/assets";
import { encodeRgbaPng } from "./png-encode";

/** Whether a Texture source is a KTX2, which no browser decodes as a picture. */
export function isKtx2Source(source: Uint8Array | Blob): boolean {
  return source instanceof Blob ? source.type === "image/ktx2" : isKtx2Bytes(source);
}

/** A KTX2's full-size picture as a PNG, for what loads through the browser's image decoder. */
export async function ktx2ToPng(engine: AbstractEngine, source: Uint8Array | Blob): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = source instanceof Blob ? new Uint8Array(await source.arrayBuffer()) : source;
  const { mipmaps: [level] } = await new KhronosTextureContainer2(engine)._decodeAsync(bytes, { forceRGBA: true });
  if (!level?.data) throw new Error("The KTX2 holds no picture");
  return encodeRgbaPng(level.width, level.height, level.data);
}

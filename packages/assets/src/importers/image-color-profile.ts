import { concatBytes } from "../bytes";

/** PNG chunks that say how its colors are to be converted. `sRGB` says that they are not. */
const PNG_COLOR_CHUNKS = new Set(["iCCP", "gAMA", "cHRM", "cICP"]);
const PNG_SIGNATURE_BYTES = 8;
const JPEG_APP2 = 0xe2, JPEG_START_OF_SCAN = 0xda;
const WEBP_HAS_PROFILE = 0x20;

const textAt = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));

/**
 * The image without its color profile and gamma, which a browser applies when it decodes one and glTF says to ignore:
 * the texels of a glTF texture are the numbers its file stores. The same bytes when it has none.
 */
export function withoutColorProfile(bytes: Uint8Array): Uint8Array {
  if (bytes.length > PNG_SIGNATURE_BYTES && textAt(bytes, 1, 3) === "PNG") return pngWithoutProfile(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpegWithoutProfile(bytes);
  if (textAt(bytes, 0, 4) === "RIFF" && textAt(bytes, 8, 4) === "WEBP") return webpWithoutProfile(bytes);
  return bytes;
}

/** The bytes but for `[from, to)` ranges, in order. */
function without(bytes: Uint8Array, ranges: ReadonlyArray<readonly [number, number]>): Uint8Array {
  if (ranges.length === 0) return bytes;
  const kept: Uint8Array[] = [];
  let at = 0;
  for (const [from, to] of ranges) {
    kept.push(bytes.subarray(at, from));
    at = to;
  }
  return concatBytes([...kept, bytes.subarray(at)]);
}

function pngWithoutProfile(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ranges: Array<[number, number]> = [];
  for (let at = PNG_SIGNATURE_BYTES; at + 12 <= bytes.length;) {
    const end = at + 12 + view.getUint32(at);
    const type = textAt(bytes, at + 4, 4);
    // All of them come before the pixels.
    if (type === "IDAT" || end > bytes.length) break;
    if (PNG_COLOR_CHUNKS.has(type)) ranges.push([at, end]);
    at = end;
  }
  return without(bytes, ranges);
}

function jpegWithoutProfile(bytes: Uint8Array): Uint8Array {
  const ranges: Array<[number, number]> = [];
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff && bytes[at + 1] !== JPEG_START_OF_SCAN;) {
    const end = at + 2 + bytes[at + 2]! * 256 + bytes[at + 3]!;
    if (bytes[at + 1] === JPEG_APP2 && textAt(bytes, at + 4, 11) === "ICC_PROFILE") ranges.push([at, end]);
    at = end;
  }
  return without(bytes, ranges);
}

function webpWithoutProfile(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let flags = -1;
  for (let at = 12; at + 8 <= bytes.length;) {
    const type = textAt(bytes, at, 4), length = view.getUint32(at + 4, true), end = at + 8 + length + (length % 2);
    if (type === "VP8X") flags = at + 8;
    if (type === "ICCP" && flags > 0 && end <= bytes.length) {
      const plain = without(bytes, [[at, end]]);
      plain[flags]! &= ~WEBP_HAS_PROFILE;
      new DataView(plain.buffer, plain.byteOffset).setUint32(4, plain.length - 8, true);
      return plain;
    }
    at = end;
  }
  return bytes;
}

import { unzlibSync } from "fflate";

/**
 * PNGs with transparency, decoded as they are stored. A 2D canvas keeps its pixels multiplied by their alpha, so reading
 * one back turns the colour of a transparent texel black and rounds that of a faint one. Filtering and mipmaps then mix
 * that black into the edges of leaves, decals and particles.
 */

interface PngLayout {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  palette: Uint8Array | null;
  transparency: Uint8Array | null;
  data: Uint8Array[];
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const GRAY = 0, RGB = 2, PALETTE = 3, GRAY_ALPHA = 4, RGBA = 6;
const CHANNELS: Record<number, number> = { [GRAY]: 1, [RGB]: 3, [PALETTE]: 1, [GRAY_ALPHA]: 2, [RGBA]: 4 };
const BIT_DEPTHS: Record<number, readonly number[]> = {
  [GRAY]: [1, 2, 4, 8, 16], [RGB]: [8, 16], [PALETTE]: [1, 2, 4, 8], [GRAY_ALPHA]: [8, 16], [RGBA]: [8, 16],
};
/** `gAMA` of sRGB, in 100000ths. */
const SRGB_GAMMA = 45455;
/** `cHRM` of sRGB, in 100000ths: white, red, green and blue, each x then y. */
const SRGB_CHROMATICITIES = [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000];

/** The EXIF orientation of an `eXIf` chunk; 1, upright, when it holds none. */
function exifOrientation(exif: Uint8Array): number {
  const view = new DataView(exif.buffer, exif.byteOffset, exif.byteLength);
  if (exif.byteLength < 8) return 1;
  const little = view.getUint16(0) === 0x4949;
  const directory = view.getUint32(4, little);
  if (directory + 2 > exif.byteLength) return 1;
  for (let entry = 0; entry < view.getUint16(directory, little); entry++) {
    const at = directory + 2 + entry * 12;
    if (at + 12 > exif.byteLength) break;
    if (view.getUint16(at, little) === 0x0112) return view.getUint16(at + 8, little);
  }
  return 1;
}

const latin = (bytes: Uint8Array): string => String.fromCharCode(...bytes.filter((byte) => byte !== 0));

/**
 * Whether an `iCCP` chunk holds a plain sRGB profile, by its description (`desc` tag), else by the chunk's own name:
 * writers often give every profile the same name, such as `ICC Profile`.
 */
function isSrgbProfile(chunk: Uint8Array): boolean {
  // The name ends within 80 bytes; the compression method and the deflated profile follow.
  const end = chunk.subarray(0, 80).indexOf(0);
  if (end < 0) return false;
  let description = latin(chunk.subarray(0, end));
  try {
    const profile = unzlibSync(chunk.subarray(end + 2), { out: new Uint8Array(1 << 20) });
    const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);
    for (let tag = 0; tag < Math.min(100, view.getUint32(128)); tag++) {
      const at = 132 + tag * 12;
      if (view.getUint32(at) !== 0x64657363) continue;
      const start = view.getUint32(at + 4);
      description = latin(profile.subarray(start, start + Math.min(512, view.getUint32(at + 8))));
      break;
    }
  } catch { /* An unreadable profile goes by its name. */ }
  return /srgb/i.test(description) && !/linear|scrgb|g10/i.test(description);
}

/**
 * The layout of a PNG this module decodes: one with transparency whose stored values are upright sRGB ones. Null for any
 * other file, which the platform decodes: an opaque or interlaced PNG, or one whose colours need converting.
 */
function readLayout(bytes: Uint8Array): PngLayout | null {
  if (bytes.byteLength < 33 || SIGNATURE.some((value, index) => bytes[index] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const layout: PngLayout = {
    width: view.getUint32(16), height: view.getUint32(20), bitDepth: bytes[24]!, colorType: bytes[25]!,
    palette: null, transparency: null, data: [],
  };
  if (!layout.width || !layout.height || !BIT_DEPTHS[layout.colorType]?.includes(layout.bitDepth) || bytes[28] !== 0) return null;
  let gamma: number | null = null;
  let srgb = false;
  let otherPrimaries = false;
  for (let at = 33; at + 12 <= bytes.byteLength;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (at + 12 + length > bytes.byteLength) return null;
    const chunk = bytes.subarray(at + 8, at + 8 + length);
    if (type === "PLTE") layout.palette = chunk;
    else if (type === "tRNS") layout.transparency = chunk;
    else if (type === "IDAT") layout.data.push(chunk);
    else if (type === "sRGB") srgb = true;
    else if (type === "gAMA" && length === 4) gamma = view.getUint32(at + 8);
    else if (type === "cHRM" && length === 32) {
      otherPrimaries = SRGB_CHROMATICITIES.some((value, index) => Math.abs(view.getUint32(at + 8 + index * 4) - value) > 1000);
    }
    else if (type === "iCCP") {
      if (!isSrgbProfile(chunk)) return null;
      srgb = true;
    } else if (type === "cICP" || (type === "eXIf" && exifOrientation(chunk) > 1)) return null;
    else if (type === "IEND") break;
    at += 12 + length;
  }
  if (!srgb && (otherPrimaries || (gamma !== null && Math.abs(gamma - SRGB_GAMMA) > 100))) return null;
  if (layout.colorType !== GRAY_ALPHA && layout.colorType !== RGBA && !layout.transparency) return null;
  if (layout.colorType === PALETTE && !layout.palette) return null;
  return layout.data.length ? layout : null;
}

/** Whether `decodeStraightAlphaPng` decodes these bytes, read from the file's chunks alone. */
export function isStraightAlphaPng(bytes: Uint8Array): boolean {
  return readLayout(bytes) !== null;
}

/** Undoes each row's filter in place and drops its filter byte: rows of `rowBytes` from the start of `data`. */
function unfilter(data: Uint8Array, rowBytes: number, height: number, bytesPerPixel: number): void {
  for (let y = 0; y < height; y++) {
    const from = y * (rowBytes + 1) + 1;
    const to = y * rowBytes;
    const above = y > 0 ? to - rowBytes : -1;
    const filter = data[from - 1]!;
    if (filter > 4) throw new Error(`PNG row ${y} has an unknown filter.`);
    for (let i = 0; i < rowBytes; i++) {
      const left = i >= bytesPerPixel ? data[to + i - bytesPerPixel]! : 0;
      const up = above >= 0 ? data[above + i]! : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) {
        const upLeft = above >= 0 && i >= bytesPerPixel ? data[above + i - bytesPerPixel]! : 0;
        const toLeft = Math.abs(up - upLeft), toUp = Math.abs(left - upLeft), toUpLeft = Math.abs(left + up - 2 * upLeft);
        predicted = toLeft <= toUp && toLeft <= toUpLeft ? left : toUp <= toUpLeft ? up : upLeft;
      }
      data[to + i] = data[from + i]! + predicted;
    }
  }
}

/** The RGBA8 pixels of a PNG with transparency, never multiplied by their alpha; null for a file `readLayout` leaves out. */
export function decodeStraightAlphaPng(bytes: Uint8Array): { rgba: Uint8Array; width: number; height: number } | null {
  const layout = readLayout(bytes);
  if (!layout) return null;
  const { width, height, bitDepth, colorType, palette, transparency } = layout;
  const channels = CHANNELS[colorType]!;
  const rowBytes = Math.ceil((width * channels * bitDepth) / 8);
  const deflated = new Uint8Array(layout.data.reduce((sum, part) => sum + part.byteLength, 0));
  let offset = 0;
  for (const part of layout.data) { deflated.set(part, offset); offset += part.byteLength; }
  const data = unzlibSync(deflated, { out: new Uint8Array((rowBytes + 1) * height) });
  if (data.byteLength < (rowBytes + 1) * height) throw new Error("PNG image data ends early.");
  unfilter(data, rowBytes, height, Math.max(1, (channels * bitDepth) >> 3));
  if (colorType === RGBA && bitDepth === 8) return { rgba: data.subarray(0, width * height * 4), width, height };

  const rgba = new Uint8Array(width * height * 4);
  const max = (1 << bitDepth) - 1;
  const sample = (row: number, index: number): number => {
    if (bitDepth === 8) return data[row + index]!;
    if (bitDepth === 16) return (data[row + index * 2]! << 8) | data[row + index * 2 + 1]!;
    return (data[row + ((index * bitDepth) >> 3)]! >> (8 - bitDepth - ((index * bitDepth) & 7))) & max;
  };
  const toByte = (value: number): number => bitDepth === 8 ? value : Math.round((value * 255) / max);
  // Gray and RGB name one stored colour that is transparent, two bytes a channel.
  const key = colorType === GRAY || colorType === RGB
    ? Array.from({ length: channels }, (_, channel) => ((transparency![channel * 2] ?? 0) << 8) | (transparency![channel * 2 + 1] ?? 0)) : null;
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    for (let x = 0; x < width; x++) {
      const out = (y * width + x) * 4;
      const first = sample(row, x * channels);
      if (colorType === PALETTE) {
        for (let channel = 0; channel < 3; channel++) rgba[out + channel] = palette![first * 3 + channel] ?? 0;
        rgba[out + 3] = transparency?.[first] ?? 255;
        continue;
      }
      const colored = channels > 2;
      const green = colored ? sample(row, x * channels + 1) : first;
      const blue = colored ? sample(row, x * channels + 2) : first;
      rgba[out] = toByte(first);
      rgba[out + 1] = toByte(green);
      rgba[out + 2] = toByte(blue);
      rgba[out + 3] = key ? first === key[0] && (!colored || (green === key[1] && blue === key[2])) ? 0 : 255
        : toByte(sample(row, x * channels + channels - 1));
    }
  }
  return { rgba, width, height };
}

/** Where each output texel of one axis reads: `count` source texels from `from`, with their weights (a tent filter). */
function axisWeights(source: number, target: number): { from: Int32Array; count: Int32Array; weights: Float32Array; stride: number } {
  const scale = source / target;
  const reach = Math.max(1, scale);
  const stride = Math.ceil(reach) * 2 + 1;
  const from = new Int32Array(target), count = new Int32Array(target), weights = new Float32Array(target * stride);
  for (let index = 0; index < target; index++) {
    const center = (index + 0.5) * scale;
    const start = Math.max(0, Math.floor(center - reach + 0.5));
    const end = Math.min(source, Math.floor(center + reach + 0.5));
    let sum = 0;
    for (let at = start; at < end; at++) sum += weights[index * stride + at - start] = Math.max(0, 1 - Math.abs(at + 0.5 - center) / reach);
    for (let at = start; at < end; at++) weights[index * stride + at - start]! /= sum;
    from[index] = start;
    count[index] = end - start;
  }
  return { from, count, weights, stride };
}

/**
 * Resamples straight-alpha pixels. A texel's colour weighs as much as it is opaque, so transparent texels never tint a
 * visible edge; where every texel is transparent their plain average keeps the colour.
 */
export function resizeStraightAlpha(rgba: Uint8Array, width: number, height: number, size: { width: number; height: number }, color = false): Uint8Array {
  if (size.width === width && size.height === height) return rgba;
  return resizeRows((y) => rgba.subarray(y * width * 4, (y + 1) * width * 4), width, height, size, color);
}

/** The light of each stored sRGB value, 0 to 1. */
const LIGHT = Float32Array.from({ length: 256 }, (_, value) => value <= 10 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
const storedLight = (light: number) => 255 * (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055);

/**
 * `resizeStraightAlpha` of an image whose rows `readRow` gives, asked for from the top down. With `color`, texels average
 * the light their sRGB values stand for, else the values themselves.
 */
export function resizeRows(
  readRow: (y: number) => ArrayLike<number>, width: number, height: number, size: { width: number; height: number }, color: boolean,
): Uint8Array {
  const CHANNEL_COUNT = 7; // Weighted RGB, alpha, plain RGB.
  const columns = axisWeights(width, size.width), rows = axisWeights(height, size.height);
  const out = new Uint8ClampedArray(size.width * size.height * 4);
  // Source rows already resampled across, kept while a following output row still reads them.
  const across = new Map<number, Float32Array>();
  const acrossRow = (y: number): Float32Array => {
    let row = across.get(y);
    if (row) return row;
    row = new Float32Array(size.width * CHANNEL_COUNT);
    const source = readRow(y);
    for (let x = 0; x < size.width; x++) {
      const to = x * CHANNEL_COUNT;
      for (let index = 0; index < columns.count[x]!; index++) {
        const weight = columns.weights[x * columns.stride + index]!;
        const at = (columns.from[x]! + index) * 4;
        const alpha = source[at + 3]! * weight;
        for (let channel = 0; channel < 3; channel++) {
          const value = color ? LIGHT[source[at + channel]!]! : source[at + channel]!;
          row[to + channel]! += value * alpha;
          row[to + 4 + channel]! += value * weight;
        }
        row[to + 3]! += alpha;
      }
    }
    across.set(y, row);
    return row;
  };
  const sum = new Float32Array(size.width * CHANNEL_COUNT);
  for (let y = 0; y < size.height; y++) {
    sum.fill(0);
    for (const kept of across.keys()) if (kept < rows.from[y]!) across.delete(kept);
    for (let index = 0; index < rows.count[y]!; index++) {
      const weight = rows.weights[y * rows.stride + index]!;
      const row = acrossRow(rows.from[y]! + index);
      for (let i = 0; i < sum.length; i++) sum[i]! += row[i]! * weight;
    }
    for (let x = 0; x < size.width; x++) {
      const at = x * CHANNEL_COUNT, to = (y * size.width + x) * 4;
      const alpha = sum[at + 3]!;
      for (let channel = 0; channel < 3; channel++) {
        const value = alpha > 0 ? sum[at + channel]! / alpha : sum[at + 4 + channel]!;
        out[to + channel] = color ? storedLight(value) : value;
      }
      out[to + 3] = alpha;
    }
  }
  return new Uint8Array(out.buffer);
}

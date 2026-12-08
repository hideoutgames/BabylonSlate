// Palette Converter's readers: pure functions from a file's name and bytes to a palette, or a complete-sentence error.
// Colours are sRGB with each channel from 0 to 1, clamped; a colour without a name has an empty name.

export type Rgba = [number, number, number, number];

export interface PaletteSwatch {
  name: string;
  color: Rgba;
}

export interface Palette {
  name: string;
  swatches: PaletteSwatch[];
}

export type PaletteFormat = "gpl" | "hex" | "paintNet" | "ase" | "aco" | "jasc" | "riff" | "hpalette";

export type ConversionResult =
  | { ok: true; format: PaletteFormat; palette: Palette }
  | { ok: false; error: string };

/** `api.palettes.parse`: reads `.hpalette` text. */
export type HpaletteParser = (text: string) => { ok: true; palette: Palette } | { ok: false; error: string };

/** The most colours one file may hold. */
export const MAX_COLORS = 4096;
/** Larger files are refused before they are read: no palette format comes near it. */
export const MAX_FILE_BYTES = 8 * 1024 * 1024;

/** The extensions the file pickers offer. */
export const PALETTE_FILE_EXTENSIONS = [".gpl", ".hex", ".txt", ".ase", ".aco", ".pal", ".hpalette"];

/** A reason the file cannot be read, shown as is. */
class PaletteError extends Error {}

function fail(message: string): never {
  throw new PaletteError(message);
}

const clamp = (value: number) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);
const rgba = (r: number, g: number, b: number, a = 1): Rgba => [clamp(r), clamp(g), clamp(b), clamp(a)];

/** The file's name without folders or its last extension: the palette's name unless the file names it. */
export function paletteNameFromFile(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return (dot > 0 ? base.slice(0, dot) : base).trim() || "Palette";
}

function checkCount(count: number): void {
  if (count > MAX_COLORS) fail(`The file has more than ${MAX_COLORS} colors, the most Palette Converter reads from one file.`);
}

function finish(name: string, swatches: PaletteSwatch[]): Palette {
  if (swatches.length === 0) fail("The file has no colors.");
  checkCount(swatches.length);
  return { name, swatches };
}

function decodeText(bytes: Uint8Array): string {
  const text = new TextDecoder("utf-8").decode(bytes);
  // A byte order mark is not part of the first line.
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function lines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

// ---------------------------------------------------------------------------------------------------------------
// GIMP

/** GIMP `.gpl`, with Aseprite's `Channels: RGBA` variant and its alpha column. */
export function parseGpl(text: string, fallbackName: string): Palette {
  const rows = lines(text);
  if (rows[0]?.trim() !== "GIMP Palette") fail("The file does not start with \"GIMP Palette\", so it is not a GIMP palette.");
  let name = fallbackName;
  let channels = 3;
  const swatches: PaletteSwatch[] = [];
  for (let index = 1; index < rows.length; index += 1) {
    const line = rows[index]!.trim();
    if (!line || line.startsWith("#")) continue;
    const header = /^(Name|Columns|Channels):\s*(.*)$/i.exec(line);
    if (header) {
      const key = header[1]!.toLowerCase();
      const value = header[2]!.trim();
      if (key === "name" && value) name = value;
      if (key === "channels") {
        if (/^rgba$/i.test(value)) channels = 4;
        else if (/^rgb$/i.test(value)) channels = 3;
        else fail(`Line ${index + 1} names the channels "${value}"; GIMP palettes use RGB or RGBA.`);
      }
      continue;
    }
    const tokens = line.split(/\s+/);
    const values = tokens.slice(0, channels);
    if (values.length < channels || !values.every((token) => /^\d+$/.test(token))) {
      fail(`Line ${index + 1} is not a color: it needs ${channels === 4 ? "red, green, blue and alpha" : "red, green and blue"} from 0 to 255.`);
    }
    checkCount(swatches.length + 1);
    const [r, g, b, a = 255] = values.map(Number);
    let swatchName = line.replace(new RegExp(`^(?:\\S+\\s+){${channels - 1}}\\S+`), "").trim();
    // GIMP names colours it was not given a name for "Untitled".
    if (swatchName === "Untitled") swatchName = "";
    swatches.push({ name: swatchName, color: rgba(r! / 255, g! / 255, b! / 255, a / 255) });
  }
  return finish(name, swatches);
}

// ---------------------------------------------------------------------------------------------------------------
// Hex lists

const PAINT_NET_HEADER = /^;\s*paint\.net palette file/i;

function isHexComment(line: string): boolean {
  return line.startsWith(";") || line.startsWith("//") || line === "#" || line.startsWith("# ");
}

/** One colour per line (Lospec `.hex`): `rrggbb`, `#rrggbb` or `rrggbbaa`; `;`, `//` and `# ` comments. */
export function parseHexList(text: string, fallbackName: string): Palette {
  const swatches: PaletteSwatch[] = [];
  for (const [index, raw] of lines(text).entries()) {
    const line = raw.trim();
    if (!line || isHexComment(line)) continue;
    const match = /^#?([0-9a-f]{6}|[0-9a-f]{8})$/i.exec(line);
    if (!match) fail(`Line ${index + 1} is not a hex color such as ff8800: "${line.slice(0, 40)}".`);
    checkCount(swatches.length + 1);
    const hex = match[1]!;
    const channel = (offset: number) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    swatches.push({ name: "", color: rgba(channel(0), channel(2), channel(4), hex.length === 8 ? channel(6) : 1) });
  }
  return finish(fallbackName, swatches);
}

/** Paint.NET `.txt`: its header comment, `aarrggbb` lines and `;` comments; `;Palette Name:` names it. */
export function parsePaintNet(text: string, fallbackName: string): Palette {
  let name = fallbackName;
  const swatches: PaletteSwatch[] = [];
  for (const [index, raw] of lines(text).entries()) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith(";")) {
      const named = /^;\s*palette name:\s*(.+)$/i.exec(line);
      if (named) name = named[1]!.trim();
      continue;
    }
    const match = /^([0-9a-f]{8})$/i.exec(line);
    if (!match) fail(`Line ${index + 1} is not a Paint.NET color such as FFFF8800: "${line.slice(0, 40)}".`);
    checkCount(swatches.length + 1);
    const hex = match[1]!;
    const channel = (offset: number) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    swatches.push({ name: "", color: rgba(channel(2), channel(4), channel(6), channel(0)) });
  }
  return finish(name, swatches);
}

// ---------------------------------------------------------------------------------------------------------------
// Colour models

function srgbEncode(linear: number): number {
  const value = clamp(linear);
  return value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
}

/** CIE Lab (D50, L 0–100) to sRGB: Lab → XYZ, then the Bradford-adapted D50 XYZ → linear sRGB matrix. */
export function labToRgb(l: number, a: number, b: number): Rgba {
  const fy = (l + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const epsilon = 216 / 24389;
  const kappa = 24389 / 27;
  const inverse = (f: number) => (f ** 3 > epsilon ? f ** 3 : (116 * f - 16) / kappa);
  const x = 0.96422 * inverse(fx);
  const y = l > kappa * epsilon ? fy ** 3 : l / kappa;
  const z = 0.82521 * inverse(fz);
  return rgba(
    srgbEncode(3.1338561 * x - 1.6168667 * y - 0.4906146 * z),
    srgbEncode(-0.9787684 * x + 1.9161415 * y + 0.033454 * z),
    srgbEncode(0.0719453 * x - 0.2289914 * y + 1.4052427 * z),
  );
}

/** CMYK (0–1 ink) to RGB without a colour profile, so it only approximates print colours. */
export function cmykToRgb(c: number, m: number, y: number, k: number): Rgba {
  return rgba((1 - clamp(c)) * (1 - clamp(k)), (1 - clamp(m)) * (1 - clamp(k)), (1 - clamp(y)) * (1 - clamp(k)));
}

/** HSB with hue in degrees and saturation and brightness 0–1. */
export function hsbToRgb(hue: number, saturation: number, brightness: number): Rgba {
  const h = (((hue % 360) + 360) % 360) / 60;
  const s = clamp(saturation);
  const v = clamp(brightness);
  const chroma = v * s;
  const x = chroma * (1 - Math.abs((h % 2) - 1));
  const [r, g, b] = h < 1 ? [chroma, x, 0] : h < 2 ? [x, chroma, 0] : h < 3 ? [0, chroma, x]
    : h < 4 ? [0, x, chroma] : h < 5 ? [x, 0, chroma] : [chroma, 0, x];
  const m = v - chroma;
  return rgba(r + m, g + m, b + m);
}

// ---------------------------------------------------------------------------------------------------------------
// Binary readers

class Reader {
  offset = 0;
  readonly view: DataView;
  /** The error when the file ends too soon. */
  readonly truncated: string;

  constructor(view: DataView, truncated: string) {
    this.view = view;
    this.truncated = truncated;
  }

  need(bytes: number): void {
    if (this.offset + bytes > this.view.byteLength) fail(this.truncated);
  }
  u16(littleEndian = false): number {
    this.need(2);
    const value = this.view.getUint16(this.offset, littleEndian);
    this.offset += 2;
    return value;
  }
  i16(): number {
    this.need(2);
    const value = this.view.getInt16(this.offset);
    this.offset += 2;
    return value;
  }
  u32(littleEndian = false): number {
    this.need(4);
    const value = this.view.getUint32(this.offset, littleEndian);
    this.offset += 4;
    return value;
  }
  f32(): number {
    this.need(4);
    const value = this.view.getFloat32(this.offset);
    this.offset += 4;
    return value;
  }
  ascii(length: number): string {
    this.need(length);
    let text = "";
    for (let index = 0; index < length; index += 1) text += String.fromCharCode(this.view.getUint8(this.offset + index));
    this.offset += length;
    return text;
  }
  /** `units` UTF-16BE code units, without the terminating zero. */
  utf16(units: number): string {
    this.need(units * 2);
    let end = units;
    // The name ends at its terminating zero.
    while (end > 0 && this.view.getUint16(this.offset + (end - 1) * 2) === 0) end -= 1;
    let text = "";
    for (let index = 0; index < end; index += 1) text += String.fromCharCode(this.view.getUint16(this.offset + index * 2));
    this.offset += units * 2;
    return text.trim();
  }
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function startsWithAscii(bytes: Uint8Array, text: string, offset = 0): boolean {
  if (bytes.length < offset + text.length) return false;
  for (let index = 0; index < text.length; index += 1) if (bytes[offset + index] !== text.charCodeAt(index)) return false;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Adobe Swatch Exchange

/** Adobe Swatch Exchange `.ase` (big-endian): RGB, CMYK, Gray and LAB colours, in or out of groups. */
export function parseAse(bytes: Uint8Array, fallbackName: string): Palette {
  const reader = new Reader(viewOf(bytes), "The Adobe Swatch Exchange file ends before its last color.");
  if (reader.ascii(4) !== "ASEF") fail("The file does not start with ASEF, so it is not an Adobe Swatch Exchange file.");
  reader.u16();
  reader.u16();
  const blocks = reader.u32();
  const groups: string[] = [];
  const swatches: PaletteSwatch[] = [];
  for (let block = 0; block < blocks; block += 1) {
    const type = reader.u16();
    const length = reader.u32();
    reader.need(length);
    const end = reader.offset + length;
    if (type === 0xc001) {
      groups.push(length >= 2 ? reader.utf16(reader.u16()) : "");
    } else if (type === 0x0001) {
      checkCount(swatches.length + 1);
      const name = reader.utf16(reader.u16());
      const model = reader.ascii(4);
      let color: Rgba;
      if (model === "RGB ") color = rgba(reader.f32(), reader.f32(), reader.f32());
      else if (model === "CMYK") color = cmykToRgb(reader.f32(), reader.f32(), reader.f32(), reader.f32());
      else if (model === "Gray") { const gray = reader.f32(); color = rgba(gray, gray, gray); }
      // L is stored as 0–1 for 0–100 %.
      else if (model === "LAB ") color = labToRgb(reader.f32() * 100, reader.f32(), reader.f32());
      else fail(`Color ${swatches.length + 1} uses the "${model.trim()}" color model, which Palette Converter does not read.`);
      if (reader.offset > end) fail("The Adobe Swatch Exchange file has a color block shorter than its color.");
      swatches.push({ name, color });
    }
    // Group ends and unknown blocks carry nothing to read.
    reader.offset = end;
  }
  return finish(groups.length === 1 && groups[0] ? groups[0] : fallbackName, swatches);
}

// ---------------------------------------------------------------------------------------------------------------
// Adobe Color

const ACO_SPACES: Readonly<Record<number, string>> = {
  3: "Pantone", 4: "Focoltone", 5: "Trumatch", 6: "Toyo", 9: "Wide CMYK", 10: "HKS",
};

function acoColor(space: number, w: number, x: number, y: number, z: number, index: number): Rgba {
  switch (space) {
    case 0: return rgba(w / 65535, x / 65535, y / 65535);
    case 1: return hsbToRgb((w / 65535) * 360, x / 65535, y / 65535);
    // 0 is full ink and 65535 none.
    case 2: return cmykToRgb(1 - w / 65535, 1 - x / 65535, 1 - y / 65535, 1 - z / 65535);
    // L 0–10000; a and b signed, in hundredths.
    case 7: return labToRgb(w / 100, toSigned(x) / 100, toSigned(y) / 100);
    // 0 is white and 10000 black.
    case 8: { const gray = 1 - w / 10000; return rgba(gray, gray, gray); }
    default: {
      const name = ACO_SPACES[space];
      return fail(`Color ${index + 1} uses the ${name ? `${name} color space (${space})` : `color space ${space}`}, which Palette Converter does not support.`);
    }
  }
}

function toSigned(value: number): number {
  return value >= 0x8000 ? value - 0x10000 : value;
}

/** Adobe Color `.aco`: a version 1 section, a version 2 section with names, or both; version 2 wins. */
export function parseAco(bytes: Uint8Array, fallbackName: string): Palette {
  const reader = new Reader(viewOf(bytes), "The Adobe Color file ends before its last color.");
  let swatches: PaletteSwatch[] | null = null;
  while (reader.offset < bytes.length) {
    const version = reader.u16();
    if (version !== 1 && version !== 2) {
      if (swatches) break;
      fail(`The file is version ${version}, so it is not an Adobe Color file.`);
    }
    const count = reader.u16();
    checkCount(count);
    const section: PaletteSwatch[] = [];
    for (let index = 0; index < count; index += 1) {
      const space = reader.u16();
      const [w, x, y, z] = [reader.u16(), reader.u16(), reader.u16(), reader.u16()];
      let name = "";
      if (version === 2) {
        const units = reader.u32();
        name = reader.utf16(units);
      }
      section.push({ name, color: acoColor(space, w, x, y, z, index) });
    }
    swatches = section;
    if (version === 2) break;
  }
  return finish(fallbackName, swatches ?? []);
}

// ---------------------------------------------------------------------------------------------------------------
// .pal

/** JASC `.pal` (Paint Shop Pro, Aseprite, Pyxel Edit): `JASC-PAL`, `0100`, the count, then `R G B` rows. */
export function parseJascPal(text: string, fallbackName: string): Palette {
  const rows = lines(text).map((line) => line.trim());
  if (rows[0] !== "JASC-PAL") fail("The file does not start with JASC-PAL, so it is not a JASC palette.");
  if (!/^\d+$/.test(rows[2] ?? "")) fail("Line 3 of the JASC palette is not its number of colors.");
  const count = Number(rows[2]);
  checkCount(count);
  const swatches: PaletteSwatch[] = [];
  for (let index = 3; index < rows.length && swatches.length < count; index += 1) {
    const line = rows[index]!;
    if (!line) continue;
    const tokens = line.split(/\s+/);
    if (tokens.length < 3 || !tokens.slice(0, 4).every((token) => /^\d+$/.test(token))) {
      fail(`Line ${index + 1} is not a color: it needs red, green and blue from 0 to 255.`);
    }
    const [r, g, b, a = 255] = tokens.slice(0, 4).map(Number);
    swatches.push({ name: "", color: rgba(r! / 255, g! / 255, b! / 255, a / 255) });
  }
  if (swatches.length < count) fail(`The JASC palette says it has ${count} colors but lists ${swatches.length}.`);
  return finish(fallbackName, swatches);
}

/** Microsoft RIFF `.pal`: `RIFF`, `PAL `, then a `data` chunk of little-endian entries of red, green, blue and flags. */
export function parseRiffPal(bytes: Uint8Array, fallbackName: string): Palette {
  const reader = new Reader(viewOf(bytes), "The RIFF palette ends before its last color.");
  if (reader.ascii(4) !== "RIFF") fail("The file does not start with RIFF, so it is not a RIFF palette.");
  reader.u32(true);
  if (reader.ascii(4) !== "PAL ") fail("The RIFF file holds no palette.");
  while (reader.offset + 8 <= bytes.length) {
    const id = reader.ascii(4);
    const size = reader.u32(true);
    if (id !== "data") {
      reader.need(size);
      reader.offset += size + (size % 2);
      continue;
    }
    reader.u16(true);
    const count = reader.u16(true);
    checkCount(count);
    const swatches: PaletteSwatch[] = [];
    for (let index = 0; index < count; index += 1) {
      reader.need(4);
      const at = reader.offset;
      swatches.push({ name: "", color: rgba(bytes[at]! / 255, bytes[at + 1]! / 255, bytes[at + 2]! / 255) });
      reader.offset += 4;
    }
    return finish(fallbackName, swatches);
  }
  return fail("The RIFF palette has no colors.");
}

// ---------------------------------------------------------------------------------------------------------------
// Detection

function extensionOf(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

function firstLine(text: string): string {
  return lines(text).find((line) => line.trim())?.trim() ?? "";
}

/** The format by content (magic bytes and headers) first, then by extension; null when neither tells. */
export function detectPaletteFormat(fileName: string, bytes: Uint8Array): PaletteFormat | null {
  if (startsWithAscii(bytes, "ASEF")) return "ase";
  if (startsWithAscii(bytes, "RIFF") && startsWithAscii(bytes, "PAL ", 8)) return "riff";
  // An .aco file starts with its version as a big-endian 1 or 2; no text palette starts with a zero byte.
  if (bytes.length >= 4 && bytes[0] === 0 && (bytes[1] === 1 || bytes[1] === 2)) return "aco";
  const text = decodeText(bytes.subarray(0, 512));
  const first = firstLine(text);
  if (first === "GIMP Palette") return "gpl";
  if (first === "JASC-PAL") return "jasc";
  if (PAINT_NET_HEADER.test(first)) return "paintNet";
  if (first.startsWith("{")) return "hpalette";
  switch (extensionOf(fileName)) {
    case ".gpl": return "gpl";
    case ".hex": case ".txt": return "hex";
    case ".ase": return "ase";
    case ".aco": return "aco";
    case ".pal": return "jasc";
    case ".hpalette": return "hpalette";
    default: return /^#?([0-9a-f]{6}|[0-9a-f]{8})$/i.test(first) ? "hex" : null;
  }
}

/**
 * Reads a palette file. `.hpalette` goes through `parseHpalette` (`api.palettes.parse`). Every failure is an
 * `{ ok: false, error }` with a complete sentence; nothing throws for a bad file.
 */
export function convertPaletteFile(fileName: string, bytes: Uint8Array, parseHpalette: HpaletteParser): ConversionResult {
  const name = paletteNameFromFile(fileName);
  try {
    if (bytes.length > MAX_FILE_BYTES) fail("The file is larger than 8 MB, which no palette needs.");
    const format = detectPaletteFormat(fileName, bytes);
    if (!format) {
      fail("Palette Converter reads GIMP (.gpl), hex list (.hex, .txt), Adobe (.ase, .aco), JASC and RIFF (.pal) and Haptic (.hpalette) palettes, and this file is none of them.");
    }
    switch (format) {
      case "gpl": return { ok: true, format, palette: parseGpl(decodeText(bytes), name) };
      case "hex": return { ok: true, format, palette: parseHexList(decodeText(bytes), name) };
      case "paintNet": return { ok: true, format, palette: parsePaintNet(decodeText(bytes), name) };
      case "ase": return { ok: true, format, palette: parseAse(bytes, name) };
      case "aco": return { ok: true, format, palette: parseAco(bytes, name) };
      case "jasc": return { ok: true, format, palette: parseJascPal(decodeText(bytes), name) };
      case "riff": return { ok: true, format, palette: parseRiffPal(bytes, name) };
      case "hpalette": {
        const parsed = parseHpalette(decodeText(bytes));
        if (!parsed.ok) return parsed;
        const palette = { name: parsed.palette.name.trim() || name, swatches: parsed.palette.swatches };
        return { ok: true, format, palette: finish(palette.name, palette.swatches) };
      }
    }
  } catch (error) {
    if (error instanceof PaletteError) return { ok: false, error: error.message };
    throw error;
  }
}

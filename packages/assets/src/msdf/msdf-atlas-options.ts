/**
 * MSDF atlas generation options, defaults, request and result types and errors. Pure and dependency-free, so editor
 * UI and the worker client can use them without loading the generator.
 */

/** Which characters an atlas holds. */
export type MsdfCharsetPreset = "basicLatin" | "latinExtended" | "allGlyphs" | "custom";

export interface MsdfAtlasOptions {
  charset: MsdfCharsetPreset;
  /** The characters of a Custom charset (duplicates and line breaks ignored). */
  customCharacters: string;
  /** Pixels per em the glyphs are drawn at: the atlas's `info.size`. */
  glyphSize: number;
  /** The distance, in atlas pixels, the field spans across each edge (half inside, half outside). */
  distanceRange: number;
  /** Empty pixels between neighbouring glyph cells. */
  padding: number;
  /** The largest width and height the atlas may take. */
  maxAtlasSize: number;
}

/**
 * Defaults: Latin Extended covers what Latin-script text needs. 42 px em glyphs (msdf-bmfont's size) with an 8 px
 * range: the renderer clamps an outline to half the range on screen, (8 / 2) × size / 42 px, so outlines up to about
 * 3 px at 32 px text and 1.5 px at 16 px text draw in full; the range costs atlas space (Onest's Latin set needs
 * 1024 × 288 at 8 px, 512 × 444 at 4). 2 px padding keeps bilinear sampling of one cell from reading its neighbour.
 */
export const DEFAULT_MSDF_ATLAS_OPTIONS: Readonly<MsdfAtlasOptions> = {
  charset: "latinExtended",
  customCharacters: "",
  glyphSize: 42,
  distanceRange: 8,
  padding: 2,
  maxAtlasSize: 2048,
};

export const MSDF_GLYPH_SIZE_RANGE = { min: 8, max: 256 } as const;
export const MSDF_DISTANCE_RANGE_RANGE = { min: 1, max: 32 } as const;
export const MSDF_PADDING_RANGE = { min: 0, max: 16 } as const;
/** Atlas sizes offered; 4096 is the largest texture the engine creates on its baseline device. */
export const MSDF_ATLAS_SIZES = [512, 1024, 2048, 4096] as const;
/** All Glyphs In Font warns above this many glyphs: the atlas and its generation time grow with each. */
export const MSDF_LARGE_GLYPH_COUNT = 1000;

/**
 * Latin Extended: the letters of European Latin-script languages and the punctuation and symbols their text uses.
 * Basic Latin, Latin-1 Supplement, Latin Extended-A and -B, the standalone accents (ˆ ˇ ˘ ˙ ˚ ˛ ˜ ˝), capital
 * sharp s (ẞ), General Punctuation, Superscripts and Subscripts, Currency Symbols, Letterlike Symbols, the four
 * arrows ← ↑ → ↓ and the common mathematical signs − ∕ ∙ √ ∞ ≈ ≠ ≤ ≥. Only the code points the font maps are taken.
 */
const LATIN_EXTENDED: ReadonlyArray<readonly [number, number]> = [
  [0x20, 0x7e],
  [0xa0, 0x24f],
  [0x2c6, 0x2c7],
  [0x2d8, 0x2dd],
  [0x1e9e, 0x1e9e],
  [0x2000, 0x206f],
  [0x2070, 0x209f],
  [0x20a0, 0x20cf],
  [0x2100, 0x214f],
  [0x2190, 0x2193],
  [0x2212, 0x2212],
  [0x2215, 0x2215],
  [0x2219, 0x221a],
  [0x221e, 0x221e],
  [0x2248, 0x2248],
  [0x2260, 0x2260],
  [0x2264, 0x2265],
];

const inRanges = (ranges: ReadonlyArray<readonly [number, number]>, codePoint: number) =>
  ranges.some(([start, end]) => codePoint >= start && codePoint <= end);

/** Control and format characters draw nothing and take no cell. */
function isDrawable(codePoint: number): boolean {
  if (codePoint < 0x20 || (codePoint >= 0x7f && codePoint < 0xa0)) return false;
  if (codePoint === 0xad || (codePoint >= 0x200b && codePoint <= 0x200f) || (codePoint >= 0x2028 && codePoint <= 0x202e)) return false;
  if ((codePoint >= 0x2060 && codePoint <= 0x206f) || codePoint === 0xfeff) return false;
  return true;
}

/**
 * The code points an atlas asks for, sorted: `requested` are the ones it names (reported missing when the font lacks
 * them), the rest it takes only where the font has them. Basic Latin and Custom name each of theirs; Latin Extended
 * and All Glyphs In Font take what the font maps in their ranges.
 */
export function msdfCharsetCodePoints(
  options: Pick<MsdfAtlasOptions, "charset" | "customCharacters">,
  fontCodePoints: readonly number[],
): { requested: number[]; available: number[] } {
  const sorted = (values: Iterable<number>) => [...new Set(values)].filter(isDrawable).sort((a, b) => a - b);
  switch (options.charset) {
    case "basicLatin": {
      const requested: number[] = [];
      for (let codePoint = 0x20; codePoint <= 0x7e; codePoint += 1) requested.push(codePoint);
      return { requested, available: [] };
    }
    case "custom":
      return { requested: sorted(Array.from(options.customCharacters, (ch) => ch.codePointAt(0)!)), available: [] };
    case "allGlyphs":
      return { requested: [], available: sorted(fontCodePoints) };
    case "latinExtended":
    default:
      return { requested: [], available: sorted(fontCodePoints.filter((codePoint) => inRanges(LATIN_EXTENDED, codePoint))) };
  }
}

/** Options with every number brought into its range and a known charset; unknown fields are dropped. */
export function normalizeMsdfAtlasOptions(value: Partial<MsdfAtlasOptions> | null | undefined): MsdfAtlasOptions {
  const clampInt = (input: unknown, fallback: number, range: { min: number; max: number }) => {
    const number = typeof input === "number" && Number.isFinite(input) ? Math.round(input) : fallback;
    return Math.min(range.max, Math.max(range.min, number));
  };
  const charset: MsdfCharsetPreset = value?.charset && ["basicLatin", "latinExtended", "allGlyphs", "custom"].includes(value.charset)
    ? value.charset
    : DEFAULT_MSDF_ATLAS_OPTIONS.charset;
  const maxAtlasSize = MSDF_ATLAS_SIZES.includes(value?.maxAtlasSize as (typeof MSDF_ATLAS_SIZES)[number])
    ? value!.maxAtlasSize!
    : DEFAULT_MSDF_ATLAS_OPTIONS.maxAtlasSize;
  return {
    charset,
    customCharacters: typeof value?.customCharacters === "string" ? value.customCharacters : "",
    glyphSize: clampInt(value?.glyphSize, DEFAULT_MSDF_ATLAS_OPTIONS.glyphSize, MSDF_GLYPH_SIZE_RANGE),
    distanceRange: clampInt(value?.distanceRange, DEFAULT_MSDF_ATLAS_OPTIONS.distanceRange, MSDF_DISTANCE_RANGE_RANGE),
    padding: clampInt(value?.padding, DEFAULT_MSDF_ATLAS_OPTIONS.padding, MSDF_PADDING_RANGE),
    maxAtlasSize,
  };
}

export type MsdfAtlasErrorCode = "unreadableFont" | "noGlyphs" | "atlasFull";

/** A generation the options cannot produce; the message says what to change. */
export class MsdfAtlasError extends Error {
  readonly code: MsdfAtlasErrorCode;
  constructor(code: MsdfAtlasErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "MsdfAtlasError";
  }
}

export interface MsdfAtlasRequest extends MsdfAtlasOptions {
  /** The Font's weight: a variable font with a `wght` axis is instanced at it (clamped to the axis). */
  weight: number;
  /** The Font's style: a variable font with an `ital` axis is instanced at 1 when italic. */
  italic: boolean;
  /** The PNG's file name, written as the JSON's one page. */
  pageName: string;
}

export interface MsdfAtlasReport {
  /** Glyphs in the atlas, whitespace included. */
  glyphCount: number;
  /** Requested characters the font has no glyph for, skipped. */
  missing: string[];
  kerningPairs: number;
  width: number;
  height: number;
  /** The variation axis values the outlines were taken at; empty for a static font. */
  instance: Record<string, number>;
}

export interface MsdfAtlasResult {
  json: Uint8Array<ArrayBuffer>;
  png: Uint8Array<ArrayBuffer>;
  report: MsdfAtlasReport;
}

export type MsdfAtlasProgress = { phase: "glyphs" | "encoding"; completed: number; total: number };

/** A CSS-style weight as a number: numbers and numeric strings as given, `normal` 400, `bold` 700. */
export function fontWeightNumber(weight: number | string): number {
  if (typeof weight === "number" && Number.isFinite(weight)) return weight;
  const text = String(weight).trim().toLowerCase();
  if (text === "bold") return 700;
  const parsed = Number(text);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 400;
}

/** The worker's messages: one job in, progress steps and then its result or error out. */
export type MsdfAtlasWorkerRequest = { fontBytes: Uint8Array; request: MsdfAtlasRequest };
export type MsdfAtlasWorkerReply =
  | { progress: MsdfAtlasProgress }
  | { result: MsdfAtlasResult }
  | { error: string; code?: MsdfAtlasErrorCode };

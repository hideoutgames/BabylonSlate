import type { Scene } from "@babylonjs/core/scene";
import { TEXT2D_REFERENCE_SIZE, text2DBitmapGlyphCell, text2DItalicOverhang, text2DPixelGlyphCell, text2DPixelScaleOf, text2DSoftwareGlyphCell, type RichTextStyle, type Text2DFontSource, type Text2DRawGlyph, type Text2DRawPixelGlyph, type Text2DRawPixelLine } from "@haptic/core";
import {
  ASCII_BITMAP_COLS,
  ASCII_BITMAP_ROWS,
  asciiBitmapRows,
} from "./default-typeface";

export type BitmapGlyphCell = {
  key: string;
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  /** Visible bounds relative to the cell center, in upward-positive pixels. */
  inkBounds?: { top: number; bottom: number };
};

export type BitmapAllocationLimits = {
  maxTextureSize: number;
  maxWorkingBytes: number;
  /** The representation that remains usable until this replacement commits. */
  retainedBytes?: number;
};

export const DEFAULT_BITMAP_WORKING_BYTES = 64 * 1024 * 1024;
const defaultLimits: BitmapAllocationLimits = {
  maxTextureSize: 8192,
  maxWorkingBytes: DEFAULT_BITMAP_WORKING_BYTES,
};

export class BitmapAllocationLimitError extends Error {
  readonly code = "text.bitmap_allocation_limit";
  constructor(detail: string) {
    super(`Bitmap text allocation limit: ${detail}`);
    this.name = "BitmapAllocationLimitError";
  }
}

type GlyphSize = { key: string; width: number; height: number };
export type BitmapGlyphMeasurement = GlyphSize & { layoutWidth: number; layoutHeight: number };
export type BitmapAtlasPlan = { width: number; height: number; workingBytes: number };

function checkedCellBytes(width: number, height: number, limits: BitmapAllocationLimits): number {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 ||
    width > limits.maxTextureSize || height > limits.maxTextureSize) {
    throw new BitmapAllocationLimitError(`cell ${width} × ${height} exceeds supported dimensions.`);
  }
  const bytes = width * height * 4;
  if (!Number.isSafeInteger(bytes) || bytes > limits.maxWorkingBytes) {
    throw new BitmapAllocationLimitError("cell byte count exceeds the working-set budget.");
  }
  return bytes;
}

/** How high the cells stand as rows, left to right, in an atlas `width` wide: a pixel apart and a pixel from its edges. */
function glyphRowsExtent(cells: readonly GlyphSize[], width: number): number {
  let x = 1, y = 1, rowHeight = 0;
  for (let index = 0; index < cells.length; index += 1) {
    const cell = cells[index]!;
    if (x + cell.width + 1 > width) {
      x = 1;
      y += rowHeight + 1;
      rowHeight = 0;
    }
    x += cell.width + 1;
    rowHeight = Math.max(rowHeight, cell.height);
  }
  return y + rowHeight + 1;
}

/**
 * The bounds and budget of a text's glyph cells, as the atlas that would hold them alone, before any glyph pixel is
 * allocated: null for no cells, a throw for a text the limits refuse. The cells themselves go to the Scene's shared
 * atlas (`text2d-glyph-atlas.ts`); this keeps what a text may ask for the same as when it packed its own.
 */
export function planBitmapGlyphAtlas(
  cells: readonly GlyphSize[],
  limits: BitmapAllocationLimits = defaultLimits,
): BitmapAtlasPlan | null {
  return fitGlyphCells(cells, limits) ? { ...fitted } : null;
}

/** What `fitGlyphCells` found last: the smallest atlas that holds the cells. */
const fitted: BitmapAtlasPlan = { width: 0, height: 0, workingBytes: 0 };

/** Holds `cells` against `limits`, which throws for what they refuse; false for no cells. */
function fitGlyphCells(cells: readonly GlyphSize[], limits: BitmapAllocationLimits): boolean {
  if (!cells.length) return false;
  const retained = limits.retainedBytes ?? 0;
  if (!Number.isSafeInteger(limits.maxTextureSize) || limits.maxTextureSize < 8 ||
    !Number.isSafeInteger(limits.maxWorkingBytes) || limits.maxWorkingBytes <= 0 ||
    !Number.isSafeInteger(retained) || retained < 0) {
    throw new BitmapAllocationLimitError("invalid dimensions or working-set budget.");
  }
  let cellBytes = 0;
  let largestCell = 0;
  let minWidth = 8;
  for (let index = 0; index < cells.length; index += 1) {
    const cell = cells[index]!, bytes = checkedCellBytes(cell.width, cell.height, limits);
    cellBytes += bytes;
    largestCell = Math.max(largestCell, bytes);
    minWidth = Math.max(minWidth, cell.width + 2);
    if (!Number.isSafeInteger(cellBytes) || cellBytes + retained > limits.maxWorkingBytes) {
      throw new BitmapAllocationLimitError("unique glyph cells exceed the working-set budget.");
    }
  }
  let bestWidth = 0, bestHeight = 0, bestBytes = 0;
  for (let width = nextPowerOfTwo(minWidth); width <= limits.maxTextureSize; width *= 2) {
    const height = nextPowerOfTwo(glyphRowsExtent(cells, width));
    if (height > limits.maxTextureSize) continue;
    const atlasBytes = width * height * 4;
    if (!Number.isSafeInteger(atlasBytes) || atlasBytes > limits.maxWorkingBytes) continue;
    // Unique cells + canvas/readback staging + CPU/GPU atlas + still-live old text.
    const workingBytes = cellBytes + 2 * largestCell + 2 * atlasBytes + retained;
    if (!Number.isSafeInteger(workingBytes) || workingBytes > limits.maxWorkingBytes) continue;
    if (bestWidth === 0 || width * height < bestWidth * bestHeight ||
      (width * height === bestWidth * bestHeight && Math.abs(width - height) < Math.abs(bestWidth - bestHeight))) {
      bestWidth = width;
      bestHeight = height;
      bestBytes = workingBytes;
    }
  }
  if (bestWidth === 0) throw new BitmapAllocationLimitError("single atlas cannot fit the texture dimensions and working-set budget.");
  fitted.width = bestWidth;
  fitted.height = bestHeight;
  fitted.workingBytes = bestBytes;
  return true;
}

const DEFAULT_TEXT2D_FONT_STACK = "sans-serif";

/**
 * Glyphs measured and rasterized before, by everything their drawing reads. A text is rebuilt or redrawn whenever a
 * script rewrites it, mostly from glyphs it drew the time before, and measuring and reading one back from the canvas
 * is most of that work. What a glyph draws as depends on the fonts the document holds, so the cache empties whenever
 * one loads or leaves (`forgetRasterizedGlyphs`), and belongs to one document's canvas. Cached cells are shared:
 * nothing may write their pixels.
 */
const GLYPH_CACHE_BYTES = 8 * 1024 * 1024;
const GLYPH_CACHE_ENTRIES = 4096;
const cachedGlyphs = new Map<string, { value: unknown; bytes: number }>();
let cachedGlyphBytes = 0;
let cachedGlyphHost: unknown;
const watchedFontSets = new WeakSet<object>();

/** Counts the times the cache emptied: a glyph rasterized since may differ from one of the same key before. */
let glyphGeneration = 0;
const cellIdentities = new WeakMap<BitmapGlyphCell, string>();
let unidentifiedCells = 0;

/** Drops every cached glyph: a font face loaded or left the document, so glyphs may now draw differently. */
export function forgetRasterizedGlyphs(): void {
  cachedGlyphs.clear();
  rawGlyphs.clear();
  cachedGlyphBytes = 0;
  glyphGeneration += 1;
}

/** Advances whenever a font face loads or leaves the document: a text drawn before may draw other glyphs now. */
export function rasterizedGlyphGeneration(): number {
  return glyphGeneration;
}

/**
 * Raw reference measures (`measureRawBitmapGlyph`, the pixel-font ones): every cell is scaled from them, so they are
 * kept beside the glyph cache, emptied with it, and never crowd its cells out.
 */
const RAW_GLYPH_ENTRIES = 16384;
const rawGlyphs = new Map<string, unknown>();

/** What raw measures are kept by but for the letter, with each letter's key: a text asks for them at every layout. */
type RawFace = { kind: string; pixelSize: number; bold: boolean; italic: boolean; stack: string; keys: Map<string, string> };
const RAW_FACES = 16;
const rawFaces: RawFace[] = [];
let nextRawFace = 0;
function rawKey(kind: "raw" | "pxline" | "pxraw", pixelSize: number, bold: boolean, italic: boolean, stack: string, ch: string): string {
  let face: RawFace | undefined;
  for (let index = 0; !face && index < rawFaces.length; index += 1) {
    const kept = rawFaces[index]!;
    if (kept.kind === kind && kept.pixelSize === pixelSize && kept.bold === bold && kept.italic === italic && kept.stack === stack) face = kept;
  }
  if (!face) {
    face = { kind, pixelSize, bold, italic, stack, keys: new Map() };
    if (rawFaces.length < RAW_FACES) rawFaces.push(face);
    else rawFaces[nextRawFace = (nextRawFace + 1) % RAW_FACES] = face;
  }
  let key = face.keys.get(ch);
  if (key === undefined) {
    if (face.keys.size >= LOOK_LETTERS) face.keys.clear();
    face.keys.set(ch, key = `${kind}|${pixelSize}|${bold ? 1 : 0}${italic ? 1 : 0}|${stack}|${ch}`);
  }
  return key;
}

/** The raw measure kept for `key`, or null: asked first, so a kept one needs no function to make it. */
function keptRaw<T>(key: string): T | null {
  watchGlyphHost();
  return (rawGlyphs.get(key) as T | undefined) ?? null;
}

/** Makes and keeps a raw measure that `keptRaw` did not have; null is not kept. */
function rememberedRaw<T>(key: string, make: () => T | null): T | null {
  const value = make();
  if (value === null) return null;
  if (rawGlyphs.size >= RAW_GLYPH_ENTRIES) rawGlyphs.delete(rawGlyphs.keys().next().value!);
  rawGlyphs.set(key, value);
  return value;
}

/** A new document (or none) empties the caches, and its font set empties them whenever a face loads. */
function watchGlyphHost(): void {
  const host = typeof document === "undefined" ? undefined : document;
  if (host === cachedGlyphHost) return;
  forgetRasterizedGlyphs();
  cachedGlyphHost = host;
  // Faces a stylesheet or a canvas draw loads report here; the font registry reports its own.
  const fonts = (host as { fonts?: { addEventListener?: (type: string, listener: () => void) => void } } | undefined)?.fonts;
  if (fonts && typeof fonts.addEventListener === "function" && !watchedFontSets.has(fonts)) {
    watchedFontSets.add(fonts);
    fonts.addEventListener("loadingdone", forgetRasterizedGlyphs);
  }
}

/**
 * What a rasterized cell is, as a key: two cells share it only when they are the same glyph drawn the same way with
 * the same fonts loaded, so their pixels are the same. A cell made any other way is only ever itself.
 */
export function glyphCellIdentity(cell: BitmapGlyphCell): string {
  let identity = cellIdentities.get(cell);
  if (identity === undefined) {
    identity = `cell ${++unidentifiedCells}`;
    cellIdentities.set(cell, identity);
  }
  return identity;
}

/** The cached value for `key`, most recently used from now on, or null: asked first, so a kept glyph needs no function to make it. */
function keptGlyph<T>(key: string): T | null {
  watchGlyphHost();
  const hit = cachedGlyphs.get(key);
  if (!hit) return null;
  cachedGlyphs.delete(key);
  cachedGlyphs.set(key, hit);
  return hit.value as T;
}

/** The cached value for `key`, or `make()`'s, kept unless null and while the cache has room, the oldest going first. */
function rememberedGlyph<T>(key: string, make: () => T, bytesOf?: (value: NonNullable<T>) => number): T {
  watchGlyphHost();
  const hit = cachedGlyphs.get(key);
  if (hit) {
    // Most recently used last.
    cachedGlyphs.delete(key);
    cachedGlyphs.set(key, hit);
    return hit.value as T;
  }
  const value = make();
  if (value === null || value === undefined) return value;
  const bytes = bytesOf ? bytesOf(value) : 0;
  if (bytes > GLYPH_CACHE_BYTES) return value;
  cachedGlyphs.set(key, { value, bytes });
  cachedGlyphBytes += bytes;
  for (const [oldest, entry] of cachedGlyphs) {
    if (cachedGlyphBytes <= GLYPH_CACHE_BYTES && cachedGlyphs.size <= GLYPH_CACHE_ENTRIES) break;
    cachedGlyphs.delete(oldest);
    cachedGlyphBytes -= entry.bytes;
  }
  return value;
}

/** Which of a glyph's keys: its cell in an atlas, its measurement, and its drawing in either ink weight. */
type GlyphKeyKind = "atlas" | "measure" | "outline" | "platform";

/** The most letters one look keeps the keys of: a text in another script than the last ones starts over. */
const LOOK_LETTERS = 2048;

/**
 * What the keys of a text's glyphs are made of but for the letter: a style's values in one font stack. A text asks for
 * the keys of each of its letters several times whenever it changes, so each is made once and kept.
 */
class GlyphLook {
  size = NaN;
  outline = 0;
  bold = false;
  italic = false;
  stack = "";
  private readonly colors = [0, 0, 0, 0, 0, 0];
  private tail = "";
  /** By kind and, but for the atlas's, by texels a pixel: each letter's key. */
  private readonly atlas = new Map<string, string>();
  private readonly made = new Map<number, Map<string, string>>();

  holds(size: number, outline: number, style: RichTextStyle, stack: string): boolean {
    if (this.size !== size || this.outline !== outline || this.bold !== style.bold || this.italic !== style.italic || this.stack !== stack) return false;
    const { colors } = this, { color, outlineColor } = style;
    return colors[0] === color[0] && colors[1] === color[1] && colors[2] === color[2] &&
      colors[3] === outlineColor[0] && colors[4] === outlineColor[1] && colors[5] === outlineColor[2];
  }

  take(size: number, outline: number, style: RichTextStyle, stack: string): void {
    this.size = size;
    this.outline = outline;
    this.bold = style.bold;
    this.italic = style.italic;
    this.stack = stack;
    for (let channel = 0; channel < 3; channel += 1) {
      this.colors[channel] = style.color[channel]!;
      this.colors[channel + 3] = style.outlineColor[channel]!;
    }
    this.tail = [
      Math.round(size),
      style.bold ? "1" : "0",
      style.italic ? "1" : "0",
      Math.round(outline * 10) / 10,
      style.color.map((c) => Math.round(c * 255)).join(","),
      style.outlineColor.map((c) => Math.round(c * 255)).join(","),
      stack,
    ].join("|");
    this.atlas.clear();
    this.made.clear();
  }

  key(kind: GlyphKeyKind, ch: string, scale: number): string {
    let keys = this.atlas;
    if (kind !== "atlas") {
      const at = scale * 4 + (kind === "measure" ? 1 : kind === "outline" ? 2 : 3);
      const kept = this.made.get(at);
      if (kept) keys = kept;
      else this.made.set(at, keys = new Map());
    }
    let key = keys.get(ch);
    if (key === undefined) {
      if (keys.size >= LOOK_LETTERS) keys.clear();
      const atlas = `${ch}|${this.tail}`;
      // Everything a glyph's measurement and pixels depend on: its atlas key, and the exact size and outline that rounds.
      const drawing = `${atlas}|${this.size}|${this.outline}|x${scale}`;
      key = kind === "atlas" ? atlas : kind === "measure" ? `measure|${drawing}` : `cell|${drawing}|${kind}`;
      keys.set(ch, key);
    }
    return key;
  }
}

/** The looks drawn last, each found by its values: a style is another object in every text that is laid out. */
const LOOKS = 16;
const glyphLooks: GlyphLook[] = [];
let nextLook = 0;
function glyphLook(size: number, outline: number, style: RichTextStyle, stack: string): GlyphLook {
  for (let index = 0; index < glyphLooks.length; index += 1) if (glyphLooks[index]!.holds(size, outline, style, stack)) return glyphLooks[index]!;
  const look = glyphLooks.length < LOOKS ? new GlyphLook() : glyphLooks[nextLook = (nextLook + 1) % LOOKS]!;
  if (glyphLooks.length < LOOKS) glyphLooks.push(look);
  look.take(size, outline, style, stack);
  return look;
}

/** The most texels a bitmap glyph draws per text pixel from the device pixel ratio alone. */
const MAX_BITMAP_RASTER_SCALE = 3;
/** The most texels a bitmap glyph draws per text pixel in a Scene with a layer scale (`setSceneGlyphRasterScale`). */
const MAX_LAYER_BITMAP_RASTER_SCALE = 8;

/**
 * Output pixels per text pixel of a Scene Layer's own Scene (Native Resolution Scene Layers: the layer draws at the
 * whole multiple the pixel-art world is enlarged by). Only the compositor sets it, for layers it draws on the output.
 */
const sceneGlyphRasterScales = new WeakMap<Scene, () => number>();

export function setSceneGlyphRasterScale(scene: Scene, provider: (() => number) | null): void {
  if (provider) sceneGlyphRasterScales.set(scene, provider);
  else sceneGlyphRasterScales.delete(scene);
}

/**
 * Texels per text pixel for the bitmap glyphs a text builds now: the device pixel ratio, rounded, from 1 to 3. A text
 * pixel covers about that many device pixels or more wherever a view draws at device pixels (Scene Layer views and
 * Play do), so a glyph drawn at its own size was magnified at least that much and its alpha-tested edge cut across
 * texels that large. The quads stay the laid-out size; only the cell has more texels. A `scene` with a layer scale
 * (`setSceneGlyphRasterScale`) draws at that scale, rounded and up to 8, when it is larger.
 */
export function bitmapGlyphRasterScale(scene?: Scene): number {
  const ratio = (globalThis as { devicePixelRatio?: number }).devicePixelRatio;
  const device = typeof ratio === "number" && Number.isFinite(ratio)
    ? Math.min(MAX_BITMAP_RASTER_SCALE, Math.max(1, Math.round(ratio)))
    : 1;
  const provider = scene ? sceneGlyphRasterScales.get(scene) : undefined;
  if (!provider) return device;
  const layer = provider();
  if (!Number.isFinite(layer)) return device;
  return Math.max(device, Math.min(MAX_LAYER_BITMAP_RASTER_SCALE, Math.round(layer)));
}

function cssFontForText2D(style: Pick<RichTextStyle, "bold" | "italic" | "size">, stack: string): string {
  const italic = style.italic ? "italic" : "normal";
  const weight = style.bold ? "700" : "400";
  const size = Math.max(1, Math.round(style.size));
  const family = stack.trim() || DEFAULT_TEXT2D_FONT_STACK;
  return `${italic} ${weight} ${size}px ${family}`;
}

/** The first family a CSS stack names, without its quotes. */
function firstFamily(stack: string): string {
  const [, double, single, plain] = /^\s*(?:"([^"]*)"|'([^']*)'|([^,]+))/.exec(stack) ?? [];
  return (double ?? single ?? plain ?? "").trim();
}

/** The heaviest weight a face's `weight` descriptor covers ("400", "bold" or a variable font's "100 900"). */
function heaviestWeight(weight: string): number {
  return Math.max(...weight.split(/\s+/).map((part) => part === "bold" ? 700 : part === "normal" ? 400 : Number(part) || 400));
}

/**
 * Whether the canvas makes the bold of `stack` itself, by widening a regular face: its first family is a face this
 * document loaded, none of them of a bold weight (600 or more, as CSS picks one). Every project Font is, in Play: its
 * face registers as regular. A family of the system is taken to bring a bold of its own.
 */
function canvasMakesBold(stack: string): boolean {
  const faces = (document as { fonts?: Partial<Iterable<FontFace>> }).fonts;
  if (!faces?.[Symbol.iterator]) return false;
  const family = firstFamily(stack);
  let loaded = false;
  for (const face of faces as Iterable<FontFace>) {
    if (firstFamily(face.family) !== family) continue;
    if (heaviestWeight(face.weight) >= 600) return false;
    loaded = true;
  }
  return loaded;
}

/**
 * The weight a glyph's ink is drawn at: its outline's, the same on every platform, or what the platform's canvas gives
 * text by default, which macOS thickens, small and light text most. A cut at whole pixels (`overlayHardCutouts`) asks
 * for the platform's: it drops a texel its stroke covers little of, so a thin stem of the bare outline can go missing.
 */
export type BitmapInkWeight = "outline" | "platform";

/**
 * Draws a glyph's ink with `draw` at `weight`. A bold the canvas makes itself draws at the platform's either way, which
 * is nearer the widened outline than the other setting is. The canvas's default is put back, since a pixel font's
 * measures are taken with it: the setting can change an advance.
 */
function drawInk(ctx: CanvasRenderingContext2D, bold: boolean, stack: string, weight: BitmapInkWeight, draw: () => void): void {
  ctx.textRendering = weight === "platform" || (bold && canvasMakesBold(stack)) ? "auto" : "geometricPrecision";
  try {
    draw();
  } finally {
    ctx.textRendering = "auto";
  }
}

export function bitmapGlyphKey(
  ch: string,
  style: RichTextStyle,
  stack: string,
): string {
  return glyphLook(style.size, style.outline, style, stack).key("atlas", ch, 1);
}

function cssRgb(color: [number, number, number]): string {
  return `rgb(${Math.round(color[0] * 255)} ${Math.round(color[1] * 255)} ${Math.round(color[2] * 255)})`;
}

function channel(color: [number, number, number], index: number): number {
  return Math.max(0, Math.min(255, Math.round(color[index]! * 255)));
}

/**
 * A cell's ink bounds about its centre, or null when the canvas painted no letter: nothing, nearly the whole cell, or a
 * solid block filling the cell inside its padding, `padX` at the sides and `pad` above and below (a canvas that draws boxes for text). A solid glyph that leaves part of
 * that box empty is a letter: a bold "I" or "l", a "|" or a "." stays the face's own glyph.
 */
function letterShapedBounds(pixels: Uint8ClampedArray, width: number, height: number, pad = 0, padX = pad): BitmapGlyphCell["inkBounds"] | null {
  const total = width * height;
  if (total <= 0) return null;
  let opaque = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((pixels[(y * width + x) * 4 + 3] ?? 0) <= 8) continue;
      opaque += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (opaque === 0 || opaque >= total * 0.9) return null;
  const bboxW = maxX - minX + 1;
  const bboxH = maxY - minY + 1;
  const solid = opaque >= bboxW * bboxH * 0.95;
  const filling = bboxW >= Math.max(1, width - padX * 2) * 0.95 && bboxH >= Math.max(1, height - pad * 2) * 0.95;
  return solid && filling ? null : { top: height / 2 - minY, bottom: height / 2 - maxY - 1 };
}

function nextPowerOfTwo(value: number): number {
  if (!Number.isFinite(value) || value <= 0 || value > Number.MAX_SAFE_INTEGER / 2) {
    throw new BitmapAllocationLimitError("invalid atlas dimension.");
  }
  let size = 8;
  while (size < value) size *= 2;
  return size;
}

const softwareGlyphSize = (style: RichTextStyle) => text2DSoftwareGlyphCell(style);

/**
 * A bitmap glyph's cell: scaled from its measure at the reference size (`text2DBitmapGlyphCell`), never measured at its
 * own size, so the layout core computes from the same raw numbers (in the editor, or from Play's table in the game
 * worker) is the one drawn. The glyph is drawn at its own size inside it; the cell's padding takes up the difference.
 * `width` includes the overhang of an italic (`text2DItalicOverhang`), and `penX` is the pen's column in it.
 */
function canvasGlyphSize(ch: string, style: RichTextStyle, stack: string, scratch?: BitmapCanvasScratch) {
  const cell = text2DBitmapGlyphCell(measureRawBitmapGlyph(ch, style.bold, style.italic, stack, scratch) ?? { width: 0, ascent: 0, descent: 0 }, style);
  const overhang = text2DItalicOverhang(style);
  return { ...cell, width: cell.width + overhang * 2, penX: overhang + cell.pad };
}

/**
 * One bitmap glyph measured at the reference size in `stack`: its advance and its font's ascent and descent; null
 * without a 2D canvas. The advance is the font's own, unrounded, as an MSDF atlas holds it: where a platform hints
 * text, the canvas's default gives whole pixels, and other ones for an italic than for the upright face it leans, so
 * lines of the two renderers drifted apart letter by letter.
 */
export function measureRawBitmapGlyph(ch: string, bold: boolean, italic: boolean, stack: string, scratch?: BitmapCanvasScratch): Text2DRawGlyph | null {
  const key = rawKey("raw", 0, bold, italic, stack, ch);
  return keptRaw<Text2DRawGlyph>(key) ?? measureNewRawBitmapGlyph(ch, bold, italic, stack, scratch, key);
}

function measureNewRawBitmapGlyph(ch: string, bold: boolean, italic: boolean, stack: string, scratch: BitmapCanvasScratch | undefined, key: string): Text2DRawGlyph | null {
  return rememberedRaw(key, () => {
    const ctx = glyphCanvas(scratch)?.ctx;
    if (!ctx) return null;
    ctx.font = cssFontForText2D({ bold, italic, size: TEXT2D_REFERENCE_SIZE }, stack);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.textRendering = "geometricPrecision";
    const measured = ctx.measureText(ch);
    ctx.textRendering = "auto";
    // The face's line box, not the glyph's ink: every glyph of a face then shares one baseline and one height.
    return { width: measured.width, ascent: measured.fontBoundingBoxAscent, descent: measured.fontBoundingBoxDescent };
  });
}

/** A pixel font's line box at its native size; null without a 2D canvas. */
export function measureRawPixelLine(stack: string, pixelSize: number, bold: boolean, italic: boolean, scratch?: BitmapCanvasScratch): Text2DRawPixelLine | null {
  const key = rawKey("pxline", pixelSize, bold, italic, stack, "");
  return keptRaw<Text2DRawPixelLine>(key) ?? measureNewRawPixelLine(stack, pixelSize, bold, italic, scratch, key);
}

function measureNewRawPixelLine(stack: string, pixelSize: number, bold: boolean, italic: boolean, scratch: BitmapCanvasScratch | undefined, key: string): Text2DRawPixelLine | null {
  return rememberedRaw(key, () => {
    const ctx = glyphCanvas(scratch)?.ctx;
    if (!ctx) return null;
    ctx.font = cssFontForText2D({ bold, italic, size: pixelSize }, stack);
    ctx.textBaseline = "alphabetic";
    return pixelLineMetrics(ctx, pixelSize);
  });
}

/** A pixel-font glyph at its native size: its whole-pixel advance and ink left and right of the pen; null without a 2D canvas. */
export function measureRawPixelGlyph(stack: string, pixelSize: number, ch: string, bold: boolean, italic: boolean, scratch?: BitmapCanvasScratch): Text2DRawPixelGlyph | null {
  const key = rawKey("pxraw", pixelSize, bold, italic, stack, ch);
  return keptRaw<Text2DRawPixelGlyph>(key) ?? measureNewRawPixelGlyph(stack, pixelSize, ch, bold, italic, scratch, key);
}

function measureNewRawPixelGlyph(stack: string, pixelSize: number, ch: string, bold: boolean, italic: boolean, scratch: BitmapCanvasScratch | undefined, key: string): Text2DRawPixelGlyph | null {
  return rememberedRaw(key, () => {
    const ctx = glyphCanvas(scratch)?.ctx;
    if (!ctx) return null;
    ctx.font = cssFontForText2D({ bold, italic, size: pixelSize }, stack);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    const measured = ctx.measureText(ch);
    const advance = Math.max(0, Math.round(measured.width));
    return { advance, left: Math.max(0, Math.ceil(measured.actualBoundingBoxLeft || 0)), right: Math.max(advance, Math.ceil(measured.actualBoundingBoxRight || 0)) };
  });
}

/**
 * The fonts of this document as layout measures them: the raw measures every 2D Text's cells are scaled from. The
 * editor lays Scene Layers out with it, and Play measures a table from it for its game worker.
 */
export const canvasText2DFontSource: Text2DFontSource = {
  glyph: (stack, ch, bold, italic) => measureRawBitmapGlyph(ch, bold, italic, stack),
  pixelGlyph: (stack, pixelSize, ch, bold, italic) => measureRawPixelGlyph(stack, pixelSize, ch, bold, italic),
  pixelLine: (stack, pixelSize, bold, italic) => measureRawPixelLine(stack, pixelSize, bold, italic),
};

/**
 * One 2D canvas shared by every measure and raster of a single text build.
 * Created lazily from the current `document`; a null context stays skipped.
 */
export type BitmapCanvasScratch = {
  canvas?: HTMLCanvasElement;
  ctx?: CanvasRenderingContext2D | null;
};

/**
 * The canvas of measures and rasters that bring no scratch of their own: one per document, since creating a 2D context
 * costs far more than a measure (each cached-glyph miss used to make its own).
 */
let sharedScratch: BitmapCanvasScratch & { madeWith?: unknown } = {};

/**
 * The shared canvas for one more caller: a new one when it belongs to another document, when canvases now make their
 * contexts another way than when it was made (a replaced `getContext`, as tests mock it), or when it has no context
 * (a later one may), and otherwise its context reset to its defaults (font, alignment, baseline, transform, filters),
 * so no caller sees state another left behind.
 */
function sharedGlyphScratch(): BitmapCanvasScratch {
  const { canvas, ctx, madeWith } = sharedScratch;
  if (!canvas || !ctx || canvas.ownerDocument !== document || canvas.getContext !== madeWith) {
    sharedScratch = {};
    return sharedScratch;
  }
  const resettable = ctx as CanvasRenderingContext2D & { reset?: () => void };
  if (typeof resettable.reset === "function") resettable.reset();
  else {
    // Setting a canvas's size, even to the same size, resets its context's state.
    const width = canvas.width;
    canvas.width = width;
  }
  return sharedScratch;
}

function glyphCanvas(given?: BitmapCanvasScratch): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === "undefined" || typeof document.createElement !== "function") {
    return null;
  }
  const scratch = given ?? sharedGlyphScratch();
  if (scratch.canvas && scratch.ctx !== undefined) {
    return scratch.ctx ? { canvas: scratch.canvas, ctx: scratch.ctx } : null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  // Every rasterized glyph is read back with getImageData. Declaring that keeps
  // this scratch canvas in software and its readbacks out of Chromium's
  // heuristic, which would otherwise create later default 2D contexts (the
  // Scene and Play view canvases) unaccelerated.
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  scratch.canvas = canvas;
  scratch.ctx = ctx;
  if (scratch === sharedScratch) sharedScratch.madeWith = canvas.getContext;
  return ctx ? { canvas, ctx } : null;
}

/** Measure both native text and fallback bounds without painting either. */
export function measureBitmapGlyph(
  ch: string,
  style: RichTextStyle,
  stack = DEFAULT_TEXT2D_FONT_STACK,
  scratch?: BitmapCanvasScratch,
  scale = 1,
): BitmapGlyphMeasurement {
  const key = glyphLook(style.size, style.outline, style, stack).key("measure", ch, scale);
  return keptGlyph<BitmapGlyphMeasurement>(key) ?? measureNewBitmapGlyph(ch, style, stack, scratch, scale, key);
}

function measureNewBitmapGlyph(ch: string, style: RichTextStyle, stack: string, scratch: BitmapCanvasScratch | undefined, scale: number, measure: string): BitmapGlyphMeasurement {
  return rememberedGlyph(measure, () => {
    const software = softwareGlyphSize(style);
    const canvas = Boolean(glyphCanvas(scratch)?.ctx);
    const layout: { width: number; height: number } = canvas ? canvasGlyphSize(ch, style, stack, scratch) : software;
    // The cell a glyph may need: its canvas cell at `scale` texels per pixel, or the bundled face's.
    const texels = canvas ? scale : 1;
    return {
      key: bitmapGlyphKey(ch, style, stack),
      width: Math.max(layout.width * texels, software.width),
      height: Math.max(layout.height * texels, software.height),
      layoutWidth: layout.width,
      layoutHeight: layout.height,
    };
  });
}

/** Square (Chebyshev) dilation of a 0/1 mask by `radius` pixels, one running window per axis. */
function dilateSquare(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const horizontal = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let count = 0;
    for (let x = 0; x < Math.min(width, radius); x++) count += mask[row + x]!;
    for (let x = 0; x < width; x++) {
      if (x + radius < width) count += mask[row + x + radius]!;
      if (x - radius - 1 >= 0) count -= mask[row + x - radius - 1]!;
      horizontal[row + x] = count > 0 ? 1 : 0;
    }
  }
  const dilated = new Uint8Array(mask.length);
  for (let x = 0; x < width; x++) {
    let count = 0;
    for (let y = 0; y < Math.min(height, radius); y++) count += horizontal[y * width + x]!;
    for (let y = 0; y < height; y++) {
      if (y + radius < height) count += horizontal[(y + radius) * width + x]!;
      if (y - radius - 1 >= 0) count -= horizontal[(y - radius - 1) * width + x]!;
      dilated[y * width + x] = count > 0 ? 1 : 0;
    }
  }
  return dilated;
}

/**
 * Gives every transparent texel beside a drawn one the colour of its drawn neighbours, weighted by their alpha, and
 * leaves every alpha as it is. A cell is straight (unpremultiplied) RGBA, as a canvas reads back, so a transparent
 * texel is black. Its atlas samples bilinearly: a lookup between an edge texel and a transparent one mixed that black
 * into the glyph's colour, and the alpha-tested edge, cut where the alpha passes 0.4, drew in that darker mix (a grey
 * band along a white glyph's edges wherever the edge ran beside a transparent texel). Bilinear filtering reads only the
 * texels next to a lookup, so the texels next to ink are all that need a colour.
 */
export function bleedGlyphColour(pixels: Uint8ClampedArray, width: number, height: number): void {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (pixels[at + 3] !== 0) continue;
      let r = 0, g = 0, b = 0, weight = 0;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const near = (ny * width + nx) * 4;
          const alpha = pixels[near + 3]!;
          if (alpha === 0) continue;
          r += pixels[near]! * alpha;
          g += pixels[near + 1]! * alpha;
          b += pixels[near + 2]! * alpha;
          weight += alpha;
        }
      }
      if (weight === 0) continue;
      pixels[at] = Math.round(r / weight);
      pixels[at + 1] = Math.round(g / weight);
      pixels[at + 2] = Math.round(b / weight);
    }
  }
}

function rasterizeSoftwareBitmapGlyph(
  ch: string,
  style: RichTextStyle,
  key: string,
): BitmapGlyphCell {
  // The allocation preflight reserved this cell size; paint with the same numbers.
  const { width, height, scale, outlinePx } = softwareGlyphSize(style);
  const pixels = new Uint8ClampedArray(width * height * 4);
  // A character may carry a variation selector (`text2DCharacters`), which this face knows nothing of.
  const rows = asciiBitmapRows(String.fromCodePoint(ch.codePointAt(0)!));
  const lit = (col: number, row: number, shift: number): boolean => {
    const bit = col - shift;
    if (bit < 0 || bit >= ASCII_BITMAP_COLS) return false;
    return (((rows[row] ?? 0) >> (ASCII_BITMAP_COLS - 1 - bit)) & 1) === 1;
  };
  // Each lit 5x7 dot (and its bold copy one dot right) covers a `scale` square.
  const ink = new Uint8Array(width * height);
  for (let row = 0; row < ASCII_BITMAP_ROWS; row++) {
    for (let col = 0; col < ASCII_BITMAP_COLS + (style.bold ? 1 : 0); col++) {
      if (!lit(col, row, 0) && !(style.bold && lit(col, row, 1))) continue;
      const x0 = outlinePx + 1 + col * scale;
      const y0 = outlinePx + 1 + row * scale;
      for (let y = y0; y < Math.min(height, y0 + scale); y++) {
        ink.fill(1, y * width + x0, y * width + Math.min(width, x0 + scale));
      }
    }
  }
  const write = (index: number, color: [number, number, number]) => {
    const i = index * 4;
    pixels[i] = channel(color, 0);
    pixels[i + 1] = channel(color, 1);
    pixels[i + 2] = channel(color, 2);
    pixels[i + 3] = 255;
  };
  // Like the canvas stroke, the outline reaches `outline` pixels past the ink.
  if (outlinePx > 0) {
    const outline = dilateSquare(ink, width, height, outlinePx);
    for (let i = 0; i < ink.length; i++) if (outline[i] && !ink[i]) write(i, style.outlineColor);
  }
  for (let i = 0; i < ink.length; i++) if (ink[i]) write(i, style.color);
  bleedGlyphColour(pixels, width, height);
  return { key, width, height, pixels, inkBounds: letterShapedBounds(pixels, width, height) ?? undefined };
}

function tryCanvasRasterize(
  ch: string,
  style: RichTextStyle,
  stack: string,
  key: string,
  limits: BitmapAllocationLimits,
  expected: BitmapGlyphMeasurement,
  scale: number,
  weight: BitmapInkWeight,
  scratch?: BitmapCanvasScratch,
): BitmapGlyphCell | null {
  const target = glyphCanvas(scratch);
  if (!target) return null;
  const { canvas, ctx } = target;
  const font = cssFontForText2D(style, stack);
  const cell = canvasGlyphSize(ch, style, stack, scratch);
  // The glyph is drawn at its size in text pixels, `scale` texels to each.
  const { pad, penX, baseline } = cell;
  const width = cell.width * scale, height = cell.height * scale;
  checkedCellBytes(width, height, limits);
  if (width > expected.width || height > expected.height) {
    throw new BitmapAllocationLimitError("font metrics changed after allocation preflight.");
  }
  canvas.width = width;
  canvas.height = height;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, cell.width, cell.height);
  ctx.font = font;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  const x = penX;
  const y = baseline;
  drawInk(ctx, style.bold, stack, weight, () => {
    if (style.outline > 0) {
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;
      ctx.strokeStyle = cssRgb(style.outlineColor);
      // The widest stroke draws the outline. A canvas strokes a shape smaller than half that stroke (the dot of an "i",
      // a full stop) as a ring, with nothing between it and the fill: strokes a pixel narrower on each side cover that.
      for (let width = Math.max(1, style.outline * 2); width >= 1; width -= 2) {
        ctx.lineWidth = width;
        ctx.strokeText(ch, x, y);
      }
    }
    ctx.fillStyle = cssRgb(style.color);
    ctx.fillText(ch, x, y);
  });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const image = ctx.getImageData(0, 0, width, height);
  const texelBounds = letterShapedBounds(image.data, width, height, pad * scale, penX * scale);
  if (!texelBounds) return null;
  bleedGlyphColour(image.data, width, height);
  // Ink bounds stay in text pixels, as layout places by them.
  const inkBounds = { top: texelBounds.top / scale, bottom: texelBounds.bottom / scale };
  return { key, width, height, pixels: image.data, inkBounds };
}

/** Rasterize one glyph: canvas FontFace when it paints, else bundled 5×7. */
export function rasterizeBitmapGlyph(
  ch: string,
  style: RichTextStyle,
  stack = DEFAULT_TEXT2D_FONT_STACK,
  limits: BitmapAllocationLimits = defaultLimits,
  measurement?: BitmapGlyphMeasurement,
  scratch?: BitmapCanvasScratch,
  scale = 1,
  weight: BitmapInkWeight = "outline",
): BitmapGlyphCell {
  const measured = measurement ?? measureBitmapGlyph(ch, style, stack, scratch, scale);
  // The limits are the caller's, so a cached glyph passes them again.
  oneCell[0] = measured;
  fitGlyphCells(oneCell, limits);
  const drawing = glyphLook(style.size, style.outline, style, stack).key(weight, ch, scale);
  const cell = keptGlyph<BitmapGlyphCell>(drawing) ?? drawBitmapGlyph(ch, style, stack, limits, measured, scratch, scale, weight, drawing);
  if (cell.width > measured.width || cell.height > measured.height) {
    throw new BitmapAllocationLimitError("font metrics changed after allocation preflight.");
  }
  if (!cellIdentities.has(cell)) cellIdentities.set(cell, `${glyphGeneration}|${drawing}`);
  return cell;
}

/** The one cell `rasterizeBitmapGlyph` holds against the limits. */
const oneCell: GlyphSize[] = [];

function drawBitmapGlyph(ch: string, style: RichTextStyle, stack: string, limits: BitmapAllocationLimits, measured: BitmapGlyphMeasurement,
  scratch: BitmapCanvasScratch | undefined, scale: number, weight: BitmapInkWeight, drawing: string): BitmapGlyphCell {
  const key = bitmapGlyphKey(ch, style, stack);
  return rememberedGlyph(
    drawing,
    () => tryCanvasRasterize(ch, style, stack, key, limits, measured, scale, weight, scratch) ?? rasterizeSoftwareBitmapGlyph(ch, style, key),
    (drawn) => drawn.pixels.byteLength,
  );
}

/**
 * A pixel font's glyph at its native size: binary coverage (each texel fully drawn or empty) on a whole-pixel
 * baseline, so it stays sharp when its quad is a whole multiple of the cell. `originX` is the pen's column in the
 * cell and `advance` the font's own pen advance, both in native pixels; every cell of a font shares its height and
 * baseline row, so glyphs line up without per-glyph offsets.
 */
export type PixelGlyphCell = BitmapGlyphCell & { originX: number; advance: number };

/** Coverage (alpha) at or above this draws a pixel-font texel; anything less leaves it empty. */
export const PIXEL_FONT_COVERAGE_CUTOFF = 128;

/**
 * Draws `text` in a pixel font at its native size for the coverage its cutoff reads, the outline's own (`drawInk`):
 * thickened, an italic glyph would fill texels its outline covers little of.
 */
function drawPixelInk(
  ctx: CanvasRenderingContext2D, text: string, style: Pick<RichTextStyle, "bold" | "italic">, stack: string, pixelSize: number, x: number, y: number,
): void {
  ctx.font = cssFontForText2D({ bold: style.bold, italic: style.italic, size: pixelSize }, stack);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = "#fff";
  drawInk(ctx, style.bold, stack, "outline", () => ctx.fillText(text, x, y));
}

/** A pixel font's line box in native pixels: whole-pixel ascent and descent from the font's own metrics. */
function pixelLineMetrics(ctx: CanvasRenderingContext2D, pixelSize: number): { ascent: number; descent: number } {
  const reference = ctx.measureText("Hg");
  return {
    ascent: Math.ceil(reference.fontBoundingBoxAscent > 0 ? reference.fontBoundingBoxAscent : pixelSize * 0.8),
    descent: Math.ceil(reference.fontBoundingBoxDescent > 0 ? reference.fontBoundingBoxDescent : pixelSize * 0.2),
  };
}

/** Native-pixel metrics of one pixel-font glyph, before it is drawn. */
type PixelGlyphLayout = { width: number; height: number; originX: number; baseline: number; advance: number; outline: number };

/** The glyph cache key of a pixel-font glyph: its native size and colours, never its on-screen scale. */
export function pixelGlyphKey(ch: string, style: RichTextStyle, stack: string, pixelSize: number): string {
  return `px|${glyphLook(pixelSize, Math.max(0, Math.round(style.outline / pixelScaleOf(style, pixelSize))), style, stack).key("atlas", ch, 1)}`;
}

/** A span's whole-number scale of a pixel font: its size in multiples of the native size, at least 1. */
export const pixelScaleOf = (style: RichTextStyle, pixelSize: number): number => text2DPixelScaleOf(style, pixelSize);

function pixelGlyphLayout(ch: string, style: RichTextStyle, stack: string, pixelSize: number, scratch?: BitmapCanvasScratch): PixelGlyphLayout | null {
  const raw = measureRawPixelGlyph(stack, pixelSize, ch, style.bold, style.italic, scratch);
  const line = measureRawPixelLine(stack, pixelSize, style.bold, style.italic, scratch);
  return raw && line ? text2DPixelGlyphCell(raw, line, style, pixelSize) : null;
}

function pixelCanvas(ch: string, style: RichTextStyle, stack: string, pixelSize: number, scratch?: BitmapCanvasScratch) {
  const target = glyphCanvas(scratch);
  const layout = target ? pixelGlyphLayout(ch, style, stack, pixelSize, scratch) : null;
  return target && layout ? { ...target, layout } : null;
}

/** Measure a pixel-font glyph's cell at its native size; null without a 2D canvas. */
export function measurePixelGlyph(
  ch: string,
  style: RichTextStyle,
  stack: string,
  pixelSize: number,
  scratch?: BitmapCanvasScratch,
): (BitmapGlyphMeasurement & { originX: number; advance: number }) | null {
  const key = pixelGlyphKey(ch, style, stack, pixelSize);
  return rememberedGlyph(`measure|${key}`, () => {
    const target = pixelCanvas(ch, style, stack, pixelSize, scratch);
    if (!target) return null;
    const { width, height, originX, advance } = target.layout;
    return { key, width, height, layoutWidth: width, layoutHeight: height, originX, advance };
  });
}

/**
 * Draw a pixel-font glyph at its native size: the canvas's coverage is cut at half, so every texel is the fill
 * colour or empty, and an outline is the fill's square dilation by its whole-pixel width in the outline colour.
 * Null without a 2D canvas (the caller then draws the bundled 5×7 face).
 */
export function rasterizePixelGlyph(
  ch: string,
  style: RichTextStyle,
  stack: string,
  pixelSize: number,
  limits: BitmapAllocationLimits = defaultLimits,
  scratch?: BitmapCanvasScratch,
): PixelGlyphCell | null {
  const cell = rememberedGlyph(
    `cell|${pixelGlyphKey(ch, style, stack, pixelSize)}`,
    () => drawPixelGlyph(ch, style, stack, pixelSize, limits, scratch),
    (drawn) => drawn.pixels.byteLength,
  );
  // The limits are the caller's, so a cached glyph passes them again.
  if (cell) checkedCellBytes(cell.width, cell.height, limits);
  if (cell && !cellIdentities.has(cell)) cellIdentities.set(cell, `${glyphGeneration}|${cell.key}`);
  return cell;
}

function drawPixelGlyph(
  ch: string,
  style: RichTextStyle,
  stack: string,
  pixelSize: number,
  limits: BitmapAllocationLimits,
  scratch?: BitmapCanvasScratch,
): PixelGlyphCell | null {
  const target = pixelCanvas(ch, style, stack, pixelSize, scratch);
  if (!target) return null;
  const { canvas, ctx, layout } = target;
  const { width, height } = layout;
  checkedCellBytes(width, height, limits);
  canvas.width = width;
  canvas.height = height;
  ctx.clearRect(0, 0, width, height);
  drawPixelInk(ctx, ch, style, stack, pixelSize, layout.originX, layout.baseline);
  const coverage = ctx.getImageData(0, 0, width, height).data;
  const fill = new Uint8Array(width * height);
  for (let index = 0; index < fill.length; index++) fill[index] = coverage[index * 4 + 3]! >= PIXEL_FONT_COVERAGE_CUTOFF ? 1 : 0;
  const outline = layout.outline > 0 ? dilateSquare(fill, width, height, layout.outline) : null;
  const pixels = new Uint8ClampedArray(width * height * 4);
  let minY = height;
  let maxY = -1;
  for (let index = 0; index < fill.length; index++) {
    const color = fill[index] ? style.color : outline?.[index] ? style.outlineColor : null;
    if (!color) continue;
    pixels[index * 4] = channel(color, 0);
    pixels[index * 4 + 1] = channel(color, 1);
    pixels[index * 4 + 2] = channel(color, 2);
    pixels[index * 4 + 3] = 255;
    const row = Math.floor(index / width);
    minY = Math.min(minY, row);
    maxY = Math.max(maxY, row);
  }
  return {
    key: pixelGlyphKey(ch, style, stack, pixelSize),
    width,
    height,
    pixels,
    originX: layout.originX,
    advance: layout.advance,
    ...(maxY >= 0 ? { inkBounds: { top: height / 2 - minY, bottom: height / 2 - maxY - 1 } } : {}),
  };
}

/** A line of pixel-font text in native pixels: `alpha` holds one byte per texel, 255 drawn or 0 empty. */
export type PixelFontLine = { width: number; height: number; baseline: number; alpha: Uint8Array };

/**
 * Draw a line of pixel-font text as 2D Text draws its glyphs: at the native Pixel Size (regular weight and
 * style), on a whole-pixel alphabetic baseline, with coverage cut to drawn or empty. The Font editor's preview
 * shows it scaled by whole device pixels. Null without a 2D canvas; throws `BitmapAllocationLimitError` for a
 * line past `limits`.
 */
export function rasterizePixelFontLine(
  text: string,
  stack: string,
  pixelSize: number,
  limits: BitmapAllocationLimits = defaultLimits,
  scratch?: BitmapCanvasScratch,
): PixelFontLine | null {
  if (!(pixelSize > 0)) return null;
  const target = glyphCanvas(scratch);
  if (!target) return null;
  const { canvas, ctx } = target;
  ctx.font = cssFontForText2D({ bold: false, italic: false, size: pixelSize }, stack);
  const { ascent, descent } = pixelLineMetrics(ctx, pixelSize);
  const measured = ctx.measureText(text);
  const left = Math.max(0, Math.ceil(measured.actualBoundingBoxLeft || 0));
  const right = Math.max(Math.round(measured.width), Math.ceil(measured.actualBoundingBoxRight || 0));
  const width = Math.max(1, left + right);
  const height = Math.max(1, ascent + descent);
  checkedCellBytes(width, height, limits);
  canvas.width = width;
  canvas.height = height;
  ctx.clearRect(0, 0, width, height);
  drawPixelInk(ctx, text, { bold: false, italic: false }, stack, pixelSize, left, ascent);
  const coverage = ctx.getImageData(0, 0, width, height).data;
  const alpha = new Uint8Array(width * height);
  for (let index = 0; index < alpha.length; index++) alpha[index] = coverage[index * 4 + 3]! >= PIXEL_FONT_COVERAGE_CUTOFF ? 255 : 0;
  return { width, height, baseline: ascent, alpha };
}

/** A 2D Text's font: its CSS stack, and its Pixel Size when the Font is a pixel font (0 otherwise). */
export function resolveText2DFont(
  fontGuid: string | null,
  assets?: {
    fontCssStack?: string;
    fontCssStackByGuid?: ReadonlyMap<string, string>;
    fontPixelSize?: number;
    fontPixelSizeByGuid?: ReadonlyMap<string, number>;
  },
): { stack: string; pixelSize: number } {
  const named = fontGuid ? assets?.fontCssStackByGuid?.get(fontGuid) : undefined;
  const pixelSize = named?.trim() ? assets?.fontPixelSizeByGuid?.get(fontGuid!) ?? 0 : assets?.fontPixelSize ?? 0;
  return { stack: resolveText2DFontStack(fontGuid, assets), pixelSize: Number.isInteger(pixelSize) && pixelSize > 0 ? pixelSize : 0 };
}

export function resolveText2DFontStack(
  fontGuid: string | null,
  assets?: {
    fontCssStack?: string;
    fontCssStackByGuid?: ReadonlyMap<string, string>;
  },
): string {
  if (fontGuid) {
    const named = assets?.fontCssStackByGuid?.get(fontGuid);
    if (named && named.trim()) return named;
  }
  const fallback = assets?.fontCssStack?.trim();
  return fallback || DEFAULT_TEXT2D_FONT_STACK;
}

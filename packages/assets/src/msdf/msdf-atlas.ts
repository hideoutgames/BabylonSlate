/**
 * Native MSDF atlas generation for Font assets: reads a TrueType, OpenType, WOFF or WOFF2 font with fontkit (a
 * variable font at the Font's weight), builds each glyph's multi-channel signed distance field with the msdfgen port,
 * packs one atlas page and writes it as an msdf-bmfont JSON + RGB PNG pair, the pair an imported atlas is.
 *
 * Deterministic: the same font bytes and options give the same JSON and PNG bytes (glyphs in code point order, a
 * fixed shelf packing, edge colouring seed 0, a pure-JavaScript PNG encoder).
 */
import { create, registerFormat, type FontkitFont, type FontkitGlyph } from "fontkit/core";
import { TTFFont } from "fontkit/formats/TTFFont";
import { WOFFFont } from "fontkit/formats/WOFFFont";
import { WOFF2Font } from "fontkit/formats/WOFF2Font";
import {
  MsdfAtlasError,
  msdfCharsetCodePoints,
  normalizeMsdfAtlasOptions,
  type MsdfAtlasProgress,
  type MsdfAtlasRequest,
  type MsdfAtlasResult,
} from "./msdf-atlas-options";
import { fontKerningPairs } from "./msdf-kerning";
import { Contour, EdgeSegment, Shape, edgeColoringInkTrap, type Vec } from "./msdfgen-shape";
import { distanceToByte, generateGlyphMsdf, trueDistance, type MsdfTransform } from "./msdfgen-generate";
import { encodeRgbPng } from "./png-rgb";

let formatsRegistered = false;
function registerFormats(): void {
  if (formatsRegistered) return;
  formatsRegistered = true;
  registerFormat(TTFFont);
  registerFormat(WOFFFont);
  registerFormat(WOFF2Font);
}

/** msdf-atlas-gen's default corner angle threshold (radians) and miter limit. */
const ANGLE_THRESHOLD = 3;
const MITER_LIMIT = 1;

function loadFont(bytes: Uint8Array): FontkitFont {
  registerFormats();
  let font: FontkitFont;
  try {
    font = create(bytes);
  } catch (error) {
    throw new MsdfAtlasError("unreadableFont", `The font could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof font.glyphForCodePoint !== "function") {
    throw new MsdfAtlasError("unreadableFont", "Font collections are not supported: import one font of the collection.");
  }
  return font;
}

/**
 * Reads font bytes and instances a variable font at the Font asset's weight (its `wght` axis, clamped) and, for an
 * italic Font, `ital` 1. Other axes stay at their defaults. Returns the instance, the font as read (whose character
 * map the instance shares) and the axis values used.
 */
export function openMsdfFont(bytes: Uint8Array, weight: number, italic: boolean): { font: FontkitFont; base: FontkitFont; instance: Record<string, number> } {
  const base = loadFont(bytes);
  return { base, ...instanceFont(base, weight, italic) };
}

function instanceFont(font: FontkitFont, weight: number, italic: boolean): { font: FontkitFont; instance: Record<string, number> } {
  const axes = font.variationAxes;
  const settings: Record<string, number> = {};
  if (axes.wght) settings.wght = Math.min(axes.wght.max, Math.max(axes.wght.min, weight));
  if (axes.ital && italic) settings.ital = Math.min(axes.ital.max, Math.max(axes.ital.min, 1));
  if (Object.keys(settings).length === 0) return { font, instance: {} };
  return { font: font.getVariation(settings), instance: settings };
}

/** A glyph's outline as an msdfgen shape in em units, closed the way FreeType decomposes outlines. */
export function glyphShape(glyph: FontkitGlyph, unitsPerEm: number): Shape {
  const shape = new Shape();
  let contour: Contour | null = null;
  let start: Vec = { x: 0, y: 0 };
  let position: Vec = { x: 0, y: 0 };
  const point = (x: number, y: number): Vec => ({ x: x / unitsPerEm, y: y / unitsPerEm });
  const same = (a: Vec, b: Vec) => a.x === b.x && a.y === b.y;
  const close = () => {
    if (contour && !same(position, start)) contour.edges.push(EdgeSegment.create([position, start]));
    position = start;
  };
  for (const { command, args } of glyph.path.commands) {
    if (command === "moveTo") {
      close();
      if (!contour || contour.edges.length > 0) {
        contour = new Contour();
        shape.contours.push(contour);
      }
      start = position = point(args[0]!, args[1]!);
    } else if (!contour) {
      continue;
    } else if (command === "lineTo") {
      const end = point(args[0]!, args[1]!);
      if (!same(end, position)) contour.edges.push(EdgeSegment.create([position, end]));
      position = end;
    } else if (command === "quadraticCurveTo") {
      const end = point(args[2]!, args[3]!);
      if (!same(end, position)) contour.edges.push(EdgeSegment.create([position, point(args[0]!, args[1]!), end]));
      position = end;
    } else if (command === "bezierCurveTo") {
      const c1 = point(args[0]!, args[1]!), c2 = point(args[2]!, args[3]!), end = point(args[4]!, args[5]!);
      const crossesEnd = (c1.x - end.x) * (c2.y - end.y) - (c1.y - end.y) * (c2.x - end.x);
      if (!same(end, position) || crossesEnd) contour.edges.push(EdgeSegment.create([position, c1, c2, end]));
      position = end;
    } else if (command === "closePath") {
      close();
    }
  }
  close();
  if (shape.contours.length > 0 && shape.contours[shape.contours.length - 1]!.edges.length === 0) shape.contours.pop();
  return shape;
}

/** A glyph ready to draw: its coloured shape, its box in atlas pixels and where the box sits about the pen. */
type PreparedGlyph = {
  codePoint: number;
  advance: number;
  shape: Shape | null;
  transform: MsdfTransform;
  width: number;
  height: number;
  /** The box's left and top edges in pixels from the pen and the baseline (y up). */
  left: number;
  top: number;
  x: number;
  y: number;
};

/** msdf-atlas-gen's glyph preparation and box (`GlyphGeometry::load`, `wrapBox` with the origin pixel-aligned). */
function prepareGlyph(codePoint: number, glyph: FontkitGlyph, unitsPerEm: number, glyphSize: number, distanceRange: number): PreparedGlyph {
  const advance = glyph.advanceWidth * glyphSize / unitsPerEm;
  const empty: PreparedGlyph = { codePoint, advance, shape: null, transform: { scale: glyphSize, translateX: 0, translateY: 0, range: 1 }, width: 0, height: 0, left: 0, top: 0, x: 0, y: 0 };
  const shape = glyphShape(glyph, unitsPerEm);
  if (shape.contours.length === 0) return empty;
  shape.normalize();
  const bounds = shape.bounds();
  if (!(bounds.l < bounds.r && bounds.b < bounds.t)) return empty;
  // A shape wound the wrong way reads as inside from far away: reverse it.
  if (trueDistance(shape, bounds.l - (bounds.r - bounds.l) - 1, bounds.b - (bounds.t - bounds.b) - 1) > 0) {
    for (const contour of shape.contours) contour.reverse();
  }
  edgeColoringInkTrap(shape, ANGLE_THRESHOLD, 0);
  const scale = glyphSize;
  const range = distanceRange / scale;
  const box = { l: bounds.l - range / 2, b: bounds.b - range / 2, r: bounds.r + range / 2, t: bounds.t + range / 2 };
  shape.boundMiters(box, range / 2, MITER_LIMIT, 1);
  const sl = Math.floor(scale * box.l - 0.5), sr = Math.ceil(scale * box.r + 0.5);
  const sb = Math.floor(scale * box.b - 0.5), st = Math.ceil(scale * box.t + 0.5);
  return {
    codePoint, advance, shape,
    transform: { scale, translateX: -sl / scale, translateY: -sb / scale, range },
    width: sr - sl, height: st - sb, left: sl, top: st, x: 0, y: 0,
  };
}

/**
 * Shelf packing, tallest first: places every box with `padding` empty pixels around it in the narrowest power-of-two
 * width (at least as wide as the result is tall) up to `maxSize`, then trims the height to the rows used, rounded up
 * to a multiple of 4 (texture block rows). Returns its size, or null when none fits.
 */
function packGlyphs(glyphs: PreparedGlyph[], padding: number, maxSize: number): { width: number; height: number } | null {
  const boxes = glyphs.filter((glyph) => glyph.width > 0).sort((a, b) => b.height - a.height || b.width - a.width || a.codePoint - b.codePoint);
  const tryPack = (width: number, height: number): boolean => {
    let x = padding, y = padding, shelf = 0;
    for (const glyph of boxes) {
      if (glyph.width + 2 * padding > width) return false;
      if (x + glyph.width + padding > width) {
        x = padding;
        y += shelf + padding;
        shelf = 0;
      }
      if (y + glyph.height + padding > height) return false;
      glyph.x = x;
      glyph.y = y;
      x += glyph.width + padding;
      shelf = Math.max(shelf, glyph.height);
    }
    return true;
  };
  const used = (width: number) => {
    const bottom = boxes.reduce((max, glyph) => Math.max(max, glyph.y + glyph.height), 0) + padding;
    return { width, height: Math.min(width, Math.max(4, Math.ceil(bottom / 4) * 4)) };
  };
  for (let size = 32; size <= maxSize; size *= 2) {
    if (tryPack(size, size)) return used(size);
  }
  return null;
}

const round4 = (value: number) => Math.round(value * 10000) / 10000 + 0;

function aborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException("MSDF atlas generation was cancelled.", "AbortError");
}

/**
 * Generates a Font's MSDF atlas: msdf-bmfont JSON (`info.size` the glyph size, `common` the line metrics and atlas
 * size, `chars` with each glyph's cell, `kernings`, `distanceField`) and its RGB PNG page. Throws `MsdfAtlasError`
 * for an unreadable font, no glyphs, or glyphs that do not fit `maxAtlasSize`; an aborted `signal` throws its reason.
 */
export function generateMsdfAtlas(
  fontBytes: Uint8Array,
  request: MsdfAtlasRequest,
  context: { signal?: AbortSignal; onProgress?: (progress: MsdfAtlasProgress) => void } = {},
): MsdfAtlasResult {
  const { signal, onProgress } = context;
  const options = normalizeMsdfAtlasOptions(request);
  aborted(signal);
  const { font, base, instance } = openMsdfFont(fontBytes, request.weight, request.italic);
  const unitsPerEm = font.unitsPerEm;
  const { requested, available } = msdfCharsetCodePoints(options, base.characterSet);
  const missing = requested.filter((codePoint) => !base.hasGlyphForCodePoint(codePoint));
  const codePoints = [...new Set([...requested.filter((codePoint) => base.hasGlyphForCodePoint(codePoint)), ...available])].sort((a, b) => a - b);
  if (codePoints.length === 0) {
    throw new MsdfAtlasError("noGlyphs", "The font has none of the chosen characters.");
  }
  const { glyphSize, distanceRange, padding, maxAtlasSize } = options;
  const glyphs = codePoints.map((codePoint) => prepareGlyph(codePoint, font.glyphForCodePoint(codePoint), unitsPerEm, glyphSize, distanceRange));
  const size = packGlyphs(glyphs, padding, maxAtlasSize);
  if (!size) {
    throw new MsdfAtlasError(
      "atlasFull",
      `${codePoints.length} glyphs at ${glyphSize} px do not fit a ${maxAtlasSize} × ${maxAtlasSize} atlas. Choose fewer characters, a smaller Glyph Size or a larger Maximum Atlas Size.`,
    );
  }
  const rgb = new Uint8Array(size.width * size.height * 3);
  const drawn = glyphs.filter((glyph) => glyph.shape);
  drawn.forEach((glyph, index) => {
    aborted(signal);
    const field = generateGlyphMsdf(glyph.shape!, glyph.transform, glyph.width, glyph.height);
    // The field's row 0 is its bottom; the atlas's is its top.
    for (let row = 0; row < glyph.height; row += 1) {
      const target = ((glyph.y + glyph.height - 1 - row) * size.width + glyph.x) * 3;
      const source = row * glyph.width * 3;
      for (let i = 0; i < glyph.width * 3; i += 1) rgb[target + i] = distanceToByte(field.pixels[source + i]!);
    }
    onProgress?.({ phase: "glyphs", completed: index + 1, total: drawn.length });
  });
  aborted(signal);
  onProgress?.({ phase: "encoding", completed: 0, total: 1 });
  const pxPerUnit = glyphSize / unitsPerEm;
  const baseline = font.ascent * pxPerUnit;
  const kernings = fontKerningPairs(font, codePoints).map((pair) => ({ first: pair.first, second: pair.second, amount: round4(pair.amount * pxPerUnit) }));
  const json = {
    pages: [request.pageName],
    chars: glyphs.map((glyph) => ({
      id: glyph.codePoint,
      index: font.glyphForCodePoint(glyph.codePoint).id,
      char: String.fromCodePoint(glyph.codePoint),
      width: glyph.width,
      height: glyph.height,
      xoffset: glyph.width ? glyph.left : 0,
      yoffset: glyph.width ? round4(baseline - glyph.top) : 0,
      xadvance: round4(glyph.advance),
      chnl: 15,
      x: glyph.x,
      y: glyph.y,
      page: 0,
    })),
    info: {
      face: base.familyName ?? "",
      size: glyphSize,
      bold: 0,
      italic: request.italic ? 1 : 0,
      charset: codePoints.map((codePoint) => String.fromCodePoint(codePoint)),
      unicode: 1,
      stretchH: 100,
      smooth: 1,
      aa: 1,
      padding: [0, 0, 0, 0],
      spacing: [padding, padding],
    },
    common: {
      lineHeight: round4((font.ascent - font.descent) * pxPerUnit),
      base: round4(baseline),
      scaleW: size.width,
      scaleH: size.height,
      pages: 1,
      packed: 0,
      alphaChnl: 0,
      redChnl: 0,
      greenChnl: 0,
      blueChnl: 0,
    },
    distanceField: { fieldType: "msdf", distanceRange },
    kernings,
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json)) as Uint8Array<ArrayBuffer>;
  const png = encodeRgbPng(size.width, size.height, rgb);
  onProgress?.({ phase: "encoding", completed: 1, total: 1 });
  return {
    json: jsonBytes,
    png,
    report: {
      glyphCount: glyphs.length,
      missing: missing.map((codePoint) => String.fromCodePoint(codePoint)),
      kerningPairs: kernings.length,
      width: size.width,
      height: size.height,
      instance,
    },
  };
}

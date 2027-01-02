import { text2DCharacters, text2DFormattedText } from "./text2d-appear";
import { parseText2DProperties, text2DEffectiveFontGuid, type Text2DAlignment, type Text2DOverflowPolicy, type Text2DProperties, type Text2DVerticalAlignment } from "./text2d";
import type { RichTextEffects, RichTextStyle } from "./rich-text";

export type GlyphSource = "bitmap" | "msdf";

export type GlyphMetrics = {
  width: number;
  height: number;
  bearingX: number;
  bearingY: number;
  advance: number;
  source: GlyphSource;
  /** Visible glyph bounds relative to the quad center, in world-space Y. */
  inkBounds?: { top: number; bottom: number };
  uvs?: { u0: number; v0: number; u1: number; v1: number };
  /** The glyph's line box height when its quad is not that box (an MSDF glyph's quad is its atlas cell); `height` otherwise. */
  lineHeight?: number;
  /** The baseline's height above the quad's centre (negative below it), where italic shears about; absent for a bitmap cell. */
  baseline?: number;
  /** How far the quad reaches past the glyph's cell on the left and on the right, for ink that leans out of it (`text2DItalicOverhang`). */
  overhang?: number;
  /** Its box along the line is its advance from the pen, not its quad (a padded cell or an atlas cell): underlines run under that. */
  penBox?: boolean;
};

export type GlyphMetricsProvider = {
  measureGlyph(ch: string, style: RichTextStyle): GlyphMetrics;
  measureImage(guid: string, sizePx: number): { width: number; height: number };
};

export type Text2DLayoutItem = {
  kind: "glyph" | "image" | "underline";
  ch?: string;
  guid?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  style: RichTextStyle;
  effects: RichTextEffects;
  source: GlyphSource;
  index: number;
  hoverPhase: number;
  rotatePhase: number;
  uvs?: GlyphMetrics["uvs"];
  /** The line it lies on, top first (`Text2DLayout.lines`). */
  line: number;
  /** A glyph's or image's pen position before it, on the layout's x axis (a caret before it stands there), and how far the pen moves over it; 0 for an underline. */
  penX: number;
  advance: number;
  /** A glyph's or image's pen position after it, from its line's start; 0 for an underline. */
  advanceEnd: number;
  /** The glyph's line box height (`GlyphMetrics.lineHeight`): the same for a glyph in either renderer, so effects scale by it. */
  lineHeight: number;
  /** The baseline's height above the quad's centre, for an MSDF glyph (`GlyphMetrics.baseline`). */
  baseline?: number;
};

export type Text2DLayoutLine = { width: number; height: number };

export type Text2DLayout = {
  items: Text2DLayoutItem[];
  width: number;
  height: number;
  /** Each line's width (the sum of its advances) and height, top first. */
  lines: Text2DLayoutLine[];
  /** What placed the lines, so part of the text can be placed the same way (`text2DRevealedLineShift`). */
  alignment: Text2DAlignment;
  verticalAlignment: Text2DVerticalAlignment;
  /** Wrap width in world units; 0 when the text does not wrap. */
  wrapWidth: number;
  /** Wrap height in world units; 0 when the block's frame is its own lines' height. */
  wrapHeight: number;
  /** Reveal characters and the seconds of `[pause]` around them, as `text2DFormattedText` gives them. */
  revealCount: number;
  pauses: Float64Array | null;
};

export type LayoutText2DInput = {
  text: string;
  rich: boolean;
  size: number;
  color: [number, number, number];
  alignment: Text2DAlignment;
  verticalAlignment?: Text2DVerticalAlignment;
  /** The text box's width in pixels, where lines also break unless `lineWrap` says otherwise; 0 for none. */
  wrapWidth: number;
  wrapHeight?: number;
  /** Where lines break, pixels (0 never), when not at `wrapWidth`; null or absent breaks them at `wrapWidth`. */
  lineWrap?: number | null;
  /** What lines the box cannot hold do (`Text2DOverflowPolicy`); only Ellipsis changes the layout. Default Overflow. */
  overflowPolicy?: Text2DOverflowPolicy;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  outline: number;
  outlineColor: [number, number, number];
  /** Reveal underlines with their formatted character rather than the entire run. */
  separateUnderlines?: boolean;
  metrics: GlyphMetricsProvider;
};

type Pending = {
  kind: "glyph" | "image";
  ch?: string;
  guid?: string;
  width: number;
  height: number;
  advance: number;
  bearingX: number;
  bearingY: number;
  style: RichTextStyle;
  effects: RichTextEffects;
  source: GlyphSource;
  inkBounds?: GlyphMetrics["inkBounds"];
  uvs?: GlyphMetrics["uvs"];
  lineHeight?: number;
  baseline?: number;
  overhang?: number;
  penBox?: boolean;
  index: number;
};


function emptyEffects(): RichTextEffects {
  return {
    shake: 0,
    waveSpeed: 0,
    waveIntensity: 0,
    hover: 0,
    rotate: 0,
  };
}

function hoverPhaseFor(index: number): number {
  return (index * 1.6180339887 + 0.37) % (Math.PI * 2);
}

function rotatePhaseFor(index: number): number {
  return (index * 2.3999632297 + 1.1) % (Math.PI * 2);
}

function formattedFrom(input: LayoutText2DInput) {
  const defaults: RichTextStyle = {
    bold: input.bold,
    italic: input.italic,
    underline: input.underline,
    color: [...input.color] as [number, number, number],
    size: input.size,
    outline: input.outline,
    outlineColor: [...input.outlineColor] as [number, number, number],
  };
  return text2DFormattedText(input.text, defaults, { rich: input.rich });
}

/**
 * Where a line starts, from the text's origin: lines align inside a box centred on the origin, the wrap width or,
 * unwrapped, the widest line (`blockWidth`), so the glyph block always fills the rectangle layout gives the text.
 */
function lineShiftX(
  alignment: Text2DAlignment,
  lineWidth: number,
  wrapWorld: number,
  blockWidth: number,
): number {
  const box = wrapWorld > 0 ? wrapWorld : blockWidth;
  if (alignment === "left") return -box / 2;
  if (alignment === "right") return box / 2 - lineWidth;
  return -lineWidth / 2;
}

/** A line's width, the sum of its advances, and its height, its tallest line box. */
function lineWidthOf(line: readonly Pending[]): number {
  let width = 0;
  for (let index = 0; index < line.length; index += 1) width += line[index]!.advance;
  return width;
}

function lineHeightOf(line: readonly Pending[]): number {
  let height = 0;
  for (let index = 0; index < line.length; index += 1) height = Math.max(height, line[index]!.lineHeight ?? line[index]!.height);
  return height;
}

function flushLine(
  line: Pending[],
  cursorY: number,
  alignment: Text2DAlignment,
  wrapWorld: number,
  blockWidth: number,
  items: Text2DLayoutItem[],
  separateUnderlines = false,
  lineIndex = 0,
): void {
  if (line.length === 0) return;
  const lineWidth = lineWidthOf(line), lineHeight = lineHeightOf(line);
  let inkTop = -Infinity;
  let inkBottom = Infinity;
  for (let index = 0; index < line.length; index += 1) {
    const entry = line[index]!;
    if (entry.kind !== "glyph" || !entry.ch?.trim()) continue;
    inkTop = Math.max(inkTop, entry.bearingY + (entry.inkBounds?.top ?? entry.height / 2));
    inkBottom = Math.min(inkBottom, entry.bearingY + (entry.inkBounds?.bottom ?? -entry.height / 2));
  }
  const imageCenterY = Number.isFinite(inkTop) ? (inkTop + inkBottom) / 2 : 0;
  const shift = lineShiftX(alignment, lineWidth, wrapWorld, blockWidth);
  let cursorX = shift;
  let pen = 0;
  for (let index = 0; index < line.length; index += 1) {
    const entry = line[index]!;
    const x = cursorX + entry.bearingX + entry.width / 2;
    const y = cursorY + (entry.kind === "image" ? imageCenterY : entry.bearingY);
    const item: Text2DLayoutItem = {
      kind: entry.kind,
      ch: entry.ch,
      guid: entry.guid,
      x,
      y,
      width: entry.width,
      height: entry.height,
      style: entry.style,
      effects: entry.effects,
      source: entry.source,
      index: entry.index,
      hoverPhase: hoverPhaseFor(entry.index),
      rotatePhase: rotatePhaseFor(entry.index),
      uvs: entry.uvs,
      line: lineIndex,
      penX: cursorX,
      advance: entry.advance,
      // Summed as `lineWidth` is, so the last item's end is the line's width exactly.
      advanceEnd: pen += entry.advance,
      lineHeight: entry.lineHeight ?? entry.height,
    };
    if (entry.baseline !== undefined) item.baseline = entry.baseline;
    items.push(item);
    cursorX += entry.advance;
  }
  const underlineThickness = Math.max(lineHeight * 0.06, 0.004);
  const underlineY = cursorY - lineHeight / 2;
  let runStart: number | null = null;
  let runEnd = 0;
  let runStyle = line[0]!.style;
  let runIndex = line[0]!.index;
  const flushUnderline = () => {
    if (runStart === null) return;
    items.push({
      kind: "underline",
      x: (runStart + runEnd) / 2,
      y: underlineY,
      width: Math.max(runEnd - runStart, 0.001),
      height: underlineThickness,
      style: runStyle,
      effects: emptyEffects(),
      source: "bitmap",
      index: runIndex,
      hoverPhase: 0,
      rotatePhase: 0,
      line: lineIndex,
      penX: 0,
      advance: 0,
      advanceEnd: 0,
      lineHeight: underlineThickness,
    });
    runStart = null;
  };
  cursorX = shift;
  // A glyph's box along the line: its quad less an italic quad's overhang, or for a glyph whose quad is a padded cell or
  // an atlas cell (`penBox`) its advance from the pen, so underlines run the same under either renderer.
  const boxBearing = (entry: Pending) => entry.penBox ? 0 : entry.bearingX + (entry.overhang ?? 0);
  const boxWidth = (entry: Pending) => entry.penBox ? entry.advance : entry.width - (entry.overhang ?? 0) * 2;
  for (let index = 0; index < line.length; index++) {
    const entry = line[index]!;
    const left = cursorX + boxBearing(entry);
    const right = left + boxWidth(entry);
    if (entry.style.underline) {
      if (runStart === null) {
        runStart = left;
        runStyle = entry.style;
        runIndex = entry.index;
      }
      const next = line[index + 1];
      runEnd = separateUnderlines && next?.style.underline
        ? cursorX + entry.advance + boxBearing(next)
        : right;
      if (separateUnderlines) flushUnderline();
    } else {
      flushUnderline();
    }
    cursorX += entry.advance;
  }
  flushUnderline();
}

/** How far past its wrap width a line may run before it breaks: a layout given a width equal to its own lines' (a Fill cell around natural text) never breaks over rounding. */
const WRAP_TOLERANCE = 1e-6;

/** Whitespace a line may wrap at (a no-break space, figure space or narrow no-break space never breaks). */
const BREAK_SPACE = /^[ \t\u1680\u2000-\u2006\u2008-\u200a\u205f\u3000]$/;
const isBreakSpace = (entry: Pending) => entry.kind === "glyph" && !!entry.ch && BREAK_SPACE.test(entry.ch);

/**
 * Where a line that `next` would run past its wrap width breaks, as Unreal's Text Block wraps: at its last break
 * opportunity, a run of whitespace (consumed: it ends neither line) or either side of an inline image (its own unit).
 * `end` is how much of `line` stays, `next` where the carried word starts; null when the line has no opportunity (one
 * word wider than the wrap width), so it breaks before `next` glyph by glyph. Spans and style changes are no
 * opportunity. The one wrap rule every host lays text out with (`layoutText2D`).
 */
function wrapBreak(line: readonly Pending[], next: Pending): { end: number; next: number } | null {
  if (next.kind === "image") {
    let end = line.length;
    while (end > 0 && isBreakSpace(line[end - 1]!)) end--;
    return end > 0 ? { end, next: line.length } : null;
  }
  for (let index = line.length - 1; index >= 0; index--) {
    const entry = line[index]!;
    if (entry.kind === "image") return { end: index + 1, next: index + 1 };
    if (!isBreakSpace(entry)) continue;
    let start = index;
    while (start > 0 && isBreakSpace(line[start - 1]!)) start--;
    if (start === 0) return null;
    return { end: start, next: index + 1 };
  }
  return null;
}

/** The character an Ellipsis text ends a cut line with. */
export const TEXT2D_ELLIPSIS = "\u2026";

/**
 * Overflow Policy Ellipsis, in place on the broken lines (`layoutText2D`), as UMG's Text Block does it: the box is the
 * wrap width (else the widest line) by the wrap height (else the lines' height). When the lines are taller than the
 * box, the lines that fit stay (at least the first), the rest are dropped and the last kept one ends with "…"; a line
 * wider than the box is cut at a glyph (an inline image is one) so its kept part and "…" fit, trailing breaking
 * whitespace dropped. The "…" is measured like any glyph, in the style, effects and reveal index of the last glyph or
 * image kept before it (so a reveal shows it when that one starts); a line with nothing kept shows "…" alone. Returns
 * the box width.
 */
function ellipsizeLines(lines: Array<{ pending: Pending[]; width: number; height: number }>, wrapWorld: number, wrapHeightWorld: number, metrics: GlyphMetricsProvider): number {
  const boxWidth = wrapWorld > 0 ? wrapWorld : Math.max(0, ...lines.map((entry) => entry.width));
  const marked = new Set<number>();
  if (wrapHeightWorld > 0) {
    let used = 0, kept = 0;
    for (const entry of lines) {
      if (kept > 0 && used + entry.height > wrapHeightWorld + WRAP_TOLERANCE) break;
      used += entry.height;
      kept++;
    }
    if (kept < lines.length) {
      lines.length = kept;
      marked.add(kept - 1);
    }
  }
  lines.forEach((entry, index) => {
    if (!marked.has(index) && entry.width <= boxWidth + WRAP_TOLERANCE) return;
    const first = entry.pending[0];
    for (let end = entry.pending.length; end >= 0; end--) {
      let keep = end;
      while (keep > 0 && isBreakSpace(entry.pending[keep - 1]!)) keep--;
      const last = entry.pending[keep - 1] ?? first;
      const style = last?.style;
      if (!style || !last) return;
      const glyph = metrics.measureGlyph(TEXT2D_ELLIPSIS, style);
      let width = glyph.advance;
      for (let at = 0; at < keep; at++) width += entry.pending[at]!.advance;
      if (end > 0 && width > boxWidth + WRAP_TOLERANCE) continue;
      const ellipsis: Pending = {
        kind: "glyph", ch: TEXT2D_ELLIPSIS, width: glyph.width, height: glyph.height, advance: glyph.advance, bearingX: glyph.bearingX,
        bearingY: glyph.bearingY, style, effects: last.effects, source: glyph.source, inkBounds: glyph.inkBounds, uvs: glyph.uvs,
        lineHeight: glyph.lineHeight, baseline: glyph.baseline, overhang: glyph.overhang, penBox: glyph.penBox, index: last.index,
      };
      entry.pending = [...entry.pending.slice(0, keep), ellipsis];
      entry.width = width;
      entry.height = Math.max(entry.height, glyph.lineHeight ?? glyph.height);
      return;
    }
  });
  return boxWidth;
}

/** Layout glyph/image quads in layer units (design pixels). */
export function layoutText2D(input: LayoutText2DInput): Text2DLayout {
  const wrapWorld = input.wrapWidth > 0 ? input.wrapWidth : 0;
  const lineWrap = input.lineWrap;
  const breakWorld = lineWrap === undefined || lineWrap === null ? wrapWorld : lineWrap > 0 ? lineWrap : 0;
  const wrapHeightWorld = input.wrapHeight && input.wrapHeight > 0 ? input.wrapHeight : 0;
  const vertical = input.verticalAlignment ?? "center";
  const items: Text2DLayoutItem[] = [];
  const lines: Array<{ pending: Pending[]; width: number; height: number }> = [];
  let line: Pending[] = [];
  let lineAdvance = 0;
  const defaultLineHeight = input.size;

  const breakLine = () => {
    lines.push({ pending: line, width: lineWidthOf(line), height: lineHeightOf(line) || defaultLineHeight });
    line = [];
    lineAdvance = 0;
  };

  /** Whitespace after a wrap break: consumed until the next word, so it starts no line. */
  let skipSpaces = false;
  const pushPending = (entry: Pending): void => {
    if (skipSpaces) {
      if (isBreakSpace(entry)) return;
      skipSpaces = false;
    }
    if (breakWorld > 0 && lineAdvance > 0 && lineAdvance + entry.advance > breakWorld + WRAP_TOLERANCE) {
      if (isBreakSpace(entry)) {
        // A space past the edge ends the line where its word ended, and is consumed with the spaces after it.
        let end = line.length;
        while (end > 0 && isBreakSpace(line[end - 1]!)) end--;
        line = line.slice(0, end);
        breakLine();
        skipSpaces = true;
        return;
      }
      const at = wrapBreak(line, entry);
      if (!at) breakLine();
      else {
        const carried = line.slice(at.next);
        line = line.slice(0, at.end);
        breakLine();
        // The carried word fit on the line it leaves, so it fits here; `entry` may still need its own break.
        for (const item of carried) { line.push(item); lineAdvance += item.advance; }
        pushPending(entry);
        return;
      }
    }
    line.push(entry);
    lineAdvance += entry.advance;
  };

  const formatted = formattedFrom(input);
  for (let at = 0; at < formatted.units.length; at += 1) {
    const span = formatted.units[at]!;
    if (span.kind === "lineBreak") {
      breakLine();
      skipSpaces = false;
      continue;
    }
    if (span.kind === "image") {
      const size = span.size > 0 ? span.size : input.size;
      const measured = input.metrics.measureImage(span.guid, size);
      pushPending({
        kind: "image",
        guid: span.guid,
        width: measured.width,
        height: measured.height,
        advance: measured.width,
        bearingX: 0,
        bearingY: 0,
        style: span.style,
        effects: span.effects,
        source: "bitmap",
        index: span.index,
      });
      continue;
    }
    const metrics = input.metrics.measureGlyph(span.ch, span.style);
    pushPending({
      kind: "glyph",
      ch: span.ch,
      width: metrics.width,
      height: metrics.height,
      advance: metrics.advance,
      bearingX: metrics.bearingX,
      bearingY: metrics.bearingY,
      style: span.style,
      effects: span.effects,
      source: metrics.source,
      inkBounds: metrics.inkBounds,
      uvs: metrics.uvs,
      lineHeight: metrics.lineHeight,
      baseline: metrics.baseline,
      overhang: metrics.overhang,
      penBox: metrics.penBox,
      index: span.index,
    });
  }
  if (line.length > 0 || lines.length === 0) breakLine();

  // An unwrapped text's box is its widest line: lines truncated by Ellipsis keep aligning in it.
  let blockWidth: number | null = null;
  if (input.overflowPolicy === "ellipsis") {
    const box = ellipsizeLines(lines, wrapWorld, wrapHeightWorld, input.metrics);
    if (wrapWorld <= 0) blockWidth = box;
  }
  const totalHeight = lines.reduce((sum, entry) => sum + entry.height, 0);
  const totalWidth = blockWidth ?? Math.max(0, ...lines.map((entry) => entry.width));
  const frameHeight = wrapHeightWorld > 0 ? wrapHeightWorld : totalHeight;
  let cursorY =
    vertical === "top"
      ? frameHeight / 2
      : vertical === "bottom"
        ? -frameHeight / 2 + totalHeight
        : totalHeight / 2;
  lines.forEach((row, lineIndex) => {
    cursorY -= row.height / 2;
    flushLine(row.pending, cursorY, input.alignment, wrapWorld, totalWidth, items, input.separateUnderlines, lineIndex);
    cursorY -= row.height / 2;
  });
  return {
    items, width: totalWidth, height: totalHeight,
    lines: lines.map(({ width, height }) => ({ width, height })),
    alignment: input.alignment, verticalAlignment: vertical, wrapWidth: wrapWorld, wrapHeight: wrapHeightWorld,
    revealCount: formatted.count, pauses: formatted.pauses,
  };
}

/**
 * How far line `line` moves sideways when it is laid out from its first `revealedWidth` of advance instead of its
 * whole width, as `layoutText2D` aligns lines; 0 at its whole width. A reveal never lays a prefix out: it reads the
 * whole text's layout, whose lines break between words (`wrapBreak`), so a word that is still typing out already sits
 * on the line it ends on, and only the lines' alignment moves. An unwrapped
 * text aligns its lines in its revealed block (`revealedBlockWidth`, the widest revealed line: the width layout gives
 * it, `text2DRevealedExtent`), so the revealed glyphs fill the box layout sizes from them.
 */
export function text2DRevealedLineShift(layout: Text2DLayout, line: number, revealedWidth: number, revealedBlockWidth = layout.width): number {
  const entry = layout.lines[line];
  if (!entry) return 0;
  return lineShiftX(layout.alignment, revealedWidth, layout.wrapWidth, revealedBlockWidth) - lineShiftX(layout.alignment, entry.width, layout.wrapWidth, layout.width);
}

/**
 * How far every line moves up or down when only the first `presentLines` lines are laid out, as `layoutText2D`
 * places the block in its frame: with a Wrap Height, top-aligned text stays, centred text grows from the middle and
 * bottom-aligned text from the bottom; without one the frame is the present lines' height (the height layout gives
 * the text), centred on the origin whatever the alignment. 0 with every line present.
 */
export function text2DRevealedBlockShift(layout: Text2DLayout, presentLines: number): number {
  let present = 0;
  for (let line = 0; line < Math.min(presentLines, layout.lines.length); line++) present += layout.lines[line]!.height;
  const missing = present - layout.height;
  if (missing === 0) return 0;
  if (!(layout.wrapHeight > 0)) return missing / 2;
  if (layout.verticalAlignment === "top") return 0;
  return layout.verticalAlignment === "bottom" ? missing : missing / 2;
}

export function layoutText2DFromProperties(
  properties: unknown,
  options: {
    rich: boolean;
    metrics: GlyphMetricsProvider;
  },
): { parsed: Text2DProperties; layout: Text2DLayout } {
  const parsed = parseText2DProperties(properties, { rich: options.rich });
  return {
    parsed,
    layout: layoutText2D({
      text: parsed.text,
      rich: options.rich,
      size: parsed.size,
      color: parsed.color,
      alignment: parsed.alignment,
      verticalAlignment: parsed.verticalAlignment,
      wrapWidth: parsed.wrapWidth,
      wrapHeight: parsed.wrapHeight,
      lineWrap: parsed.layoutLineWrap,
      overflowPolicy: parsed.overflowPolicy,
      bold: parsed.bold,
      italic: parsed.italic,
      underline: parsed.underline,
      outline: parsed.outline,
      outlineColor: parsed.outlineColor,
      separateUnderlines: options.rich && parsed.appearModes.length > 0,
      metrics: options.metrics,
    }),
  };
}

/*
 * Glyph metrics shared by every host. A host measures raw glyphs from its fonts (`Text2DFontSource`); the cells and
 * advances below are computed from those numbers alone, so the renderer, the editor's layout and Play's layout in the
 * game worker (from the `Text2DFontMetricsTable` the host measured at load) lay text out identically.
 */

/** The size, in pixels, bitmap glyphs are measured at; a glyph's cell at any size is scaled from it. */
export const TEXT2D_REFERENCE_SIZE = 100;
/** The bundled 5 × 7 face a bitmap glyph falls back to when no font can paint it. */
export const TEXT2D_SOFTWARE_COLUMNS = 5;
export const TEXT2D_SOFTWARE_ROWS = 7;

/**
 * One glyph of a CSS font stack at `TEXT2D_REFERENCE_SIZE` px: its advance width and its font's ascent and descent about
 * the alphabetic baseline (the face's line box, the same for every glyph of a face, so glyphs share one baseline and a
 * line's box is centred on its letters as a text box centres them).
 */
export type Text2DRawGlyph = { width: number; ascent: number; descent: number };
/** One glyph of a pixel font at its native size, in whole pixels: its advance and its ink left of the pen and right of it. */
export type Text2DRawPixelGlyph = { advance: number; left: number; right: number };
/** A pixel font's line box at its native size, in whole pixels. */
export type Text2DRawPixelLine = { ascent: number; descent: number };

/** Raw measurements of a host's fonts; null where it cannot measure (no 2D canvas): the glyph then takes the bundled face's cell. */
export interface Text2DFontSource {
  glyph(stack: string, ch: string, bold: boolean, italic: boolean): Text2DRawGlyph | null;
  pixelGlyph(stack: string, pixelSize: number, ch: string, bold: boolean, italic: boolean): Text2DRawPixelGlyph | null;
  pixelLine(stack: string, pixelSize: number, bold: boolean, italic: boolean): Text2DRawPixelLine | null;
}

/** An MSDF atlas's glyph metrics (`msdf-bmfont` JSON): everything layout and drawing read from it. */
export type Text2DMsdfGlyph = { x: number; y: number; width: number; height: number; xoffset: number; yoffset: number; xadvance: number };
export type Text2DMsdfAtlas = {
  /** The em size the atlas was generated at, in atlas texels (`info.size`). */
  size: number;
  scaleW: number;
  scaleH: number;
  /** The field's full range in atlas texels (`distanceField.distanceRange`): the field reaches half of it either side of an edge. */
  distanceRange: number;
  /** The face's line box (`common.lineHeight`) and its baseline from the top (`common.base`), in atlas texels; 0 when the atlas omits them. */
  lineHeight: number;
  base: number;
  chars: Map<number, Text2DMsdfGlyph>;
};

/** The distance range an atlas without `distanceField.distanceRange` is drawn with: msdf-bmfont's default. */
export const TEXT2D_MSDF_DEFAULT_DISTANCE_RANGE = 4;

const positive = (value: unknown, fallback: number): number => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
};

function decodeJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/** Parse an msdf-bmfont JSON atlas; null when it holds no glyph list. */
export function parseText2DMsdfAtlas(bytes: Uint8Array): Text2DMsdfAtlas | null {
  const parsed = decodeJson(bytes) as {
    info?: { size?: number }; common?: { scaleW?: number; scaleH?: number; lineHeight?: number; base?: number };
    distanceField?: { distanceRange?: number }; chars?: Array<Record<string, unknown>>;
  } | null;
  if (!parsed || !Array.isArray(parsed.chars)) return null;
  const chars = new Map<number, Text2DMsdfGlyph>();
  for (const entry of parsed.chars) {
    const id = Number(entry.id);
    if (!Number.isFinite(id)) continue;
    chars.set(id, {
      x: Number(entry.x) || 0, y: Number(entry.y) || 0, width: Number(entry.width) || 0, height: Number(entry.height) || 0,
      xoffset: Number(entry.xoffset) || 0, yoffset: Number(entry.yoffset) || 0, xadvance: Number(entry.xadvance) || 0,
    });
  }
  // A line box needs both numbers, its baseline inside it; otherwise the glyphs take a bitmap face's estimate.
  const lineHeight = positive(parsed.common?.lineHeight, 0), base = positive(parsed.common?.base, 0);
  const lineBox = base > 0 && lineHeight > base;
  return {
    size: positive(parsed.info?.size, 32),
    scaleW: positive(parsed.common?.scaleW, 1),
    scaleH: positive(parsed.common?.scaleH, 1),
    distanceRange: positive(parsed.distanceField?.distanceRange, TEXT2D_MSDF_DEFAULT_DISTANCE_RANGE),
    lineHeight: lineBox ? lineHeight : 0,
    base: lineBox ? base : 0,
    chars,
  };
}

/** The bundled face's cell for a bitmap glyph, in pixels: the cell a glyph takes when no font can paint it. */
export function text2DSoftwareGlyphCell(style: Pick<RichTextStyle, "size" | "bold" | "outline">): { width: number; height: number; scale: number; outlinePx: number } {
  const scale = Math.max(1, Math.round(style.size / TEXT2D_SOFTWARE_ROWS));
  const outlinePx = Math.max(0, Math.round(style.outline));
  return {
    width: TEXT2D_SOFTWARE_COLUMNS * scale + (style.bold ? scale : 0) + outlinePx * 2 + 2,
    height: TEXT2D_SOFTWARE_ROWS * scale + outlinePx * 2 + 2,
    scale,
    outlinePx,
  };
}

/** The padding a bitmap glyph's cell keeps around its ink, in pixels. */
export const text2DBitmapGlyphPad = (outline: number): number => Math.max(2, Math.ceil(outline) + 1);

/** How far a canvas leans the italic of a face that has none, across per pixel up: 14 degrees or a little less in every browser. */
const CANVAS_ITALIC_SLANT = 0.25;

/**
 * How far an italic bitmap glyph's quad reaches past its cell on each side, in pixels. The cell is as wide as the
 * advance, and a leaning letter's top passes it on the right and its descender on the left: by the slant of a full em at
 * most. Both sides reach as far, so the quad stays centred on the cell and the advance and line box are an upright
 * glyph's.
 */
export const text2DItalicOverhang = (style: Pick<RichTextStyle, "size" | "italic">): number =>
  style.italic ? Math.ceil(Math.max(1, Math.round(style.size)) * CANVAS_ITALIC_SLANT) : 0;

/**
 * A bitmap glyph's cell in pixels at `style`'s size, scaled from its raw reference measure: the quad the glyph is drawn
 * in, its pen `pad` from the left edge and its `baseline` row from the top. `advance` is the font's own, without the
 * padding: the cell is what is drawn, the advance what the pen moves by.
 */
export function text2DBitmapGlyphCell(raw: Text2DRawGlyph, style: Pick<RichTextStyle, "size" | "outline">): { width: number; height: number; pad: number; baseline: number; ascent: number; advance: number } {
  const size = Math.max(1, Math.round(style.size)), scale = size / TEXT2D_REFERENCE_SIZE, pad = text2DBitmapGlyphPad(style.outline);
  const ascent = raw.ascent > 0 ? raw.ascent * scale : style.size * 0.8;
  const descent = raw.descent > 0 ? raw.descent * scale : style.size * 0.25;
  const height = Math.max(1, Math.ceil(ascent + descent + pad * 2));
  const advance = raw.width > 0 ? raw.width * scale : style.size * 0.5;
  return {
    width: Math.max(1, Math.ceil(advance + pad * 2)),
    advance,
    height,
    pad,
    // The ink box sits centred in the cell, so the rounding up shares out evenly above and below.
    baseline: (height - ascent - descent) / 2 + ascent,
    ascent,
  };
}

/**
 * An MSDF glyph laid out as Bitmap lays the same glyph out, in pixels: the atlas's own advance and the line box of the
 * glyph's Bitmap cell (`text2DBitmapGlyphCell`, from `common.lineHeight` and `common.base`; a bitmap face's estimate
 * without them), at the size Bitmap draws (whole pixels), and the atlas cell's quad placed where Bitmap draws the glyph:
 * from the pen, on the cell's baseline. A text therefore breaks, spaces and sizes the same in both renderers.
 * `centerX`/`centerY` place the quad's centre from the pen and up from the cell's centre; `baseline` is the
 * baseline's height above the quad's centre.
 */
export function text2DMsdfGlyphCell(atlas: Text2DMsdfAtlas, glyph: Text2DMsdfGlyph, style: Pick<RichTextStyle, "size" | "outline">): {
  advance: number; lineHeight: number; width: number; height: number; centerX: number; centerY: number; baseline: number; texel: number;
} {
  const em = TEXT2D_REFERENCE_SIZE / atlas.size;
  const cell = text2DBitmapGlyphCell({
    width: glyph.xadvance * em, ascent: atlas.base * em, descent: (atlas.lineHeight - atlas.base) * em,
  }, style);
  // Pixels per atlas texel at the size Bitmap draws the glyph.
  const texel = Math.max(1, Math.round(style.size)) / atlas.size;
  const base = atlas.base > 0 ? atlas.base : cell.ascent / texel;
  const width = glyph.width * texel, height = glyph.height * texel;
  const baselineUp = cell.height / 2 - cell.baseline;
  const centerY = baselineUp + (base - glyph.yoffset) * texel - height / 2;
  return {
    advance: glyph.xadvance * texel, lineHeight: cell.height, width, height,
    centerX: glyph.xoffset * texel + width / 2, centerY, baseline: baselineUp - centerY, texel,
  };
}

/** A span's whole-number scale of a pixel font: its size in multiples of the native size, at least 1. */
export function text2DPixelScaleOf(style: Pick<RichTextStyle, "size">, pixelSize: number): number {
  return Math.max(1, Math.round(style.size / Math.max(1, pixelSize)));
}

/** A pixel-font glyph's cell at its native size, in pixels: the pen column (`originX`), baseline row and outline width. */
export function text2DPixelGlyphCell(raw: Text2DRawPixelGlyph, line: Text2DRawPixelLine, style: Pick<RichTextStyle, "size" | "outline">, pixelSize: number) {
  const outline = Math.max(0, Math.round(style.outline / text2DPixelScaleOf(style, pixelSize)));
  const pad = outline + 1;
  return { width: pad + raw.left + raw.right + pad, height: pad + line.ascent + line.descent + pad, originX: pad + raw.left, baseline: pad + line.ascent, advance: raw.advance, outline };
}

/** What a text's glyphs are measured from: its CSS stack, its Pixel Size when the Font is a pixel font, and its MSDF atlas when it draws MSDF. */
export type Text2DFontFace = { stack: string; pixelSize: number; msdf?: Text2DMsdfAtlas | null };

/**
 * The glyph metrics of one text's face, in layer units (design pixels): what `layoutText2D` lays it out with. A glyph
 * advances by its font's own advance (the source's measure, or its atlas's `xadvance`), and its quad is the padded cell
 * it is drawn in, around the pen. Whitespace advances by the font's own too, and 0.4 em where nothing measures it; a
 * glyph without a source takes the bundled face's cell and advances by it. An MSDF glyph missing from its atlas takes
 * its bitmap cell. Drawing hosts add ink bounds; neither they nor anything else a host adds changes a layout's size.
 */
export function text2DGlyphMetrics(face: Text2DFontFace, source?: Text2DFontSource | null): GlyphMetricsProvider {
  const space = (advance: number, style: RichTextStyle): GlyphMetrics => ({ width: advance, height: style.size, bearingX: 0, bearingY: 0, advance, source: "bitmap" });
  const bitmap: GlyphMetricsProvider = {
    measureGlyph(ch, style) {
      const raw = source?.glyph(face.stack, ch, style.bold, style.italic) ?? null;
      if (!ch.trim()) return space(raw && raw.width > 0 ? raw.width * Math.max(1, Math.round(style.size)) / TEXT2D_REFERENCE_SIZE : style.size * 0.4, style);
      if (!raw) {
        // The bundled face has no italic, and its padding is the only gap between its letters.
        const cell = text2DSoftwareGlyphCell(style);
        return { width: cell.width, height: cell.height, bearingX: 0, bearingY: 0, advance: cell.width, source: "bitmap" };
      }
      const cell = text2DBitmapGlyphCell(raw, style), overhang = text2DItalicOverhang(style);
      return {
        width: cell.width + overhang * 2, height: cell.height, bearingX: -cell.pad - overhang, bearingY: 0, advance: cell.advance, source: "bitmap", penBox: true,
        ...(overhang ? { overhang } : {}),
      };
    },
    measureImage(_guid, sizePx) {
      const height = sizePx;
      return { width: height, height };
    },
  };
  if (face.pixelSize > 0) {
    return {
      measureGlyph(ch, style) {
        const raw = source?.pixelGlyph(face.stack, face.pixelSize, ch, style.bold, style.italic) ?? null;
        const line = raw ? source?.pixelLine(face.stack, face.pixelSize, style.bold, style.italic) ?? null : null;
        if (!raw || !line) return bitmap.measureGlyph(ch, style);
        const cell = text2DPixelGlyphCell(raw, line, style, face.pixelSize), unit = text2DPixelScaleOf(style, face.pixelSize);
        return { width: cell.width * unit, height: cell.height * unit, bearingX: -cell.originX * unit, bearingY: 0, advance: cell.advance * unit, source: "bitmap" };
      },
      measureImage: bitmap.measureImage,
    };
  }
  const atlas = face.msdf;
  if (!atlas) return bitmap;
  return {
    measureGlyph(ch, style) {
      const glyph = atlas.chars.get(ch.codePointAt(0) ?? -1);
      if (glyph && glyph.xadvance > 0 && !ch.trim()) return space(glyph.xadvance * Math.max(1, Math.round(style.size)) / atlas.size, style);
      if (!glyph || glyph.width <= 0) return bitmap.measureGlyph(ch, style);
      const cell = text2DMsdfGlyphCell(atlas, glyph, style);
      const width = cell.width, height = cell.height;
      // The field's margin around the ink: half the distance range on each side.
      const margin = Math.min(height / 2, atlas.distanceRange / 2 * cell.texel);
      return {
        width, height, bearingX: cell.centerX - width / 2, bearingY: cell.centerY,
        advance: cell.advance, lineHeight: cell.lineHeight, baseline: cell.baseline, source: "msdf", penBox: true,
        inkBounds: { top: height / 2 - margin, bottom: margin - height / 2 },
        uvs: { u0: glyph.x / atlas.scaleW, v0: 1 - (glyph.y + glyph.height) / atlas.scaleH, u1: (glyph.x + glyph.width) / atlas.scaleW, v1: 1 - glyph.y / atlas.scaleH },
      };
    },
    measureImage: bitmap.measureImage,
  };
}

/** The fonts a host's texts resolve their faces from: CSS stacks and Pixel Sizes by Font guid, and the MSDF atlases of Fonts with both MSDF parts. */
export type Text2DFontCatalog = {
  /** The project's Default Font, which a text without a Font draws with (`text2DEffectiveFontGuid`). */
  defaultFontGuid?: string | null;
  fontCssStack?: string;
  fontCssStackByGuid?: ReadonlyMap<string, string>;
  fontPixelSize?: number;
  fontPixelSizeByGuid?: ReadonlyMap<string, number>;
  /** The parsed atlas of a Font whose MSDF JSON and PNG both exist; null or undefined otherwise. */
  msdfAtlas?: (fontGuid: string) => Text2DMsdfAtlas | null | undefined;
};

export const DEFAULT_TEXT2D_FONT_STACK = "sans-serif";

/** A text's face: its Font's CSS stack (or the project default's), Pixel Size, and MSDF atlas when it draws MSDF. */
export function resolveText2DFontFace(parsed: Pick<Text2DProperties, "fontAssetGuid" | "renderer">, catalog: Text2DFontCatalog | undefined): Text2DFontFace {
  const guid = parsed.fontAssetGuid;
  const named = guid ? catalog?.fontCssStackByGuid?.get(guid) : undefined;
  const stack = named?.trim() ? named : catalog?.fontCssStack?.trim() || DEFAULT_TEXT2D_FONT_STACK;
  const size = named?.trim() ? catalog?.fontPixelSizeByGuid?.get(guid!) ?? 0 : catalog?.fontPixelSize ?? 0;
  const pixelSize = Number.isInteger(size) && size > 0 ? size : 0;
  // A pixel font draws its own bitmap glyphs: a distance field would round them. A text without a Font draws the
  // Default Font's atlas, as it draws the Default Font's stack.
  const atlasGuid = text2DEffectiveFontGuid(guid, catalog?.defaultFontGuid);
  const msdf = !pixelSize && parsed.renderer === "msdf" && atlasGuid ? catalog?.msdfAtlas?.(atlasGuid) ?? null : null;
  return { stack, pixelSize, msdf };
}

/**
 * Lay a 2D Text or Rich Text component's properties out as the renderer draws them; `wrapWidth` replaces its own.
 * `measure` lays out what the text asks for: every line, wrapped at `wrapWidth`, whatever its Overflow Policy.
 */
export function layoutText2DComponent(properties: unknown, options: { rich: boolean; fonts?: Text2DFontCatalog; source?: Text2DFontSource | null; wrapWidth?: number; measure?: boolean }): Text2DLayout {
  const parsed = parseText2DProperties(properties, { rich: options.rich });
  const face = resolveText2DFontFace(parsed, options.fonts);
  const metrics = text2DGlyphMetrics(face, options.source);
  return layoutText2D({
    text: parsed.text, rich: options.rich, size: face.pixelSize > 0 ? face.pixelSize * parsed.pixelScale : parsed.size, color: parsed.color,
    alignment: parsed.alignment, verticalAlignment: parsed.verticalAlignment, wrapWidth: options.wrapWidth ?? parsed.wrapWidth, wrapHeight: parsed.wrapHeight,
    ...(options.measure ? {} : { lineWrap: parsed.layoutLineWrap, overflowPolicy: parsed.overflowPolicy }),
    bold: parsed.bold, italic: parsed.italic, underline: parsed.underline, outline: parsed.outline, outlineColor: parsed.outlineColor,
    separateUnderlines: options.rich && parsed.appearModes.length > 0, metrics,
  });
}

/**
 * The part of a laid-out text a Size to Revealed reveal shows once its first `started` reveal characters have started,
 * by the rule the renderer moves its lines with (`typedLines`): a line is as wide as the pen after its last started letter
 * or image (its whole width once its last one has started), and present once one of its letters or images has started;
 * whitespace never counts. `complete` (a finished reveal) gives the whole layout.
 */
export function text2DRevealedExtent(layout: Text2DLayout, started: number, complete = false): { width: number; height: number } {
  if (complete) return { width: layout.width, height: layout.height };
  const lines = layout.lines.length;
  const revealed = new Float64Array(lines);
  const lastVisible = new Int32Array(lines).fill(-1);
  const visible = (item: Text2DLayoutItem) => item.kind !== "underline" && item.index < layout.revealCount && !(item.kind === "glyph" && !item.ch?.trim());
  for (const item of layout.items) if (visible(item)) lastVisible[item.line] = Math.max(lastVisible[item.line]!, item.index);
  let present = 0;
  for (const item of layout.items) {
    if (!visible(item) || item.index >= started) continue;
    revealed[item.line] = item.index === lastVisible[item.line] ? layout.lines[item.line]!.width : Math.max(revealed[item.line]!, item.advanceEnd);
    present = Math.max(present, item.line + 1);
  }
  let width = 0, height = 0;
  for (let line = 0; line < present; line++) { width = Math.max(width, revealed[line]!); height += layout.lines[line]!.height; }
  return { width, height };
}

/**
 * Raw glyph measurements a host took at load, keyed by CSS stack (`glyphs`: per variant `bold * 2 + italic`, each glyph's
 * `[width, ascent, descent]` at `TEXT2D_REFERENCE_SIZE`) and by `stack|pixelSize` for pixel fonts (each glyph's
 * `[advance, left, right]` and the line boxes). Play's game worker lays text out from it exactly as the renderer that
 * measured it draws.
 */
export type Text2DFontMetricsTable = {
  glyphs: Record<string, Array<Record<string, [number, number, number]>>>;
  pixel: Record<string, { lines: Array<[number, number] | null>; glyphs: Array<Record<string, [number, number, number]>> }>;
};

/** A glyph or face the table lacks, as a request to measure it (`variant` = bold × 2 + italic; `pixelSize` 0 for a bitmap face). */
export type Text2DGlyphRequest = { stack: string; pixelSize: number; ch: string; variant: number };

/** A guess for a glyph a table lacks, in raw reference units: 0.6 em wide, the canvas fallbacks above and below. */
const ESTIMATED_GLYPH: Text2DRawGlyph = Object.freeze({ width: TEXT2D_REFERENCE_SIZE * 0.6, ascent: TEXT2D_REFERENCE_SIZE * 0.8, descent: TEXT2D_REFERENCE_SIZE * 0.25 });

/**
 * A font source answering from a measured table. A glyph or face the table lacks is estimated and reported to `missing`
 * once, so the host can measure it and add it (`mergeText2DFontMetricsTable`), after which layout runs again. A face the
 * table has nothing of is not reported: its Font is still loading, and brings its measures with it.
 */
export function text2DTableFontSource(table: Text2DFontMetricsTable, missing?: (request: Text2DGlyphRequest) => void): Text2DFontSource {
  const reported = new Set<string>();
  const miss = (stack: string, pixelSize: number, ch: string, variant: number) => {
    const key = `${stack}|${pixelSize}|${variant}|${ch}`;
    if (!missing || reported.has(key)) return;
    reported.add(key);
    missing({ stack, pixelSize, ch, variant });
  };
  return {
    glyph(stack, ch, bold, italic) {
      const variant = (bold ? 2 : 0) + (italic ? 1 : 0), raw = table.glyphs[stack]?.[variant]?.[ch];
      if (raw) return { width: raw[0], ascent: raw[1], descent: raw[2] };
      if (table.glyphs[stack]) miss(stack, 0, ch, variant);
      return ESTIMATED_GLYPH;
    },
    pixelGlyph(stack, pixelSize, ch, bold, italic) {
      const variant = (bold ? 2 : 0) + (italic ? 1 : 0), raw = table.pixel[`${stack}|${pixelSize}`]?.glyphs[variant]?.[ch];
      if (raw) return { advance: raw[0], left: raw[1], right: raw[2] };
      if (table.pixel[`${stack}|${pixelSize}`]) miss(stack, pixelSize, ch, variant);
      return { advance: Math.round(pixelSize * 0.6), left: 0, right: Math.round(pixelSize * 0.6) };
    },
    pixelLine(stack, pixelSize, bold, italic) {
      const line = table.pixel[`${stack}|${pixelSize}`]?.lines[(bold ? 2 : 0) + (italic ? 1 : 0)];
      return line ? { ascent: line[0], descent: line[1] } : { ascent: Math.ceil(pixelSize * 0.8), descent: Math.ceil(pixelSize * 0.2) };
    },
  };
}

/** Add `addition`'s glyphs to `table` in place; true when it added any. */
export function mergeText2DFontMetricsTable(table: Text2DFontMetricsTable, addition: Text2DFontMetricsTable): boolean {
  let added = false;
  for (const [stack, variants] of Object.entries(addition.glyphs)) {
    const target = table.glyphs[stack] ??= [{}, {}, {}, {}];
    variants.forEach((glyphs, variant) => {
      const into = target[variant] ??= {};
      for (const [ch, raw] of Object.entries(glyphs ?? {})) if (!into[ch]) { into[ch] = raw; added = true; }
    });
  }
  for (const [key, face] of Object.entries(addition.pixel)) {
    const target = table.pixel[key] ??= { lines: [null, null, null, null], glyphs: [{}, {}, {}, {}] };
    face.lines.forEach((line, variant) => { if (line && !target.lines[variant]) { target.lines[variant] = line; added = true; } });
    face.glyphs.forEach((glyphs, variant) => {
      const into = target.glyphs[variant] ??= {};
      for (const [ch, raw] of Object.entries(glyphs ?? {})) if (!into[ch]) { into[ch] = raw; added = true; }
    });
  }
  return added;
}

/** Measure `requests` from `source` into a table (`Text2DFontMetricsTable`); what the source cannot measure is left out. */
export function measureText2DFontMetricsTable(source: Text2DFontSource, requests: Iterable<Text2DGlyphRequest>): Text2DFontMetricsTable {
  const table: Text2DFontMetricsTable = { glyphs: {}, pixel: {} };
  for (const { stack, pixelSize, ch, variant } of requests) {
    const bold = variant >= 2, italic = variant % 2 === 1;
    if (pixelSize > 0) {
      const raw = source.pixelGlyph(stack, pixelSize, ch, bold, italic);
      if (!raw) continue;
      const face = table.pixel[`${stack}|${pixelSize}`] ??= { lines: [null, null, null, null], glyphs: [{}, {}, {}, {}] };
      if (!face.lines[variant]) {
        const line = source.pixelLine(stack, pixelSize, bold, italic);
        if (line) face.lines[variant] = [line.ascent, line.descent];
      }
      face.glyphs[variant]![ch] = [raw.advance, raw.left, raw.right];
      continue;
    }
    const raw = source.glyph(stack, ch, bold, italic);
    if (raw) (table.glyphs[stack] ??= [{}, {}, {}, {}])[variant]![ch] = [raw.width, raw.ascent, raw.descent];
  }
  return table;
}

/** Printable ASCII and Latin-1: the glyphs a load measures for every face, beside the characters its texts hold. */
export const TEXT2D_BASE_CHARACTERS: readonly string[] = Object.freeze([
  ...Array.from({ length: 0x7f - 0x20 }, (_, index) => String.fromCodePoint(0x20 + index)),
  ...Array.from({ length: 0x100 - 0xa0 }, (_, index) => String.fromCodePoint(0xa0 + index)),
  "–", "—", "‘", "’", "“", "”", "…", "•", "€",
]);

/** Every glyph request a set of faces needs for the base characters and `texts`' characters, in all four variants. */
export function text2DGlyphRequests(faces: Iterable<{ stack: string; pixelSize: number }>, texts: Iterable<string> = []): Text2DGlyphRequest[] {
  const characters = new Set(TEXT2D_BASE_CHARACTERS);
  for (const text of texts) for (const { ch } of text2DCharacters(text)) if (ch !== "\n") characters.add(ch);
  const seen = new Set<string>(), requests: Text2DGlyphRequest[] = [];
  for (const face of faces) {
    const key = `${face.stack}|${face.pixelSize}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (let variant = 0; variant < 4; variant++) for (const ch of characters) requests.push({ stack: face.stack, pixelSize: face.pixelSize, ch, variant });
  }
  return requests;
}

/** An MSDF atlas's glyphs as plain numbers: per glyph `id, x, y, width, height, xoffset, yoffset, xadvance`. */
export type Text2DPackedMsdfAtlas = Omit<Text2DMsdfAtlas, "chars"> & { glyphs: number[] };

/**
 * What Play's game worker lays 2D Text out with, measured by the host that draws it at load: the Fonts' CSS stacks and
 * Pixel Sizes by guid (the default under ""), the MSDF glyph metrics of Fonts with both MSDF parts, and the raw glyph
 * measurements of every face (`Text2DFontMetricsTable`). Plain data: it crosses to the worker in a control.
 */
export type Text2DLayoutFonts = {
  /** The project's Default Font (`Text2DFontCatalog.defaultFontGuid`); null without one. */
  fontDefaultGuid: string | null;
  fontCssStack: string;
  fontCssStackByGuid: Record<string, string>;
  fontPixelSize: number;
  fontPixelSizeByGuid: Record<string, number>;
  msdf: Record<string, Text2DPackedMsdfAtlas>;
  table: Text2DFontMetricsTable;
};

export function packText2DMsdfAtlas(atlas: Text2DMsdfAtlas): Text2DPackedMsdfAtlas {
  const glyphs: number[] = [];
  for (const [id, glyph] of atlas.chars) glyphs.push(id, glyph.x, glyph.y, glyph.width, glyph.height, glyph.xoffset, glyph.yoffset, glyph.xadvance);
  const { size, scaleW, scaleH, distanceRange, lineHeight, base } = atlas;
  return { size, scaleW, scaleH, distanceRange, lineHeight, base, glyphs };
}

export function unpackText2DMsdfAtlas(packed: Text2DPackedMsdfAtlas): Text2DMsdfAtlas {
  const chars = new Map<number, Text2DMsdfGlyph>();
  for (let at = 0; at + 7 < packed.glyphs.length; at += 8) {
    const [id, x, y, width, height, xoffset, yoffset, xadvance] = packed.glyphs.slice(at, at + 8) as [number, number, number, number, number, number, number, number];
    chars.set(id, { x, y, width, height, xoffset, yoffset, xadvance });
  }
  const { size, scaleW, scaleH, distanceRange, lineHeight, base } = packed;
  return { size, scaleW, scaleH, distanceRange, lineHeight, base, chars };
}

/** A font catalog answering from measured layout fonts (MSDF atlases unpacked once). */
export function text2DLayoutFontCatalog(fonts: Text2DLayoutFonts): Text2DFontCatalog {
  const atlases = new Map<string, Text2DMsdfAtlas>();
  return {
    defaultFontGuid: fonts.fontDefaultGuid,
    fontCssStack: fonts.fontCssStack,
    fontCssStackByGuid: new Map(Object.entries(fonts.fontCssStackByGuid)),
    fontPixelSize: fonts.fontPixelSize,
    fontPixelSizeByGuid: new Map(Object.entries(fonts.fontPixelSizeByGuid)),
    msdfAtlas: (guid) => {
      const packed = fonts.msdf[guid];
      if (!packed) return null;
      let atlas = atlases.get(guid);
      if (!atlas) { atlas = unpackText2DMsdfAtlas(packed); atlases.set(guid, atlas); }
      return atlas;
    },
  };
}

/** `into` with `addition`'s Fonts and glyphs added (a later load's stacks win); `into` is changed in place and returned. */
export function mergeText2DLayoutFonts(into: Text2DLayoutFonts, addition: Text2DLayoutFonts): Text2DLayoutFonts {
  into.fontDefaultGuid = addition.fontDefaultGuid;
  into.fontCssStack = addition.fontCssStack || into.fontCssStack;
  into.fontPixelSize = addition.fontPixelSize;
  Object.assign(into.fontCssStackByGuid, addition.fontCssStackByGuid);
  Object.assign(into.fontPixelSizeByGuid, addition.fontPixelSizeByGuid);
  Object.assign(into.msdf, addition.msdf);
  mergeText2DFontMetricsTable(into.table, addition.table);
  return into;
}

/** The texts of a Scene Layer document's 2D Text and Rich Text components: their characters are measured at load. */
export function text2DLayoutTexts(actors: Iterable<{ components: readonly { classId: string; properties: Readonly<Record<string, unknown>> }[] }>): string[] {
  const texts: string[] = [];
  for (const actor of actors) {
    for (const component of actor.components) {
      if ((component.classId === "2DTextComponent" || component.classId === "2DRichTextComponent") && typeof component.properties.text === "string") texts.push(component.properties.text);
    }
  }
  return texts;
}


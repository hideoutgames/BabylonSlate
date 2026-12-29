import { describe, expect, it } from "vitest";
import {
  layoutText2DComponent,
  parseText2DMsdfAtlas,
  resolveText2DFontFace,
  TEXT2D_MSDF_DEFAULT_DISTANCE_RANGE,
  TEXT2D_REFERENCE_SIZE,
  text2DBitmapGlyphCell,
  text2DItalicOverhang,
  text2DLayoutFontCatalog,
  packText2DMsdfAtlas,
  type Text2DFontCatalog,
  type Text2DFontSource,
  type Text2DLayout,
  type Text2DLayoutItem,
  type Text2DMsdfAtlas,
} from "./text2d-layout";
import { text2DEffectiveFontGuid } from "./text2d";

/*
 * Bitmap and MSDF lay the same text out the same way: Bitmap from the face's canvas measures, MSDF from its atlas. Both
 * come from one made-up face here, so an atlas generated from the face the canvas draws gives the same numbers.
 */

/** The face's advance of each character, in em: varied, so wrapping and alignment depend on every glyph. */
const advanceEm = (ch: string): number => ch === " " ? 0.25 : 0.42 + ((ch.codePointAt(0)! * 37) % 23) / 100;
const ASCENT_EM = 0.92;
const DESCENT_EM = 0.24;
const CHARACTERS = Array.from({ length: 0x7f - 0x21 }, (_, index) => String.fromCodePoint(0x21 + index));

/** What a canvas measures of the face at the reference size (one face for every weight and style, as Play registers). */
const canvas: Text2DFontSource = {
  glyph: (_stack, ch) => ({ width: advanceEm(ch) * TEXT2D_REFERENCE_SIZE, ascent: ASCENT_EM * TEXT2D_REFERENCE_SIZE, descent: DESCENT_EM * TEXT2D_REFERENCE_SIZE }),
  pixelGlyph: () => null,
  pixelLine: () => null,
};

/** The face's msdf-bmfont atlas at `size` texels per em, as a generator writes it: fractional advances, a padded cell per glyph. */
function atlasJson(size: number, options: { distanceRange?: number; lineBox?: boolean; skip?: string } = {}): Uint8Array {
  const range = options.distanceRange ?? 4;
  const chars = CHARACTERS.filter((ch) => ch !== options.skip).map((ch, index) => {
    const ink = advanceEm(ch) * size * 0.8;
    return {
      id: ch.codePointAt(0), x: (index % 16) * 48, y: Math.floor(index / 16) * 48, width: ink + range, height: size * 0.7 + range,
      xoffset: advanceEm(ch) * size * 0.1 - range / 2, yoffset: size * 0.22 - range / 2, xadvance: advanceEm(ch) * size,
    };
  });
  return new TextEncoder().encode(JSON.stringify({
    info: { face: "Parity", size },
    common: { scaleW: 768, scaleH: 768, ...(options.lineBox === false ? {} : { lineHeight: (ASCENT_EM + DESCENT_EM) * size, base: ASCENT_EM * size }) },
    ...(options.distanceRange === undefined ? {} : { distanceField: { fieldType: "msdf", distanceRange: options.distanceRange } }),
    chars,
  }));
}

const ATLAS = parseText2DMsdfAtlas(atlasJson(42, { distanceRange: 4 }))!;
const fontsWith = (atlas: Text2DMsdfAtlas | null): Text2DFontCatalog => ({
  fontCssStack: "\"Parity\", sans-serif", fontCssStackByGuid: new Map([["face", "\"Parity\", sans-serif"]]),
  msdfAtlas: (guid) => guid === "face" ? atlas : null,
});

function layOut(renderer: "bitmap" | "msdf", properties: Record<string, unknown>, atlas: Text2DMsdfAtlas | null = ATLAS): Text2DLayout {
  return layoutText2DComponent({ ...properties, fontAssetGuid: "face", renderer }, { rich: true, fonts: fontsWith(atlas), source: canvas });
}

const glyphs = (layout: Text2DLayout): Text2DLayoutItem[] => layout.items.filter((item) => item.kind === "glyph");

/** A glyph's baseline, in layer units: a bitmap cell is centred on its line box; an MSDF quad says where its baseline is. */
function baselineOf(item: Text2DLayoutItem): number {
  if (item.source === "msdf") return item.y + item.baseline!;
  const cell = text2DBitmapGlyphCell({ width: 0, ascent: ASCENT_EM * TEXT2D_REFERENCE_SIZE, descent: DESCENT_EM * TEXT2D_REFERENCE_SIZE }, item.style);
  return item.y + (cell.height / 2 - cell.baseline);
}

/** A glyph quad's left edge, in layer units (a bitmap quad's less an italic's overhang: its cell's). */
function penOf(item: Text2DLayoutItem): number {
  return item.x - item.width / 2 + (item.source === "bitmap" ? text2DItalicOverhang(item.style) : 0);
}

/** Tolerance, in layer units at 100 Pixels per Unit: a thousandth of a pixel (the same arithmetic in another order). */
const EXACT = 1e-5;

const TEXTS = [
  "Hello, World!",
  "The quick brown fox jumps over the lazy dog, then naps.",
  "Line one\nLine two  with  doubled  spaces\n\nAfter a blank line",
  "[b]Bold[/b] and [i]italic[/i] and [size=48]large[/size] [color=#ff8800]colour[/color]",
  "MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM",
];
const SIZES = [12, 32, 57.5];
const ALIGNMENTS = ["left", "center", "right"] as const;
const WRAPS = [0, 140, 333];
const STYLES = [{}, { bold: true }, { italic: true }, { outline: 3 }, { underline: true, outline: 1.5 }, { underline: true, italic: true }];

describe("Bitmap and MSDF layout parity", () => {
  it("breaks, sizes and places every glyph the same for the same Font and size", () => {
    let compared = 0;
    for (const text of TEXTS) for (const size of SIZES) for (const alignment of ALIGNMENTS) for (const wrapWidth of WRAPS) for (const style of STYLES) {
      const properties = { text, size, alignment, wrapWidth, ...style };
      const bitmap = layOut("bitmap", properties), msdf = layOut("msdf", properties);
      const label = JSON.stringify(properties);
      expect(glyphs(msdf).some((item) => item.source === "msdf"), label).toBe(true);
      expect(msdf.width, label).toBeCloseTo(bitmap.width, 5);
      expect(msdf.height, label).toBeCloseTo(bitmap.height, 5);
      expect(msdf.lines.length, label).toBe(bitmap.lines.length);
      const [a, b] = [glyphs(bitmap), glyphs(msdf)];
      expect(b.map((item) => [item.ch, item.line]), label).toEqual(a.map((item) => [item.ch, item.line]));
      a.forEach((item, index) => {
        const other = b[index]!;
        expect(Math.abs(other.advanceEnd - item.advanceEnd), label).toBeLessThan(EXACT);
        expect(Math.abs(other.lineHeight - item.lineHeight), label).toBeLessThan(EXACT);
        if (!item.ch?.trim()) return;
        expect(Math.abs(baselineOf(other) - baselineOf(item)), `${label} ${item.ch} baseline`).toBeLessThan(EXACT);
        // The MSDF quad starts where its atlas puts the ink, from the pen Bitmap draws the glyph at (its cell's padding in).
        const glyph = ATLAS.chars.get(item.ch.codePointAt(0)!)!;
        const texel = Math.max(1, Math.round(item.style.size)) / ATLAS.size;
        const pad = Math.max(2, Math.ceil(item.style.outline) + 1);
        expect(Math.abs(penOf(other) - glyph.xoffset * texel - (penOf(item) + pad)), `${label} ${item.ch} pen`).toBeLessThan(EXACT);
        expect(Math.abs(other.penX - item.penX), `${label} ${item.ch} pen position`).toBeLessThan(EXACT);
        expect(Math.abs(penOf(item) + pad - item.penX), `${label} ${item.ch} cell`).toBeLessThan(EXACT);
      });
      // Underlines run under the same advances, so they match too.
      const underlines = (layout: Text2DLayout) => layout.items.filter((item) => item.kind === "underline").map((item) => [item.x, item.y, item.width, item.height]);
      underlines(msdf).forEach((line, index) => line.forEach((value, at) => expect(value).toBeCloseTo(underlines(bitmap)[index]![at]!, 5)));
      compared++;
    }
    expect(compared).toBe(TEXTS.length * SIZES.length * ALIGNMENTS.length * WRAPS.length * STYLES.length);
  }, 30_000);

  it("draws a glyph the atlas lacks from the Font's face, in the same place as Bitmap", () => {
    const atlas = parseText2DMsdfAtlas(atlasJson(42, { skip: "Q" }))!;
    const properties = { text: "AQB", size: 32 };
    const bitmap = glyphs(layOut("bitmap", properties)), msdf = glyphs(layOut("msdf", properties, atlas));
    expect(msdf.map((item) => item.source)).toEqual(["msdf", "bitmap", "msdf"]);
    expect(msdf[1]).toMatchObject({ x: bitmap[1]!.x, y: bitmap[1]!.y, width: bitmap[1]!.width, height: bitmap[1]!.height });
  });

  it("estimates a line box for an atlas without one, as Bitmap estimates a face it cannot measure", () => {
    const atlas = parseText2DMsdfAtlas(atlasJson(42, { lineBox: false }))!;
    expect([atlas.lineHeight, atlas.base]).toEqual([0, 0]);
    const blind: Text2DFontSource = { ...canvas, glyph: (_stack, ch) => ({ width: advanceEm(ch) * TEXT2D_REFERENCE_SIZE, ascent: 0, descent: 0 }) };
    const bitmap = layoutText2DComponent({ text: "Ab", size: 32, fontAssetGuid: "face" }, { rich: false, fonts: fontsWith(atlas), source: blind });
    const msdf = layOut("msdf", { text: "Ab", size: 32 }, atlas);
    expect(msdf.height).toBeCloseTo(bitmap.height, 6);
    expect(msdf.width).toBeCloseTo(bitmap.width, 6);
  });
});

describe("glyph advances", () => {
  /** "Ready" in the made-up face, in em: R 0.63, e 0.53, a 0.43, d 0.62, y 0.57. */
  const READY_EM = 2.78;

  it.each(["bitmap", "msdf"] as const)("advances %s text by the font's own advances, whatever its size or Outline", (renderer) => {
    for (const size of [12, 44, 130]) for (const outline of [0, 6]) {
      const layout = layOut(renderer, { text: "Ready", size, outline });
      expect(layout.width, `${size} ${outline}`).toBeCloseTo(READY_EM * size, 6);
      expect(glyphs(layout).map((item) => item.advanceEnd / size).at(1), `${size} ${outline}`).toBeCloseTo(1.16, 6);
    }
  });

  it("advances a space by the font's own space, not a fixed width", () => {
    // "a b": 0.43 + 0.25 + 0.57 em.
    for (const renderer of ["bitmap", "msdf"] as const) expect(layOut(renderer, { text: "a b", size: 40 }).width).toBeCloseTo(1.25 * 40, 6);
    // An atlas that lists the space advances by its own.
    const parsed = JSON.parse(new TextDecoder().decode(atlasJson(42))) as { chars: unknown[] };
    parsed.chars.push({ id: 32, x: 0, y: 0, width: 0, height: 0, xoffset: 0, yoffset: 0, xadvance: 0.5 * 42 });
    const spaced = parseText2DMsdfAtlas(new TextEncoder().encode(JSON.stringify(parsed)))!;
    expect(layOut("msdf", { text: "a b", size: 40 }, spaced).width).toBeCloseTo(1.5 * 40, 6);
    // Without a font to measure, a space keeps 0.4 em.
    const blind = layoutText2DComponent({ text: " ", size: 40 }, { rich: false });
    expect(blind.width).toBeCloseTo(16, 6);
  });

  it("keeps a Bitmap glyph's padded cell as its quad, around the pen and the advance", () => {
    for (const [outline, pad] of [[0, 2], [6, 7]] as const) {
      const layout = layOut("bitmap", { text: "Re", size: 44, outline, alignment: "left" });
      const [first, second] = glyphs(layout) as [Text2DLayoutItem, Text2DLayoutItem];
      // Left aligned, the line starts at the block's left edge: the quad starts its padding before the pen.
      expect(first.x - first.width / 2).toBeCloseTo(-layout.width / 2 - pad, 6);
      expect(first.penX).toBeCloseTo(-layout.width / 2, 6);
      expect(second.penX).toBeCloseTo(-layout.width / 2 + 0.63 * 44, 6);
      // The cell holds the advance (0.63 em = 27.72 px) and the padding on both sides, in whole pixels.
      expect(first.width).toBe(Math.ceil(27.72 + pad * 2));
    }
  });

  it("underlines from the first pen to the last advance in both renderers", () => {
    for (const renderer of ["bitmap", "msdf"] as const) {
      const layout = layOut(renderer, { text: "Ready", size: 44, underline: true, outline: 6 });
      const underline = layout.items.find((item) => item.kind === "underline")!;
      expect(underline.width).toBeCloseTo(READY_EM * 44, 6);
      expect(underline.x).toBeCloseTo(0, 6);
    }
  });
});

describe("MSDF atlas parsing", () => {
  it("reads the distance range and line box, with msdf-bmfont's default range when the atlas omits it", () => {
    const withField = parseText2DMsdfAtlas(atlasJson(48, { distanceRange: 8 }))!;
    expect([withField.size, withField.distanceRange, withField.lineHeight, withField.base]).toEqual([48, 8, (ASCENT_EM + DESCENT_EM) * 48, ASCENT_EM * 48]);
    const without = parseText2DMsdfAtlas(atlasJson(48))!;
    expect(without.distanceRange).toBe(TEXT2D_MSDF_DEFAULT_DISTANCE_RANGE);
    expect(TEXT2D_MSDF_DEFAULT_DISTANCE_RANGE).toBe(4);
    // A baseline outside the line box is no line box.
    const broken = parseText2DMsdfAtlas(new TextEncoder().encode(JSON.stringify({ info: { size: 32 }, common: { lineHeight: 10, base: 20 }, chars: [] })))!;
    expect([broken.lineHeight, broken.base]).toEqual([0, 0]);
  });

  it("keeps the range and line box through the game worker's packed form", () => {
    const atlas = parseText2DMsdfAtlas(atlasJson(42, { distanceRange: 6 }))!;
    const catalog = text2DLayoutFontCatalog({
      fontDefaultGuid: "face", fontCssStack: "", fontCssStackByGuid: {}, fontPixelSize: 0, fontPixelSizeByGuid: {},
      msdf: { face: packText2DMsdfAtlas(atlas) }, table: { glyphs: {}, pixel: {} },
    });
    const unpacked = catalog.msdfAtlas!("face")!;
    expect({ ...unpacked, chars: [...unpacked.chars] }).toEqual({ ...atlas, chars: [...atlas.chars] });
    expect(catalog.defaultFontGuid).toBe("face");
  });
});

describe("effective Font", () => {
  it("is the text's own Font, else the project's Default Font, else none", () => {
    expect(text2DEffectiveFontGuid("own", "default")).toBe("own");
    expect(text2DEffectiveFontGuid(null, "default")).toBe("default");
    expect(text2DEffectiveFontGuid("  ", "default")).toBe("default");
    expect(text2DEffectiveFontGuid(null, null)).toBeNull();
    expect(text2DEffectiveFontGuid(undefined, "")).toBeNull();
  });

  it("gives an MSDF text without a Font the Default Font's atlas, and a text with a Font only its own", () => {
    const own = parseText2DMsdfAtlas(atlasJson(32))!, fallback = parseText2DMsdfAtlas(atlasJson(40))!;
    const catalog: Text2DFontCatalog = { defaultFontGuid: "default", msdfAtlas: (guid) => ({ default: fallback, own } as Record<string, Text2DMsdfAtlas>)[guid] ?? null };
    expect(resolveText2DFontFace({ fontAssetGuid: null, renderer: "msdf" }, catalog).msdf).toBe(fallback);
    expect(resolveText2DFontFace({ fontAssetGuid: "own", renderer: "msdf" }, catalog).msdf).toBe(own);
    // A Font of its own without an atlas draws Bitmap: never another Font's atlas.
    expect(resolveText2DFontFace({ fontAssetGuid: "plain", renderer: "msdf" }, catalog).msdf).toBeNull();
    expect(resolveText2DFontFace({ fontAssetGuid: null, renderer: "msdf" }, { ...catalog, defaultFontGuid: null }).msdf).toBeNull();
    expect(resolveText2DFontFace({ fontAssetGuid: null, renderer: "bitmap" }, catalog).msdf).toBeNull();
    // A pixel Default Font stays Bitmap.
    expect(resolveText2DFontFace({ fontAssetGuid: null, renderer: "msdf" }, { ...catalog, fontPixelSize: 12 }).msdf).toBeNull();
  });
});

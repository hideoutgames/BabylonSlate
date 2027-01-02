import { afterEach, describe, expect, it } from "vitest";
import { text2DGlyphMetrics, type RichTextStyle } from "@haptic/core";
import { FontRegistry, type FontFaceLike } from "./font-registry";
import { createTestEngine } from "./test-support/test-engine";
import { configureOverlayPaintOrder, OverlayPaintOrder, setOverlayHardCutouts } from "./overlay-paint-order";
import { RENDERING_GROUP } from "./sorting";
import { createText2DMesh, text2DMeshLayout } from "./text2d-mesh";
import {
  bitmapGlyphKey,
  bitmapGlyphRasterScale,
  canvasText2DFontSource,
  forgetRasterizedGlyphs,
  glyphCellIdentity,
  measureBitmapGlyph,
  planBitmapGlyphAtlas,
  rasterizeBitmapGlyph,
  resolveText2DFontStack,
  setSceneGlyphRasterScale,
} from "./text2d-bitmap";

const STYLE: RichTextStyle = {
  bold: false,
  italic: false,
  underline: false,
  color: [1, 1, 1],
  size: 32,
  outline: 0,
  outlineColor: [0, 0, 0],
};

function opaqueCount(pixels: Uint8Array | Uint8ClampedArray): number {
  let count = 0;
  for (let i = 3; i < pixels.length; i += 4) {
    if ((pixels[i] ?? 0) > 8) count += 1;
  }
  return count;
}

describe("rasterizeBitmapGlyph", () => {
  it("measures every glyph without a scratch of its own on one canvas per document, each caller from a reset context", () => {
    const previous = (globalThis as { document?: unknown }).document;
    type Context = { font: string; textAlign: string; resets: number; reset(): void; measureText(text: string): object };
    const created: Array<{ getContext: () => Context | null }> = [];
    const contexts: Context[] = [];
    const seen: Array<{ font: string; textAlign: string }> = [];
    let makeContext = (): Context | null => {
      const context: Context = {
        font: "10px sans-serif", textAlign: "start", resets: 0,
        reset() { this.resets += 1; this.font = "10px sans-serif"; this.textAlign = "start"; },
        measureText() { seen.push({ font: this.font, textAlign: this.textAlign }); return { width: 8, fontBoundingBoxAscent: 16, fontBoundingBoxDescent: 4 }; },
      };
      contexts.push(context);
      return context;
    };
    const host: { createElement: () => unknown } = {
      createElement: () => {
        const make = makeContext;
        const canvas = { width: 1, height: 1, ownerDocument: host, getContext: () => make() };
        created.push(canvas);
        return canvas;
      },
    };
    (globalThis as { document: unknown }).document = host;
    try {
      forgetRasterizedGlyphs();
      for (const ch of "abc") measureBitmapGlyph(ch, STYLE);
      expect(created).toHaveLength(1);
      // Another caller left state behind: each later caller's context is reset before it is handed out.
      const resets = contexts[0]!.resets;
      contexts[0]!.textAlign = "center";
      measureBitmapGlyph("d", STYLE);
      expect(contexts[0]!.resets).toBeGreaterThan(resets);
      // Canvases now make their contexts another way (a test mocking getContext): a new canvas, not the old context.
      makeContext = () => null;
      for (const canvas of created) canvas.getContext = () => null;
      measureBitmapGlyph("e", STYLE);
      // No context is not kept: one that can be made later is used.
      makeContext = () => ({ ...contexts[0]!, font: "", textAlign: "start", resets: 0 });
      measureBitmapGlyph("f", STYLE);
      expect(created.length).toBeGreaterThanOrEqual(3);
      expect(seen.length).toBeGreaterThan(4);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(globalThis, "document");
      else (globalThis as { document: unknown }).document = previous;
      forgetRasterizedGlyphs();
    }
  });

  it("draws ink as the outline, except a bold the canvas makes itself, and measures at the font's own advance", () => {
    const { engine, scene } = createTestEngine();
    const previous = (globalThis as { document?: unknown }).document;
    const drawn: string[] = [];
    const context = {
      font: "", textRendering: "auto", textBaseline: "", textAlign: "", fillStyle: "", strokeStyle: "", lineJoin: "", miterLimit: 0, lineWidth: 0,
      // As a canvas whose advances depend on the setting (rounded to whole pixels by default, say).
      measureText() { return { width: this.textRendering === "auto" ? 60 : 50, fontBoundingBoxAscent: 80, fontBoundingBoxDescent: 20 }; },
      setTransform() {}, clearRect() {},
      fillText() { drawn.push(`fill ${this.textRendering}`); }, strokeText() { drawn.push(`stroke ${this.textRendering}`); },
      // A letter's shape: ink in half of the cell.
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255, 0, w * Math.floor(h / 2) * 4) }),
    };
    (globalThis as { document: unknown }).document = {
      createElement: () => ({ width: 1, height: 1, getContext: () => context }),
      fonts: [{ family: '"Regular Only"', weight: "400" }, { family: "Variable", weight: "100 900" }, { family: "Bold File", weight: "bold" }],
    };
    try {
      forgetRasterizedGlyphs();
      const scratch = {};
      const draw = (style: Partial<RichTextStyle>, stack: string) => {
        drawn.length = 0;
        rasterizeBitmapGlyph("A", { ...STYLE, ...style }, stack, undefined, undefined, scratch);
        return [...new Set(drawn)];
      };
      const outline = ["fill geometricPrecision"], byDefault = ["fill auto"];
      expect(draw({}, '"Regular Only", sans-serif')).toEqual(outline);
      expect(draw({ italic: true }, '"Regular Only", sans-serif')).toEqual(outline);
      expect(draw({ outline: 2 }, '"Regular Only", sans-serif')).toEqual(["stroke geometricPrecision", "fill geometricPrecision"]);
      expect(draw({ bold: true }, '"Regular Only", "Variable", sans-serif')).toEqual(byDefault);
      // These bring a bold of their own; a system family is taken to.
      for (const stack of ['"Variable", "Regular Only"', "'Bold File'", "sans-serif"]) expect(draw({ bold: true }, stack), stack).toEqual(outline);
      // A Scene Layer whose cut-outs are hard draws at the platform's weight, in cells of its own.
      configureOverlayPaintOrder(scene, new OverlayPaintOrder(), RENDERING_GROUP.background);
      const inScene = (hard: boolean) => {
        setOverlayHardCutouts(scene, hard);
        drawn.length = 0;
        createText2DMesh(scene, "text", { text: "Z", fontAssetGuid: "font" }, { fontCssStackByGuid: new Map([["font", '"Regular Only"']]) } as never).dispose();
        return [...new Set(drawn)];
      };
      expect([inScene(false), inScene(true)]).toEqual([outline, byDefault]);
      // On the canvas glyphs were just drawn with, a new one still measures as before: 50 px at 100 px, plus the padding.
      const measured = measureBitmapGlyph("B", { ...STYLE, size: 100 }, '"Regular Only"', scratch);
      expect(measured.layoutWidth).toBe(54);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(globalThis, "document");
      else (globalThis as { document: unknown }).document = previous;
      forgetRasterizedGlyphs();
      scene.dispose();
      engine.dispose();
    }
  });

  it("advances an upright and an italic glyph by the font's own advance where the canvas hints both to whole pixels", () => {
    const previous = (globalThis as { document?: unknown }).document;
    // Onest's "a" at 100 px, as Chromium measures it where the platform hints text fully.
    const context = {
      font: "", textRendering: "auto", textBaseline: "", textAlign: "",
      measureText() {
        const hinted = this.font.startsWith("italic") ? 55 : 56;
        return { width: this.textRendering === "geometricPrecision" ? 55.5 : hinted, fontBoundingBoxAscent: 97, fontBoundingBoxDescent: 31 };
      },
    };
    (globalThis as { document: unknown }).document = { createElement: () => ({ width: 1, height: 1, getContext: () => context }) };
    try {
      forgetRasterizedGlyphs();
      const metrics = text2DGlyphMetrics({ stack: '"Onest"', pixelSize: 0 }, canvasText2DFontSource);
      for (const italic of [false, true]) expect(metrics.measureGlyph("a", { ...STYLE, size: 32, italic }).advance, `italic ${italic}`).toBeCloseTo(17.76, 6);
      // A pixel font measures on the same canvas at its default.
      expect(context.textRendering).toBe("auto");
    } finally {
      if (previous === undefined) Reflect.deleteProperty(globalThis, "document");
      else (globalThis as { document: unknown }).document = previous;
      forgetRasterizedGlyphs();
    }
  });

  it("paints letter-shaped alpha, not a solid rectangle", () => {
    const cell = rasterizeBitmapGlyph("A", STYLE);
    const opaque = opaqueCount(cell.pixels);
    const total = cell.width * cell.height;
    expect(opaque).toBeGreaterThan(0);
    expect(opaque).toBeLessThan(total);
  });

  it("strokes the software outline Outline pixels past the glyph, not one dot", () => {
    // Size 32 scales each 5x7 dot to 5px, so a one-dot outline would be 5px wide.
    const outlineWidth = (outline: number) => {
      const cell = rasterizeBitmapGlyph("I", { ...STYLE, outline });
      let opaque = cell.width;
      let ink = cell.width;
      for (let y = 0; y < cell.height; y++) {
        for (let x = 0; x < cell.width; x++) {
          const i = (y * cell.width + x) * 4;
          if (cell.pixels[i + 3] === 0) continue;
          opaque = Math.min(opaque, x);
          if (cell.pixels[i] === 255) ink = Math.min(ink, x);
        }
      }
      return ink - opaque;
    };
    expect(outlineWidth(1)).toBe(1);
    expect(outlineWidth(3)).toBe(3);
  });

  function withMockCanvas(
    getImageData: (w: number, h: number) => Uint8ClampedArray,
    run: () => void,
    width: () => number = () => 16,
    baselineSensitive = false,
  ): void {
    const previous = (globalThis as { document?: unknown }).document;
    (globalThis as { document: unknown }).document = {
      createElement: () => ({
        width: 1,
        height: 1,
        getContext() {
          return {
            font: "",
            textBaseline: "alphabetic",
            textAlign: "left",
            fillStyle: "",
            strokeStyle: "",
            lineJoin: "",
            miterLimit: 0,
            lineWidth: 0,
            // Metrics follow the font's size as a canvas's do; the fixture's numbers are those of a 32 px font.
            measureText() {
              const scale = Number(/([\d.]+)px/.exec(this.font)?.[1] ?? 32) / 32;
              return {
                width: width() * scale,
                actualBoundingBoxAscent: (baselineSensitive && this.textBaseline === "top" ? -4 : 16) * scale,
                actualBoundingBoxDescent: (baselineSensitive && this.textBaseline === "top" ? 28 : 4) * scale,
                // The face's line box about the alphabetic baseline, whatever the baseline asked for.
                fontBoundingBoxAscent: 16 * scale,
                fontBoundingBoxDescent: 4 * scale,
              };
            },
            clearRect() {},
            fillText() {},
            strokeText() {},
            setTransform() {},
            getImageData: (_x: number, _y: number, w: number, h: number) => ({
              data: getImageData(w, h),
            }),
          };
        },
      }),
    };
    try {
      run();
    } finally {
      if (previous === undefined) {
        Reflect.deleteProperty(globalThis, "document");
      } else {
        (globalThis as { document: unknown }).document = previous;
      }
    }
  }

  it("uses the raster baseline during preflight so stable native metrics remain admissible", () => {
    let readbacks = 0;
    withMockCanvas((w, h) => { readbacks += 1; return new Uint8ClampedArray(w * h * 4); }, () => {
      const glyph = rasterizeBitmapGlyph("A", STYLE);
      expect(opaqueCount(glyph.pixels)).toBeGreaterThan(0);
      expect(readbacks).toBe(1);
    }, () => 16, true);
  });

  it("centers inline images on painted letters rather than transparent canvas padding", () => {
    const { engine, scene } = createTestEngine();
    try {
      withMockCanvas((w, h) => {
        const pixels = new Uint8ClampedArray(w * h * 4);
        // Numeric alpha fixture: visible rows [2, 8), above the 24 px cell's center (the face's 16 + 4 px line box and padding).
        for (let y = 2; y < 8; y++) {
          pixels[(y * w + 3) * 4 + 3] = 255;
        }
        return pixels;
      }, () => {
        const mesh = createText2DMesh(scene, "inline", {
          text: "A[img=small size=14][img=large size=48]A",
          size: 32,
          wrapWidth: 0,
          wrapHeight: 0,
        }, {}, { rich: true });
        // The two letters are one batch mesh; each image is its own plane.
        const images = mesh.getChildMeshes().filter((child) => child.metadata?.text2dSource === "image");
        const letters = text2DMeshLayout(mesh)!.items.filter((item) => item.kind === "glyph");
        expect(images).toHaveLength(2);
        // Ink center is 5 px from the top, so it sits 7 px above quad center.
        expect(images[0]?.position.y).toBeCloseTo(7);
        expect(images[1]?.position.y).toBeCloseTo(7);
        expect(letters).toHaveLength(2);
        expect(letters[0]!.y).toBeCloseTo(0);
        expect(letters[1]!.y).toBeCloseTo(0);
      }, () => 16, true);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("rejects changed canvas metrics before allocating glyph pixels", () => {
    let measurements = 0;
    let readbacks = 0;
    withMockCanvas((w, h) => { readbacks += 1; return new Uint8ClampedArray(w * h * 4); }, () => {
      const preflight = measureBitmapGlyph("A", STYLE);
      // A face loaded between the preflight and the paint: the glyph measures again, wider than it was allocated.
      forgetRasterizedGlyphs();
      expect(() => rasterizeBitmapGlyph("A", STYLE, "sans-serif", { maxTextureSize: 64, maxWorkingBytes: 1_000_000 }, preflight)).toThrow(/allocation limit/i);
      expect(readbacks).toBe(0);
    }, () => ++measurements === 1 ? 16 : 1000);
  });

  it("falls back to the 5x7 bitmap when canvas paints a solid rectangle", () => {
    withMockCanvas((w, h) => {
      const data = new Uint8ClampedArray(w * h * 4);
      data.fill(255);
      return data;
    }, () => {
      const cell = rasterizeBitmapGlyph("A", STYLE);
      const opaque = opaqueCount(cell.pixels);
      const total = cell.width * cell.height;
      expect(opaque).toBeGreaterThan(0);
      expect(opaque).toBeLessThan(total * 0.9);
    });
  });

  it("keeps the face's own narrow solid glyphs (a bold I, l, |, .) in every variant, never the 5x7 bitmap", () => {
    // As Chromium paints a bold sans "I" at 44 px: a solid bar 8 of the 13 inner columns wide and 31 of the 50 inner
    // rows tall. A narrower glyph or a shorter one ("." or "i") is the same bar, smaller.
    const bar = (columns: number, rows: number) => (w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4), pad = 2, top = pad + Math.round((h - pad * 2) * 0.2);
      for (let y = top; y < top + Math.round((h - pad * 2) * rows); y++) {
        for (let x = pad; x < pad + Math.max(1, Math.round((w - pad * 2) * columns)); x++) data[(y * w + x) * 4 + 3] = 255;
      }
      return data;
    };
    const glyphs: Array<[string, number, number]> = [["I", 0.62, 0.62], ["l", 0.54, 0.64], ["i", 0.54, 0.64], ["1", 0.76, 0.62], ["|", 0.46, 0.84], [".", 0.54, 0.14]];
    for (const [ch, columns, rows] of glyphs) {
      for (const [bold, italic] of [[false, false], [true, false], [false, true], [true, true]] as const) {
        withMockCanvas(bar(columns, rows), () => {
          forgetRasterizedGlyphs();
          const style = { ...STYLE, size: 44, bold, italic };
          const cell = rasterizeBitmapGlyph(ch, style);
          // The face's cell (its 0.28 em advance and line box, a quarter of the size wider on each side for an italic), with
          // the bar's pixels: not the 5x7 face's 27 × 37 cell.
          const raw = { width: 28, ascent: 50, descent: 12.5 };
          expect([cell.width, cell.height], `${ch} bold ${bold} italic ${italic}`).toEqual([Math.ceil(raw.width * 0.44 + 4) + (italic ? 22 : 0), Math.ceil((raw.ascent + raw.descent) * 0.44 + 4)]);
          expect(opaqueCount(cell.pixels)).toBe(opaqueCount(bar(columns, rows)(cell.width, cell.height)));
        }, () => 28 * 32 / 100);
      }
    }
  });

  it("falls back to the 5x7 bitmap when canvas paints a solid glyph box with padding", () => {
    withMockCanvas((w, h) => {
      const data = new Uint8ClampedArray(w * h * 4);
      const inset = 2;
      for (let y = inset; y < h - inset; y++) {
        for (let x = inset; x < w - inset; x++) {
          const i = (y * w + x) * 4;
          data[i] = 255;
          data[i + 1] = 255;
          data[i + 2] = 255;
          data[i + 3] = 255;
        }
      }
      return data;
    }, () => {
      const cell = rasterizeBitmapGlyph("A", STYLE);
      // 5×7 at size 32: scale 5, plus 1px pad each side.
      expect(cell.width).toBe(5 * 5 + 2);
      expect(cell.height).toBe(7 * 5 + 2);
    });
  });

  it("keys unique cells by glyph, size, weight, and color", () => {
    expect(bitmapGlyphKey("A", STYLE, "sans-serif")).not.toBe(
      bitmapGlyphKey("B", STYLE, "sans-serif"),
    );
    expect(bitmapGlyphKey("A", { ...STYLE, bold: true }, "sans-serif")).not.toBe(
      bitmapGlyphKey("A", STYLE, "sans-serif"),
    );
  });
});

describe("the keys kept with a look", () => {
  /** A key as it was put together at each asking. */
  const composed = (ch: string, style: RichTextStyle, stack: string) => [
    ch, Math.round(style.size), style.bold ? "1" : "0", style.italic ? "1" : "0", Math.round(style.outline * 10) / 10,
    style.color.map((c) => Math.round(c * 255)).join(","), style.outlineColor.map((c) => Math.round(c * 255)).join(","), stack,
  ].join("|");

  it("are those of the style and font asked for, whichever were asked for before, and more looks than are kept", () => {
    // Each differs from the first in one value, some in less than an atlas key tells apart.
    const styles: RichTextStyle[] = [
      STYLE, { ...STYLE, size: 32.3 }, { ...STYLE, size: 20 }, { ...STYLE, bold: true }, { ...STYLE, italic: true }, { ...STYLE, outline: 2 }, { ...STYLE, outline: 2.04 },
      { ...STYLE, color: [1, 0.5, 1] }, { ...STYLE, color: [1, 1, 0.5] }, { ...STYLE, outlineColor: [0.5, 0, 0] }, { ...STYLE, outlineColor: [0, 0, 0.5] },
    ];
    const asked = ["sans-serif", "Onest", "'A Font', serif"].flatMap((stack) => styles.map((style) => ({ style, stack })));
    for (let round = 0; round < 3; round += 1)
      for (let at = 0; at < asked.length; at += 1) {
        const { style, stack } = asked[(at * 7 + round) % asked.length]!;
        for (const ch of ["A", "g", "é", "👍🏽", "|"]) expect(bitmapGlyphKey(ch, { ...style }, stack)).toBe(composed(ch, style, stack));
      }
  });

  it("tell a measure and a cell apart by the exact size, the outline and the density of texels", () => {
    const size = (style: RichTextStyle, scale = 1) => measureBitmapGlyph("A", style, "sans-serif", undefined, scale);
    const cell = (style: RichTextStyle, scale = 1) => glyphCellIdentity(rasterizeBitmapGlyph("A", style, "sans-serif", undefined, undefined, undefined, scale));
    expect(size({ ...STYLE })).toBe(size({ ...STYLE }));
    expect(cell({ ...STYLE })).toBe(cell({ ...STYLE }));
    for (const other of [{ ...STYLE, size: 32.3 }, { ...STYLE, outline: 0.04 }]) {
      expect(bitmapGlyphKey("A", other, "sans-serif")).toBe(bitmapGlyphKey("A", STYLE, "sans-serif"));
      expect(size(other)).not.toBe(size(STYLE));
      expect(cell(other)).not.toBe(cell(STYLE));
    }
    expect(size(STYLE, 2)).not.toBe(size(STYLE));
    expect(cell(STYLE, 2)).not.toBe(cell(STYLE));
  });
});

describe("rasterized glyphs kept between builds", () => {
  const original = (globalThis as { document?: unknown }).document;
  afterEach(() => {
    if (original === undefined) Reflect.deleteProperty(globalThis, "document");
    else (globalThis as { document: unknown }).document = original;
  });

  /**
   * Installs a document whose canvas counts the glyphs it measures and reads back. Every glyph measures `width` by
   * `ascent + descent` and paints a thin stroke, which is letter-shaped ink. `fontsLoaded` is the document telling
   * that its font faces finished loading.
   */
  function countingCanvas(metrics = { width: 16, ascent: 16, descent: 4 }) {
    const counts = { measured: 0, read: 0 };
    const listeners: Array<() => void> = [];
    (globalThis as { document: unknown }).document = {
      fonts: { addEventListener: (type: string, listener: () => void) => { if (type === "loadingdone") listeners.push(listener); } },
      createElement: () => ({
        width: 1,
        height: 1,
        getContext: () => ({
          font: "", textBaseline: "top", textAlign: "left", fillStyle: "", strokeStyle: "", lineJoin: "", miterLimit: 0, lineWidth: 0,
          // The metrics are a 32 px font's, following the size the font asks for as a canvas's do.
          measureText(this: { font: string }) {
            counts.measured += 1;
            const scale = Number(/([\d.]+)px/.exec(this.font)?.[1] ?? 32) / 32;
            return { width: metrics.width * scale, actualBoundingBoxAscent: metrics.ascent * scale, actualBoundingBoxDescent: metrics.descent * scale,
              fontBoundingBoxAscent: metrics.ascent * scale, fontBoundingBoxDescent: metrics.descent * scale };
          },
          clearRect() {},
          fillText() {},
          strokeText() {},
          setTransform() {},
          getImageData: (_x: number, _y: number, w: number, h: number) => {
            counts.read += 1;
            const data = new Uint8ClampedArray(w * h * 4);
            for (let y = 6; y < 18; y++) data[(y * w + 3) * 4 + 3] = 255;
            return { data };
          },
        }),
      }),
    };
    return { counts, fontsLoaded: () => { for (const listener of listeners) listener(); } };
  }

  it("measures and reads a glyph back from the canvas once, whatever draws it again", () => {
    const { counts } = countingCanvas();
    const first = rasterizeBitmapGlyph("A", STYLE);
    // Measured once, at the reference size its cell is scaled from, both for its cell and where it is painted.
    expect(counts).toEqual({ measured: 1, read: 1 });
    const again = rasterizeBitmapGlyph("A", STYLE);
    expect(counts).toEqual({ measured: 1, read: 1 });
    expect(again.pixels).toBe(first.pixels);
    expect([again.width, again.height]).toEqual([20, 24]);
  });

  it.each([
    { title: "another character", ch: "B", style: STYLE, stack: "sans-serif" },
    { title: "another colour", ch: "A", style: { ...STYLE, color: [1, 0, 0] as [number, number, number] }, stack: "sans-serif" },
    { title: "another size", ch: "A", style: { ...STYLE, size: 33 }, stack: "sans-serif" },
    { title: "a size the atlas key rounds to the same", ch: "A", style: { ...STYLE, size: 32.4 }, stack: "sans-serif" },
    { title: "another weight", ch: "A", style: { ...STYLE, bold: true }, stack: "sans-serif" },
    { title: "another slant", ch: "A", style: { ...STYLE, italic: true }, stack: "sans-serif" },
    { title: "another outline", ch: "A", style: { ...STYLE, outline: 2 }, stack: "sans-serif" },
    { title: "an outline the atlas key rounds to the same", ch: "A", style: { ...STYLE, outline: 0.04 }, stack: "sans-serif" },
    { title: "another outline colour", ch: "A", style: { ...STYLE, outlineColor: [0, 0, 1] as [number, number, number] }, stack: "sans-serif" },
    { title: "another font", ch: "A", style: STYLE, stack: "serif" },
  ])("draws $title anew", ({ ch, style, stack }) => {
    const { counts } = countingCanvas();
    rasterizeBitmapGlyph("A", STYLE, "sans-serif");
    rasterizeBitmapGlyph(ch, style, stack);
    expect(counts.read).toBe(2);
  });

  it("draws a glyph anew once the document's font faces finish loading", () => {
    const { counts, fontsLoaded } = countingCanvas();
    rasterizeBitmapGlyph("A", STYLE);
    fontsLoaded();
    rasterizeBitmapGlyph("A", STYLE);
    expect(counts.read).toBe(2);
  });

  it("draws a glyph anew when a registered Font's face loads, is replaced or leaves", async () => {
    const { counts } = countingCanvas();
    const faces: FontFaceLike[] = [];
    const registry = new FontRegistry({
      create: (family) => { const face: FontFaceLike = { family, load: async () => face }; return face; },
      add: (face) => { faces.push(face); },
      delete: (face) => { faces.splice(faces.indexOf(face), 1); },
    });
    const draws = () => { rasterizeBitmapGlyph("A", STYLE, "Game Font"); return counts.read; };
    expect(draws()).toBe(1);
    // Drawn so far from the fallback font: the face can draw it now.
    await registry.register({ guid: "font-1", family: "Game Font", bytes: new Uint8Array([1]) });
    expect(draws()).toBe(2);
    expect(draws()).toBe(2);
    await registry.register({ guid: "font-1", family: "Game Font", bytes: new Uint8Array([2]) });
    expect(draws()).toBe(3);
    registry.unregister("font-1");
    expect(faces).toEqual([]);
    expect(draws()).toBe(4);
  });

  it("draws a glyph anew on another document's canvas", () => {
    const first = countingCanvas();
    rasterizeBitmapGlyph("A", STYLE);
    const second = countingCanvas();
    rasterizeBitmapGlyph("A", STYLE);
    expect([first.counts.read, second.counts.read]).toEqual([1, 1]);
  });

  it("holds a kept glyph to the limits of whoever asks for it", () => {
    countingCanvas();
    rasterizeBitmapGlyph("A", STYLE);
    // The 20 x 24 cell is wider than this caller's largest texture.
    expect(() => rasterizeBitmapGlyph("A", STYLE, "sans-serif", { maxTextureSize: 16, maxWorkingBytes: 1_000_000 })).toThrow(/allocation limit/i);
  });

  it("keeps no more than 4096 glyphs", () => {
    countingCanvas();
    // A kept glyph answers with the measurement it kept; a dropped one is measured anew.
    const measure = (index: number) => measureBitmapGlyph(String.fromCodePoint(0x4e00 + index), STYLE);
    const kept = Array.from({ length: 4096 }, (_, index) => measure(index));
    expect(measure(0)).toBe(kept[0]);
    // One more drops the glyph measured longest ago, which glyph 0 no longer is.
    measure(4096);
    expect(measure(0)).toBe(kept[0]);
    expect(measure(1)).not.toBe(kept[1]);
  });

  it("keeps the glyphs drawn most recently when they outgrow its 8 MB", () => {
    // Each cell is 720 x 712 texels, 2,050,560 bytes: four fit.
    const { counts } = countingCanvas({ width: 716, ascent: 500, descent: 208 });
    const draws = (ch: string) => { rasterizeBitmapGlyph(ch, STYLE); return counts.read; };
    expect(["A", "B", "C", "D"].map(draws)).toEqual([1, 2, 3, 4]);
    expect(draws("A")).toBe(4);
    // A fifth makes room by dropping B, the one drawn longest ago.
    expect(draws("E")).toBe(5);
    expect(draws("A")).toBe(5);
    expect(draws("B")).toBe(6);
  });
});

describe("bitmap glyph texels", () => {
  const original = (globalThis as { document?: unknown }).document;
  const originalRatio = (globalThis as { devicePixelRatio?: unknown }).devicePixelRatio;
  afterEach(() => {
    if (original === undefined) Reflect.deleteProperty(globalThis, "document");
    else (globalThis as { document: unknown }).document = original;
    if (originalRatio === undefined) Reflect.deleteProperty(globalThis, "devicePixelRatio");
    else (globalThis as { devicePixelRatio: unknown }).devicePixelRatio = originalRatio;
  });

  /**
   * A canvas measuring every glyph 20 × 24 px (a 16 + 4 px line box at 32 px) that reads back `paint`'s straight RGBA
   * for the texels asked for, and records the transform the glyph was drawn under.
   */
  function canvas(paint: (data: Uint8ClampedArray, width: number, height: number) => void) {
    const drawn: { transform: number[] } = { transform: [] };
    (globalThis as { document: unknown }).document = {
      createElement: () => ({
        width: 1,
        height: 1,
        getContext: () => ({
          font: "", textBaseline: "alphabetic", textAlign: "left", fillStyle: "", strokeStyle: "", lineJoin: "", miterLimit: 0, lineWidth: 0,
          measureText(this: { font: string }) {
            const scale = Number(/([\d.]+)px/.exec(this.font)?.[1] ?? 32) / 32;
            return { width: 16 * scale, actualBoundingBoxAscent: 16 * scale, actualBoundingBoxDescent: 4 * scale,
              fontBoundingBoxAscent: 16 * scale, fontBoundingBoxDescent: 4 * scale };
          },
          setTransform: (...values: number[]) => { drawn.transform.push(values[0]!); },
          clearRect() {},
          strokeText() {},
          fillText() {},
          getImageData: (_x: number, _y: number, width: number, height: number) => {
            const data = new Uint8ClampedArray(width * height * 4);
            paint(data, width, height);
            return { data };
          },
        }),
      }),
    };
    return drawn;
  }

  const texel = (cell: { width: number; pixels: Uint8ClampedArray }, x: number, y: number) =>
    Array.from(cell.pixels.subarray((y * cell.width + x) * 4, (y * cell.width + x) * 4 + 4));

  it("colour the transparent texels beside ink as the ink, weighted by its alpha, so filtering mixes in no black", () => {
    // Straight RGBA as a canvas reads it back: opaque red ink in column 3 and a third-opaque blue edge in column 5,
    // rows 6 to 17; every other texel transparent black.
    canvas((data, width) => {
      for (let y = 6; y < 18; y++) {
        data.set([255, 0, 0, 255], (y * width + 3) * 4);
        data.set([0, 0, 255, 85], (y * width + 5) * 4);
      }
    });
    const cell = rasterizeBitmapGlyph("A", { ...STYLE, color: [1, 0, 0] });
    expect([cell.width, cell.height]).toEqual([20, 24]);
    // Beside the red ink only, and above it.
    expect(texel(cell, 2, 10)).toEqual([255, 0, 0, 0]);
    expect(texel(cell, 3, 5)).toEqual([255, 0, 0, 0]);
    // Between the two: (255 × 255, 0, 255 × 85) / (255 + 85).
    expect(texel(cell, 4, 10)).toEqual([191, 0, 64, 0]);
    expect(texel(cell, 4, 5)).toEqual([191, 0, 64, 0]);
    // Beside the blue edge only.
    expect(texel(cell, 6, 10)).toEqual([0, 0, 255, 0]);
    // Ink keeps its own texels, and texels away from ink stay transparent black.
    expect(texel(cell, 3, 10)).toEqual([255, 0, 0, 255]);
    expect(texel(cell, 5, 10)).toEqual([0, 0, 255, 85]);
    expect(texel(cell, 8, 10)).toEqual([0, 0, 0, 0]);
    expect(texel(cell, 3, 3)).toEqual([0, 0, 0, 0]);
  });

  it("colour the transparent texels beside the bundled 5 × 7 face as it, with no canvas", () => {
    (globalThis as { document?: unknown }).document = undefined;
    const cell = rasterizeBitmapGlyph("I", { ...STYLE, color: [0, 1, 0] });
    let inkBeside = 0;
    for (let y = 0; y < cell.height; y++) {
      for (let x = 0; x < cell.width; x++) {
        const [r, g, b, a] = texel(cell, x, y);
        if (a !== 0) continue;
        // A transparent texel is black, or green beside the green ink.
        expect([r, b]).toEqual([0, 0]);
        if (g === 255) inkBeside += 1;
        else expect(g).toBe(0);
      }
    }
    expect(inkBeside).toBeGreaterThan(0);
  });

  it("are drawn `scale` to a text pixel, in a cell that many times larger whose ink bounds stay in text pixels", () => {
    // Ink in the cell's rows a quarter and three quarters down: rows 6 to 17 of 24 text pixels.
    const drawn = canvas((data, width, height) => {
      for (let y = height / 4; y < (height * 3) / 4; y++) data.set([255, 255, 255, 255], (y * width + 3) * 4);
    });
    const single = rasterizeBitmapGlyph("A", STYLE);
    const double = rasterizeBitmapGlyph("A", STYLE, undefined, undefined, undefined, undefined, 2);
    expect([single.width, single.height]).toEqual([20, 24]);
    expect([double.width, double.height]).toEqual([40, 48]);
    // The glyph was drawn under a 2× transform, and the canvas set back to texels to read it.
    expect(drawn.transform).toEqual([1, 1, 2, 1]);
    expect(double.inkBounds).toEqual({ top: 6, bottom: -6 });
    expect(single.inkBounds).toEqual({ top: 6, bottom: -6 });
    // Its preflight budgets the texels it draws.
    const measured = measureBitmapGlyph("A", STYLE, undefined, undefined, 2);
    expect([measured.width, measured.height, measured.layoutWidth, measured.layoutHeight]).toEqual([40, 48, 20, 24]);
    // The atlas keeps the two apart.
    expect(glyphCellIdentity(double)).not.toBe(glyphCellIdentity(single));
  });

  it.each([
    { ratio: undefined, scale: 1 },
    { ratio: 1, scale: 1 },
    { ratio: 1.25, scale: 1 },
    { ratio: 1.5, scale: 2 },
    { ratio: 2, scale: 2 },
    { ratio: 3, scale: 3 },
    { ratio: 4, scale: 3 },
    { ratio: Number.NaN, scale: 1 },
  ])("are drawn $scale to a text pixel at device pixel ratio $ratio", ({ ratio, scale }) => {
    if (ratio === undefined) Reflect.deleteProperty(globalThis, "devicePixelRatio");
    else (globalThis as { devicePixelRatio: unknown }).devicePixelRatio = ratio;
    expect(bitmapGlyphRasterScale()).toBe(scale);
  });

  it("are drawn at a Scene Layer's scale in its Scene, from the device scale up to 8, and at the device scale elsewhere", () => {
    const layer = createTestEngine();
    const other = createTestEngine();
    try {
      let scale = 6;
      setSceneGlyphRasterScale(layer.scene, () => scale);
      (globalThis as { devicePixelRatio: unknown }).devicePixelRatio = 2;
      expect(bitmapGlyphRasterScale(layer.scene)).toBe(6);
      expect(bitmapGlyphRasterScale(other.scene)).toBe(2);
      expect(bitmapGlyphRasterScale()).toBe(2);
      scale = 1;
      expect(bitmapGlyphRasterScale(layer.scene)).toBe(2);
      scale = 12;
      expect(bitmapGlyphRasterScale(layer.scene)).toBe(8);
      scale = 4.4;
      expect(bitmapGlyphRasterScale(layer.scene)).toBe(4);
      scale = Number.NaN;
      expect(bitmapGlyphRasterScale(layer.scene)).toBe(2);
      (globalThis as { devicePixelRatio: unknown }).devicePixelRatio = 4;
      scale = 1;
      expect(bitmapGlyphRasterScale(layer.scene)).toBe(3);
      setSceneGlyphRasterScale(layer.scene, null);
      scale = 6;
      expect(bitmapGlyphRasterScale(layer.scene)).toBe(3);
    } finally {
      for (const handle of [layer, other]) {
        handle.scene.dispose();
        handle.engine.dispose();
      }
    }
  });
});

describe("resolveText2DFontStack", () => {
  it("prefers the Font guid stack, then the project stack, then sans-serif", () => {
    const assets = {
      fontCssStack: '"Project Face", sans-serif',
      fontCssStackByGuid: new Map([["font-1", '"Display", sans-serif']]),
    };
    expect(resolveText2DFontStack("font-1", assets)).toBe('"Display", sans-serif');
    expect(resolveText2DFontStack("missing", assets)).toBe(
      '"Project Face", sans-serif',
    );
    expect(resolveText2DFontStack(null)).toBe("sans-serif");
  });
});

describe("planBitmapGlyphAtlas", () => {
  it("rejects invalid dimensions and budgets including the retained representation", () => {
    const limits = { maxTextureSize: 64, maxWorkingBytes: 1024 };
    for (const width of [NaN, Infinity, -1, Number.MAX_SAFE_INTEGER]) {
      expect(() => planBitmapGlyphAtlas([{ key: "A", width, height: 8 }], limits)).toThrow(/allocation limit/i);
    }
    expect(planBitmapGlyphAtlas([{ key: "A", width: 2, height: 2 }], limits)).toBeTruthy();
    expect(() => planBitmapGlyphAtlas([{ key: "A", width: 2, height: 2 }], { ...limits, retainedBytes: 900 })).toThrow(/allocation limit/i);
  });

  it("budgets a text's cells as the smallest atlas that would hold them alone", () => {
    const limits = { maxTextureSize: 256, maxWorkingBytes: 1024 * 1024 };
    const cells = [{ key: "a", width: 8, height: 8 }, { key: "b", width: 8, height: 8 }];
    // Two 8 x 8 cells stack in a 16 x 32 atlas: 512 bytes of cells, 512 of staging, 4096 of atlas on CPU and GPU.
    expect(planBitmapGlyphAtlas(cells, limits)).toMatchObject({ width: 16, height: 32, workingBytes: 5120 });
    expect(() => planBitmapGlyphAtlas(cells, { ...limits, maxWorkingBytes: 5119 })).toThrow(/allocation limit/i);
    expect(planBitmapGlyphAtlas([], limits)).toBeNull();
  });
});

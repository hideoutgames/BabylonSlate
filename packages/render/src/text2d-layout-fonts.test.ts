import { afterEach, describe, expect, it } from "vitest";
import { layoutText2DComponent, mergeText2DLayoutFonts, text2DTableFontSource, type Text2DGlyphRequest, type Text2DLayoutFonts } from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { createText2DMesh, text2DMeshLayout } from "./text2d-mesh";
import { FontRegistry, type FontFaceHost } from "./font-registry";
import { canvasText2DFontSource, rasterizeBitmapGlyph } from "./text2d-bitmap";
import { measureText2DLayoutFonts, text2DFontCatalogOf, type Text2DLayoutFontAssets } from "./text2d-layout-fonts";

/**
 * A document whose canvas measures each glyph by its code and the font's size, as a real face does, and paints a thin
 * stroke (letter-shaped ink): the renderer and layout both read it.
 */
function installCanvas(): void {
  const px = (font: string) => Number(/([\d.]+)px/.exec(font)?.[1] ?? 10);
  (globalThis as { document: unknown }).document = {
    createElement: () => ({
      width: 1, height: 1,
      getContext: () => ({
        font: "", textBaseline: "top", textAlign: "left", fillStyle: "", strokeStyle: "", lineJoin: "", miterLimit: 0, lineWidth: 0,
        /** Where the last letter was drawn: its capitals' ink, 0.7 em tall, stands on the alphabetic baseline. */
        ink: [0, 0] as [number, number],
        measureText(this: { font: string }, text: string) {
          const size = px(this.font), bold = this.font.includes(" 700 ") ? 1.1 : 1;
          const width = [...text].reduce((sum, ch) => sum + ((ch.codePointAt(0)! % 7) + 4) / 10 * size * bold, 0);
          return { width, actualBoundingBoxAscent: size * 0.7, actualBoundingBoxDescent: size * 0.2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: width,
            fontBoundingBoxAscent: size * 0.8, fontBoundingBoxDescent: size * 0.2 };
        },
        clearRect() {}, strokeText() {}, setTransform() {},
        fillText(this: { font: string; textBaseline: string; ink: [number, number] }, _text: string, _x: number, y: number) {
          const size = px(this.font), baseline = this.textBaseline === "alphabetic" ? y : y + size * 0.8;
          this.ink = [Math.round(baseline - size * 0.7), Math.round(baseline)];
        },
        getImageData(this: { ink: [number, number] }, _x: number, _y: number, w: number, h: number) {
          const data = new Uint8ClampedArray(w * h * 4);
          for (let y = Math.max(0, this.ink[0]); y < Math.min(h, this.ink[1]); y++) data[(y * w + 2) * 4 + 3] = 255;
          return { data };
        },
      }),
    }),
  };
}

const MSDF_JSON = new TextEncoder().encode(JSON.stringify({
  info: { size: 32 }, common: { scaleW: 128, scaleH: 128 },
  chars: [..."Hello MSDF"].map((ch, index) => ({ id: ch.codePointAt(0), x: index * 10, y: 0, width: ch === " " ? 0 : 14 + index % 3, height: 20, xoffset: 1, yoffset: 4, xadvance: 15 + index % 4 })),
}));
const assets: Text2DLayoutFontAssets & { pixelsPerUnit: number } = {
  pixelsPerUnit: 100,
  fontCssStack: "\"Body\", sans-serif",
  fontCssStackByGuid: new Map([["body", "\"Body\", sans-serif"], ["msdf", "\"Atlas\", sans-serif"], ["pixel", "\"Pixel\", monospace"]]),
  fontPixelSizeByGuid: new Map([["pixel", 12]]),
  fontMsdfJson: new Map([["msdf", MSDF_JSON]]),
  fontMsdfPng: new Map([["msdf", new Uint8Array([1])]]),
};

/** The Fonts a load brings, as its faces: this suite's document has no FontFace, so its canvas draws them unregistered. */
const LOADED = ["body", "pixel"].map((guid) => ({ guid, family: guid, bytes: new Uint8Array([1]) }));

const CASES: Array<[string, Record<string, unknown>, boolean]> = [
  ["a single unwrapped line", { text: "Score 1200", size: 32, wrapWidth: 0, wrapHeight: 0 }, false],
  ["explicit line breaks, bold and outline", { text: "Two\nlines here", size: 24, bold: true, outline: 2, wrapWidth: 0, wrapHeight: 0 }, false],
  ["wrapping at a wrap width", { text: "The quick brown fox jumps over the lazy dog", size: 20, wrapWidth: 180, wrapHeight: 0 }, false],
  ["rich text tags and inline images", { text: "[b]Big[/b] [size=48]W[/size][img=icon size=20]\n[i]small[/i]", size: 18, wrapWidth: 0, wrapHeight: 0 }, true],
  ["an MSDF atlas with a missing glyph", { text: "Hello MSDF?", size: 40, fontAssetGuid: "msdf", renderer: "msdf", wrapWidth: 0, wrapHeight: 0 }, false],
  ["a pixel font at Scale 2", { text: "Pixel 12", fontAssetGuid: "pixel", pixelScale: 2, wrapWidth: 0, wrapHeight: 0 }, false],
  ["an Ellipsis line cut at its box", { text: "Continue the adventure", size: 24, wrapWidth: 120, wrapHeight: 0, layoutLineWrap: 0, overflowPolicy: "ellipsis" }, false],
  ["Ellipsis lines a short box drops", { text: "[b]Continue[/b] the adventure today", size: 20, wrapWidth: 110, wrapHeight: 30, overflowPolicy: "ellipsis" }, true],
];

describe("2D Text measured for layout", () => {
  const previous = (globalThis as { document?: unknown }).document;
  afterEach(() => {
    if (previous === undefined) Reflect.deleteProperty(globalThis, "document");
    else (globalThis as { document: unknown }).document = previous;
  });

  it.each(CASES)("equals the renderer's glyph layout for %s, from this document and from the table Play measures", async (_name, properties, rich) => {
    const { engine, scene } = createTestEngine();
    installCanvas();
    try {
      const mesh = createText2DMesh(scene, "text", properties, assets, { rich });
      const drawn = text2DMeshLayout(mesh)!;
      const fonts = text2DFontCatalogOf(assets);
      const measured = layoutText2DComponent(properties, { rich, fonts, source: canvasText2DFontSource });
      expect([measured.width, measured.height]).toEqual([drawn.width, drawn.height]);
      expect(measured.lines).toEqual(drawn.lines);
      // The game worker's measure: the table the host measured at load, glyph for glyph.
      const table = (await measureText2DLayoutFonts(assets, LOADED, [String(properties.text)]))!.table;
      const worker = layoutText2DComponent(properties, { rich, fonts, source: text2DTableFontSource(table) });
      expect([worker.width, worker.height]).toEqual([drawn.width, drawn.height]);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(globalThis, "document");
      else (globalThis as { document: unknown }).document = previous;
      scene.dispose();
      engine.dispose();
    }
  });

  it("centres a single line's capitals on its box, in the box the layout measures", () => {
    const { engine, scene } = createTestEngine();
    installCanvas();
    try {
      const properties = { text: "HI", size: 40, wrapWidth: 0, wrapHeight: 0, alignment: "center" };
      const mesh = createText2DMesh(scene, "label", properties, assets, {});
      const layout = text2DMeshLayout(mesh)!;
      const measured = layoutText2DComponent(properties, { rich: false, fonts: text2DFontCatalogOf(assets), source: canvasText2DFontSource });
      expect(measured.height).toBe(layout.height);
      // Where the capitals' ink is: the drawn cell's ink bounds about the glyph's quad, which the layout centres on the box.
      const item = layout.items.find((entry) => entry.kind === "glyph")!;
      const cell = rasterizeBitmapGlyph("H", item.style, "\"Body\", sans-serif");
      const inkCentre = item.y + (cell.inkBounds!.top + cell.inkBounds!.bottom) / 2 / 100;
      // The box's centre is 0: within a tenth of the letters' size (4 px here) of the capitals' centre.
      expect(Math.abs(inkCentre)).toBeLessThan(0.04);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(globalThis, "document");
      else (globalThis as { document: unknown }).document = previous;
      scene.dispose();
      engine.dispose();
    }
  });

  it("measures the ellipsis with every face, so Play's worker cuts a line where the renderer does", async () => {
    installCanvas();
    const table = (await measureText2DLayoutFonts(assets, [], ["Continue"]))!.table;
    // The texts hold no "…": the base characters bring it, in all four variants.
    for (const variant of table.glyphs["\"Body\", sans-serif"]!) expect(variant["…"]).toBeDefined();
    const properties = { text: "Continue the adventure", size: 24, wrapWidth: 120, wrapHeight: 0, layoutLineWrap: 0, overflowPolicy: "ellipsis" };
    const worker = layoutText2DComponent(properties, { rich: false, fonts: text2DFontCatalogOf(assets), source: text2DTableFontSource(table) });
    expect(worker.items.at(-1)!.ch).toBe("…");
    expect(worker.width).toBeLessThanOrEqual(120);
  });

  it("gives a session the same table whether its Fonts load together or one after another, each measured in its own face", async () => {
    // The canvas draws the first family of a stack that is loaded, at that family's own width (in thousandths of an em).
    const widths: Record<string, number> = { Body: 500, Title: 900, "sans-serif": 300 };
    const loaded = new Set<string>();
    installCanvas();
    const createCanvas = document.createElement.bind(document);
    (globalThis as { document: unknown }).document = { createElement: () => {
      const canvas = createCanvas("canvas"), context = canvas.getContext("2d")!;
      context.measureText = function (this: CanvasRenderingContext2D) {
        const size = Number(/([\d.]+)px/.exec(this.font)![1]);
        const family = this.font.slice(this.font.indexOf("px") + 2).split(",").map((name) => name.trim().replaceAll("\"", "")).find((name) => name === "sans-serif" || loaded.has(name))!;
        const width = widths[family]! / 1000 * size;
        return { width, actualBoundingBoxAscent: size * 0.7, actualBoundingBoxDescent: size * 0.2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: width, fontBoundingBoxAscent: size * 0.8, fontBoundingBoxDescent: size * 0.2 } as TextMetrics;
      };
      return { ...canvas, getContext: () => context };
    } };
    const host: FontFaceHost = {
      create: (family) => { const face = { family, load: async () => { loaded.add(family); return face; } }; return face; },
      add: () => undefined, delete: (face) => { loaded.delete(face.family); },
    };
    const fonts = { fontDefaultGuid: "body", fontCssStack: "\"Body\", sans-serif", fontCssStackByGuid: new Map([["body", "\"Body\", sans-serif"], ["title", "\"Title\", \"Body\", sans-serif"]]) };
    const [body, title] = [["body", "Body"], ["title", "Title"]].map(([guid, family]) => ({ guid: guid!, family: family!, bytes: new Uint8Array([1]) }));
    const session = async (...loads: Array<NonNullable<typeof body>[]>) => {
      const registry = new FontRegistry(host);
      let union: Text2DLayoutFonts | undefined;
      for (const faces of loads) {
        const measured = (await measureText2DLayoutFonts(fonts, faces, ["Hi"], registry))!;
        union = union ? mergeText2DLayoutFonts(union, measured) : measured;
      }
      registry.dispose();
      return union!;
    };
    const reference = 100;
    const width = (table: Text2DLayoutFonts, stack: string) => table.table.glyphs[stack]?.[0]?.H?.[0];
    const together = await session([body!, title!]);
    expect([width(together, "\"Body\", sans-serif"), width(together, "\"Title\", \"Body\", sans-serif")]).toEqual([0.5 * reference, 0.9 * reference]);
    // As an exported game does: the startup Font, then a Scene's; and again once a load without Fonts, or the first Font's again, comes.
    expect(await session([body!], [title!])).toEqual(together);
    expect(await session([], [body!], [], [title!], [body!])).toEqual(together);
    // Until its Font loads, a face has no measure at all, not another face's.
    const early = await session([body!]);
    expect(width(early, "\"Body\", sans-serif")).toBe(0.5 * reference);
    expect(early.table.glyphs).not.toHaveProperty(["\"Title\", \"Body\", sans-serif"]);
    expect(early.fontCssStackByGuid.title).toBe("\"Title\", \"Body\", sans-serif");
    // Nor does layout ask for one glyph by glyph, which its host could only measure in the fallback face.
    const asked: Text2DGlyphRequest[] = [];
    const text = (table: Text2DLayoutFonts, ch: string) => text2DTableFontSource(table.table, (request) => asked.push(request)).glyph("\"Title\", \"Body\", sans-serif", ch, false, false);
    text(early, "H"); text(early, "☃");
    expect(asked).toEqual([]);
    text(together, "H"); text(together, "☃");
    expect(asked.map((request) => request.ch)).toEqual(["☃"]);
  });

  it("measures nothing without a 2D canvas, so Play lays text out with the bundled face as its renderer draws it", async () => {
    Reflect.deleteProperty(globalThis, "document");
    expect(await measureText2DLayoutFonts(assets, [], ["Hello"])).toBeNull();
  });
});

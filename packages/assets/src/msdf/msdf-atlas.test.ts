import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_MSDF_ATLAS_OPTIONS, MsdfAtlasError, msdfCharsetCodePoints, type MsdfAtlasRequest } from "./msdf-atlas-options";
import { generateMsdfAtlas, glyphShape, openMsdfFont } from "./msdf-atlas";
import { Contour, EdgeSegment, Shape, edgeColoringInkTrap, median } from "./msdfgen-shape";
import { generateGlyphMsdf, trueDistance, type MsdfBitmap, type MsdfTransform } from "./msdfgen-generate";

// Generating a whole atlas takes seconds, and several times longer under coverage instrumentation.
vi.setConfig({ testTimeout: 120_000 });

const ONEST = new Uint8Array(readFileSync(new URL("../../../../engine-content/fonts/Onest/Onest-Latin-Variable.woff2", import.meta.url)));

const request = (overrides: Partial<MsdfAtlasRequest> = {}): MsdfAtlasRequest => ({
  ...DEFAULT_MSDF_ATLAS_OPTIONS, weight: 400, italic: false, pageName: "Onest-msdf.png", ...overrides,
});

type AtlasJson = {
  pages: string[];
  info: { size: number };
  common: { lineHeight: number; base: number; scaleW: number; scaleH: number };
  distanceField: { fieldType: string; distanceRange: number };
  chars: Array<{ id: number; x: number; y: number; width: number; height: number; xoffset: number; yoffset: number; xadvance: number }>;
  kernings: Array<{ first: number; second: number; amount: number }>;
};
const parse = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes)) as AtlasJson;
const char = (json: AtlasJson, ch: string) => json.chars.find((entry) => entry.id === ch.codePointAt(0))!;

/** Decodes the generator's own PNG (8-bit RGB, one IDAT) back to rows of RGB. */
function decodeRgbPng(png: Uint8Array): { width: number; height: number; rgb: Uint8Array } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let offset = 8, width = 0, height = 0;
  const idat: Uint8Array[] = [];
  while (offset < png.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      expect([data[8], data[9]]).toEqual([8, 2]);
    } else if (type === "IDAT") idat.push(data);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const rowBytes = width * 3;
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (rowBytes + 1)]!;
    for (let i = 0; i < rowBytes; i += 1) {
      const value = raw[y * (rowBytes + 1) + 1 + i]!;
      const left = i >= 3 ? rgb[y * rowBytes + i - 3]! : 0;
      const up = y > 0 ? rgb[(y - 1) * rowBytes + i]! : 0;
      const upLeft = y > 0 && i >= 3 ? rgb[(y - 1) * rowBytes + i - 3]! : 0;
      const p = left + up - upLeft;
      const paeth = Math.abs(p - left) <= Math.abs(p - up) && Math.abs(p - left) <= Math.abs(p - upLeft) ? left : Math.abs(p - up) <= Math.abs(p - upLeft) ? up : upLeft;
      const predicted = [0, left, up, (left + up) >> 1, paeth][filter]!;
      rgb[y * rowBytes + i] = (value + predicted) & 0xff;
    }
  }
  return { width, height, rgb };
}

/** A shape from closed polygons (counter-clockwise outlines are filled, y up). */
function polygonShape(...polygons: Array<Array<[number, number]>>): Shape {
  const shape = new Shape();
  for (const polygon of polygons) {
    const contour = new Contour();
    polygon.forEach(([x, y], index) => {
      const [nx, ny] = polygon[(index + 1) % polygon.length]!;
      contour.edges.push(EdgeSegment.create([{ x, y }, { x: nx, y: ny }]));
    });
    shape.contours.push(contour);
  }
  return shape;
}

/** Bilinear sample of one channel set at a point in field pixels (y up). */
function sample(field: MsdfBitmap, x: number, y: number): [number, number, number] {
  const fx = Math.min(Math.max(x - 0.5, 0), field.width - 1), fy = Math.min(Math.max(y - 0.5, 0), field.height - 1);
  const x0 = Math.min(Math.floor(fx), field.width - 2), y0 = Math.min(Math.floor(fy), field.height - 2);
  const tx = fx - x0, ty = fy - y0;
  const at = (px: number, py: number, c: number) => field.pixels[(py * field.width + px) * 3 + c]!;
  return [0, 1, 2].map((c) =>
    (at(x0, y0, c) * (1 - tx) + at(x0 + 1, y0, c) * tx) * (1 - ty) + (at(x0, y0 + 1, c) * (1 - tx) + at(x0 + 1, y0 + 1, c) * tx) * ty) as [number, number, number];
}

/**
 * Samples, at `zoom` points per field pixel, where the field's reconstruction (median of the bilinear channels, or the
 * first channel of a single-channel field) disagrees with the outline's non-zero fill.
 */
function reconstructionErrors(field: MsdfBitmap, shape: Shape, transform: MsdfTransform, zoom: number, singleChannel = false): number {
  let errors = 0;
  for (let sy = 0; sy < field.height * zoom; sy += 1) {
    const y = (sy + 0.5) / zoom;
    const line = shape.scanline(y / transform.scale - transform.translateY);
    for (let sx = 0; sx < field.width * zoom; sx += 1) {
      const x = (sx + 0.5) / zoom;
      const shapeX = x / transform.scale - transform.translateX;
      let crossings = 0;
      while (crossings < line.x.length && shapeX >= line.x[crossings]!) crossings += 1;
      const inside = crossings > 0 && line.winding[crossings - 1] !== 0;
      const [r, g, b] = sample(field, x, y);
      const drawn = (singleChannel ? r : median(r, g, b)) > 0.5;
      if (drawn !== inside) errors += 1;
    }
  }
  return errors;
}

/** The same box as a single-channel true signed distance field. */
function trueSdf(shape: Shape, transform: MsdfTransform, width: number, height: number): MsdfBitmap {
  const pixels = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const d = trueDistance(shape, (x + 0.5) / transform.scale - transform.translateX, (y + 0.5) / transform.scale - transform.translateY);
      pixels.fill((d + transform.range / 2) / transform.range, (y * width + x) * 3, (y * width + x) * 3 + 3);
    }
  }
  return { width, height, pixels };
}

describe("msdfgen port", () => {
  it("encodes a square's distances inside and outside its edges", () => {
    // A 1 × 1 square at 16 px per unit with a 4 px range, framed with 2 px around it.
    const shape = polygonShape([[0, 0], [1, 0], [1, 1], [0, 1]]);
    edgeColoringInkTrap(shape, 3);
    const transform = { scale: 16, translateX: 2 / 16, translateY: 2 / 16, range: 4 / 16 };
    const field = generateGlyphMsdf(shape, transform, 20, 20);
    const medianAt = (x: number, y: number) => {
      const o = (y * 20 + x) * 3;
      return median(field.pixels[o]!, field.pixels[o + 1]!, field.pixels[o + 2]!);
    };
    // Pixel (10, 10) is 7.5 px inside: beyond the range, fully in. Pixel (0, 10) is 1.5 px outside the left edge.
    expect(medianAt(10, 10)).toBeGreaterThanOrEqual(1);
    expect(medianAt(0, 10)).toBeCloseTo(0.5 - 1.5 / 4, 5);
    // One pixel either side of the bottom edge: 0.5 px inside and 0.5 px outside.
    expect(medianAt(10, 2)).toBeCloseTo(0.5 + 0.5 / 4, 5);
    expect(medianAt(10, 1)).toBeCloseTo(0.5 - 0.5 / 4, 5);
  });

  it("keeps a sharp corner that a single-channel field rounds off", () => {
    const { font } = openMsdfFont(ONEST, 400, false);
    for (const ch of ["E", "L"]) {
      const shape = glyphShape(font.glyphForCodePoint(ch.codePointAt(0)!), font.unitsPerEm);
      shape.normalize();
      edgeColoringInkTrap(shape, 3);
      const bounds = shape.bounds();
      // A small field, 24 px per em, where a single-channel field visibly rounds the corners.
      const scale = 24, range = 4 / scale;
      const transform = { scale, translateX: -bounds.l + range, translateY: -bounds.b + range, range };
      const width = Math.ceil((bounds.r - bounds.l + 2 * range) * scale), height = Math.ceil((bounds.t - bounds.b + 2 * range) * scale);
      const msdf = generateGlyphMsdf(shape, transform, width, height);
      const msdfErrors = reconstructionErrors(msdf, shape, transform, 8);
      const sdfErrors = reconstructionErrors(trueSdf(shape, transform, width, height), shape, transform, 8, true);
      // The MSDF reconstructs the outline almost everywhere at 8× magnification, and corners far better than the SDF.
      expect(msdfErrors / (width * height * 64)).toBeLessThan(0.002);
      expect(msdfErrors).toBeLessThan(sdfErrors / 3);
    }
  });
});

describe("generateMsdfAtlas", () => {
  it("writes an msdf-bmfont JSON and its PNG page for the Font's characters", () => {
    const { json, png, report } = generateMsdfAtlas(ONEST, request());
    const atlas = parse(json);
    const image = decodeRgbPng(png);
    expect(atlas.pages).toEqual(["Onest-msdf.png"]);
    expect(atlas.distanceField).toEqual({ fieldType: "msdf", distanceRange: 8 });
    expect(atlas.info.size).toBe(42);
    expect([atlas.common.scaleW, atlas.common.scaleH]).toEqual([image.width, image.height]);
    expect(report).toMatchObject({ glyphCount: atlas.chars.length, missing: [], width: image.width, height: image.height, instance: { wght: 400 } });
    // Onest at 400: hhea ascent 970 and descent -305 of 1000 units, the line box the browser reports (no line gap);
    // "H" advances 727 units, kept fractional.
    expect(atlas.common.base).toBeCloseTo(970 * 42 / 1000, 3);
    expect(atlas.common.lineHeight).toBeCloseTo(1275 * 42 / 1000, 3);
    expect(char(atlas, "H").xadvance).toBeCloseTo(727 * 42 / 1000, 3);
    // The space draws nothing but still advances.
    expect(char(atlas, " ")).toMatchObject({ width: 0, height: 0 });
    expect(char(atlas, " ").xadvance).toBeGreaterThan(5);
    // Every glyph cell lies inside the page, and the cells do not overlap.
    const cells = atlas.chars.filter((entry) => entry.width > 0);
    for (const cell of cells) {
      expect(cell.x + cell.width).toBeLessThanOrEqual(image.width);
      expect(cell.y + cell.height).toBeLessThanOrEqual(image.height);
    }
    for (let i = 0; i < cells.length; i += 1) {
      for (let j = i + 1; j < cells.length; j += 1) {
        const a = cells[i]!, b = cells[j]!;
        expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
      }
    }
    // "H"'s cell holds its outline (stems 87–174 and 553–640 units, crossbar 307–387, cap height 707): the median is
    // inside the left stem low down and outside between the stems near the top. Atlas rows run down from the cell's
    // top, which sits `base - yoffset` pixels above the baseline.
    const h = char(atlas, "H");
    const medianAt = (x: number, y: number) => {
      const o = (y * image.width + x) * 3;
      return median(image.rgb[o]!, image.rgb[o + 1]!, image.rgb[o + 2]!);
    };
    const stemX = h.x - h.xoffset + Math.round(130 * 42 / 1000), lowY = h.y + Math.round(atlas.common.base - h.yoffset - 150 * 42 / 1000);
    expect(medianAt(stemX, lowY)).toBeGreaterThan(160);
    expect(medianAt(h.x + Math.round(h.width / 2), h.y + Math.round(h.height / 4))).toBeLessThan(96);
    // The cell's top is the ink top plus half the range, rounded out to a whole pixel: 29.7 + 4 → 35.
    expect(atlas.common.base - h.yoffset).toBeCloseTo(35, 6);
  });

  it("gives the same bytes for the same font and options", () => {
    const first = generateMsdfAtlas(ONEST, request({ charset: "basicLatin" }));
    const second = generateMsdfAtlas(ONEST, request({ charset: "basicLatin" }));
    expect(Buffer.from(second.json).equals(Buffer.from(first.json))).toBe(true);
    expect(Buffer.from(second.png).equals(Buffer.from(first.png))).toBe(true);
  });

  it("instances a variable font at the Font's weight", () => {
    const thin = parse(generateMsdfAtlas(ONEST, request({ charset: "custom", customCharacters: "lH", weight: 100 })).json);
    const black = parse(generateMsdfAtlas(ONEST, request({ charset: "custom", customCharacters: "lH", weight: 900 })).json);
    // Onest's "H" advances 725 units at 100 and 753 at 900 (HVAR); its "l" stem is 42 units wide at 100, 177 at 900.
    expect(char(black, "H").xadvance).toBeGreaterThan(char(thin, "H").xadvance);
    expect(char(black, "l").width).toBeGreaterThan(char(thin, "l").width);
    // Weights outside the axis clamp to it.
    expect(generateMsdfAtlas(ONEST, request({ charset: "custom", customCharacters: "l", weight: 1200 })).report.instance).toEqual({ wght: 900 });
  });

  it("takes each charset's characters and lists the requested ones the font lacks", () => {
    const fontCodePoints = [0x41, 0xe9, 0x416, 0x2192, 0x1f600];
    expect(msdfCharsetCodePoints({ charset: "basicLatin", customCharacters: "" }, fontCodePoints).requested).toHaveLength(95);
    expect(msdfCharsetCodePoints({ charset: "latinExtended", customCharacters: "" }, fontCodePoints).available).toEqual([0x41, 0xe9, 0x2192]);
    expect(msdfCharsetCodePoints({ charset: "allGlyphs", customCharacters: "" }, fontCodePoints).available).toEqual(fontCodePoints);
    expect(msdfCharsetCodePoints({ charset: "custom", customCharacters: "BAB\n\tA" }, fontCodePoints).requested).toEqual([0x41, 0x42]);

    // Onest's Latin subset has no Cyrillic: Ж is skipped and reported, A and B are drawn.
    const { json, report } = generateMsdfAtlas(ONEST, request({ charset: "custom", customCharacters: "AЖB" }));
    expect(report.missing).toEqual(["Ж"]);
    expect(parse(json).chars.map((entry) => entry.id)).toEqual([0x41, 0x42]);
    expect(() => generateMsdfAtlas(ONEST, request({ charset: "custom", customCharacters: "ЖИ" }))).toThrow(
      expect.objectContaining({ code: "noGlyphs" }) as unknown as Error,
    );
  });

  it("writes the font's kerning in atlas pixels", () => {
    const atlas = parse(generateMsdfAtlas(ONEST, request({ charset: "custom", customCharacters: "AVTo" })).json);
    // Onest kerns A–V by -50 units (GPOS pair adjustment).
    expect(atlas.kernings).toContainEqual({ first: 0x41, second: 0x56, amount: -2.1 });
    expect(atlas.kernings.every((pair) => pair.amount !== 0)).toBe(true);
  });

  it("fails with a clear message when the glyphs do not fit the largest atlas", () => {
    let error: unknown;
    try {
      generateMsdfAtlas(ONEST, request({ glyphSize: 256, maxAtlasSize: 512 }));
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(MsdfAtlasError);
    expect((error as MsdfAtlasError).code).toBe("atlasFull");
    expect((error as MsdfAtlasError).message).toContain("512 × 512");
  });

  it("stops when its signal aborts", () => {
    const controller = new AbortController();
    let glyphs = 0;
    expect(() => generateMsdfAtlas(ONEST, request(), {
      signal: controller.signal,
      onProgress: (progress) => {
        if (progress.phase === "glyphs" && ++glyphs === 3) controller.abort(new Error("cancelled"));
      },
    })).toThrow("cancelled");
    expect(glyphs).toBe(3);
  });

  it("refuses bytes that are not a font", () => {
    expect(() => generateMsdfAtlas(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), request())).toThrow(
      expect.objectContaining({ code: "unreadableFont" }) as unknown as Error,
    );
  });
});

import { zlibSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { decodeSourceToRgba } from "./decode-source-rgba";
import { decodeStraightAlphaPng, isStraightAlphaPng, resizeStraightAlpha } from "./straight-alpha-png";
import { pngFixture, type PngFixture } from "./test-support/png-fixture";

const pixels = (png: PngFixture) => {
  const decoded = decodeStraightAlphaPng(pngFixture(png));
  return decoded && [...decoded.rgba];
};
const ascii = (text: string) => [...text].map((letter) => letter.charCodeAt(0));

describe("decodeStraightAlphaPng", () => {
  it("keeps the stored colour of transparent and faint texels, whatever filter a row uses", () => {
    const rows = [
      [200, 40, 10, 0, 180, 60, 20, 1, 255, 255, 255, 255],
      [10, 220, 30, 0, 12, 210, 34, 128, 9, 9, 9, 0],
      [0, 0, 0, 0, 250, 5, 250, 3, 7, 77, 177, 254],
      [90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101],
      [1, 2, 3, 0, 255, 254, 253, 0, 128, 64, 32, 0],
      [33, 66, 99, 0, 66, 99, 33, 200, 99, 33, 66, 0],
    ];
    const png: PngFixture = { width: 3, height: rows.length, colorType: 6, bitDepth: 8, rows, filters: [1, 2, 3, 4, 0, 4] };
    expect(pixels(png)).toEqual(rows.flat());
    expect(isStraightAlphaPng(pngFixture(png))).toBe(true);
  });

  it.each<[string, PngFixture, number[]]>([
    ["16-bit RGBA", { width: 1, height: 1, colorType: 6, bitDepth: 16, rows: [[0xff, 0xff, 0x80, 0x80, 0x00, 0x00, 0x00, 0x00]] }, [255, 128, 0, 0]],
    ["gray with alpha", { width: 2, height: 1, colorType: 4, bitDepth: 8, rows: [[90, 0, 200, 255]] }, [90, 90, 90, 0, 200, 200, 200, 255]],
    ["a palette with alpha", { width: 3, height: 1, colorType: 3, bitDepth: 4, rows: [[0x01, 0x20]],
      chunks: [["PLTE", [10, 20, 30, 40, 50, 60, 70, 80, 90]], ["tRNS", [0, 128]]] }, [10, 20, 30, 0, 40, 50, 60, 128, 70, 80, 90, 255]],
    ["a transparent colour", { width: 2, height: 1, colorType: 2, bitDepth: 8, rows: [[255, 0, 255, 255, 0, 254]],
      chunks: [["tRNS", [0, 255, 0, 0, 0, 255]]] }, [255, 0, 255, 0, 255, 0, 254, 255]],
    ["a transparent gray", { width: 4, height: 1, colorType: 0, bitDepth: 2, rows: [[0b00_01_10_11]], chunks: [["tRNS", [0, 1]]] },
      [0, 0, 0, 255, 85, 85, 85, 0, 170, 170, 170, 255, 255, 255, 255, 255]],
  ])("reads %s", (_name, png, expected) => {
    expect(pixels(png)).toEqual(expected);
  });

  const leaf: PngFixture = { width: 1, height: 1, colorType: 6, bitDepth: 8, rows: [[10, 200, 30, 0]] };
  const exif = (orientation: number) => [...ascii("II"), 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0];
  const primaries = (...values: number[]) => values.flatMap((value) => {
    const stored = Math.round(value * 100_000);
    return [0, stored >> 16, (stored >> 8) & 0xff, stored & 0xff];
  });
  /** An `iCCP` chunk with this name and a profile whose only tag is its description, as ICC version 4 stores it. */
  const profile = (name: string, description: string) => {
    const text = [...description].flatMap((letter) => [0, letter.charCodeAt(0)]);
    const word = (value: number) => [0, 0, value >> 8, value & 0xff];
    const icc = [...Array<number>(128).fill(0), ...word(1), ...ascii("desc"), ...word(144), ...word(text.length), ...text];
    return [...ascii(name), 0, 0, ...zlibSync(new Uint8Array(icc))];
  };
  it.each<[string, PngFixture, boolean]>([
    ["a generic profile name over sRGB", { ...leaf, chunks: [["iCCP", profile("ICC Profile", "sRGB IEC61966-2.1")]] }, true],
    ["a generic profile name over another space", { ...leaf, chunks: [["iCCP", profile("ICC Profile", "Adobe RGB (1998)")]] }, false],
    ["linear sRGB", { ...leaf, chunks: [["iCCP", profile("icc", "GIMP built-in Linear sRGB")]] }, false],
    ["a profile name that never ends", { ...leaf, chunks: [["iCCP", Array<number>(400_000).fill(115)]] }, false],
    ["an opaque PNG", { width: 1, height: 1, colorType: 2, bitDepth: 8, rows: [[1, 2, 3]] }, false],
    ["an interlaced one", { ...leaf, interlaced: true }, false],
    ["one with another colour profile", { ...leaf, chunks: [["iCCP", [...ascii("Display P3"), 0, 0]]] }, false],
    ["one with an sRGB profile", { ...leaf, chunks: [["iCCP", [...ascii("sRGB IEC61966-2.1"), 0, 0]], ["gAMA", [0, 1, 134, 160]]] }, true],
    ["linear colours", { ...leaf, chunks: [["gAMA", [0, 1, 134, 160]]] }, false],
    ["sRGB colours", { ...leaf, chunks: [["gAMA", [0, 0, 0xb1, 0x8f]]] }, true],
    ["sRGB's own primaries", { ...leaf, chunks: [["cHRM", primaries(0.3127, 0.329, 0.64, 0.33, 0.3, 0.6, 0.15, 0.06)]] }, true],
    ["Adobe RGB's primaries", { ...leaf, chunks: [["cHRM", primaries(0.3127, 0.329, 0.64, 0.33, 0.21, 0.71, 0.15, 0.06)]] }, false],
    ["a turned photo", { ...leaf, chunks: [["eXIf", exif(6)]] }, false],
    ["an upright one", { ...leaf, chunks: [["eXIf", exif(1)]] }, true],
  ])("decodes %s only when its stored values are upright sRGB with transparency", (_name, png, decodes) => {
    expect(pixels(png)).toEqual(decodes ? [10, 200, 30, 0] : null);
  });

  it("leaves out files that are not PNGs and refuses image data that ends early", () => {
    expect(decodeStraightAlphaPng(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
    expect(() => decodeStraightAlphaPng(pngFixture({ ...leaf, height: 3 }))).toThrow();
  });
});

describe("resizeStraightAlpha", () => {
  const image = (...texels: number[][]) => new Uint8Array(texels.flat());
  const green = [20, 200, 40, 255], clear = [0, 0, 0, 0], clearGreen = [20, 200, 40, 0];

  it("does not let transparent texels tint a visible edge, and keeps the colour where all are transparent", () => {
    const [r, g, b, a] = resizeStraightAlpha(image(green, clear, green, clear), 2, 2, { width: 1, height: 1 });
    expect([r, g, b]).toEqual([20, 200, 40]);
    expect(a).toBe(128);
    expect([...resizeStraightAlpha(image(clearGreen, clearGreen, clearGreen, clearGreen), 2, 2, { width: 1, height: 1 })]).toEqual(clearGreen);
  });

  it("keeps a flat image flat when it shrinks or grows, and returns the pixels as they are at their own size", () => {
    const flat = image(...Array.from({ length: 35 }, () => [120, 60, 240, 90]));
    for (const size of [{ width: 3, height: 2 }, { width: 8, height: 8 }]) {
      expect([...resizeStraightAlpha(flat, 7, 5, size)]).toEqual(Array.from({ length: size.width * size.height }, () => [120, 60, 240, 90]).flat());
    }
    expect(resizeStraightAlpha(flat, 7, 5, { width: 7, height: 5 })).toBe(flat);
  });

  it("averages every source texel of a large reduction", () => {
    const stripes = image(...Array.from({ length: 256 }, (_, index) => index % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
    const out = resizeStraightAlpha(stripes, 16, 16, { width: 2, height: 2 });
    for (let texel = 0; texel < 4; texel++) expect(Math.abs(out[texel * 4]! - 127.5)).toBeLessThan(8);
  });
});

describe("resizing colors", () => {
  /** A black and white checker of single texels. */
  const checker = (size: number) => new Uint8Array(Array.from({ length: size * size }, (_, index) => (index + Math.floor(index / size)) % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]).flat());
  const near = (values: Uint8Array, wanted: number) => { for (let at = 0; at < values.length; at += 4) expect(Math.abs(values[at]! - wanted), `texel ${at / 4}`).toBeLessThanOrEqual(2); };

  it("averages the light they stand for, and data as numbers", () => {
    near(resizeStraightAlpha(checker(64), 64, 64, { width: 8, height: 8 }, true), 188);
    near(resizeStraightAlpha(checker(64), 64, 64, { width: 8, height: 8 }), 128);
  });

  it("leaves a flat color as it is", () => {
    for (const texel of [[0, 1, 10, 255], [11, 120, 254, 90], [255, 60, 200, 0]]) {
      const flat = new Uint8Array(Array.from({ length: 35 }, () => texel).flat());
      expect([...resizeStraightAlpha(flat, 7, 5, { width: 3, height: 8 }, true)]).toEqual(Array.from({ length: 24 }, () => texel).flat());
    }
  });

  it("reads a picture the platform decodes a band at a time, and leaves data and an unchanged size to the canvas", async () => {
    const size = 200, stored = checker(size), read: number[] = [];
    vi.stubGlobal("createImageBitmap", async () => ({ width: size, height: size, close: () => undefined }));
    vi.stubGlobal("OffscreenCanvas", class {
      private top = 0;
      constructor(readonly width: number, readonly height: number) {}
      getContext() {
        return {
          clearRect: () => undefined,
          drawImage: (_source: unknown, _x: number, y: number) => { this.top = -y; },
          getImageData: (_x: number, _y: number, width: number, height: number) => {
            read.push(height);
            return { data: new Uint8ClampedArray(width * height * 4).map((_, at) => stored[this.top * size * 4 + at] ?? 0) };
          },
        };
      }
    });
    try {
      const jpeg = new Uint8Array([0xff, 0xd8]);
      const { rgba, ...rest } = await decodeSourceToRgba(jpeg, 50, "image/jpeg", { color: true });
      expect(rest).toEqual({ width: 50, height: 50, clamped: true });
      near(rgba, 188);
      expect(read).toEqual([64, 64, 64, 64]);
      read.length = 0;
      await decodeSourceToRgba(jpeg, 50, "image/jpeg");
      await decodeSourceToRgba(jpeg, size, "image/jpeg", { color: true });
      expect(read).toEqual([50, size]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("decodeSourceToRgba with straightAlpha", () => {
  const leaf = pngFixture({ width: 2, height: 1, colorType: 6, bitDepth: 8, rows: [[20, 200, 40, 0, 20, 200, 40, 255]] });

  it("decodes a PNG with transparency without a canvas, at the clamped, block-aligned size", async () => {
    const createImageBitmap = vi.fn(async () => { throw new Error("canvas path"); });
    vi.stubGlobal("createImageBitmap", createImageBitmap);
    try {
      expect(await decodeSourceToRgba(leaf, 2048, "image/png", { straightAlpha: true }))
        .toEqual({ rgba: new Uint8Array([20, 200, 40, 0, 20, 200, 40, 255]), width: 2, height: 1, clamped: false });
      const aligned = await decodeSourceToRgba(leaf, 1, "image/png", { straightAlpha: true, blockAlign: 4 });
      expect([aligned.width, aligned.height, aligned.clamped]).toEqual([4, 4, true]);
      for (let texel = 0; texel < 16; texel++) expect([...aligned.rgba.subarray(texel * 4, texel * 4 + 3)]).toEqual([20, 200, 40]);
      expect(createImageBitmap).not.toHaveBeenCalled();
      // Callers that use the image as a picture, and files the decoder leaves out, take the platform's path.
      await expect(decodeSourceToRgba(leaf, 2048, "image/png")).rejects.toThrow("canvas path");
      await expect(decodeSourceToRgba(new Uint8Array([0xff, 0xd8]), 2048, "image/jpeg", { straightAlpha: true })).rejects.toThrow("canvas path");
      await expect(decodeSourceToRgba(leaf.slice(0, leaf.length - 24), 2048, "image/png", { straightAlpha: true })).rejects.toThrow("canvas path");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

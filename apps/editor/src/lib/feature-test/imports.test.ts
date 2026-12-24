import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MANNEQUIN_CLASS_FILE } from "../scaffold-empty-3d";
import type { FeatureTestContext } from "./context";
import { FEATURE_TEST_SPRITE_SHEET, featureTestSpriteSheetPixels, importFeatureTestContent } from "./imports";

describe("Feature Test imports", () => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown) => { unhandled.push(reason); };
  beforeEach(() => { process.on("unhandledRejection", record); });
  afterEach(() => { process.off("unhandledRejection", record); });

  it("ends with the first import's error when the FBX conversion beside it fails too", async () => {
    const mannequin = ["Model", "Skeleton", "AnimationGraph3D"].map((type) => ({ rootId: "project", path: `assets/Mannequin/${type}.hasset`, header: { type, guid: type } }));
    const ctx = {
      registry: { list: () => mannequin, getByPath: (path: string) => path === `assets/${MANNEQUIN_CLASS_FILE}` ? {} : null },
      assets: { mannequin: {}, textures: {} },
      host: {
        loadBytes: async () => new Uint8Array([1]),
        convertFbx: async () => { throw new Error("bad FBX"); },
      },
      importFile: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        throw new Error("disk full");
      },
    } as unknown as FeatureTestContext;
    await expect(importFeatureTestContent(ctx)).rejects.toThrow("disk full");
    expect(unhandled).toEqual([]);
  });
});

describe("Feature Test sprite sheet", () => {
  it("computes a 4 × 4 sheet whose cells differ in colour and in disc size, on transparent corners", () => {
    const { columns, rows, cell } = FEATURE_TEST_SPRITE_SHEET;
    const sheet = featureTestSpriteSheetPixels();
    expect([sheet.width, sheet.height]).toEqual([columns * cell, rows * cell]);
    const pixel = (x: number, y: number) => Array.from(sheet.rgba.slice((y * sheet.width + x) * 4, (y * sheet.width + x) * 4 + 4));
    const centres = new Set<string>();
    const coverage: number[] = [];
    for (let index = 0; index < columns * rows; index += 1) {
      const left = (index % columns) * cell;
      const top = Math.floor(index / columns) * cell;
      const centre = pixel(left + cell / 2, top + cell / 2);
      expect(centre[3]).toBe(255);
      expect(pixel(left, top)[3]).toBe(0);
      centres.add(centre.join(","));
      let opaque = 0;
      for (let y = top; y < top + cell; y += 1) for (let x = left; x < left + cell; x += 1) if (pixel(x, y)[3] === 255) opaque += 1;
      coverage.push(opaque);
    }
    expect(centres.size).toBe(columns * rows);
    // The disc grows across each row of four cells.
    expect(coverage[1]).toBeGreaterThan(coverage[0]!);
    expect(coverage[3]).toBeGreaterThan(coverage[2]!);
    // Computed, so the same every time.
    expect(featureTestSpriteSheetPixels().rgba).toEqual(sheet.rgba);
  });
});

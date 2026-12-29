import { describe, expect, it } from "vitest";
import { normalizeCelShadingSettings } from "./cel-shading";
import { createSeededRng } from "./math-rng";
import { resolveOutlineFadeRange } from "./outline-fade-range";
import { normalizePixelArtSettings } from "./pixel-art";

/** Cel Shading's and Pixel Art's own copy, before they shared one. */
function before(settings: { outlineFadeStart: number; outlineFadeEnd: number }) {
  const step = 2 ** (Math.floor(Math.log2(Math.max(1, Math.fround(settings.outlineFadeStart)))) - 23);
  settings.outlineFadeEnd = Math.max(settings.outlineFadeEnd, settings.outlineFadeStart + Math.max(0.01, step));
  return settings;
}

describe("outline fade range", () => {
  it("gives what Cel Shading and Pixel Art each worked out before, and the same for both", () => {
    const random = createSeededRng(3);
    for (let index = 0; index < 2_000; index += 1) {
      const outlineFadeStart = random.nextFloat() ** 4 * 1_000_000;
      const outlineFadeEnd = outlineFadeStart + (random.nextFloat() - 0.5) * 10 ** (random.nextFloat() * 6 - 3);
      const settings = { outlineFadeStart, outlineFadeEnd };
      const expected = before({ ...settings });
      expect(resolveOutlineFadeRange(settings)).toBe(settings);
      expect(settings).toEqual(expected);
      expect(Math.fround(settings.outlineFadeEnd)).toBeGreaterThan(Math.fround(settings.outlineFadeStart));
      const cel = normalizeCelShadingSettings({ outlineFadeStart, outlineFadeEnd });
      expect([cel.outlineFadeStart, cel.outlineFadeEnd]).toEqual(((pixel) => [pixel.outlineFadeStart, pixel.outlineFadeEnd])(normalizePixelArtSettings({ outlineFadeStart, outlineFadeEnd })));
    }
  });
});

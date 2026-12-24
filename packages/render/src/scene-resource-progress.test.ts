import { describe, expect, it } from "vitest";
import { countFraction, openCountFraction, sceneResourceProgress, type SceneResourcePart } from "./scene-resource-progress";

describe("Scene resource progress", () => {
  it("runs through models, textures, shaders and the first frame without a gap or a step back", () => {
    const parts: SceneResourcePart[] = ["models", "textures", "shaders", "firstFrame"];
    expect(sceneResourceProgress("models")).toBe(0);
    parts.slice(1).forEach((part, index) => expect(sceneResourceProgress(part)).toBeCloseTo(sceneResourceProgress(parts[index]!, 1)));
    expect(sceneResourceProgress("firstFrame", 1)).toBe(1);
    for (const part of parts) expect(sceneResourceProgress(part, 0.5)).toBeGreaterThan(sceneResourceProgress(part));
  });

  it("counts nothing to do as no progress, not as a fraction of nothing", () => {
    expect(countFraction({ done: 0, total: 0 })).toBe(0);
    expect(countFraction({ done: 3, total: 4 })).toBe(0.75);
  });

  it("keeps a count moving when its total grows with the work done, and never calls it finished", () => {
    // The main Scene's warm-up: 39 known units, then the passes ask for 61 more one at a time.
    const counts = [
      ...Array.from({ length: 40 }, (_, done) => ({ done, total: 39 })),
      ...Array.from({ length: 61 }, (_, extra) => ({ done: 40 + extra, total: 40 + extra })),
    ];
    const fractions = counts.map((count) => openCountFraction(count, 39));
    expect(fractions[0]).toBe(0);
    for (let index = 1; index < fractions.length; index += 1) expect(fractions[index]).toBeGreaterThan(fractions[index - 1]!);
    expect(fractions.at(-1)).toBeLessThan(1);
    expect(fractions.at(-1)).toBeGreaterThan(0.75);
    // A warm-up that knew no unit at first still moves.
    expect(openCountFraction({ done: 8, total: 8 }, 0)).toBeGreaterThan(openCountFraction({ done: 4, total: 4 }, 0));
  });
});

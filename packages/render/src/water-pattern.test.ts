import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { WATER_PATTERN_TEXELS as SIZE } from "./water-material";
import { waterPatternData, waterPatternTexture } from "./water-pattern";

const channel = (c: number) => Float64Array.from({ length: SIZE * SIZE }, (_, i) => waterPatternData()[i * 4 + c]! / 255);

it("spreads the foam evenly, so foam that covers a share of the water is the pattern above one less that share", () => {
  const foam = channel(0);
  for (const share of [0.1, 0.25, 0.5, 0.8]) expect(foam.filter((value) => value > 1 - share).length / foam.length).toBeCloseTo(share, 1);
});

it("tiles: no channel steps harder across the edges than it does within", () => {
  for (const c of [0, 1, 2, 3]) {
    const values = channel(c), step = (from: number, to: number) => {
      let sum = 0;
      for (let i = 0; i < SIZE; i++) sum += Math.abs(values[i * SIZE + from]! - values[i * SIZE + to]!) + Math.abs(values[from * SIZE + i]! - values[to * SIZE + i]!);
      return sum / (2 * SIZE);
    };
    let within = 0;
    for (let i = 0; i < SIZE - 1; i++) within = Math.max(within, step(i, i + 1));
    expect(step(SIZE - 1, 0), `channel ${c}`).toBeLessThanOrEqual(within);
  }
});

it("draws caustics as thin bright lines on dark, and clouds about their middle", () => {
  const caustics = channel(1), mean = (values: Float64Array) => values.reduce((sum, value) => sum + value, 0) / values.length;
  expect(mean(caustics)).toBeGreaterThan(0.1);
  expect(mean(caustics)).toBeLessThan(0.4);
  expect(caustics.filter((value) => value > 0.8).length / caustics.length).toBeLessThan(0.12);
  expect(Math.max(...caustics)).toBeGreaterThan(0.95);
  for (const c of [2, 3]) expect(Math.abs(mean(channel(c)) - 0.5), `channel ${c}`).toBeLessThan(0.02);
});

it("is one repeating texture per engine, gone with it", () => {
  const engine = new NullEngine(), other = new NullEngine();
  try {
    const texture = waterPatternTexture(engine);
    expect(waterPatternTexture(engine)).toBe(texture);
    expect(waterPatternTexture(other)).not.toBe(texture);
    expect([texture.wrapU, texture.wrapV]).toEqual([1, 1]);
    engine.dispose();
    expect(waterPatternTexture(other)).not.toBe(texture);
    expect(texture.getInternalTexture()).toBeNull();
  } finally { other.dispose(); }
});

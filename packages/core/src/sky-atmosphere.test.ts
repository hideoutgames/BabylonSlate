import { describe, expect, it } from "vitest";
import {
  computeSkyTable,
  DEFAULT_SKY_ATMOSPHERE,
  parseSkyAtmosphere,
  sampleSkyTable,
  SKY_TABLE_HEIGHT,
  SKY_TABLE_WIDTH,
  skyTableElevation,
} from "./sky-atmosphere";

const DEGREE = Math.PI / 180;
const sine = (degrees: number) => Math.sin(degrees * DEGREE);
const luminance = ([r, g, b]: readonly number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;

describe("the Atmosphere's sky", () => {
  const noon = computeSkyTable(DEFAULT_SKY_ATMOSPHERE, sine(45));
  const show = (elevation: number, azimuth: number, table = noon, sun = 45) =>
    sampleSkyTable(table, sine(sun), elevation * DEGREE, azimuth * DEGREE);

  it("is blue overhead, brighter and paler towards the horizon, and brightest around the sun", () => {
    const zenith = show(89, 180), horizon = show(3, 180), sun = show(45, 0), opposite = show(45, 180);
    expect(zenith[2]).toBeGreaterThan(2 * zenith[0]);
    expect(luminance(horizon)).toBeGreaterThan(luminance(zenith));
    expect(horizon[2] / horizon[0]).toBeLessThan(zenith[2] / zenith[0]);
    expect(luminance(sun)).toBeGreaterThan(2 * luminance(opposite));
  });

  it("shows ground of its Ground Color, as bright as a surface under the same sun and sky", () => {
    const dark = computeSkyTable({ ...DEFAULT_SKY_ATMOSPHERE, haze: 0, groundColor: [0.1, 0.1, 0.1] }, sine(45));
    const light = computeSkyTable({ ...DEFAULT_SKY_ATMOSPHERE, haze: 0, groundColor: [0.4, 0.2, 0.1] }, sine(45));
    const below = (table: typeof noon) => sampleSkyTable(table, sine(45), -89 * DEGREE, 0);
    expect(below(light)[0]).toBeGreaterThan(3 * below(dark)[0]);
    expect(below(light)[0]).toBeGreaterThan(1.5 * below(light)[1]);
    // A tenth of the light a level surface takes from the sun (its sine) and the sky, over pi.
    const expected = (0.1 * (light.sun[0] * sine(45) + dark.skyIrradiance[0])) / Math.PI;
    expect(below(dark)[0]).toBeGreaterThan(0.7 * expected);
    expect(below(dark)[0]).toBeLessThan(1.6 * expected);
  });

  it("leaves a sun 45 degrees up its own colour, then reddens and dims it until it has set", () => {
    noon.sun.forEach((value) => expect(value).toBeCloseTo(1, 6));
    const low = computeSkyTable(DEFAULT_SKY_ATMOSPHERE, sine(4)).sun;
    expect(low[0]).toBeGreaterThan(1.3 * low[1]);
    expect(low[1]).toBeGreaterThan(1.3 * low[2]);
    expect(low[0]).toBeLessThan(1);
    expect(computeSkyTable(DEFAULT_SKY_ATMOSPHERE, sine(-10)).sun).toEqual([0, 0, 0]);
  });

  it("keeps a twilight sky after sunset and darkens towards night", () => {
    const up = (sun: number) => luminance(sampleSkyTable(computeSkyTable(DEFAULT_SKY_ATMOSPHERE, sine(sun)), sine(sun), 60 * DEGREE, 90 * DEGREE));
    expect(up(-3)).toBeGreaterThan(0);
    expect(up(10)).toBeGreaterThan(up(-3));
    expect(up(-3)).toBeGreaterThan(up(-12));
  });

  it("whitens with haze", () => {
    const hazy = computeSkyTable({ ...DEFAULT_SKY_ATMOSPHERE, haze: 5 }, sine(45));
    const ratio = ([r, , b]: readonly number[]) => b! / r!;
    expect(ratio(show(20, 180, hazy))).toBeLessThan(ratio(show(20, 180)));
  });

  it("reads each texel's own light back at the texel, with more rows near the horizon", () => {
    const at = (row: number, column: number, offset = 0) =>
      [0, 1, 2].map((c) => noon.data[(offset + row * SKY_TABLE_WIDTH + column) * 3 + c]!);
    const row = Math.round(SKY_TABLE_HEIGHT * 0.7), column = SKY_TABLE_WIDTH - 1;
    const elevation = skyTableElevation(row / (SKY_TABLE_HEIGHT - 1));
    // Opposite the sun the haze's glow is a small part of what shows.
    const shown = sampleSkyTable(noon, sine(45), elevation, Math.PI);
    at(row, column).forEach((value, c) => {
      expect(shown[c]).toBeGreaterThanOrEqual(value - 1e-6);
      expect(shown[c]).toBeLessThan(1.3 * value);
    });
    const step = (from: number) => skyTableElevation((from + 1) / (SKY_TABLE_HEIGHT - 1)) - skyTableElevation(from / (SKY_TABLE_HEIGHT - 1));
    expect(step(SKY_TABLE_HEIGHT / 2)).toBeLessThan(step(SKY_TABLE_HEIGHT - 2) / 5);
  });

  it("clamps what a component stores and fills in what it lacks", () => {
    expect(parseSkyAtmosphere(undefined)).toEqual(DEFAULT_SKY_ATMOSPHERE);
    expect(parseSkyAtmosphere({ haze: 99, clouds: -1, groundColor: [2, 0.5, "x"] })).toEqual({
      haze: 10, clouds: 0, groundColor: [1, 0.5, DEFAULT_SKY_ATMOSPHERE.groundColor[2]],
    });
  });
});

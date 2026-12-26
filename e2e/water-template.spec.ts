import { expect, test } from "@playwright/test";
import type { runWaterTemplateProof } from "../apps/editor/src/testing/water-template-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Result = Awaited<ReturnType<typeof runWaterTemplateProof>>;
type Scenario = Result["captures"][number]["scenario"];

test("Built-in water's graph Material draws the lake's look", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) &&
      /shader|VALIDATE_STATUS|GL_INVALID|ERROR: 0:|context lost|fatal error/i.test(message.text())) errors.push(message.text());
  });
  await page.goto("/?test=1&waterTemplateProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __waterTemplateProof?: unknown }).__waterTemplateProof === "function");
  const result = await page.evaluate(() =>
    (window as unknown as { __waterTemplateProof: typeof runWaterTemplateProof }).__waterTemplateProof());
  await testInfo.attach("water-template", { body: JSON.stringify(result), contentType: "application/json" });
  expect(errors).toEqual([]);
  const { width, height } = result;
  const toLinear = (display: number) => {
    const value = display / 255;
    return !result.exactSrgb ? value ** 2.2 : value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const toDisplay = (linear: number) => {
    const value = Math.min(Math.max(linear, 0), 1);
    return 255 * (!result.exactSrgb ? value ** (1 / 2.2) : value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
  };
  const capture = (scenario: Scenario, water: "none" | "graph") =>
    result.captures.find((entry) => entry.scenario === scenario && entry.water === water)!;
  const rgb = (pixels: number[], pixel: number) => [pixels[pixel * 4]!, pixels[pixel * 4 + 1]!, pixels[pixel * 4 + 2]!];
  /** Pixels on the lake (`distances` ≥ 0) whose 3×3 neighbourhood is too, or off it with every neighbour off it. */
  const settled = (distances: number[], onLake: boolean) => {
    const pixels: number[] = [];
    for (let row = 1; row < height - 1; row++)
      for (let column = 1; column < width - 1; column++) {
        let uniform = true;
        for (let dy = -1; dy <= 1 && uniform; dy++)
          for (let dx = -1; dx <= 1; dx++) if ((distances[(row + dy) * width + column + dx]! >= 0) !== onLake) uniform = false;
        if (uniform) pixels.push(row * width + column);
      }
    return pixels;
  };
  const report: Record<string, unknown> = {};
  const lakes: Partial<Record<Scenario, number[]>> = {};
  for (const scenario of ["sun", "deep", "grazing", "glint", "fog", "environment"] as const) {
    const none = capture(scenario, "none"), water = capture(scenario, "graph");
    expect(water.material, scenario).toBe("NodeMaterial");
    const wet = (pixel: number) => Math.max(...rgb(water.pixels, pixel).map((value, channel) => Math.abs(value - none.pixels[pixel * 4 + channel]!))) > 3;
    const lake = settled(result.distances[scenario], true);
    const dry = settled(result.distances[scenario], false);
    lakes[scenario] = lake;
    // Two metres inside its edge (where the water fades out over the bank) and within 25 m (beyond, the far water
    // fades toward what lies behind it) the water changes every pixel, in the scenarios whose water does not resemble
    // its background: fog, the sky cube's reflection and the glare toward the sun come close to it in places.
    const open = lake.filter((pixel) => result.insets[scenario][pixel]! >= 200 && result.distances[scenario][pixel]! <= 2500);
    report[scenario] = { lake: lake.length, open: open.length, dryOpen: open.filter((pixel) => !wet(pixel)).length, dry: dry.length, wetDry: dry.filter(wet).length };
    expect(lake.length, scenario).toBeGreaterThan(width * height / 4);
    if (["sun", "deep", "grazing"].includes(scenario)) expect(open.filter((pixel) => !wet(pixel)), `${scenario}: the lake draws`).toEqual([]);
    // Nothing beside the lake changes.
    expect(dry.filter(wet), `${scenario}: beside the lake`).toEqual([]);
  }
  const mean = (scenario: Scenario, value: (color: number[]) => number) =>
    lakes[scenario]!.reduce((sum, pixel) => sum + value(rgb(capture(scenario, "graph").pixels, pixel)), 0) / lakes[scenario]!.length;
  /** Relative luminance of a linear colour. */
  const linearLuminance = ([red, green, blue]: number[]) => 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  const luminance = (color: number[]) => 0.2126 * toLinear(color[0]!) + 0.7152 * toLinear(color[1]!) + 0.0722 * toLinear(color[2]!);
  const warmth = (color: number[]) => color[0]! - color[2]!;
  const shallow = { luminance: mean("sun", luminance), warmth: mean("sun", warmth) };
  const deep = { luminance: mean("deep", luminance), warmth: mean("deep", warmth) };
  const environment = { warmth: mean("environment", warmth) };
  const saturated = (scenario: Scenario) => lakes[scenario]!.filter((pixel) => Math.max(...rgb(capture(scenario, "graph").pixels, pixel)) >= 250).length;
  // Fog: each lake pixel is the unfogged lake's (the sun scenario's view) mixed toward the fog colour by Babylon PBR's
  // rule, the linear factor (fog end minus distance over its span) decoded, in linear colour.
  const fogApart = lakes.fog!.map((pixel) => {
    const distance = result.distances.fog[pixel]!;
    const factor = toLinear(255 * Math.min(Math.max((result.fog.end - distance) / (result.fog.end - result.fog.start), 0), 1));
    return Math.max(...rgb(capture("sun", "graph").pixels, pixel).map((value, channel) => {
      const fog = toLinear(255 * result.fog.color[channel]!);
      return Math.abs(capture("fog", "graph").pixels[pixel * 4 + channel]! - toDisplay(fog + (toLinear(value) - fog) * factor));
    }));
  }).sort((a, b) => a - b);
  const fogMean = fogApart.reduce((sum, value) => sum + value, 0) / fogApart.length;
  const fogShift = lakes.fog!.reduce((sum, pixel) => sum + Math.max(...rgb(capture("fog", "graph").pixels, pixel).map((value, channel) =>
    Math.abs(value - capture("sun", "graph").pixels[pixel * 4 + channel]!))), 0) / lakes.fog!.length;
  // At Low quality the water has no scene copy to see its bed by. Over a bed two metres down, in open water:
  // its colour, and how much of the bed's own light still comes through (sand against black, with water over without).
  const open = lakes.sun!.filter((pixel) => result.insets.sun[pixel]! >= 900);
  const tier = (quality: "medium" | "low", floor: "sand" | "black", water: boolean) => {
    const { pixels } = result.tiers.find((entry) => entry.quality === quality && entry.floor === floor && entry.water === water)!;
    return [0, 1, 2].map((channel) => open.reduce((sum, pixel) => sum + toLinear(rgb(pixels, pixel)[channel]!), 0) / open.length);
  };
  const bedShare = (quality: "medium" | "low") => {
    const seen = (water: boolean) => linearLuminance(tier(quality, "sand", water)) - linearLuminance(tier(quality, "black", water));
    return seen(true) / seen(false);
  };
  const lowWater = {
    pixels: open.length, bed: tier("low", "sand", false), low: tier("low", "sand", true), medium: tier("medium", "sand", true),
    bedShare: { low: bedShare("low"), medium: bedShare("medium") },
  };
  report.lowWater = lowWater;
  report.look = {
    shallow, deep, environment, glint: saturated("glint"), sunGlint: saturated("sun"),
    fog: { mean: fogMean, p95: fogApart[Math.floor(fogApart.length * 0.95)], largest: fogApart.at(-1), shift: fogShift },
  };
  await testInfo.attach("water-template-report", { body: JSON.stringify(report), contentType: "application/json" });
  // Two metres of water take the red out of the sand's light at Low as at Medium, whose colour it stays near, and cover
  // most of the bare sand, which still shows (measured, linear: 0.24, 0.32, 0.29 against Medium's 0.22, 0.45, 0.33 and
  // the sand's 0.81, 0.63, 0.32, with 0.37 of the bed's light coming through).
  expect(lowWater.pixels).toBeGreaterThan(500);
  expect(lowWater.low[0]).toBeLessThan(Math.min(lowWater.low[1]!, lowWater.low[2]!));
  expect(Math.hypot(...lowWater.low.map((value, channel) => value - lowWater.medium[channel]!))).toBeLessThan(0.2);
  expect(lowWater.bedShare.low).toBeLessThan(0.5);
  expect(lowWater.bedShare.low).toBeGreaterThan(0.15);
  // Shallow water shows its sand floor: deep water is darker and bluer (measured: luminance 0.29 against 0.49, red
  // minus blue -57 against 8).
  expect(deep.luminance).toBeLessThan(shallow.luminance * 0.8);
  expect(deep.warmth).toBeLessThan(shallow.warmth - 30);
  // The environment cube (orange above, pale around) warms the reflection (measured: red minus blue 46).
  expect(environment.warmth).toBeGreaterThan(shallow.warmth + 20);
  // Toward the sun its glints saturate (measured: 105 pixels and more); from above with the sun behind, none do.
  expect(saturated("glint")).toBeGreaterThan(40);
  expect(saturated("sun")).toBe(0);
  // The fog mixes the lake toward its colour by that rule. The water's refraction reads the floor fogged at its own,
  // farther, distance, so the rule holds on average (measured: mean 2.2/255, 95th percentile 4.0, against a shift of
  // 23.6/255 from the unfogged lake).
  expect(fogShift).toBeGreaterThan(3 * fogMean);
  expect(fogMean).toBeLessThan(3.5);
  expect(fogApart[Math.floor(fogApart.length * 0.95)]).toBeLessThan(6);
});

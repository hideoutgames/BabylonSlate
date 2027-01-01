import { expect, test, type Page } from "@playwright/test";
import type { ParticleValuesCase, runFirstPlaceProof, runParticleBirthsProof, runParticleRandomsProof, runParticleValuesProof } from "../apps/editor/src/testing/particle-values-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const launched = [Math.sin(Math.PI / 3), 0.5, 0];
/** Slower over its life, and dragged: what the particle then really moves by is what Speed has to say. */
const slowed = { overLife: { velocity: { enabled: true, multiplier: { mode: "curve", keys: [{ t: 0, value: 1.5 }, { t: 1, value: 0.25 }] } }, drag: { enabled: true, amount: { mode: "curve", keys: [{ t: 0, value: 0 }, { t: 1, value: 0.5 }] } } } };
/** One number, a random one that stays, one that changes over the particle's life, and another random one. */
const dynamic = { enabled: true, param1: { mode: "constant", value: 0.5 }, param2: { mode: "range", min: -1, max: 1 },
  param3: { mode: "curve", keys: [{ t: 0, value: -2 }, { t: 0.2, value: -1 }, { t: 0.5, value: 1.8 }, { t: 1, value: 0 }] }, param4: { mode: "range", min: 0, max: 2 } };
/** Faster than it may fly: it is held back until it does not. */
const limited = { overLife: { speedLimit: { enabled: true, limit: { mode: "constant", value: 100 }, damping: 0.7 } } };
const CASES: [label: string, options: Omit<ParticleValuesCase, "gpu">][] = [
  ["World Space", { space: "world" }],
  ["Local Space, slower over its life", { space: "local", payload: slowed }],
  ["World Space, slower over its life, a kilometre out", { space: "world", far: [100_000, 0, 100_000], payload: slowed }],
  ["Local Space, a kilometre out, stretched", { space: "local", far: [100_000, 0, 100_000], billboard: "stretched" }],
  ["World Space, away from the camera, under a Speed Limit", { space: "world", turn: 1.2, payload: limited }],
  ["Local Space, away from the camera", { space: "local", turn: 1.2 }],
  ["Dynamic Parameters", { space: "world", payload: { overLife: { dynamicParameters: dynamic } } }],
  ["World Space, standing up, pulled aside", { space: "world", billboard: "y", payload: { forces: { gravity: { enabled: true, acceleration: [30, 0, 0], local: false } } } }],
];
async function read(page: Page, options: ParticleValuesCase) {
  return page.evaluate((wanted) => (window as unknown as { __particleValuesProof: typeof runParticleValuesProof }).__particleValuesProof(wanted), options);
}

for (const gpu of [true, false]) {
  test(`a Material reads a particle's position, direction, speed, relative time, size and Dynamic Parameters, a texture's size and a cube's color, on the ${gpu ? "GPU" : "CPU"}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("/?test=1&particleValuesProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __particleValuesProof?: unknown }).__particleValuesProof === "function");
    for (const [label, options] of CASES) {
      const { drawn, told, glError } = await read(page, { gpu, ...options });
      expect(glError, label).toBe(0);
      // One step of 256, encoded for the display, is under a hundredth of a value's range.
      for (const [value, range] of [["position", 400], ["direction", 2], ["speed", 400], ["time", 1], ["size", 200], ["texelSize", 1], ["rgb", 8], ["params", 4], ["param4", 4]] as const) {
        told[value].forEach((expected, channel) => expect(Math.abs(drawn[value][channel]! - expected), `${label}: ${value} ${JSON.stringify(drawn[value])} for ${JSON.stringify(told[value])}`).toBeLessThan(range * 0.01));
      }
      // The records themselves: it left along the emitter's own up, and what was asked of it holds.
      if (options.turn) expect(told.direction[2]!).toBeGreaterThan(0.4);
      if (options.payload === limited) expect(told.speed[0]!).toBeLessThan(100);
      if (!options.turn && !options.payload) {
        launched.forEach((expected, axis) => expect(told.direction[axis]!).toBeCloseTo(expected, 2));
        expect(told.speed[0]!).toBeCloseTo(120, 0);
      }
      expect(told.size[1]! / told.size[0]!).toBeCloseTo(4 / 3, 3);
      expect(told.time[0]!).toBeGreaterThan(0.1);
    }
  });
}

for (const gpu of [true, false]) {
  test(`a particle keeps its random number for its life, and the next one in its place draws a new one, on the ${gpu ? "GPU" : "CPU"}`, async ({ page }) => {
    await page.goto("/?test=1&particleValuesProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __particleRandomsProof?: unknown }).__particleRandomsProof === "function");
    const { born, flying, successors } = await page.evaluate((wanted) => (window as unknown as { __particleRandomsProof: typeof runParticleRandomsProof }).__particleRandomsProof(wanted), { gpu });
    expect(born.length).toBeGreaterThan(12);
    expect(new Set(born).size).toBe(born.length);
    expect(flying.filter((number) => born.includes(number)).length).toBeGreaterThan(12);
    expect(successors.length).toBeGreaterThan(12);
    expect(successors.filter((number) => born.includes(number))).toEqual([]);
  });
}

test("every birth on the GPU draws new numbers for every Random Range, also after as many births as the Capacity, and the same first numbers give the same run", async ({ page }) => {
  await page.goto("/?test=1&particleValuesProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __particleBirthsProof?: unknown }).__particleBirthsProof === "function");
  const [first, second] = await page.evaluate(() => (window as unknown as { __particleBirthsProof: typeof runParticleBirthsProof }).__particleBirthsProof());
  const names = ["Lifetime", "Size", "Scale X", "Scale Y", "Start Rotation", "Speed", "place X", "place Y", "direction", "color", "Rotation Speed"];
  // By value, the places in the buffer where it came back. Two of four may be equal by chance: they are picked from a table.
  const repeated = names.map((name, value) => [name, first![0]!.flatMap((_, place) => new Set(first!.map((births) => births[place]![value])).size < 3 ? [place] : [])]);
  expect(repeated).toEqual(names.map((name) => [name, []]));
  // Each has a number of its own, as on the CPU: over the 64 births, two that share one would go up and down together (1).
  const births = first!.flat(), values = names.map((_, value) => births.map((birth) => birth[value]!));
  const deviations = values.map((of) => { const mean = of.reduce((sum, value) => sum + value, 0) / of.length; return of.map((value) => value - mean); });
  const product = (one: number[], other: number[]) => one.reduce((sum, value, index) => sum + value * other[index]!, 0);
  const together = deviations.flatMap((one, a) => deviations.slice(a + 1).flatMap((other, b) =>
    Math.abs(product(one, other)) / Math.sqrt(product(one, one) * product(other, other)) > 0.65 ? [`${names[a]} and ${names[a + 1 + b]}`] : []));
  expect(together).toEqual([]);
  expect(second).toEqual(first);
});

test("the particles born one after the other in the first place of the GPU's buffer have unrelated random numbers", async ({ page }) => {
  await page.goto("/?test=1&particleValuesProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __firstPlaceProof?: unknown }).__firstPlaceProof === "function");
  const numbers = await page.evaluate(() => (window as unknown as { __firstPlaceProof: typeof runFirstPlaceProof }).__firstPlaceProof());
  expect(numbers.length).toBeGreaterThan(20);
  // How far each is from the one before, round the circle of 0 to 1, in twentieths: a ramp keeps to one or two of them.
  const steps = new Set(numbers.slice(1).map((number, index) => Math.floor(((number - numbers[index]! + 1) % 1) * 20)));
  expect(steps.size, JSON.stringify(numbers.map((number) => number.toFixed(3)))).toBeGreaterThan(5);
});

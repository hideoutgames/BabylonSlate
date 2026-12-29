import { describe, expect, it } from "vitest";
import { identityTransform } from "./math-rng";
import {
  createDefaultWaterDefinition, createWaterWaveOutput, invertWaterWaves, normalizeWaterBody, sampleWaterSurface, waterBankGain,
  type WaterBodyProperties, type WaterDefinition, type WaterKind,
} from "./water";
import { createWaterBlendSample, evaluateWaterBlend, sampleWaterBlend, WaterBlendIndex, type WaterBlendBody } from "./water-blend";
import { DEFAULT_WATER_BLEND_DISTANCE, normalizeWaterBlendDistance } from "./water-settings";
import { normalizeRenderProjectSettings } from "./project";
import { waterSpectrum } from "./water-spectrum";
import { UNITS_PER_METRE } from "./world-units";

/** Water measures in world units (centimetres); the scenes below are written in metres. */
const M = UNITS_PER_METRE;
/** Authored body properties in metres, as world units. */
const scaled = (props: Record<string, unknown>) => Object.fromEntries(Object.entries(props).map(([key, value]) =>
  [key, ["width", "length", "depth", "flowSpeed"].includes(key) ? (value as number) * M
    : key === "points" ? (value as number[][]).map((point) => point.map((n) => n * M)) : value]));

const calm = { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 };
const body = (kind: WaterKind, props: Record<string, unknown>, x = 0, y = 0, z = 0, definition: WaterDefinition = calm): WaterBlendBody => {
  const transform = identityTransform();
  transform.position = { x: x * M, y: y * M, z: z * M };
  return { definition, body: normalizeWaterBody(scaled(props), kind), transform };
};
const lake = (x: number, width = 20, y = 0, definition?: WaterDefinition, props: Record<string, unknown> = {}) =>
  body("lake", { width, length: width, ...props }, x, y, 0, definition);

/** The answer the world gives at X/Z (metres): the owning body's blended surface (`sampleWaterBlend` with ownership). */
function worldSample(index: WaterBlendIndex, x: number, z: number, time = 0) {
  const found = index.bodies.map((_, i) => sampleWaterBlend(index, i, { x: x * M, y: -M, z: z * M }, time)).filter((sample) => sample.found);
  return { count: found.length, sample: found[0] };
}

describe("Water Blend Distance setting", () => {
  it("defaults to 8 m (800 world units), keeps 0 (off) and clamps, and travels with the render settings", () => {
    expect(normalizeWaterBlendDistance(undefined)).toBe(DEFAULT_WATER_BLEND_DISTANCE);
    expect(normalizeWaterBlendDistance(0)).toBe(0);
    expect(normalizeWaterBlendDistance(-3)).toBe(0);
    expect(normalizeWaterBlendDistance(1e6)).toBe(6400);
    expect(normalizeRenderProjectSettings({}).water).toEqual({ blendDistance: 800, style: "brightDay", styleWaves: true });
    expect(normalizeRenderProjectSettings({ water: { blendDistance: 2.5 } }).water).toEqual({ blendDistance: 2.5, style: "brightDay", styleWaves: true });
  });
});

/**
 * The blended surface height the way queries once found it: the inversion's Gerstner gain read from the blend kernel at
 * every iterate (with central-difference gradients), then the kernel once at the converged rest point. Null where the
 * body has no water.
 */
function perStepBlendHeight(index: WaterBlendIndex, self: number, position: { x: number; y: number; z: number }, time: number): number | null {
  const me = index.bodies[self]!, spectrum = waterSpectrum(me.definition), scale = me.referenceScale;
  const sample = createWaterBlendSample(), fade = new Float64Array(2), wave = createWaterWaveOutput();
  const gainAt = (x: number, z: number) => {
    if (!evaluateWaterBlend(index, self, x, position.y, z, sample)) return 0;
    waterBankGain(sample.union, me.fadeLength * sample.offsetScale, fade);
    return fade[0]! * sample.offsetScale;
  };
  const h = 0.05 * M;
  invertWaterWaves(spectrum, position.x, position.z, time, wave, scale, {
    sample(x, z, out) {
      out[0] = gainAt(x, z);
      out[1] = (gainAt(x + h, z) - gainAt(x - h, z)) / (2 * h);
      out[2] = (gainAt(x, z + h) - gainAt(x, z - h)) / (2 * h);
    },
  });
  if (!evaluateWaterBlend(index, self, wave[11]!, position.y, wave[12]!, sample) || sample.union < 0) return null;
  return sample.restHeight + sample.heightScale * wave[0]!;
}

describe("Water blend index", () => {
  it("pairs bodies within the distance at compatible heights and rebuilds only when an input changes", () => {
    const index = new WaterBlendIndex();
    const bodies = [lake(0), lake(25), lake(70), lake(0, 20, 30), body("global", {}, 0, 0, 0)];
    expect(index.update(bodies, 8 * M)).toBe(true);
    // 5 m apart: neighbours. 25 m apart: not. 30 m above: not. The ocean pairs with every body at its level.
    expect(index.neighbours(0)).toEqual([1, 4]);
    expect(index.neighbours(2)).toEqual([4]);
    expect(index.neighbours(3)).toEqual([]);
    expect(index.neighbours(4)).toEqual([0, 1, 2]);
    expect(index.update(bodies, 8 * M)).toBe(false);
    bodies[1]!.transform.position.x = 40 * M;
    expect(index.update(bodies, 8 * M)).toBe(true);
    expect(index.neighbours(0)).toEqual([4]);
    // A body moving into reach of a differently coloured one (only poses changed) gets fresh matches for its new list.
    bodies[2]!.definition = { ...calm, shallowColor: [0.1, 0.7, 0.3] };
    expect(index.update(bodies, 8 * M)).toBe(true);
    bodies[2]!.transform.position.x = 52 * M;
    expect(index.update(bodies, 8 * M)).toBe(true);
    expect(index.neighbours(1)).toEqual([2, 4]);
    expect([index.colorsMatch(1, 0), index.colorsMatch(1, 1), index.wavesMatch(1, 0)]).toEqual([false, true, true]);
    expect(index.update(bodies, 0)).toBe(true);
    expect(bodies.map((_, i) => index.neighbours(i).length)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("Water blend surface", () => {
  it("lets exactly one body answer across two overlapping lakes, with one shared rest height and wave scale", () => {
    const definition = createDefaultWaterDefinition();
    const index = new WaterBlendIndex();
    index.update([lake(0, 20, 0, definition, { waveScale: 0.2 }), lake(14, 20, 0.6, definition, { waveScale: 0.8 })], 8 * M);
    const a = createWaterBlendSample(), b = createWaterBlendSample();
    for (let x = 4.5; x <= 9.5; x += 0.25) {
      expect(evaluateWaterBlend(index, 0, x * M, 0, 0, a) && evaluateWaterBlend(index, 1, x * M, 0, 0, b)).toBe(true);
      // Shares sum to one and both bodies agree on the blended surface.
      expect(a.weight + b.weight).toBeCloseTo(1, 12);
      expect(a.restHeight / M).toBeCloseTo(b.restHeight / M, 12);
      expect(a.heightScale * 0.2).toBeCloseTo(b.heightScale * 0.8, 12);
      expect(a.union / M).toBeCloseTo(b.union / M, 12);
      // Neither edge inside the overlap is a shore.
      expect(a.union).toBeGreaterThan(2 * M);
      expect((a.margin >= 0 ? 1 : 0) + (b.margin >= 0 ? 1 : 0)).toBe(1);
    }
    // Far inside each lake its own surface is unchanged.
    expect(evaluateWaterBlend(index, 0, -6 * M, 0, 0, a) && a.restHeight === 0 && a.heightScale === 1 && a.margin === 1).toBe(true);
  });

  it("keeps a river's current into a lake until its end, then hands over to the lake", () => {
    const index = new WaterBlendIndex();
    const river = body("river", { width: 6, flowSpeed: 2, points: [[0, 0, -40], [0, 0, 6]] });
    index.update([lake(0, 30, 0, calm), river], 8 * M);
    const r = createWaterBlendSample(), l = createWaterBlendSample();
    // Inside the lake, along the river: the river owns its middle and carries nearly all of its current (a reach
    // narrower than the distance always shares a little with the lake); no shore at its end cap.
    evaluateWaterBlend(index, 1, 0, 0, -5 * M, r);
    expect(r.margin).toBeGreaterThan(0.8);
    expect(r.flowZ).toBeGreaterThan(1.8 * M);
    evaluateWaterBlend(index, 1, 0, 0, 5.5 * M, r);
    expect(r.union).toBeGreaterThan(5 * M);
    // Past the river's end the lake owns, and the current fades out across the blend.
    evaluateWaterBlend(index, 0, 0, 0, 10 * M, l);
    expect(l.margin).toBeGreaterThan(0);
    expect(l.flowZ).toBeGreaterThan(0.3 * M);
    expect(l.flowZ).toBeLessThan(M);
    evaluateWaterBlend(index, 0, 0, 0, 13.5 * M, l);
    expect(l.flowZ).toBe(0);
    // Where the river crosses the lake's shore, the lake has no shore under it.
    evaluateWaterBlend(index, 0, 0, 0, -14.9 * M, l);
    expect(l.union).toBeGreaterThan(M);
  });

  it("lets a lake take over from Global Water Volume inside its footprint and draw nothing of the ocean there", () => {
    const index = new WaterBlendIndex();
    index.update([body("global", {}), lake(0, 20, 0.2)], 8 * M);
    const ocean = createWaterBlendSample(), inner = createWaterBlendSample();
    evaluateWaterBlend(index, 0, 0, 0, 0, ocean); evaluateWaterBlend(index, 1, 0, 0, 0, inner);
    expect([ocean.margin < 0, inner.margin > 0, inner.restHeight]).toEqual([true, true, 0.2 * M]);
    // At the lake's edge the two meet halfway; outside its reach the ocean is untouched.
    evaluateWaterBlend(index, 0, 10 * M, 0, 0, ocean);
    expect(ocean.restHeight / M).toBeCloseTo(0.1, 6);
    evaluateWaterBlend(index, 0, 14.5 * M, 0, 0, ocean);
    expect([ocean.restHeight, ocean.margin]).toEqual([0, 1]);
  });

  it("calms bodies with different swells toward their seam, so they meet flat and continuous", () => {
    const long = { ...createDefaultWaterDefinition(), waveLength: 30 * M };
    const index = new WaterBlendIndex();
    index.update([lake(0, 20, 0, createDefaultWaterDefinition()), lake(16, 20, 0, long)], 8 * M);
    const a = createWaterBlendSample(), b = createWaterBlendSample();
    evaluateWaterBlend(index, 0, 8 * M, 0, 0, a); evaluateWaterBlend(index, 1, 8 * M, 0, 0, b);
    expect(a.weight).toBeCloseTo(0.5, 9);
    expect([a.heightScale, b.heightScale, a.offsetScale, b.offsetScale].map((v) => Math.abs(v) < 1e-9)).toEqual([true, true, true, true]);
    evaluateWaterBlend(index, 0, -2 * M, 0, 0, a);
    expect(a.heightScale).toBe(1);
  });

  it("shows one body's waves running on into the other's water, alike from both sides of every seam", () => {
    const sea = { ...calm, waveHeight: 80 }, choppy = { ...calm, waveHeight: 60, waveSeed: 7 }, other = { ...calm, waveHeight: 40, waveSeed: 9 };
    const index = new WaterBlendIndex();
    // Two lakes of their own waves in the sea, touching each other as well.
    index.update([body("global", {}, 0, 0, 0, sea), lake(-10, 20, 0, choppy), lake(10, 20, 0, other)], 800);
    expect([0, 1, 2].map((i) => index.host(i))).toEqual([-1, 0, 0]);
    const samples = [0, 1, 2].map(createWaterBlendSample);
    const at = (x: number, z: number) => samples.map((s, i) => evaluateWaterBlend(index, i, x * M, 0, z * M, s, true) ? { ...s } : null);
    // In the sea its own, all of them, up to the shore of a lake; in a lake's middle the lake's.
    const [open] = at(-40, 0), [edgeSea, edgeLake] = at(-20, 0), middle = at(-10, 0)[1]!;
    expect([open!.shownWaves, open!.hostWaves, edgeSea!.shownWaves]).toEqual([1, 0, 1]);
    expect(edgeLake!.shownWaves).toBeCloseTo(0, 9);
    expect(edgeLake!.hostWaves).toBeCloseTo(1, 9);
    expect([middle.shownWaves, middle.hostWaves].map((v) => Math.abs(v))).toEqual([1, expect.closeTo(0, 9)]);
    // Halfway in, the two at equal power: no strip of flat water.
    for (let x = -20; x <= -10; x += 0.25) {
      const s = at(x, 0)[1]!;
      expect(s.shownWaves ** 2 + s.hostWaves ** 2, `${x}`).toBeCloseTo(1, 9);
    }
    // Around where all three meet, whichever two share a seam show the same: the sea's waves, or none.
    const shown = (i: number) => ({ sea: i === 0 ? samples[0]!.shownWaves : samples[i]!.hostWaves, own: i === 0 ? 0 : samples[i]!.shownWaves });
    let seams = 0;
    for (let z = -6; z <= 6; z += 0.05) for (let x = -3; x <= 3; x += 0.05) {
      const found = at(x, z), order = [0, 1, 2].filter((i) => found[i]).sort((a, b) => samples[b]!.weight - samples[a]!.weight);
      if (samples[order[0]!]!.weight - samples[order[1]!]!.weight > 0.01) continue;
      seams++;
      const [a, b] = [shown(order[0]!), shown(order[1]!)];
      expect(Math.abs(a.sea - b.sea), `${x}, ${z}`).toBeLessThan(0.02);
      expect(Math.max(a.own, b.own), `${x}, ${z}`).toBeLessThan(0.02);
    }
    expect(seams).toBeGreaterThan(20);
  }, 30_000);

  it("rounds the corner where a lake meets an ocean's edge into a smooth shoreline, with no cliff where either fades", () => {
    const index = new WaterBlendIndex();
    index.update([body("ocean", { width: 400, length: 300 }, 0, 0, -150), body("lake", { width: 60, length: 54 }, 0, 0, 22)], 8 * M);
    const s = createWaterBlendSample(), h = 0.05;
    // In metres, so its slope is a slope.
    const union = (x: number, z: number) => evaluateWaterBlend(index, 1, x * M, 0, z * M, s, true) ? s.union / M : NaN;
    let steepest = 0;
    for (let x = -34; x <= -14; x += 0.25) for (let z = -2; z <= 10; z += 0.25) {
      // Near the shoreline the union is as gentle as a distance: a steeper one draws the corner as a stepped tab.
      if (!(Math.abs(union(x, z)) < 1)) continue;
      steepest = Math.max(steepest, Math.hypot((union(x + h, z) - union(x - h, z)) / (2 * h), (union(x, z + h) - union(x, z - h)) / (2 * h)));
    }
    expect(steepest).toBeLessThan(1.1);
  });

  it("fills a gap narrower than the distance with water, and leaves it dry when blending is off", () => {
    const bodies = [lake(0, 20), lake(23, 20)];
    const index = new WaterBlendIndex();
    index.update(bodies, 8 * M);
    expect(worldSample(index, 11.5, 0).count).toBe(1);
    expect(worldSample(index, 11.5, 3).count).toBe(1);
    index.update(bodies, 0);
    expect(worldSample(index, 11.5, 0).count).toBe(0);
  });

  it("answers queries with one continuous surface across a seam between lakes of different Wave Scale", () => {
    const definition = { ...createDefaultWaterDefinition(), waveHeight: 0.3 * M, waveLength: 16 * M, steepness: 0.6 };
    const index = new WaterBlendIndex();
    index.update([lake(0, 24, 0, definition, { waveScale: 0.3 }), lake(18, 24, 0.4, definition, { waveScale: 1 })], 8 * M);
    for (const time of [0.3, 2.1, 5.7]) {
      let previous: number | null = null, steepest = 0;
      for (let x = -4; x <= 22; x += 0.1) {
        const { count, sample } = worldSample(index, x, 1.3, time);
        expect(count).toBe(1);
        if (previous !== null) steepest = Math.max(steepest, Math.abs(sample!.height - previous) / (0.1 * M));
        previous = sample!.height;
      }
      // The waves' own slopes stay under 1; a step between surfaces would read as a slope of metres per decimetre.
      expect(steepest).toBeLessThan(1);
    }
  });

  it("agrees with the per-step inversion to well under a millimetre across seams of differing rest height and swell", () => {
    const definition = { ...createDefaultWaterDefinition(), waveHeight: 0.3 * M, waveLength: 16 * M, steepness: 0.6 };
    const scenarios: Array<{ bodies: WaterBlendBody[]; from: number; to: number }> = [
      { bodies: [lake(0, 24, 0, definition, { waveScale: 0.3 }), lake(18, 24, 0.4, definition, { waveScale: 1 })], from: -4, to: 22 },
      { bodies: [body("global", {}, 0, 0, 0, definition), lake(0, 20, 0.2, definition, { waveScale: 0.5 })], from: 0, to: 13 },
    ];
    for (const { bodies, from, to } of scenarios) {
      const index = new WaterBlendIndex();
      index.update(bodies, 8 * M);
      let compared = 0, worst = 0;
      for (const time of [0.3, 2.1, 5.7]) {
        for (let x = from; x <= to; x += 0.05) {
          // The world still finds exactly one surface (the owner), however early the others give up.
          expect(worldSample(index, x, 1.3, time).count).toBe(1);
          for (let self = 0; self < bodies.length; self++) {
            const position = { x: x * M, y: -M, z: 1.3 * M };
            const fast = sampleWaterBlend(index, self, position, time, false), reference = perStepBlendHeight(index, self, position, time);
            expect(fast.found).toBe(reference !== null);
            if (reference === null) continue;
            worst = Math.max(worst, Math.abs(fast.height - reference));
            compared++;
          }
        }
      }
      expect(compared).toBeGreaterThan(1000);
      expect(worst).toBeLessThan(1e-4 * M);
    }
  });

  it("leaves a body without neighbours on the unblended path", () => {
    const index = new WaterBlendIndex();
    const alone = lake(0, 20, 0, { ...createDefaultWaterDefinition(), steepness: 0.7 });
    index.update([alone, lake(80, 20)], 8 * M);
    for (const [x, z] of [[0, 0], [8, 3], [-9.6, 0.4]] as const) {
      const position = { x: x * M, y: -0.5 * M, z: z * M };
      expect(sampleWaterBlend(index, 0, position, 1.4)).toEqual(sampleWaterSurface(alone.definition, alone.body as WaterBodyProperties, position, 1.4, alone.transform));
    }
  });
});

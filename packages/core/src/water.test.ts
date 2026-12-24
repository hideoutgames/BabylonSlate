import { describe, expect, it } from "vitest";
import { identityTransform } from "./math-rng";
import { eulerDegreesToQuaternion, quatRotateVector } from "./euler";
import {
  WATER_WAVE_INVERT_TOLERANCE, createDefaultWaterDefinition, createWaterWaveOutput, invertWaterWaves, normalizeWaterBody, normalizeWaterDefinition,
  sampleWaterSurface, sampleWaterWaves, waterBankFadeLength, waterBankGain, waterFootprint, waterHorizontalEnvelope, waterRiverCentreline,
  waterWaveEnvelope,
} from "./water";
import {
  evaluateWaterSpectrum, WATER_SPECTRUM_GRAVITY, WATER_SPECTRUM_PERIOD, WATER_SPECTRUM_PHYSICS_RATE, WATER_SPECTRUM_TURNS, waterFoamScale,
  waterFoamSpread, waterFoamThreshold, waterSpectrum, WaterSpectrumField, WaterSpectrumModes, waterSpectrumUndrawnVariance,
} from "./water-spectrum";
import { UNITS_PER_METRE } from "./world-units";

/** Water measures in world units (centimetres); the scenes below are written in metres. */
const M = UNITS_PER_METRE;
const v = (x: number, y: number, z: number) => ({ x: x * M, y: y * M, z: z * M });

const realistic = createDefaultWaterDefinition();
const storm = { ...realistic, waveHeight: 1.2 * M, waveLength: 30 * M, swellHeight: 0.6 * M, swellLength: 90 * M, steepness: 1 };

describe("Water surfaces", () => {
  const flat = { ...realistic, waveHeight: 0, swellHeight: 0 };
  it("bounds Ocean independently of the camera and reserves infinite coverage for Global Water Volume", () => {
    const ocean = normalizeWaterBody({ width: 20 * M, length: 10 * M }, "ocean");
    expect(sampleWaterSurface(flat, ocean, v(9, -1, 4), 0)).toMatchObject({ found: true, edgeDistance: M });
    expect(sampleWaterSurface(flat, ocean, v(11, 0, 0), 0).found).toBe(false);
    expect(sampleWaterSurface(flat, normalizeWaterBody({}, "global"), v(100000, -1, -100000), 0)).toMatchObject({ found: true, height: 0 });
  });
  it("keeps wave height, wavelength, normals and current speed in world units when a volume moves or stretches", () => {
    const water = realistic, body = normalizeWaterBody({ width: 80 * M, length: 80 * M, flowSpeed: 2 * M }, "ocean");
    const moved = { ...identityTransform(), position: v(7, 0, -4), scale: { x: 8, y: -3, z: 0.5 } };
    for (const point of [v(2, -1, 3), v(5, -1, -2)]) {
      const before = sampleWaterSurface(water, body, point, 1.7);
      const after = sampleWaterSurface(water, body, point, 1.7, moved);
      expect(after.height).toBeCloseTo(before.height, 6);
      expect(after.normal.x).toBeCloseTo(before.normal.x, 6);
      expect(after.velocity).toEqual(before.velocity);
    }
  });
  it("keeps a scaled, translated lake bounded and reports signed immersion", () => {
    const body = normalizeWaterBody({ width: 10 * M, length: 4 * M });
    const transform = { ...identityTransform(), position: v(20, 3, 10), scale: { x: 2, y: 1, z: 1 } };
    expect(sampleWaterSurface(flat, body, v(20, 2, 10), 0, transform)).toMatchObject({ found: true, height: 3 * M, depth: M });
    expect(sampleWaterSurface(flat, body, v(20, 4, 10), 0, transform).depth).toBe(-M);
    expect(sampleWaterSurface(flat, body, v(29, 3, 11.5), 0, transform).found).toBe(false);
    expect(sampleWaterSurface(flat, { ...body, enabled: false }, v(20, 2, 10), 0, transform).found).toBe(false);
  });
  it("follows a river's centreline elevation and directed current without filling its bounding rectangle", () => {
    const body = normalizeWaterBody({ width: 2 * M, flowSpeed: 3 * M, curvature: 0, points: [[0, 4 * M, 0], [0, 2 * M, 10 * M], [10 * M, 0, 10 * M]] }, "river");
    expect(sampleWaterSurface(flat, body, v(0, 0, 5), 0)).toMatchObject({ found: true, height: 3 * M, velocity: { x: 0, z: 3 * M } });
    expect(sampleWaterSurface(flat, body, v(5, 0, 10), 0)).toMatchObject({ found: true, height: M, velocity: { x: 3 * M, z: 0 } });
    expect(sampleWaterSurface(flat, body, v(5, 0, 5), 0).found).toBe(false);
  });
  it("curves a river through its control points and narrows or widens it at each point", () => {
    const points: [number, number, number][] = [[0, 0, 0], [0, 0, 10 * M], [10 * M, 0, 10 * M]];
    const curved = normalizeWaterBody({ width: 2 * M, points, widthScales: [1, 1, 4] }, "river");
    const line = waterRiverCentreline(curved);
    // Every control point stays on the path, while the first reach bows away from its straight chord.
    for (const [x, , z] of points) expect(line.some((p) => Math.hypot(p.x - x, p.z - z) < 1e-7)).toBe(true);
    const straight = { ...curved, curvature: 0 };
    expect(sampleWaterSurface(flat, curved, v(0.9, -1, 7), 0).found).toBe(false);
    expect(sampleWaterSurface(flat, curved, v(-1.5, -1, 7), 0).found).toBe(true);
    expect(sampleWaterSurface(flat, straight, v(0.9, -1, 7), 0).found).toBe(true);
    expect(sampleWaterSurface(flat, straight, v(-1.5, -1, 7), 0).found).toBe(false);
    // The downstream point is four times as wide as Width.
    expect(sampleWaterSurface(flat, curved, v(10, -1, 13.5), 0).found).toBe(true);
    expect(sampleWaterSurface(flat, curved, v(1.5, -1, 1), 0).found).toBe(false);
    expect(normalizeWaterBody({ points, widthScales: [2, "x"] }, "river").widthScales).toEqual([2, 1, 1]);
  });
  it("keeps river elevation and width linear while shared spline sampling bends its footprint", () => {
    const body = normalizeWaterBody({ width: 4 * M, points: [[0, 9 * M, 0], [0, 3 * M, 10 * M], [10 * M, 0, 10 * M]], widthScales: [1, 2, 4] }, "river");
    const line = waterRiverCentreline(body);
    const halfway = line.find((point) => point.y === 6 * M)!;
    expect(halfway.x / M).toBeCloseTo(-0.625, 10);
    expect(halfway.z / M).toBeCloseTo(5.625, 10);
    expect(halfway.halfWidth).toBe(3 * M);
    expect(line.at(-1)).toEqual({ x: 10 * M, y: 0, z: 10 * M, halfWidth: 8 * M });
  });
  it("reports normals matching the moving surface, and a flat sea at Wave Scale 0", () => {
    for (const water of [realistic, storm]) {
      const p = sampleWaterWaves(water, 2 * M, 3 * M, 1.01), h = 0.0001 * M;
      const dx = (sampleWaterWaves(water, 2 * M + h, 3 * M, 1.01).height - sampleWaterWaves(water, 2 * M - h, 3 * M, 1.01).height) / (2 * h);
      const dz = (sampleWaterWaves(water, 2 * M, 3 * M + h, 1.01).height - sampleWaterWaves(water, 2 * M, 3 * M - h, 1.01).height) / (2 * h);
      expect(-p.normal.x / p.normal.y).toBeCloseTo(dx, 5);
      expect(-p.normal.z / p.normal.y).toBeCloseTo(dz, 5);
    }
    const still = sampleWaterWaves(realistic, 2 * M, 3 * M, 1, 0);
    expect([Math.abs(still.height), Math.abs(still.velocity), still.normal.y]).toEqual([0, 0, 1]);
  });
  it("intersects a tilted, mirrored river at the same world position as its rendered surface", () => {
    const body = normalizeWaterBody({ width: 4 * M, points: [[0, 2 * M, -10 * M], [0, -2 * M, 10 * M]] }, "river");
    const [x, y, z, w] = eulerDegreesToQuaternion([12, 35, -8]);
    const transform = { position: v(20, 6, 10), rotation: { x, y, z, w }, scale: { x: -2, y: 1.5, z: 3 } };
    const local = v(0.5, -0.8, 4);
    const rotated = quatRotateVector(transform.rotation, { x: local.x * -2, y: local.y * 1.5, z: local.z * 3 });
    const point = { x: rotated.x + 20 * M, y: rotated.y + 6 * M, z: rotated.z + 10 * M };
    const sample = sampleWaterSurface(flat, body, { ...point, y: point.y - 3 * M }, 0, transform);
    expect(sample.found).toBe(true);
    expect(sample.height / M).toBeCloseTo(point.y / M, 5);
    expect(sample.depth / M).toBeCloseTo(3, 5);
    const next = sampleWaterSurface(flat, body, { ...point, x: point.x + 0.001 * M }, 0, transform);
    expect(-sample.normal.x / sample.normal.y).toBeCloseTo((next.height - sample.height) / (0.001 * M), 4);
  });
  it("fills Surface Foam and Subsurface from the defaults and clamps authored values", () => {
    // Assets saved before these properties existed take the defaults.
    const legacyRealistic = normalizeWaterDefinition({ foamAmount: 0.5 });
    expect(legacyRealistic).toMatchObject({ surfaceFoam: createDefaultWaterDefinition().surfaceFoam, subsurface: createDefaultWaterDefinition().subsurface });
    expect(normalizeWaterDefinition({ surfaceFoam: 3, subsurface: -1 })).toMatchObject({ surfaceFoam: 1, subsurface: 0 });
    expect(normalizeWaterDefinition({ surfaceFoam: 0.25, subsurface: 5 })).toMatchObject({ surfaceFoam: 0.25, subsurface: 2 });
    expect(normalizeWaterDefinition({ surfaceFoam: "lots", subsurface: NaN })).toMatchObject({ surfaceFoam: createDefaultWaterDefinition().surfaceFoam, subsurface: createDefaultWaterDefinition().subsurface });
  });
  it("loads assets saved with a removed Style, look or wave model as Realistic, keeping their colours and waves", () => {
    const legacy = normalizeWaterDefinition({
      style: "stylized", stylizedLook: "toon", shallowColor: [0.2, 0.86, 0.9], waveHeight: 2, waveModel: "ocean", rippleStrength: 0.4, choppiness: 0.7,
      colorBands: 5, sparkles: 0.2,
    });
    expect(legacy).toEqual({ ...createDefaultWaterDefinition(), shallowColor: [0.2, 0.86, 0.9], waveHeight: 2 });
  });
  it("bounds malformed asset inputs before they reach sampling and rendering", () => {
    const water = normalizeWaterDefinition({ waveLength: 0, waveHeight: NaN, shallowColor: [-1, 4, 0.2], density: -20 });
    expect(water).toMatchObject({ shallowColor: [0, 1, 0.2], density: 1 });
    expect(water.waveLength).toBeGreaterThan(0);
    expect(Number.isFinite(sampleWaterWaves(water, 1, 2, 3).height)).toBe(true);
  });
  it("fills the wave and render-only fields from the defaults and bounds authored values", () => {
    // Assets saved before these fields existed take the defaults, like Surface Foam.
    const defaults = createDefaultWaterDefinition();
    expect(normalizeWaterDefinition({ waveHeight: 0.5 * M })).toMatchObject({
      steepness: defaults.steepness, peakSharpness: 3.3, waveSeed: 0, detailWaves: defaults.detailWaves, swellHeight: defaults.swellHeight,
      refraction: defaults.refraction, caustics: defaults.caustics, objectReflections: defaults.objectReflections, colorVariation: defaults.colorVariation,
    });
    expect(normalizeWaterDefinition({ steepness: 4, peakSharpness: 0, waveSeed: 70000.4, detailWaves: -1, refraction: 2, caustics: 3, objectReflections: "yes", colorVariation: NaN }))
      .toMatchObject({ steepness: 1, peakSharpness: 1, waveSeed: 65535, detailWaves: 0, refraction: 1, caustics: 1, objectReflections: true, colorVariation: 0.5 });
    // Wave lengths span a puddle's ripples to an ocean's long swell.
    expect(normalizeWaterDefinition({ waveLength: 0.01 * M, swellLength: 9000 * M })).toMatchObject({ waveLength: 0.1 * M, swellLength: 2000 * M });
    expect(normalizeWaterDefinition({ waveLength: 5000 * M }).waveLength).toBe(2000 * M);
  });
  it("moves water only up and down at Steepness 0, exactly as the spectrum's height field", () => {
    const out = createWaterWaveOutput(), body = normalizeWaterBody({ width: 400 * M, length: 400 * M }, "ocean");
    for (const water of [{ ...realistic, steepness: 0 }, { ...storm, steepness: 0, waveSpread: 0.9 }]) {
      for (const [x, z, time] of [[31.5 * M, -12 * M, 4.25], [-140.5 * M, 77.25 * M, 312.8]] as const) {
        evaluateWaterSpectrum(waterSpectrum(water), x, z, time, out, 1, 1, 0, 0);
        const sample = sampleWaterSurface(water, body, { x, y: 0, z }, time);
        expect(sample.height).toBe(out[0]);
        expect(sample.velocity.y).toBe(out[8]);
        expect(Math.hypot(sample.velocity.x, sample.velocity.z)).toBe(0);
      }
    }
  });
  it("finds the displaced rest point again and reports derivatives matching the moving Gerstner surface", () => {
    const out = createWaterWaveOutput(), ahead = createWaterWaveOutput(), behind = createWaterWaveOutput();
    for (const water of [realistic, storm]) {
      const spectrum = waterSpectrum(water), h = 1e-4 * M;
      expect(spectrum.choppiness).toBeGreaterThan(0);
      for (const [x, z, time] of [[2 * M, 3 * M, 1.01], [-17.3 * M, 41.9 * M, 120.41], [5.5 * M, -8.25 * M, 7.76]] as const) {
        // The rest point carries the offset that lands exactly on the queried world X/Z.
        invertWaterWaves(spectrum, x, z, time, out);
        expect(Math.hypot(out[11]! + out[1]! - x, out[12]! + out[2]! - z)).toBeLessThanOrEqual(WATER_WAVE_INVERT_TOLERANCE);
        // Forward derivatives at the rest point: offsets and height in x0 and z0.
        const [x0, z0] = [out[11]!, out[12]!];
        const forward = (px: number, pz: number, into: Float64Array) => evaluateWaterSpectrum(spectrum, px, pz, time, into, 1, 1, 0, 0);
        forward(x0 + h, z0, ahead); forward(x0 - h, z0, behind);
        expect(out[5]! - 1).toBeCloseTo((ahead[1]! - behind[1]!) / (2 * h), 5);
        expect(out[13]!).toBeCloseTo((ahead[2]! - behind[2]!) / (2 * h), 5);
        expect(out[3]!).toBeCloseTo((ahead[0]! - behind[0]!) / (2 * h), 5);
        forward(x0, z0 + h, ahead); forward(x0, z0 - h, behind);
        expect(out[6]!).toBeCloseTo((ahead[1]! - behind[1]!) / (2 * h), 5);
        expect(out[7]! - 1).toBeCloseTo((ahead[2]! - behind[2]!) / (2 * h), 5);
        expect(out[4]!).toBeCloseTo((ahead[0]! - behind[0]!) / (2 * h), 5);
        // The Eulerian surface: its slope is the normal.
        const p = sampleWaterWaves(water, x, z, time);
        const dx = (sampleWaterWaves(water, x + h, z, time).height - sampleWaterWaves(water, x - h, z, time).height) / (2 * h);
        const dz = (sampleWaterWaves(water, x, z + h, time).height - sampleWaterWaves(water, x, z - h, time).height) / (2 * h);
        expect(-p.normal.x / p.normal.y).toBeCloseTo(dx, 4);
        expect(-p.normal.z / p.normal.y).toBeCloseTo(dz, 4);
        expect(p.orbital).toEqual({ x: out[9], z: out[10] });
      }
    }
  });
  it("matches a tilted volume's displaced surface and moves its water with the orbital velocity", () => {
    const body = normalizeWaterBody({ width: 4 * M, points: [[0, 2 * M, -10 * M], [0, -2 * M, 10 * M]] }, "river");
    const water = { ...storm, waveHeight: 0.4 * M, waveLength: 9 * M, swellHeight: 0 };
    const [x, y, z, w] = eulerDegreesToQuaternion([12, 35, -8]);
    const transform = { position: v(20, 6, 10), rotation: { x, y, z, w }, scale: { x: -2, y: 1.5, z: 3 } };
    const rotated = quatRotateVector(transform.rotation, v(0.5 * -2, -0.8 * 1.5, 4 * 3));
    const rest = { x: rotated.x + 20 * M, y: rotated.y + 6 * M, z: rotated.z + 10 * M };
    // The renderer displaces this rest point forward; the query must invert back to it from the displaced X/Z.
    const out = createWaterWaveOutput();
    evaluateWaterSpectrum(waterSpectrum(water), rest.x, rest.z, 2.51, out, body.waveScale, 1, 0, 0);
    expect(Math.hypot(out[1]!, out[2]!)).toBeGreaterThan(0.01 * M);
    const surface = { x: rest.x + out[1]!, y: rest.y + out[0]!, z: rest.z + out[2]! };
    const sample = sampleWaterSurface(water, body, { ...surface, y: surface.y - 2 * M }, 2.51, transform);
    expect(sample.found).toBe(true);
    expect(sample.height / M).toBeCloseTo(surface.y / M, 6);
    expect(sample.depth / M).toBeCloseTo(2, 6);
    const h = 1e-4 * M, next = sampleWaterSurface(water, body, { ...surface, x: surface.x + h }, 2.51, transform);
    expect(-sample.normal.x / sample.normal.y).toBeCloseTo((next.height - sample.height) / h, 3);
    // Current plus orbital motion horizontally.
    const current = sampleWaterSurface({ ...water, waveHeight: 0 }, body, surface, 2.51, transform).velocity;
    expect(sample.velocity.x / M).toBeCloseTo((current.x + out[9]!) / M, 6);
    expect(sample.velocity.z / M).toBeCloseTo((current.z + out[10]!) / M, 6);
  });
  // Samples four seas at three scales densely: under coverage instrumentation that outlasts the default 5 s.
  it("keeps every sampled wave inside the vertical and horizontal envelopes", { timeout: 30_000 }, () => {
    const out = createWaterWaveOutput();
    for (const water of [realistic, { ...realistic, waveHeight: 0.4 * M, waveLength: 22 * M, detailWaves: 0 }, storm, { ...storm, peakSharpness: 7 }]) {
      for (const scale of [0.35, 1, 3]) {
        const spectrum = waterSpectrum(water), vertical = waterWaveEnvelope(water, scale), horizontal = waterHorizontalEnvelope(water, scale);
        let highest = 0, widest = 0;
        // Moments outer, so each synthesized frame serves a hundred points.
        for (let t = 0; t < 40; t++) for (let i = 0; i < 100; i++) {
          evaluateWaterSpectrum(spectrum, ((i * 7.31) % 97 - 48) * M, ((i * 3.17 + t * 11.3) % 89 - 44) * M, t * 1.73, out, scale, 1, 0, 0);
          highest = Math.max(highest, Math.abs(out[0]!)); widest = Math.max(widest, Math.hypot(out[1]!, out[2]!));
        }
        expect(highest).toBeLessThanOrEqual(vertical);
        expect(highest).toBeGreaterThan(vertical * 0.25);
        expect(widest).toBeLessThanOrEqual(horizontal);
      }
    }
    expect(waterHorizontalEnvelope({ ...storm, steepness: 0 })).toBe(0);
  });
  it("fades the horizontal motion to the bank of finite bodies, so edges stay put and queries match the faded surface", () => {
    const out = createWaterWaveOutput(), plain = createWaterWaveOutput(), gain = new Float64Array(2);
    const bodies = [normalizeWaterBody({ width: 40 * M, length: 30 * M }, "ocean"), normalizeWaterBody({ width: 30 * M, length: 20 * M, waveScale: 1 }, "lake")];
    for (const water of [{ ...realistic, steepness: 1 }, storm]) for (const body of bodies) {
      const spectrum = waterSpectrum(water), fade = waterBankFadeLength(water, body.waveScale);
      expect(fade).toBeGreaterThan(waterHorizontalEnvelope(water, body.waveScale));
      let near = 0;
      // Moments outer, so each synthesized frame serves many points.
      for (let i = 0; i < 3000; i++) {
        const x0 = Math.sin(i * 12.9898) * 25 * M, z0 = Math.cos(i * 78.233) * 25 * M, time = Math.floor(i / 100) * 0.31;
        const rest = waterFootprint(body, x0, z0);
        if (!rest.inside) continue;
        // The renderer's forward map: the gain at the vertex's bank, with its gradient pointing inward.
        waterBankGain(rest.edge, fade, gain);
        evaluateWaterSpectrum(spectrum, x0, z0, time, out, body.waveScale, gain[0]!, -rest.edgeX * gain[1]!, -rest.edgeZ * gain[1]!);
        evaluateWaterSpectrum(spectrum, x0, z0, time, plain, body.waveScale, 1, 0, 0);
        const reach = Math.hypot(out[1]!, out[2]!);
        if (rest.edge >= fade) expect(reach / M).toBeCloseTo(Math.hypot(plain[1]!, plain[2]!) / M, 12);
        else near++;
        // Displaced water never leaves the rest footprint, and its edge stays on the bank.
        expect(reach).toBeLessThan(Math.max(rest.edge, 1e-9));
        const sample = sampleWaterSurface(water, body, { x: x0 + out[1]!, y: -4 * M, z: z0 + out[2]! }, time);
        expect(sample.found).toBe(true);
        expect(sample.height / M).toBeCloseTo(out[0]! / M, 4);
      }
      expect(near).toBeGreaterThan(50);
      // Just outside a bank there is no water, even where unfaded waves would have carried it.
      expect(sampleWaterSurface(water, body, { x: body.width / 2 + 0.01 * M, y: -M, z: 0 }, 1.5).found).toBe(false);
    }
  });
  it("sharpens crests and widens troughs as Steepness rises", () => {
    const body = normalizeWaterBody({}, "global");
    // One heading and no swell, so only the Gerstner motion shapes the crests.
    const profile = (steepness: number) => {
      const water = { ...realistic, waveSpread: 0, swellHeight: 0, waveDirection: 0, steepness };
      // Three moments along one 300 m line, so no single alignment of the waves decides it.
      let above = 0, steepest = 0;
      for (const time of [3.1, 9.7, 17.3]) for (let i = 0; i < 6000; i++) {
        const sample = sampleWaterSurface(water, body, v(i * 0.05, -2, 1.3), time);
        if (sample.height > 0) above++;
        steepest = Math.max(steepest, Math.abs(sample.normal.x / sample.normal.y));
      }
      return { above: above / 18000, steepest };
    };
    const rounded = profile(0), sharp = profile(1);
    // Water gathers under narrower, steeper crests: the surface spends clearly less of each wavelength above its mean.
    expect(rounded.above).toBeGreaterThan(0.45);
    expect(sharp.above).toBeLessThan(rounded.above - 0.05);
    expect(sharp.steepest).toBeGreaterThan(rounded.steepest * 1.3);
  });
});

describe("Spectrum water", () => {
  it("shares one spectrum between definitions with the same waves, and rebuilds it when a wave field is edited in place", () => {
    const water = { ...createDefaultWaterDefinition(), waveSeed: 11 };
    const spectrum = waterSpectrum(water);
    // Another body's copy of the asset, and a look-only change, keep the spectrum.
    expect(waterSpectrum({ ...water })).toBe(spectrum);
    water.objectReflections = !water.objectReflections;
    expect(waterSpectrum(water)).toBe(spectrum);
    // Every wave field, edited on the same definition, is a new spectrum.
    for (const field of ["waveHeight", "waveLength", "waveDirection", "waveSpread", "peakSharpness", "swellHeight",
      "swellLength", "swellDirection", "detailWaves", "steepness", "waveSeed", "waveSpeed"] as const) {
      const before = waterSpectrum(water);
      water[field] = water[field] + 0.25;
      expect(waterSpectrum(water), field).not.toBe(before);
    }
  });
  it("keeps an impossibly steep sea's height but stops it folding into solid foam, leaving ordinary seas as they were", () => {
    const folded = (spectrum: ReturnType<typeof waterSpectrum>, length: number) => {
      const out = new Float64Array(14);
      let folds = 0, n = 0;
      for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++, n++) {
        evaluateWaterSpectrum(spectrum, i * length * 0.37, j * length * 0.41, 3.3, out, 1, 1, 0, 0);
        if (out[5]! * out[7]! - out[6]! * out[13]! < 0.35) folds++;
      }
      return folds / n;
    };
    const base = createDefaultWaterDefinition();
    expect(waterSpectrum(base).choppiness).toBe(2 * base.steepness);
    expect(waterSpectrum({ ...base, waveLength: 8 * M, waveHeight: 0.35 * M, swellHeight: 0 }).choppiness).toBe(2 * base.steepness);
    for (const [waveLength, waveHeight] of [[3 * M, 5 * M], [0.1 * M, 2 * M], [18 * M, 10 * M]] as const) {
      const steep = { ...base, waveLength, waveHeight, swellHeight: 0, steepness: 1 };
      const spectrum = waterSpectrum(steep);
      expect(spectrum.choppiness, `${waveHeight} cm on ${waveLength} cm`).toBeLessThan(2);
      expect(spectrum.sigma).toBe(waterSpectrum({ ...steep, steepness: 0 }).sigma);
      expect(folded(spectrum, waveLength), `${waveHeight} cm on ${waveLength} cm`).toBeLessThan(0.3);
    }
  });

  it("sets whitecap cover by Crest Foam, so a steeper sea needs deeper folds to foam", () => {
    const base = createDefaultWaterDefinition();
    const gentle = waterSpectrum({ ...base, swellHeight: 0 }), steep = waterSpectrum({ ...base, waveHeight: 1.2 * M, swellHeight: 0 });
    expect(waterFoamThreshold(gentle, 0)).toBe(Infinity);
    // More Crest Foam lowers the threshold: more of the same sea foams.
    expect(waterFoamThreshold(gentle, 0.2)).toBeGreaterThan(waterFoamThreshold(gentle, 0.5));
    expect(waterFoamThreshold(gentle, 0.5)).toBeGreaterThan(waterFoamThreshold(gentle, 1));
    // The same share of a steeper sea lies further below calm: steepness alone no longer whitens the sea.
    expect(steep.foamSpread).toBeGreaterThan(gentle.foamSpread);
    expect(waterFoamThreshold(steep, 0.2)).toBeGreaterThan(waterFoamThreshold(gentle, 0.2));
    // A glassy sea, whose turbulence barely moves, still needs a real fold.
    const glassy = waterSpectrum({ ...base, waveHeight: 0.001 * M, swellHeight: 0 });
    expect(waterFoamThreshold(glassy, 1)).toBeGreaterThanOrEqual(0.1);
  });

  it("keeps whitecaps on calmer bodies and lower-quality simulations", () => {
    const sea = waterSpectrum(createDefaultWaterDefinition()), open = waterFoamThreshold(sea, 0.2);
    // A Lake's sum is taken back to Wave Scale 1 (waterFoamScale), and a smaller share of it foams: a higher bar there,
    // but far below the Wave Scale 1 threshold over a sum shrunk to 0.35, which no fold reached.
    const lake = waterFoamThreshold(sea, 0.2, { waveScale: 0.35 });
    expect(waterFoamScale(0.35)).toBe(0.35);
    expect(lake).toBeGreaterThan(open);
    expect(lake).toBeLessThan(open / 0.35 * 0.5);
    // Taller bodies keep their extra turbulence against the Wave Scale 1 bar.
    expect(waterFoamScale(2)).toBe(1);
    expect(waterFoamThreshold(sea, 0.2, { waveScale: 2 })).toBe(open);
    // A 64-texel, two-cascade simulation draws fewer short waves: the same share foams below a lower bar.
    expect(waterFoamSpread(sea, 64, 2)).toBeLessThan(sea.foamSpread);
    expect(waterFoamThreshold(sea, 0.2, { fftSize: 64, cascades: 2 })).toBeLessThan(open);
    expect(waterFoamSpread(sea, 256, 3)).toBe(sea.foamSpread);
  });

  it("lets each cascade's foam recover over about one of its wave periods", () => {
    const base = createDefaultWaterDefinition();
    const spectrum = waterSpectrum({ ...base, waveLength: 18 * M });
    // A deep-water period at 18 m: √(2π·18 / 9.81) s.
    expect(spectrum.foamPeriods[0]).toBeCloseTo(Math.sqrt(2 * Math.PI * 18 / 9.81), 6);
    expect(WATER_SPECTRUM_GRAVITY).toBeCloseTo(9.81 * M, 9);
    for (let c = 1; c < spectrum.foamPeriods.length; c++) expect(spectrum.foamPeriods[c]).toBeLessThan(spectrum.foamPeriods[c - 1]!);
    expect(waterSpectrum({ ...base, waveLength: 60 * M }).foamPeriods[0]).toBeGreaterThan(spectrum.foamPeriods[0]!);
  });

  const body = normalizeWaterBody({ width: 4000 * M, length: 4000 * M }, "ocean");

  it("answers a query from its position and time alone, whatever was asked before", () => {
    const at = (x: number, z: number, t: number) => sampleWaterSurface(realistic, body, v(x, 0, z), t);
    const first = at(13, -7, 41.37);
    at(-300, 800, 9000);
    at(13, -7, 41.4);
    expect(at(13, -7, 41.37)).toEqual(first);
  });

  it("adds up the modes the physics grids hold, height, offset and rates alike", () => {
    // A swell, whose waves are long next to a texel: the spline between texels adds little of its own.
    const spectrum = waterSpectrum({ ...storm, waveHeight: 0 }), field = new WaterSpectrumField(spectrum), sampled = new Float64Array(12), mode = new Float64Array(3);
    // One of the fixed times, on texels of the first cascade: only the second's waves are read between texels.
    const time = 371 / WATER_SPECTRUM_PHYSICS_RATE, cycle = time * spectrum.waveSpeed / WATER_SPECTRUM_PERIOD, texel = spectrum.patchSizes[0]! / 64;
    field.synthesize(time);
    const worst = new Float64Array(6), scale = new Float64Array(6);
    for (const [i, j] of [[0, 0], [5, 60], [33, 17], [62, 2], [-7, 131]] as const) {
      const x = i * texel, z = j * texel, sum = new Float64Array(6);
      for (const [cascade, size] of [64, 32].entries()) {
        const modes = new WaterSpectrumModes(spectrum, cascade), bin = 2 * Math.PI / spectrum.patchSizes[cascade]!, turn = WATER_SPECTRUM_TURNS[cascade]!;
        const px = Math.cos(turn) * x + Math.sin(turn) * z, pz = -Math.sin(turn) * x + Math.cos(turn) * z;
        for (let nx = -size / 2; nx < size / 2; nx++) for (let nz = -size / 2; nz < size / 2; nz++) {
          modes.mode(nx, nz, mode, 0);
          const re = mode[0]!, im = mode[1]!, m = mode[2]!;
          if (m === 0) continue;
          const phase = bin * (nx * px + nz * pz) - 2 * Math.PI * ((m * cycle) % 1), cos = 2 * Math.cos(phase), sin = 2 * Math.sin(phase);
          const height = re * cos - im * sin, turned = re * sin + im * cos, omega = m * 2 * Math.PI / WATER_SPECTRUM_PERIOD * spectrum.waveSpeed;
          const ux = nx / Math.hypot(nx, nz), uz = nz / Math.hypot(nx, nz);
          const kx = Math.cos(turn) * ux - Math.sin(turn) * uz, kz = Math.sin(turn) * ux + Math.cos(turn) * uz;
          [height, -kx * turned, -kz * turned, omega * turned, kx * omega * height, kz * omega * height].forEach((value, k) => { sum[k]! += value; });
        }
      }
      field.sample(x, z, sampled);
      for (let k = 0; k < 6; k++) { worst[k] = Math.max(worst[k]!, Math.abs(sum[k]! - sampled[k]!)); scale[k] = Math.max(scale[k]!, Math.abs(sum[k]!)); }
    }
    // The rates weigh the short waves more.
    for (let k = 0; k < 6; k++) expect(worst[k]! / scale[k]!, `field ${k}`).toBeLessThan(k < 3 ? 0.1 : 0.25);
  });

  it("transforms only the columns a body reads, and never evolves two frames of a cascade in one step", () => {
    const spectrum = waterSpectrum(storm), field = new WaterSpectrumField(spectrum), fresh = new Float64Array(12), kept = new Float64Array(12);
    field.synthesize(0);
    const frames: number[] = [], columns: number[] = [];
    for (let step = 1; step <= 240; step++) {
      const before = { ...field.work }, x = 3 * M + step * 0.8, z = 5 * M;
      field.synthesize(step / 60);
      for (let probe = 0; probe < 8; probe++) field.sample(x + (probe % 4) * 0.5 * M, z + (probe >> 2) * 0.5 * M, kept);
      frames.push(field.work.frames - before.frames); columns.push(field.work.columns - before.columns);
      if (step % 40) continue;
      // Frames made ahead and columns made on demand say what a field asked nothing else says.
      const alone = new WaterSpectrumField(spectrum);
      alone.synthesize(step / 60);
      alone.sample(x + 1.5 * M, z + 0.5 * M, fresh);
      expect([...kept]).toEqual([...fresh]);
    }
    // Two cascades of 30 frames a second, each frame evolved ahead in the step before it is read.
    expect(Math.max(...frames)).toBe(2);
    expect(frames.reduce((sum, count) => sum + count)).toBe(240);
    // A frame's 64 and 32 columns hold the sea; the probes lie on a few.
    expect(columns.reduce((sum, count) => sum + count) / 120).toBeLessThan(16);
  });

  it("rises and falls with the spectrum's height, and its long waves carry most of it", () => {
    const sigma = (realistic.waveHeight ** 2 + realistic.swellHeight ** 2) ** 0.5 / 2;
    let sum = 0, squares = 0, count = 0;
    for (let x = -200; x < 200; x += 7.3) for (let z = -200; z < 200; z += 6.1) {
      const height = sampleWaterSurface(realistic, body, v(x, 0, z), 12).height;
      sum += height; squares += height * height; count++;
    }
    const mean = sum / count, rms = Math.sqrt(squares / count - mean * mean);
    expect(Math.abs(mean)).toBeLessThan(0.15 * sigma);
    expect(rms).toBeGreaterThan(0.7 * sigma);
    expect(rms).toBeLessThan(1.1 * sigma);
  });

  it("reports a vertical velocity that matches how its height changes", () => {
    const at = (t: number) => sampleWaterSurface(realistic, body, v(21, 0, 34), t);
    for (const t of [3, 50.2, 700.9]) {
      const step = 1 / 30, numeric = (at(t + step).height - at(t - step).height) / (2 * step);
      expect(at(t).velocity.y / M).toBeCloseTo(numeric / M, 1);
    }
  });

  it("gives the slope a smaller simulation leaves out, so the sea is as rough from afar at every quality", () => {
    const spectrum = waterSpectrum(realistic), left = (size: number, cascades: number) => waterSpectrumUndrawnVariance(spectrum, size, cascades);
    // The largest leaves nothing; each cascade or texel fewer leaves more, and never more than there is.
    expect(left(256, 3)).toBeLessThan(1e-3 * left(64, 1));
    expect(left(64, 3)).toBeGreaterThan(left(256, 3));
    expect(left(64, 2)).toBeGreaterThan(left(64, 3));
    expect(left(64, 1)).toBeGreaterThan(left(64, 2));
    // About the slope of a fresh breeze's ripples: a few hundredths.
    expect(left(64, 1)).toBeLessThan(0.1);
    // Taller waves of the same length leave more.
    expect(waterSpectrumUndrawnVariance(waterSpectrum({ ...realistic, waveHeight: 0.5 * realistic.waveHeight, swellHeight: 0 }), 64, 2)).toBeLessThan(left(64, 2));
  });

  it("makes longer waves from a longer Wave Length and a longer swell", () => {
    const crossings = (water: typeof realistic) => {
      let count = 0, previous = 0;
      for (let x = 0; x < 600; x += 0.5) {
        const height = sampleWaterSurface(water, body, v(x, 0, 0), 5).height;
        if (x > 0 && Math.sign(height) !== Math.sign(previous)) count++;
        previous = height;
      }
      return count;
    };
    const short = { ...realistic, waveLength: 8 * M, swellHeight: 0 }, long = { ...realistic, waveLength: 60 * M, swellHeight: 0.4 * M, swellLength: 160 * M };
    expect(crossings(long)).toBeLessThan(crossings(short) / 3);
  });
});

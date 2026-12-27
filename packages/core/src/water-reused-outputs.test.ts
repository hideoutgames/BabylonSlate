import { describe, expect, it } from "vitest";
import { UNITS_PER_METRE } from "./world-units";
import type { Transform, Vec3 } from "./math-rng";
import { inverseQuat, quatRotateVector, quatRotateVectorInto, type QuatObject } from "./euler";
import { sampleWaterBlend, WaterBlendIndex } from "./water-blend";
import {
  createWaterFootprint, createWaterRestBase, emptyWaterSample, normalizeWaterBody, normalizeWaterDefinition, sampleWaterSurface, waterBankDistance, waterFootprint, waterRestBase, waterRiverCentreline, waterSurfaceFrame,
  type WaterBodyProperties, type WaterFootprint, type WaterKind,
} from "./water";

/**
 * The water functions that write into an output their caller keeps give the very numbers the allocating ones gave (floating
 * objects' physics reads them): the references below are those, kept as they were, and one output serves every query, so
 * a value left from the query before would show.
 */
const M = UNITS_PER_METRE;

function referenceRotate(quat: QuatObject, vector: Vec3): Vec3 {
  let { x: qx, y: qy, z: qz, w: qw } = quat;
  if (qx === 0 && qy === 0 && qz === 0 && qw === 0) qw = 1;
  const length = Math.hypot(qx, qy, qz, qw);
  if (!(length > 0) || !Number.isFinite(length)) { qx = 0; qy = 0; qz = 0; qw = 1; }
  else if (!(Math.abs(length - 1) < 1e-9)) { qx /= length; qy /= length; qz /= length; qw /= length; }
  const { x: vx, y: vy, z: vz } = vector;
  const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
  return { x: vx + qw * tx + (qy * tz - qz * ty), y: vy + qw * ty + (qz * tx - qx * tz), z: vz + qw * tz + (qx * ty - qy * tx) };
}

function referenceFootprint(body: WaterBodyProperties, x: number, z: number): WaterFootprint {
  const plane = { height: 0, slopeX: 0, slopeZ: 0, flowY: 0, flowX: Math.cos(body.flowDirection * Math.PI / 180), flowZ: Math.sin(body.flowDirection * Math.PI / 180) };
  if (body.kind === "global") return { ...plane, inside: true, edge: Infinity, edgeX: 0, edgeZ: 0 };
  if (body.kind === "ocean") {
    const ex = body.width / 2 - Math.abs(x), ez = body.length / 2 - Math.abs(z);
    return { ...plane, inside: ex >= -1e-6 && ez >= -1e-6, edge: Math.min(ex, ez), edgeX: ex < ez ? Math.sign(x) : 0, edgeZ: ex < ez ? 0 : Math.sign(z) };
  }
  if (body.kind !== "river") {
    const radius = Math.hypot(x / (body.width / 2), z / (body.length / 2));
    const gx = x / (body.width * body.width / 4), gz = z / (body.length * body.length / 4), gradient = Math.hypot(gx, gz);
    return { ...plane, inside: radius <= 1 + 1e-7, edge: gradient > 1e-6 ? (1 - radius) * radius / gradient : Math.min(body.width, body.length) / 2, edgeX: gradient > 1e-6 ? gx / gradient : 1, edgeZ: gradient > 1e-6 ? gz / gradient : 0 };
  }
  const line = waterRiverCentreline(body);
  let edge = -Infinity, height = 0, flowX = 0, flowZ = 1, slopeX = 0, slopeZ = 0, flowY = 0, edgeX = 1, edgeZ = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!;
    const vx = b.x - a.x, vz = b.z - a.z, length = Math.hypot(vx, vz);
    if (length < 1e-6) continue;
    const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (z - a.z) * vz) / (length * length)));
    const distance = Math.hypot(x - a.x - t * vx, z - a.z - t * vz);
    const inset = a.halfWidth + t * (b.halfWidth - a.halfWidth) - distance;
    if (inset > edge) {
      edge = inset; height = a.y + t * (b.y - a.y); flowX = vx / length; flowZ = vz / length;
      edgeX = distance > 1e-6 ? (x - a.x - t * vx) / distance : -flowZ;
      edgeZ = distance > 1e-6 ? (z - a.z - t * vz) / distance : flowX;
      flowY = (b.y - a.y) / length;
      const slope = (t > 0 || i > 1) && (t < 1 || i < line.length - 1) ? flowY : 0;
      slopeX = slope * flowX; slopeZ = slope * flowZ;
    }
  }
  return { inside: edge >= -1e-7, height, edge, edgeX, edgeZ, flowX, flowY, flowZ, slopeX, slopeZ };
}

function referenceRestBase(
  body: WaterBodyProperties, transform: Transform, inverse: QuatObject, ray: Vec3, x: number, y: number, z: number,
): { distance: number; footprint: WaterFootprint } | null {
  const { x: sx, y: sy, z: sz } = transform.scale;
  const local = referenceRotate(inverse, { x: x - transform.position.x, y: y - transform.position.y, z: z - transform.position.z });
  const origin = { x: local.x / sx, y: local.y / sy, z: local.z / sz };
  if (Math.abs(ray.x) < 1e-12 && Math.abs(ray.z) < 1e-12) {
    const footprint = referenceFootprint(body, origin.x, origin.z), distance = (footprint.height - origin.y) / ray.y;
    return Number.isFinite(distance) ? { distance, footprint } : null;
  }
  let distance = -origin.y / ray.y;
  for (let i = 0; i < 12; i++) {
    const footprint = referenceFootprint(body, origin.x + ray.x * distance, origin.z + ray.z * distance);
    const residual = origin.y + ray.y * distance - footprint.height;
    if (Math.abs(residual) < 1e-5 * M) break;
    const derivative = ray.y - footprint.slopeX * ray.x - footprint.slopeZ * ray.z;
    if (Math.abs(derivative) < 1e-6) return null;
    distance -= residual / derivative;
  }
  const footprint = referenceFootprint(body, origin.x + ray.x * distance, origin.z + ray.z * distance);
  if (!Number.isFinite(distance) || Math.abs(origin.y + ray.y * distance - footprint.height) > 0.001 * M) return null;
  return { distance, footprint };
}

/** A small seeded generator, so a failure repeats. */
function seeded(seed: number) {
  let state = seed;
  return (low: number, high: number) => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0;
    const mixed = Math.imul(state ^ (state >>> 13), 0x297a2d39);
    return low + (high - low) * (((mixed ^ (mixed >>> 16)) >>> 0) / 0x100000000);
  };
}

/** The first field of `actual` that is not the very same value (the sign of zero included), or null. */
function difference(actual: object, wanted: object): string | null {
  for (const [key, value] of Object.entries(wanted)) {
    const got = (actual as Record<string, unknown>)[key];
    if (!Object.is(got, value)) return `${key}: ${String(got)} for ${String(value)}`;
  }
  return null;
}

const KINDS: readonly WaterKind[] = ["global", "ocean", "lake", "puddle", "river"];

function randomBody(kind: WaterKind, random: (low: number, high: number) => number): WaterBodyProperties {
  const points = Array.from({ length: 4 }, (_, i) => [random(-20, 20) * M, random(-1, 1) * M, i * random(5, 15) * M]);
  return normalizeWaterBody({
    width: random(1, 60) * M, length: random(1, 60) * M, flowDirection: random(-180, 180), flowSpeed: random(0, 3) * M,
    ...(kind === "river" ? { width: random(1, 8) * M, points, widthScales: [1, random(0.5, 2), 1, random(0.5, 2)], curvature: random(0, 1) } : {}),
  }, kind);
}

describe("Water functions that write into a kept output", () => {
  it("rotates a vector to the same numbers, whatever the quaternion's length", () => {
    const random = seeded(1), out: Vec3 = { x: NaN, y: NaN, z: NaN };
    for (let n = 0; n < 4000; n++) {
      const length = n % 5 === 0 ? 1 : random(0, 3);
      const quat = n % 97 === 0 ? { x: 0, y: 0, z: 0, w: 0 } : n % 89 === 0 ? { x: Infinity, y: 0, z: 0, w: 1 }
        : { x: random(-1, 1) * length, y: random(-1, 1) * length, z: random(-1, 1) * length, w: random(-1, 1) * length };
      const vector = n % 7 === 0 ? { x: 0, y: 1, z: -0 } : { x: random(-1e4, 1e4), y: random(-1e4, 1e4), z: random(-1e4, 1e4) };
      const wanted = referenceRotate(quat, vector);
      expect(quatRotateVectorInto(quat, vector.x, vector.y, vector.z, out)).toBe(out);
      expect(difference(out, wanted)).toBeNull();
      expect(difference(quatRotateVector(quat, vector), wanted)).toBeNull();
    }
  }, 30_000);

  it("finds the same footprint inside, on and outside every kind of body", () => {
    const random = seeded(2), out = createWaterFootprint(), seen = new Set<string>();
    for (let n = 0; n < 6000; n++) {
      const kind = KINDS[n % KINDS.length]!, body = randomBody(kind, random), reach = Math.max(body.width, body.length) * 0.8;
      // The centre and the axes, where directions fall back and signs of zero show, and points all around.
      const x = n % 11 === 0 ? 0 : n % 13 === 0 ? body.width / 2 : random(-reach, reach);
      const z = n % 17 === 0 ? -0 : n % 11 === 0 ? 0 : random(-reach, reach);
      const wanted = referenceFootprint(body, x, z);
      expect(waterFootprint(body, x, z, out)).toBe(out);
      expect(difference(out, wanted)).toBeNull();
      seen.add(`${kind} ${wanted.inside}`);
    }
    // Open water has no outside.
    expect(seen.size).toBe(KINDS.length * 2 - 1);
  }, 30_000);

  it("finds the same rest base and bank distance under level, turned, tilted, mirrored and collapsed volumes", () => {
    const random = seeded(3), out = createWaterRestBase(), gradient = new Float64Array(2);
    let missed = 0, tilted = 0;
    for (let n = 0; n < 6000; n++) {
      const body = randomBody(KINDS[n % KINDS.length]!, random), pose = n % 4;
      const tilt = pose < 2 ? 0 : pose === 2 ? 0.3 : 1;
      const rotation = pose === 0 ? { x: 0, y: 0, z: 0, w: 1 } : { x: random(-1, 1) * tilt, y: random(-1, 1), z: random(-1, 1) * tilt, w: random(-1, 1) };
      const scale = () => (n % 29 === 0 ? 0 : random(0.2, 3) * (n % 3 === 0 ? -1 : 1));
      const transform: Transform = { position: { x: random(-50, 50) * M, y: random(-5, 5) * M, z: random(-50, 50) * M }, rotation, scale: { x: scale(), y: scale(), z: scale() } };
      const frame = waterSurfaceFrame(transform), inverse = inverseQuat(rotation);
      // A collapsed volume has no ray: what the functions make of one all the same must not change either.
      const ray = frame.ray ?? { x: random(-1, 1), y: n % 2 === 0 ? 0 : 1, z: 0 };
      const x = transform.position.x + random(-30, 30) * M, y = transform.position.y + random(-5, 5) * M, z = transform.position.z + random(-30, 30) * M;
      const wanted = referenceRestBase(body, transform, inverse, ray, x, y, z);
      const hit = waterRestBase(body, transform, inverse, ray, x, y, z, out);
      if (!wanted) { expect(hit).toBeNull(); missed++; continue; }
      if (tilt > 0) tilted++;
      expect(hit).toBe(out);
      expect(Object.is(out.distance, wanted.distance)).toBe(true);
      expect(difference(out.footprint, wanted.footprint)).toBeNull();
      const outward = referenceRotate(rotation, { x: wanted.footprint.edgeX / transform.scale.x, y: 0, z: wanted.footprint.edgeZ / transform.scale.z });
      const length = Math.hypot(outward.x, outward.y, outward.z) || 1;
      expect(Object.is(waterBankDistance(out.footprint, transform, gradient), wanted.footprint.edge / length)).toBe(true);
      expect(difference(gradient, [-outward.x / length, -outward.z / length])).toBeNull();
    }
    expect(missed).toBeGreaterThan(50);
    expect(tilted).toBeGreaterThan(1000);
  }, 30_000);
  it("samples the surface and its blends into a kept sample as into a new one, found or not", () => {
    const random = seeded(4), kept = emptyWaterSample();
    let found = 0, missed = 0;
    for (let world = 0; world < 8; world++) {
      const definitions = [0, 1].map((k) => normalizeWaterDefinition({ waveHeight: random(0, 1) * M, waveLength: random(5, 30) * M, steepness: world % 4 === 0 ? 0 : random(0, 1), waveSeed: k }));
      const bodies = KINDS.slice(world % 2).map((kind, i) => ({
        body: randomBody(kind, random), definition: definitions[i % 2]!,
        transform: { position: { x: random(-15, 15) * M, y: random(-0.3, 0.3) * M, z: random(-15, 15) * M }, rotation: { x: 0, y: random(-1, 1), z: world % 3 === 0 ? 0.03 : 0, w: 1 }, scale: { x: random(0.5, 2), y: 1, z: random(0.5, 2) } },
      }));
      const index = new WaterBlendIndex();
      index.update(bodies, 8 * M);
      for (let n = 0; n < 60; n++) for (let i = 0; i < bodies.length; i++) {
        const { definition, body, transform } = bodies[i]!, time = n % 31 === 0 ? NaN : random(0, 50);
        const position = { x: random(-30, 30) * M, y: random(-1, 1) * M, z: random(-30, 30) * M };
        const alone = sampleWaterSurface(definition, body, position, time, transform), blended = sampleWaterBlend(index, i, position, time, n % 2 === 0);
        expect(sampleWaterSurface(definition, body, position, time, transform, undefined, kept)).toBe(kept);
        expect(kept).toStrictEqual(alone);
        expect(sampleWaterBlend(index, i, position, time, n % 2 === 0, kept)).toBe(kept);
        expect(kept).toStrictEqual(blended);
        if (blended.found) found++; else missed++;
      }
    }
    expect(Math.min(found, missed)).toBeGreaterThan(150);
    // The coverage run on a CI runner takes many times longer over these loops than a plain run does.
  }, 30_000);
});

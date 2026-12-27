import { afterEach, describe, expect, it } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import {
  createDefaultWaterDefinition, createWaterBlendSample, DEFAULT_WATER_BLEND_DISTANCE, evaluateWaterBlend, normalizeWaterBody, UNITS_PER_METRE as M, WaterBlendIndex, type WaterBlendBody,
} from "@haptic/core";
import { blendOwnership, OWNERSHIP_BODIES } from "./water-blend-ownership";
import { createWaterMesh, settleSceneWater, updateSceneWater } from "./water-mesh";
import { waterGridOffset } from "./water-material";
import { meshWaterNodeSurface } from "./water-node-blocks";
import { builtInWaterMaterial } from "./water-template";

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Bank distance and rest height of the footprint packed from vector `v` at world X/Z: the cut's `swOwnReach`. */
function ownReach(data: Float32Array, v: number, x: number, z: number): [edge: number, height: number] {
  const [ax, az, sx, sz, cos, sin, , , kind, b, c, y] = data.subarray(v * 4, v * 4 + 12) as unknown as number[];
  if (kind! < 0.5) return [1e6, y!];
  const dx = x - ax!, dz = z - az!;
  if (kind! > 2.5) {
    let best: [number, number] = [-1e6, 0];
    if (Math.abs(dx) > sx! || Math.abs(dz) > sz!) return best;
    for (let i = b!; i < c!; i++) {
      const s = data.subarray(i * 4, i * 4 + 4), e = data.subarray(i * 4 + 4, i * 4 + 8), vx = e[0]! - s[0]!, vz = e[1]! - s[1]!;
      const t = Math.max(0, Math.min(1, ((x - s[0]!) * vx + (z - s[1]!) * vz) / Math.max(vx * vx + vz * vz, 1e-6)));
      const edge = s[2]! + (e[2]! - s[2]!) * t - Math.hypot(x - s[0]! - vx * t, z - s[1]! - vz * t);
      if (edge > best[0]) best = [edge, s[3]! + (e[3]! - s[3]!) * t];
    }
    return best;
  }
  const lx = (dx * cos! + dz * sin!) / sx!, lz = (dz * cos! - dx * sin!) / sz!;
  if (kind! < 1.5) {
    const ex = b! - Math.abs(lx), ez = c! - Math.abs(lz);
    return [ex < ez ? ex * sx! : ez * sz!, y!];
  }
  const radius = Math.hypot(lx / b!, lz / c!), gx = lx / (b! * b!), gz = lz / (c! * c!), gradient = Math.hypot(gx, gz);
  if (gradient <= 1e-6) return [Math.min(b!, c!) * sx!, y!];
  return [(1 - radius) * radius / gradient / Math.hypot(gx / gradient / sx!, gz / gradient / sz!), y!];
}

/**
 * The per-pixel margin the cut's `swOwnership` computes at world X/Z (own share − the strongest other's; −1 where nobody
 * has water), on the CPU from `blendOwnership`'s packed data, so the tests can check what the cut reads.
 */
function blendOwnershipAt(data: Float32Array, x: number, z: number): number {
  const half = data[0]!, tolerance = data[1]!, count = data[2]!, self = data[3]!, at = (k: number) => OWNERSHIP_BODIES + 3 * k;
  const reaches = Array.from({ length: count }, (_, k) => ownReach(data, at(k), x, z)), river = data[at(self) * 4 + 8]! > 2.5;
  if (river && reaches[self]![0] < -1e5) return 1;
  const phi = reaches.map(([edge, height]) => smoothstep(-half, half, edge) * (1 - smoothstep(tolerance, 2 * tolerance, Math.abs(height - reaches[self]![1]))));
  const rank = (k: number) => data[at(k) * 4 + 6]!;
  const raw = phi.map((value, a) => phi.reduce((share, other, b) => rank(b) > rank(a) + 0.5 ? share * (1 - other) : share, value));
  const total = raw.reduce((sum, value) => sum + value, 0);
  if (!(total > 0)) return river ? 1 : -1;
  return (raw[self]! - Math.max(...raw.filter((_, k) => k !== self))) / total;
}

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()!(); });

function scene(): { scene: Scene; camera: FreeCamera } {
  const engine = new NullEngine(), scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 50 * M, -80 * M), scene);
  scene.activeCamera = camera;
  // As far as Play sees: Global Water reaches past it from every camera below.
  camera.maxZ = 10_000 * M;
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  return { scene, camera };
}

/**
 * Whether a water mesh keeps world X/Z as its Water Cut does: inside one of its triangles, the interpolated union
 * shoreline at or above zero and the seam's margin too (the per-pixel ownership where the surface has it, else the
 * interpolated per-vertex margin plus the cut's 1.5 cm). Triangles are bucketed by 2 m cells for the lookups.
 */
function keeper(mesh: Mesh): (x: number, z: number) => { kept: boolean; margin: number } {
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!, data = mesh.getVerticesData("hapticWaterData")!, blend = mesh.getVerticesData("hapticWaterBlend");
  const idx = mesh.getIndices()!, world = mesh.computeWorldMatrix(true), offset = waterGridOffset(mesh);
  const points: Array<[number, number, number, number]> = [];
  for (let v = 0; v < pos.length / 3; v++) {
    const p = Vector3.TransformCoordinates(Vector3.FromArray(pos, v * 3), world);
    points.push([p.x + offset[0]!, p.z + offset[2]!, data[v * 4 + 1]!, blend ? blend[v * 4 + 2]! : 1]);
  }
  const buckets = new Map<string, number[]>(), cell = 2 * M, edge = 80 * M, key = (x: number, z: number) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  for (let t = 0; t < idx.length; t += 3) {
    const tri = [points[idx[t]!]!, points[idx[t + 1]!]!, points[idx[t + 2]!]!];
    const minX = Math.min(...tri.map((p) => p[0])), maxX = Math.max(...tri.map((p) => p[0]));
    const minZ = Math.min(...tri.map((p) => p[1])), maxZ = Math.max(...tri.map((p) => p[1]));
    // Only the probed region (the grids reach kilometres out).
    if (maxX < -edge || minX > edge || maxZ < -edge || minZ > edge) continue;
    for (let bx = Math.floor(Math.max(minX, -edge) / cell); bx <= Math.floor(Math.min(maxX, edge) / cell); bx++) {
      for (let bz = Math.floor(Math.max(minZ, -edge) / cell); bz <= Math.floor(Math.min(maxZ, edge) / cell); bz++) {
        const list = buckets.get(`${bx},${bz}`) ?? [];
        list.push(t);
        buckets.set(`${bx},${bz}`, list);
      }
    }
  }
  const ownership = meshWaterNodeSurface(mesh)?.ownership ?? null;
  return (x, z) => {
    for (const t of buckets.get(key(x, z)) ?? []) {
      const a = points[idx[t]!]!, b = points[idx[t + 1]!]!, c = points[idx[t + 2]!]!;
      const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      if (Math.abs(d) < 1e-12) continue;
      const l1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (z - c[1])) / d, l2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (z - c[1])) / d, l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      const union = l1 * a[2] + l2 * b[2] + l3 * c[2];
      const margin = ownership ? blendOwnershipAt(ownership, x, z) : l1 * a[3] + l2 * b[3] + l3 * c[3] + 0.015 * M;
      return { kept: Math.min(union, margin) >= 0, margin };
    }
    return { kept: false, margin: -1 };
  };
}

/** FT_World's sea and Ocean: Global Water at y = −6 and a 40 × 80 Ocean east of the island. */
function sea(s: Scene) {
  const global = createWaterMesh(s, "global", normalizeWaterBody({}, "global"), undefined, builtInWaterMaterial(s));
  global.position.set(0, -6 * M, 0);
  const ocean = createWaterMesh(s, "ocean", normalizeWaterBody({ width: 40 * M, length: 80 * M }, "ocean"), undefined, builtInWaterMaterial(s));
  ocean.position.set(36 * M, -6 * M, 0);
  return { global, ocean };
}

/** From FT_World's own camera out to where the Global grid's cells are wider than the Ocean. */
const CAMERAS = [[-4, 52, -82], [0, 100, -160], [0, 150, -250], [0, 300, -600], [-200, 400, -900]] as const;

describe("blend seams", () => {
  it.each(CAMERAS)("leave no gap and no overlap between Global Water and an Ocean, with the camera at (%i, %i, %i)", (cx, cy, cz) => {
    const { scene: s, camera } = scene();
    const { global, ocean } = sea(s);
    camera.position.set(cx * M, cy * M, cz * M);
    camera.setTarget(new Vector3(4 * M, 0, 6 * M));
    for (let i = 0; i < 8; i++) { settleSceneWater(s, true); updateSceneWater(s); }
    const g = keeper(global), o = keeper(ocean);
    let gaps = 0, overlaps = 0;
    for (let z = -48; z <= 48; z += 0.5) for (let x = 8; x <= 64; x += 0.5) {
      const a = g(x * M, z * M), b = o(x * M, z * M);
      if (!a.kept && !b.kept) gaps++;
      // Exactly on the seam both may keep.
      if (a.kept && b.kept && Math.abs(a.margin) > 1e-4 && Math.abs(b.margin) > 1e-4) overlaps++;
    }
    expect({ gaps, overlaps }).toEqual({ gaps: 0, overlaps: 0 });
  });

  it("give Global Water one bank distance near an Ocean and far from it, with no step a multisampled pixel could be cut at", () => {
    const { scene: s } = scene(), { global } = sea(s);
    for (let i = 0; i < 8; i++) { settleSceneWater(s, true); updateSceneWater(s); }
    const data = global.getVerticesData("hapticWaterData")!, distances = new Set<number>();
    for (let v = 0; v < data.length / 4; v++) distances.add(data[v * 4 + 1]!);
    expect([...distances]).toHaveLength(1);
  });

  it.each(CAMERAS.slice(0, 3))("leave no gap where a river runs into a lake, with the camera at (%i, %i, %i)", (cx, cy, cz) => {
    const { scene: s, camera } = scene();
    const lake = createWaterMesh(s, "lake", normalizeWaterBody({ width: 30 * M, length: 20 * M }, "lake"), undefined, builtInWaterMaterial(s));
    const river = createWaterMesh(s, "river", normalizeWaterBody({ width: 6 * M, points: [[-40 * M, 0, 0], [-25 * M, 0, 3 * M], [-10 * M, 0, 0]] }, "river"), undefined, builtInWaterMaterial(s));
    camera.position.set(cx * M, cy * M, cz * M);
    camera.setTarget(new Vector3(-15 * M, 0, 0));
    for (let i = 0; i < 8; i++) { settleSceneWater(s, true); updateSceneWater(s); }
    const l = keeper(lake), r = keeper(river);
    let gaps = 0, overlaps = 0;
    // Over the river's width, from its reach into the lake: water of the union everywhere, drawn once. The steps are finer
    // than the centimetres the two grids' interpolated seams part by.
    for (let x = -30; x <= -6; x += 0.01) for (let across = -2.5; across <= 2.5; across += 0.5) {
      const z = Math.max(0, Math.min(x + 40, -10 - x) / 5) + across;
      const a = l(x * M, z * M), b = r(x * M, z * M);
      if (!a.kept && !b.kept) gaps++;
      if (a.kept && b.kept && Math.abs(a.margin) > 1e-4 && Math.abs(b.margin) > 1e-4) overlaps++;
    }
    expect({ gaps, overlaps }).toEqual({ gaps: 0, overlaps: 0 });
  });
});

describe("blendOwnership", () => {
  it("evaluates the blend kernel's ownership per pixel, for boxes, ellipses and open water, turned and scaled", () => {
    const water = createDefaultWaterDefinition();
    const body = (kind: "global" | "ocean" | "lake" | "puddle", x: number, z: number, width: number, length: number, yaw = 0, scale = 1): WaterBlendBody => {
      const q = Quaternion.RotationYawPitchRoll(yaw, 0, 0);
      return {
        definition: water, body: normalizeWaterBody({ width, length }, kind),
        transform: { position: { x, y: 0, z }, rotation: { x: q.x, y: q.y, z: q.z, w: q.w }, scale: { x: scale, y: 1, z: scale * 1.3 } },
      };
    };
    const index = new WaterBlendIndex();
    index.update([body("global", 0, 0, 1, 1), body("ocean", 20, 0, 30, 40, 0.4), body("lake", -10, 5, 16, 10, -0.7, 1.2), body("puddle", -4, -6, 4, 3, 0.2)], DEFAULT_WATER_BLEND_DISTANCE);
    const sample = createWaterBlendSample();
    let compared = 0;
    for (let self = 0; self < 4; self++) {
      const data = blendOwnership(index, self, null);
      expect(data).not.toBeNull();
      for (let x = -30; x <= 40; x += 0.7) for (let z = -30; z <= 30; z += 0.7) {
        const kernel = evaluateWaterBlend(index, self, x, 0, z, sample, true) ? sample.margin : -1;
        const pixel = blendOwnershipAt(data!, x, z);
        if (Math.abs(kernel) < 1e-6) continue;
        expect(pixel, `${self} at ${x}, ${z}`).toBeCloseTo(kernel, 5);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(10000);
  });

  it("follows a curved, sloping river into a lake and the sea as the kernel does, and packs it alike for every surface", () => {
    const water = createDefaultWaterDefinition();
    const body = (kind: "global" | "lake" | "river", x: number, y: number, props: Record<string, unknown>, yaw = 0): WaterBlendBody => {
      const q = Quaternion.RotationYawPitchRoll(yaw, 0, 0);
      return { definition: water, body: normalizeWaterBody(props, kind), transform: { position: { x: x * M, y: y * M, z: 0 }, rotation: { x: q.x, y: q.y, z: q.z, w: q.w }, scale: { x: 1, y: 1, z: 1 } } };
    };
    // Down from 12 m, so the far end of its course meets nobody.
    const river = body("river", 0, 0, { width: 5 * M, curvature: 1, widthScales: [1, 1, 1.4, 1.6], points: [[-60, 12, 20], [-30, 3, 14], [-14, 0.2, 5], [-2, 0, 2]].map((p) => p.map((v) => v * M)) }, 0.3);
    for (const other of [body("lake", 6, 0, { width: 30 * M, length: 24 * M }), body("global", 0, 0, {})]) {
      const index = new WaterBlendIndex();
      index.update([river, other], DEFAULT_WATER_BLEND_DISTANCE);
      const packed = [0, 1].map((self) => blendOwnership(index, self, null)!), sample = createWaterBlendSample();
      const [mine, theirs] = packed.map((data) => { const copy = [...data]; copy[3] = 0; return copy; });
      expect(mine).toEqual(theirs);
      let compared = 0, worst = 0;
      for (const self of [0, 1]) for (let x = -70; x <= 25; x += 0.6) for (let z = -20; z <= 45; z += 0.6) {
        const kernel = evaluateWaterBlend(index, self, x * M, 0, z * M, sample, true);
        // Dry ground, which the shoreline cuts whoever owns it, and points past a body's share, where its grid ends.
        if (!kernel || sample.union < 0 || sample.weight === 0) continue;
        worst = Math.max(worst, Math.abs(blendOwnershipAt(packed[self]!, x * M, z * M) - sample.margin));
        compared++;
      }
      expect(compared).toBeGreaterThan(1500);
      // The kept points stray centimetres from the course: a few hundredths of a share.
      expect(worst).toBeLessThan(0.15);
    }
  });

  it("does not take a body turned out of level, a river too winding for its points, or more neighbours than it has room for", () => {
    const water = createDefaultWaterDefinition();
    const at = (kind: "global" | "lake" | "river", x: number, extra: Record<string, unknown> = {}, pitch = 0): WaterBlendBody => {
      const q = Quaternion.RotationYawPitchRoll(0, pitch, 0);
      return { definition: water, body: normalizeWaterBody({ width: 10, length: 10, ...extra }, kind), transform: { position: { x, y: 0, z: 0 }, rotation: { x: q.x, y: q.y, z: q.z, w: q.w }, scale: { x: 1, y: 1, z: 1 } } };
    };
    const qualifies = (bodies: WaterBlendBody[]) => {
      const index = new WaterBlendIndex();
      index.update(bodies, DEFAULT_WATER_BLEND_DISTANCE);
      return blendOwnership(index, 0, null) !== null;
    };
    expect(qualifies([at("global", 0), at("lake", 0)])).toBe(true);
    expect(qualifies([at("global", 0), at("river", 0, { points: [[-10, 0, 0], [10, 0, 0]] })])).toBe(true);
    const winding = Array.from({ length: 40 }, (_, i) => [i * 6 * M, 0, (i % 2) * 12 * M]);
    expect(qualifies([at("global", 0), at("river", 0, { width: 3 * M, points: winding })])).toBe(false);
    expect(qualifies([at("global", 0), at("lake", 0, {}, 0.2)])).toBe(false);
    expect(qualifies([at("global", 0), at("lake", -20), at("lake", -7), at("lake", 7), at("lake", 20)])).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { identityTransform } from "./math-rng";
import { eulerDegreesToQuaternion, quatRotateVector } from "./euler";
import { landscapeHeightField, parseLandscapeProperties } from "./landscape";
import { landscapeHeightAt, landscapeWorldHeightAt, normalizeWaterRemoval, waterCutAt, waterRemovalDistance } from "./water-removal";

/** Lengths below are written in metres and scaled to world units (centimetres). */
const M = 100;

describe("Water removal and terrain cut-outs", () => {
  it("contains points inside each primitive and measures distance outside it", () => {
    const at = (shape: string, p: [number, number, number]) =>
      waterRemovalDistance(normalizeWaterRemoval({ shape, width: 2 * M, height: 4 * M, length: 6 * M }), { x: p[0] * M, y: p[1] * M, z: p[2] * M }) / M;
    expect(at("box", [0.9, 1.9, 2.9])).toBeLessThan(0);
    expect(at("box", [2, 0, 0])).toBeCloseTo(1);
    expect(at("sphere", [0, 0.9, 0])).toBeLessThan(0);
    expect(at("sphere", [0, 1.9, 0])).toBeCloseTo(0.9);
    // Cylinder and capsule stand along Y with total Height 4; only the capsule has rounded ends.
    expect(at("cylinder", [0.9, 1.95, 0])).toBeLessThan(0);
    expect(at("capsule", [0.9, 1.95, 0])).toBeGreaterThan(0);
    expect(at("capsule", [0, 1.95, 0])).toBeLessThan(0);
    expect(normalizeWaterRemoval({ shape: "cone", width: -1 })).toMatchObject({ shape: "box", width: 1, enabled: true });
  });

  it("samples terrain exactly on its heightfield triangles", () => {
    const heights = Float32Array.from({ length: 25 }, (_, i) => (i * 7919) % 13 - 6);
    const data = parseLandscapeProperties({ width: 8 * M, depth: 8 * M, subdivisions: 4, heights });
    const hf = landscapeHeightField({ ...data, collisionsEnabled: true })!;
    const side = hf.numXSamples;
    const dx = hf.width / (side - 1), dz = hf.depth / (side - 1);
    const pt = (ix: number, iz: number) => ({
      x: ix * dx - hf.width / 2,
      y: hf.heights[iz * side + ix]!,
      z: iz * dz - hf.depth / 2,
    });
    for (let iz = 0; iz < side - 1; iz++) {
      for (let ix = 0; ix < side - 1; ix++) {
        // Match the rendered and Havok heightfield diagonal (1,0)-(0,1).
        const tris = [
          [pt(ix, iz), pt(ix + 1, iz), pt(ix, iz + 1)],
          [pt(ix + 1, iz), pt(ix + 1, iz + 1), pt(ix, iz + 1)],
        ] as const;
        for (const [a, b, c] of tris) {
          const x = (a.x + b.x + c.x) / 3, z = (a.z + b.z + c.z) / 3;
          expect(landscapeHeightAt(data, x, z)).toBeCloseTo((a.y + b.y + c.y) / 3, 7);
        }
      }
    }
    expect(landscapeHeightAt(data, 4.01 * M, 0)).toBeNull();
  });

  it("cuts water inside transformed removal volumes and under raised terrain", () => {
    const [x, y, z, w] = eulerDegreesToQuaternion([0, 45, 0]);
    const removal = { volume: normalizeWaterRemoval({ width: 2 * M, height: 2 * M, length: 10 * M }), transform: { position: { x: 10 * M, y: 0, z: 0 }, rotation: { x, y, z, w }, scale: { x: 1, y: 1, z: 1 } } };
    const island = parseLandscapeProperties({ width: 20 * M, depth: 20 * M, subdivisions: 4, heights: Float32Array.from({ length: 25 }, (_, i) => i === 12 ? 6 * M : -2 * M) });
    const land = { data: island, transform: { ...identityTransform(), position: { x: -30 * M, y: 0, z: 0 } } };
    const cutters = { removals: [removal], landscapes: [land] };
    // The rotated box runs diagonally, so a point 3 m along its diagonal is removed but 3 m along X is not.
    expect(waterCutAt(cutters, { x: (10 + 3 / Math.SQRT2) * M, y: 0, z: 3 / Math.SQRT2 * M })).toBe(true);
    expect(waterCutAt(cutters, { x: 13 * M, y: 0, z: 0 })).toBe(false);
    expect(landscapeWorldHeightAt(island, land.transform, -30 * M, 0)).toBeCloseTo(6 * M);
    expect(waterCutAt(cutters, { x: -30 * M, y: 0, z: 0 })).toBe(true);
    expect(waterCutAt(cutters, { x: -38 * M, y: 0, z: 0 })).toBe(false);
    expect(waterCutAt({ removals: [{ ...removal, volume: { ...removal.volume, enabled: false } }], landscapes: [] }, { x: 10 * M, y: 0, z: 0 })).toBe(false);
  });

  it("measures a rolled landscape's height straight below the queried point", () => {
    const [x, y, z, w] = eulerDegreesToQuaternion([0, 0, 30]);
    // A ramp rising 0.25 per metre along local X, so its triangles are one plane.
    const ramp = parseLandscapeProperties({ width: 20 * M, depth: 20 * M, subdivisions: 4, heights: Float32Array.from({ length: 25 }, (_, i) => 0.25 * M * (5 * (i % 5) - 10)) });
    const transform = { ...identityTransform(), position: { x: M, y: 2 * M, z: 0 }, rotation: { x, y, z, w } };
    for (const u of [-6 * M, 0, 4 * M]) {
      const local = quatRotateVector(transform.rotation, { x: u, y: 0.25 * u, z: 3 * M });
      const surface = { x: local.x + M, y: local.y + 2 * M, z: local.z };
      expect(landscapeWorldHeightAt(ramp, transform, surface.x, surface.z)).toBeCloseTo(surface.y, 4);
    }
  });
});

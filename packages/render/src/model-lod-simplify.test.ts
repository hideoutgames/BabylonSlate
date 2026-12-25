import { describe, expect, it } from "vitest";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { simplifyLevels } from "./model-lod-simplify";

/** A flat-shaded cube with n × n quads per face; each face has its own vertices, as glTF exporters emit. */
function subdividedCube(n: number) {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const faces = [[0, 1, 2, 1], [0, 1, 2, -1], [1, 2, 0, 1], [1, 2, 0, -1], [2, 0, 1, 1], [2, 0, 1, -1]] as const;
  for (const [a, b, c, side] of faces) {
    const base = positions.length / 3;
    for (let row = 0; row <= n; row++) {
      for (let column = 0; column <= n; column++) {
        const position = [0, 0, 0];
        position[a] = (column / n) * 2 - 1;
        position[b] = (row / n) * 2 - 1;
        position[c] = side;
        positions.push(...position);
        const normal = [0, 0, 0];
        normal[c] = side;
        normals.push(...normal);
        uvs.push(column / n, row / n);
      }
    }
    for (let row = 0; row < n; row++) {
      for (let column = 0; column < n; column++) {
        const v = base + row * (n + 1) + column;
        const w = v + n + 1;
        if (side > 0) indices.push(v, w, v + 1, v + 1, w, w + 1);
        else indices.push(v, v + 1, w, v + 1, w + 1, w);
      }
    }
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint32Array.from(indices),
  };
}

/** A sphere of flat facets: three vertices of its own and one normal for each triangle. */
function facetedBall(rings: number, segments: number) {
  const at = (ring: number, segment: number) => {
    const polar = (ring / rings) * Math.PI, turn = (segment / segments) * 2 * Math.PI;
    return [Math.sin(polar) * Math.cos(turn), Math.cos(polar), Math.sin(polar) * Math.sin(turn)];
  };
  const positions: number[] = [], normals: number[] = [];
  const facet = (...corners: number[][]) => {
    const middle = [0, 1, 2].map((axis) => corners[0]![axis]! + corners[1]![axis]! + corners[2]![axis]!);
    const length = Math.hypot(...middle);
    for (const corner of corners) { positions.push(...corner); normals.push(...middle.map((value) => value / length)); }
  };
  for (let ring = 0; ring < rings; ring++) for (let segment = 0; segment < segments; segment++) {
    const [a, b, c, d] = [at(ring, segment), at(ring, (segment + 1) % segments), at(ring + 1, segment), at(ring + 1, (segment + 1) % segments)];
    if (ring > 0) facet(a, b, c);
    if (ring < rings - 1) facet(b, d, c);
  }
  return { positions: Float32Array.from(positions), normals: Float32Array.from(normals), indices: Uint32Array.from(positions.map((_, index) => index).slice(0, positions.length / 3)) };
}

describe("automatic LOD simplification", () => {
  it("keeps the levels of over-tessellated flat parts that reach the triangle floor", async () => {
    await MeshoptSimplifier.ready;
    const cube = subdividedCube(32);
    const half = cube.indices.length / 2;
    for (const ranges of [[cube.indices], [cube.indices.slice(0, half), cube.indices.slice(half)]]) {
      const levels = simplifyLevels(MeshoptSimplifier, { ...cube, ranges, deforming: false });
      expect(levels.length).toBeGreaterThan(0);
      // Flat faces collapse to a small fraction of the source triangles.
      expect(levels.at(-1)!.triangles).toBeLessThan(cube.indices.length / 3 / 10);
    }
  });

  it("levels a flat-shaded mesh, whose every facet has vertices of its own, once it is small on screen", async () => {
    await MeshoptSimplifier.ready;
    const ball = facetedBall(12, 16);
    const triangles = ball.indices.length / 3;
    const levels = simplifyLevels(MeshoptSimplifier, { ...ball, uvs: null, ranges: [ball.indices], deforming: false, alone: true });
    // Up close it keeps every facet; below 38 pixels of 1080 it loses half of them, and more after that.
    expect(levels.length).toBeGreaterThanOrEqual(2);
    expect(levels[0]!.screenSize).toBeLessThan(0.125);
    expect(levels.find((level) => level.screenSize <= 0.035)!.triangles).toBeLessThanOrEqual(triangles / 2);
    let previous = triangles;
    for (const level of levels) {
      expect(level.triangles).toBeLessThanOrEqual(previous * 0.75);
      previous = level.triangles;
    }
    // Deforming meshes, measured in bind pose, keep to the strict levels.
    expect(simplifyLevels(MeshoptSimplifier, { ...ball, uvs: null, ranges: [ball.indices], deforming: true, alone: true })
      .every((level) => level.screenSize >= 0.125)).toBe(true);
  });

  it("keeps open edges in place where another mesh of the model may meet them", async () => {
    await MeshoptSimplifier.ready;
    // A finely cut disc: its rim is all that has triangles to give.
    const segments = 64, positions = [0, 0, 0], indices: number[] = [];
    for (let at = 0; at < segments; at++) positions.push(Math.cos((at / segments) * 2 * Math.PI), Math.sin((at / segments) * 2 * Math.PI), 0);
    for (let at = 0; at < segments; at++) indices.push(0, at + 1, ((at + 1) % segments) + 1);
    const disc = { positions: Float32Array.from(positions), normals: null, uvs: null, ranges: [Uint32Array.from(indices)], deforming: false };
    expect(simplifyLevels(MeshoptSimplifier, { ...disc, alone: true }).length).toBeGreaterThan(0);
    expect(simplifyLevels(MeshoptSimplifier, { ...disc, alone: false })).toEqual([]);
  });

  it("stops before a level that would remove every triangle of a deforming mesh", async () => {
    await MeshoptSimplifier.ready;
    const cube = subdividedCube(4);
    let calls = 0;
    // The first level halves the mesh; any later simplification collapses it entirely.
    const collapsing: typeof MeshoptSimplifier = {
      ...MeshoptSimplifier,
      simplifyWithAttributes: (indices) => {
        calls++;
        return [calls === 1 ? indices.slice(0, indices.length / 2) : new Uint32Array(0), 0];
      },
    };
    const levels = simplifyLevels(collapsing, { ...cube, ranges: [cube.indices], deforming: true });
    expect(levels.length).toBe(1);
    expect(levels[0]!.triangles).toBeGreaterThan(0);
  });
});

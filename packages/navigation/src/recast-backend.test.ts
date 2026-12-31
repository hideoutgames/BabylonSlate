import { beforeAll, describe, expect, it } from "vitest";
import { importNavMesh } from "@recast-navigation/core";
import { generateNavMesh } from "./bake";
import { solidBlockerMesh } from "./blockers";
import { readBakedNavMesh } from "./chunk";
import { mergeNavBakeMeshes } from "./geometry";
import { NAV_UNITS_PER_METRE } from "./types";

/** Lengths below are written in metres and scaled to world units (centimetres). */
const M = NAV_UNITS_PER_METRE;
import {
  createNavigationBackend,
} from "./recast-backend";

/** Flat ground on Recast XZ (Y up), 20 m × 20 m. */
function groundPrism(): { positions: number[]; indices: number[] } {
  const half = 10 * M;
  const y = 0;
  return {
    positions: [
      -half, y, -half,
      half, y, -half,
      half, y, half,
      -half, y, half,
    ],
    indices: [0, 3, 2, 0, 2, 1],
  };
}

describe("recast generate / import round-trip", () => {
  let bytes: Uint8Array;

  beforeAll(async () => {
    const mesh = groundPrism();
    bytes = await generateNavMesh(mesh);
  });

  it("exports non-empty navmesh bytes", () => {
    expect(bytes.byteLength).toBeGreaterThan(32);
  });

  it("imports those bytes and finds a path across the prism", () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    const path = nav.findPath({ x: -4 * M, y: 0, z: -4 * M }, { x: 4 * M, y: 0, z: 4 * M });
    expect(path.length).toBeGreaterThan(1);
    expect(path[0]!.x).toBeCloseTo(-4 * M, -2);
    expect(path[path.length - 1]!.x).toBeCloseTo(4 * M, -2);
    nav.importNavMesh(bytes);
    expect(nav.findPath({ x: -4 * M, y: 0, z: -4 * M }, { x: 4 * M, y: 0, z: 4 * M }).length).toBeGreaterThan(1);
  });

  it.each([false, true])("knows the heights its floors lie between, with a tile cache: %s", async (supportDynamicObstacles) => {
    const low = groundPrism(), high = groundPrism();
    high.positions = high.positions.map((value, index) => (index % 3 === 1 ? 7 * M : value));
    const nav = createNavigationBackend();
    expect(nav.heightRange()).toBeNull();
    nav.importNavMesh(await generateNavMesh({ ...mergeNavBakeMeshes([low, high]), settings: { supportDynamicObstacles } }));
    const { min, max } = nav.heightRange()!;
    expect(min).toBeLessThanOrEqual(nav.closestPoint({ x: 0, y: 0, z: 0 })!.y);
    expect(min).toBeGreaterThan(-M);
    expect(max).toBeGreaterThanOrEqual(nav.closestPoint({ x: 0, y: 7 * M, z: 0 })!.y);
    expect(max).toBeLessThan(10 * M);
    nav.dispose();
    expect(nav.heightRange()).toBeNull();
  });

  it("snaps a point onto the mesh", () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    const closest = nav.closestPoint({ x: 0, y: 2 * M, z: 0 });
    expect(closest).not.toBeNull();
    expect(closest!.y).toBeCloseTo(0, -2);
  });

  it.each([
    ["the middle of the floor", { x: 0, y: 0, z: 0 }, 3 * M],
    ["a corner, half the circle off the mesh", { x: 9 * M, y: 0, z: 9 * M }, 3 * M],
    ["a small circle", { x: -2 * M, y: 0, z: 3 * M }, 0.3 * M],
    ["a centre 2 m above the floor", { x: 1 * M, y: 2 * M, z: 0 }, 2 * M],
  ])("returns walkable points within Radius of %s, measured along the ground, spread over the circle", (_, center, radius) => {
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    // A deterministic, evenly spread stream (the golden-ratio sequence) stands in for the session's seeded random.
    let state = 0.5;
    const random = () => (state = (state + 0.6180339887498949) % 1);
    const distances: number[] = [];
    for (let draw = 0; draw < 200; draw++) {
      const point = nav.randomPointInRadius(center, radius, random);
      expect(point).not.toBeNull();
      const distance = Math.hypot(point!.x - center.x, point!.z - center.z);
      expect(distance).toBeLessThanOrEqual(radius);
      // On the 20 m floor: inside its bounds and at its height.
      expect(Math.abs(point!.x)).toBeLessThanOrEqual(10 * M);
      expect(Math.abs(point!.z)).toBeLessThanOrEqual(10 * M);
      expect(point!.y).toBeCloseTo(0, -2);
      distances.push(distance);
    }
    // Spread over the circle rather than stuck on one stand-in point: points reach its outer part.
    expect(Math.max(...distances)).toBeGreaterThan(0.7 * radius);
    expect(new Set(distances.map((distance) => Math.round(distance))).size).toBeGreaterThan(radius > M ? 50 : 10);
  });

  it("finds no random point around a centre more than 4 m beside the mesh", () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    expect(nav.randomPointInRadius({ x: 20 * M, y: 0, z: 0 }, 3 * M, () => 0.5)).toBeNull();
  });

  it("finds no path to a goal on a disconnected island", async () => {
    const island = (x: number) => [x - 4 * M, 0, -4 * M, x + 4 * M, 0, -4 * M, x + 4 * M, 0, 4 * M, x - 4 * M, 0, 4 * M];
    const nav = createNavigationBackend();
    nav.importNavMesh(await generateNavMesh({
      positions: [...island(-6 * M), ...island(6 * M)],
      indices: [0, 3, 2, 0, 2, 1, 4, 7, 6, 4, 6, 5],
    }));
    try {
      const within = nav.findPath({ x: -8 * M, y: 0, z: 0 }, { x: -4 * M, y: 0, z: 0 });
      expect(within.at(-1)?.x).toBeCloseTo(-4 * M, -1);
      expect(nav.findPath({ x: -6 * M, y: 0, z: 0 }, { x: 6 * M, y: 0, z: 0 })).toEqual([]);
      // A circle reaching across the 4 m gap keeps to the island its centre stands on.
      let state = 0.5;
      const random = () => (state = (state + 0.6180339887498949) % 1);
      for (let draw = 0; draw < 100; draw++) {
        const point = nav.randomPointInRadius({ x: -3 * M, y: 0, z: 0 }, 6 * M, random);
        expect(point!.x).toBeLessThanOrEqual(-2 * M + 1);
      }
    } finally { nav.dispose(); }
  });

  it("adds a crowd agent that steps toward a target", () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    const id = nav.addAgent({ x: -4 * M, y: 0, z: -4 * M });
    expect(id).not.toBe("");
    const start = nav.agentPosition(id);
    expect(start).not.toBeNull();
    expect(start!.x).toBeCloseTo(-4 * M, -2);
    expect(nav.setAgentTarget(id, { x: 4 * M, y: 0, z: 4 * M })).toBe(true);
    for (let i = 0; i < 120; i += 1) nav.stepCrowd(1 / 60);
    const moved = nav.agentPosition(id);
    expect(moved).not.toBeNull();
    expect(moved!.x).toBeGreaterThan(start!.x);
    nav.removeAgent(id);
    expect(nav.agentPosition(id)).toBeNull();
    expect(nav.agentVelocity(id)).toBeNull();
  });

  it("uses the default agent height and refuses an agent beyond the crowd's capacity", () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    try {
      const ids = Array.from({ length: 128 }, (_, index) =>
        nav.addAgent({ x: (-9.5 + (index % 16) * 1.2) * M, y: 0, z: (-9.5 + Math.floor(index / 16) * 1.2) * M }));
      expect(ids.every((id) => id !== "")).toBe(true);
      expect(nav.agentDebugState(ids[0]!)?.height).toBeCloseTo(2 * M);
      expect(nav.addAgent({ x: 0, y: 0, z: 0 })).toBe("");
      nav.removeAgent(ids[0]!);
      expect(nav.addAgent({ x: 0, y: 0, z: 0 })).not.toBe("");
    } finally { nav.dispose(); }
  });

  it("projects a raw move target with the path query reach", () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    try {
      const id = nav.addAgent({ x: -4 * M, y: 0, z: 0 });
      // Two metres past the ground's edge: outside Detour's default 1 m search box.
      expect(nav.setAgentTarget(id, { x: 12 * M, y: 0, z: 0 })).toBe(true);
    } finally { nav.dispose(); }
  });

  it("updateAgent maxSpeed changes how far the crowd walks in the same steps", () => {
    const walk = (maxSpeed: number, updateTo?: number) => {
      const nav = createNavigationBackend();
      nav.importNavMesh(bytes);
      const id = nav.addAgent({ x: -4 * M, y: 0, z: -4 * M }, { maxSpeed: maxSpeed * M });
      if (updateTo !== undefined) nav.updateAgent(id, { maxSpeed: updateTo * M });
      nav.setAgentTarget(id, { x: 4 * M, y: 0, z: 4 * M });
      for (let i = 0; i < 60; i += 1) nav.stepCrowd(1 / 60);
      return nav.agentPosition(id)!.x;
    };
    expect(walk(0.5, 8)).toBeGreaterThan(walk(0.5) + 0.5 * M);
  });

  it("reports live crowd corners and clears the active path when stopped or removed", () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    const id = nav.addAgent({ x: -4 * M, y: 0, z: -4 * M }, { radius: 0.4 * M, height: 1.8 * M });
    expect(nav.agentDebugState?.(id)).toMatchObject({ target: null, path: [], state: "idle" });
    nav.setAgentTarget(id, { x: 4 * M, y: 0, z: 4 * M });
    for (let i = 0; i < 30; i += 1) nav.stepCrowd(1 / 60);
    const debug = nav.agentDebugState?.(id);
    expect(debug).toMatchObject({ state: "moving" });
    expect(debug?.radius).toBeCloseTo(0.4 * M);
    expect(debug?.height).toBeCloseTo(1.8 * M);
    expect(debug?.position.x).toBeGreaterThan(-4 * M);
    expect(debug?.target?.x).toBeCloseTo(4 * M);
    expect(debug?.path.length).toBeGreaterThan(0);
    expect(debug?.path.at(-1)?.z).toBeCloseTo(4 * M);
    nav.stopAgent(id);
    expect(nav.agentDebugState?.(id)).toMatchObject({ target: null, path: [], state: "idle" });
    nav.removeAgent(id);
    expect(nav.agentDebugState?.(id)).toBeNull();
  });

  it("correcting a crowd pose preserves its destination and acceleration", () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    const id = nav.addAgent({ x: -4 * M, y: 0, z: 0 }, { maxSpeed: 3 * M, maxAcceleration: 6 * M });
    expect(nav.setAgentTarget(id, { x: 4 * M, y: 0, z: 0 })).toBe(true);
    let position = { x: -4 * M, y: 0, z: 0 };
    for (let i = 0; i < 60; i += 1) {
      expect(nav.syncAgentPosition(id, position)).toBe(true);
      nav.stepCrowd(1 / 60);
      const velocity = nav.agentVelocity(id)!;
      // A physical body can lag behind the simulated crowd after contact.
      position = { x: position.x + velocity.x / 120, y: 0, z: 0 };
    }
    expect(position.x).toBeGreaterThan(-3 * M);
    expect(nav.agentVelocity(id)!.x).toBeGreaterThan(2.5 * M);
    nav.stopAgent(id);
    for (let i = 0; i < 60; i += 1) {
      nav.syncAgentPosition(id, position);
      nav.stepCrowd(1 / 60);
    }
    expect(nav.agentVelocity(id)!.x).toBeCloseTo(0, 1);
  });

  it("bakes a tiled navmesh when requested without dynamic obstacles", async () => {
    const half = 20 * M;
    const tiled = await generateNavMesh({
      positions: [-half, 0, -half, half, 0, -half, half, 0, half, -half, 0, half],
      indices: [0, 3, 2, 0, 2, 1],
      settings: { tiled: true },
    });
    const baked = readBakedNavMesh(tiled);
    expect(baked.tileCache).toBe(false);
    const decoded = importNavMesh(baked.data).navMesh;
    // 40 m at 0.2 m cells is several 32-cell tiles; a solo bake has one.
    expect(decoded.getMaxTiles()).toBeGreaterThan(1);
    decoded.destroy();
    const nav = createNavigationBackend();
    nav.importNavMesh(tiled);
    try {
      const path = nav.findPath({ x: -18 * M, y: 0, z: -18 * M }, { x: 18 * M, y: 0, z: 18 * M });
      expect(path.at(-1)?.x).toBeCloseTo(18 * M, -1);
      expect(path.at(-1)?.z).toBeCloseTo(18 * M, -1);
    } finally { nav.dispose(); }
  });

  it("grows the tile-cache layer budget for stacked floors", async () => {
    // Ten 6 m floors 3 m apart share one 32-cell tile column, beyond the first budget of 4 layers.
    const positions: number[] = [];
    const indices: number[] = [];
    for (let floor = 0; floor < 10; floor++) {
      const y = floor * 3 * M;
      const base = positions.length / 3;
      positions.push(-3 * M, y, -3 * M, 3 * M, y, -3 * M, 3 * M, y, 3 * M, -3 * M, y, 3 * M);
      indices.push(base, base + 3, base + 2, base, base + 2, base + 1);
    }
    const nav = createNavigationBackend();
    nav.importNavMesh(await generateNavMesh({ positions, indices, settings: { supportDynamicObstacles: true } }));
    try {
      for (let floor = 0; floor < 10; floor++) {
        expect(nav.closestPoint({ x: 0, y: (floor * 3 + 0.5) * M, z: 0 })?.y).toBeCloseTo(floor * 3 * M, -2);
      }
    } finally { nav.dispose(); }
  });

  it("records whether crowd steps are byte-identical across two backends", () => {
    const run = () => {
      const nav = createNavigationBackend();
      nav.importNavMesh(bytes);
      const id = nav.addAgent({ x: -3 * M, y: 0, z: 0 });
      nav.setAgentTarget(id, { x: 3 * M, y: 0, z: 0 });
      const xs: number[] = [];
      for (let i = 0; i < 30; i += 1) {
        nav.stepCrowd(1 / 60);
        xs.push(nav.agentPosition(id)!.x);
      }
      return xs;
    };
    const a = run();
    const b = run();
    expect(a).toEqual(b);
  });

  it("returns empty queries before importNavMesh", () => {
    const nav = createNavigationBackend();
    expect(nav.findPath({ x: 0, y: 0, z: 0 }, { x: M, y: 0, z: M })).toEqual([]);
    expect(nav.closestPoint({ x: 0, y: 0, z: 0 })).toBeNull();
    expect(nav.randomPointInRadius({ x: 0, y: 0, z: 0 }, M, () => 0.5)).toBeNull();
    expect(nav.addAgent({ x: 0, y: 0, z: 0 })).toBe("");
    expect(nav.agentPosition("missing")).toBeNull();
    expect(nav.setAgentTarget("missing", { x: M, y: 0, z: 0 })).toBe(false);
    nav.removeAgent("missing");
  });

  it("throws when Recast cannot build a mesh", async () => {
    await expect(generateNavMesh({ positions: [], indices: [] })).rejects.toThrow(
      /Failed|generateNavMesh/,
    );
  });

  it("includes the Recast generator error when solo generate fails", async () => {
    await expect(generateNavMesh({ positions: [], indices: [] })).rejects.toThrow(
      /generateNavMesh failed:/,
    );
  });
});

describe("walkable limits in centimetres", () => {
  /** A 10 m × 6 m floor (Recast XZ) with solids across its middle, at x = 0. */
  async function bakeAcross(solids: { y: number; z: number; height: number; depth: number }[], settings = {}) {
    const floor = { positions: [-500, 0, -300, 500, 0, -300, 500, 0, 300, -500, 0, 300], indices: [0, 3, 2, 0, 2, 1] };
    const parts = solids.map(({ y, z, height, depth }) =>
      solidBlockerMesh({ kind: "box", pose: { x: 0, y: y + height / 2, z }, size: { x: 40, y: height, z: depth } }));
    return generateNavMesh({ ...mergeNavBakeMeshes([floor, ...parts]), settings });
  }

  function crosses(bytes: Uint8Array): boolean {
    const nav = createNavigationBackend();
    try {
      nav.importNavMesh(bytes);
      return nav.findPath({ x: -300, y: 0, z: 0 }, { x: 300, y: 0, z: 0 }).length > 0;
    } finally {
      nav.dispose();
    }
  }

  /** A beam whose underside is `gap` above the floor, spanning the floor's whole depth. */
  const beam = (gap: number) => [{ y: gap, z: 0, height: 200, depth: 800 }];
  /** A 3 m wall across the floor with an opening `gap` wide at z = 0. */
  const doorway = (gap: number) => [
    { y: 0, z: gap / 2 + 200, height: 300, depth: 400 },
    { y: 0, z: -gap / 2 - 200, height: 300, depth: 400 },
  ];

  it("keeps a 200 cm tall agent from walking under a 150 cm beam, and lets it under a 220 cm one", async () => {
    expect(crosses(await bakeAcross(beam(150)))).toBe(false);
    expect(crosses(await bakeAcross(beam(220)))).toBe(true);
  });

  it("keeps a 50 cm radius agent out of a 60 cm doorway, and lets it through a 120 cm one", async () => {
    // 10 cm cells hold a 50 cm radius exactly; 20 cm cells would round it up to 60 cm.
    const fine = { cellSize: 10, cellHeight: 10 };
    expect(crosses(await bakeAcross(doorway(60), fine))).toBe(false);
    expect(crosses(await bakeAcross(doorway(120), fine))).toBe(true);
  });

  it("stores the converted limits in the baked mesh, in centimetres", async () => {
    const bytes = await bakeAcross([]);
    const { navMesh } = importNavMesh(readBakedNavMesh(bytes).data);
    try {
      const header = navMesh!.getTile(0).header()!;
      expect([header.walkableHeight(), header.walkableClimb(), header.walkableRadius()]).toEqual([200, 40, 60]);
    } finally {
      navMesh!.destroy();
    }
  });
});

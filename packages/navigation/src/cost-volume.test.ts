import { beforeAll, describe, expect, it, vi } from "vitest";
import { Raw } from "@recast-navigation/core";
import { mergeNavBakeMeshes } from "./geometry";
import { solidBlockerMesh } from "./blockers";
import { generateNavMesh } from "./bake";
import {
  createNavigationBackend,
  initNavigation,
} from "./recast-backend";
import { NAV_UNITS_PER_METRE, type NavigationBackend, type NavMeshGenerateSettings, type NavPoint } from "./types";

/** Lengths below are written in metres and scaled to world units (centimetres). */
const M = NAV_UNITS_PER_METRE;

function groundPrism(half = 12 * M): { positions: number[]; indices: number[] } {
  return {
    positions: [
      -half, 0, -half,
      half, 0, -half,
      half, 0, half,
      -half, 0, half,
    ],
    indices: [0, 3, 2, 0, 2, 1],
  };
}

/** Barrier at x=0 with a short gap at the origin and open ends for a long detour. */
function corridorMesh(): { positions: number[]; indices: number[] } {
  return mergeNavBakeMeshes([
    groundPrism(),
    solidBlockerMesh({
      kind: "box",
      pose: { x: 0, y: M, z: -6 * M },
      size: { x: 2 * M, y: 2 * M, z: 8 * M },
    }),
    solidBlockerMesh({
      kind: "box",
      pose: { x: 0, y: M, z: 6 * M },
      size: { x: 2 * M, y: 2 * M, z: 8 * M },
    }),
  ]);
}

const recastFine = {
  cellSize: 0.25 * M,
  cellHeight: 0.25 * M,
  maxEdgeLen: 2,
  maxSimplificationError: 0.3,
  minRegionArea: 2,
  mergeRegionArea: 4,
  walkableRadius: 0.3 * M,
};

function corridorGenerateInput(tileCache = false) {
  return {
    ...corridorMesh(),
    settings: {
      ...recastFine,
      ...(tileCache ? { type: "dynamicObstacles" as const } : {}),
    },
  };
}

function pathLength(path: NavPoint[]): number {
  let length = 0;
  for (let i = 1; i < path.length; i += 1) {
    const from = path[i - 1]!;
    const to = path[i]!;
    length += Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  }
  return length;
}

function staysOnShortCorridor(path: NavPoint[]): boolean {
  return path.every((point) => Math.abs(point.z) < 2.5 * M);
}

function goesAroundWalls(path: NavPoint[]): boolean {
  return path.some((point) => Math.abs(point.z) > 6 * M);
}

const from = { x: -8 * M, y: 0, z: 0 };
const to = { x: 8 * M, y: 0, z: 0 };
const corridorBox = {
  kind: "box" as const,
  pose: { x: 0, y: M, z: 0 },
  size: { x: 4 * M, y: 2 * M, z: 3 * M },
  cost: 10,
};

describe("navmesh cost volumes vs unwalkable carve", () => {
  beforeAll(async () => {
    await initNavigation();
  });

  it("takes the short corridor when no cost volume is applied", async () => {
    const bytes = await generateNavMesh(corridorGenerateInput());
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    const path = nav.findPath(from, to);
    expect(path.length).toBeGreaterThan(1);
    expect(staysOnShortCorridor(path)).toBe(true);
    expect(pathLength(path)).toBeLessThan(20 * M);
  });

  it("detours around a cost volume but still allows a path through the box", async () => {
    const bytes = await generateNavMesh(corridorGenerateInput());
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    const open = nav.findPath(from, to);
    const openLength = pathLength(open);

    nav.applyCostVolume(corridorBox);

    const detour = nav.findPath(from, to);
    expect(detour.length).toBeGreaterThan(1);
    expect(pathLength(detour)).toBeGreaterThan(openLength * 1.15);
    expect(goesAroundWalls(detour)).toBe(true);

    expect(nav.closestPoint({ x: 0, y: 0, z: 0 })).not.toBeNull();
    const through = nav.findPath({ x: -M, y: 0, z: 0 }, { x: M, y: 0, z: 0 });
    expect(through.length).toBeGreaterThan(1);
  });

  it("restores the corridor when a cost volume is removed", async () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(await generateNavMesh(corridorGenerateInput()));
    try {
      const openLength = pathLength(nav.findPath(from, to));
      nav.applyCostVolume({ ...corridorBox, id: "mud", cost: 100 });
      nav.applyCostVolume({ ...corridorBox, id: "overlap", cost: 50 });
      expect(goesAroundWalls(nav.findPath(from, to))).toBe(true);
      nav.removeCostVolume("mud");
      expect(goesAroundWalls(nav.findPath(from, to))).toBe(true);
      nav.removeCostVolume("overlap");
      expect(pathLength(nav.findPath(from, to))).toBeCloseTo(openLength, 3);
    } finally { nav.dispose(); }
  });

  it("leaves floors outside a volume's height alone", async () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(await generateNavMesh(corridorGenerateInput()));
    try {
      // A volume spanning 3..5 above the corridor floor prices nothing on it.
      nav.applyCostVolume({ ...corridorBox, pose: { x: 0, y: 4 * M, z: 0 }, cost: 100 });
      expect(staysOnShortCorridor(nav.findPath(from, to))).toBe(true);
    } finally { nav.dispose(); }
  });

  it("removes the corridor when a box spanning the gap is an unwalkable tile-cache carve", async () => {
    const bytes = await generateNavMesh(corridorGenerateInput(true));
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    expect(staysOnShortCorridor(nav.findPath(from, to))).toBe(true);

    // The cost box is 3 deep; a carve must also cover the 4-wide gap's edges.
    nav.addObstacle("box", corridorBox.pose, { ...corridorBox.size, z: 4.4 * M });
    nav.stepCrowd(0);
    const carved = nav.findPath(from, to);
    expect(carved.at(-1)?.x).toBeCloseTo(to.x, -1);
    expect(goesAroundWalls(carved)).toBe(true);
  });

  it.each([false, true])("keeps volume costs independent across insertion and cost changes (reverse=%s)", async (reverse) => {
    const bytes = await generateNavMesh(corridorGenerateInput());
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    try {
      const openLength = pathLength(nav.findPath(from, to));
      const expensive = { ...corridorBox, id: "corridor", cost: 100 };
      const remote = { ...corridorBox, id: "remote", cost: 2, pose: { x: 100 * M, y: M, z: 100 * M } };
      for (const volume of reverse ? [remote, expensive] : [expensive, remote]) nav.applyCostVolume(volume);
      expect(goesAroundWalls(nav.findPath(from, to))).toBe(true);
      // Changing an unrelated volume must not change this corridor's price.
      nav.applyCostVolume({ ...remote, cost: 1.01 });
      expect(goesAroundWalls(nav.findPath(from, to))).toBe(true);
      nav.applyCostVolume({ ...expensive, cost: 1.01 });
      expect(pathLength(nav.findPath(from, to))).toBeCloseTo(openLength, 3);
      // A cheaper overlapping volume cannot erase the expensive one.
      nav.applyCostVolume(expensive);
      nav.applyCostVolume({ ...corridorBox, id: "overlap", cost: 1.01 });
      expect(goesAroundWalls(nav.findPath(from, to))).toBe(true);
    } finally { nav.dispose(); }
  });

  it("rejects area exhaustion without corrupting the already installed costs", async () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(await generateNavMesh(corridorGenerateInput()));
    try {
      nav.applyCostVolume({ ...corridorBox, id: "corridor", cost: 100 });
      for (let index = 0; index < 61; index++) nav.applyCostVolume({ ...corridorBox, id: `remote-${index}`,
        cost: index + 2, pose: { x: 100 * M, y: M, z: 100 * M } });
      expect(() => nav.applyCostVolume({ ...corridorBox, id: "overflow", cost: 200 })).toThrow(RangeError);
      expect(goesAroundWalls(nav.findPath(from, to))).toBe(true);
      // Reusing an existing price does not consume another Detour area.
      nav.applyCostVolume({ ...corridorBox, id: "same-cost", cost: 100 });
      expect(goesAroundWalls(nav.findPath(from, to))).toBe(true);
    } finally { nav.dispose(); }
  });

  it("batches moved cost volumes and leaves unchanged volumes alone between crowd ticks", async () => {
    const bytes = await generateNavMesh(corridorGenerateInput());
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    // The query itself, by whichever way it is asked.
    const query = vi.spyOn((Raw.Module as unknown as { NavMeshQuery: { prototype: { queryPolygons: (...args: unknown[]) => unknown } } }).NavMeshQuery.prototype, "queryPolygons");
    const volumes = Array.from({ length: 20 }, (_, index) => ({ ...corridorBox, id: `cost-${index}` }));
    try {
      const openLength = pathLength(nav.findPath(from, to));
      for (const volume of volumes) nav.applyCostVolume(volume);
      expect(pathLength(nav.findPath(from, to))).toBeGreaterThan(openLength * 1.15);
      expect(query.mock.calls.length).toBeGreaterThan(0);
      expect(query.mock.calls.length).toBeLessThanOrEqual(volumes.length);
      query.mockClear();
      for (let tick = 0; tick < 5; tick++) {
        for (const volume of volumes) nav.applyCostVolume(volume);
        nav.stepCrowd(1 / 60);
      }
      expect(query).not.toHaveBeenCalled();
      for (const volume of volumes) nav.applyCostVolume({ ...volume, pose: { x: 100 * M, y: M, z: 100 * M } });
      expect(pathLength(nav.findPath(from, to))).toBeCloseTo(openLength, 3);
      expect(query.mock.calls.length).toBeLessThanOrEqual(volumes.length);
    } finally { query.mockRestore(); nav.dispose(); }
  });
});

describe("a baked cost volume on open ground", () => {
  const goal = { x: 9 * M, y: 0, z: 0 };
  const start = { x: -9 * M, y: 0, z: 0 };
  const mud = { kind: "box" as const, pose: { x: 0, y: M, z: 0 }, size: { x: 6 * M, y: 2 * M, z: 6 * M }, cost: 10 };
  const bake = (settings: NavMeshGenerateSettings, points = solidBlockerMesh(mud).positions) =>
    generateNavMesh({ ...groundPrism(), costAreas: [{ points, cost: mud.cost }], settings: { ...recastFine, ...settings } });
  const widest = (path: NavPoint[]) => Math.max(...path.map((point) => Math.abs(point.z)));
  const withNav = async (bytes: Promise<Uint8Array>, run: (nav: NavigationBackend) => void) => {
    const nav = createNavigationBackend();
    nav.importNavMesh(await bytes);
    try { run(nav); } finally { nav.dispose(); }
  };

  beforeAll(async () => { await initNavigation(); });

  it.each<[string, NavMeshGenerateSettings]>([["Solo", {}], ["Tiled", { tiled: true }], ["dynamic obstacles", { type: "dynamicObstacles" }]])(
    "is gone around along its own edge, %s", async (_name, settings) => {
      await withNav(bake(settings), (nav) => {
        // The cut ground itself stays plain ground until it is priced.
        expect(widest(nav.findPath(start, goal))).toBeLessThan(0.5 * M);
        nav.applyCostVolume({ ...mud, id: "mud", baked: true });
        const around = nav.findPath(start, goal);
        expect(widest(around)).toBeGreaterThan(3 * M - 1);
        expect(widest(around)).toBeLessThan(4 * M);
        // Still ground: from inside it, a path leads out.
        expect(nav.findPath(mud.pose, goal).length).toBeGreaterThan(1);
        nav.applyCostVolume({ ...mud, id: "mud", cost: 1.05, baked: true });
        expect(widest(nav.findPath(start, goal))).toBeLessThan(0.5 * M);
        nav.removeCostVolume("mud");
        expect(widest(nav.findPath(start, goal))).toBeLessThan(0.5 * M);
      });
    });

  it("keeps its edge when an obstacle rebuilds the tiles it is in", async () => {
    await withNav(bake({ type: "dynamicObstacles" }), (nav) => {
      nav.applyCostVolume({ ...mud, id: "mud", baked: true });
      const id = nav.addObstacle("box", { x: 0, y: M, z: 5 * M }, { x: 2 * M, y: 2 * M, z: 4 * M });
      const past = nav.findPath(start, goal);
      expect(past.every((point) => point.z < 0.5 * M)).toBe(true);
      expect(widest(past)).toBeLessThan(4 * M);
      nav.removeObstacle(id);
      expect(widest(nav.findPath(start, goal))).toBeLessThan(4 * M);
    });
  });

  it("prices the dearer of two volumes that overlap, each on its own ground", async () => {
    const cheap = { ...mud, size: { ...mud.size, x: 12 * M }, cost: 1.05 };
    const both = [cheap, mud].map((volume) => ({ points: solidBlockerMesh(volume).positions, cost: volume.cost }));
    await withNav(generateNavMesh({ ...groundPrism(), costAreas: both.reverse(), settings: recastFine }), (nav) => {
      nav.applyCostVolume({ ...mud, id: "mud", baked: true });
      nav.applyCostVolume({ ...cheap, id: "grass", baked: true });
      const around = nav.findPath(start, goal);
      expect(widest(around)).toBeGreaterThan(3 * M - 1);
      expect(widest(around)).toBeLessThan(4 * M);
    });
  });
});

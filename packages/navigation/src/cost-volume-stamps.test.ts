import { type NavMesh, type NavMeshQuery } from "@recast-navigation/core";
import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateNavMesh } from "./bake";
import { solidBlockerMesh } from "./blockers";
import { COST_VOLUME_SURFACE_MARGIN, createNavigationBackend, initNavigation } from "./recast-backend";
import { NAV_UNITS_PER_METRE, type NavCostVolume, type NavigationBackend } from "./types";

// Every object the code names is made, on any version of Node and under coverage alike.
afterAll(neverOptimize());

const M = NAV_UNITS_PER_METRE, GROUND = 12 * M;
const mud = { kind: "box" as const, pose: { x: 3 * M, y: M, z: -4 * M }, size: { x: 5 * M, y: 2 * M, z: 4 * M }, cost: 7, baked: true };
const tree = (x: number, z: number) => ({ x, y: M, z });
const TREE = { x: 2 * M, y: 2 * M, z: 2 * M };

/** What the backend keeps that says which polygon costs what. */
type Internals = { navMesh: NavMesh; query: NavMeshQuery };

/** Ground an obstacle can close, with the edge of `mud` cut into it. */
const dynamicGround = () => generateNavMesh({
  positions: [-GROUND, 0, -GROUND, GROUND, 0, -GROUND, GROUND, 0, GROUND, -GROUND, 0, GROUND], indices: [0, 3, 2, 0, 2, 1],
  costAreas: [{ points: solidBlockerMesh(mud).positions, cost: mud.cost }],
  settings: { cellSize: 0.25 * M, cellHeight: 0.25 * M, maxEdgeLen: 2, maxSimplificationError: 0.3, minRegionArea: 2, mergeRegionArea: 4, walkableRadius: 0.3 * M, type: "dynamicObstacles" },
});

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** What a polygon costs to cross, by its reference: its area's cost in the filter paths are searched with. */
function prices({ navMesh, query }: Internals): Map<number, number> {
  const found = new Map<number, number>();
  for (let index = 0; index < navMesh.getMaxTiles(); index += 1) {
    const tile = navMesh.getTile(index), polygons = tile.header()?.polyCount() ?? 0;
    for (let poly = 0; poly < polygons; poly += 1) {
      const ref = navMesh.getPolyRefBase(tile) + poly;
      found.set(ref, query.defaultFilter.raw.getAreaCost(navMesh.getPolyArea(ref).area));
    }
  }
  return found;
}

/** The same worked out from the volumes alone, with a query of its own for each: the dearest that reaches a polygon prices it. */
function expectedPrices(nav: Internals, volumes: ReadonlyMap<string, NavCostVolume>): Map<number, number> {
  const { navMesh, query } = nav, expected = new Map([...prices(nav).keys()].map((ref) => [ref, 1]));
  for (const volume of [...volumes.values()].sort((a, b) => a.cost - b.cost)) {
    const half = { x: Math.abs(volume.size.x) / 2, y: Math.abs(volume.size.y) / 2 + COST_VOLUME_SURFACE_MARGIN, z: Math.abs(volume.size.z) / 2 };
    for (const ref of query.queryPolygons(volume.pose, half, { maxPolys: 4096 }).polyRefs) {
      if (volume.baked && !cutInside(navMesh, ref, volume, half)) continue;
      expected.set(ref, volume.cost);
    }
  }
  return expected;
}

function cutInside(navMesh: NavMesh, ref: number, volume: NavCostVolume, half: { x: number; z: number }): boolean {
  const { tile, poly } = navMesh.getTileAndPolyByRefUnsafe(ref), count = poly.vertCount();
  if (!(poly.flags() & 2)) return false;
  let x = 0, z = 0;
  for (let index = 0; index < count; index += 1) { x += tile.verts(poly.verts(index) * 3) / count; z += tile.verts(poly.verts(index) * 3 + 2) / count; }
  return Math.abs(x - volume.pose.x) <= half.x && Math.abs(z - volume.pose.z) <= half.z;
}

describe("cost volumes while the ground changes", () => {
  let bytes: Uint8Array;
  beforeAll(async () => { bytes = await dynamicGround(); });
  // The last backend to go lets go of Recast as well.
  beforeEach(async () => { await initNavigation(); });
  const withNav = (run: (nav: NavigationBackend, internals: Internals) => void) => {
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    try { run(nav, nav as unknown as Internals); } finally { nav.dispose(); }
  };

  it.each([1, 2, 3, 4, 5, 6])("price each polygon as the volumes say, from the first question after any change on (%i)", (seed) => {
    withNav((nav, internals) => {
      const next = seeded(seed), volumes = new Map<string, NavCostVolume>(), obstacles: string[] = [];
      const place = () => (next() - 0.5) * 2 * (GROUND - 2 * M);
      const priced = new Set<number>();
      for (let step = 0; step < 60; step += 1) {
        const what = next(), id = `volume-${Math.floor(next() * 5)}`, held = volumes.get(id), before = nav.navMeshRevision();
        let changed = true;
        if (what < 0.35 && obstacles.length > 0) changed = nav.moveObstacle(obstacles[Math.floor(next() * obstacles.length)]!, "box", tree(place(), place()), TREE);
        else if (what < 0.45) obstacles.push(nav.addObstacle("box", tree(place(), place()), TREE));
        else if (what < 0.5 && obstacles.length > 1) nav.removeObstacle(obstacles.pop()!);
        else if (what < 0.6 && held) { nav.removeCostVolume(id); volumes.delete(id); }
        else if (what < 0.7 && held) { nav.applyCostVolume({ ...held, pose: { ...held.pose }, size: { ...held.size } }); changed = false; }
        else if (what < 0.75) { nav.applyCostVolume({ ...mud, id }); changed = JSON.stringify(held) !== JSON.stringify({ ...mud, id }); volumes.set(id, { ...mud, id }); }
        else {
          // Some cost the same, some overlap, and some are larger than the query's first buffer holds.
          const volume: NavCostVolume = { id, kind: next() < 0.5 ? "box" : "cylinder", pose: { x: place(), y: M, z: place() }, size: { x: (1 + next() * 14) * M, y: 2 * M, z: (1 + next() * 14) * M }, cost: 2 + Math.floor(next() * 4) };
          nav.applyCostVolume(volume);
          volumes.set(id, volume);
        }
        // Reading the revision applies what waits, as a path or a crowd step does in the same tick.
        const revision = nav.navMeshRevision();
        if (!changed) expect(revision).toBe(before);
        const found = prices(internals);
        expect(found).toEqual(expectedPrices(internals, volumes));
        for (const cost of found.values()) priced.add(cost);
      }
      expect(priced.size).toBeGreaterThan(3);
    });
  }, 60_000);

  it("are priced again with few objects at every tick an obstacle moves in", () => withNav((nav) => {
    for (let index = 0; index < 4; index += 1) nav.applyCostVolume({ ...mud, id: `mud-${index}`, baked: index === 0, pose: { x: (index * 4 - 6) * M, y: M, z: 0 }, cost: 2 + index });
    const id = nav.addObstacle("box", tree(0, 0), TREE);
    let step = 0;
    const tick = () => { step += 1; nav.moveObstacle(id, "box", tree(step % 2 ? 2 * M : -2 * M, 0), TREE); nav.stepCrowd(1 / 60); };
    for (let index = 0; index < 10; index += 1) tick();
    const before = nav.navMeshRevision();
    const made = [...tracedAllocations(tick).objects].filter(([maker]) => maker !== "tree (cost-volume-stamps.test.ts)").sort((a, b) => b[1] - a[1]);
    expect(nav.navMeshRevision()).toBeGreaterThan(before);
    // 36: one more in each tick is over it, and Recast's own table of obstacles grows now and then.
    expect(made.reduce((sum, [, count]) => sum + count, 0), made.map(([maker, count]) => `${count} ${maker}`).join("\n")).toBeLessThan(37);
  }));
});

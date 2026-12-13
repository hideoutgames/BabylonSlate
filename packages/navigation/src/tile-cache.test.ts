import { beforeAll, describe, expect, it, vi } from "vitest";
import { Crowd, NavMeshQuery, Raw, TileCache } from "@recast-navigation/core";
import { generateNavMesh } from "./bake";
import {
  createNavigationBackend,
  initNavigation,
} from "./recast-backend";
import { mergeNavBakeMeshes } from "./geometry";
import { trackRecastHandles } from "./recast-test-handles";
import { recastWalkableQuadFromXy, recastWallsFromXyChains, solidBlockerMesh } from "./blockers";
import { NAV_UNITS_PER_METRE } from "./types";

/** Lengths below are written in metres and scaled to world units (centimetres). */
const M = NAV_UNITS_PER_METRE;

function groundPrism(): { positions: number[]; indices: number[] } {
  const half = 10 * M;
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

/** A path that reaches `to` by bending out to at least `reach` from the straight line along Z = 0. */
function detours(path: Array<{ x: number; y: number; z: number }>, to: { x: number; z: number }, reach: number): boolean {
  const end = path.at(-1);
  return !!end && Math.hypot(end.x - to.x, end.z - to.z) < 0.05 * M && path.some((point) => Math.abs(point.z) >= reach);
}

describe("tile-cache obstacles and static carve", () => {
  beforeAll(async () => {
    await initNavigation();
  });

  it("carves a dynamic box when the bake requested tile-cache obstacles", async () => {
    const bytes = await generateNavMesh({
      ...groundPrism(),
      settings: { supportDynamicObstacles: true },
    });
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    const open = nav.findPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 });
    expect(open.length).toBeGreaterThan(1);
    const id = nav.addObstacle("box", { x: 0, y: M, z: 0 }, { x: 2 * M, y: 2 * M, z: 8 * M });
    nav.stepCrowd(0);
    const blocked = nav.findPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 });
    // Around the 8-long box's end, not through it.
    expect(detours(blocked, { x: 4 * M, z: 0 }, 3.8 * M)).toBe(true);
    nav.removeObstacle(id);
    nav.stepCrowd(0);
    expect(nav.findPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 })).toHaveLength(2);
  });

  it("keeps a resting physical agent's projection until its body, its crowd pose or the navmesh moves", async () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(await generateNavMesh({ ...groundPrism(), settings: { supportDynamicObstacles: true } }));
    const queries = vi.spyOn(NavMeshQuery.prototype, "findClosestPoint");
    try {
      const id = nav.addAgent({ x: -4 * M, y: 0, z: 0 });
      const body = { x: -4 * M, y: 0, z: 0 };
      const sync = () => {
        expect(nav.syncAgentPosition(id, body)).toBe(true);
        return nav.agentPosition(id)!;
      };
      queries.mockClear();
      sync();
      nav.stepCrowd(1 / 60);
      sync();
      nav.stepCrowd(1 / 60);
      expect(sync()).toMatchObject({ x: expect.closeTo(-4 * M, 0), z: expect.closeTo(0, 0) });
      expect(queries).toHaveBeenCalledTimes(1);

      body.x = -3.5 * M;
      expect(sync().x).toBeCloseTo(-3.5 * M, 0);
      expect(queries).toHaveBeenCalledTimes(2);

      // A carve under the resting body moves its projection out of the hole.
      expect(nav.addObstacle("box", { x: -3.5 * M, y: M, z: 0 }, { x: 2 * M, y: 2 * M, z: 2 * M })).not.toBe("");
      const carved = sync();
      expect(queries).toHaveBeenCalledTimes(3);
      expect(Math.hypot(carved.x + 3.5 * M, carved.z)).toBeGreaterThan(0.9 * M);
      sync();
      expect(queries).toHaveBeenCalledTimes(3);

      // A steered agent's crowd step moves npos away from the body it was synced to.
      expect(nav.setAgentTarget(id, { x: 4 * M, y: 0, z: 4 * M })).toBe(true);
      for (let step = 0; step < 5; step++) nav.stepCrowd(1 / 60);
      queries.mockClear();
      expect(Math.hypot(carved.x - nav.agentPosition(id)!.x, carved.z - nav.agentPosition(id)!.z)).toBeGreaterThan(0);
      expect(sync()).toMatchObject({ x: expect.closeTo(carved.x), z: expect.closeTo(carved.z) });
      expect(queries).toHaveBeenCalledTimes(1);
    } finally {
      queries.mockRestore();
      nav.dispose();
    }
  });

  it("gives no obstacle id on a solo mesh, which cannot carve", async () => {
    const bytes = await generateNavMesh(groundPrism());
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    expect(nav.addObstacle("box", { x: 0, y: M, z: 0 }, { x: 8 * M, y: 2 * M, z: 8 * M })).toBe("");
    expect(nav.findPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 }).length).toBeGreaterThan(1);
  });

  it("carves a cylinder from its center and diameter", async () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(await generateNavMesh({ ...groundPrism(), settings: { supportDynamicObstacles: true } }));
    try {
      // Diameter 2, height 2, centered 1 above the floor: it spans the floor out to radius 1.
      expect(nav.addObstacle("cylinder", { x: 0, y: M, z: 0 }, { x: 2 * M, y: 2 * M, z: 2 * M })).not.toBe("");
      expect(detours(nav.findPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 }), { x: 4 * M, z: 0 }, 0.8 * M)).toBe(true);
      // Outside radius 1 the straight line stays open.
      expect(nav.findPath({ x: -4 * M, y: 0, z: 1.6 * M }, { x: 4 * M, y: 0, z: 1.6 * M })).toHaveLength(2);
    } finally { nav.dispose(); }
  });

  it("leaves no Recast object on the heap across navmesh imports, agents and obstacles", async () => {
    const bytes = await generateNavMesh({ ...groundPrism(), settings: { supportDynamicObstacles: true } });
    const keeper = createNavigationBackend();
    // A second navmesh keeps the module loaded, so the handles stay readable after the first backend lets go.
    keeper.importNavMesh(bytes);
    const handles = trackRecastHandles(["Vec3", "dtCrowdAgentParams", "NavMeshExport"]);
    try {
      const nav = createNavigationBackend();
      for (let cycle = 0; cycle < 3; cycle++) {
        nav.importNavMesh(bytes);
        const agent = nav.addAgent({ x: -4 * M, y: 0, z: -4 * M }, { radius: 0.4 * M });
        nav.updateAgent(agent, { maxSpeed: 2 * M, radius: 0.3 * M });
        const obstacle = nav.addObstacle("cylinder", { x: 0, y: M, z: 0 }, { x: 2 * M, y: 2 * M, z: 2 * M });
        nav.stepCrowd(1 / 60);
        nav.removeObstacle(obstacle);
        nav.removeAgent(agent);
      }
      nav.dispose();
      expect(handles.made()).toMatchObject({ Vec3: 3, dtCrowdAgentParams: 3, NavMeshExport: 3 });
      expect(handles.live()).toEqual({ Vec3: 0, dtCrowdAgentParams: 0, NavMeshExport: 0 });
      // Each import's tile cache (the first two when the next replaced them, the last on dispose), wrapper and all.
      expect(handles.tileCachesFreed()).toBe(3);
      expect(handles.tileCacheWrappersLeft()).toBe(0);
    } finally {
      handles.restore();
      keeper.dispose();
    }
  });

  it("updates an agent's parameters in place", async () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(await generateNavMesh({ ...groundPrism(), settings: { supportDynamicObstacles: true } }));
    try {
      const agent = nav.addAgent({ x: -4 * M, y: 0, z: -4 * M }, { radius: 0.4 * M, height: 1.5 * M, maxSpeed: 3 * M, maxAcceleration: 6 * M });
      nav.updateAgent(agent, { maxSpeed: 2 * M, height: Number.NaN });
      expect(nav.agentDebugState(agent)).toMatchObject({ radius: expect.closeTo(0.4 * M, 3), height: 1.5 * M });
      nav.updateAgent(agent, { radius: 0.25 * M, height: 2 * M });
      expect(nav.agentDebugState(agent)).toMatchObject({ radius: 0.25 * M, height: 2 * M });
    } finally { nav.dispose(); }
  });

  it("turns a box obstacle by its yaw", async () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(await generateNavMesh({ ...groundPrism(), settings: { supportDynamicObstacles: true } }));
    try {
      // 8 long on X, turned a quarter about +Y: a wall along Z across the straight route.
      nav.addObstacle("box", { x: 0, y: M, z: 0 }, { x: 8 * M, y: 2 * M, z: M }, Math.PI / 2);
      expect(detours(nav.findPath({ x: -6 * M, y: 0, z: 0 }, { x: 6 * M, y: 0, z: 0 }), { x: 6 * M, z: 0 }, 3.8 * M)).toBe(true);
    } finally { nav.dispose(); }
  });

  it("returns no id once the tile cache holds its maximum obstacles", async () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(await generateNavMesh({ ...groundPrism(), settings: { supportDynamicObstacles: true } }));
    try {
      const ids: string[] = [];
      for (let index = 0; index < 128; index++) {
        ids.push(nav.addObstacle("box", { x: (-9 + (index % 16)) * M, y: M, z: (-9 + Math.floor(index / 16)) * M }, { x: 0.2 * M, y: 2 * M, z: 0.2 * M }));
      }
      expect(ids.every((id) => id !== "")).toBe(true);
      expect(nav.addObstacle("box", { x: 5 * M, y: M, z: 5 * M }, { x: 0.2 * M, y: 2 * M, z: 0.2 * M })).toBe("");
      nav.removeObstacle(ids[0]!);
      expect(nav.addObstacle("box", { x: 5 * M, y: M, z: 5 * M }, { x: 0.2 * M, y: 2 * M, z: 0.2 * M })).not.toBe("");
    } finally { nav.dispose(); }
  });

  it("carves a batch of obstacle changes on the next query, including ones added and removed in between", async () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(await generateNavMesh({ ...groundPrism(), settings: { supportDynamicObstacles: true } }));
    const update = vi.spyOn(TileCache.prototype, "update");
    try {
      const wall = nav.addObstacle("box", { x: 0, y: M, z: 0 }, { x: 2 * M, y: 2 * M, z: 8 * M });
      const brief = nav.addObstacle("box", { x: 0, y: M, z: -6 * M }, { x: 2 * M, y: 2 * M, z: 4 * M });
      const second = nav.addObstacle("box", { x: 0, y: M, z: 7 * M }, { x: 2 * M, y: 2 * M, z: 2 * M });
      expect([wall, brief, second].every((id) => id !== "")).toBe(true);
      nav.removeObstacle(brief);
      // Four changes are queued and nothing has rebuilt tiles yet.
      expect(update).not.toHaveBeenCalled();
      const path = nav.findPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 });
      expect(detours(path, { x: 4 * M, z: 0 }, 3.8 * M)).toBe(true);
      // The removed obstacle left no wall: the way around the short end beyond it stays open.
      expect(nav.findPath({ x: -4 * M, y: 0, z: -6 * M }, { x: 4 * M, y: 0, z: -6 * M })).toHaveLength(2);
    } finally {
      nav.dispose();
      update.mockRestore();
    }
  });

  it("keeps carving once more obstacle changes queue than the tile cache holds requests", async () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(await generateNavMesh({ ...groundPrism(), settings: { supportDynamicObstacles: true } }));
    try {
      // 100 adds and 100 removes before any query, well past Detour's 64 queued requests.
      const ids: string[] = [];
      for (let index = 0; index < 100; index++) {
        ids.push(nav.addObstacle("box", { x: (-9 + (index % 20) * 0.9) * M, y: M, z: (-9 + Math.floor(index / 20) * 0.9) * M }, { x: 0.2 * M, y: 2 * M, z: 0.2 * M }));
      }
      expect(ids.every((id) => id !== "")).toBe(true);
      for (const id of ids) nav.removeObstacle(id);
      // Nothing is left carved: the diagonal walks straight (a corner on the line may stay as a collinear point).
      const diagonal = nav.findPath({ x: -9 * M, y: 0, z: -9 * M }, { x: 9 * M, y: 0, z: 9 * M });
      expect(diagonal.at(-1)).toMatchObject({ x: expect.closeTo(9 * M, 0), z: expect.closeTo(9 * M, 0) });
      for (const point of diagonal) expect(Math.abs(point.x - point.z)).toBeLessThan(0.01 * M);
      // The cache accepts requests again and still carves.
      expect(nav.addObstacle("box", { x: 0, y: M, z: 0 }, { x: 2 * M, y: 2 * M, z: 8 * M })).not.toBe("");
      expect(detours(nav.findPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 }), { x: 4 * M, z: 0 }, 3.8 * M)).toBe(true);
    } finally { nav.dispose(); }
  });

  it("takes no obstacle change behind a failed tile-cache update until a retry finishes it", async () => {
    const nav = createNavigationBackend();
    nav.importNavMesh(await generateNavMesh({ ...groundPrism(), settings: { supportDynamicObstacles: true } }));
    const update = vi.spyOn(TileCache.prototype, "update").mockReturnValue({ success: false, status: 0, upToDate: false });
    const add = vi.spyOn(TileCache.prototype, "addBoxObstacle");
    const remove = vi.spyOn(TileCache.prototype, "removeObstacle");
    try {
      // The eighth queued request flushes early, and that update fails.
      const ids = Array.from({ length: 8 }, (_, index) =>
        nav.addObstacle("box", { x: (-9 + index) * M, y: M, z: 8 * M }, { x: 0.2 * M, y: 2 * M, z: 0.2 * M }));
      expect(ids.every((id) => id !== "")).toBe(true);
      expect(update).toHaveBeenCalled();
      // Nothing more is queued behind the unfinished rebuilds, whatever the call.
      const wall = { x: 0, y: M, z: 0 };
      expect(nav.addObstacle("box", wall, { x: 2 * M, y: 2 * M, z: 8 * M })).toBe("");
      nav.removeObstacle(ids[0]!);
      expect(add).toHaveBeenCalledTimes(8);
      expect(remove).not.toHaveBeenCalled();
      update.mockRestore();
      // The retry completes the earlier requests, then the cache takes changes again.
      const carved = nav.addObstacle("box", wall, { x: 2 * M, y: 2 * M, z: 8 * M });
      expect(carved).not.toBe("");
      nav.removeObstacle(ids[0]!);
      expect(remove).toHaveBeenCalledTimes(1);
      expect(detours(nav.findPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 }), { x: 4 * M, z: 0 }, 3.8 * M)).toBe(true);
    } finally {
      nav.dispose();
      update.mockRestore();
      add.mockRestore();
      remove.mockRestore();
    }
  });

  it("reuses queries and skips tile work while the crowd and obstacles are unchanged", async () => {
    const bytes = await generateNavMesh({ ...groundPrism(), settings: { supportDynamicObstacles: true } });
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    const update = vi.spyOn(TileCache.prototype, "update");
    const destroyQuery = vi.spyOn(NavMeshQuery.prototype, "destroy");
    const destroyCrowd = vi.spyOn(Crowd.prototype, "destroy");
    const destroyNative = vi.spyOn(Raw, "destroy");
    try {
      for (let tick = 0; tick < 8; tick++) nav.stepCrowd(1 / 60);
      expect(update).not.toHaveBeenCalled();
      const obstacle = nav.addObstacle("box", { x: 0, y: M, z: 0 }, { x: 2 * M, y: 2 * M, z: 8 * M });
      // The carve waits for the next crowd step or query.
      nav.stepCrowd(1 / 60);
      expect(update).toHaveBeenCalled();
      update.mockClear();
      for (let tick = 0; tick < 8; tick++) nav.stepCrowd(1 / 60);
      expect(update).not.toHaveBeenCalled();
      expect(destroyQuery).not.toHaveBeenCalled();
      expect(nav.findPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 }).length).toBeGreaterThan(1);
      nav.removeObstacle(obstacle);
      nav.dispose();
      nav.dispose();
      expect(nav.findPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 })).toEqual([]);
      expect(destroyQuery).toHaveBeenCalledTimes(1);
      expect(destroyCrowd).toHaveBeenCalledTimes(1);
      // Recast's destroys leave each query's wrapper and default filter behind, the crowd's own query included.
      const query = destroyQuery.mock.contexts[0] as NavMeshQuery | undefined;
      const crowdQuery = (destroyCrowd.mock.contexts[0] as Crowd | undefined)?.navMeshQuery;
      const leftovers = {
        query: query?.raw,
        queryFilter: query?.defaultFilter.raw,
        crowdQuery: crowdQuery?.raw,
        crowdFilter: crowdQuery?.defaultFilter.raw,
      };
      for (const [name, leftover] of Object.entries(leftovers)) {
        expect(destroyNative.mock.calls.filter(([resource]) => resource === leftover), name).toHaveLength(1);
      }
      nav.importNavMesh(bytes);
      expect(nav.findPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 }).length).toBeGreaterThan(1);
    } finally {
      nav.dispose();
      update.mockRestore();
      destroyQuery.mockRestore();
      destroyCrowd.mockRestore();
      destroyNative.mockRestore();
    }
  });

  it("bakes a static unwalkable box into the solo mesh", async () => {
    const ground = groundPrism();
    const blocker = solidBlockerMesh({
      kind: "box",
      pose: { x: 0, y: M, z: 0 },
      size: { x: 4 * M, y: 2 * M, z: 4 * M },
    });
    const merged = mergeNavBakeMeshes([ground, blocker]);
    const bytes = await generateNavMesh(merged);
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    expect(detours(nav.findPath({ x: -8 * M, y: 0, z: 0 }, { x: 8 * M, y: 0, z: 0 }), { x: 8 * M, z: 0 }, 1.8 * M)).toBe(true);
  });

  it("bakes 2D collision chains as Recast walls on an XY walkable quad", async () => {
    const floor = recastWalkableQuadFromXy({ minX: -8 * M, minY: -8 * M, maxX: 8 * M, maxY: 8 * M });
    const wall = recastWallsFromXyChains(
      [{ points: [{ x: 0, y: -6 * M }, { x: 0, y: 6 * M }], loop: false }],
      2 * M,
    );
    const bytes = await generateNavMesh(mergeNavBakeMeshes([floor, wall]));
    const nav = createNavigationBackend();
    nav.importNavMesh(bytes);
    // Recast Z is world Y: around the end of the wall from y = -6 to 6.
    expect(detours(nav.findPath({ x: -4 * M, y: 0, z: 0 }, { x: 4 * M, y: 0, z: 0 }), { x: 4 * M, z: 0 }, 5.8 * M)).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { generateNavMesh } from "./bake";
import { recastMeshesFromCollider2d, recastWalkableQuadFromXy, recastWallsFromXyChains, staticBlockerBakeParts } from "./blockers";
import { mergeNavBakeMeshes, type NavBakeMeshPart } from "./geometry";
import { navMeshDebugPrimitives } from "./debug-primitives";
import { createNavigationBackend, withNavigation } from "./recast-backend";
import type { NavMeshGenerateSettings, NavPoint } from "./types";

/** The three ways a NavMesh bakes: Generate Solo and Tiled, and Support Dynamic Obstacles. */
const GENERATE = [
  ["Solo", {}],
  ["Tiled", { tiled: true }],
  ["Dynamic", { supportDynamicObstacles: true }],
] as const satisfies ReadonlyArray<readonly [string, NavMeshGenerateSettings]>;

/** A 20 m floor in centimetres, on Recast XZ. */
const FLOOR: NavBakeMeshPart = { positions: [-1000, 0, -1000, 1000, 0, -1000, 1000, 0, 1000, -1000, 0, 1000], indices: [0, 3, 2, 0, 2, 1] };

/** The walkable point nearest to `point` in a bake of `parts`, or null. */
async function nearest(parts: readonly NavBakeMeshPart[], settings: NavMeshGenerateSettings, point: NavPoint): Promise<NavPoint | null> {
  const nav = createNavigationBackend();
  try {
    nav.importNavMesh(await generateNavMesh({ ...mergeNavBakeMeshes(parts), settings }));
    return nav.closestPoint(point);
  } finally {
    nav.dispose();
  }
}

describe.each(GENERATE)("a %s bake", (_name, generate) => {
  it.each([0, 0.5, 0.9])("takes a Detail Sample Distance of %s", async (detailSampleDist) => {
    const point = await nearest([FLOOR], { ...generate, detailSampleDist }, { x: 0, y: 0, z: 0 });
    expect(point).toMatchObject({ x: expect.closeTo(0, 0), z: expect.closeTo(0, 0) });
  });

  it("walks a flat floor at a Walkable Slope Angle of 0", async () => {
    const point = await nearest([FLOOR], { ...generate, walkableSlopeAngle: 0 }, { x: 0, y: 0, z: 0 });
    expect(point).toMatchObject({ x: expect.closeTo(0, 0), z: expect.closeTo(0, 0) });
  });
});

describe("Walkable Slope Angle", () => {
  /** A 6 m ramp rising `degrees` along X, centred 30 m from the floor and out of its query reach. */
  const ramp = (degrees: number): NavBakeMeshPart => {
    const run = 300 * Math.cos((degrees * Math.PI) / 180), rise = 300 * Math.sin((degrees * Math.PI) / 180);
    return { positions: [3000 - run, -rise, -300, 3000 + run, rise, -300, 3000 + run, rise, 300, 3000 - run, -rise, 300], indices: [0, 3, 2, 0, 2, 1] };
  };

  // The steepest walkable slope is walkable itself.
  it.each([[0, 5, false], [30, 30, true], [30, 31, false], [45, 45, true], [45, 46, false]])(
    "%i lets agents on a ramp of %i degrees: %s", async (walkableSlopeAngle, degrees, walkable) => {
      const point = await nearest([FLOOR, ramp(degrees)], { walkableSlopeAngle }, { x: 3000, y: 0, z: 0 });
      expect(point !== null).toBe(walkable);
    });
});

describe("Detail Sample Distance", () => {
  /** A hill: a 20 m floor whose centre stands 1 m high. */
  const hill: NavBakeMeshPart = {
    positions: [-1000, 0, -1000, 1000, 0, -1000, 1000, 0, 1000, -1000, 0, 1000, 0, 100, 0],
    indices: [0, 4, 1, 1, 4, 2, 2, 4, 3, 3, 4, 0],
  };
  const bake = (detailSampleDist: number) => generateNavMesh({ ...mergeNavBakeMeshes([hill]), settings: { detailSampleDist } });

  it("samples no surface detail at 0, and at most one sample a cell above it", async () => {
    const [none, half, one] = await Promise.all([bake(0), bake(0.5), bake(1)]);
    expect(none.byteLength).toBeLessThan(one.byteLength);
    expect(half).toEqual(one);
  });
});

describe.each(GENERATE)("a wall on the 2D plane in a %s bake", (_name, generate) => {
  const floor = recastWalkableQuadFromXy({ minX: -1000, minY: -1000, maxX: 1000, maxY: 1000 });
  const blocker = (kind: "box" | "cylinder") => staticBlockerBakeParts([{
    transform: { position: [0, 0, 0], scale: [6, 6, 1] },
    components: [{ classId: "NavMeshBlockerComponent", properties: { kind } }],
  }], "xy");
  const box = recastMeshesFromCollider2d({ x: 0, y: 0 }, { kind: "box2d", halfExtents: { x: 300, y: 300 } });

  /** The nearest walkable point to the middle of a wall covering `halfX` by `halfZ` lies beside it, on the floor. */
  async function expectOutside(
    walls: readonly NavBakeMeshPart[],
    [halfX, halfZ]: readonly [number, number],
    settings: NavMeshGenerateSettings,
  ): Promise<void> {
    // Asked at the walls' height: an island on top would be the nearest.
    const point = await nearest([floor, ...walls], { plane: "xy", ...generate, ...settings }, { x: 0, y: 200, z: 0 });
    expect(point).not.toBeNull();
    // Cells are 20 wide, so an edge may land a hair inside the wall's side.
    expect(Math.abs(point!.x) > halfX - 1 || Math.abs(point!.z) > halfZ - 1, JSON.stringify(point)).toBe(true);
    expect(point!.y).toBeLessThan(100);
  }

  it.each<[string, readonly NavBakeMeshPart[], readonly [number, number], NavMeshGenerateSettings]>([
    ["Box Collider", box, [300, 300], {}],
    ["Circle Collider", recastMeshesFromCollider2d({ x: 0, y: 0 }, { kind: "circle", radius: 300 }), [200, 200], {}],
    ["Box Blocker", blocker("box"), [300, 300], {}],
    ["Cylinder Blocker", blocker("cylinder"), [200, 200], {}],
    // A Tilemap edge's wall is 80 thick, so its top is wide enough to walk on only for a thin agent.
    ["Tilemap edge", [recastWallsFromXyChains([{ points: [{ x: -800, y: 0 }, { x: 800, y: 0 }], loop: false }], 200)], [800, 40], { walkableRadius: 0 }],
  ])("has no walkable top: %s", (_kind, walls, half, settings) => expectOutside(walls, half, settings));

  it("leaves no walkable strip where walls overlap, however thin the agent", async () => {
    // Twelve 80 thick walls 60 apart: every cell of a wall's side is also another wall's inside.
    const chains = Array.from({ length: 12 }, (_, i) => ({ loop: false, points: [{ x: -900, y: i * 60 - 330 }, { x: 900, y: i * 60 - 330 }] }));
    const walls = recastWallsFromXyChains(chains, 200);
    const bytes = await generateNavMesh({
      ...mergeNavBakeMeshes([floor, walls]), settings: { plane: "xy", ...generate, walkableRadius: 0, cellSize: 7 },
    });
    const heights = await withNavigation(() => navMeshDebugPrimitives(bytes)
      .flatMap((primitive) => primitive.type === "tris" ? primitive.vertices.map((vertex) => vertex[1]) : []));
    expect(heights.length).toBeGreaterThan(0);
    expect(Math.max(...heights)).toBeLessThan(100);
  });

  // Each of these, stored while the NavMesh was on Ground, lets agents through walls or breaks the bake.
  it.each<NavMeshGenerateSettings>([
    { walkableClimb: 200 }, { walkableHeight: 60 }, { cellHeight: 100 }, { walkableSlopeAngle: 0 }, { detailSampleDist: 0 },
  ])("ignores the stored %o", async (stored) => {
    const input = mergeNavBakeMeshes([floor, ...box]);
    const plain = await generateNavMesh({ ...input, settings: { plane: "xy", ...generate } });
    expect(await generateNavMesh({ ...input, settings: { plane: "xy", ...generate, ...stored } })).toEqual(plain);
    await expectOutside(box, [300, 300], stored);
  });

  it("stands in the way: a route goes round it", async () => {
    const nav = createNavigationBackend();
    try {
      nav.importNavMesh(await generateNavMesh({ ...mergeNavBakeMeshes([floor, ...box]), settings: { plane: "xy", ...generate } }));
      expect(nav.plane).toBe("xy");
      const path = nav.findPath({ x: -600, y: 0, z: 0 }, { x: 600, y: 0, z: 0 });
      expect(path.some((point) => Math.abs(point.z) > 300)).toBe(true);
    } finally {
      nav.dispose();
    }
  });
});

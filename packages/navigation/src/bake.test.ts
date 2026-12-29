import { Raw } from "@recast-navigation/core";
import { describe, expect, it } from "vitest";
import { blockerPrisms } from "./blocker-volumes";
import { generateNavMesh } from "./bake";
import { colliderBakePart, recastMeshesFromCollider2d, recastWalkableQuadFromXy, recastWallsFromXyChains, staticBlockerBakeParts, type NavColliderShape } from "./blockers";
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
    // Twelve 80 thick walls 60 apart: every cell of a wall's side is also another wall's inside. The floor spans several
    // tiles, which Tiled and Dynamic bakes read in their own order, a wall before the floor under it.
    const wide = recastWalkableQuadFromXy({ minX: -2000, minY: -2000, maxX: 2000, maxY: 2000 });
    const chains = Array.from({ length: 12 }, (_, i) => ({ loop: false, points: [{ x: -900, y: i * 60 - 330 }, { x: 900, y: i * 60 - 330 }] }));
    const walls = recastWallsFromXyChains(chains, 200);
    const bytes = await generateNavMesh({
      ...mergeNavBakeMeshes([wide, walls]), settings: { plane: "xy", ...generate, walkableRadius: 0, cellSize: 7 },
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

describe("a NavMesh Blocker on Ground", () => {
  type Kind = "box" | "cylinder";
  type Navigation = ReturnType<typeof createNavigationBackend>;
  /** A static blocker of `size` (cm) with its centre at `position`, turned by `rotation`. */
  const blocker = (kind: Kind, position: [number, number, number], size: [number, number, number], rotation?: [number, number, number, number]) =>
    staticBlockerBakeParts([{
      transform: { position, rotation, scale: size.map((length) => length / 100) as [number, number, number] },
      components: [{ classId: "NavMeshBlockerComponent", properties: { kind } }],
    }], "xz");

  /** Heights of the walkable surfaces at most 2.5 m from (0, 0), from under the floor to over every blocker here. */
  function surfacesAtMiddle(nav: Navigation): number[] {
    const heights = new Set<number>();
    for (let y = -200; y <= 800; y += 20) {
      const point = nav.closestPoint({ x: 0, y, z: 0 });
      if (point && Math.hypot(point.x, point.z) < 250) heights.add(Math.round(point.y));
    }
    return [...heights];
  }
  const goesRound = (nav: Navigation) =>
    nav.findPath({ x: -800, y: 0, z: 0 }, { x: 800, y: 0, z: 0 }).some((point) => Math.abs(point.z) > 250);

  async function withBake(settings: NavMeshGenerateSettings, parts: readonly NavBakeMeshPart[], check: (nav: Navigation) => void): Promise<void> {
    const nav = createNavigationBackend();
    try {
      nav.importNavMesh(await generateNavMesh({ ...mergeNavBakeMeshes(parts), settings }));
      check(nav);
    } finally {
      nav.dispose();
    }
  }

  // 6 m wide each: two lower than a cell, a step lower than Walkable Climb, one placed with its centre on the floor, one standing on it, and
  // one with more headroom inside than Walkable Height.
  const spans = [["0 to 5", 2.5, 5], ["0 to 15", 7.5, 15], ["0 to 20", 10, 20], ["-50 to 50", 0, 100], ["0 to 100", 50, 100], ["0 to 600", 300, 600]] as const;
  const shapes = (["box", "cylinder"] as const).flatMap((kind) => spans.map(([span, y, height]) => [kind, span, y, height] as const));

  describe.each(GENERATE)("static, in a %s bake", (_name, generate) => {
    it.each(shapes)("leaves nothing to walk on, in or over a %s from %s", async (kind, _span, y, height) => {
      await withBake(generate, [FLOOR, ...blocker(kind, [0, y, 0], [600, height, 600])], (nav) => {
        expect(surfacesAtMiddle(nav)).toEqual([]);
        expect(goesRound(nav)).toBe(true);
      });
    });

    it.each(["box", "cylinder"] as const)("closes the ground under a %s an agent has no room under, and no other floor", async (kind) => {
      const bridge = { ...FLOOR, positions: Array.from(FLOOR.positions, (value, index) => index % 3 === 1 ? 420 : value) };
      // 50 over the floor, and 350 tall: the bridge at 420 is above it.
      await withBake(generate, [FLOOR, bridge, ...blocker(kind, [0, 225, 0], [600, 350, 600])], (nav) => {
        expect(surfacesAtMiddle(nav)).toEqual([440]);
      });
      // 300 over the floor, an agent of 200 walks under it.
      await withBake(generate, [FLOOR, ...blocker(kind, [0, 350, 0], [600, 100, 600])], (nav) => {
        expect(surfacesAtMiddle(nav)).toEqual([20]);
      });
    });

    // Cell centres lie at 10, 30, 50: neither wall holds one.
    it.each([5, 15])("is a wall %i thick along the grid, between its cell centres", async (thickness) => {
      await withBake(generate, [FLOOR, ...blocker("box", [0, 100, 0], [thickness, 200, 2200])], (nav) => {
        expect(nav.findPath({ x: -700, y: 0, z: 0 }, { x: 700, y: 0, z: 0 })).toEqual([]);
      });
    });

    it.each([
      ["a blocker over the whole floor", [FLOOR, ...blocker("box", [0, 100, 0], [2600, 200, 2600])]],
      ["a floor too steep to walk", [{ ...FLOOR, positions: Array.from(FLOOR.positions, (value, index) => index % 3 === 1 ? FLOOR.positions[index - 1]! * 5 : value) }]],
    ] as Array<[string, NavBakeMeshPart[]]>)("bakes no ground from %s", async (_what, parts) => {
      await withBake(generate, parts, (nav) => {
        expect(nav.closestPoint({ x: 0, y: 0, z: 0 })).toBeNull();
        expect(nav.findPath({ x: -700, y: 0, z: 0 }, { x: 700, y: 0, z: 0 })).toEqual([]);
        const agent = nav.addAgent({ x: 0, y: 0, z: 0 });
        nav.stepCrowd(1 / 60);
        expect(nav.agentOnNavMesh(agent)).toBe(false);
      });
    });

    it.each([0, -7, -13])("leaves a floor one Cell Height over it open, with the lowest geometry at %i", async (lowest) => {
      const at = (height: number, x = 0) => ({ ...FLOOR, positions: Array.from(FLOOR.positions, (value, index) => index % 3 === 1 ? height : index % 3 === 0 ? value + x : value) });
      await withBake(generate, [FLOOR, at(320), at(lowest, 4000), ...blocker("box", [0, 150, 0], [600, 300, 600])], (nav) => {
        const [upper, ...rest] = surfacesAtMiddle(nav);
        expect(rest).toEqual([]);
        expect(upper).toBeGreaterThan(319);
      });
    });

    it("is a wall however thin it is, turned or tilted", async () => {
      const half = Math.PI / 8;
      const yaw: [number, number, number, number] = [0, Math.sin(half), 0, Math.cos(half)];
      // A quarter of a cell thick, across the whole floor on its diagonal.
      await withBake(generate, [FLOOR, ...blocker("box", [0, 100, 0], [5, 200, 3200], yaw)], (nav) => {
        expect(nav.findPath({ x: -700, y: 0, z: 300 }, { x: 700, y: 0, z: -300 })).toEqual([]);
      });
      // A plank leaning 45 degrees: closed where it is less than an agent's height over the floor, open where it is higher.
      const lean: [number, number, number, number] = [0, 0, Math.sin(half), Math.cos(half)];
      await withBake(generate, [FLOOR, ...blocker("box", [0, 400, 0], [1200, 10, 600], lean)], (nav) => {
        const walkable = (x: number) => {
          const point = nav.closestPoint({ x, y: 0, z: 0 });
          return !!point && Math.abs(point.x - x) < 20 && Math.abs(point.z) < 20;
        };
        expect([walkable(-350), walkable(200)]).toEqual([false, true]);
      });
    });
  });

  it.each(shapes)("dynamic, does the same as a %s from %s carved in Play", async (kind, _span, y, height) => {
    await withBake({ supportDynamicObstacles: true }, [FLOOR], (nav) => {
      expect(surfacesAtMiddle(nav)).toEqual([20]);
      expect(nav.addObstacle(kind, { x: 0, y, z: 0 }, { x: 600, y: height, z: 600 })).not.toBe("");
      expect(surfacesAtMiddle(nav)).toEqual([]);
      expect(goesRound(nav)).toBe(true);
    });
  });

  it("dynamic, closes ground with less than Walkable Height of room under it, as a static one does", async () => {
    // Ground lies one cell over the floor's 0, so 220 leaves exactly a Walkable Height of 200.
    const heights = [20, 100, 190, 220, 230, 300];
    for (const settings of [{}, { walkableHeight: 130, cellHeight: 10 }] satisfies NavMeshGenerateSettings[]) {
      const closed = { static: [] as boolean[], box: [] as boolean[], cylinder: [] as boolean[] };
      for (const bottom of heights) {
        await withBake({ ...settings, supportDynamicObstacles: true }, [FLOOR, ...blocker("box", [0, bottom + 50, 0], [600, 100, 600])], (nav) => {
          closed.static.push(surfacesAtMiddle(nav).length === 0);
        });
        for (const kind of ["box", "cylinder"] as const) {
          await withBake({ ...settings, supportDynamicObstacles: true }, [FLOOR], (nav) => {
            nav.addObstacle(kind, { x: 0, y: bottom + 50, z: 0 }, { x: 600, y: 100, z: 600 });
            closed[kind].push(surfacesAtMiddle(nav).length === 0);
          });
        }
      }
      expect(closed.static).toEqual(heights.map((bottom) => bottom < (settings.walkableHeight ?? 200)));
      expect([closed.box, closed.cylinder]).toEqual([closed.static, closed.static]);
    }
  }, 30_000);

  it("leaves Recast as it was after a bake, a failed one too", async () => {
    const parts = [FLOOR, ...blocker("box", [0, 50, 0], [600, 100, 600])];
    await withNavigation(async () => {
      const erode = Raw.Recast.erodeWalkableArea;
      await generateNavMesh(mergeNavBakeMeshes(parts));
      expect(Raw.Recast.erodeWalkableArea).toBe(erode);
      await expect(generateNavMesh({ positions: [], indices: [], blockers: mergeNavBakeMeshes(parts).blockers })).rejects.toThrow("generateNavMesh failed");
      expect(Raw.Recast.erodeWalkableArea).toBe(erode);
    });
  });

  it("fails the bake when Recast never lets it close their ground, instead of baking them as nothing", async () => {
    const input = mergeNavBakeMeshes([FLOOR, ...blocker("box", [0, 50, 0], [600, 100, 600])]);
    await withNavigation(async () => {
      const recast = Raw.Recast;
      const erode = recast.erodeWalkableArea;
      // A Recast whose pipeline no longer goes through the function the bake replaces.
      Object.defineProperty(recast, "erodeWalkableArea", { configurable: true, get: () => erode, set: () => {} });
      try {
        for (const [, generate] of GENERATE) {
          await expect(generateNavMesh({ ...input, settings: generate })).rejects.toThrow("NavMesh Blockers");
          await expect(generateNavMesh({ ...input, blockers: [], settings: generate })).resolves.toBeInstanceOf(Uint8Array);
        }
      } finally {
        Object.defineProperty(recast, "erodeWalkableArea", { configurable: true, writable: true, value: erode });
      }
    });
  });

  it("cuts a large tilted cylinder at fine cells without going over its vertices once per triangle", () => {
    const [{ positions }] = blocker("cylinder", [0, 0, 0], [5000, 5000, 5000], [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)]) as [NavBakeMeshPart];
    const started = performance.now();
    const prisms = blockerPrisms(positions, 20, 2);
    // About ten seconds with every triangle's own copies, a few hundred milliseconds without.
    expect(performance.now() - started).toBeLessThan(3000);
    expect(prisms.length).toBeGreaterThan(3000);
  }, 60_000);
});

describe("a 3D Collider that affects navigation", () => {
  const triangles: NavColliderShape = {
    kind: "mesh",
    // A 6 m table top 1 m up, wound for the Scene as Mesh geometry is.
    positions: [-300, 100, -300, 300, 100, -300, 300, 100, 300, -300, 100, 300], indices: [0, 1, 2, 0, 2, 3],
  };
  const corners = [-300, 300].flatMap((x) => [-50, 50].flatMap((y) => [-300, 300].map((z) => ({ x, y, z }))));
  // Each shape with its centre's height over the floor and the height of its top.
  const colliders: ReadonlyArray<readonly [string, NavColliderShape, number, number]> = [
    ["box", { kind: "box", halfExtents: { x: 300, y: 50, z: 300 } }, 50, 100],
    ["cylinder", { kind: "cylinder", radius: 300, height: 100 }, 50, 100],
    ["sphere", { kind: "sphere", radius: 300 }, 300, 600],
    ["capsule", { kind: "capsule", radius: 300, halfHeight: 50 }, 350, 700],
    ["convex", { kind: "convex", points: corners }, 50, 100],
    ["mesh", triangles, 0, 100],
  ];

  describe.each(GENERATE)("in a %s bake", (_name, generate) => {
    const heightsOver = async (parts: readonly NavBakeMeshPart[]) => {
      const nav = createNavigationBackend();
      try {
        nav.importNavMesh(await generateNavMesh({ ...mergeNavBakeMeshes(parts), settings: generate }));
        const heights = new Set<number>();
        for (let y = 0; y <= 900; y += 20) {
          const point = nav.closestPoint({ x: 0, y, z: 0 });
          if (point && Math.hypot(point.x, point.z) < 100) heights.add(Math.round(point.y));
        }
        return [...heights];
      } finally {
        nav.dispose();
      }
    };
    const placed = (shape: NavColliderShape, y: number) =>
      colliderBakePart({ transform: { position: [0, y, 0] }, components: [] }, undefined, shape, new Map())!;

    // Recast rounds a surface up to the next cell.
    it.each(colliders)("a %s is ground on its top", async (_kind, shape, y, top) => {
      expect(await heightsOver([FLOOR, placed(shape, y)])).toContain(top + 20);
    });

    it("a raised cylinder is hollow ground nowhere: only its top and the floor under it", async () => {
      expect(await heightsOver([FLOOR, placed({ kind: "cylinder", radius: 300, height: 400 }, 500)])).toEqual([20, 720]);
    });
  });
});

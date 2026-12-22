import { afterEach, describe, expect, it } from "vitest";
import { generateNavMesh } from "./bake";
import { mergeNavBakeMeshes, type NavBakeMeshPart } from "./geometry";
import { createNavigationBackend } from "./recast-backend";
import type { NavigationBackend, NavMeshGenerateSettings, NavObstacleKind, NavObstacleRefusal } from "./types";

const floor = (y: number, minX: number, maxX: number, minZ: number, maxZ: number): NavBakeMeshPart => ({
  positions: [minX, y, minZ, maxX, y, minZ, maxX, y, maxZ, minX, y, maxZ], indices: [0, 3, 2, 0, 2, 1],
});

const live: NavigationBackend[] = [];
async function bakeWith(parts: readonly NavBakeMeshPart[], settings: NavMeshGenerateSettings): Promise<NavigationBackend> {
  const nav = createNavigationBackend();
  nav.importNavMesh(await generateNavMesh({ ...mergeNavBakeMeshes(parts), settings: { supportDynamicObstacles: true, ...settings } }));
  live.push(nav);
  return nav;
}
afterEach(() => { for (const nav of live.splice(0)) nav.dispose(); });

type Shape = { kind: NavObstacleKind; x: number; z: number; sizeX: number; sizeZ: number; yaw: number };
const box = (x: number, z: number, sizeX: number, sizeZ: number, yaw = 0): Shape => ({ kind: "box", x, z, sizeX, sizeZ, yaw });
const cylinder = (x: number, z: number, diameter: number): Shape => ({ kind: "cylinder", x, z, sizeX: diameter, sizeZ: diameter, yaw: 0 });
const args = ({ kind, x, z, sizeX, sizeZ, yaw }: Shape, y = 100) => [kind, { x, y, z }, { x: sizeX, y: 200, z: sizeZ }, yaw] as const;

/** How deep `(x, z)` lies inside `shape`; negative outside it. */
function depth(shape: Shape, x: number, z: number): number {
  const dx = x - shape.x, dz = z - shape.z;
  if (shape.kind === "cylinder") return shape.sizeX / 2 - Math.hypot(dx, dz);
  const cos = Math.cos(shape.yaw), sin = Math.sin(shape.yaw);
  return Math.min(shape.sizeX / 2 - Math.abs(dx * cos - dz * sin), shape.sizeZ / 2 - Math.abs(dx * sin + dz * cos));
}

/**
 * Where `nav` differs from a flat floor of 2000 a side with only `shapes` closed, sampled every 37 units. Recast works in
 * cells and straightens a hole's outline, so ground within two cells of an edge may be either.
 */
function misfits(nav: NavigationBackend, shapes: readonly Shape[], cellSize: number): string[] {
  const out: string[] = [];
  for (let x = -950; x <= 950; x += 37) {
    for (let z = -950; z <= 950; z += 37) {
      const inside = Math.max(-Infinity, ...shapes.map((shape) => depth(shape, x, z)));
      if (Math.abs(inside) < 2 * cellSize) continue;
      const point = nav.closestPoint({ x, y: 0, z });
      const open = !!point && Math.hypot(point.x - x, point.z - z) < 1;
      if (open === inside > 0) out.push(`${x},${z} ${open ? "open" : "closed"}`);
    }
  }
  return out;
}

describe("dynamic obstacles over many tiles", () => {
  const strip = (y: number, minZ: number, maxZ: number) => floor(y, -1500, 1500, minZ, maxZ);
  it.each([
    ["a bridge over ground, with hills beside it", [strip(0, -300, 300), strip(240, 310, 1200), strip(240, -1200, -310), strip(400, -300, 300)], 400, 600],
    ["one wide floor", [strip(0, -750, 750)], 0, 1500],
    ["a narrower floor", [strip(0, -200, 200)], 0, 400],
  ] as const)("a gate across %s lets nobody through, wherever it stands", async (_name, ground, y, width) => {
    for (const cellSize of [20, 10]) {
      const nav = await bakeWith(ground, { cellSize });
      const crosses = () => nav.findPath({ x: -1300, y, z: 0 }, { x: 1300, y, z: 0 }).length > 0;
      expect(crosses()).toBe(true);
      const gate = (x: number) => args(box(x, 0, 60, width + 100), y + 100);
      const open: string[] = [];
      for (let x = -900; x < 900; x += 90) {
        const id = nav.addObstacle(...gate(x));
        if (crosses()) open.push(`${cellSize}: at ${x}`);
        expect(nav.moveObstacle(id, ...gate(x + 45))).toBe(true);
        if (crosses()) open.push(`${cellSize}: moved to ${x + 45}`);
        nav.removeObstacle(id);
        if (!crosses()) open.push(`${cellSize}: still closed after ${x}`);
      }
      expect(open).toEqual([]);
    }
  });

  it.each([
    ["a square block", box(-13, 27, 1210, 1190), box(111, -91, 1210, 1190)],
    ["a turned block", box(-13, 27, 1000, 900, 0.5), box(80, 60, 1000, 900, 2)],
    ["a turned gate", box(-13, 27, 1700, 60, 0.6), box(40, -60, 1700, 60, -0.9)],
    ["a cylinder", cylinder(-13, 27, 1390), cylinder(120, -110, 1390)],
  ])("%s closes all of its ground and no more, there, moved and gone", async (_name, first, second) => {
    // At 5 the wide ones cover more tiles than Detour rebuilds in one update.
    for (const cellSize of [20, 10, 5]) {
      const nav = await bakeWith([floor(0, -1000, 1000, -1000, 1000)], { cellSize, walkableRadius: 0 });
      const id = nav.addObstacle(...args(first));
      expect(misfits(nav, [first], cellSize)).toEqual([]);
      expect(nav.moveObstacle(id, ...args(second))).toBe(true);
      expect(misfits(nav, [second], cellSize)).toEqual([]);
      nav.removeObstacle(id);
      expect(misfits(nav, [], cellSize)).toEqual([]);
      expect(nav.moveObstacle(id, ...args(first))).toBe(false);
    }
  });

  it("closes every storey of a tall shaft", async () => {
    const storeys = Array.from({ length: 20 }, (_, index) => index * 300);
    const nav = await bakeWith(storeys.map((y) => floor(y, 0, 1300, 0, 1300)), { walkableRadius: 0 });
    const open = () => storeys.filter((y) => {
      const point = nav.closestPoint({ x: 640, y: y + 20, z: 640 });
      return !!point && Math.hypot(point.x - 640, point.z - 640) < 1 && Math.abs(point.y - y - 20) < 21;
    });
    expect(open()).toEqual(storeys);
    for (const kind of ["box", "cylinder"] as const) {
      const id = nav.addObstacle(kind, { x: 640, y: 3000, z: 640 }, { x: 200, y: 6200, z: 200 });
      expect(open()).toEqual([]);
      nav.removeObstacle(id);
      expect(open()).toEqual(storeys);
    }
  });

  it("takes an obstacle whole or, saying why, not at all", async () => {
    const nav = await bakeWith([floor(0, -1000, 1000, -1000, 1000)], { walkableRadius: 0 });
    const refusals: NavObstacleRefusal[] = [];
    const refused = (reason: NavObstacleRefusal) => { refusals.push(reason); };
    const block = box(0, 0, 1400, 1400);
    const small = (index: number) => args(box(-960 + (index % 32) * 8, -960 + Math.floor(index / 32) * 8, 6, 6));
    const ids: string[] = [];
    for (;;) {
      const id = nav.addObstacle(...small(ids.length), refused);
      if (!id) break;
      ids.push(id);
    }
    // One place each.
    expect([ids.length, refusals]).toEqual([1024, ["full"]]);
    // The block needs several places. With one free it closes nothing, not a part of its ground.
    nav.removeObstacle(ids.pop()!);
    const middle = () => nav.closestPoint({ x: 0, y: 0, z: 0 });
    expect(nav.addObstacle(...args(block), refused)).toBe("");
    expect(refusals).toEqual(["full", "full"]);
    expect(middle()).toMatchObject({ x: 0, z: 0 });
    // On a full mesh a move may use the places the obstacle itself had; one that needs more takes it away.
    ids.push(nav.addObstacle(...small(ids.length), refused));
    expect(nav.moveObstacle(ids[0]!, ...args(box(500, 500, 200, 200)), refused)).toBe(true);
    expect(nav.moveObstacle(ids[1]!, ...args(block), refused)).toBe(false);
    expect(refusals).toEqual(["full", "full", "full"]);
    expect(nav.moveObstacle(ids[1]!, ...small(1), refused)).toBe(false);
    for (const id of ids) nav.removeObstacle(id);
    // Every place is free again, whichever pieces held them.
    for (let round = 0; round < 200; round++) nav.removeObstacle(nav.addObstacle(...args(block), refused));
    expect(nav.addObstacle(...args(block), refused)).not.toBe("");
    expect(misfits(nav, [block], 20)).toEqual([]);
    expect(refusals).toHaveLength(3);
  });

  it("closes the ground an obstacle far larger than the mesh covers, up to its edge, in a few pieces", async () => {
    const nav = await bakeWith([floor(0, -1000, 1000, -1000, 1000)], { walkableRadius: 0 });
    const free = nav.freeObstaclePlaces();
    for (const size of [1e5, 1e7, 1e300]) {
      for (const kind of ["box", "cylinder"] as const) {
        const over = nav.addObstacle(kind, { x: 300, y: 0, z: 0 }, { x: size, y: size, z: size });
        expect(nav.closestPoint({ x: 0, y: 0, z: 0 })).toBeNull();
        expect(free - nav.freeObstaclePlaces()).toBeLessThan(40);
        nav.removeObstacle(over);
        if (size > 1e9) continue;
        // Its edge runs through the middle of the floor, which is all but straight there.
        const half = nav.addObstacle(kind, { x: -size / 2, y: 0, z: 0 }, { x: size, y: 200, z: size });
        const bulge = kind === "cylinder" ? (z: number) => size / 2 - Math.sqrt((size / 2) ** 2 - z * z) : () => 0;
        for (const z of [-900, -450, 0, 450, 900]) {
          for (const [x, open] of [[-900, false], [-60, false], [60, true], [900, true]] as const) {
            const at = { x: x - bulge(z), y: 0, z };
            const point = nav.closestPoint(at);
            expect([kind, size, x, z, !!point && Math.hypot(point.x - at.x, point.z - z) < 1]).toEqual([kind, size, x, z, open]);
          }
        }
        expect(free - nav.freeObstaclePlaces()).toBeLessThan(40);
        nav.removeObstacle(half);
      }
    }
    expect(nav.closestPoint({ x: 0, y: 0, z: 0 })).toMatchObject({ x: 0, z: 0 });
  });

  it("refuses an obstacle without a place or a size, and lets one shrink to nothing", async () => {
    const nav = await bakeWith([floor(0, -500, 500, -500, 500)], {});
    const reasons: NavObstacleRefusal[] = [];
    const refused = (reason: NavObstacleRefusal) => { reasons.push(reason); };
    const at = { x: 0, y: 100, z: 0 }, size = { x: 200, y: 200, z: 200 };
    for (const [place, extent] of [[{ ...at, x: Number.NaN }, size], [at, { ...size, x: 0 }], [at, { ...size, y: 0 }], [at, { ...size, z: Infinity }]] as const) {
      expect(nav.addObstacle("box", place, extent, 0, refused)).toBe("");
    }
    expect(nav.addObstacle("cylinder", at, { x: 0, y: 200, z: 0 }, 0, refused)).toBe("");
    expect(reasons).toEqual(Array(5).fill("size"));
    const id = nav.addObstacle("cylinder", at, { ...size, x: 0 }, 0, refused);
    expect(id).not.toBe("");
    expect(nav.moveObstacle(id, "box", at, { ...size, x: 0 }, 0, refused)).toBe(false);
    expect(reasons).toHaveLength(6);
    expect(nav.closestPoint({ x: 0, y: 0, z: 0 })).toMatchObject({ x: 0, z: 0 });
    expect(nav.freeObstaclePlaces()).toBe(1024);
  });

  it("says why a mesh takes no obstacle: a bake without them, or more ground at one height than Detour keeps", async () => {
    const reasons: NavObstacleRefusal[] = [];
    const solo = await bakeWith([floor(0, -500, 500, -500, 500)], { supportDynamicObstacles: false });
    expect(solo.addObstacle(...args(box(0, 0, 200, 200)), (reason) => { reasons.push(reason); })).toBe("");
    // Nine ramps in one tile, 60 apart: each climbs past all others, and an agent of 15 walks between them.
    const ramps = Array.from({ length: 9 }, (_, index): NavBakeMeshPart => ({
      positions: [0, index * 60, 0, 620, index * 60 + 620, 0, 620, index * 60 + 620, 620, 0, index * 60, 620], indices: [0, 3, 2, 0, 2, 1],
    }));
    const steep = await bakeWith(ramps, { cellHeight: 5, walkableHeight: 15, walkableRadius: 0 });
    const middle = () => steep.closestPoint({ x: 310, y: 550, z: 310 });
    const before = middle()!;
    expect(Math.hypot(before.x - 310, before.y - 550, before.z - 310)).toBeLessThan(20);
    expect(steep.addObstacle("box", { x: 310, y: 550, z: 310 }, { x: 600, y: 200, z: 600 }, 0, (reason) => { reasons.push(reason); })).toBe("");
    expect(middle()).toEqual(before);
    expect(reasons).toEqual(["no-tile-cache", "layers"]);
  });

  it("lets pass on the X/Y plane, which has nothing overhead, what an obstacle above the ground closes on the X/Z one", async () => {
    const open: Record<string, boolean> = {};
    for (const plane of ["xz", "xy"] as const) {
      const nav = await bakeWith([floor(0, -500, 500, -500, 500)], { plane });
      nav.addObstacle("box", { x: 0, y: 150, z: 0 }, { x: 400, y: 100, z: 400 });
      const point = nav.closestPoint({ x: 0, y: 0, z: 0 })!;
      open[plane] = Math.hypot(point.x, point.z) < 1;
    }
    expect(open).toEqual({ xz: false, xy: true });
  });

  it("rebuilds nothing for a move that closes the same cells", async () => {
    const nav = await bakeWith([floor(0, -1000, 1000, -1000, 1000)], {});
    const id = nav.addObstacle(...args(box(10, 10, 900, 60)));
    const revision = nav.navMeshRevision();
    expect(nav.moveObstacle(id, ...args(box(12, 12, 900, 60)))).toBe(true);
    expect(nav.navMeshRevision()).toBe(revision);
    expect(nav.moveObstacle(id, ...args(box(12, 42, 900, 60)))).toBe(true);
    expect(nav.navMeshRevision()).not.toBe(revision);
  });
});

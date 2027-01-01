import { Raw } from "@recast-navigation/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { coarseTriangles, MODEL_CHUNK, type NavTriangles } from "./coarse-triangles";
import { DynamicNavMesh } from "./dynamic-navmesh";
import { createNavigationBackend, initNavigation } from "./recast-backend";
import { navMeshRecastConfig } from "./recast-config";
import { NavTileBuilder, tileBorderCells } from "./tile-builder";
import { NavTileInput } from "./tile-input";
import { largestScale, NavMeshSource, NavTriangleIndex } from "./tile-model";
import { DEFAULT_NAV_MESH_SETTINGS } from "./types";

const even = (reach: number) => [reach, reach, reach] as const;
type Point = readonly [number, number, number];
const config = navMeshRecastConfig(DEFAULT_NAV_MESH_SETTINGS), CELL = config.cs, CELLS = 48;
const finish = <T>(steps: Generator<void, T, unknown>): T => { for (;;) { const step = steps.next(); if (step.done) return step.value; } };

/** Builds dense Models out of parallelograms, `fine` wide at most, each facing `u` x `v`. */
class Shape {
  readonly positions: number[] = [];
  readonly indices: number[] = [];
  constructor(private readonly fine: number, private readonly bend: (point: Point) => Point = (point) => point) {}
  sheet(o: Point, u: Point, v: Point, hole: (s: number, t: number) => boolean = () => false): this {
    const columns = Math.max(1, Math.ceil(Math.hypot(...u) / this.fine)), rows = Math.max(1, Math.ceil(Math.hypot(...v) / this.fine)), base = this.positions.length / 3;
    for (let r = 0; r <= rows; r++) for (let c = 0; c <= columns; c++) {
      const s = c / columns, t = r / rows;
      this.positions.push(...this.bend([o[0] + u[0] * s + v[0] * t, o[1] + u[1] * s + v[1] * t, o[2] + u[2] * s + v[2] * t]));
    }
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
      if (hole((c + 0.5) / columns, (r + 0.5) / rows)) continue;
      const a = base + r * (columns + 1) + c, b = a + 1, d = a + columns + 1;
      this.indices.push(a, b, d, b, d + 1, d);
    }
    return this;
  }
  box([x, y, z]: Point, [w, h, d]: Point): this {
    return this.sheet([x, y + h, z], [0, 0, d], [w, 0, 0]).sheet([x, y, z], [w, 0, 0], [0, 0, d])
      .sheet([x, y, z], [0, h, 0], [w, 0, 0]).sheet([x, y, z + d], [w, 0, 0], [0, h, 0])
      .sheet([x, y, z], [0, 0, d], [0, h, 0]).sheet([x + w, y, z], [0, h, 0], [0, 0, d]);
  }
  get mesh(): NavTriangles { return { positions: new Float32Array(this.positions), indices: new Uint32Array(this.indices), normals: null }; }
}

const floor = (fine: number, bend?: (point: Point) => Point, hole?: (s: number, t: number) => boolean) => new Shape(fine, bend).sheet([-380, 0, -380], [0, 0, 760], [760, 0, 0], hole);
const MODELS: Record<string, () => Shape> = {
  "a thin railing on a floor": () => {
    const shape = floor(4);
    for (let x = -300; x <= 300; x += 100) shape.box([x, 0, 20], [2, 100, 2]);
    return shape.box([-300, 98, 20], [602, 3, 2]).box([-300, 50, 20], [602, 2, 2]);
  },
  "a stair": () => {
    const shape = floor(4);
    for (let step = 0; step < 12; step++) shape.box([-150, 0, -250 + step * 28], [300, (step + 1) * 18, 28]);
    return shape;
  },
  "a thin wall with a doorway": () => floor(4).box([-300, 0, 0], [220, 260, 6]).box([80, 0, 0], [220, 260, 6]).box([-80, 220, 0], [160, 40, 6]),
  "an arch": () => {
    const shape = floor(4).box([-300, 0, -60], [150, 320, 120]).box([150, 0, -60], [150, 320, 120]);
    for (let n = 0; n < 16; n++) {
      const [c0, s0, c1, s1] = [Math.cos(n * Math.PI / 16), Math.sin(n * Math.PI / 16), Math.cos((n + 1) * Math.PI / 16), Math.sin((n + 1) * Math.PI / 16)];
      // Its underside looks down, its top up.
      shape.sheet([150 * c0, 130 + 150 * s0, -60], [150 * (c1 - c0), 150 * (s1 - s0), 0], [0, 0, 120]).sheet([170 * c0, 130 + 170 * s0, -60], [0, 0, 120], [170 * (c1 - c0), 170 * (s1 - s0), 0]);
    }
    return shape;
  },
  "a slope agents can just walk": () => new Shape(4).sheet([-300, 0, -300], [0, 600 * Math.tan((config.walkableSlopeAngle - 2) * Math.PI / 180), 600], [600, 0, 0]),
  "a slope just too steep for them": () => new Shape(4).sheet([-300, 0, -300], [0, 600 * Math.tan((config.walkableSlopeAngle + 2) * Math.PI / 180), 600], [600, 0, 0]),
  "a floor with holes": () => floor(4, undefined, (s, t) => Math.hypot((s * 6) % 1 - 0.5, (t * 6) % 1 - 0.5) < 0.3),
  "a rock field": () => floor(3, ([x, , z]) => [x, 60 * Math.sin(x / 55) * Math.cos(z / 70) + 15 * Math.sin(x / 17 + z / 23), z]),
  "a sheet for a ceiling over a floor": () => new Shape(3, ([x, y, z]) => [x, y + 6 * Math.sin(x / 40), z]).sheet([-300, 150, -300], [300, 0, 0], [0, 0, 600]).sheet([-350, 0, -350], [0, 0, 700], [700, 0, 0]),
};

let solidCells: (solid: InstanceType<typeof Raw.Module.rcHeightfield>) => void = () => {};
let keepRecast: ReturnType<typeof createNavigationBackend>;
let capture: (open: InstanceType<typeof Raw.Module.rcCompactHeightfield>) => void = () => {};
beforeAll(async () => {
  await initNavigation();
  // The last backend that lets go unloads Recast.
  keepRecast = createNavigationBackend();
  keepRecast.openTiles({ plane: "xz", start: 0, side: 640, maxTiles: 4, maxPolys: 64, walkableHeight: 200 });
  // Where agents can stand is known right before their radius is taken off.
  const recast = Raw.Recast, erode = recast.erodeWalkableArea, low = recast.filterLowHangingWalkableObstacles;
  vi.spyOn(recast, "filterLowHangingWalkableObstacles").mockImplementation((...args) => { solidCells(args[2]); return low.apply(recast, args); });
  vi.spyOn(recast, "erodeWalkableArea").mockImplementation((...args) => { capture(args[2]); const done = erode.apply(recast, args); capture(args[2]); return done; });
});
afterAll(() => { vi.restoreAllMocks(); keepRecast.dispose(); });

/** Every walkable cell of the tile as x, z and height in cells: before and after the agents' radius is taken off. */
function cellsOf(mesh: NavTriangles, world: number[], local: number[]): { drawn: number[][]; raw: number[][]; eroded: number[][] } {
  const source = new NavMeshSource(finish(NavTriangleIndex.make(mesh)), world, local), input = new NavTileInput(), builder = new NavTileBuilder(config, -CELLS * CELL / 2, CELLS, 512);
  const reach = (CELLS / 2 + tileBorderCells(config)) * CELL, found: number[][][] = [];
  input.walkable = Math.cos(config.walkableSlopeAngle * Math.PI / 180);
  source.write(input, -reach, -reach, reach, reach);
  const drawn: number[][] = [], pointerOf = (span: object) => (Raw.Module as unknown as { getPointer(value: object): number }).getPointer(span);
  solidCells = (solid) => {
    for (let z = 0; z < solid.height; z++) for (let x = 0; x < solid.width; x++) {
      for (let span = solid.get_spans(z * solid.width + x); span && pointerOf(span) !== 0; span = span.next) if (span.area !== 0) drawn.push([x, z, span.smin, span.smax]);
    }
  };
  capture = (open) => {
    const cells: number[][] = [];
    for (let z = 0; z < open.height; z++) for (let x = 0; x < open.width; x++) {
      const cell = open.get_cells(z * open.width + x);
      for (let span = cell.index; span < cell.index + cell.count; span++) if (open.get_areas(span) !== 0) cells.push([x, z, open.get_spans(span).y]);
    }
    found.push(cells);
  };
  const built = builder.build(input, 0, 0, -400, 1200);
  capture = () => {};
  if (built && built !== "polygons") Raw.destroy(built);
  builder.dispose();
  return { drawn, raw: found[0]!, eroded: found[1]! };
}

/** Cells of `from` with none of `of` within one cell to each side and one up or down. */
const alone = (from: number[][], of: number[][]): number[][] => {
  const known = new Set(of.map((cell) => cell.join()));
  return from.filter(([x, z, y]) => {
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) if (known.has([x! + dx, z! + dz, y! + dy].join())) return false;
    return true;
  });
};

/** Walkable surface of `from` whose top in its cell lies farther than one cell from all that `of` has in the cells around it. */
const apart = (from: number[][], of: number[][]): number[][] => {
  const columns = new Map<string, number[][]>();
  for (const cell of of) { const key = `${cell[0]},${cell[1]}`, list = columns.get(key); if (list) list.push(cell); else columns.set(key, [cell]); }
  return from.filter(([x, z, , top]) => {
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const [, , low, high] of columns.get(`${x! + dx},${z! + dz}`) ?? []) if (top! >= low! - 1 && top! <= high! + 1) return false;
    return true;
  });
};

/** Turned about Y by `angle`, mirrored in X or not, and scaled; with its inverse. */
function placed(angle: number, scale: number, mirror: boolean): { world: number[]; local: number[] } {
  const c = Math.cos(angle), s = Math.sin(angle), sx = mirror ? -scale : scale;
  return { world: [c * sx, 0, -s * sx, 0, scale, 0, s * scale, 0, c * scale, 7, 3, -11],
    local: (() => { const l = [c / sx, 0, s / scale, 0, 1 / scale, 0, -s / sx, 0, c / scale]; return [...l, ...[0, 1, 2].map((axis) => -(7 * l[axis]! + 3 * l[3 + axis]! - 11 * l[6 + axis]!))]; })() };
}

const both = (a: number[][], b: number[][]): number => alone(a, b).length + alone(b, a).length;
const PLACINGS = Array.from({ length: 8 }, (_, n) => placed(n * 0.37, [1, 0.5, 1.9, 0.8][n % 4]!, n % 3 === 1));

describe("coarseTriangles", () => {
  it.each(Object.keys(MODELS))("gives %s the walkable surface of all its triangles, within one cell", (name) => {
    const mesh = MODELS[name]!().mesh;
    let cells = 0;
    const far: number[][] = [];
    const off = { copy: 0, moved: 0 };
    for (const { world, local } of PLACINGS) {
      const copy = finish(coarseTriangles(mesh, even(CELL / largestScale(world))));
      expect(copy).not.toBeNull();
      expect(copy!.indices.length).toBeLessThan(mesh.indices.length * 0.6);
      const full = cellsOf(mesh, world, local), coarse = cellsOf(copy!, world, local);
      // All its triangles half a cell farther on: what Recast itself makes of a Model that is not exactly on its cells.
      const aside = world.map((value, n) => n > 8 ? value + CELL / 2 : value), back = local.map((value, n) => n > 8 ? value - CELL / 2 * (local[n - 9]! + local[n - 6]! + local[n - 3]!) : value);
      const moved = cellsOf(mesh, aside, back);
      cells += full.drawn.length;
      far.push(...apart(full.drawn, coarse.drawn), ...apart(coarse.drawn, full.drawn));
      off.copy += both(full.eroded, coarse.eroded);
      off.moved += both(full.eroded, moved.eroded);
    }
    if (name.includes("too steep")) expect(cells).toBe(0);
    else expect(cells).toBeGreaterThan(5000);
    // Right at the steepest slope agents walk, one triangle may decide for its neighbours.
    expect(far.length, JSON.stringify(far)).toBeLessThanOrEqual(name === "an arch" ? cells / 10_000 : 0);
    // Recast then looks at each cell's neighbours and takes off the agents' radius, which widens a difference of one cell.
    expect(off.copy).toBeLessThanOrEqual(Math.max(off.moved, 10));
  });

  /** Whether an agent gets from one end of the floor to the other (or up to `height`), over all triangles and over the copy. */
  const crossings = (shape: Shape, height = 0): boolean[] => [shape.mesh, finish(coarseTriangles(shape.mesh, even(CELL)))!].map((mesh) => {
    const nav = createNavigationBackend(), ground = new DynamicNavMesh(nav, {}, () => {}), still = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    ground.add(new NavMeshSource(finish(NavTriangleIndex.make(mesh)), still, still));
    ground.build(Infinity);
    const to = { x: 0, y: height, z: 280 }, end = nav.findPath({ x: 0, y: 0, z: -300 }, to).at(-1);
    ground.dispose();
    nav.dispose();
    return !!end && Math.hypot(end.x - to.x, end.z - to.z) < 40 && Math.abs(end.y - height) < 40;
  });
  const railing = floor(4).box([-380, 98, 20], [760, 3, 2]).box([-380, 50, 20], [760, 2, 2]);
  for (let x = -380; x <= 380; x += 95) railing.box([x, 0, 20], [2, 100, 2]);
  const wall = (gap: number) => floor(4).box([-380, 0, 0], [380 - gap / 2, 260, 6]).box([gap / 2, 0, 0], [380 - gap / 2, 260, 6]);

  it("opens and closes no way: a doorway, an arch, a wall, a railing, a low and a high ledge, a stair", () => {
    const ledge = (height: number) => new Shape(4).sheet([-380, 0, -380], [0, 0, 380], [760, 0, 0]).sheet([-380, 0, 0], [0, height, 0], [760, 0, 0]).sheet([-380, height, 0], [0, 0, 380], [760, 0, 0]);
    const stair = new Shape(4).sheet([-380, 0, -380], [0, 0, 180], [760, 0, 0]);
    for (let step = 0; step < 12; step++) stair.box([-380, 0, -200 + step * 28], [760, (step + 1) * 18, 28]);
    stair.sheet([-380, 216, 136], [0, 0, 240], [760, 0, 0]);
    expect({
      doorway: crossings(wall(170)), slit: crossings(wall(80)), arch: crossings(MODELS["an arch"]!()), wall: crossings(wall(0)), railing: crossings(railing), low: crossings(ledge(25), 25), high: crossings(ledge(65), 65), stair: crossings(stair, 216),
    }).toEqual({ doorway: [true, true], slit: [false, false], arch: [true, true], wall: [false, false], railing: [false, false], low: [true, true], high: [false, false], stair: [true, true] });
  });

  it("keeps the corners of every triangle within reach of where they were, and the slope each had", () => {
    const mesh = MODELS["a rock field"]!().mesh, copy = finish(coarseTriangles(mesh, even(CELL)))!, cubes = new Map<string, number[][]>(), side = CELL / Math.sqrt(3);
    const at = ({ positions }: NavTriangles, vertex: number) => [...positions.subarray(vertex * 3, vertex * 3 + 3)];
    for (const vertex of mesh.indices) { const point = at(mesh, vertex), key = point.map((value) => Math.floor(value / side)).join(); (cubes.get(key) ?? cubes.set(key, []).get(key)!).push(point); }
    expect(copy.positions.length / 3).toBe(cubes.size);
    for (const vertex of copy.indices) {
      const point = at(copy, vertex), from = cubes.get(point.map((value) => Math.floor(value / side)).join());
      expect(from && Math.max(...from.map((other) => Math.hypot(...other.map((value, axis) => value - point[axis]!)))) <= CELL).toBe(true);
    }
    expect(copy.normals).toHaveLength(copy.indices.length);
  });

  it("follows a scale that is not even along each axis, and stays within one cell there", () => {
    for (const name of ["a rock field", "a stair", "an arch"]) {
      const mesh = MODELS[name]!().mesh, [sx, sy, sz] = [0.4, 1, 0.7], c = Math.cos(0.6), s = Math.sin(0.6);
      const world = [c * sx!, 0, -s * sx!, 0, sy!, 0, s * sz!, 0, c * sz!, 7, 3, -11], inverse = [c / sx!, 0, s / sz!, 0, 1 / sy!, 0, -s / sx!, 0, c / sz!];
      const local = [...inverse, ...[0, 1, 2].map((axis) => -(7 * inverse[axis]! + 3 * inverse[3 + axis]! - 11 * inverse[6 + axis]!))];
      const copy = finish(coarseTriangles(mesh, [CELL / sx!, CELL / sy!, CELL / sz!]))!, full = cellsOf(mesh, world, local), coarse = cellsOf(copy, world, local);
      expect(copy.indices.length, name).toBeLessThan(finish(coarseTriangles(mesh, even(CELL)))!.indices.length * 0.7);
      expect(full.drawn.length).toBeGreaterThan(300);
      expect([...apart(full.drawn, coarse.drawn), ...apart(coarse.drawn, full.drawn)].length, name).toBeLessThanOrEqual(name === "an arch" ? 1 : 0);
    }
  });

  it("is as large as the surface in cells, not as the file", () => {
    const sizes = [2, 4].map((fine) => finish(coarseTriangles(new Shape(fine, ([x, , z]) => [x, 75 * Math.cos(x / 130) * Math.cos(z / 130), z]).sheet([-200, 0, -200], [0, 0, 400], [400, 0, 0]).mesh, even(40)))!.indices.length / 3);
    for (const size of sizes) expect(size).toBeLessThan(1000);
  });

  it("passes a Model on that is coarse already, and works in steps however large it is", () => {
    expect(finish(coarseTriangles(floor(40).mesh, even(CELL)))).toBeNull();
    const mesh = floor(2).mesh, triangles = mesh.indices.length / 3;
    let steps = 0;
    for (const making = coarseTriangles(mesh, even(CELL)); !making.next().done;) steps++;
    // Three corners each, then two looks at each triangle.
    expect(steps).toBeGreaterThanOrEqual(Math.floor(triangles * 5 / MODEL_CHUNK) - 2);
  });
});

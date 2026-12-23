/** Triangle lists whose triangles know what they touch, and the separate solids in them. */
import { convexHullMesh, type HullVec3 } from "./convex-hull";
import type { GltfTriangles } from "./glb-geometry";

/** A triangle list in which triangles that meet name the same point. */
export interface TriangleSurface {
  points: HullVec3[];
  /** Three points for each triangle. */
  indices: number[];
}

function sub(a: HullVec3, b: HullVec3): HullVec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross(a: HullVec3, b: HullVec3): HullVec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

function dot(a: HullVec3, b: HullVec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function length(a: HullVec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

/**
 * The triangles of a glTF file with one point for every place: a file repeats a point wherever its surface has a seam.
 * Triangles that name a point twice, or one the file does not have, are left out.
 */
export function weldTriangles({ positions, indices }: GltfTriangles): TriangleSurface {
  const places = new Map<string, number>();
  const points: HullVec3[] = [];
  const placeOf = (vertex: number): number => {
    const [x, y, z] = [positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]];
    if (x === undefined || y === undefined || z === undefined || !Number.isFinite(x + y + z)) return -1;
    const key = `${x},${y},${z}`;
    const known = places.get(key);
    if (known !== undefined) return known;
    places.set(key, points.length);
    return points.push({ x, y, z }) - 1;
  };
  const welded: number[] = [];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = placeOf(indices[i]!), b = placeOf(indices[i + 1]!), c = placeOf(indices[i + 2]!);
    if (Math.min(a, b, c) >= 0 && a !== b && b !== c && c !== a) welded.push(a, b, c);
  }
  return { points, indices: welded };
}

/** Some triangles of a surface, by number, with only the points they use. */
function pickTriangles({ points, indices }: TriangleSurface, triangles: Iterable<number>): TriangleSurface {
  const places = new Map<number, number>();
  const picked: TriangleSurface = { points: [], indices: [] };
  for (const triangle of triangles) {
    for (let corner = 0; corner < 3; corner++) {
      const point = indices[triangle * 3 + corner]!;
      let place = places.get(point);
      if (place === undefined) places.set(point, (place = picked.points.push(points[point]!) - 1));
      picked.indices.push(place);
    }
  }
  return picked;
}

/** How far some points reach, from the first of them. */
export function reachOf(points: readonly HullVec3[]): number {
  return points.reduce((far, point) => Math.max(far, length(sub(point, points[0]!))), 0);
}

/**
 * The triangles of a surface that are not thinner than `share` of its size. By default those a physics engine can
 * collide with: single precision would flatten a thinner one, and an engine refuses a triangle without an area.
 */
export function sturdyTriangles(surface: TriangleSurface, share = 1e-6): TriangleSurface {
  const { points, indices } = surface;
  const least = reachOf(points) * share;
  const sturdy: number[] = [];
  for (let triangle = 0; triangle * 3 < indices.length; triangle++) {
    const [a, b, c] = [0, 1, 2].map((corner) => points[indices[triangle * 3 + corner]!]!) as [HullVec3, HullVec3, HullVec3];
    const along = sub(b, a), across = sub(c, a);
    const longest = Math.max(length(along), length(across), length(sub(c, b)));
    if (length(cross(along, across)) > longest * least) sturdy.push(triangle);
  }
  return pickTriangles(surface, sturdy);
}

/** Measures how deep points lie below the surface of the convex hull around `corners`; it is negative for one outside. */
export function depthInHull(corners: readonly HullVec3[]): (point: HullVec3) => number {
  const hull = convexHullMesh(corners);
  // The direction a sliver faces is mostly rounding.
  const { points, indices } = sturdyTriangles({ points: hull.vertices, indices: hull.indices }, 1e-3);
  const planes = Array.from({ length: indices.length / 3 }, (_, triangle) => {
    const [a, b, c] = [0, 1, 2].map((corner) => points[indices[triangle * 3 + corner]!]!) as [HullVec3, HullVec3, HullVec3];
    const facing = cross(sub(b, a), sub(c, a));
    const size = length(facing);
    return { facing, size, height: dot(facing, a) };
  });
  return (point) => planes.reduce((least, { facing, size, height }) => Math.min(least, (height - dot(facing, point)) / size), Infinity);
}

/** The middle of each triangle of a surface. */
export function triangleMiddles({ points, indices }: TriangleSurface): HullVec3[] {
  return Array.from({ length: indices.length / 3 }, (_, triangle) => {
    const corners = [0, 1, 2].map((corner) => points[indices[triangle * 3 + corner]!]!);
    const middle = (axis: "x" | "y" | "z") => corners.reduce((sum, corner) => sum + corner[axis], 0) / 3;
    return { x: middle("x"), y: middle("y"), z: middle("z") };
  });
}

/** Numbers that belong together (union-find). */
class Groups {
  private readonly parents: number[];

  constructor(count: number) {
    this.parents = Array.from({ length: count }, (_, index) => index);
  }

  root(index: number): number {
    const { parents } = this;
    while (parents[index] !== index) index = parents[index] = parents[parents[index]!]!;
    return index;
  }

  join(a: number, b: number): void {
    this.parents[this.root(b)] = this.root(a);
  }
}

/** One side of a triangle. It runs `forward` along its edge when it goes from the lower point number to the higher. */
interface Side {
  triangle: number;
  forward: boolean;
}

/** The most triangles paired around one edge: with more, it is not solids that meet there. */
const MAX_SIDES_AROUND_EDGE = 64;
/** Triangles closer than this around an edge, in radians, lie on each other. */
const SAME_ANGLE = 1e-3;

/**
 * Which triangles continue each other across the edge `low`–`high`, where solids touch: each solid fills the space from
 * one triangle to the next one around the edge. Triangles that `groups` has joined already go together first, so where
 * two solids have a whole side in common, each of its two walls stays with the solid it was given to.
 */
function partnersAcross(
  { points, indices }: TriangleSurface,
  low: number,
  high: number,
  sides: readonly Side[],
  groups: Groups,
): Array<[number, number]> {
  if (sides.length > MAX_SIDES_AROUND_EDGE) return [];
  const axis = sub(points[high]!, points[low]!);
  // Two directions across the edge, from which angles grow around the axis.
  const steep = Math.abs(axis.x) > Math.abs(axis.y) ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const right = cross(axis, steep), up = cross(axis, right);
  const [rightLength, upLength] = [length(right), length(up)];
  const angles = sides.map(({ triangle }) => {
    const tip = [0, 1, 2].map((corner) => indices[triangle * 3 + corner]!).find((point) => point !== low && point !== high)!;
    const out = sub(points[tip]!, points[low]!);
    return Math.atan2(dot(out, up) / upLength, dot(out, right) / rightLength);
  });
  // Triangles face out of their solid, so its inside begins at a side that runs backward and ends at one that runs
  // forward.
  const pairs: Array<{ begin: number; end: number; related: boolean; way: number }> = [];
  for (const [i, begin] of sides.entries()) {
    if (begin.forward) continue;
    for (const [j, end] of sides.entries()) {
      if (!end.forward || end.triangle === begin.triangle) continue;
      const turn = 2 * Math.PI;
      const way = (((angles[j]! - angles[i]!) % turn) + turn) % turn;
      pairs.push({
        begin: begin.triangle,
        end: end.triangle,
        related: groups.root(begin.triangle) === groups.root(end.triangle),
        // Two triangles in one place are the walls of neighbours, not of a solid without a thickness.
        way: way < SAME_ANGLE ? way + turn : way,
      });
    }
  }
  pairs.sort((a, b) => Number(b.related) - Number(a.related) || a.way - b.way);
  const taken = new Set<number>();
  const partners: Array<[number, number]> = [];
  for (const { begin, end } of pairs) {
    if (taken.has(begin) || taken.has(end)) continue;
    taken.add(begin).add(end);
    partners.push([begin, end]);
  }
  return partners;
}

/**
 * The separate solids of a surface, in the order of their first triangles. Solids side by side share points and edges,
 * and still they are two: one that is closed all around never belongs to what it touches. Pieces with a hole are
 * connected wherever they share a point.
 */
export function separateSolids(surface: TriangleSurface): TriangleSurface[] {
  const { points, indices } = surface;
  const count = indices.length / 3;
  const edges = new Map<number, Side[]>();
  for (let triangle = 0; triangle < count; triangle++) {
    for (let corner = 0; corner < 3; corner++) {
      const from = indices[triangle * 3 + corner]!, to = indices[triangle * 3 + ((corner + 1) % 3)]!;
      const edge = Math.min(from, to) * points.length + Math.max(from, to);
      const side = { triangle, forward: from < to };
      const sides = edges.get(edge);
      if (sides) sides.push(side);
      else edges.set(edge, [side]);
    }
  }

  const groups = new Groups(count);
  /** The sides of each triangle that no other one continues. */
  const loose = new Array<number>(count).fill(3);
  const join = (a: number, b: number) => {
    groups.join(a, b);
    loose[a]! -= 1;
    loose[b]! -= 1;
  };
  // Where only two triangles meet there is no doubt, and what that shows helps with the others.
  for (const sides of edges.values()) if (sides.length === 2) join(sides[0]!.triangle, sides[1]!.triangle);
  for (const [edge, sides] of edges) {
    if (sides.length < 3) continue;
    const low = Math.floor(edge / points.length);
    for (const [a, b] of partnersAcross(surface, low, edge - low * points.length, sides, groups)) join(a, b);
  }

  const holed = new Set<number>();
  for (let triangle = 0; triangle < count; triangle++) if (loose[triangle]! > 0) holed.add(groups.root(triangle));
  const open = Array.from({ length: count }, (_, triangle) => holed.has(groups.root(triangle)));
  const firstAt = new Map<number, number>();
  for (let triangle = 0; triangle < count; triangle++) {
    if (!open[triangle]) continue;
    for (let corner = 0; corner < 3; corner++) {
      const point = indices[triangle * 3 + corner]!;
      const first = firstAt.get(point);
      if (first === undefined) firstAt.set(point, triangle);
      else groups.join(first, triangle);
    }
  }

  const solids = new Map<number, number[]>();
  for (let triangle = 0; triangle < count; triangle++) {
    const root = groups.root(triangle);
    const solid = solids.get(root);
    if (solid) solid.push(triangle);
    else solids.set(root, [triangle]);
  }
  return [...solids.values()].map((triangles) => pickTriangles(surface, triangles));
}

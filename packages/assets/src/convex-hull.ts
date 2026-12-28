/** 3D convex hull (incremental) for generated simple collision. */

export type HullVec3 = { x: number; y: number; z: number };

export const GENERATED_COLLISION_MAX_POINTS = 64;

/** Closed collision hull triangles, without reducing the authored point cloud. */
export function convexHullMesh(points: readonly HullVec3[]): {
  vertices: HullVec3[];
  indices: number[];
} {
  const vertices = uniquePoints(points);
  const indices = buildHullFaces(vertices).flatMap(({ a, b, c }) => [a, b, c]);
  return { vertices, indices };
}

const EPS = 1e-8;

function sub(a: HullVec3, b: HullVec3): HullVec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross(a: HullVec3, b: HullVec3): HullVec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot(a: HullVec3, b: HullVec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function len2(a: HullVec3): number {
  return dot(a, a);
}

function dist2(a: HullVec3, b: HullVec3): number {
  return len2(sub(a, b));
}

type Face = { a: number; b: number; c: number };

function faceNormal(points: readonly HullVec3[], face: Face): HullVec3 {
  return cross(
    sub(points[face.b]!, points[face.a]!),
    sub(points[face.c]!, points[face.a]!),
  );
}

function volume6(
  points: readonly HullVec3[],
  a: number,
  b: number,
  c: number,
  d: number,
): number {
  return dot(sub(points[d]!, points[a]!), faceNormal(points, { a, b, c }));
}

/**
 * Finite points with near-duplicates (within `eps`) dropped, in input order.
 * Kept points are chained in a hash table by the cell of a grid coarser than
 * `eps`, so a point looks into its own cell, and into a neighbour only when it
 * lies that close to it. A chain may mix cells: the distance decides. A dense
 * model repeats each vertex in every triangle around it, millions in all.
 */
function uniquePoints(points: readonly HullVec3[], eps = 1e-7): HullVec3[] {
  const out: HullVec3[] = [];
  const eps2 = eps * eps;
  const cell = eps * 8;
  const reach = eps * 2;
  const buckets = 2 ** Math.ceil(Math.log2(points.length + 2));
  const heads = new Int32Array(buckets).fill(-1);
  const next = new Int32Array(points.length);
  const bucketOf = (x: number, y: number, z: number) => {
    const mixed = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
    return (mixed ^ (mixed >>> 15)) & (buckets - 1);
  };
  for (const point of points) {
    const { x, y, z } = point;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const x1 = Math.floor((x + reach) / cell);
    const y1 = Math.floor((y + reach) / cell);
    const z1 = Math.floor((z + reach) / cell);
    let duplicate = false;
    for (let cx = Math.floor((x - reach) / cell); cx <= x1 && !duplicate; cx++) {
      for (let cy = Math.floor((y - reach) / cell); cy <= y1 && !duplicate; cy++) {
        for (let cz = Math.floor((z - reach) / cell); cz <= z1 && !duplicate; cz++) {
          for (let kept = heads[bucketOf(cx, cy, cz)]!; kept >= 0; kept = next[kept]!) {
            if (dist2(out[kept]!, point) <= eps2) {
              duplicate = true;
              break;
            }
          }
        }
      }
    }
    if (duplicate) continue;
    const bucket = bucketOf(Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell));
    next[out.length] = heads[bucket]!;
    heads[bucket] = out.length;
    out.push({ x, y, z });
  }
  return out;
}

function orientOutward(
  points: readonly HullVec3[],
  face: Face,
  interior: HullVec3,
): Face {
  const n = faceNormal(points, face);
  if (dot(n, sub(interior, points[face.a]!)) > 0) {
    return { a: face.a, b: face.c, c: face.b };
  }
  return face;
}

/** A hull face with what every remaining point is tested against, computed once. */
interface HullPlane extends Face {
  normal: HullVec3;
  origin: HullVec3;
  /** A point farther out than this sees the face; none sees a face without area. */
  limit: number;
}

function hullPlane(points: readonly HullVec3[], face: Face, interior: HullVec3): HullPlane {
  const { a, b, c } = orientOutward(points, face, interior);
  const normal = faceNormal(points, { a, b, c });
  const n2 = len2(normal);
  return { a, b, c, normal, origin: points[a]!, limit: n2 < EPS ? Infinity : Math.sqrt(n2) * 1e-6 };
}

/** Normal, origin and limit of one plane in `packPlanes`. */
const PLANE_VALUES = 7;

function packPlanes(faces: readonly HullPlane[]): Float64Array {
  const packed = new Float64Array(faces.length * PLANE_VALUES);
  for (let f = 0; f < faces.length; f++) {
    const { normal, origin, limit } = faces[f]!;
    const at = f * PLANE_VALUES;
    packed[at] = normal.x;
    packed[at + 1] = normal.y;
    packed[at + 2] = normal.z;
    packed[at + 3] = origin.x;
    packed[at + 4] = origin.y;
    packed[at + 5] = origin.z;
    packed[at + 6] = limit;
  }
  return packed;
}

function initialTetrahedron(
  points: readonly HullVec3[],
): [number, number, number, number] | null {
  if (points.length < 4) return null;
  // Seed from the farthest pair of axis-extreme points: a long enough base
  // edge in one pass, where comparing every pair is quadratic in the cloud.
  const extremes: number[] = [];
  for (const axis of ["x", "y", "z"] as const) {
    let min = 0;
    let max = 0;
    for (let i = 1; i < points.length; i++) {
      if (points[i]![axis] < points[min]![axis]) min = i;
      if (points[i]![axis] > points[max]![axis]) max = i;
    }
    extremes.push(min, max);
  }
  let i0 = 0;
  let i1 = 0;
  let best = 0;
  for (const i of extremes) {
    for (const j of extremes) {
      const d = dist2(points[i]!, points[j]!);
      if (d > best) {
        best = d;
        i0 = i;
        i1 = j;
      }
    }
  }
  if (best < EPS) return null;
  const axis = sub(points[i1]!, points[i0]!);
  let i2 = -1;
  let bestArea = 0;
  for (let i = 0; i < points.length; i++) {
    if (i === i0 || i === i1) continue;
    const area = len2(cross(axis, sub(points[i]!, points[i0]!)));
    if (area > bestArea) {
      bestArea = area;
      i2 = i;
    }
  }
  if (i2 < 0 || bestArea < EPS) return null;
  let i3 = -1;
  let bestVol = 0;
  for (let i = 0; i < points.length; i++) {
    if (i === i0 || i === i1 || i === i2) continue;
    const vol = Math.abs(volume6(points, i0, i1, i2, i));
    if (vol > bestVol) {
      bestVol = vol;
      i3 = i;
    }
  }
  if (i3 < 0 || bestVol < EPS) return null;
  return [i0, i1, i2, i3];
}

function capPoints(points: readonly HullVec3[], max: number): HullVec3[] {
  if (points.length <= max) return [...points];
  const centroid = points.reduce(
    (sum, point) => ({
      x: sum.x + point.x / points.length,
      y: sum.y + point.y / points.length,
      z: sum.z + point.z / points.length,
    }),
    { x: 0, y: 0, z: 0 },
  );
  const remaining = points.map((point, index) => ({ point, index }));
  const chosen: HullVec3[] = [];
  let farthest = remaining[0]!;
  let best = dist2(farthest.point, centroid);
  for (const entry of remaining) {
    const d = dist2(entry.point, centroid);
    if (d > best) {
      best = d;
      farthest = entry;
    }
  }
  chosen.push(farthest.point);
  remaining.splice(
    remaining.findIndex((entry) => entry.index === farthest.index),
    1,
  );
  while (chosen.length < max && remaining.length > 0) {
    let next = remaining[0]!;
    let nextBest = -1;
    for (const entry of remaining) {
      let minD = Infinity;
      for (const keep of chosen) {
        minD = Math.min(minD, dist2(entry.point, keep));
      }
      if (minD > nextBest) {
        nextBest = minD;
        next = entry;
      }
    }
    chosen.push(next.point);
    remaining.splice(
      remaining.findIndex((entry) => entry.index === next.index),
      1,
    );
  }
  return chosen;
}

/** The size, in units, below which a cloud is enlarged to work out its faces. */
const FACE_WORKING_SIZE = 100;

/**
 * A small cloud enlarged, for {@link EPS} is measured on models of a metre: the faces of one a few millimetres across
 * would all count as having no area, which no point can see, and the hull would grow without end.
 */
function atWorkingSize(points: readonly HullVec3[]): readonly HullVec3[] {
  const first = points[0];
  if (!first) return points;
  const low = { ...first }, high = { ...first };
  for (const point of points) {
    for (const axis of ["x", "y", "z"] as const) {
      low[axis] = Math.min(low[axis], point[axis]);
      high[axis] = Math.max(high[axis], point[axis]);
    }
  }
  const size = Math.max(high.x - low.x, high.y - low.y, high.z - low.z);
  if (size === 0 || size >= FACE_WORKING_SIZE) return points;
  const scale = FACE_WORKING_SIZE / size;
  return points.map(({ x, y, z }) => ({ x: (x - low.x) * scale, y: (y - low.y) * scale, z: (z - low.z) * scale }));
}

/** The faces of the points' hull, by index. */
function buildHullFaces(points: readonly HullVec3[]): Face[] {
  const cloud = atWorkingSize(points);
  const tetra = initialTetrahedron(cloud);
  if (!tetra) return [];
  const [i0, i1, i2, i3] = tetra;
  const interior = {
    x: (cloud[i0]!.x + cloud[i1]!.x + cloud[i2]!.x + cloud[i3]!.x) / 4,
    y: (cloud[i0]!.y + cloud[i1]!.y + cloud[i2]!.y + cloud[i3]!.y) / 4,
    z: (cloud[i0]!.z + cloud[i1]!.z + cloud[i2]!.z + cloud[i3]!.z) / 4,
  };
  let faces: HullPlane[] = [
    hullPlane(cloud, { a: i0, b: i1, c: i2 }, interior),
    hullPlane(cloud, { a: i0, b: i2, c: i3 }, interior),
    hullPlane(cloud, { a: i0, b: i3, c: i1 }, interior),
    hullPlane(cloud, { a: i1, b: i3, c: i2 }, interior),
  ];
  // The faces' planes side by side, for the loop that every point of the cloud runs over every face.
  let planes = packPlanes(faces);
  const used = new Set(tetra);
  for (let index = 0; index < cloud.length; index++) {
    if (used.has(index)) continue;
    const { x, y, z } = cloud[index]!;
    const visible: number[] = [];
    for (let at = 0; at < planes.length; at += PLANE_VALUES) {
      if (planes[at]! * (x - planes[at + 3]!) + planes[at + 1]! * (y - planes[at + 4]!) + planes[at + 2]! * (z - planes[at + 5]!) > planes[at + 6]!) {
        visible.push(at / PLANE_VALUES);
      }
    }
    if (visible.length === 0) continue;
    const visibleSet = new Set(visible);
    const edgeCount = new Map<string, [number, number]>();
    const addEdge = (a: number, b: number) => {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (edgeCount.has(key)) edgeCount.delete(key);
      else edgeCount.set(key, [a, b]);
    };
    for (const f of visible) {
      const face = faces[f]!;
      addEdge(face.a, face.b);
      addEdge(face.b, face.c);
      addEdge(face.c, face.a);
    }
    faces = faces.filter((_, f) => !visibleSet.has(f));
    for (const [a, b] of edgeCount.values()) {
      faces.push(hullPlane(cloud, { a, b, c: index }, interior));
    }
    planes = packPlanes(faces);
    used.add(index);
  }
  return faces;
}

/** Unique hull vertices. Empty when the cloud is degenerate (no volume). */
export function convexHull3d(
  points: readonly HullVec3[],
  maxPoints = GENERATED_COLLISION_MAX_POINTS,
): HullVec3[] {
  const cloud = uniquePoints(points);
  const faces = buildHullFaces(cloud);
  if (faces.length === 0) return [];
  const hull: HullVec3[] = [];
  const seen = new Set<number>();
  for (const face of faces) {
    for (const index of [face.a, face.b, face.c]) {
      if (seen.has(index)) continue;
      seen.add(index);
      hull.push(cloud[index]!);
    }
  }
  return capPoints(hull, maxPoints);
}

export function convexHullEdges(
  points: readonly HullVec3[],
): Array<[HullVec3, HullVec3]> {
  const cloud = uniquePoints(points);
  const faces = buildHullFaces(cloud);
  const edges: Array<[HullVec3, HullVec3]> = [];
  const seen = new Set<string>();
  for (const face of faces) {
    const loop: Array<[number, number]> = [
      [face.a, face.b],
      [face.b, face.c],
      [face.c, face.a],
    ];
    for (const [a, b] of loop) {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push([cloud[a]!, cloud[b]!]);
    }
  }
  return edges;
}

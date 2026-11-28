/**
 * Blend Space weights: where a point on one or two axes falls among the samples, as one weight per sample that sums
 * to 1. Pure and allocation-light, so the game worker's evaluator and the editor's grid share it.
 */

export type BlendSpaceAxis = {
  min: number;
  max: number;
  /** Joins the ends: an input past one end comes in at the other (an angle). */
  wrap: boolean;
};

export type BlendSpacePoint = { x: number; y: number };

/** One axis, or two. A one-axis space reads only `x`. */
export type BlendSpaceLayout = {
  axes: readonly [BlendSpaceAxis] | readonly [BlendSpaceAxis, BlendSpaceAxis];
  samples: readonly BlendSpacePoint[];
};

export type BlendSpaceTriangle = readonly [number, number, number];

/** An input on `axis`: wrapped into its range when the axis wraps, else clamped to it. */
export function blendSpaceAxisValue(axis: BlendSpaceAxis, value: number): number {
  const span = axis.max - axis.min;
  if (!(span > 0) || !Number.isFinite(value)) return axis.min;
  if (axis.wrap) {
    const offset = (((value - axis.min) % span) + span) % span;
    // Exactly the top end stays there rather than wrapping to the bottom.
    return offset === 0 && value > axis.min ? axis.max : axis.min + offset;
  }
  return Math.min(axis.max, Math.max(axis.min, value));
}

/** The short way from `from` to `to` on a wrapping axis, else the plain difference. */
export function blendSpaceAxisDelta(axis: BlendSpaceAxis, from: number, to: number): number {
  const delta = to - from;
  const span = axis.max - axis.min;
  if (!axis.wrap || !(span > 0)) return delta;
  const wrapped = ((((delta + span / 2) % span) + span) % span) - span / 2;
  return wrapped;
}

function normalised(axis: BlendSpaceAxis, value: number): number {
  const span = axis.max - axis.min;
  return span > 0 ? (value - axis.min) / span : 0;
}

/** Weights along one axis using a pre-sorted sample index order: the two neighbours around `x` interpolate; past either end, the end sample plays alone. */
function weights1dOrdered(xs: readonly number[], order: readonly number[], x: number): number[] {
  const n = xs.length;
  const weights = new Array<number>(n).fill(0);
  if (n === 0) return weights;
  const first = order[0]!;
  const last = order[n - 1]!;
  if (x <= xs[first]!) {
    weights[first] = 1;
    return weights;
  }
  if (x >= xs[last]!) {
    weights[last] = 1;
    return weights;
  }
  for (let index = 0; index < n - 1; index++) {
    const a = order[index]!;
    const b = order[index + 1]!;
    const xa = xs[a]!;
    const xb = xs[b]!;
    if (x >= xa && x <= xb) {
      if (xb === xa) {
        weights[a] = 1;
        return weights;
      }
      const t = (x - xa) / (xb - xa);
      weights[a] = 1 - t;
      weights[b] = t;
      return weights;
    }
  }
  weights[last] = 1;
  return weights;
}

type P = { x: number; y: number };

function circumcircleContains(a: P, b: P, c: P, p: P): boolean {
  const ax = a.x - p.x;
  const ay = a.y - p.y;
  const bx = b.x - p.x;
  const by = b.y - p.y;
  const cx = c.x - p.x;
  const cy = c.y - p.y;
  const det =
    (ax * ax + ay * ay) * (bx * cy - cx * by) -
    (bx * bx + by * by) * (ax * cy - cx * ay) +
    (cx * cx + cy * cy) * (ax * by - bx * ay);
  const orientation = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return orientation > 0 ? det > 1e-12 : det < -1e-12;
}

function area2(a: P, b: P, c: P): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/**
 * The Delaunay triangulation of `points` (Bowyer–Watson), as index triples. Duplicate positions keep their first
 * sample; collinear points give no triangles.
 */
export function delaunayTriangles(points: readonly P[]): BlendSpaceTriangle[] {
  const unique: number[] = [];
  for (let index = 0; index < points.length; index++) {
    const p = points[index]!;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    if (unique.some((other) => Math.abs(points[other]!.x - p.x) < 1e-9 && Math.abs(points[other]!.y - p.y) < 1e-9)) continue;
    unique.push(index);
  }
  if (unique.length < 3) return [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const index of unique) {
    const p = points[index]!;
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const size = Math.max(maxX - minX, maxY - minY, 1e-6) * 20;
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  // The super-triangle's corners are indices -1, -2, -3.
  const corner = (index: number): P =>
    index === -1
      ? { x: midX - size, y: midY - size }
      : index === -2
        ? { x: midX + size, y: midY - size }
        : index === -3
          ? { x: midX, y: midY + size }
          : points[index]!;
  let triangles: Array<[number, number, number]> = [[-1, -2, -3]];
  for (const index of unique) {
    const p = points[index]!;
    const bad = triangles.filter(([a, b, c]) => circumcircleContains(corner(a), corner(b), corner(c), p));
    const edges: Array<[number, number]> = [];
    for (const [a, b, c] of bad) {
      for (const edge of [[a, b], [b, c], [c, a]] as Array<[number, number]>) {
        const shared = bad.some((other) => {
          if (other[0] === a && other[1] === b && other[2] === c) return false;
          const vertices = new Set(other);
          return vertices.has(edge[0]) && vertices.has(edge[1]);
        });
        if (!shared) edges.push(edge);
      }
    }
    triangles = triangles.filter((triangle) => !bad.includes(triangle));
    for (const [a, b] of edges) {
      // Keep every triangle counter-clockwise.
      triangles.push(area2(corner(a), corner(b), p) > 0 ? [a, b, index] : [b, a, index]);
    }
  }
  return triangles
    .filter(([a, b, c]) => a >= 0 && b >= 0 && c >= 0)
    .filter(([a, b, c]) => Math.abs(area2(points[a]!, points[b]!, points[c]!)) > 1e-12)
    .map(([a, b, c]) => [a, b, c] as const);
}

/** Precomputed Blend Space geometry (sorted 1D order or 2D normalised points, Delaunay triangles, and outer hull edges). */
export interface PreparedBlendSpace {
  readonly layout: BlendSpaceLayout;
  readonly is2d: boolean;
  readonly xs: readonly number[];
  readonly order1d: readonly number[];
  readonly points2d: readonly BlendSpacePoint[];
  readonly triangles: readonly BlendSpaceTriangle[];
  readonly boundaryEdges: readonly (readonly [number, number])[];
}

function buildBoundaryEdges(
  pointCount: number,
  triangles: readonly BlendSpaceTriangle[],
): Array<readonly [number, number]> {
  const edges: Array<readonly [number, number]> = [];
  if (triangles.length > 0) {
    const count = new Map<string, number>();
    for (let i = 0; i < triangles.length; i++) {
      const [a, b, c] = triangles[i]!;
      const k1 = a < b ? `${a}:${b}` : `${b}:${a}`;
      count.set(k1, (count.get(k1) ?? 0) + 1);
      const k2 = b < c ? `${b}:${c}` : `${c}:${b}`;
      count.set(k2, (count.get(k2) ?? 0) + 1);
      const k3 = c < a ? `${c}:${a}` : `${a}:${c}`;
      count.set(k3, (count.get(k3) ?? 0) + 1);
    }
    for (const [key, uses] of count) {
      if (uses !== 1) continue;
      const sep = key.indexOf(":");
      edges.push([Number(key.slice(0, sep)), Number(key.slice(sep + 1))]);
    }
  } else {
    for (let u = 0; u < pointCount; u++) {
      for (let v = u + 1; v < pointCount; v++) edges.push([u, v]);
    }
  }
  return edges;
}

/** Precomputes 1D sorted indices or 2D normalised coordinates, Delaunay triangles, and outer hull edges once per layout. */
export function prepareBlendSpace(
  layout: BlendSpaceLayout,
  triangles?: readonly BlendSpaceTriangle[],
): PreparedBlendSpace {
  const [xAxis, yAxis] = layout.axes;
  if (!yAxis) {
    const xs = layout.samples.map((sample) => sample.x);
    const order1d = xs.map((_, index) => index).sort((a, b) => xs[a]! - xs[b]! || a - b);
    return { layout, is2d: false, xs, order1d, points2d: [], triangles: [], boundaryEdges: [] };
  }
  const points2d = layout.samples.map((sample) => ({ x: normalised(xAxis, sample.x), y: normalised(yAxis, sample.y) }));
  const tris = triangles ?? delaunayTriangles(points2d);
  const boundaryEdges = buildBoundaryEdges(points2d.length, tris);
  return { layout, is2d: true, xs: [], order1d: [], points2d, triangles: tris, boundaryEdges };
}

/** Weights on two axes using precomputed triangles and boundary edges: zero intermediate object allocations. */
function weights2dPrepared(
  points: readonly P[],
  triangles: readonly BlendSpaceTriangle[],
  boundaryEdges: readonly (readonly [number, number])[],
  px: number,
  py: number,
): number[] {
  const n = points.length;
  const weights = new Array<number>(n).fill(0);
  if (n === 0) return weights;
  for (let i = 0; i < triangles.length; i++) {
    const [a, b, c] = triangles[i]!;
    const pa = points[a]!;
    const pb = points[b]!;
    const pc = points[c]!;
    const total = (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x);
    const wa = ((pc.x - pb.x) * (py - pb.y) - (pc.y - pb.y) * (px - pb.x)) / total;
    const wb = ((pa.x - pc.x) * (py - pc.y) - (pa.y - pc.y) * (px - pc.x)) / total;
    const wc = 1 - wa - wb;
    if (wa >= -1e-9 && wb >= -1e-9 && wc >= -1e-9) {
      const ca = wa > 0 ? wa : 0;
      const cb = wb > 0 ? wb : 0;
      const cc = wc > 0 ? wc : 0;
      const invSum = 1 / (ca + cb + cc);
      weights[a] = ca * invSum;
      weights[b] = cb * invSum;
      weights[c] = cc * invSum;
      return weights;
    }
  }
  // Outside the hull (or no triangles): the nearest point on an edge, or the nearest sample.
  // On a tie (collinear samples, where every pair is an edge), the shorter edge holds the point's neighbours.
  let bestDistance = Infinity;
  let bestLength = Infinity;
  let bestA = 0;
  let bestB = 0;
  let bestT = 0;
  for (let i = 0; i < boundaryEdges.length; i++) {
    const edge = boundaryEdges[i]!;
    const a = edge[0];
    const b = edge[1];
    const pa = points[a]!;
    const pb = points[b]!;
    const dx = pb.x - pa.x;
    const dy = pb.y - pa.y;
    const length = dx * dx + dy * dy;
    let t = 0;
    if (length !== 0) {
      t = ((px - pa.x) * dx + (py - pa.y) * dy) / length;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const qx = pa.x + dx * t - px;
    const qy = pa.y + dy * t - py;
    const distance = qx * qx + qy * qy;
    if (distance < bestDistance - 1e-12 || (Math.abs(distance - bestDistance) <= 1e-12 && length < bestLength)) {
      bestDistance = distance;
      bestLength = length;
      bestA = a;
      bestB = b;
      bestT = t;
    }
  }
  if (bestDistance === Infinity) {
    weights[0] = 1;
    return weights;
  }
  weights[bestA] = 1 - bestT;
  weights[bestB] = (weights[bestB] ?? 0) + bestT;
  return weights;
}

/** One weight per sample for `point` using a `PreparedBlendSpace` (no per-tick sorting or hull edge rebuilds). */
export function blendSpaceWeightsPrepared(prepared: PreparedBlendSpace, point: BlendSpacePoint): number[] {
  const [xAxis, yAxis] = prepared.layout.axes;
  const x = blendSpaceAxisValue(xAxis, point.x);
  if (!prepared.is2d || !yAxis) return weights1dOrdered(prepared.xs, prepared.order1d, x);
  const y = blendSpaceAxisValue(yAxis, point.y);
  return weights2dPrepared(
    prepared.points2d,
    prepared.triangles,
    prepared.boundaryEdges,
    normalised(xAxis, x),
    normalised(yAxis, y),
  );
}

/** The triangulation of a two-axis space on its normalised grid, so axes in different units weigh alike. */
export function blendSpaceTriangles(layout: BlendSpaceLayout): BlendSpaceTriangle[] {
  if (layout.axes.length < 2) return [];
  const [xAxis, yAxis] = layout.axes as readonly [BlendSpaceAxis, BlendSpaceAxis];
  return delaunayTriangles(layout.samples.map((sample) => ({ x: normalised(xAxis, sample.x), y: normalised(yAxis, sample.y) })));
}

/**
 * One weight per sample for the input `point`, summing to 1 (all 0 with no samples). Inputs wrap or clamp to their
 * axes first. Pass `triangles` from `blendSpaceTriangles` to reuse them across calls.
 */
export function blendSpaceWeights(
  layout: BlendSpaceLayout,
  point: BlendSpacePoint,
  triangles?: readonly BlendSpaceTriangle[],
): number[] {
  return blendSpaceWeightsPrepared(prepareBlendSpace(layout, triangles), point);
}

/** How far apart two points are in grid widths (each axis's range is 1), the short way round a wrapping axis. */
function gridDistanceXY(
  xAxis: BlendSpaceAxis,
  yAxis: BlendSpaceAxis | undefined,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = blendSpaceAxisDelta(xAxis, ax, bx) / Math.max(1e-9, xAxis.max - xAxis.min);
  const dy = yAxis ? blendSpaceAxisDelta(yAxis, ay, by) / Math.max(1e-9, yAxis.max - yAxis.min) : 0;
  return Math.hypot(dx, dy);
}

/**
 * The sample a Sprite Blend Space plays at `point`: the nearest one, unless `current` is within `hysteresis` grid
 * widths of being as near, so an input on a boundary keeps playing what it played. -1 with no samples.
 */
export function nearestBlendSpaceSample(
  layout: BlendSpaceLayout,
  point: BlendSpacePoint,
  current: number | null,
  hysteresis: number,
): number {
  const [xAxis, yAxis] = layout.axes;
  const atX = blendSpaceAxisValue(xAxis, point.x);
  const atY = yAxis ? blendSpaceAxisValue(yAxis, point.y) : 0;
  let best = -1;
  let bestDistance = Infinity;
  const samples = layout.samples;
  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index]!;
    const distance = gridDistanceXY(xAxis, yAxis, sample.x, sample.y, atX, atY);
    if (distance < bestDistance - 1e-12) {
      best = index;
      bestDistance = distance;
    }
  }
  if (current !== null && current !== best && samples[current]) {
    const sample = samples[current]!;
    const held = gridDistanceXY(xAxis, yAxis, sample.x, sample.y, atX, atY);
    if (held - bestDistance <= Math.max(0, hysteresis)) return current;
  }
  return best;
}

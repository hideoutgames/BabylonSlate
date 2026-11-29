/** The wire the editor draws between two pins: XYFlow's default bezier, shared by Format and the Node Connection Assistant. */
export type WirePoint = { x: number; y: number };

/** Samples along a wire. Distances are measured to the segments between them, which stray at most 1/768 of the wire's span from the curve. */
export const WIRE_SAMPLES = 24;
const WIRE_CURVATURE = 0.25;

/** XYFlow `calculateControlOffset`. */
export function wireControlOffset(distance: number): number {
  return distance >= 0 ? 0.5 * distance : WIRE_CURVATURE * 25 * Math.sqrt(-distance);
}

/**
 * The wire the editor draws between two pins, sampled: XYFlow's bezier from a right-facing source
 * to a left-facing target (`getBezierPath`, default curvature), `WIRE_SAMPLES` + 1 points.
 */
export function wireBezierPoints(from: WirePoint, to: WirePoint): WirePoint[] {
  const offset = wireControlOffset(to.x - from.x);
  const points: WirePoint[] = [];
  for (let sample = 0; sample <= WIRE_SAMPLES; sample++) {
    const t = sample / WIRE_SAMPLES;
    const u = 1 - t;
    points.push({
      x: u * u * u * from.x + 3 * u * u * t * (from.x + offset) + 3 * u * t * t * (to.x - offset) + t * t * t * to.x,
      // The controls sit level with each end: written this way a level wire stays exactly level.
      y: from.y + (to.y - from.y) * (3 * u * t * t + t * t * t),
    });
  }
  return points;
}

/** The box the wire stays inside: its ends' and control points' bounds. */
export function wireBounds(from: WirePoint, to: WirePoint): { minX: number; minY: number; maxX: number; maxY: number } {
  const offset = wireControlOffset(to.x - from.x);
  return {
    minX: Math.min(from.x, to.x - offset),
    maxX: Math.max(from.x + offset, to.x),
    minY: Math.min(from.y, to.y),
    maxY: Math.max(from.y, to.y),
  };
}

/**
 * How far `point` is from the drawn wire, and where along it (0 at the source, 1 at the target)
 * its nearest point lies: the nearest point on the sampled polyline.
 */
export function wirePathDistance(point: WirePoint, from: WirePoint, to: WirePoint): { distance: number; t: number } {
  const points = wireBezierPoints(from, to);
  let best = Number.POSITIVE_INFINITY;
  let bestT = 0;
  for (let index = 0; index < WIRE_SAMPLES; index++) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    const along = length > 0 ? Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length)) : 0;
    const x = a.x + along * dx - point.x;
    const y = a.y + along * dy - point.y;
    const distance = x * x + y * y;
    if (distance < best) {
      best = distance;
      bestT = (index + along) / WIRE_SAMPLES;
    }
  }
  return { distance: Math.sqrt(best), t: bestT };
}

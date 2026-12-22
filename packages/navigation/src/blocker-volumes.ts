/** An upright stretch of a blocker's volume: `outline` (flat Recast x, y, z) from `bottom` to `top`. */
export type NavBlockerPrism = { outline: number[]; bottom: number; top: number };

type Planar = { x: number; z: number };

/** Convex hull on Recast XZ (Andrew's monotone chain). */
function planarHull(points: readonly Planar[]): Planar[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.z - b.z);
  const chain = (ordered: readonly Planar[]) => {
    const hull: Planar[] = [];
    for (const point of ordered) {
      while (hull.length > 1) {
        const a = hull[hull.length - 2]!;
        const b = hull[hull.length - 1]!;
        if ((b.x - a.x) * (point.z - a.z) - (b.z - a.z) * (point.x - a.x) > 0) break;
        hull.pop();
      }
      hull.push(point);
    }
    hull.pop();
    return hull;
  };
  return [...chain(sorted), ...chain(sorted.reverse())];
}

/**
 * The convex volume of `points` (flat x, y, z) as upright prisms: itself when it stands upright, else one per cell of
 * its height. Recast closes a cell whose centre lies in an outline, so each one reaches half a cell past the volume:
 * then every cell the volume touches closes, however thin it is.
 */
export function blockerPrisms(points: ArrayLike<number>, cellSize: number, cellHeight: number): NavBlockerPrism[] {
  // A mesh repeats a corner for each of its faces, and the cuts below pair every two vertices.
  const corners = new Map<string, { x: number; y: number; z: number }>();
  for (let i = 0; i + 2 < points.length; i += 3) {
    const [x, y, z] = [points[i]!, points[i + 1]!, points[i + 2]!];
    corners.set(`${x}:${y}:${z}`, { x, y, z });
  }
  const vertices = [...corners.values()];
  if (vertices.length === 0) return [];
  const bottom = Math.min(...vertices.map((vertex) => vertex.y));
  const top = Math.max(...vertices.map((vertex) => vertex.y));
  // Just under half a cell, so a volume on the grid's own lines closes its own cells only.
  const reach = cellSize * 0.499;
  const prism = (cut: readonly Planar[], from: number, to: number): NavBlockerPrism => ({
    outline: planarHull(planarHull(cut).flatMap(({ x, z }) => [
      { x: x - reach, z: z - reach }, { x: x + reach, z: z - reach }, { x: x - reach, z: z + reach }, { x: x + reach, z: z + reach },
    ])).flatMap(({ x, z }) => [x, from, z]),
    bottom: from,
    top: to,
  });
  // Upright: every vertex is on the top or the bottom, and straight over or under one on the other.
  const slack = cellHeight * 1e-3;
  const at = (height: number) => new Set(vertices.filter((vertex) => Math.abs(vertex.y - height) <= slack)
    .map(({ x, z }) => `${Math.round(x / slack)}:${Math.round(z / slack)}`));
  const lower = at(bottom);
  const upper = at(top);
  if (vertices.every(({ y }) => y - bottom <= slack || top - y <= slack) &&
    lower.size === upper.size && [...lower].every((key) => upper.has(key))) return [prism(vertices, bottom, top)];
  const prisms: NavBlockerPrism[] = [];
  for (let from = bottom; from < top; from += cellHeight) {
    const to = Math.min(top, from + cellHeight);
    const cut: Planar[] = vertices.filter(({ y }) => y >= from && y <= to);
    // Lines between any two vertices stay inside a convex volume, so its edges need no telling apart.
    for (const a of vertices) {
      for (const b of vertices) {
        for (const height of [from, to]) {
          if (a.y >= height || b.y <= height) continue;
          const t = (height - a.y) / (b.y - a.y);
          cut.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
        }
      }
    }
    if (cut.length > 0) prisms.push(prism(cut, from, to));
  }
  return prisms;
}

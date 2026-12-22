import type { LayerBounds, TileCacheLayers } from "./tile-cache-layers";
import type { NavObstacleKind } from "./types";

/**
 * The most tile layers one tile-cache obstacle closes ground in (Detour's `DT_MAX_TOUCHED_TILES`): it lists that many
 * when it applies the obstacle and leaves the ground in every other one open, without an error.
 */
export const MAX_TOUCHED_LAYERS = 8;

/** Detour's reach of a turned box around its centre, on both axes, in its longer half (√2, rounded down). */
const BOX_REACH = 1.41;

/** The furthest a piece reaches from its centre, in cells: single precision, which Detour counts cells in, still holds them. */
const MAX_REACH_CELLS = 1e5;

/** A box this much of a tile wide reaches no further than one tile, so it touches two along an axis at most. */
const TILE_FIT = 1 / BOX_REACH;

/** An upright volume in Recast's space; a cylinder's X and Z extents are its diameter. */
export type ObstacleVolume = {
  kind: NavObstacleKind;
  x: number;
  z: number;
  bottom: number;
  top: number;
  sizeX: number;
  sizeZ: number;
  /** A box's turn about +Y in radians. */
  yaw: number;
};

/** A part of an obstacle that Detour can keep whole, and the layers it touches. */
export type ObstaclePiece = ObstacleVolume & { layers: readonly number[] };

/**
 * `volume` as pieces that together close the ground it covers, each touching no more layers than Detour keeps: first
 * sliced by height, between storeys, and where that is not enough cut across the ground. None when it touches no
 * layer. Null when some spot has more layers at one height than Detour keeps, which no cut can part. The cutting stops
 * once there are more pieces than the tile cache has places.
 */
export function obstaclePieces(volume: ObstacleVolume, layers: TileCacheLayers): ObstaclePiece[] | null {
  // No ground lies over or under the mesh, however far the volume reaches.
  const { extent, cellHeight } = layers;
  const bottom = Math.max(volume.bottom, extent.min.y - cellHeight);
  const top = Math.min(volume.top, extent.max.y + cellHeight);
  const pieces: ObstaclePiece[] = [];
  return top <= bottom || collectPieces({ ...volume, bottom, top }, layers, pieces) ? pieces : null;
}

/** Adds the pieces of `volume` to `pieces`; false when it cannot be cut. */
function collectPieces(volume: ObstacleVolume, layers: TileCacheLayers, pieces: ObstaclePiece[]): boolean {
  if (pieces.length > layers.maxObstacles) return true;
  const touched = layers.touched(volumeBounds(volume));
  if (touched.length === 0) return true;
  if (reach(volume) <= MAX_REACH_CELLS * layers.cellSize) {
    if (touched.length <= MAX_TOUCHED_LAYERS) return pieces.push({ ...volume, layers: touched }) > 0;
    const slices = sliced(volume, touched, layers);
    if (slices) return pieces.push(...slices) > 0;
  }
  const parts = volume.kind === "box" ? halves(volume, layers) : ring(volume, layers);
  return parts !== null && parts.every((part) => collectPieces(part, layers, pieces));
}

/** Whether Detour closes the same cells for `a` and `b`: it rounds a box's centre and any piece's heights to cells. */
export function sameObstaclePieces(
  a: readonly ObstaclePiece[],
  b: readonly ObstaclePiece[],
  { origin, cellSize, cellHeight }: TileCacheLayers,
): boolean {
  const sameCell = (one: number, other: number, from: number, cell: number) =>
    Math.floor((one - from) / cell) === Math.floor((other - from) / cell);
  return a.length === b.length && a.every((piece, index) => {
    const other = b[index]!;
    const samePlace = piece.kind === "box"
      ? sameCell(piece.x, other.x, origin.x, cellSize) && sameCell(piece.z, other.z, origin.z, cellSize) && piece.yaw === other.yaw
      : piece.x === other.x && piece.z === other.z;
    return samePlace && piece.kind === other.kind && piece.sizeX === other.sizeX && piece.sizeZ === other.sizeZ &&
      sameCell(piece.bottom, other.bottom, origin.y, cellHeight) && sameCell(piece.top, other.top, origin.y, cellHeight) &&
      piece.layers.length === other.layers.length && piece.layers.every((layer, at) => layer === other.layers[at]);
  });
}

/** How far from its axis Detour takes an obstacle to go. */
function reach({ kind, sizeX, sizeZ }: ObstacleVolume): number {
  return (Math.max(sizeX, sizeZ) / 2) * (kind === "box" ? BOX_REACH : 1);
}

/** The bounds Detour gives an obstacle (`dtTileCache::getObstacleBounds`). */
function volumeBounds(volume: ObstacleVolume): LayerBounds {
  const { x, z, bottom, top } = volume;
  const side = reach(volume);
  return { min: { x: x - side, y: bottom, z: z - side }, max: { x: x + side, y: top, z: z + side } };
}

/** `volume` in slices of its height, as few as keep each within the limit; null when no height parts its layers so. */
function sliced(volume: ObstacleVolume, touched: readonly number[], layers: TileCacheLayers): ObstaclePiece[] | null {
  // Ground lies at whole cells, so half a cell under a layer's lowest ground no other one is cut either.
  const cuts = [...new Set(touched.map((index) => layers.heights(index).min - layers.cellHeight / 2))]
    .filter((height) => height > volume.bottom && height < volume.top)
    .sort((a, b) => a - b);
  cuts.push(volume.top);
  const within = (bottom: number, top: number) => layers.touched(volumeBounds({ ...volume, bottom, top }));
  const slices: ObstaclePiece[] = [];
  let bottom = volume.bottom;
  let next = 0;
  while (next < cuts.length) {
    if (within(bottom, cuts[next]!).length > MAX_TOUCHED_LAYERS) return null;
    while (next + 1 < cuts.length && within(bottom, cuts[next + 1]!).length <= MAX_TOUCHED_LAYERS) next += 1;
    const top = cuts[next]!;
    const kept = within(bottom, top);
    if (kept.length > 0) slices.push({ ...volume, bottom, top, layers: kept });
    bottom = top;
    next += 1;
  }
  return slices;
}

/** A box cut in two across its longer side; null once it is no longer than a cell. */
function halves(volume: ObstacleVolume, { cellSize }: TileCacheLayers): ObstacleVolume[] | null {
  const { sizeX, sizeZ, yaw } = volume;
  if (Math.max(sizeX, sizeZ) <= cellSize) return null;
  const along = sizeX >= sizeZ;
  const offset = (along ? sizeX : sizeZ) / 4;
  // Detour's turned X axis is (cos, -sin) and its Z axis (sin, cos).
  const step = along ? { x: Math.cos(yaw) * offset, z: -Math.sin(yaw) * offset } : { x: Math.sin(yaw) * offset, z: Math.cos(yaw) * offset };
  return [-1, 1].map((side) => ({
    ...volume,
    x: volume.x + side * step.x,
    z: volume.z + side * step.z,
    ...(along ? { sizeX: sizeX / 2 } : { sizeZ: sizeZ / 2 }),
  }));
}

/**
 * A cylinder as a ring of boxes along its rim and a smaller cylinder inside them. Enough boxes for their corners to lie
 * half a cell outside the cylinder at most, which is as far as Detour rounds one out itself. Only what can touch the
 * mesh: one that covers all of it is a box over the mesh, and of a wide ring only the boxes toward the mesh are made.
 */
function ring(volume: ObstacleVolume, { cellSize, tileSize, extent }: TileCacheLayers): ObstacleVolume[] {
  const radius = volume.sizeX / 2;
  // The mesh's sides as seen from the axis.
  const minX = extent.min.x - volume.x, maxX = extent.max.x - volume.x;
  const minZ = extent.min.z - volume.z, maxZ = extent.max.z - volume.z;
  const nearest = Math.hypot(Math.max(minX, 0, -maxX), Math.max(minZ, 0, -maxZ));
  if (nearest > radius + cellSize) return [];
  if (Math.hypot(Math.max(-minX, maxX), Math.max(-minZ, maxZ)) <= radius) {
    return [{ ...volume, kind: "box", x: volume.x + (minX + maxX) / 2, z: volume.z + (minZ + maxZ) / 2, sizeX: maxX - minX, sizeZ: maxZ - minZ, yaw: 0 }];
  }
  const depth = Math.min(radius, tileSize * TILE_FIT);
  const turn = Math.min(Math.PI / 4, Math.acos(radius / (radius + cellSize / 2)), Math.atan(depth / 2 / radius));
  const count = Math.ceil(Math.PI / turn);
  const step = (2 * Math.PI) / count;
  let first = 0, last = count - 1;
  if (nearest > 0) {
    const middle = Math.atan2(minX + maxX, minZ + maxZ);
    const corners = [[minX, minZ], [minX, maxZ], [maxX, minZ], [maxX, maxZ]].map(([x, z]) =>
      Math.atan2(Math.sin(Math.atan2(x!, z!) - middle), Math.cos(Math.atan2(x!, z!) - middle)));
    const from = Math.floor((middle + Math.min(...corners)) / step) - 1, to = Math.ceil((middle + Math.max(...corners)) / step) + 1;
    if (to - from < count) [first, last] = [from, to];
  }
  const parts: ObstacleVolume[] = [];
  for (let index = first; index <= last; index += 1) {
    const yaw = index * step;
    parts.push({
      ...volume,
      kind: "box",
      x: volume.x + Math.sin(yaw) * (radius - depth / 2),
      z: volume.z + Math.cos(yaw) * (radius - depth / 2),
      sizeX: 2 * radius * Math.tan(step / 2),
      sizeZ: depth,
      yaw,
    });
  }
  const inner = (2 * (radius - depth)) / Math.cos(step / 2);
  if (inner > 0) parts.push({ ...volume, sizeX: inner, sizeZ: inner });
  return parts;
}

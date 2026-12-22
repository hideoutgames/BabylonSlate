import type { LayerBounds, TileCacheLayers } from "./tile-cache-layers";
import type { NavObstacleKind } from "./types";

/**
 * The most tile layers one tile-cache obstacle closes ground in (Detour's `DT_MAX_TOUCHED_TILES`): it lists that many
 * when it applies the obstacle and leaves the ground in every other one open, without an error.
 */
export const MAX_TOUCHED_LAYERS = 8;

/** Detour's reach of a turned box around its centre, on both axes, in its longer half (√2, rounded down). */
const BOX_REACH = 1.41;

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
 * layer. Null when some spot has more layers at one height than Detour keeps, which no cut can part.
 */
export function obstaclePieces(volume: ObstacleVolume, layers: TileCacheLayers): ObstaclePiece[] | null {
  if (![volume.x, volume.z, volume.bottom, volume.top, volume.sizeX, volume.sizeZ, volume.yaw].every(Number.isFinite)) return [];
  const touched = layers.touched(volumeBounds(volume));
  if (touched.length === 0) return [];
  if (touched.length <= MAX_TOUCHED_LAYERS) return [{ ...volume, layers: touched }];
  const slices = sliced(volume, touched, layers);
  if (slices) return slices;
  const pieces: ObstaclePiece[] = [];
  const parts = volume.kind === "box" ? halves(volume, layers) : ring(volume, layers);
  if (parts.length === 0) return null;
  for (const part of parts) {
    const fitting = obstaclePieces(part, layers);
    if (!fitting) return null;
    pieces.push(...fitting);
  }
  return pieces;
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

/** The bounds Detour gives an obstacle (`dtTileCache::getObstacleBounds`). */
function volumeBounds({ kind, x, z, bottom, top, sizeX, sizeZ }: ObstacleVolume): LayerBounds {
  const reach = (Math.max(sizeX, sizeZ) / 2) * (kind === "box" ? BOX_REACH : 1);
  return { min: { x: x - reach, y: bottom, z: z - reach }, max: { x: x + reach, y: top, z: z + reach } };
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

/** A box cut in two across its longer side; none once it is no longer than a cell. */
function halves(volume: ObstacleVolume, { cellSize }: TileCacheLayers): ObstacleVolume[] {
  const { sizeX, sizeZ, yaw } = volume;
  if (Math.max(sizeX, sizeZ) <= cellSize) return [];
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
 * half a cell outside the cylinder at most, which is as far as Detour rounds one out itself.
 */
function ring(volume: ObstacleVolume, { cellSize, tileSize }: TileCacheLayers): ObstacleVolume[] {
  const radius = volume.sizeX / 2;
  const depth = Math.min(radius, tileSize * TILE_FIT);
  const turn = Math.min(Math.PI / 4, Math.acos(radius / (radius + cellSize / 2)), Math.atan(depth / 2 / radius));
  const count = Math.ceil(Math.PI / turn);
  const half = Math.PI / count;
  const boxes = Array.from({ length: count }, (_, index): ObstacleVolume => {
    const yaw = (index * 2 * Math.PI) / count;
    return {
      ...volume,
      kind: "box",
      x: volume.x + Math.sin(yaw) * (radius - depth / 2),
      z: volume.z + Math.cos(yaw) * (radius - depth / 2),
      sizeX: 2 * radius * Math.tan(half),
      sizeZ: depth,
      yaw,
    };
  });
  const inner = (2 * (radius - depth)) / Math.cos(half);
  return inner > 0 ? [...boxes, { ...volume, sizeX: inner, sizeZ: inner }] : boxes;
}

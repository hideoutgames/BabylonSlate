import { tilesetTileById, type TilesetPayload } from "./tileset-payload";
import {
  decodeTileGid,
  tilemapPivot,
  tilemapTilesetGuids,
  type TilemapPayload,
  type TilemapPivot,
} from "./tilemap-payload";

import {
  collision2DLightOutlines,
  collision2DPhysicsGeometry,
  isFullCollision2DBox,
  type Collision2DFrame,
  type Collision2DGeometry,
  type Collision2DOutline,
  type Collision2DShape,
} from "./collision-2d";
import { collision2DBlocksLight, collision2DBlocksPhysics } from "@haptic/core";

/** A merged outline of full tiles, in tile units before scaling. */
interface TilemapChain {
  points: Array<{ x: number; y: number }>;
  loop: boolean;
}

type Point = { x: number; y: number };

type GidResolver = (
  gid: number,
) => { tileset: TilesetPayload; localId: number; guid: string } | null;

interface ChainChunk {
  cx: number;
  cy: number;
  tiles: readonly number[];
}

interface LayerCollisionOptions {
  chunks: readonly ChainChunk[];
  chunkSize: number;
  tileset: TilesetPayload;
  worldTileWidth: number;
  worldTileHeight: number;
  resolveGid?: GidResolver;
  pivot?: Readonly<TilemapPivot>;
}

/**
 * Walk a layer's tiles once for one purpose: full-cell boxes that `takes` go to `full` in integer grid space (one
 * entry per cell), every other shape that `takes` goes to `other` with its cell's frame (Y-up, tile size, pivot on
 * the origin; a cell's art top sits at row + 1).
 */
function visitLayerShapes(
  options: LayerCollisionOptions,
  takes: (shape: Collision2DShape) => boolean,
  other: (shapes: Collision2DShape[], frame: Collision2DFrame) => void,
): Array<[Point, Point]> {
  const { chunks, chunkSize, tileset, worldTileWidth, worldTileHeight, resolveGid } = options;
  const pivotX = options.pivot?.x ?? 0;
  const pivotY = options.pivot?.y ?? 0;
  const unitEdges: Array<[Point, Point]> = [];
  const rest: Collision2DShape[] = [];
  for (const chunk of chunks) {
    // Grid position of this chunk's first tile, in whole tiles.
    const offsetX = chunk.cx * chunkSize;
    const offsetY = chunk.cy * chunkSize;
    for (let ly = 0; ly < chunkSize; ly++) {
      for (let lx = 0; lx < chunkSize; lx++) {
        const tileId = chunk.tiles[ly * chunkSize + lx] ?? 0;
        if (tileId <= 0) continue;
        const resolved = resolveGid?.(tileId);
        if (resolveGid && !resolved) continue;
        const atlas = resolved?.tileset ?? tileset;
        const localId = resolved?.localId ?? tileId;
        const def = tilesetTileById(atlas, localId);
        if (!def || def.collision.length === 0) continue;
        const gx = offsetX + lx;
        const gy = offsetY + ly;
        let full = false;
        rest.length = 0;
        for (const shape of def.collision) {
          if (!takes(shape)) continue;
          if (isFullCollision2DBox(shape)) full = true;
          else rest.push(shape);
        }
        if (full) {
          // Merge in integer grid space: adjacent world-space endpoints can
          // otherwise differ by rounding at fractional pixels-per-unit scales.
          unitEdges.push(
            [{ x: gx, y: gy }, { x: gx + 1, y: gy }],
            [{ x: gx + 1, y: gy }, { x: gx + 1, y: gy + 1 }],
            [{ x: gx + 1, y: gy + 1 }, { x: gx, y: gy + 1 }],
            [{ x: gx, y: gy + 1 }, { x: gx, y: gy }],
          );
        }
        if (rest.length) {
          other(rest, {
            x: (gx - pivotX) * worldTileWidth,
            y: (gy + 1 - pivotY) * worldTileHeight,
            width: worldTileWidth,
            height: worldTileHeight,
          });
        }
      }
    }
  }
  return unitEdges;
}

/** Merged full-tile outlines scaled into the Tilemap's local space. */
function mergedOutlines(unitEdges: Array<[Point, Point]>, options: LayerCollisionOptions): TilemapChain[] {
  const pivotX = options.pivot?.x ?? 0;
  const pivotY = options.pivot?.y ?? 0;
  return outlineChains(unitEdges).map((chain) => ({
    ...chain,
    points: chain.points.map((point) => ({
      x: (point.x - pivotX) * options.worldTileWidth,
      y: (point.y - pivotY) * options.worldTileHeight,
    })),
  }));
}

/**
 * A layer's tile shapes that block physics, in the Tilemap's local space. Full-cell boxes merge across all its
 * chunks into chain loops: shared edges cancel, across chunk borders too, so a floor that spans a border has no edge
 * there for a body to catch on, and collinear outer edges collapse so a solid rectangle is one four-point loop
 * rather than a box per tile. Other shapes stay per tile. Map point `pivot` (tile units, default (0, 0); an
 * unbounded map's `tilemapPivot`) lands on the origin, as the chunk meshes place it.
 */
export function tilemapLayerPhysicsShapes(options: LayerCollisionOptions): Collision2DGeometry[] {
  const custom: Collision2DGeometry[] = [];
  const edges = visitLayerShapes(options, (shape) => collision2DBlocksPhysics(shape.blocks),
    (shapes, frame) => { custom.push(...collision2DPhysicsGeometry(shapes, frame)); });
  const merged: Collision2DGeometry[] = mergedOutlines(edges, options).map((chain) => ({ kind: "chain", ...chain }));
  return [...merged, ...custom];
}

/**
 * A layer's tile shapes that block light, as light outlines in the Tilemap's local space. Full-cell boxes merge as
 * physics merges them, but only with other light-blocking full cells, so a Physics Only tile next to a Light Only
 * one shares no edge with it. `lightOnly` keeps only Light Only shapes (an actor whose collision is switched off).
 */
export function tilemapLayerLightOutlines(options: LayerCollisionOptions & { lightOnly?: boolean }): Collision2DOutline[] {
  const custom: Collision2DOutline[] = [];
  const takes = options.lightOnly
    ? (shape: Collision2DShape) => shape.blocks === "light"
    : (shape: Collision2DShape) => collision2DBlocksLight(shape.blocks);
  const edges = visitLayerShapes(options, takes,
    (shapes, frame) => { custom.push(...collision2DLightOutlines(shapes, frame)); });
  const merged = mergedOutlines(edges, options).map((chain): Collision2DOutline =>
    ({ closed: chain.loop, points: chain.points.flatMap((point) => [point.x, point.y]) }));
  return [...merged, ...custom];
}

/** Options for one layer of `map`, its GIDs resolved through `tilesets` (or every GID read from `tileset`). */
function mapLayerOptions(
  map: TilemapPayload,
  tileset: TilesetPayload | ReadonlyMap<string, TilesetPayload>,
  worldTileWidth: number,
  worldTileHeight: number,
): Omit<LayerCollisionOptions, "chunks"> | null {
  const tilesets =
    tileset instanceof Map || isTilesetMap(tileset)
      ? tileset
      : null;
  const fallback = tilesets ? undefined : (tileset as TilesetPayload);
  const resolveGid = tilesets
    ? (gid: number) => decodeTileGid(map, gid, tilesets)
    : undefined;
  const atlas = fallback ?? firstTileset(map, tilesets);
  if (!atlas) return null;
  return { chunkSize: map.chunkSize, tileset: atlas, worldTileWidth, worldTileHeight, resolveGid, pivot: tilemapPivot(map) };
}

/**
 * Every physics shape of the map's Collision layers, merged per layer, in the Tilemap's local space with its pivot
 * at the origin (physics, nav bake, editor Drop), each with its layer's id.
 */
export function tilemapPhysicsShapes(
  map: TilemapPayload,
  tileset: TilesetPayload | ReadonlyMap<string, TilesetPayload>,
  worldTileWidth: number,
  worldTileHeight: number,
): Array<{ layerId: string; geometry: Collision2DGeometry }> {
  const options = mapLayerOptions(map, tileset, worldTileWidth, worldTileHeight);
  if (!options) return [];
  const shapes: Array<{ layerId: string; geometry: Collision2DGeometry }> = [];
  for (const layer of map.layers) {
    if (!layer.collision) continue;
    for (const geometry of tilemapLayerPhysicsShapes({ ...options, chunks: layer.chunks }))
      shapes.push({ layerId: layer.id, geometry });
  }
  return shapes;
}

/** Every light outline of the map's Blocks Light layers, merged per layer, in the Tilemap's local space. */
export function tilemapLightOutlines(
  map: TilemapPayload,
  tileset: TilesetPayload | ReadonlyMap<string, TilesetPayload>,
  worldTileWidth: number,
  worldTileHeight: number,
  options: { lightOnly?: boolean } = {},
): Collision2DOutline[] {
  const layerOptions = mapLayerOptions(map, tileset, worldTileWidth, worldTileHeight);
  if (!layerOptions) return [];
  const outlines: Collision2DOutline[] = [];
  for (const layer of map.layers) {
    if (layer.blocksLight) outlines.push(...tilemapLayerLightOutlines({ ...layerOptions, chunks: layer.chunks, lightOnly: options.lightOnly }));
  }
  return outlines;
}

function isTilesetMap(
  value: TilesetPayload | ReadonlyMap<string, TilesetPayload>,
): value is ReadonlyMap<string, TilesetPayload> {
  return (
    typeof (value as ReadonlyMap<string, TilesetPayload>).get === "function" &&
    !Array.isArray((value as TilesetPayload).tiles)
  );
}

function firstTileset(
  map: TilemapPayload,
  tilesets: ReadonlyMap<string, TilesetPayload> | null,
): TilesetPayload | undefined {
  if (!tilesets) return undefined;
  for (const guid of tilemapTilesetGuids(map)) {
    const tileset = tilesets.get(guid);
    if (tileset) return tileset;
  }
  return tilesets.values().next().value;
}

function outlineChains(directed: Array<[Point, Point]>): TilemapChain[] {
  const remaining = new Map<string, [Point, Point]>();
  for (const [from, to] of directed) {
    const forward = edgeKey(from, to);
    const backward = edgeKey(to, from);
    if (remaining.has(backward)) {
      remaining.delete(backward);
      continue;
    }
    remaining.set(forward, [from, to]);
  }

  const adj = new Map<string, Point[]>();
  for (const [from, to] of remaining.values()) {
    pushAdj(adj, from, to);
    pushAdj(adj, to, from);
  }

  const used = new Set<string>();
  const chains: TilemapChain[] = [];
  for (const [from, to] of remaining.values()) {
    const startKey = undirectedKey(from, to);
    if (used.has(startKey)) continue;
    const walked = walkOutline(from, adj, used, remaining.size);
    if (walked.points.length >= 3) chains.push(walked);
  }
  return chains;
}

/** Each step uses up one edge, so `edgeCount` steps finish any outline (a layer's can be long). */
function walkOutline(
  start: Point,
  adj: Map<string, Point[]>,
  used: Set<string>,
  edgeCount: number,
): TilemapChain {
  const points: Point[] = [start];
  let prev: Point | null = null;
  let curr = start;
  for (let guard = 0; guard < edgeCount; guard++) {
    const neighbors = adj.get(pointKey(curr)) ?? [];
    const next =
      neighbors.find(
        (candidate) =>
          !used.has(undirectedKey(curr, candidate)) &&
          (prev === null || pointKey(candidate) !== pointKey(prev)),
      ) ??
      neighbors.find((candidate) => !used.has(undirectedKey(curr, candidate)));
    if (!next) break;
    used.add(undirectedKey(curr, next));
    points.push(next);
    prev = curr;
    curr = next;
    if (pointKey(curr) === pointKey(start) && points.length > 2) break;
  }
  const loop =
    points.length > 2 &&
    pointKey(points[0]!) === pointKey(points[points.length - 1]!);
  const ring = loop ? points.slice(0, -1) : points;
  return { points: simplifyCollinear(ring, loop), loop };
}

function simplifyCollinear(points: Point[], loop: boolean): Point[] {
  if (points.length < 3) return points;
  const out: Point[] = [];
  const count = points.length;
  for (let i = 0; i < count; i++) {
    const prev = points[loop ? (i - 1 + count) % count : i - 1];
    const curr = points[i]!;
    const next = points[loop ? (i + 1) % count : i + 1];
    if (!prev || !next) {
      out.push(curr);
      continue;
    }
    if (collinear(prev, curr, next)) continue;
    out.push(curr);
  }
  return out.length >= 3 ? out : points;
}

function collinear(a: Point, b: Point, c: Point): boolean {
  const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
  return Math.abs(cross) < 1e-9;
}

function pushAdj(adj: Map<string, Point[]>, from: Point, to: Point): void {
  const key = pointKey(from);
  const list = adj.get(key) ?? [];
  list.push(to);
  adj.set(key, list);
}

function pointKey(point: Point): string {
  return `${point.x},${point.y}`;
}

function edgeKey(from: Point, to: Point): string {
  return `${pointKey(from)}>${pointKey(to)}`;
}

function undirectedKey(a: Point, b: Point): string {
  const ka = pointKey(a);
  const kb = pointKey(b);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

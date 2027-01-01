import { tilesetTileById, type TilesetPayload } from "./tileset-payload";
import {
  decodeTileGid,
  tilemapCellKey,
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

/** What one chunk adds to its layer's outlines: `edges` are whole-tile unit edges, `x0, y0, x1, y1` each. */
interface ChunkOutlines<T> {
  tiles: readonly number[];
  edges: number[];
  placed: T[];
  /** The chunk's whole solid tiles as rectangles, for a purpose that asks (`OutlinePurpose.insides`). */
  inside?: TilemapInside;
}

/**
 * The inside of one chunk's whole solid tiles, in the Tilemap's local space: rectangles that share no more than an edge,
 * `left, bottom, right, top` each. Edges that two of them share, across chunks too, are the same numbers, so they leave
 * no gap. The merged outlines run round them.
 */
export interface TilemapInside {
  cx: number;
  cy: number;
  rects: Float64Array;
}

/** One layer's outlines as last built. `loops` holds each merged loop's vertices by its first edge. */
interface LayerOutlines<T> {
  chunks: Map<number, ChunkOutlines<T>>;
  loops: Map<number, { ring: number[]; shape: T }>;
  shapes: T[];
}

/** How a layer's outlines become shapes of one purpose (physics or light). */
interface OutlinePurpose<T> {
  takes: (shape: Collision2DShape) => boolean;
  place: (shapes: Collision2DShape[], frame: Collision2DFrame) => T[];
  loop: (points: Point[], hole: boolean) => T;
  /** Whether each chunk's `inside` is built too. */
  insides?: boolean;
}

/**
 * A map's outlines for one purpose, kept between builds so an edit (Set Tile) reads only the chunks whose tiles it
 * changed. Pass the same cache to every build of one map; it starts over when the Tilesets, sizes or pivot differ.
 * A shape that did not change is the same object in the next result.
 */
export class TilemapOutlineCache<T> {
  private inputs: readonly unknown[] = [];
  private layers = new Map<string, LayerOutlines<T>>();

  /** The kept layers when they were built from these inputs, else none. */
  begin(inputs: readonly unknown[]): ReadonlyMap<string, LayerOutlines<T>> {
    const same = inputs.length === this.inputs.length && inputs.every((input, index) => input === this.inputs[index]);
    this.inputs = inputs;
    return same ? this.layers : new Map();
  }

  keep(layers: Map<string, LayerOutlines<T>>): void {
    this.layers = layers;
  }
}

function sameNumbers(a: readonly number[], b: readonly number[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

/**
 * One chunk's part of its layer: full-cell boxes that `takes` go to `edges` in integer grid space, so the merge is
 * exact at fractional pixels-per-unit scales, without the edges two of its own cells share; every other shape that
 * `takes` is placed with its cell's frame (Y-up, tile size, pivot on the origin; a cell's art top sits at row + 1).
 */
function chunkOutlines<T>(chunk: ChainChunk, options: LayerCollisionOptions, purpose: OutlinePurpose<T>): ChunkOutlines<T> {
  const { chunkSize, tileset, worldTileWidth, worldTileHeight, resolveGid } = options;
  const pivotX = options.pivot?.x ?? 0;
  const pivotY = options.pivot?.y ?? 0;
  const full = new Uint8Array(chunkSize * chunkSize);
  const placed: T[] = [];
  for (let cell = 0; cell < full.length; cell++) {
    const tileId = chunk.tiles[cell] ?? 0;
    if (tileId <= 0) continue;
    const resolved = resolveGid?.(tileId);
    if (resolveGid && !resolved) continue;
    const def = tilesetTileById(resolved?.tileset ?? tileset, resolved?.localId ?? tileId);
    if (!def || def.collision.length === 0) continue;
    const rest: Collision2DShape[] = [];
    for (const shape of def.collision) {
      if (!purpose.takes(shape)) continue;
      if (isFullCollision2DBox(shape)) full[cell] = 1;
      else rest.push(shape);
    }
    if (rest.length) {
      placed.push(...purpose.place(rest, {
        x: (chunk.cx * chunkSize + (cell % chunkSize) - pivotX) * worldTileWidth,
        y: (chunk.cy * chunkSize + Math.floor(cell / chunkSize) + 1 - pivotY) * worldTileHeight,
        width: worldTileWidth,
        height: worldTileHeight,
      }));
    }
  }
  const edges: number[] = [];
  const last = chunkSize - 1;
  for (let cell = 0; cell < full.length; cell++) {
    if (!full[cell]) continue;
    const lx = cell % chunkSize, ly = Math.floor(cell / chunkSize);
    const x = chunk.cx * chunkSize + lx, y = chunk.cy * chunkSize + ly;
    if (ly === 0 || !full[cell - chunkSize]) edges.push(x, y, x + 1, y);
    if (lx === last || !full[cell + 1]) edges.push(x + 1, y, x + 1, y + 1);
    if (ly === last || !full[cell + chunkSize]) edges.push(x + 1, y + 1, x, y + 1);
    if (lx === 0 || !full[cell - 1]) edges.push(x, y + 1, x, y);
  }
  if (!purpose.insides || edges.length === 0) return { tiles: chunk.tiles, edges, placed };
  const rects = fullRects(full, chunkSize);
  for (let at = 0; at < rects.length; at += 2) {
    rects[at] = (chunk.cx * chunkSize + rects[at]! - pivotX) * worldTileWidth;
    rects[at + 1] = (chunk.cy * chunkSize + rects[at + 1]! - pivotY) * worldTileHeight;
  }
  return { tiles: chunk.tiles, edges, placed, inside: { cx: chunk.cx, cy: chunk.cy, rects: Float64Array.from(rects) } };
}

/** A chunk's full cells as few rectangles, `left, bottom, right, top` each in its own cells: runs along a row, grown upward. */
function fullRects(full: Uint8Array, chunkSize: number): number[] {
  const rects: number[] = [];
  const open = Uint8Array.from(full);
  for (let cell = 0; cell < open.length; cell++) {
    if (!open[cell]) continue;
    const left = cell % chunkSize, bottom = Math.floor(cell / chunkSize);
    let right = left, top = bottom;
    while (right < chunkSize && open[bottom * chunkSize + right]) right++;
    const rowIsFull = (row: number) => {
      for (let x = left; x < right; x++) if (!open[row * chunkSize + x]) return false;
      return true;
    };
    do open.fill(0, top * chunkSize + left, top * chunkSize + right); while (++top < chunkSize && rowIsFull(top));
    rects.push(left, bottom, right, top);
  }
  return rects;
}

/**
 * A layer's shapes for one purpose. Full cells merge across all its chunks into closed loops: shared edges cancel,
 * across chunk borders too, and collinear edges collapse.
 */
function layerOutlines<T>(options: LayerCollisionOptions, purpose: OutlinePurpose<T>, previous?: LayerOutlines<T>): LayerOutlines<T> {
  const chunks = new Map<number, ChunkOutlines<T>>();
  let changed = previous?.chunks.size !== options.chunks.length;
  // Shapes follow chunk order, so a chunk that was emptied and painted again (it now comes last) is a change too.
  const order = previous?.chunks.keys();
  for (const chunk of options.chunks) {
    const key = tilemapCellKey(chunk.cx, chunk.cy);
    if (order?.next().value !== key) changed = true;
    let own = previous?.chunks.get(key);
    if (!own || !sameNumbers(own.tiles, chunk.tiles)) {
      own = chunkOutlines(chunk, options, purpose);
      changed = true;
    }
    chunks.set(key, own);
  }
  if (previous && !changed) return previous;
  const pivotX = options.pivot?.x ?? 0;
  const pivotY = options.pivot?.y ?? 0;
  const loops: LayerOutlines<T>["loops"] = new Map();
  for (const [key, ring] of mergedRings([...chunks.values()].map((chunk) => chunk.edges), options.chunkSize)) {
    const kept = previous?.loops.get(key);
    if (kept && sameNumbers(kept.ring, ring)) {
      loops.set(key, kept);
      continue;
    }
    const points: Point[] = [];
    for (let at = 0; at < ring.length; at += 2)
      points.push({ x: (ring[at]! - pivotX) * options.worldTileWidth, y: (ring[at + 1]! - pivotY) * options.worldTileHeight });
    loops.set(key, { ring, shape: purpose.loop(points, ringArea(ring) < 0) });
  }
  return { chunks, loops, shapes: [...loops.values()].map((loop) => loop.shape).concat(...[...chunks.values()].map((chunk) => chunk.placed)) };
}

const PHYSICS: OutlinePurpose<Collision2DGeometry> = {
  takes: (shape) => collision2DBlocksPhysics(shape.blocks),
  place: collision2DPhysicsGeometry,
  loop: (points) => ({ kind: "chain", points, loop: true }),
  insides: true,
};

const lightPurpose = (takes: OutlinePurpose<Collision2DOutline>["takes"]): OutlinePurpose<Collision2DOutline> => ({
  takes,
  place: collision2DLightOutlines,
  loop: (points, hole) => ({ closed: true, points: points.flatMap((point) => [point.x, point.y]), tiles: hole ? "hole" : "solid" }),
});
const LIGHT = lightPurpose((shape) => collision2DBlocksLight(shape.blocks));
const LIGHT_ONLY = lightPurpose((shape) => shape.blocks === "light");

/**
 * A layer's tile shapes that block physics, in the Tilemap's local space. Full-cell boxes merge across all its
 * chunks into chain loops: shared edges cancel, across chunk borders too, so a floor that spans a border has no edge
 * there for a body to catch on, and collinear outer edges collapse so a solid rectangle is one four-point loop
 * rather than a box per tile. Other shapes stay per tile. Map point `pivot` (tile units, default (0, 0); an
 * unbounded map's `tilemapPivot`) lands on the origin, as the chunk meshes place it.
 */
export function tilemapLayerPhysicsShapes(options: LayerCollisionOptions): Collision2DGeometry[] {
  return layerOutlines(options, PHYSICS).shapes;
}

/**
 * A layer's tile shapes that block light, as light outlines in the Tilemap's local space. Full-cell boxes merge as
 * physics merges them, but only with other light-blocking full cells, so a Physics Only tile next to a Light Only
 * one shares no edge with it. `lightOnly` keeps only Light Only shapes (an actor whose collision is switched off).
 */
export function tilemapLayerLightOutlines(options: LayerCollisionOptions & { lightOnly?: boolean }): Collision2DOutline[] {
  return layerOutlines(options, options.lightOnly ? LIGHT_ONLY : LIGHT).shapes;
}

/** The outlines of the layers of `map` that `admits`, by layer id, through `cache` when given. */
function mapOutlines<T>(
  map: TilemapPayload,
  tileset: TilesetPayload | ReadonlyMap<string, TilesetPayload>,
  worldTileWidth: number,
  worldTileHeight: number,
  admits: (layer: TilemapPayload["layers"][number]) => boolean,
  purpose: OutlinePurpose<T>,
  cache?: TilemapOutlineCache<T>,
): Map<string, LayerOutlines<T>> {
  const layers = new Map<string, LayerOutlines<T>>();
  const options = mapLayerOptions(map, tileset, worldTileWidth, worldTileHeight);
  if (!options) return layers;
  const previous = cache?.begin([
    purpose, tileset, map.chunkSize, worldTileWidth, worldTileHeight, options.pivot?.x, options.pivot?.y,
    ...map.tilesets.flatMap((entry) => [entry.guid, entry.firstGid, entry.tileCount]),
  ]);
  for (const layer of map.layers)
    if (admits(layer)) layers.set(layer.id, layerOutlines({ ...options, chunks: layer.chunks }, purpose, previous?.get(layer.id)));
  cache?.keep(layers);
  return layers;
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
  cache?: TilemapOutlineCache<Collision2DGeometry>,
): Array<{ layerId: string; geometry: Collision2DGeometry }> {
  const layers = mapOutlines(map, tileset, worldTileWidth, worldTileHeight, (layer) => layer.collision, PHYSICS, cache);
  return [...layers].flatMap(([layerId, { shapes }]) => shapes.map((geometry) => ({ layerId, geometry })));
}

/**
 * The inside of the whole solid tiles that `tilemapPhysicsShapes` only draws the outline of, by layer and chunk. With the
 * same cache a chunk no edit wrote keeps its object, and a call right after `tilemapPhysicsShapes` builds nothing.
 */
export function tilemapPhysicsInsides(
  map: TilemapPayload,
  tileset: TilesetPayload | ReadonlyMap<string, TilesetPayload>,
  worldTileWidth: number,
  worldTileHeight: number,
  cache?: TilemapOutlineCache<Collision2DGeometry>,
): Array<{ layerId: string; inside: TilemapInside }> {
  const layers = mapOutlines(map, tileset, worldTileWidth, worldTileHeight, (layer) => layer.collision, PHYSICS, cache);
  return [...layers].flatMap(([layerId, { chunks }]) => [...chunks.values()].flatMap(({ inside }) => inside ? [{ layerId, inside }] : []));
}

/** Every light outline of the map's Blocks Light layers, merged per layer, in the Tilemap's local space. */
export function tilemapLightOutlines(
  map: TilemapPayload,
  tileset: TilesetPayload | ReadonlyMap<string, TilesetPayload>,
  worldTileWidth: number,
  worldTileHeight: number,
  options: { lightOnly?: boolean; cache?: TilemapOutlineCache<Collision2DOutline> } = {},
): Collision2DOutline[] {
  const layers = mapOutlines(map, tileset, worldTileWidth, worldTileHeight, (layer) => layer.blocksLight,
    options.lightOnly ? LIGHT_ONLY : LIGHT, options.cache);
  return [...layers.values()].flatMap((layer) => layer.shapes);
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

/** One key for a unit edge in either direction, the same whatever else is painted. */
function edgeKey(x0: number, y0: number, x1: number, y1: number): number {
  return tilemapCellKey(Math.min(x0, x1), Math.min(y0, y1)) * 2 + (y0 === y1 ? 0 : 1);
}

/**
 * The closed loops around all chunks' cells, as corner vertices (`x, y` pairs) by `edgeKey` of the loop's first edge.
 * Two chunks' cells share an edge only on a chunk border, once in each direction. Every loop runs with its solid cells on
 * the left, so one round solid cells turns counter-clockwise (`ringArea` above 0) and one round a hole clockwise; where
 * two cells meet only at a corner, each keeps to its own.
 */
function mergedRings(chunkEdges: readonly (readonly number[])[], chunkSize: number): Map<number, number[]> {
  const edges: number[] = [];
  const cancelled: number[] = [];
  const border = new Map<number, number>();
  for (const own of chunkEdges) {
    for (let at = 0; at < own.length; at += 4) {
      const x0 = own[at]!, y0 = own[at + 1]!, x1 = own[at + 2]!, y1 = own[at + 3]!;
      if ((y0 === y1 ? y0 : x0) % chunkSize === 0) {
        const key = edgeKey(x0, y0, x1, y1);
        const opposite = border.get(key);
        if (opposite !== undefined) {
          cancelled.push(opposite);
          continue;
        }
        border.set(key, edges.length);
      }
      edges.push(x0, y0, x1, y1);
    }
  }
  // One flag per edge, set once cancelled or walked.
  const used = new Uint8Array(edges.length / 4);
  for (const edge of cancelled) used[edge / 4] = 1;
  // The edge leaving each vertex, by its position in `edges`; the second one where two cells meet at a corner.
  const leaving = new Map<number, number>(), crossing = new Map<number, number>();
  for (let edge = 0; edge < edges.length; edge += 4) {
    if (used[edge / 4]) continue;
    const vertex = tilemapCellKey(edges[edge]!, edges[edge + 1]!);
    (leaving.has(vertex) ? crossing : leaving).set(vertex, edge);
  }
  const rings = new Map<number, number[]>();
  for (let first = 0; first < edges.length; first += 4) {
    if (used[first / 4]) continue;
    const ring: number[] = [];
    let edge = first;
    do {
      used[edge / 4] = 1;
      const x = edges[edge + 2]!, y = edges[edge + 3]!, dx = x - edges[edge]!, dy = y - edges[edge + 1]!;
      const vertex = tilemapCellKey(x, y), other = crossing.get(vertex);
      let next = leaving.get(vertex)!;
      // Left, round the same cell.
      if (other !== undefined && (edges[next + 2]! - x !== -dy || edges[next + 3]! - y !== dx)) next = other;
      // Only corners stay.
      if (edges[next + 2]! - x !== dx || edges[next + 3]! - y !== dy) ring.push(x, y);
      edge = next;
    } while (edge !== first);
    // From the first edge's own start when that is a corner.
    if (ring.at(-2) === edges[first] && ring.at(-1) === edges[first + 1]) ring.unshift(...ring.splice(-2));
    rings.set(edgeKey(edges[first]!, edges[first + 1]!, edges[first + 2]!, edges[first + 3]!), ring);
  }
  return rings;
}

/** Twice a ring's area, above 0 when it turns counter-clockwise. */
function ringArea(ring: readonly number[]): number {
  let area = 0;
  for (let at = 0; at < ring.length; at += 2) {
    const next = (at + 2) % ring.length;
    area += ring[at]! * ring[next + 1]! - ring[next]! * ring[at + 1]!;
  }
  return area;
}

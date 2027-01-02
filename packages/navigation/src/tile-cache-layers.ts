import type { NavPoint } from "./types";

/** An axis-aligned box, as Detour compares an obstacle with a tile layer. */
export type LayerBounds = { min: NavPoint; max: NavPoint };

/**
 * Recast's tile-cache export (`exportTileCache`), little-endian: `TSET`, its version and how many layers follow, the
 * navmesh's parameters (28 bytes), the tile cache's (52 bytes), then each layer as a reference, a byte count and its
 * data, which starts with Detour's layer header (`DTLR`).
 */
const EXPORT_MAGIC = 0x54534554;
const LAYER_COUNT = 8;
const CACHE_PARAMS = 40;
const FIRST_LAYER = 92;
const LAYER_MAGIC = 0x44544c52;
/** Two bounds closer than this many cells count as touching: Detour compares them in single precision. */
const TOUCH_SLACK = 1e-3;

/** A tile by its place along X and Z, each of which Detour counts in 32 bits and no mesh has near as many of. */
const tileKey = (x: number, z: number): number => z * 2 ** 26 + x;

/**
 * The walkable layers of a tile-cache bake, read from its bytes since Recast's bindings do not hand them out: one per
 * storey of each tile, with the bounds Detour looks an obstacle's layers up by (`dtTileCache::queryTiles`).
 */
export class TileCacheLayers {
  /** The corner the cells count from. */
  readonly origin: NavPoint;
  readonly cellSize: number;
  readonly cellHeight: number;
  /** A tile's side in world units. */
  readonly tileSize: number;
  /** Obstacles the tile cache has places for. */
  readonly maxObstacles: number;
  /** The bounds of all layers: where there is any ground. */
  readonly extent: LayerBounds = {
    min: { x: Infinity, y: Infinity, z: Infinity }, max: { x: -Infinity, y: -Infinity, z: -Infinity },
  };
  private readonly bounds: LayerBounds[] = [];
  /** Layer numbers by tile (`tileKey`). */
  private readonly tiles = new Map<number, number[]>();
  /** The last tile along X and Z; the first is 0. */
  private readonly lastTile = { x: -1, z: -1 };

  constructor(data: Uint8Array) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const int = (at: number) => view.getInt32(at, true);
    const float = (at: number) => view.getFloat32(at, true);
    if (int(0) !== EXPORT_MAGIC) throw new Error("The NavMesh's tile cache cannot be read. Bake it again.");
    this.origin = { x: float(CACHE_PARAMS), y: float(CACHE_PARAMS + 4), z: float(CACHE_PARAMS + 8) };
    this.cellSize = float(CACHE_PARAMS + 12);
    this.cellHeight = float(CACHE_PARAMS + 16);
    this.tileSize = int(CACHE_PARAMS + 20) * this.cellSize;
    this.maxObstacles = int(CACHE_PARAMS + 48);
    let at = FIRST_LAYER;
    for (let index = 0; index < int(LAYER_COUNT); index += 1) {
      const header = at + 8;
      if (int(header) !== LAYER_MAGIC) throw new Error("The NavMesh's tile cache cannot be read. Bake it again.");
      const cell = (offset: number) => view.getUint8(header + offset) * this.cellSize;
      const x = float(header + 20), z = float(header + 28);
      // Detour tightens a layer to its walkable cells.
      const min = { x: x + cell(50), y: float(header + 24), z: z + cell(52) };
      const max = { x: x + cell(51) + this.cellSize, y: float(header + 36), z: z + cell(53) + this.cellSize };
      this.bounds.push({ min, max });
      for (const axis of ["x", "y", "z"] as const) {
        this.extent.min[axis] = Math.min(this.extent.min[axis], min[axis]);
        this.extent.max[axis] = Math.max(this.extent.max[axis], max[axis]);
      }
      const tileX = int(header + 8), tileZ = int(header + 12);
      const tile = this.tiles.get(tileKey(tileX, tileZ));
      if (tile) tile.push(index);
      else this.tiles.set(tileKey(tileX, tileZ), [index]);
      this.lastTile.x = Math.max(this.lastTile.x, tileX);
      this.lastTile.z = Math.max(this.lastTile.z, tileZ);
      at = header + int(at + 4);
    }
  }

  /** The numbers of the layers `bounds` touches. */
  touched({ min, max }: LayerBounds): number[] {
    const slack = this.cellSize * TOUCH_SLACK;
    const layers: number[] = [];
    const { origin, tileSize, lastTile } = this;
    const firstX = Math.max(0, Math.floor((min.x - slack - origin.x) / tileSize)), lastX = Math.min(lastTile.x, Math.floor((max.x + slack - origin.x) / tileSize));
    const firstZ = Math.max(0, Math.floor((min.z - slack - origin.z) / tileSize)), lastZ = Math.min(lastTile.z, Math.floor((max.z + slack - origin.z) / tileSize));
    for (let z = firstZ; z <= lastZ; z += 1) {
      for (let x = firstX; x <= lastX; x += 1) {
        const tile = this.tiles.get(tileKey(x, z));
        if (tile) for (let at = 0; at < tile.length; at += 1) {
          const index = tile[at]!, layer = this.bounds[index]!;
          if (layer.min.x <= max.x + slack && layer.max.x >= min.x - slack &&
            layer.min.y <= max.y + slack && layer.max.y >= min.y - slack &&
            layer.min.z <= max.z + slack && layer.max.z >= min.z - slack) layers.push(index);
        }
      }
    }
    return layers;
  }

  /** The heights layer `index` spans. */
  heights(index: number): { min: number; max: number } {
    const { min, max } = this.bounds[index]!;
    return { min: min.y, max: max.y };
  }
}

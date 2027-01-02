import type { NavTileSource } from "./tile-input";

/** One square of the grid that something reaches into. */
export interface NavTile {
  readonly x: number;
  readonly z: number;
  /** What reaches into it, its border included. */
  readonly sources: NavTileSource[];
  /** It waits to be built, for the first time or again. */
  waiting: boolean;
  /** It has been built: the mesh shows the ground as it was then. */
  built: boolean;
  /** Squared distance in tiles to the place the waiting tiles are sorted around. */
  distance: number;
}

/** The rectangle tiles may lie in, in Recast's space. */
export interface NavTileLimits { minX: number; minZ: number; maxX: number; maxZ: number }

/** Tile coordinates reach this far to each side of the origin, so that two of them share one small integer. */
const REACH = 1 << 14;
const keyOf = (x: number, z: number): number => (x + REACH) * (2 * REACH) + z + REACH;
const within = (x: number, z: number): boolean => x >= -REACH && x < REACH && z >= -REACH && z < REACH;

/**
 * Places that want ground, nearest first: the waiting destinations and the agents (`near`), then the ways of agents
 * without a route (`ways`), then the player. Its lists are written over each time.
 */
export class NavTileDemand {
  /** x, z for each. */
  readonly near: number[] = [];
  /** From x, z to x, z for each. */
  readonly ways: number[] = [];
  playerX = 0;
  playerZ = 0;

  clear(): void {
    this.near.length = 0;
    this.ways.length = 0;
  }
}

/**
 * The fixed grid of a Dynamic NavMesh: squares of one size counted from the world's origin, whatever comes, goes or
 * turns, so that tiles always fit together. It knows what reaches into each tile, which tiles wait to be built and
 * which of them is next. A tile waits once however many changes touched it, and with none waiting nothing is walked.
 */
export class NavTileGrid {
  private readonly tiles = new Map<number, NavTile>();
  /** Waiting tiles, the nearest to the player last. Some were built since as another's choice; they are skipped. */
  private readonly queue: NavTile[] = [];
  private sorted = true;
  private sortedX = Number.NaN;
  private sortedZ = Number.NaN;
  private waitingCount = 0;
  private unbuiltCount = 0;
  /** A source reached into more tiles than the mesh can hold, and the farthest ones were left out. */
  overflowed = false;
  readonly side: number;
  private readonly border: number;
  private readonly maxTiles: number;
  private readonly limits: NavTileLimits | null;

  constructor(side: number, border: number, maxTiles: number, limits: NavTileLimits | null) {
    this.side = side;
    this.border = border;
    this.maxTiles = maxTiles;
    this.limits = limits;
  }

  /** Tiles that wait to be built, for the first time or again. */
  get waiting(): number { return this.waitingCount; }
  /** Tiles among them that were never built, so nobody knows what ground they have. */
  get unbuilt(): number { return this.unbuiltCount; }

  tileOf(value: number): number { return Math.floor(value / this.side); }

  at(x: number, z: number): NavTile | undefined {
    return within(x, z) ? this.tiles.get(keyOf(x, z)) : undefined;
  }

  /** Counts `source` in for every tile it reaches into, outward from the tile of `fromX`, `fromZ`, and has them built. */
  add(source: NavTileSource, fromX = 0, fromZ = 0): void {
    const range = this.rangeOf(source);
    if (!range) return;
    const { x0, z0, x1, z1 } = range;
    const visit = (x: number, z: number): void => {
      const key = keyOf(x, z);
      let tile = this.tiles.get(key);
      if (!tile) {
        if (this.tiles.size >= this.maxTiles) { this.overflowed = true; return; }
        tile = { x, z, sources: [], waiting: false, built: false, distance: 0 };
        this.tiles.set(key, tile);
      }
      tile.sources.push(source);
      this.want(tile);
    };
    if (this.tiles.size + (x1 - x0 + 1) * (z1 - z0 + 1) <= this.maxTiles) {
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) visit(x, z);
      return;
    }
    // Not all of it may fit, so what is near the player comes first: square rings around the nearest tile it has.
    const centreX = Math.min(x1, Math.max(x0, this.tileOf(fromX))), centreZ = Math.min(z1, Math.max(z0, this.tileOf(fromZ)));
    const rings = Math.max(centreX - x0, x1 - centreX, centreZ - z0, z1 - centreZ);
    for (let ring = 0; ring <= rings; ring++) {
      for (let z = Math.max(z0, centreZ - ring); z <= Math.min(z1, centreZ + ring); z++) {
        const edge = Math.abs(z - centreZ) === ring;
        for (let x = edge ? Math.max(x0, centreX - ring) : centreX - ring; x <= Math.min(x1, centreX + ring); x += edge ? 1 : Math.max(1, ring * 2)) {
          if (x >= x0) visit(x, z);
        }
      }
    }
  }

  /** Takes `source` out of every tile it reaches into, and has them built again without it. */
  remove(source: NavTileSource): void {
    const range = this.rangeOf(source);
    if (!range) return;
    for (let z = range.z0; z <= range.z1; z++) for (let x = range.x0; x <= range.x1; x++) {
      const tile = this.tiles.get(keyOf(x, z));
      const index = tile ? tile.sources.indexOf(source) : -1;
      if (!tile || index < 0) continue;
      tile.sources.splice(index, 1);
      this.want(tile);
    }
  }

  private want(tile: NavTile): void {
    if (tile.waiting) return;
    tile.waiting = true;
    this.waitingCount++;
    if (!tile.built) this.unbuiltCount++;
    this.queue.push(tile);
    this.sorted = false;
  }

  /** `tile` has been built; one that nothing reaches into any more leaves the grid. */
  done(tile: NavTile): void {
    if (!tile.waiting) return;
    tile.waiting = false;
    this.waitingCount--;
    if (!tile.built) this.unbuiltCount--;
    tile.built = true;
    if (tile.sources.length === 0) this.tiles.delete(keyOf(tile.x, tile.z));
    if (this.waitingCount === 0) this.queue.length = 0;
  }

  private rangeOf(source: NavTileSource): { x0: number; z0: number; x1: number; z1: number } | null {
    const { border, limits } = this;
    let { minX, minZ, maxX, maxZ } = source;
    if (!(minX <= maxX && minZ <= maxZ && Number.isFinite(maxX - minX) && Number.isFinite(maxZ - minZ))) return null;
    minX -= border; minZ -= border; maxX += border; maxZ += border;
    if (limits) {
      minX = Math.max(minX, limits.minX); minZ = Math.max(minZ, limits.minZ);
      // A limit on a tile's very edge ends before the next tile.
      maxX = Math.min(maxX, limits.maxX - 1e-3); maxZ = Math.min(maxZ, limits.maxZ - 1e-3);
      if (minX > maxX || minZ > maxZ) return null;
    }
    const x0 = Math.max(-REACH, this.tileOf(minX)), z0 = Math.max(-REACH, this.tileOf(minZ));
    const x1 = Math.min(REACH - 1, this.tileOf(maxX)), z1 = Math.min(REACH - 1, this.tileOf(maxZ));
    return x0 <= x1 && z0 <= z1 ? { x0, z0, x1, z1 } : null;
  }

  /** Whether a tile that was never built lies within `reach` of a place, so that ground may still appear there. */
  unknownNear(x: number, z: number, reach: number): boolean {
    if (this.unbuiltCount === 0) return false;
    const x1 = this.tileOf(x + reach), z1 = this.tileOf(z + reach);
    for (let tz = this.tileOf(z - reach); tz <= z1; tz++) for (let tx = this.tileOf(x - reach); tx <= x1; tx++) {
      const tile = this.at(tx, tz);
      if (tile && !tile.built) return true;
    }
    return false;
  }

  /** The waiting tile to build now, or null: under and around what `demand` names, in its order, then nearest to the player. */
  next(demand: NavTileDemand, rings: number): NavTile | null {
    if (this.waitingCount === 0) return null;
    return this.nearest(demand.near, rings) ?? this.onTheWay(demand.ways) ?? this.nearestToPlayer(demand);
  }

  /** The first waiting tile under any of the places, else the first one ring around them, and so on. */
  nearest(places: readonly number[], rings: number): NavTile | null {
    for (let ring = 0; ring <= rings; ring++) {
      for (let place = 0; place < places.length; place += 2) {
        const cx = this.tileOf(places[place]!), cz = this.tileOf(places[place + 1]!);
        for (let z = cz - ring; z <= cz + ring; z++) {
          const step = ring === 0 || z === cz - ring || z === cz + ring ? 1 : ring * 2;
          for (let x = cx - ring; x <= cx + ring; x += step) {
            const tile = this.at(x, z);
            if (tile?.waiting) return tile;
          }
        }
      }
    }
    return null;
  }

  /** The first waiting tile on a straight line from an agent to where it goes. */
  private onTheWay(ways: readonly number[]): NavTile | null {
    for (let way = 0; way < ways.length; way += 4) {
      const fromX = ways[way]!, fromZ = ways[way + 1]!, alongX = ways[way + 2]! - fromX, alongZ = ways[way + 3]! - fromZ;
      // Half a tile a step leaves out a corner the line cuts at most.
      const steps = Math.min(4 * REACH, Math.ceil(Math.max(Math.abs(alongX), Math.abs(alongZ)) / this.side * 2));
      for (let step = 0; step <= steps; step++) {
        const part = steps === 0 ? 0 : step / steps;
        const tile = this.at(this.tileOf(fromX + alongX * part), this.tileOf(fromZ + alongZ * part));
        if (tile?.waiting) return tile;
      }
    }
    return null;
  }

  private nearestToPlayer({ playerX, playerZ }: NavTileDemand): NavTile | null {
    const x = this.tileOf(playerX), z = this.tileOf(playerZ), { queue } = this;
    if (!this.sorted || x !== this.sortedX || z !== this.sortedZ) {
      let kept = 0;
      for (const tile of queue) {
        if (!tile.waiting) continue;
        tile.distance = (tile.x - x) ** 2 + (tile.z - z) ** 2;
        queue[kept++] = tile;
      }
      queue.length = kept;
      queue.sort(farthestFirst);
      this.sorted = true;
      this.sortedX = x;
      this.sortedZ = z;
    }
    while (queue.length > 0) {
      const tile = queue[queue.length - 1]!;
      if (tile.waiting) return tile;
      queue.pop();
    }
    return null;
  }
}

/** The farthest first; tiles equally far in one order on every device. */
const farthestFirst = (a: NavTile, b: NavTile): number => b.distance - a.distance || b.z - a.z || b.x - a.x;

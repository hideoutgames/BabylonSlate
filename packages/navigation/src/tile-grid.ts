import type { NavTileSource } from "./tile-input";

/** One square of the grid that the mesh holds, or will once it is built. */
export interface NavTile {
  readonly x: number;
  readonly z: number;
  /** It waits to be built, for the first time or again. */
  waiting: boolean;
  /** It has been built: the mesh shows the ground as it was then. */
  built: boolean;
  /** Squared distance in tiles to the player, as it was last asked for. */
  distance: number;
}

/** The rectangle tiles may lie in, in Recast's space. */
export interface NavTileLimits { minX: number; minZ: number; maxX: number; maxZ: number }

/** Tile coordinates reach this far to each side of the origin, so that two of them share one small integer. */
const REACH = 1 << 14;
const keyOf = (x: number, z: number): number => (x + REACH) * (2 * REACH) + z + REACH;
const within = (x: number, z: number): boolean => x >= -REACH && x < REACH && z >= -REACH && z < REACH;

/** A source over more tiles than this is asked whether it reaches a tile, and never walked tile by tile. */
const WIDE_TILES = 1024;
/** Tiles let go of together when the mesh is full, so that finding the farthest is rare. */
const LET_GO = 256;
/** A tile is given up only for one this much nearer to the player, in tiles: two at one distance do not take turns. */
const NEARER = 2;

/** The tiles a source reaches into, its border included. */
interface TileRange { x0: number; z0: number; x1: number; z1: number }
interface WideSource extends TileRange { source: NavTileSource }

const covers = ({ x0, z0, x1, z1 }: TileRange, x: number, z: number): boolean => x >= x0 && x <= x1 && z >= z0 && z <= z1;
const isWide = ({ x0, z0, x1, z1 }: TileRange): boolean => (x1 - x0 + 1) * (z1 - z0 + 1) > WIDE_TILES;

/** The farthest first; tiles equally far in one order on every device. */
const farthestFirst = (a: NavTile, b: NavTile): number => b.distance - a.distance || b.z - a.z || b.x - a.x;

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
 * The fixed grid of a Dynamic NavMesh: squares of one size from one place on (`start`), whatever comes, goes or
 * turns, so that tiles always fit together. It knows what reaches into each square, which tiles wait to be built and
 * which of them is next. A tile waits once however many changes touched it.
 *
 * A level may have more squares than the mesh can hold. Then it holds the ones around the agents and nearest to the
 * player, and as the player moves lets go of the farthest (`letGo`) for nearer ones.
 */
export class NavTileGrid {
  private readonly tiles = new Map<number, NavTile>();
  /** What reaches into each square, but for the wide sources. */
  private readonly narrow = new Map<number, NavTileSource[]>();
  private readonly wide: WideSource[] = [];
  /** The box around every narrow source there ever was: it only bounds a search. */
  private narrowBox: TileRange | null = null;
  /** Waiting tiles, the nearest to the player last. Some were built since as another's choice; they are skipped. */
  private readonly queue: NavTile[] = [];
  private sorted = true;
  private sortedX = Number.NaN;
  private sortedZ = Number.NaN;
  private waitingCount = 0;
  /** Squares with something in them may have no tile yet: wide sources', and what found the mesh full. */
  private hidden = false;
  /** Square rings around `scanX`, `scanZ` in which every square with something in it has its tile. */
  private scanned = 0;
  private scanX = Number.NaN;
  private scanZ = Number.NaN;
  private scanDone = false;
  /** The level has more squares than the mesh holds. */
  full = false;
  readonly start: number;
  readonly side: number;
  private readonly border: number;
  private readonly maxTiles: number;
  private readonly limits: NavTileLimits | null;
  private readonly letGo: (tile: NavTile) => void;

  constructor(start: number, side: number, border: number, maxTiles: number, limits: NavTileLimits | null, letGo: (tile: NavTile) => void) {
    this.start = start;
    this.side = side;
    this.border = border;
    this.maxTiles = maxTiles;
    this.limits = limits;
    this.letGo = letGo;
  }

  /** Tiles that wait to be built, for the first time or again. */
  get waiting(): number { return this.waitingCount; }
  /** Nothing waits, and nothing will until a source changes, wherever anyone goes. */
  get settled(): boolean { return this.waitingCount === 0 && !this.hidden; }

  /** There is a tile to build now, wherever the player is; else one may only come as someone moves. */
  get building(): boolean { return this.waitingCount > 0 || (this.hidden && !this.scanDone); }

  tileOf(value: number): number { return Math.floor((value - this.start) / this.side); }

  at(x: number, z: number): NavTile | undefined {
    return within(x, z) ? this.tiles.get(keyOf(x, z)) : undefined;
  }

  /** Whether something reaches into a square, so that it may have ground. */
  private hasSomething(x: number, z: number): boolean {
    if (!within(x, z)) return false;
    if (this.narrow.has(keyOf(x, z))) return true;
    for (let index = 0; index < this.wide.length; index++) if (covers(this.wide[index]!, x, z)) return true;
    return false;
  }

  /** Calls `visit` with everything that reaches into a tile. */
  eachSource(tile: NavTile, visit: (source: NavTileSource) => void): void {
    const narrow = this.narrow.get(keyOf(tile.x, tile.z));
    if (narrow) for (let index = 0; index < narrow.length; index++) visit(narrow[index]!);
    for (let index = 0; index < this.wide.length; index++) if (covers(this.wide[index]!, tile.x, tile.z)) visit(this.wide[index]!.source);
  }

  /** Counts `source` in, and has the tiles it reaches into built. */
  add(source: NavTileSource): void {
    const range = this.rangeOf(source);
    if (!range) return;
    if (isWide(range)) {
      this.wide.push({ ...range, source });
      this.hideSome();
      this.wantWithin(range);
      return;
    }
    const box = this.narrowBox;
    this.narrowBox = box ? { x0: Math.min(box.x0, range.x0), z0: Math.min(box.z0, range.z0), x1: Math.max(box.x1, range.x1), z1: Math.max(box.z1, range.z1) } : range;
    for (let z = range.z0; z <= range.z1; z++) for (let x = range.x0; x <= range.x1; x++) {
      const key = keyOf(x, z), list = this.narrow.get(key);
      if (list) list.push(source);
      else this.narrow.set(key, [source]);
      const tile = this.tiles.get(key);
      if (tile) this.want(tile);
      else if (this.tiles.size < this.maxTiles) this.create(x, z);
      else {
        this.full = true;
        this.hideSome();
      }
    }
  }

  /** Squares came that have no tile yet: they are looked for from the player outward again (`scanAround`). */
  private hideSome(): void {
    this.hidden = true;
    this.scanDone = false;
    this.scanned = 0;
  }

  /** Takes `source` out, and has the tiles it reached into built again without it. */
  remove(source: NavTileSource): void {
    const range = this.rangeOf(source);
    if (!range) return;
    if (isWide(range)) {
      const index = this.wide.findIndex((entry) => entry.source === source);
      if (index < 0) return;
      this.wide.splice(index, 1);
      this.wantWithin(range);
      return;
    }
    for (let z = range.z0; z <= range.z1; z++) for (let x = range.x0; x <= range.x1; x++) {
      const key = keyOf(x, z), list = this.narrow.get(key), index = list ? list.indexOf(source) : -1;
      if (!list || index < 0) continue;
      if (list.length === 1) this.narrow.delete(key);
      else list.splice(index, 1);
      const tile = this.tiles.get(key);
      if (tile) this.want(tile);
    }
  }

  /** Has the tiles there are in a wide range built again: as many steps as the mesh has tiles, however wide it is. */
  private wantWithin(range: TileRange): void {
    for (const tile of this.tiles.values()) if (covers(range, tile.x, tile.z)) this.want(tile);
  }

  private create(x: number, z: number): NavTile {
    const tile: NavTile = { x, z, waiting: false, built: false, distance: 0 };
    this.tiles.set(keyOf(x, z), tile);
    this.want(tile);
    return tile;
  }

  private want(tile: NavTile): void {
    if (tile.waiting) return;
    tile.waiting = true;
    this.waitingCount++;
    this.queue.push(tile);
    this.sorted = false;
  }

  /** `tile` has been built; one that nothing reaches into any more leaves the grid. */
  done(tile: NavTile): void {
    if (!tile.waiting) return;
    tile.waiting = false;
    this.waitingCount--;
    tile.built = true;
    if (!this.hasSomething(tile.x, tile.z)) this.tiles.delete(keyOf(tile.x, tile.z));
    if (this.waitingCount === 0) this.queue.length = 0;
  }

  private rangeOf(source: NavTileSource): TileRange | null {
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

  /** Nobody knows yet what ground a square has: something reaches into it, and it was never built or was let go of. */
  private unknown(x: number, z: number): boolean {
    const tile = this.at(x, z);
    return tile ? !tile.built : this.hidden && this.hasSomething(x, z);
  }

  /** Whether ground may still appear within `reach` of a place, because a tile there was never built. */
  unknownNear(x: number, z: number, reach: number): boolean {
    if (this.settled) return false;
    const x1 = this.tileOf(x + reach), z1 = this.tileOf(z + reach);
    for (let tz = this.tileOf(z - reach); tz <= z1; tz++) for (let tx = this.tileOf(x - reach); tx <= x1; tx++) if (this.unknown(tx, tz)) return true;
    return false;
  }

  /** Whether a tile within `rings` of the straight way between two places was never built, so that a route may still appear. */
  unknownAlong(fromX: number, fromZ: number, toX: number, toZ: number, rings: number): boolean {
    return !this.settled && this.alongWay(fromX, fromZ, toX, toZ, rings, (x, z) => this.unknown(x, z));
  }

  /** The waiting tile to build now, or null: under and around what `demand` names, in its order, then nearest to the player. */
  next(demand: NavTileDemand, rings: number, wayRings: number): NavTile | null {
    if (this.settled) return null;
    return this.nearest(demand, rings) ?? this.onTheWay(demand, wayRings) ?? this.nearestToPlayer(demand);
  }

  /** The tile of a square if it waits to be built. A square without one gets it, for which the mesh makes room. */
  private waitingAt(x: number, z: number, demand: NavTileDemand): NavTile | null {
    const tile = this.at(x, z);
    if (tile) return tile.waiting ? tile : null;
    return this.hidden && this.hasSomething(x, z) && this.makeRoom(0, demand) ? this.create(x, z) : null;
  }

  /** The first waiting tile under any of the near places, else the first one ring around them, and so on. */
  nearest(demand: NavTileDemand, rings: number): NavTile | null {
    const places = demand.near;
    for (let ring = 0; ring <= rings; ring++) {
      for (let place = 0; place < places.length; place += 2) {
        const cx = this.tileOf(places[place]!), cz = this.tileOf(places[place + 1]!);
        for (let z = cz - ring; z <= cz + ring; z++) {
          const step = ring === 0 || z === cz - ring || z === cz + ring ? 1 : ring * 2;
          for (let x = cx - ring; x <= cx + ring; x += step) {
            const tile = this.waitingAt(x, z, demand);
            if (tile) return tile;
          }
        }
      }
    }
    return null;
  }

  /** The first waiting tile on a straight line from an agent to where it goes, else beside that line, ever farther out. */
  private onTheWay(demand: NavTileDemand, rings: number): NavTile | null {
    const { ways } = demand;
    let found: NavTile | null = null;
    for (let way = 0; way < ways.length && !found; way += 4) {
      this.alongWay(ways[way]!, ways[way + 1]!, ways[way + 2]!, ways[way + 3]!, rings, (x, z) => (found = this.waitingAt(x, z, demand)) !== null);
    }
    return found;
  }

  /** Visits the squares on a straight way, then those a ring around it and so on, until `visit` is true. */
  private alongWay(fromX: number, fromZ: number, toX: number, toZ: number, rings: number, visit: (x: number, z: number) => boolean): boolean {
    const alongX = toX - fromX, alongZ = toZ - fromZ;
    // Half a tile a step leaves out a corner the line cuts at most.
    const steps = Math.min(4 * REACH, Math.ceil(Math.max(Math.abs(alongX), Math.abs(alongZ)) / this.side * 2));
    for (let ring = 0; ring <= rings; ring++) {
      let lastX = Number.NaN, lastZ = Number.NaN;
      for (let step = 0; step <= steps; step++) {
        const part = steps === 0 ? 0 : step / steps, cx = this.tileOf(fromX + alongX * part), cz = this.tileOf(fromZ + alongZ * part);
        if (cx === lastX && cz === lastZ) continue;
        lastX = cx;
        lastZ = cz;
        for (let z = cz - ring; z <= cz + ring; z++) {
          const stride = ring === 0 || z === cz - ring || z === cz + ring ? 1 : ring * 2;
          for (let x = cx - ring; x <= cx + ring; x += stride) if (visit(x, z)) return true;
        }
      }
    }
    return false;
  }

  private nearestToPlayer(demand: NavTileDemand): NavTile | null {
    const x = this.tileOf(demand.playerX), z = this.tileOf(demand.playerZ), { queue } = this;
    if (this.hidden) this.scanAround(x, z, demand);
    if (this.waitingCount === 0) return null;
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

  /**
   * Gives tiles to the squares around the player that have none, a ring at a time and only when nothing else waits: the
   * nearest come first, and a level of any size costs what is near. Ends where the mesh is full of nearer ones, or where
   * nothing of the level lies farther out.
   */
  private scanAround(x: number, z: number, demand: NavTileDemand): void {
    if (!(Math.abs(x - this.scanX) <= NEARER && Math.abs(z - this.scanZ) <= NEARER)) {
      this.scanX = x;
      this.scanZ = z;
      this.scanned = 0;
      this.scanDone = false;
    }
    const { scanX: cx, scanZ: cz } = this;
    while (!this.scanDone && this.waitingCount === 0) {
      const ring = this.scanned;
      if (ring > this.extentFrom(cx, cz)) {
        this.scanDone = true;
        // Every square has its tile: until something is added there is nothing left to look for.
        if (!this.full) this.hidden = false;
        return;
      }
      for (let tz = cz - ring; tz <= cz + ring; tz++) {
        const step = ring === 0 || tz === cz - ring || tz === cz + ring ? 1 : ring * 2;
        for (let tx = cx - ring; tx <= cx + ring; tx += step) {
          if (this.at(tx, tz) || !this.hasSomething(tx, tz)) continue;
          if (!this.makeRoom((tx - cx) ** 2 + (tz - cz) ** 2, demand)) {
            this.scanDone = true;
            return;
          }
          this.create(tx, tz);
        }
      }
      this.scanned = ring + 1;
    }
  }

  /** Rings around a square beyond which nothing of the level lies. */
  private extentFrom(x: number, z: number): number {
    let extent = -1;
    const reach = ({ x0, z0, x1, z1 }: TileRange) => { extent = Math.max(extent, x - x0, x1 - x, z - z0, z1 - z); };
    for (const range of this.wide) reach(range);
    if (this.full && this.narrowBox) reach(this.narrowBox);
    return extent;
  }

  /**
   * Whether the mesh has a place for a tile at a squared distance from the player. When it is full it lets go of the
   * farthest ones, but of none within a ring of an agent and of none that is not clearly farther.
   */
  private makeRoom(distance: number, demand: NavTileDemand): boolean {
    if (this.tiles.size < this.maxTiles) return true;
    this.full = this.hidden = true;
    const px = this.tileOf(demand.playerX), pz = this.tileOf(demand.playerZ), least = (Math.sqrt(distance) + NEARER) ** 2;
    const kept = new Set<number>();
    for (let place = 0; place < demand.near.length; place += 2) {
      const cx = this.tileOf(demand.near[place]!), cz = this.tileOf(demand.near[place + 1]!);
      for (let z = cz - 1; z <= cz + 1; z++) for (let x = cx - 1; x <= cx + 1; x++) if (within(x, z)) kept.add(keyOf(x, z));
    }
    const far: NavTile[] = [];
    for (const [key, tile] of this.tiles) {
      tile.distance = (tile.x - px) ** 2 + (tile.z - pz) ** 2;
      if (tile.distance > least && !kept.has(key)) far.push(tile);
    }
    far.sort(farthestFirst);
    for (let index = 0; index < far.length && index < LET_GO; index++) {
      const tile = far[index]!;
      if (tile.waiting) {
        tile.waiting = false;
        this.waitingCount--;
      }
      this.tiles.delete(keyOf(tile.x, tile.z));
      if (tile.built) this.letGo(tile);
    }
    // The distances are now to this player's tile, which the queue may not be sorted for.
    this.sorted = false;
    return far.length > 0;
  }
}

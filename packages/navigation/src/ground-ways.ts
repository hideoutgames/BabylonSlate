import { Detour, type NavMesh } from "@recast-navigation/core";
import type { DynamicNavMesh } from "./dynamic-navmesh";
import { DYNAMIC_NAVMESH } from "./dynamic-tuning";
import { tileKey } from "./tile-grid";
import type { NavPoint } from "./types";

/** In a polygon's edge: it lies on the edge of its tile, and beside which tile. */
const EXTERNAL = 0x8000;
/** The tile beside a tile's side, by Detour's number for that side. */
const BESIDE: Readonly<Record<number, readonly [number, number]>> = { 0: [1, 0], 2: [0, 1], 4: [-1, 0], 6: [0, -1] };

/**
 * The ground that hangs together with one polygon, found a few polygons at a time as tiles are built, and where it ends
 * at a tile that was never built (`open`). With no such end it is closed: nothing leads off it, whatever else comes.
 */
class GroundFlood {
  readonly seen: Set<number>;
  readonly tiles = new Set<number>();
  /** Tiles never built that this ground reaches, and its polygons on their edge. */
  readonly open = new Map<number, number[]>();
  /** A tile of it was built again: its polygons are others now. */
  stale = false;
  /** Where those that ask want to get. */
  readonly goal: NavPoint;
  private queue: number[];
  private builtAt: number;
  private readonly mesh: DynamicNavMesh;

  constructor(mesh: DynamicNavMesh, start: number, goal: NavPoint) {
    this.mesh = mesh;
    this.goal = { ...goal };
    this.seen = new Set([start]);
    this.queue = [start];
    this.builtAt = mesh.built;
  }

  /** It has polygons to look at, or may have since a tile was built. */
  get working(): boolean { return this.searching || (this.open.size > 0 && this.builtAt !== this.mesh.built); }
  /** It has not come to the end of what is built: a polygon it does not know may still be its own. */
  get searching(): boolean { return this.queue.length > 0; }
  get closed(): boolean { return !this.stale && !this.searching && this.open.size === 0; }

  step(navMesh: NavMesh, count: number): void {
    if (this.builtAt !== this.mesh.built) {
      this.builtAt = this.mesh.built;
      // Ground on the edge of a tile that is there now may go on into it.
      for (const [key, polygons] of this.open) if (!this.mesh.unknownTile(key)) {
        this.open.delete(key);
        this.queue.push(...polygons);
      }
    }
    for (let done = 0; done < count && this.queue.length > 0; done++) this.visit(navMesh, this.queue.pop()!);
  }

  private visit(navMesh: NavMesh, ref: number): void {
    if (!navMesh.isValidPolyRef(ref)) {
      this.stale = true;
      return;
    }
    const { tile, poly } = navMesh.getTileAndPolyByRefUnsafe(ref), header = tile.header()!, x = header.x(), z = header.y();
    this.tiles.add(tileKey(x, z));
    for (let link = poly.firstLink(); link !== Detour.DT_NULL_LINK;) {
      const to = tile.links(link), next = to.ref();
      if (next && !this.seen.has(next)) {
        this.seen.add(next);
        this.queue.push(next);
      }
      link = to.next();
    }
    for (let edge = poly.vertCount() - 1; edge >= 0; edge--) {
      const beside = poly.neis(edge);
      if (!(beside & EXTERNAL)) continue;
      const side = BESIDE[beside & 0xff];
      if (!side) continue;
      const key = tileKey(x + side[0], z + side[1]);
      if (!this.mesh.unknownTile(key)) continue;
      const list = this.open.get(key);
      if (!list) this.open.set(key, [ref]);
      else if (!list.includes(ref)) list.push(ref);
    }
  }
}

/**
 * Whether a way between two places can still appear while a Dynamic NavMesh is being built. None can once the ground
 * around either of them is closed and does not hold the other; until then the tiles at its open ends are built next, the
 * nearest to the goal first. Everyone on the same ground shares one search, and nothing is searched unless someone asks.
 */
export class GroundWays {
  private readonly floods: GroundFlood[] = [];
  private readonly mesh: DynamicNavMesh;

  constructor(mesh: DynamicNavMesh) {
    this.mesh = mesh;
  }

  /** Searches are under way or wait for tiles. */
  get active(): boolean { return this.floods.length > 0; }

  /** Whether ground that is not built yet may still join `from` and `to`, which no route joins now. */
  mayJoin(from: NavPoint, to: NavPoint): boolean {
    const a = this.mesh.polygonAt(from), b = this.mesh.polygonAt(to);
    if (!a || !b) return false;
    const here = this.floodOf(a, to), there = this.floodOf(b, from);
    // One ground: the way there is longer than Detour looks for.
    if (here && here === there) return false;
    return !(here?.closed && !here.seen.has(b)) && !(there?.closed && !there.seen.has(a));
  }

  private floodOf(polygon: number, goal: NavPoint): GroundFlood | null {
    for (let index = this.floods.length - 1; index >= 0; index--) if (this.floods[index]!.stale) this.floods.splice(index, 1);
    for (const flood of this.floods) if (flood.seen.has(polygon)) return flood;
    // One that is not done may yet come to this polygon. Both ends of a walk are searched side by side, whatever the
    // level around the other one takes.
    let searching = 0;
    for (const flood of this.floods) if (flood.searching) searching++;
    if (searching >= DYNAMIC_NAVMESH.searchesAtOnce) return null;
    const flood = new GroundFlood(this.mesh, polygon, goal);
    this.floods.push(flood);
    if (this.floods.length > DYNAMIC_NAVMESH.searches) this.floods.shift();
    return flood;
  }

  /** Searches on over what was built, as far as `steps` of game time allow, and names the tiles it needs (`NavTileDemand.wanted`) and those it has come over. */
  work(steps = 1): void {
    const { demand } = this.mesh, { navMesh } = this.mesh.detour;
    demand.searched.length = demand.wanted.length = 0;
    let working = 0;
    for (const flood of this.floods) if (!flood.stale && flood.working) working++;
    for (const flood of this.floods) {
      if (!flood.stale && flood.working) flood.step(navMesh, Math.max(1, Math.floor(DYNAMIC_NAVMESH.searchPerStep * steps / working)));
      // Ground so large that the mesh could hold little else is not searched to its end.
      if (flood.stale || flood.tiles.size > DYNAMIC_NAVMESH.maxTiles / 2) continue;
      demand.searched.push(flood.tiles);
      let nearest = -1, distance = Infinity;
      for (const key of flood.open.keys()) {
        const away = this.mesh.tileDistance(key, flood.goal);
        if (away < distance) [nearest, distance] = [key, away];
      }
      if (nearest >= 0) demand.wanted.push(nearest);
    }
  }

  /** `tile` was built again or let go of. */
  changed(tile: number): void {
    for (const flood of this.floods) if (flood.tiles.has(tile)) flood.stale = true;
  }

  clear(): void {
    this.floods.length = 0;
  }
}

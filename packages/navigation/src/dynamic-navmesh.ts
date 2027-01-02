import { Detour, exportNavMesh, Raw, statusSucceed } from "@recast-navigation/core";
import { packBakedNavMesh } from "./chunk";
import { DYNAMIC_NAVMESH } from "./dynamic-tuning";
import { GroundWays } from "./ground-ways";
import { navMeshRecastConfig, type NavMeshRecastConfig } from "./recast-config";
import { parseNavMeshActorSettings, type NavMeshActorSettings } from "./settings";
import { NavTileBuilder, tileBorderCells, type BuiltTile } from "./tile-builder";
import { NavTileDemand, NavTileGrid, tileKey, tileX, tileZ, type NavTile, type NavTileLimits } from "./tile-grid";
import { NavTileInput, type NavTileSource } from "./tile-input";
import { warmUpTile } from "./warm-up";
import { NAV_UNITS_PER_METRE, type NavDetour, type NavigationBackend, type NavPoint, type NavTileData } from "./types";

/** How far from the ground a walk may start or end, as the backend looks for both (`QUERY_EXTENTS`). */
const QUERY_REACH = 4 * NAV_UNITS_PER_METRE;
/** Detour counts areas to 63, which Recast has for ground without a price, and 0 is none. */
const MAX_COST_AREAS = 62;

/** The Recast module whose first use is over (`warmUp`): one that is loaded anew starts from nothing. */
let warmed: unknown = null;

/**
 * Why a part of a Dynamic NavMesh has no ground, told once each: the level has more tiles than the mesh has places for,
 * a tile has too many polygons, or Recast failed to build one.
 */
export type DynamicNavMeshFault = "tiles" | "polygons" | "failed";

/** Hears of a fault and, where one tile has it, of that tile's middle in Recast's space and of what went wrong. */
export type DynamicNavMeshFaultListener = (fault: DynamicNavMeshFault, place: { x: number; z: number } | null, reason?: string) => void;

/**
 * A navmesh of Type Dynamic: its tiles are built from sources while the game runs and put into the backend's mesh one
 * at a time. Only the tiles a source reaches into are built when it comes or goes, each once, and the ground a tile had
 * stays until its new one is ready.
 */
export class DynamicNavMesh {
  readonly settings: NavMeshActorSettings;
  readonly config: NavMeshRecastConfig;
  readonly demand = new NavTileDemand();
  /** Tiles built so far. */
  built = 0;
  /** What the tiles built so far cost (`DYNAMIC_NAVMESH.tileCost`). */
  cost = 0;
  /** Sources that came and went so far. */
  changes = 0;
  private readonly grid: NavTileGrid;
  private readonly builder: NavTileBuilder;
  private readonly input = new NavTileInput();
  private readonly tops: number[] = [];
  private readonly costAreas = new Map<number, number>();
  /** Searches for ways that the tiles to come may open. */
  readonly ways = new GroundWays(this);
  /** World units a tile reads beyond its edge. */
  private readonly border: number;
  private readonly backend: NavigationBackend;
  private readonly fault: DynamicNavMeshFaultListener;
  private readonly faults = new Set<DynamicNavMeshFault>();

  /** Opens an empty mesh in `backend`, for the settings a NavMesh component stores. */
  constructor(backend: NavigationBackend, properties: Record<string, unknown>, fault: DynamicNavMeshFaultListener) {
    const { tileCells, firstCell, maxTiles, maxPolysPerTile } = DYNAMIC_NAVMESH;
    this.backend = backend;
    this.fault = fault;
    this.settings = parseNavMeshActorSettings(properties);
    const config = this.config = navMeshRecastConfig(this.settings);
    this.input.walkable = Math.cos(config.walkableSlopeAngle * Math.PI / 180);
    const side = tileCells * config.cs, start = firstCell * config.cs;
    backend.openTiles({ plane: this.settings.plane, start, side, maxTiles, maxPolys: maxPolysPerTile, walkableHeight: config.walkableHeight * config.ch });
    this.builder = new NavTileBuilder(config, start, tileCells, maxPolysPerTile);
    this.border = tileBorderCells(config) * config.cs;
    this.grid = new NavTileGrid(start, side, this.border, maxTiles, tileLimits(this.settings), (tile) => { this.putTile(tile.x, tile.z, null); });
  }

  /** Tiles that wait to be built. */
  get waiting(): number { return this.grid.waiting; }
  /** Each tick has a tile to build; else one is only wanted as someone moves, in a level larger than the mesh. */
  get building(): boolean { return this.grid.building; }
  /** All of the level's ground is built: a tick has nothing to do, wherever anyone goes. */
  get settled(): boolean { return this.grid.settled; }

  /** The mesh as it is now, in the form of a bake, for a view that draws it. */
  bytes(): Uint8Array {
    return packBakedNavMesh({ plane: this.settings.plane, tileCache: false, data: exportNavMesh(this.detour.navMesh) });
  }

  /** Whether ground may still appear within `reach` of a place (Recast's space), because a tile there was never built. */
  unknownNear(x: number, z: number, reach: number): boolean {
    return this.grid.unknownNear(x, z, reach);
  }

  /** Whether nobody knows yet what ground a tile (`tileKey`) has. */
  unknownTile(key: number): boolean {
    return this.grid.unknown(tileX(key), tileZ(key));
  }

  /** How far the middle of a tile (`tileKey`) is from a place, squared. */
  tileDistance(key: number, { x, z }: NavPoint): number {
    const { start, side } = this.grid;
    return (start + (tileX(key) + 0.5) * side - x) ** 2 + (start + (tileZ(key) + 0.5) * side - z) ** 2;
  }

  /** The level has more ground than the mesh has tiles for. */
  get full(): boolean { return this.grid.full; }

  get detour(): NavDetour { return this.backend.detour; }

  /** The polygon a walk from or to a place starts or ends on (Detour's reference); 0 without ground there. */
  polygonAt(place: NavPoint): number {
    return this.detour.query.findNearestPoly(place, { halfExtents: { x: QUERY_REACH, y: QUERY_REACH, z: QUERY_REACH } }).nearestRef;
  }

  /**
   * The area whose ground costs `cost` to cross. Detour has 62 of them: further prices take the nearest one there is.
   */
  costArea(cost: number): number {
    const known = this.costAreas.get(cost);
    if (known) return known;
    if (this.costAreas.size >= MAX_COST_AREAS) {
      let nearest = 1, distance = Infinity;
      for (const [price, area] of this.costAreas) if (Math.abs(price - cost) < distance) [nearest, distance] = [area, Math.abs(price - cost)];
      return nearest;
    }
    const area = this.costAreas.size + 1, { query, crowd } = this.detour;
    this.costAreas.set(cost, area);
    query.defaultFilter.setAreaCost(area, cost);
    crowd.getFilter(0)?.setAreaCost(area, cost);
    return area;
  }

  /** Puts a built tile in the place of the one at `x`, `z`, or takes that away; agents on it walk on. Takes over `data`. */
  private putTile(x: number, z: number, data: NavTileData | null): void {
    const { raw } = this.detour.navMesh, present = raw.getTileRefAt(x, z, 0);
    if (!present && !data) return;
    if (present) {
      raw.removeTile(present);
      this.ways.changed(tileKey(x, z));
    }
    if (data) {
      const ref = new Raw.UnsignedIntRef();
      const status = raw.addTile(data, Detour.DT_TILE_FREE_DATA, 0, ref);
      Raw.destroy(ref);
      const added = statusSucceed(status);
      // The mesh owns the bytes of a tile it took; the object that held them is ours to free.
      data.isView = added;
      Raw.destroy(data);
      if (!added) throw new Error("Recast could not add a tile to the navmesh.");
    }
    this.backend.tilesChanged();
  }

  add(source: NavTileSource): void {
    if (!this.withinHeights(source)) return;
    this.changes++;
    this.grid.add(source);
  }

  remove(source: NavTileSource): void {
    this.changes++;
    this.grid.remove(source);
  }

  /** Bounds leave out what lies wholly over or under them, as they do for a bake. */
  private withinHeights(source: NavTileSource): boolean {
    const { plane, bakeBoundsEnabled, bakeBoundsMin: a, bakeBoundsMax: b } = this.settings;
    return plane === "xy" || !bakeBoundsEnabled || (source.minY <= Math.max(a.y, b.y) && source.maxY >= Math.min(a.y, b.y));
  }

  /**
   * Builds `DYNAMIC_NAVMESH.warmTiles` made-up tiles among dense Models and throws them away, once in a session, so that
   * the first real ones cost no more than later ones. To be done before the game is shown.
   */
  *warmUp(): Generator<void, void, unknown> {
    if (warmed === Raw.Module) return;
    warmed = Raw.Module;
    for (let tile = 0; tile < DYNAMIC_NAVMESH.warmTiles; tile++) yield* warmUpTile(this.builder, this.input, this.grid.start, this.grid.side, this.config.cs);
  }

  /** Builds up to `count` waiting tiles in the order `demand` gives, and returns how many. */
  build(count = 1): number {
    let done = 0;
    for (; done < count; done++) {
      const tile = this.grid.next(this.demand, DYNAMIC_NAVMESH.startRings, DYNAMIC_NAVMESH.routeRings);
      if (!tile) break;
      this.buildTile(tile);
    }
    if (this.grid.full) this.report("tiles", null);
    return done;
  }

  /** Builds one waiting tile under or around the places of `demand.near`; false when all of those are built. */
  buildNear(): boolean {
    const tile = this.grid.settled ? null : this.grid.nearest(this.demand, DYNAMIC_NAVMESH.startRings);
    if (tile) this.buildTile(tile);
    return tile !== null;
  }

  private buildTile(tile: NavTile): void {
    // Done whatever comes of it: a broken tile is not tried again until something near it changes, and stops no other.
    this.grid.done(tile);
    this.built++;
    this.cost += DYNAMIC_NAVMESH.tileCost;
    try {
      const data = this.dataOf(tile);
      if (data === "polygons") this.report("polygons", tile);
      this.putTile(tile.x, tile.z, data === "polygons" ? null : data);
    } catch (error) {
      // The ground it had is no longer the level's.
      this.putTile(tile.x, tile.z, null);
      this.report("failed", tile, error instanceof Error ? error.message : String(error));
    }
  }

  private dataOf(tile: NavTile): BuiltTile {
    const { input, border } = this, { start, side } = this.grid;
    const minX = start + tile.x * side - border, minZ = start + tile.z * side - border, maxX = minX + side + 2 * border, maxZ = minZ + side + 2 * border;
    input.clear();
    let low = Infinity, high = -Infinity;
    const tops = this.tops;
    tops.length = 0;
    this.grid.eachSource(tile, (source) => {
      source.write(input, minX, minZ, maxX, maxZ);
      if (source.volume) return;
      if (source.minY < low) low = source.minY;
      if (source.maxY > high) high = source.maxY;
      tops.push(source.maxY);
    });
    this.cost += input.triangleCount;
    // Recast counts heights in 13 bits. Of a taller tile (a floor that is a kilometres deep block) it gets the part
    // around the middle one of its tops.
    const most = MAX_HEIGHT_CELLS * this.config.ch;
    if (high - low > most) {
      const middle = tops.sort((a, b) => a - b)[(tops.length - 1) >> 1]!;
      low = Math.max(low, middle - most / 2);
      high = low + most;
    }
    return this.builder.build(input, tile.x, tile.z, low, high);
  }

  private report(fault: DynamicNavMeshFault, tile: NavTile | null, reason?: string): void {
    if (this.faults.has(fault)) return;
    this.faults.add(fault);
    const { start, side } = this.grid;
    this.fault(fault, tile && { x: start + (tile.x + 0.5) * side, z: start + (tile.z + 0.5) * side }, reason);
  }

  dispose(): void {
    this.builder.dispose();
  }
}

/** Cell heights a tile spans at most, a little under Recast's limit of 8191. */
const MAX_HEIGHT_CELLS = 8000;

/** Bounds on the ground plane, in Recast's space; null without them. */
function tileLimits({ plane, bakeBoundsEnabled, bakeBoundsMin: a, bakeBoundsMax: b }: NavMeshActorSettings): NavTileLimits | null {
  if (!bakeBoundsEnabled) return null;
  const [az, bz] = plane === "xy" ? [a.y, b.y] : [a.z, b.z];
  return { minX: Math.min(a.x, b.x), minZ: Math.min(az, bz), maxX: Math.max(a.x, b.x), maxZ: Math.max(az, bz) };
}

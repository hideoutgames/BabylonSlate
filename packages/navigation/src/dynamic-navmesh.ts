import { DYNAMIC_NAVMESH } from "./dynamic-tuning";
import { navMeshRecastConfig } from "./recast-config";
import { parseNavMeshActorSettings, type NavMeshActorSettings } from "./settings";
import { NavTileBuilder, tileBorderCells } from "./tile-builder";
import { NavTileDemand, NavTileGrid, type NavTile, type NavTileLimits } from "./tile-grid";
import { NavTileInput, type NavTileSource } from "./tile-input";
import type { NavigationBackend } from "./types";

/** What a Dynamic NavMesh cannot hold, told once each: more tiles than it has places for, or too many polygons in one. */
export type DynamicNavMeshFault = "tiles" | "polygons";

/**
 * A navmesh of Type Dynamic: its tiles are built from sources while the game runs and put into the backend's mesh one
 * at a time. Only the tiles a source reaches into are built when it comes or goes, each once, and the ground a tile had
 * stays until its new one is ready.
 */
export class DynamicNavMesh {
  readonly settings: NavMeshActorSettings;
  readonly demand = new NavTileDemand();
  /** Tiles built so far. */
  built = 0;
  private readonly grid: NavTileGrid;
  private readonly builder: NavTileBuilder;
  private readonly input = new NavTileInput();
  /** World units a tile reads beyond its edge. */
  private readonly border: number;
  private readonly backend: NavigationBackend;
  private readonly fault: (fault: DynamicNavMeshFault) => void;
  private readonly faults = new Set<DynamicNavMeshFault>();

  /** Opens an empty mesh in `backend`, for the settings a NavMesh component stores. */
  constructor(backend: NavigationBackend, properties: Record<string, unknown>, fault: (fault: DynamicNavMeshFault) => void) {
    const { tileCells, maxTiles, maxPolysPerTile } = DYNAMIC_NAVMESH;
    this.backend = backend;
    this.fault = fault;
    this.settings = parseNavMeshActorSettings(properties);
    const config = navMeshRecastConfig(this.settings);
    const side = tileCells * config.cs;
    backend.openTiles({ plane: this.settings.plane, side, maxTiles, maxPolys: maxPolysPerTile, walkableHeight: config.walkableHeight * config.ch });
    this.builder = new NavTileBuilder(config, tileCells, maxPolysPerTile);
    this.border = tileBorderCells(config) * config.cs;
    this.grid = new NavTileGrid(side, this.border, maxTiles, tileLimits(this.settings));
  }

  /** Tiles that wait to be built; at 0 a tick has nothing to do. */
  get waiting(): number { return this.grid.waiting; }
  /** Tiles that were never built. */
  get unbuilt(): number { return this.grid.unbuilt; }

  /** Whether ground may still appear within `reach` of a place (Recast's space), because a tile there was never built. */
  unknownNear(x: number, z: number, reach: number): boolean {
    return this.grid.unknownNear(x, z, reach);
  }

  add(source: NavTileSource): void {
    if (!this.withinHeights(source)) return;
    this.grid.add(source, this.demand.playerX, this.demand.playerZ);
    if (this.grid.overflowed) this.report("tiles");
  }

  remove(source: NavTileSource): void {
    this.grid.remove(source);
  }

  /** Bounds leave out what lies wholly over or under them, as they do for a bake. */
  private withinHeights(source: NavTileSource): boolean {
    const { plane, bakeBoundsEnabled, bakeBoundsMin: a, bakeBoundsMax: b } = this.settings;
    return plane === "xy" || !bakeBoundsEnabled || (source.minY <= Math.max(a.y, b.y) && source.maxY >= Math.min(a.y, b.y));
  }

  /** Builds up to `count` waiting tiles in the order `demand` gives, and returns how many. */
  build(count: number = DYNAMIC_NAVMESH.tilesPerTick): number {
    let done = 0;
    for (; done < count; done++) {
      const tile = this.grid.next(this.demand, DYNAMIC_NAVMESH.startRings);
      if (!tile) break;
      this.buildTile(tile);
    }
    return done;
  }

  /** Builds one waiting tile under or around the places of `demand.near`; false when all of those are built. */
  buildNear(): boolean {
    const tile = this.grid.waiting > 0 ? this.grid.nearest(this.demand.near, DYNAMIC_NAVMESH.startRings) : null;
    if (tile) this.buildTile(tile);
    return tile !== null;
  }

  private buildTile(tile: NavTile): void {
    const { input, border } = this, { side } = this.grid;
    input.clear();
    let low = Infinity, high = -Infinity;
    for (let index = 0; index < tile.sources.length; index++) {
      const source = tile.sources[index]!;
      if (source.minY < low) low = source.minY;
      if (source.maxY > high) high = source.maxY;
      source.write(input, tile.x * side - border, tile.z * side - border, (tile.x + 1) * side + border, (tile.z + 1) * side + border);
    }
    // Out of the queue before anything can fail: one broken tile must not stop the others.
    this.grid.done(tile);
    this.built++;
    const data = this.builder.build(input, tile.x, tile.z, low, high);
    if (data === "polygons") this.report("polygons");
    this.backend.putTile(tile.x, tile.z, data === "polygons" ? null : data);
  }

  private report(fault: DynamicNavMeshFault): void {
    if (this.faults.has(fault)) return;
    this.faults.add(fault);
    this.fault(fault);
  }

  dispose(): void {
    this.builder.dispose();
  }
}

/** Bounds on the ground plane, in Recast's space; null without them. */
function tileLimits({ plane, bakeBoundsEnabled, bakeBoundsMin: a, bakeBoundsMax: b }: NavMeshActorSettings): NavTileLimits | null {
  if (!bakeBoundsEnabled) return null;
  const [az, bz] = plane === "xy" ? [a.y, b.y] : [a.z, b.z];
  return { minX: Math.min(a.x, b.x), minZ: Math.min(az, bz), maxX: Math.max(a.x, b.x), maxZ: Math.max(az, bz) };
}

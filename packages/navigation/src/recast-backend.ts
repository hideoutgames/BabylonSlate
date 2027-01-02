import {
  Crowd,
  CrowdAgent,
  Detour,
  NavMesh,
  NavMeshParams,
  NavMeshQuery,
  TileCache,
  TileCacheMeshProcess,
  Raw,
  UnsignedIntArray,
  crowdAgentParamsDefaults,
  init,
  statusDetail,
  statusSucceed,
  type CrowdAgentParams,
  type CylinderObstacle,
  type Obstacle,
} from "@recast-navigation/core";
import { readBakedNavMesh } from "./chunk";
import { obstaclePieces, sameObstaclePiece, type ObstaclePiece, type ObstacleVolume } from "./obstacle-pieces";
import { DEFAULT_NAV_AGENT_PARAMS, SURFACE_ROUNDING } from "./settings";
import { TileCacheLayers } from "./tile-cache-layers";
import {
  NAV_UNITS_PER_METRE,
  type NavAgentParams,
  type NavAgentDebugState,
  type NavCostVolume,
  type NavDetour,
  type NavMeshPlane,
  type NavObstacleKind,
  type NavObstacleRefused,
  type NavPoint,
  type NavTileLayout,
  type NavigationBackend,
} from "./types";

const QUERY_EXTENTS = { x: 4 * NAV_UNITS_PER_METRE, y: 4 * NAV_UNITS_PER_METRE, z: 4 * NAV_UNITS_PER_METRE };
/** A vertical column one unit wide: the polygon straight below or above a point, within the query reach. */
const COLUMN_EXTENTS = { x: 1, y: QUERY_EXTENTS.y, z: 1 };
/** Draws `randomPointInRadius` tries before the point under its centre stands in. */
const RANDOM_POINT_ATTEMPTS = 32;
/** Polygons `randomPointInRadius` collects around its circle; a draw on any other polygon is tried again. */
const RANDOM_POINT_MAX_POLYS = 1024;
const WALKABLE_AREA = 63;
// Detour supports 64 area IDs; 0 and 63 are reserved for walkable polygons.
const MAX_COST_AREAS = WALKABLE_AREA - 1;
const WALKABLE_FLAGS = 1;
/** Beside `WALKABLE_FLAGS`: a polygon the bake cut out along a Cost blocker, which a `baked` volume prices. */
const COST_CUT_FLAG = 2;
const DEFAULT_COST_AREA_COST = 10;
/**
 * Detour takes at most 64 obstacle requests before an update, and lists at most 64 tile layers to rebuild for them. A
 * layer the list cannot hold would stay uncarved without an error, so a batch stops short of either (`sendObstacleBatch`).
 */
const TILE_CACHE_MAX_REQUESTS = 64;
const TILE_CACHE_MAX_REBUILDS = 64;
/** Crowd capacity; Detour places a new agent within (2, 1.5, 2) x the max agent radius. */
const CROWD_MAX_AGENTS = 128;
const CROWD_MAX_AGENT_RADIUS = 2 * NAV_UNITS_PER_METRE;
const CROWD_PLACEMENT = { x: 2 * CROWD_MAX_AGENT_RADIUS, y: 1.5 * CROWD_MAX_AGENT_RADIUS, z: 2 * CROWD_MAX_AGENT_RADIUS };
/** Feet this far from the ground still stand on it. */
const FEET_MARGIN = 0.5 * NAV_UNITS_PER_METRE;
const MAX_PATH_POLYS = 1024;
const MIN_OBSTACLE_EXTENT = 0.05 * NAV_UNITS_PER_METRE;
/** Wider than any mesh; its cells still count exactly. */
const MAX_OBSTACLE_EXTENT = 1e9;
/** A hundredth of a cell keeps an obstacle's edge clear of the ground at that cell in single precision. */
const UNDER_CELL = 0.01;
/** Recast surfaces sit up to a few cells off the authored floor, so cost volumes reach this far past their box vertically. */
export const COST_VOLUME_SURFACE_MARGIN = 0.5 * NAV_UNITS_PER_METRE;
const COST_VOLUME_QUERY_POLYS = 512;
/** Recast's crowd defaults that are lengths assume metres: its 2.5 collision query range, here in centimetres. */
const CROWD_AGENT_LENGTH_DEFAULTS = { collisionQueryRange: 2.5 * NAV_UNITS_PER_METRE } as const;
/** An agent at its target slower than this (5 cm/s) has arrived. */
const ARRIVED_SPEED = 0.05 * NAV_UNITS_PER_METRE;

let recastReady: Promise<void> | null = null;

/**
 * Loads this context's Recast module, for a backend to import into (`createNavigationBackend`). It stays loaded while
 * something holds it: a backend holding a navmesh, or `withNavigation` work. When the last of them lets go, the module
 * unloads (`unloadNavigation`), and a later import needs this again.
 */
export function initNavigation(): Promise<void> {
  return loadNavigation();
}

function loadNavigation(): Promise<void> {
  recastReady ??= init();
  return recastReady;
}

/** Holders of this context's Recast module: unfinished `withNavigation` work, and backends holding a navmesh. */
let holders = 0;

function holdNavigation(): void {
  holders += 1;
}

/** Lets go of the module, and unloads it when nothing holds it any more. */
function releaseNavigation(): void {
  holders -= 1;
  if (holders === 0) unloadNavigation();
}

/**
 * Runs `work` with the Recast module loaded and held: for short work that leaves no Recast object alive (the main
 * thread's navmesh overlay, which decodes a bake into debug triangles). The module unloads once nothing holds it, so a
 * context that only does such work keeps none of the module's memory between them; the next work loads it again.
 */
export async function withNavigation<T>(work: () => T | Promise<T>): Promise<T> {
  holdNavigation();
  try {
    await loadNavigation();
    return await work();
  } finally {
    releaseNavigation();
  }
}

/** Whether the Recast module is loaded (or loading) in this context. */
export function navigationLoaded(): boolean {
  return recastReady !== null;
}

/**
 * Drops this context's Recast module, its WebAssembly memory with it, so the next `initNavigation` loads a new one.
 * Only once nothing holds it (`releaseNavigation`): a live Recast object would point into the dropped memory.
 */
function unloadNavigation(): void {
  if (!recastReady) return;
  const raw = Raw as unknown as Record<string, unknown>;
  for (const key of Object.keys(raw)) if (key !== "isNull" && key !== "destroy") delete raw[key];
  recastReady = null;
}


export function walkableTileCacheMeshProcess(): TileCacheMeshProcess {
  return new TileCacheMeshProcess((params, polyAreas, polyFlags) => {
    const count = params.polyCount();
    for (let i = 0; i < count; i += 1) {
      polyFlags.set(i, cutForCost(polyAreas.get(i)) ? WALKABLE_FLAGS | COST_CUT_FLAG : WALKABLE_FLAGS);
      polyAreas.set(i, WALKABLE_AREA);
    }
  });
}

/** The area a bake marks its `index`th Cost volume with, so that the polygons of two that meet stay apart. */
export function bakedCostArea(index: number): number {
  return (index % MAX_COST_AREAS) + 1;
}

/** Whether a polygon came out of the bake's area marking (`bakedCostArea`). */
const cutForCost = (area: number) => area > 0 && area < WALKABLE_AREA;

/** Calls `visit` with every polygon of `navMesh`. */
function eachPoly(navMesh: NavMesh, visit: (ref: number, area: number) => void): void {
  for (let index = 0; index < navMesh.getMaxTiles(); index += 1) {
    const tile = navMesh.getTile(index);
    const count = tile.header()?.polyCount() ?? 0;
    if (count === 0) continue;
    const base = navMesh.getPolyRefBase(tile);
    for (let poly = 0; poly < count; poly += 1) visit(base + poly, navMesh.getPolyArea(base + poly).area);
  }
}

/** Makes the polygons a Solo or Tiled bake cut out along Cost volumes walkable: its generator knows no areas but its own. */
export function openCostPolys(navMesh: NavMesh): void {
  eachPoly(navMesh, (ref, area) => {
    if (!cutForCost(area)) return;
    navMesh.setPolyArea(ref, 0);
    navMesh.setPolyFlags(ref, WALKABLE_FLAGS | COST_CUT_FLAG);
  });
}

/**
 * Frees a tile cache whole: Recast's `TileCache.destroy` frees Detour's tile cache but not the wrapper object that held
 * it, which the generator or importer allocated.
 */
export function destroyTileCache(tileCache: TileCache): void {
  tileCache.destroy();
  Raw.destroy(tileCache.raw);
}

/** A decoded bake: its navmesh, and for a tile-cache bake its tile cache and the allocator and compressor it uses. */
export type ImportedNavMesh = {
  navMesh: NavMesh;
  tileCache: { tileCache: TileCache; allocator: unknown; compressor: unknown } | null;
};

/**
 * Recast's `importNavMesh` / `importTileCache`, without the request each leaves on the heap: they never free the
 * `NavMeshExport` that hands Recast the bytes. The importer copies what it keeps, so the bytes and request are freed here.
 */
export function importRecastNavMesh(bytes: Uint8Array, meshProcess: TileCacheMeshProcess | null): ImportedNavMesh {
  const module = Raw.Module;
  const pointer = module._malloc(bytes.byteLength);
  const request = new module.NavMeshExport();
  try {
    module.HEAPU8.set(bytes, pointer);
    request.dataPointer = pointer;
    request.size = bytes.byteLength;
    // The result is the importer's static record: nothing to free but what it points to.
    const result = Raw.NavMeshImporter.importNavMesh(request, meshProcess?.raw as never);
    const navMesh = new NavMesh(result.navMesh);
    if (!meshProcess) return { navMesh, tileCache: null };
    return { navMesh, tileCache: { tileCache: new TileCache(result.tileCache), allocator: result.allocator, compressor: result.compressor } };
  } finally {
    Raw.destroy(request);
    module._free(pointer);
  }
}

/** Frees everything an import made (`importRecastNavMesh`). */
export function destroyImportedNavMesh(imported: ImportedNavMesh): void {
  if (imported.tileCache) {
    destroyTileCache(imported.tileCache.tileCache);
    Raw.destroy(imported.tileCache.allocator);
    Raw.destroy(imported.tileCache.compressor);
  }
  imported.navMesh.destroy();
}

/** Writes `params` over Recast's defaults into a Detour agent parameter record. */
function writeAgentParams(target: InstanceType<typeof Raw.Module.dtCrowdAgentParams>, params: CrowdAgentParams): void {
  target.radius = params.radius;
  target.height = params.height;
  target.maxAcceleration = params.maxAcceleration;
  target.maxSpeed = params.maxSpeed;
  target.collisionQueryRange = params.collisionQueryRange;
  target.pathOptimizationRange = params.pathOptimizationRange;
  target.separationWeight = params.separationWeight;
  target.updateFlags = params.updateFlags;
  target.obstacleAvoidanceType = params.obstacleAvoidanceType;
  target.queryFilterType = params.queryFilterType;
  target.userData = params.userData;
}

/**
 * Recast's `Crowd.addAgent`, freeing the parameter record it leaves on the heap (Detour copies it into the agent).
 * Null when the crowd has no free slot.
 */
function addCrowdAgent(crowd: Crowd, position: NavPoint, params: Partial<CrowdAgentParams>): CrowdAgent | null {
  const record = new Raw.Module.dtCrowdAgentParams();
  try {
    writeAgentParams(record, { ...crowdAgentParamsDefaults, ...CROWD_AGENT_LENGTH_DEFAULTS, ...params });
    const index = crowd.raw.addAgent([position.x, position.y, position.z], record);
    if (index < 0) return null;
    const agent = new CrowdAgent(crowd, index);
    crowd.agents[index] = agent;
    return agent;
  } finally {
    Raw.destroy(record);
  }
}

/** Requests `piece` from the tile cache; null while that has no place for it. */
function addTileCacheObstacle(tileCache: TileCache, { kind, x, z, bottom, top, sizeX, sizeZ, yaw }: ObstaclePiece): Obstacle | null {
  if (kind === "cylinder") return addCylinderObstacle(tileCache, { x, y: bottom, z }, sizeX / 2, top - bottom);
  const added = tileCache.addBoxObstacle(
    { x, y: (bottom + top) / 2, z }, { x: sizeX / 2, y: (top - bottom) / 2, z: sizeZ / 2 }, yaw,
  );
  return added.success ? added.obstacle : null;
}

/**
 * Recast's `TileCache.addCylinderObstacle`, freeing the position it leaves on the heap (its box obstacles free theirs).
 * `position` is the middle of its base.
 */
function addCylinderObstacle(tileCache: TileCache, position: NavPoint, radius: number, height: number): Obstacle | null {
  const rawPosition = new Raw.Module.Vec3(position.x, position.y, position.z);
  try {
    const result = tileCache.raw.addCylinderObstacle(rawPosition, radius, height);
    if (result.status !== Detour.DT_SUCCESS) return null;
    const obstacle: CylinderObstacle = { type: "cylinder", ref: result.ref, position: { ...position }, radius, height };
    tileCache.obstacles.set(obstacle.ref, obstacle);
    return obstacle;
  } finally {
    Raw.destroy(rawPosition);
  }
}

/** One piece of an obstacle; `obstacle` is Detour's, once its request was sent. */
type PlacedPiece = { piece: ObstaclePiece; obstacle: Obstacle | null };

/** Whether Detour closes the same cells for what was placed and for `pieces`. */
function samePlacedPieces(placed: readonly PlacedPiece[], pieces: readonly ObstaclePiece[], layers: TileCacheLayers): boolean {
  if (placed.length !== pieces.length) return false;
  for (let index = 0; index < placed.length; index += 1) if (!sameObstaclePiece(placed[index]!.piece, pieces[index]!, layers)) return false;
  return true;
}

/** Whether `value` is among the first `count` of `list`. */
function isListed(list: readonly number[], count: number, value: number): boolean {
  for (let index = 0; index < count; index += 1) if (list[index] === value) return true;
  return false;
}

type LoadedNavMesh = {
  plane: NavMeshPlane;
  imported: ImportedNavMesh;
  /** A tile-cache bake's layers, which obstacles are cut to. */
  layers: TileCacheLayers | null;
  /** The tile-cache bake's mesh process, which its tile cache calls for every rebuilt tile. */
  meshProcess: TileCacheMeshProcess | null;
};

/** Decode baked bytes without touching any live navigation state. */
function loadNavMesh(bytes: Uint8Array): LoadedNavMesh {
  const { plane, tileCache, data } = readBakedNavMesh(bytes);
  if (!tileCache) return { plane, imported: importRecastNavMesh(data, null), layers: null, meshProcess: null };
  const layers = new TileCacheLayers(data);
  const meshProcess = walkableTileCacheMeshProcess();
  try {
    return { plane, imported: importRecastNavMesh(data, meshProcess), layers, meshProcess };
  } catch (error) {
    Raw.destroy(meshProcess.raw);
    throw error;
  }
}

class RecastNavigationBackend implements NavigationBackend {
  private loaded: LoadedNavMesh | null = null;
  private navMesh: NavMesh | null = null;
  private query: NavMeshQuery | null = null;
  private crowd: Crowd | null = null;
  private tileCache: TileCache | null = null;
  /** Whether this backend holds the Recast module (`holdNavigation`): from its first import until `dispose`. */
  private holdsModule = false;
  /** Pieces to add to the tile cache or, once in it, to take out: in order, applied before the next query. */
  private obstacleQueue: PlacedPiece[] = [];
  /** The tile layers a batch has Detour rebuild, while it is put together. */
  private readonly batchLayers: number[] = [];
  /** An update failed with tile rebuilds unfinished; the queue waits until a retry completes them. */
  private tileCacheStalled = false;
  private costVolumesDirty = false;
  private obstacles = new Map<string, PlacedPiece[]>();
  /** Tile-cache places the obstacles take, one a piece. */
  private obstaclePlaces = 0;
  private nextObstacle = 1;
  private agents = new Map<string, CrowdAgent>();
  private nextAgent = 1;
  /** Each agent's last `syncAgentPosition`: the position it got, where it projected, and the navmesh it read. */
  private readonly agentSyncs = new Map<string, AgentSync>();
  /** Advances on an import, a dispose and each flush that rebuilt tiles or restamped areas, which can move a projection. */
  private meshRevision = 0;
  private costVolumes = new Map<string, CostRecord>();
  private nextCost = 1;
  private costAreas = new Map<number, number>();
  /** The volumes, a dearer one after a cheaper, which it then prices over; null once one joined, left or changed. */
  private costOrder: CostRecord[] | null = null;
  /** What the query for a volume's polygons answers into, kept while the navmesh is. */
  private volumePolys: { refs: UnsignedIntArray; count: InstanceType<typeof Raw.IntRef>; room: number } | null = null;
  /** The Walkable Height the navmesh was baked with, in world units; 0 on the X/Y plane, where nothing is overhead. */
  private headroom = 0;

  get plane(): NavMeshPlane {
    return this.loaded?.plane ?? "xz";
  }

  importNavMesh(bytes: Uint8Array): void {
    // A failed decode leaves the current navmesh, crowd and obstacles live.
    this.install(loadNavMesh(bytes));
    this.headroom = this.plane === "xz" ? bakedWalkableHeight(this.navMesh!) : 0;
  }

  openTiles({ plane, start, side, maxTiles, maxPolys, walkableHeight }: NavTileLayout): void {
    const navMesh = new NavMesh();
    const params = NavMeshParams.create({ orig: { x: start, y: 0, z: start }, tileWidth: side, tileHeight: side, maxTiles, maxPolys });
    const opened = navMesh.initTiled(params);
    Raw.destroy(params.raw);
    if (!opened) {
      navMesh.destroy();
      throw new Error("Recast could not open a navmesh for tiles.");
    }
    this.install({ plane, imported: { navMesh, tileCache: null }, layers: null, meshProcess: null });
    this.headroom = plane === "xz" ? walkableHeight : 0;
  }

  get detour(): NavDetour {
    return { navMesh: this.navMesh!, query: this.query!, crowd: this.crowd! };
  }

  tilesChanged(): void {
    this.meshRevision += 1;
  }

  /** Makes `loaded` the live navmesh, with a query and an empty crowd of its own. */
  private install(loaded: LoadedNavMesh): void {
    if (!this.holdsModule) {
      holdNavigation();
      this.holdsModule = true;
    }
    this.releaseNavMesh();
    this.loaded = loaded;
    this.navMesh = loaded.imported.navMesh;
    this.tileCache = loaded.imported.tileCache?.tileCache ?? null;
    this.query = new NavMeshQuery(this.navMesh);
    this.crowd = new Crowd(this.navMesh, {
      maxAgents: CROWD_MAX_AGENTS,
      maxAgentRadius: CROWD_MAX_AGENT_RADIUS,
    });
    // Move targets project onto the mesh with the same reach as path queries.
    this.crowd.navMeshQuery.defaultQueryHalfExtents = { ...QUERY_EXTENTS };
    this.applyAreaCosts();
    this.meshRevision += 1;
  }

  findPath(from: NavPoint, to: NavPoint): NavPoint[] {
    this.flushPendingChanges();
    const query = this.query;
    if (!query) return [];
    const start = query.findNearestPoly(from, { halfExtents: QUERY_EXTENTS });
    const end = query.findNearestPoly(to, { halfExtents: QUERY_EXTENTS });
    if (!start.success || !end.success || !start.nearestRef || !end.nearestRef) return [];
    const corridor = query.findPath(start.nearestRef, end.nearestRef, from, to, {
      maxPathPolys: MAX_PATH_POLYS,
    });
    try {
      const count = corridor.polys.size;
      // Detour returns a partial corridor toward an unreachable goal; that is no path.
      if (!corridor.success || count === 0 || corridor.polys.get(count - 1) !== end.nearestRef) return [];
      const straight = query.findStraightPath(from, to, corridor.polys, {
        maxStraightPathPoints: MAX_PATH_POLYS,
      });
      try {
        if (!straight.success) return [];
        const points: NavPoint[] = [];
        for (let i = 0; i < straight.straightPathCount; i += 1) {
          points.push({
            x: straight.straightPath.get(i * 3),
            y: straight.straightPath.get(i * 3 + 1),
            z: straight.straightPath.get(i * 3 + 2),
          });
        }
        return points;
      } finally {
        straight.straightPath.destroy();
        straight.straightPathFlags.destroy();
        straight.straightPathRefs.destroy();
      }
    } finally {
      corridor.polys.destroy();
    }
  }

  closestPoint(point: NavPoint): NavPoint | null {
    this.flushPendingChanges();
    if (!this.query) return null;
    const result = this.query.findClosestPoint(point, { halfExtents: QUERY_EXTENTS });
    if (!result.success) return null;
    return { x: result.point.x, y: result.point.y, z: result.point.z };
  }

  navMeshRevision(): number {
    this.flushPendingChanges();
    return this.meshRevision;
  }

  /**
   * A point drawn evenly over the navmesh inside the circle of `radius` around `center` on the ground plane (Recast
   * XZ; height is ignored), on polygons connected to the one under `center`. Detour's own random point lies in a
   * polygon that merely touches the circle, so it can fall outside; instead a point is drawn evenly in the circle
   * and kept when it lies on a connected polygon. After `RANDOM_POINT_ATTEMPTS` misses the point under `center`
   * stands in. Null when `center` is more than `QUERY_EXTENTS` from the mesh.
   */
  randomPointInRadius(center: NavPoint, radius: number, random: () => number): NavPoint | null {
    this.flushPendingChanges();
    const query = this.query;
    if (!query || !(radius >= 0) || !Number.isFinite(radius)) return null;
    const start = query.findNearestPoly(center, { halfExtents: QUERY_EXTENTS });
    if (!start.success || !start.nearestRef) return null;
    const within = (point: NavPoint) => Math.hypot(point.x - center.x, point.z - center.z) <= radius;
    const around = query.findPolysAroundCircle(start.nearestRef, center, radius, { maxPolys: RANDOM_POINT_MAX_POLYS });
    const connected = new Set(around.success ? around.resultRefs.slice(0, around.resultCount) : [start.nearestRef]);
    for (let attempt = 0; attempt < RANDOM_POINT_ATTEMPTS; attempt++) {
      const distance = radius * Math.sqrt(random());
      const angle = 2 * Math.PI * random();
      const candidate = { x: center.x + distance * Math.cos(angle), y: center.y, z: center.z + distance * Math.sin(angle) };
      const below = query.findNearestPoly(candidate, { halfExtents: COLUMN_EXTENTS });
      if (!below.success || !connected.has(below.nearestRef)) continue;
      const point = { x: below.nearestPoint.x, y: below.nearestPoint.y, z: below.nearestPoint.z };
      // Over the polygon, its nearest point is the candidate itself at the polygon's height.
      if (Math.hypot(point.x - candidate.x, point.z - candidate.z) <= COLUMN_EXTENTS.x && within(point)) return point;
    }
    const fallback = { x: start.nearestPoint.x, y: start.nearestPoint.y, z: start.nearestPoint.z };
    return within(fallback) ? fallback : null;
  }

  addObstacle(
    kind: NavObstacleKind, pose: NavPoint, size: NavPoint, yaw = 0, refused?: NavObstacleRefused,
  ): string {
    const pieces = this.fittingPieces(this.obstacleVolume(kind, pose, size, yaw), refused);
    if (!pieces) return "";
    const id = `obstacle-${this.nextObstacle}`;
    this.nextObstacle += 1;
    this.placePieces(id, pieces);
    return id;
  }

  moveObstacle(
    id: string, kind: NavObstacleKind, pose: NavPoint, size: NavPoint, yaw = 0, refused?: NavObstacleRefused,
  ): boolean {
    const placed = this.obstacles.get(id);
    const layers = this.loaded?.layers;
    if (!placed || !layers) return false;
    // It may use the places it has.
    const pieces = this.fittingPieces(this.obstacleVolume(kind, pose, size, yaw), refused, placed.length);
    if (pieces && samePlacedPieces(placed, pieces, layers)) return true;
    this.removeObstacle(id);
    if (pieces) this.placePieces(id, pieces);
    return pieces !== null;
  }

  freeObstaclePlaces(): number {
    return (this.loaded?.layers?.maxObstacles ?? 0) - this.obstaclePlaces;
  }

  removeObstacle(id: string): void {
    const placed = this.obstacles.get(id);
    if (!placed) return;
    this.obstacles.delete(id);
    this.obstaclePlaces -= placed.length;
    // A piece Detour never got leaves the queue; one it has leaves the tile cache.
    for (let index = 0; index < placed.length; index += 1) {
      const entry = placed[index]!, at = entry.obstacle ? -1 : this.obstacleQueue.indexOf(entry);
      if (entry.obstacle) this.obstacleQueue.push(entry);
      else if (at >= 0) this.obstacleQueue.splice(at, 1);
    }
  }

  /** The volume an obstacle closes ground in, in the bake's own terms; null when it has none. */
  private obstacleVolume(kind: NavObstacleKind, pose: NavPoint, size: NavPoint, yaw: number): ObstacleVolume | null {
    if (![pose.x, pose.y, pose.z, size.x, size.y, size.z].every(Number.isFinite)) return null;
    if (size.y === 0 || (kind === "cylinder" ? size.x === 0 && size.z === 0 : size.x === 0 || size.z === 0)) return null;
    const extent = (value: number) => Math.min(Math.max(Math.abs(value), MIN_OBSTACLE_EXTENT), MAX_OBSTACLE_EXTENT);
    const cell = this.loaded?.layers?.cellHeight ?? 0;
    const height = extent(size.y);
    const diameter = Math.max(extent(size.x), extent(size.z));
    return {
      kind,
      x: pose.x,
      z: pose.z,
      bottom: this.closedFrom(pose.y - height / 2),
      top: pose.y + height / 2 + SURFACE_ROUNDING * cell,
      sizeX: kind === "cylinder" ? diameter : extent(size.x),
      sizeZ: kind === "cylinder" ? diameter : extent(size.z),
      yaw: kind === "box" && Number.isFinite(yaw) ? yaw : 0,
    };
  }

  /**
   * The height an obstacle whose underside is at `bottom` closes ground from: ground an agent has no room to stand on
   * under it closes too, as under a blocker the bake closed. Just under the lowest such cell, where ground lies.
   */
  private closedFrom(bottom: number): number {
    const layers = this.loaded?.layers;
    if (!layers || this.headroom === 0) return bottom;
    const { origin, cellHeight } = layers;
    const lowest = Math.floor((bottom - origin.y) / cellHeight) - Math.round(this.headroom / cellHeight) + 1;
    return origin.y + (lowest - UNDER_CELL) * cellHeight;
  }

  /**
   * `volume` as pieces the tile cache has places for, `freed` ones among them; null, saying why, when it cannot take
   * all of them.
   */
  private fittingPieces(
    volume: ObstacleVolume | null,
    refused: NavObstacleRefused | undefined,
    freed = 0,
  ): ObstaclePiece[] | null {
    const layers = this.loaded?.layers;
    if (!layers) {
      if (this.navMesh) refused?.("no-tile-cache", 0);
      return null;
    }
    const pieces = volume && obstaclePieces(volume, layers);
    if (!volume) refused?.("size", 0);
    else if (!pieces) refused?.("layers", 0);
    else if (pieces.length > this.freeObstaclePlaces() + freed) refused?.("full", pieces.length);
    else return pieces;
    return null;
  }

  private placePieces(id: string, pieces: readonly ObstaclePiece[]): void {
    const placed = pieces.map((piece): PlacedPiece => ({ piece, obstacle: null }));
    this.obstacles.set(id, placed);
    this.obstaclePlaces += placed.length;
    this.obstacleQueue.push(...placed);
  }

  applyCostVolume(volume: NavCostVolume): void {
    const cost =
      Number.isFinite(volume.cost) && volume.cost > 1
        ? volume.cost
        : DEFAULT_COST_AREA_COST;
    const id = volume.id?.trim() ? volume.id : `cost-${this.nextCost++}`;
    const kind = volume.kind === "cylinder" ? "cylinder" : "box", baked = volume.baked === true, { pose, size } = volume;
    const previous = this.costVolumes.get(id);
    const before = previous?.volume;
    // Given at every tick, moved or not.
    if (before && before.cost === cost && before.kind === kind && before.baked === baked &&
      before.pose.x === pose.x && before.pose.y === pose.y && before.pose.z === pose.z &&
      before.size.x === size.x && before.size.y === size.y && before.size.z === size.z) return;
    if (before?.cost !== cost) {
      const distinctCosts = new Set([cost]);
      for (const [otherId, other] of this.costVolumes) {
        if (otherId !== id) distinctCosts.add(other.volume.cost);
      }
      if (distinctCosts.size > MAX_COST_AREAS) {
        throw new RangeError(`Navigation supports at most ${MAX_COST_AREAS} distinct volume costs.`);
      }
    }
    const record: NavCostVolume = { id, kind, pose: { ...pose }, size: { ...size }, cost, baked }, half = costVolumeHalfExtents(record);
    // Keep the previous polygon refs until the batch restores their old areas.
    this.costVolumes.set(id, {
      volume: record, half, centerArray: [pose.x, pose.y, pose.z], halfArray: [half.x, half.y, half.z],
      polyRefs: previous?.polyRefs ?? [], priced: previous?.priced ?? 0,
    });
    this.costOrder = null;
    this.costVolumesDirty = true;
  }

  removeCostVolume(id: string): void {
    const record = this.costVolumes.get(id);
    if (!record) return;
    this.restorePolys(record);
    this.costVolumes.delete(id);
    this.costOrder = null;
    // Overlapping volumes and the area table restamp before the next query.
    this.costVolumesDirty = true;
  }

  agentGround(position: NavPoint, params?: NavAgentParams): NavPoint | null {
    this.flushPendingChanges();
    const near = this.query?.findNearestPoly(position, { halfExtents: CROWD_PLACEMENT });
    if (near?.success && near.nearestRef) return { x: near.nearestPoint.x, y: near.nearestPoint.y, z: near.nearestPoint.z };
    const { radius, height } = { ...DEFAULT_NAV_AGENT_PARAMS, ...params };
    // A shorter one whose middle is out of reach of the ground is in the air.
    if (height / 2 <= CROWD_PLACEMENT.y) return null;
    const feet = position.y - height / 2;
    const ground = this.closestPoint({ x: position.x, y: feet, z: position.z });
    return ground && Math.hypot(ground.x - position.x, ground.z - position.z) <= radius && Math.abs(ground.y - feet) <= FEET_MARGIN ? ground : null;
  }

  crowdFull(): boolean {
    return this.agents.size >= CROWD_MAX_AGENTS;
  }

  addAgent(position: NavPoint, params?: NavAgentParams): string {
    this.flushPendingChanges();
    // Detour has no slot for another agent once the crowd is full.
    if (!this.crowd || this.crowdFull()) return "";
    const height = params?.height ?? DEFAULT_NAV_AGENT_PARAMS.height;
    const place = (height / 2 > CROWD_PLACEMENT.y && this.agentGround(position, params)) || position;
    const agent = addCrowdAgent(this.crowd, place, {
      radius: params?.radius ?? DEFAULT_NAV_AGENT_PARAMS.radius,
      height,
      maxSpeed: params?.maxSpeed ?? DEFAULT_NAV_AGENT_PARAMS.maxSpeed,
      maxAcceleration: params?.maxAcceleration ?? DEFAULT_NAV_AGENT_PARAMS.maxAcceleration,
    });
    if (!agent) return "";
    const id = `agent-${this.nextAgent}`;
    this.nextAgent += 1;
    this.agents.set(id, agent);
    return id;
  }

  updateAgent(id: string, params: NavAgentParams): void {
    const agent = this.agents.get(id);
    if (!agent) return;
    // Written into the agent's own parameters, as Detour's `updateAgentParameters` copies them: Recast's
    // `updateParameters` would leave a parameter record on the heap for every call.
    const finite = (value: number | undefined): value is number => typeof value === "number" && Number.isFinite(value);
    if (finite(params.radius)) agent.radius = params.radius;
    if (finite(params.height)) agent.height = params.height;
    if (finite(params.maxSpeed)) agent.maxSpeed = params.maxSpeed;
    if (finite(params.maxAcceleration)) agent.maxAcceleration = params.maxAcceleration;
  }

  stopAgent(id: string): void {
    this.agents.get(id)?.resetMoveTarget();
  }

  removeAgent(id: string): void {
    const agent = this.agents.get(id);
    this.agentSyncs.delete(id);
    if (!agent || !this.crowd) {
      this.agents.delete(id);
      return;
    }
    this.crowd.removeAgent(agent);
    this.agents.delete(id);
  }

  agentPosition(id: string): NavPoint | null {
    const point = { x: 0, y: 0, z: 0 };
    return this.agentPositionInto(id, point) ? point : null;
  }

  agentVelocity(id: string): NavPoint | null {
    const point = { x: 0, y: 0, z: 0 };
    return this.agentVelocityInto(id, point) ? point : null;
  }

  agentPositionInto(id: string, out: NavPoint): boolean {
    const raw = this.agents.get(id)?.raw;
    if (!raw) return false;
    out.x = raw.get_npos(0);
    out.y = raw.get_npos(1);
    out.z = raw.get_npos(2);
    return true;
  }

  agentVelocityInto(id: string, out: NavPoint): boolean {
    const raw = this.agents.get(id)?.raw;
    if (!raw) return false;
    out.x = raw.get_vel(0);
    out.y = raw.get_vel(1);
    out.z = raw.get_vel(2);
    return true;
  }

  agentDebugState(id: string): NavAgentDebugState | null {
    const agent = this.agents.get(id);
    if (!agent) return null;
    const request = agent.raw.targetState;
    const hasTarget = this.agentHasTarget(id);
    const position = agent.position();
    const velocity = agent.velocity();
    const target = hasTarget ? agent.target() : null;
    const corners = hasTarget ? agent.corners() : [];
    const arrived = target !== null && Math.hypot(target.x - position.x, target.z - position.z) <= agent.radius &&
      Math.hypot(velocity.x, velocity.y, velocity.z) < ARRIVED_SPEED;
    const state = agent.state() === Detour.DT_CROWDAGENT_STATE_INVALID ? "invalid" :
      agent.state() === Detour.DT_CROWDAGENT_STATE_OFFMESH ? "off mesh" :
      request === Detour.DT_CROWDAGENT_TARGET_FAILED ? "failed" :
      !hasTarget ? "idle" : arrived ? "arrived" :
      request === Detour.DT_CROWDAGENT_TARGET_VALID ? "moving" : "planning";
    return {
      position, velocity, radius: agent.radius, height: agent.height, target,
      path: corners.length > 0 && !arrived ? [position, ...corners] : [],
      state,
    };
  }

  agentHasTarget(id: string): boolean {
    const request = this.agents.get(id)?.raw.targetState;
    return request !== undefined && request !== Detour.DT_CROWDAGENT_TARGET_NONE && request !== Detour.DT_CROWDAGENT_TARGET_VELOCITY;
  }

  agentOnNavMesh(id: string): boolean {
    const agent = this.agents.get(id);
    return !!agent && agent.state() !== Detour.DT_CROWDAGENT_STATE_INVALID;
  }

  syncAgentPosition(id: string, position: NavPoint): boolean {
    // As `closestPoint` would, so the revision below covers every pending change.
    this.flushPendingChanges();
    const agent = this.agents.get(id);
    const last = this.agentSyncs.get(id);
    // The same input over the same navmesh projects to the same point. npos holds
    // that point exactly (both are float32) unless the crowd step moved it since.
    if (agent && last && last.revision === this.meshRevision &&
      last.x === position.x && last.y === position.y && last.z === position.z &&
      agent.raw.get_npos(0) === last.px && agent.raw.get_npos(1) === last.py && agent.raw.get_npos(2) === last.pz) {
      return true;
    }
    const projected = this.closestPoint(position);
    if (!agent || !projected) {
      this.agentSyncs.delete(id);
      return false;
    }
    // Detour moves the corridor to npos during update. teleport() would reset
    // both the target and accumulated velocity, preventing physical steering.
    agent.raw.set_npos(0, projected.x);
    agent.raw.set_npos(1, projected.y);
    agent.raw.set_npos(2, projected.z);
    const sync = last ?? { x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, revision: 0 };
    sync.x = position.x;
    sync.y = position.y;
    sync.z = position.z;
    sync.px = projected.x;
    sync.py = projected.y;
    sync.pz = projected.z;
    sync.revision = this.meshRevision;
    this.agentSyncs.set(id, sync);
    return true;
  }

  setAgentTarget(id: string, target: NavPoint): boolean {
    this.flushPendingChanges();
    const agent = this.agents.get(id);
    if (!agent) return false;
    return agent.requestMoveTarget(target);
  }

  stepCrowd(dtSeconds: number): void {
    this.flushPendingChanges();
    this.crowd?.update(dtSeconds);
  }

  /**
   * Applies the queued obstacle changes. They wait for the next query or crowd step, so a batch rebuilds each touched
   * layer and restamps the cost volumes once.
   */
  private flushTileCache(): void {
    if ((this.obstacleQueue.length === 0 && !this.tileCacheStalled) || !this.tileCache || !this.navMesh) return;
    this.meshRevision += 1;
    this.restoreCostVolumePolys();
    // An update that failed left layers to rebuild, and Detour's list has room for the next batch's only without them.
    if (this.tileCacheStalled) this.tileCacheStalled = !this.finishTileCacheUpdate(this.tileCache, this.navMesh);
    while (!this.tileCacheStalled && this.obstacleQueue.length > 0) {
      const sent = this.sendObstacleBatch(this.tileCache);
      this.tileCacheStalled = !this.finishTileCacheUpdate(this.tileCache, this.navMesh) || sent === 0;
    }
    // Detour queries retain the same mutable NavMesh. Tile rebuilds do not
    // require allocating a replacement query; only stamped areas need refresh.
    this.costVolumesDirty = true;
  }

  /** Each update rebuilds one touched layer; false when one fails with others left. */
  private finishTileCacheUpdate(tileCache: TileCache, navMesh: NavMesh): boolean {
    for (;;) {
      const result = tileCache.update(navMesh);
      if (result.upToDate) return true;
      if (!result.success) return false;
    }
  }

  /** Hands Detour as many queued changes as it can apply at once, and returns how many. */
  private sendObstacleBatch(tileCache: TileCache): number {
    const queue = this.obstacleQueue, rebuilds = this.batchLayers;
    let sent = 0, listed = 0;
    for (; sent < queue.length; sent += 1) {
      const entry = queue[sent]!, { layers } = entry.piece;
      let added = 0;
      for (let index = 0; index < layers.length; index += 1) if (!isListed(rebuilds, listed, layers[index]!)) added += 1;
      if (sent === TILE_CACHE_MAX_REQUESTS || listed + added > TILE_CACHE_MAX_REBUILDS) break;
      if (entry.obstacle) {
        if (!tileCache.removeObstacle(entry.obstacle).success) break;
      } else {
        // A place that a piece of this batch leaves is free only after the update.
        const obstacle = addTileCacheObstacle(tileCache, entry.piece);
        if (!obstacle) break;
        entry.obstacle = obstacle;
      }
      for (let index = 0; index < layers.length; index += 1) if (!isListed(rebuilds, listed, layers[index]!)) rebuilds[listed++] = layers[index]!;
    }
    for (let index = sent; index < queue.length; index += 1) queue[index - sent] = queue[index]!;
    queue.length -= sent;
    return sent;
  }

  private flushPendingChanges(): void {
    this.flushTileCache();
    if (this.costVolumesDirty) {
      this.meshRevision += 1;
      this.restoreCostVolumePolys();
      if (!this.costOrder) this.applyAreaCosts();
      this.stampCostVolumes();
      this.costVolumesDirty = false;
    }
  }

  private walkablePolyArea(): number {
    return this.tileCache ? WALKABLE_AREA : 0;
  }

  private restoreCostVolumePolys(): void {
    this.costVolumes.forEach(this.restorePolys);
  }

  /** Takes a volume's price off the polygons it is on. */
  private readonly restorePolys = (record: CostRecord): void => {
    if (!this.navMesh) return;
    const walkable = this.walkablePolyArea();
    for (let index = 0; index < record.priced; index += 1) this.navMesh.setPolyArea(record.polyRefs[index]!, walkable);
    record.priced = 0;
  };

  /** Gives each distinct cost an area of its own. They change only with the volumes, and with them the order these are stamped in. */
  private applyAreaCosts(): void {
    const costs = [...new Set([...this.costVolumes.values()].map((record) => record.volume.cost))].sort((a, b) => a - b);
    this.costAreas = new Map(costs.map((cost, index) => [cost, index + 1]));
    const walkable = 1;
    this.query?.defaultFilter.setAreaCost(0, walkable);
    this.query?.defaultFilter.setAreaCost(WALKABLE_AREA, walkable);
    const crowdFilter = this.crowd?.getFilter(0);
    crowdFilter?.setAreaCost(0, walkable);
    crowdFilter?.setAreaCost(WALKABLE_AREA, walkable);
    for (const [cost, area] of this.costAreas) {
      this.query?.defaultFilter.setAreaCost(area, cost);
      crowdFilter?.setAreaCost(area, cost);
    }
  }

  /**
   * Puts each volume's price on the polygons it prices: for a `baked` one those cut out for a volume whose centre it holds,
   * else all it touches. At every tick an obstacle moves in, each volume asks again, so the lists and the query's buffer stay.
   */
  private stampCostVolumes(): void {
    if (!this.query || !this.navMesh) return;
    // More expensive overlapping volumes win independently of insertion order.
    const volumes = (this.costOrder ??= [...this.costVolumes.values()].sort((a, b) => a.volume.cost - b.volume.cost));
    for (let at = 0; at < volumes.length; at += 1) {
      const record = volumes[at]!, { volume, polyRefs } = record, area = this.costAreas.get(volume.cost)!;
      const found = this.polysInBox(this.query, record), refs = this.volumePolys?.refs;
      let priced = 0;
      for (let index = 0; index < found; index += 1) {
        const ref = refs!.get(index);
        if (!ref || (volume.baked && !this.isCutPolyIn(ref, volume.pose, record.half))) continue;
        this.navMesh.setPolyArea(ref, area);
        polyRefs[priced++] = ref;
      }
      record.priced = priced;
    }
  }

  private isCutPolyIn(ref: number, center: NavPoint, half: NavPoint): boolean {
    // As `NavMesh.getTileAndPolyByRefUnsafe`, which wraps what it finds in three objects.
    const { tile, poly } = this.navMesh!.raw.getTileAndPolyByRef(ref);
    if (!(poly.flags & COST_CUT_FLAG)) return false;
    const count = poly.vertCount;
    let x = 0;
    let z = 0;
    for (let i = 0; i < count; i += 1) {
      const vertex = poly.get_verts(i) * 3;
      x += tile.get_verts(vertex) / count;
      z += tile.get_verts(vertex + 2) / count;
    }
    return Math.abs(x - center.x) <= half.x && Math.abs(z - center.z) <= half.z;
  }

  /**
   * Finds every polygon that overlaps a volume's box into `volumePolys`, whose room grows until none are left out, and
   * returns how many. As `NavMeshQuery.queryPolygons`, which copies its whole buffer into a list at each call.
   */
  private polysInBox(query: NavMeshQuery, { centerArray, halfArray }: CostRecord): number {
    let polys = this.volumePolys;
    if (!polys) {
      polys = this.volumePolys = { refs: new UnsignedIntArray(), count: new Raw.IntRef(), room: COST_VOLUME_QUERY_POLYS };
      polys.refs.resize(polys.room);
    }
    for (;;) {
      const status = query.raw.queryPolygons(centerArray, halfArray, query.defaultFilter.raw, polys.refs.raw, polys.count, polys.room);
      if (!statusSucceed(status)) return 0;
      if (!statusDetail(status, Detour.DT_BUFFER_TOO_SMALL)) return polys.count.value;
      polys.refs.resize(polys.room *= 2);
    }
  }

  /** Frees the navmesh and everything built on it, and lets go of the Recast module. Idempotent. */
  dispose(): void {
    this.releaseNavMesh();
    if (this.holdsModule) {
      this.holdsModule = false;
      releaseNavigation();
    }
  }

  /** Frees the navmesh and everything built on it; the backend keeps holding the module. */
  private releaseNavMesh(): void {
    // Recast's NavMeshQuery.destroy frees only the native query, leaving its C++ wrapper and default filter allocated,
    // and the crowd holds a second such wrapper and filter. Deleting a wrapper never frees the query it points to, so
    // the crowd's wrapper is released here while freeing the crowd frees that query.
    if (this.crowd) {
      Raw.destroy(this.crowd.navMeshQuery.defaultFilter.raw);
      Raw.destroy(this.crowd.navMeshQuery.raw);
    }
    this.crowd?.destroy();
    if (this.volumePolys) {
      this.volumePolys.refs.destroy();
      Raw.destroy(this.volumePolys.count);
      this.volumePolys = null;
    }
    if (this.query) {
      this.query.destroy();
      Raw.destroy(this.query.defaultFilter.raw);
      Raw.destroy(this.query.raw);
    }
    if (this.loaded) {
      destroyImportedNavMesh(this.loaded.imported);
      if (this.loaded.meshProcess) Raw.destroy(this.loaded.meshProcess.raw);
    }
    this.loaded = null;
    this.crowd = null;
    this.query = null;
    this.tileCache = null;
    this.navMesh = null;
    this.meshRevision += 1;
    this.obstacleQueue = [];
    this.obstaclePlaces = 0;
    this.tileCacheStalled = false;
    this.costVolumesDirty = false;
    this.obstacles.clear();
    this.agents.clear();
    this.agentSyncs.clear();
    this.costVolumes.clear();
    this.costAreas.clear();
    this.costOrder = null;
  }
}

/**
 * A cost volume with half its search box, both as the query takes them too, and the polygons its price is on: the first
 * `priced` of `polyRefs`.
 */
type CostRecord = { volume: NavCostVolume; half: NavPoint; centerArray: number[]; halfArray: number[]; polyRefs: number[]; priced: number };

type AgentSync = { x: number; y: number; z: number; px: number; py: number; pz: number; revision: number };

/** The Walkable Height a bake wrote into every tile of `navMesh`; 0 when it has none. */
function bakedWalkableHeight(navMesh: NavMesh): number {
  for (let index = 0; index < navMesh.getMaxTiles(); index += 1) {
    const header = navMesh.getTile(index).header();
    if (header) return header.walkableHeight();
  }
  return 0;
}

/** The box Detour searches for a volume's polygons; a cylinder uses its bounding box. */
function costVolumeHalfExtents(volume: NavCostVolume): NavPoint {
  return {
    x: Math.max(Math.abs(volume.size.x), MIN_OBSTACLE_EXTENT) / 2,
    y: Math.max(Math.abs(volume.size.y), MIN_OBSTACLE_EXTENT) / 2 + COST_VOLUME_SURFACE_MARGIN,
    z: Math.max(Math.abs(volume.size.z), MIN_OBSTACLE_EXTENT) / 2,
  };
}

export function createNavigationBackend(): NavigationBackend {
  return new RecastNavigationBackend();
}

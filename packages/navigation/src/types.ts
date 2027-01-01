import type { UnsignedCharArray } from "@recast-navigation/core";

export type NavPoint = { x: number; y: number; z: number };

export type NavObstacleKind = "box" | "cylinder";

/**
 * Why a navmesh takes no obstacle: it was not baked as Dynamic Obstacles, the obstacle has no size (or one or a
 * place that is no number), it needs more places than its tile cache has left, or more than 8 of its layers overlap at
 * one height where the obstacle is.
 */
export type NavObstacleRefusal = "no-tile-cache" | "size" | "full" | "layers";
/** Hears why an obstacle was refused and, for `full`, how many free places it needs (`freeObstaclePlaces`). */
export type NavObstacleRefused = (reason: NavObstacleRefusal, places: number) => void;

/**
 * The world plane a NavMesh lies on, its own Plane setting: `xz` is ground to walk over (Y up, Recast's own axes), `xy`
 * a 2D world seen from the front, remapped onto Recast's ground (`worldToRecast`). The bake writes it into its bytes,
 * and everything that reads them follows it, never the Scene's Viewport or Physics World.
 */
export type NavMeshPlane = "xz" | "xy";

/**
 * A NavMesh's Type: `static` is baked in the editor and never changes in play, `dynamicObstacles` is baked with a tile
 * cache, which NavMesh Blockers and Add Obstacle cut holes in while the game runs. `dynamic` has no bake: its tiles are
 * built while the game runs (`DynamicNavMesh`). The Inspector does not offer it yet.
 */
export type NavMeshType = "static" | "dynamicObstacles" | "dynamic";

/** One built tile in Recast's memory, which `NavigationBackend.putTile` takes over. */
export type NavTileData = UnsignedCharArray["raw"];

/** An empty mesh whose square tiles come one by one, in Recast's space. */
export type NavTileLayout = {
  plane: NavMeshPlane;
  /** Where tile 0 starts on both axes. */
  start: number;
  /** A tile's side in world units. */
  side: number;
  maxTiles: number;
  maxPolys: number;
  /** The Walkable Height its tiles are built with, in world units. */
  walkableHeight: number;
};

/** `pose` is the volume center; `size` is its full extent (a cylinder's X/Z are diameters). */
export type NavCostVolume = {
  id?: string;
  kind: NavObstacleKind;
  pose: NavPoint;
  size: NavPoint;
  cost: number;
  /**
   * The navmesh was baked with this volume (`NavMeshGenerateInput.costAreas`): only the polygons cut out for one are
   * priced. Without it every polygon the volume touches is, however far it reaches.
   */
  baked?: boolean;
};

/** A volume, the convex hull of flat x, y, z points, and its price: where two overlap, the dearer one keeps the ground. */
export type NavBakeCostArea = { points: ArrayLike<number>; cost: number };

export type NavAgentParams = {
  radius?: number;
  height?: number;
  maxSpeed?: number;
  maxAcceleration?: number;
};

export type NavAgentDebugState = {
  position: NavPoint;
  velocity: NavPoint;
  radius: number;
  height: number;
  target: NavPoint | null;
  path: NavPoint[];
  state: string;
};

export type NavigationBackend = {
  /** The imported navmesh's plane, which callers convert their points by; `xz` before the first import. */
  readonly plane: NavMeshPlane;
  /** Release native query, crowd, tile cache and imported allocation resources. Idempotent. */
  dispose(): void;
  importNavMesh(bytes: Uint8Array): void;
  /** Replaces the navmesh with an empty one for the tiles of a Dynamic NavMesh (`putTile`). */
  openTiles(layout: NavTileLayout): void;
  /** Puts a built tile in the place of the one at `x`, `z`, or takes that away; agents on it walk on. Takes over `data`. */
  putTile(x: number, z: number, data: NavTileData | null): void;
  /**
   * The area whose ground costs `cost` to cross, for the tiles of a Dynamic NavMesh. Detour has 62 of them: further
   * prices take the nearest one there is.
   */
  tileCostArea(cost: number): number;
  /** Straight path from start to goal; empty when the goal cannot be reached. */
  findPath(from: NavPoint, to: NavPoint): NavPoint[];
  closestPoint(point: NavPoint): NavPoint | null;
  /**
   * Applies pending obstacle and cost changes, as a query does, and returns a number that changes whenever a
   * `closestPoint` result can: on an import, a dispose, and each flush that rebuilt tiles or restamped areas.
   */
  navMeshRevision(): number;
  /**
   * A walkable point within `radius` of `center` on the ground plane (Recast XZ, height ignored), drawn evenly
   * with `random` (values in [0, 1)); null when `center` is out of the query reach of the mesh.
   */
  randomPointInRadius(center: NavPoint, radius: number, random: () => number): NavPoint | null;
  /**
   * Carve an obstacle centered on `pose` before the next query. `size` is the full extent (a cylinder uses the larger of
   * X/Z as its diameter and Y as its height); ground with less than the bake's Walkable Height of room under it closes
   * too; `yaw` turns a box about +Y in radians. All of it or nothing: when it cannot be carved in full, this returns ""
   * and tells `refused` why.
   */
  addObstacle(
    kind: NavObstacleKind, pose: NavPoint, size: NavPoint, yaw?: number, refused?: NavObstacleRefused,
  ): string;
  /**
   * Carve obstacle `id` as this one instead, before the next query; nothing is rebuilt when it closes the same cells.
   * False when `id` carves nothing or, after telling `refused` why, when the new one cannot be carved in full: `id` is
   * then gone.
   */
  moveObstacle(
    id: string, kind: NavObstacleKind, pose: NavPoint, size: NavPoint, yaw?: number, refused?: NavObstacleRefused,
  ): boolean;
  /** Places left for obstacles; a large obstacle takes several. */
  freeObstaclePlaces(): number;
  removeObstacle(id: string): void;
  applyCostVolume(volume: NavCostVolume): void;
  /** Restore the polygons of a volume applied with this id. */
  removeCostVolume(id: string): void;
  /**
   * Where the crowd puts an agent at `position`: on the nearest ground in Detour's reach (4 m to each side, 3 m up and
   * down) or, for one so tall that its middle is further up, on the ground at its feet. Null when it has neither.
   */
  agentGround(position: NavPoint, params?: NavAgentParams): NavPoint | null;
  /** Puts an agent on its `agentGround`; off the navmesh without one. Returns "" without a navmesh or when the crowd is full. */
  addAgent(position: NavPoint, params?: NavAgentParams): string;
  /** Apply live radius / height / maxSpeed / maxAcceleration to a crowd agent. */
  updateAgent(id: string, params: NavAgentParams): void;
  /** Clears the crowd agent's current move target. */
  stopAgent(id: string): void;
  removeAgent(id: string): void;
  agentPosition(id: string): NavPoint | null;
  agentVelocity(id: string): NavPoint | null;
  /** `agentPosition` written into `out`, for per-tick readers; false, leaving `out` as it was, without the agent. */
  agentPositionInto(id: string, out: NavPoint): boolean;
  /** `agentVelocity` written into `out`; false, leaving `out` as it was, without the agent. */
  agentVelocityInto(id: string, out: NavPoint): boolean;
  /** Actual crowd state and corridor corners; never a fresh path query. */
  agentDebugState(id: string): NavAgentDebugState | null;
  /** The crowd holds as many agents as it can, so `addAgent` adds no other until one leaves. */
  crowdFull(): boolean;
  /** The agent is on its way to a target, or at it; Detour drops one that an obstacle covered with no ground near. */
  agentHasTarget(id: string): boolean;
  /** The agent stands on a NavMesh polygon; Detour adds one placed off the mesh, but it never moves. */
  agentOnNavMesh(id: string): boolean;
  /**
   * Correct a physically resolved pose without clearing the path or velocity.
   * The same position over an unchanged navmesh, with the crowd pose still
   * where the last sync put it, keeps that projection without a new query.
   */
  syncAgentPosition(id: string, position: NavPoint): boolean;
  setAgentTarget(id: string, target: NavPoint): boolean;
  stepCrowd(dtSeconds: number): void;
};

/**
 * NavMesh bake settings. Cell size / height and the walkable height, climb and
 * radius are world units (centimetres) and the slope is in degrees; the bake
 * converts the walkable limits to cells (`navMeshRecastConfig`). The rest stay
 * in Recast's own units, so they scale with the cells: max edge length and
 * simplification error in cells, region areas as a side length in cells,
 * detail sample distance in cells and its max error in cell heights.
 */
export type NavMeshSettings = {
  plane: NavMeshPlane;
  cellSize: number;
  cellHeight: number;
  walkableSlopeAngle: number;
  walkableHeight: number;
  walkableClimb: number;
  walkableRadius: number;
  maxEdgeLen: number;
  maxSimplificationError: number;
  minRegionArea: number;
  mergeRegionArea: number;
  maxVertsPerPoly: number;
  detailSampleDist: number;
  detailSampleMaxError: number;
};

export type NavMeshGenerateSettings = Partial<NavMeshSettings> & {
  /** Static when missing. Dynamic Obstacles bakes a tile cache, which is always tiled. */
  type?: NavMeshType;
  /** Split a Static navmesh into tiles; Dynamic Obstacles ignores it. */
  tiled?: boolean;
};

export type NavMeshGenerateInput = {
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  /** Volumes nobody walks on or in, each the convex hull of flat x, y, z points. They add no surface of their own. */
  blockers?: ReadonlyArray<ArrayLike<number>>;
  /** Ground that costs more to cross: the bake cuts its polygons along it, for `NavCostVolume.baked` to price. */
  costAreas?: readonly NavBakeCostArea[];
  settings?: NavMeshGenerateSettings;
};

/**
 * World units per metre: one unit is one centimetre (`UNITS_PER_METRE` in `@haptic/core`, which this package does not
 * depend on). Navigation's world-unit defaults are written in metres through it.
 */
export const NAV_UNITS_PER_METRE = 100;

export const DEFAULT_NAV_MESH_SETTINGS: NavMeshSettings = {
  plane: "xz",
  cellSize: 0.2 * NAV_UNITS_PER_METRE,
  cellHeight: 0.2 * NAV_UNITS_PER_METRE,
  walkableSlopeAngle: 60,
  walkableHeight: 2 * NAV_UNITS_PER_METRE,
  walkableClimb: 0.4 * NAV_UNITS_PER_METRE,
  walkableRadius: 0.5 * NAV_UNITS_PER_METRE,
  maxEdgeLen: 12,
  maxSimplificationError: 1.3,
  minRegionArea: 8,
  mergeRegionArea: 20,
  maxVertsPerPoly: 6,
  detailSampleDist: 6,
  detailSampleMaxError: 1,
};

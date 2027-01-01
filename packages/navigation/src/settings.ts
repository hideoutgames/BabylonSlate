import {
  DEFAULT_NAV_MESH_SETTINGS,
  NAV_UNITS_PER_METRE,
  type NavAgentParams,
  type NavMeshGenerateSettings,
  type NavMeshPlane,
  type NavMeshSettings,
  type NavMeshType,
} from "./types";

export type NavMeshActorSettings = NavMeshSettings & {
  type: NavMeshType;
  tiled: boolean;
  autoBakeOnSave: boolean;
  bakeBoundsEnabled: boolean;
  bakeBoundsMin: { x: number; y: number; z: number };
  bakeBoundsMax: { x: number; y: number; z: number };
};

export const DEFAULT_NAV_AGENT_PARAMS: Required<NavAgentParams> = {
  radius: 0.5 * NAV_UNITS_PER_METRE,
  height: 2 * NAV_UNITS_PER_METRE,
  maxSpeed: 3.5 * NAV_UNITS_PER_METRE,
  maxAcceleration: 8 * NAV_UNITS_PER_METRE,
};

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asPlane(value: unknown, fallback: NavMeshPlane): NavMeshPlane {
  return value === "xz" || value === "xy" ? value : fallback;
}

function asType(value: unknown, fallback: NavMeshType): NavMeshType {
  return value === "static" || value === "dynamicObstacles" || value === "dynamic" ? value : fallback;
}

function asVector3(
  value: unknown,
  fallback: { x: number; y: number; z: number },
): { x: number; y: number; z: number } {
  if (Array.isArray(value) && value.length >= 3) {
    return {
      x: asNumber(value[0], fallback.x),
      y: asNumber(value[1], fallback.y),
      z: asNumber(value[2], fallback.z),
    };
  }
  if (!value || typeof value !== "object") return { ...fallback };
  const row = value as { x?: unknown; y?: unknown; z?: unknown };
  return {
    x: asNumber(row.x, fallback.x),
    y: asNumber(row.y, fallback.y),
    z: asNumber(row.z, fallback.z),
  };
}

export function defaultNavMeshComponentProperties(): NavMeshActorSettings {
  return {
    ...DEFAULT_NAV_MESH_SETTINGS,
    type: "static",
    tiled: false,
    autoBakeOnSave: false,
    bakeBoundsEnabled: false,
    bakeBoundsMin: { x: -50 * NAV_UNITS_PER_METRE, y: -10 * NAV_UNITS_PER_METRE, z: -50 * NAV_UNITS_PER_METRE },
    bakeBoundsMax: { x: 50 * NAV_UNITS_PER_METRE, y: 10 * NAV_UNITS_PER_METRE, z: 50 * NAV_UNITS_PER_METRE },
  };
}

export function parseNavMeshActorSettings(
  properties: Record<string, unknown>,
): NavMeshActorSettings {
  const defaults = defaultNavMeshComponentProperties();
  return {
    plane: asPlane(properties.plane, defaults.plane),
    cellSize: asNumber(properties.cellSize, defaults.cellSize),
    cellHeight: asNumber(properties.cellHeight, defaults.cellHeight),
    walkableSlopeAngle: asNumber(
      properties.walkableSlopeAngle,
      defaults.walkableSlopeAngle,
    ),
    walkableHeight: asNumber(properties.walkableHeight, defaults.walkableHeight),
    walkableClimb: asNumber(properties.walkableClimb, defaults.walkableClimb),
    walkableRadius: asNumber(properties.walkableRadius, defaults.walkableRadius),
    maxEdgeLen: asNumber(properties.maxEdgeLen, defaults.maxEdgeLen),
    maxSimplificationError: asNumber(
      properties.maxSimplificationError,
      defaults.maxSimplificationError,
    ),
    minRegionArea: asNumber(properties.minRegionArea, defaults.minRegionArea),
    mergeRegionArea: asNumber(
      properties.mergeRegionArea,
      defaults.mergeRegionArea,
    ),
    maxVertsPerPoly: asNumber(
      properties.maxVertsPerPoly,
      defaults.maxVertsPerPoly,
    ),
    detailSampleDist: asNumber(
      properties.detailSampleDist,
      defaults.detailSampleDist,
    ),
    detailSampleMaxError: asNumber(
      properties.detailSampleMaxError,
      defaults.detailSampleMaxError,
    ),
    type: asType(properties.type, defaults.type),
    tiled: asBoolean(properties.tiled, defaults.tiled),
    autoBakeOnSave: asBoolean(properties.autoBakeOnSave, defaults.autoBakeOnSave),
    bakeBoundsEnabled: asBoolean(
      properties.bakeBoundsEnabled,
      defaults.bakeBoundsEnabled,
    ),
    bakeBoundsMin: asVector3(properties.bakeBoundsMin, defaults.bakeBoundsMin),
    bakeBoundsMax: asVector3(properties.bakeBoundsMax, defaults.bakeBoundsMax),
  };
}

export function parseNavMeshSettings(
  properties: Record<string, unknown>,
): NavMeshSettings {
  const parsed = parseNavMeshActorSettings(properties);
  return {
    plane: parsed.plane,
    cellSize: parsed.cellSize,
    cellHeight: parsed.cellHeight,
    walkableSlopeAngle: parsed.walkableSlopeAngle,
    walkableHeight: parsed.walkableHeight,
    walkableClimb: parsed.walkableClimb,
    walkableRadius: parsed.walkableRadius,
    maxEdgeLen: parsed.maxEdgeLen,
    maxSimplificationError: parsed.maxSimplificationError,
    minRegionArea: parsed.minRegionArea,
    mergeRegionArea: parsed.mergeRegionArea,
    maxVertsPerPoly: parsed.maxVertsPerPoly,
    detailSampleDist: parsed.detailSampleDist,
    detailSampleMaxError: parsed.detailSampleMaxError,
  };
}

/** What a NavMesh component bakes with: its settings plus its Type and Generate choices. */
export function navMeshGenerateSettings(properties: Record<string, unknown>): NavMeshGenerateSettings {
  const parsed = parseNavMeshActorSettings(properties);
  return {
    ...parseNavMeshSettings(properties),
    type: parsed.type,
    tiled: parsed.tiled,
  };
}

/** Recast rejects a Walkable Height under three cell heights. */
export const NAV_MIN_WALKABLE_HEIGHT_CELLS = 3;

/**
 * How far over a blocker's volume its closed ground reaches, in cell heights, baked or carved in Play: Recast rounds a
 * surface up to the next cell, so one just inside the volume may count as just over it, and a blocker lower than a cell
 * would close nothing. A floor less than a whole Cell Height over the top may close with it.
 */
export const SURFACE_ROUNDING = 0.99;

/** The finest Detail Sample Distance above 0: Recast knows the surface's height once a cell. */
export const NAV_MIN_DETAIL_SAMPLE_CELLS = 1;

/**
 * Detail Sample Distance 0, no surface samples, as Recast takes it: a distance no polygon spans, since its grid has at
 * most 65535 cells a side. Its own 0 (which its generators also make of anything under 0.9) reads outside the module's
 * memory: `rcBuildPolyMeshDetail` outlines a polygon only while it samples.
 */
const NO_DETAIL_SAMPLES = 0x20000;

/**
 * Recast walks only surfaces less steep than its angle, so a flat floor fails at 0. This much more (degrees) makes the
 * steepest walkable slope walkable itself, float error in a floor's normal included.
 */
const SLOPE_SLACK = 0.1;

/**
 * The settings an X/Y bake has no use for: its floor is flat and its walls all stand `NAV_2D_WALL_HEIGHT` tall. It takes
 * their defaults whatever is stored, since other values can let agents through walls (a Walkable Climb of a wall's
 * height, a Cell Height that a whole wall fits in).
 */
export const NAV_XY_UNUSED_SETTINGS = [
  "cellHeight",
  "walkableSlopeAngle",
  "walkableHeight",
  "walkableClimb",
  "detailSampleDist",
  "detailSampleMaxError",
] as const satisfies ReadonlyArray<keyof NavMeshSettings>;

/** `settings` as their plane bakes them (`NAV_XY_UNUSED_SETTINGS`). */
function planeSettings(settings: NavMeshSettings): NavMeshSettings {
  if (settings.plane !== "xy") return settings;
  const out = { ...settings };
  for (const key of NAV_XY_UNUSED_SETTINGS) out[key] = DEFAULT_NAV_MESH_SETTINGS[key];
  return out;
}

/** Keeps a whole number of centimetres from flipping a cell count through float error (0.3 m cells are 30.000000000000004). */
const CELL_EPSILON = 1e-6;

/** `length` in cells of `cell`, rounded up: never less than the length asked for. */
function cellsUp(length: number, cell: number): number {
  return Math.max(0, Math.ceil(length / cell - CELL_EPSILON));
}

/** `length` in cells of `cell`, rounded down: never more than the length asked for. */
function cellsDown(length: number, cell: number): number {
  return Math.max(0, Math.floor(length / cell + CELL_EPSILON));
}

/**
 * The Recast config for `settings`, the one conversion every bake uses. Walkable Height and Climb become cell heights
 * and Walkable Radius cells, rounded as Recast's own sample converts agent sizes: height and radius up, so an agent is
 * never given less room than it needs, and climb down, so it never steps higher than allowed. Walkable Height is at
 * least `NAV_MIN_WALKABLE_HEIGHT_CELLS`. The other settings are already in Recast's units and pass through, but for the
 * slope and detail distances Recast cannot take as they are. An X/Y bake keeps only the settings it has a use for.
 */
export function navMeshRecastConfig(authored: NavMeshSettings) {
  const settings = planeSettings(authored);
  return {
    cs: settings.cellSize,
    ch: settings.cellHeight,
    walkableSlopeAngle: Math.min(90, settings.walkableSlopeAngle + SLOPE_SLACK),
    walkableHeight: Math.max(NAV_MIN_WALKABLE_HEIGHT_CELLS, cellsUp(settings.walkableHeight, settings.cellHeight)),
    walkableClimb: cellsDown(settings.walkableClimb, settings.cellHeight),
    walkableRadius: cellsUp(settings.walkableRadius, settings.cellSize),
    maxEdgeLen: settings.maxEdgeLen,
    maxSimplificationError: settings.maxSimplificationError,
    minRegionArea: settings.minRegionArea,
    mergeRegionArea: settings.mergeRegionArea,
    maxVertsPerPoly: settings.maxVertsPerPoly,
    detailSampleDist: settings.detailSampleDist > 0
      ? Math.max(NAV_MIN_DETAIL_SAMPLE_CELLS, settings.detailSampleDist)
      : NO_DETAIL_SAMPLES,
    detailSampleMaxError: settings.detailSampleMaxError,
  };
}

export type NavMeshRecastConfig = ReturnType<typeof navMeshRecastConfig>;

export type NavMeshBlockerProperties = {
  dynamic: boolean;
  kind: "box" | "cylinder";
  area: "unwalkable" | "cost";
  cost: number;
};

export function defaultNavMeshBlockerComponentProperties(): NavMeshBlockerProperties {
  return { dynamic: false, kind: "box", area: "unwalkable", cost: 10 };
}

/** A Cost blocker's price: above 1, else the default. */
export function navBlockerCost(value: unknown): number {
  const n = asNumber(value, 10);
  return n > 1 ? n : 10;
}

export function parseNavMeshBlockerProperties(
  properties: Record<string, unknown>,
): NavMeshBlockerProperties {
  const defaults = defaultNavMeshBlockerComponentProperties();
  return {
    dynamic: asBoolean(properties.dynamic, defaults.dynamic),
    kind: properties.kind === "cylinder" ? "cylinder" : "box",
    area: properties.area === "cost" ? "cost" : "unwalkable",
    cost: navBlockerCost(properties.cost),
  };
}

export function parseNavAgentParams(
  properties: Record<string, unknown>,
): Required<NavAgentParams> {
  return {
    radius: asNumber(properties.radius, DEFAULT_NAV_AGENT_PARAMS.radius),
    height: asNumber(properties.height, DEFAULT_NAV_AGENT_PARAMS.height),
    maxSpeed: asNumber(properties.maxSpeed, DEFAULT_NAV_AGENT_PARAMS.maxSpeed),
    maxAcceleration: asNumber(
      properties.maxAcceleration,
      DEFAULT_NAV_AGENT_PARAMS.maxAcceleration,
    ),
  };
}

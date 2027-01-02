import { DEFAULT_NAV_MESH_SETTINGS, type NavMeshSettings } from "./types";

/*
 * How a NavMesh's settings become Recast's: for bakes and a Dynamic NavMesh. A game with a baked one never converts.
 */

/** Recast rejects a Walkable Height under three cell heights. */
export const NAV_MIN_WALKABLE_HEIGHT_CELLS = 3;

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

/**
 * Navmesh baking (Recast's generators). Editor-only: games load baked navmeshes (`createNavigationBackend`) and never
 * bundle the generators.
 */
import { FloatArray, Raw, Recast, exportNavMesh, exportTileCache, type RecastBuildContext } from "@recast-navigation/core";
import { generateSoloNavMesh, generateTileCache, generateTiledNavMesh } from "@recast-navigation/generators";
import { blockerPrisms } from "./blocker-volumes";
import { packBakedNavMesh } from "./chunk";
import { bakedCostArea, COST_VOLUME_SURFACE_MARGIN, destroyTileCache, initNavigation, openCostPolys, walkableTileCacheMeshProcess } from "./recast-backend";
import { navMeshRecastConfig, type NavMeshRecastConfig } from "./recast-config";
import { SURFACE_ROUNDING } from "./settings";
import { DEFAULT_NAV_MESH_SETTINGS, type NavMeshGenerateInput } from "./types";

/** Tiled and tile-cache bakes split the input into square tiles of this many cells. */
const TILE_SIZE = 32;
/** Tile-cache layer budget per tile; a bake that overflows it is retried with twice the budget. */
const TILE_CACHE_LAYERS_PER_TILE = 4;
const TILE_CACHE_MAX_LAYERS_PER_TILE = 32;
/** Places for obstacles. One takes a place for each piece it is cut into (`obstaclePieces`), about one a tile. */
const TILE_CACHE_MAX_OBSTACLES = 1024;

function recastGenerateErrorMessage(error: string | undefined): Error {
  return new Error(
    error ? `generateNavMesh failed: ${error}` : "generateNavMesh failed",
  );
}

/**
 * Runs `generate` with the ground inside `blockers` closed, and the ground under them where an agent has no headroom,
 * and with the ground inside `costAreas` marked, which Recast then gives polygons of its own.
 * Recast's generators take no areas, so this puts the step in where their pipeline leaves room for it: right before the
 * walkable area shrinks by the agent's radius, which then keeps agents off the blockers as off any wall. Marking adds no
 * surface, so nothing is walkable on top, and a blocker lower than Walkable Climb still blocks. Throws when Recast never
 * came by that step: the blockers would be missing from the bake without a word.
 */
function withBlockers<T>({ blockers = [], costAreas = [] }: NavMeshGenerateInput, config: NavMeshRecastConfig, generate: () => T): T {
  const marks = [
    // The dearest last, so it keeps ground that two of them share.
    ...[...costAreas].sort((a, b) => a.cost - b.cost).flatMap(({ points }, index) => blockerPrisms(points, config.cs, config.ch)
      .map(({ outline, bottom, top }) => ({ outline, area: bakedCostArea(index),
        bottom: bottom - COST_VOLUME_SURFACE_MARGIN, top: top + COST_VOLUME_SURFACE_MARGIN }))),
    ...blockers.flatMap((points) => blockerPrisms(points, config.cs, config.ch))
      .map(({ outline, bottom, top }) => ({ outline, area: Recast.RC_NULL_AREA,
        bottom: bottom - (config.walkableHeight - 1) * config.ch, top: top + SURFACE_ROUNDING * config.ch })),
  ];
  if (marks.length === 0) return generate();
  const outlines = marks.map((mark) => {
    const outline = new FloatArray();
    outline.copy(mark.outline);
    return outline;
  });
  const recast = Raw.Recast;
  const erode = recast.erodeWalkableArea;
  let marked = false;
  recast.erodeWalkableArea = (context, radius, field) => {
    marked = true;
    marks.forEach(({ outline, area, bottom, top }, index) =>
      recast.markConvexPolyArea(context, outlines[index]!.raw, outline.length / 3, bottom, top, area, field));
    return erode.call(recast, context, radius, field);
  };
  try {
    const result = generate();
    if (!marked) throw new Error("The bake could not mark the ground at the scene's NavMesh Blockers.");
    return result;
  } finally {
    recast.erodeWalkableArea = erode;
    for (const outline of outlines) outline.destroy();
  }
}

/** Bakes Recast triangles into a navmesh's bytes, which carry the plane of `settings` (`packBakedNavMesh`). */
export async function generateNavMesh(
  input: NavMeshGenerateInput,
): Promise<Uint8Array> {
  // A bake keeps no Recast object: it loads the module without pinning it (`withNavigation`).
  await initNavigation();
  const settings = { ...DEFAULT_NAV_MESH_SETTINGS, ...input.settings };
  const { plane } = settings;
  const config = navMeshRecastConfig(settings);
  if (input.settings?.type === "dynamicObstacles") {
    return packBakedNavMesh({ plane, tileCache: true, data: withBlockers(input, config, () => generateTileCacheData(input, config)) });
  }
  return packBakedNavMesh({ plane, tileCache: false, data: withBlockers(input, config, () => generateNavMeshData(input, config)) });
}

/** A Solo or Tiled bake's export. */
function generateNavMeshData(
  input: NavMeshGenerateInput,
  config: NavMeshRecastConfig,
): Uint8Array {
  // What Show Navmesh draws of a Dynamic one in the editor; the game builds its own tiles.
  const solo = !input.settings?.tiled && input.settings?.type !== "dynamic";
  const result = solo ? generateSoloNavMesh(input.positions, input.indices, config) : generateTiled(input, config);
  if (!result.success) {
    const error = "error" in result ? result.error : undefined;
    const nothing = solo && error === SOLO_WITHOUT_POLYGONS && input.indices.length > 0 ? emptyNavMeshData(input, config) : null;
    if (nothing) return nothing;
    throw recastGenerateErrorMessage(error);
  }
  try {
    if (input.costAreas?.length) openCostPolys(result.navMesh);
    return exportNavMesh(result.navMesh);
  } finally {
    result.navMesh.destroy();
  }
}

const generateTiled = (input: NavMeshGenerateInput, config: NavMeshRecastConfig) =>
  generateTiledNavMesh(input.positions, input.indices, { ...config, tileSize: TILE_SIZE });

/** What Recast's solo generator says when nothing is walkable, but also when it has more vertices than one tile holds. */
const SOLO_WITHOUT_POLYGONS = "Failed to create Detour navmesh data";

/** The navmesh without ground a Tiled bake makes of `input` when nothing in it is walkable; null when something is. */
function emptyNavMeshData(input: NavMeshGenerateInput, config: NavMeshRecastConfig): Uint8Array | null {
  const { success, navMesh } = generateTiled(input, config);
  if (!success) return null;
  try {
    for (let index = 0; index < navMesh.getMaxTiles(); index += 1) if (navMesh.getTile(index).header()) return null;
    return exportNavMesh(navMesh);
  } finally {
    navMesh.destroy();
  }
}

/** The tile-cache generator only logs the walkable layers that did not fit its tile budget. */
function droppedTileCacheLayers(buildContext: RecastBuildContext): boolean {
  return buildContext.logs.some((entry) =>
    entry.category === Recast.RC_LOG_WARNING && entry.msg.startsWith("Failed to add tile to tile cache"));
}

function generateTileCacheData(
  input: NavMeshGenerateInput,
  config: NavMeshRecastConfig,
): Uint8Array {
  for (let layers = TILE_CACHE_LAYERS_PER_TILE; ; layers *= 2) {
    const process = walkableTileCacheMeshProcess();
    try {
      const result = generateTileCache(input.positions, input.indices, {
        ...config,
        tileSize: TILE_SIZE,
        expectedLayersPerTile: layers,
        maxObstacles: TILE_CACHE_MAX_OBSTACLES,
        tileCacheMeshProcess: process,
      });
      if (!result.success) {
        throw recastGenerateErrorMessage(
          "error" in result ? result.error : undefined,
        );
      }
      try {
        if (droppedTileCacheLayers(result.intermediates.buildContext)) {
          if (layers < TILE_CACHE_MAX_LAYERS_PER_TILE) continue;
          throw recastGenerateErrorMessage("too many stacked walkable layers for the tile cache");
        }
        return exportTileCache(result.navMesh, result.tileCache);
      } finally {
        destroyTileCache(result.tileCache);
        result.navMesh.destroy();
      }
    } finally {
      Raw.destroy(process.raw);
    }
  }
}

/**
 * Navmesh baking (Recast's generators). Editor-only: games load baked navmeshes (`createNavigationBackend`) and never
 * bundle the generators.
 */
import { FloatArray, Raw, Recast, exportNavMesh, exportTileCache, type RecastBuildContext } from "@recast-navigation/core";
import { generateSoloNavMesh, generateTileCache, generateTiledNavMesh } from "@recast-navigation/generators";
import { blockerPrisms } from "./blocker-volumes";
import { packBakedNavMesh } from "./chunk";
import { destroyTileCache, initNavigation, walkableTileCacheMeshProcess } from "./recast-backend";
import { navMeshRecastConfig, SURFACE_ROUNDING, type NavMeshRecastConfig } from "./settings";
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
 * Runs `generate` with the ground inside `blockers` closed, and the ground under them where an agent has no headroom.
 * Recast's generators take no areas, so this puts the step in where their pipeline leaves room for it: right before the
 * walkable area shrinks by the agent's radius, which then keeps agents off the blockers as off any wall. Marking adds no
 * surface, so nothing is walkable on top, and a blocker lower than Walkable Climb still blocks. Throws when Recast never
 * came by that step: the blockers would be missing from the bake without a word.
 */
function withBlockers<T>(blockers: NavMeshGenerateInput["blockers"], config: NavMeshRecastConfig, generate: () => T): T {
  const prisms = (blockers ?? []).flatMap((points) => blockerPrisms(points, config.cs, config.ch));
  if (prisms.length === 0) return generate();
  const outlines = prisms.map((prism) => {
    const outline = new FloatArray();
    outline.copy(prism.outline);
    return outline;
  });
  const recast = Raw.Recast;
  const erode = recast.erodeWalkableArea;
  let closed = false;
  recast.erodeWalkableArea = (context, radius, field) => {
    closed = true;
    prisms.forEach(({ outline, bottom, top }, index) => {
      recast.markConvexPolyArea(
        context, outlines[index]!.raw, outline.length / 3,
        bottom - (config.walkableHeight - 1) * config.ch, top + SURFACE_ROUNDING * config.ch,
        Recast.RC_NULL_AREA, field,
      );
    });
    return erode.call(recast, context, radius, field);
  };
  try {
    const result = generate();
    if (!closed) throw new Error("The bake could not close the ground at the scene's NavMesh Blockers.");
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
  if (input.settings?.supportDynamicObstacles) {
    return packBakedNavMesh({ plane, tileCache: true, data: withBlockers(input.blockers, config, () => generateTileCacheData(input, config)) });
  }
  return packBakedNavMesh({ plane, tileCache: false, data: withBlockers(input.blockers, config, () => generateNavMeshData(input, config)) });
}

/** A Solo or Tiled bake's export. */
function generateNavMeshData(
  input: NavMeshGenerateInput,
  config: NavMeshRecastConfig,
): Uint8Array {
  const solo = !input.settings?.tiled;
  const result = solo ? generateSoloNavMesh(input.positions, input.indices, config) : generateTiled(input, config);
  if (!result.success) {
    const error = "error" in result ? result.error : undefined;
    const nothing = solo && error === SOLO_WITHOUT_POLYGONS && input.indices.length > 0 ? emptyNavMeshData(input, config) : null;
    if (nothing) return nothing;
    throw recastGenerateErrorMessage(error);
  }
  try {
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

/**
 * Navmesh baking (Recast's generators). Editor-only: games load baked navmeshes (`createNavigationBackend`) and never
 * bundle the generators.
 */
import { Raw, Recast, exportNavMesh, exportTileCache, type RecastBuildContext } from "@recast-navigation/core";
import { generateSoloNavMesh, generateTileCache, generateTiledNavMesh } from "@recast-navigation/generators";
import { packBakedNavMesh } from "./chunk";
import { destroyTileCache, initNavigation, walkableTileCacheMeshProcess } from "./recast-backend";
import { navMeshRecastConfig, type NavMeshRecastConfig } from "./settings";
import { DEFAULT_NAV_MESH_SETTINGS, type NavMeshGenerateInput } from "./types";

/** Tiled and tile-cache bakes split the input into square tiles of this many cells. */
const TILE_SIZE = 32;
/** Tile-cache layer budget per tile; a bake that overflows it is retried with twice the budget. */
const TILE_CACHE_LAYERS_PER_TILE = 4;
const TILE_CACHE_MAX_LAYERS_PER_TILE = 32;
const TILE_CACHE_MAX_OBSTACLES = 128;

function recastGenerateErrorMessage(error: string | undefined): Error {
  return new Error(
    error ? `generateNavMesh failed: ${error}` : "generateNavMesh failed",
  );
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
    return packBakedNavMesh({ plane, tileCache: true, data: generateTileCacheData(input, config) });
  }
  const result = input.settings?.tiled
    ? generateTiledNavMesh(input.positions, input.indices, { ...config, tileSize: TILE_SIZE })
    : generateSoloNavMesh(input.positions, input.indices, config);
  if (!result.success) {
    throw recastGenerateErrorMessage(
      "error" in result ? result.error : undefined,
    );
  }
  try {
    return packBakedNavMesh({ plane, tileCache: false, data: exportNavMesh(result.navMesh) });
  } finally {
    result.navMesh.destroy();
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

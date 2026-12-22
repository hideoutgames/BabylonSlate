/**
 * Navmesh baking (Recast's generators). Editor-only: games load baked navmeshes (`createNavigationBackend`) and never
 * bundle the generators.
 */
import { FloatArray, Raw, Recast, exportNavMesh, exportTileCache, type RecastBuildContext } from "@recast-navigation/core";
import { generateSoloNavMesh, generateTileCache, generateTiledNavMesh } from "@recast-navigation/generators";
import { blockerPrisms } from "./blocker-volumes";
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

/**
 * How far over a volume its closed ground reaches, in cell heights: Recast rounds a surface up to the next cell, so one
 * just inside the volume may count as just over it. A surface flush with the top stays open.
 */
const SURFACE_ROUNDING = 0.99;

/**
 * Runs `generate` with the ground inside `blockers` closed, and the ground under them where an agent has no headroom.
 * Recast's generators take no areas, so this puts the step in where their pipeline leaves room for it: right before the
 * walkable area shrinks by the agent's radius, which then keeps agents off the blockers as off any wall. Marking adds no
 * surface, so nothing is walkable on top, and a blocker lower than Walkable Climb still blocks.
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
  recast.erodeWalkableArea = (context, radius, field) => {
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
    return generate();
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
  const result = withBlockers(input.blockers, config, () => input.settings?.tiled
    ? generateTiledNavMesh(input.positions, input.indices, { ...config, tileSize: TILE_SIZE })
    : generateSoloNavMesh(input.positions, input.indices, config));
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

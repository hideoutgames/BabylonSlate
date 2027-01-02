/**
 * How a Dynamic NavMesh is built while the game runs: every number a measurement on a device may change, in this one
 * place. They are counts, never times, so the same game builds the same tiles in the same order on every device; a
 * slow one only takes longer for each.
 */
export const DYNAMIC_NAVMESH = {
  /** A tile's side in cells: 6.4 m at the default Cell Size. Larger tiles cost more at once and join less often. */
  tileCells: 32,
  /** Tiles built in one tick of the game. */
  tilesPerTick: 1,
  /** Tiles around each agent and the player, in every direction, that are built before the Scene is shown. */
  startRings: 1,
  /**
   * Tiles the mesh holds at once, and polygons in one of them. Detour names a polygon with 22 bits for both, so twice
   * the tiles leaves half the polygons. 8192 tiles of 6.4 m are a filled square of 579 m.
   */
  maxTiles: 8192,
  maxPolysPerTile: 512,
} as const;

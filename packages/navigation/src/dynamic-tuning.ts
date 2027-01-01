/**
 * How a Dynamic NavMesh is built while the game runs: every number a measurement on a device may change, in this one
 * place. They are counts, never times, so the same game builds the same tiles in the same order on every device; a
 * slow one only takes longer for each.
 */
export const DYNAMIC_NAVMESH = {
  /** A tile's side in cells: 6.4 m at the default Cell Size. Larger tiles cost more at once and join less often. */
  tileCells: 32,
  /**
   * Where tile 0 starts, in cells from the world's origin: a part of a cell, so that no round coordinate is on the seam of
   * two tiles. Levels and walks are laid out on round ones, and Detour's agents turn back and forth where four tiles meet.
   */
  firstCell: 11.3,
  /** Tiles built in one tick of the game. */
  tilesPerTick: 1,
  /** Tiles around each agent and the player, in every direction, that are built before the Scene is shown. */
  startRings: 1,
  /** Actors that came in one tick are counted in no faster than this, so that a large streamed Scene is no hitch. */
  actorsPerTick: 16,
  /** An actor or NavMesh Blocker that moves counts where it last rested until it has stood still this many ticks. */
  restTicks: 30,
  /**
   * No way leads to a destination once every tile this near the straight way there is built: a longer way round, over
   * ground that is not built yet, does not keep a Move to waiting. 8 tiles are 51 m.
   */
  routeRings: 8,
  /** A walk that waits for ground or for a route longer than this (30 seconds at 60 ticks) ends whatever is still to come. */
  patienceTicks: 1800,
  /** While a level has more ground than the mesh has tiles for, how many ticks pass between two looks at who needs which. */
  lookEveryTicks: 10,
  /**
   * Tiles the mesh holds at once, and polygons in one of them. Detour names a polygon with 22 bits for both, so twice
   * the tiles leaves half the polygons. 8192 tiles of 6.4 m are a filled square of 579 m.
   */
  maxTiles: 8192,
  maxPolysPerTile: 512,
} as const;

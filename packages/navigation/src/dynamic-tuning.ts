/**
 * How a Dynamic NavMesh is built while the game runs: every number a measurement on a device may change, in this one
 * place. They are counts, never times, so once its Models have come and its Scenes are ready the same game builds the same
 * tiles in the same tick on every device; a slow one only takes longer for each.
 */
export const DYNAMIC_NAVMESH = {
  /** A tile's side in cells: 6.4 m at the default Cell Size. Larger tiles cost more at once and join less often. */
  tileCells: 32,
  /**
   * Where tile 0 starts, in cells from the world's origin: a part of a cell, so that no round coordinate is on the seam of
   * two tiles. Levels and walks are laid out on round ones, and Detour's agents turn back and forth where four tiles meet.
   */
  firstCell: 11.3,
  /**
   * What a tile costs is counted in triangles: this many for the work every tile is, and those it takes in. Each tick
   * earns `costPerTick`, and the next tile waits until the last one is paid off: an ordinary one is built every tick, one
   * of 46,000 triangles every tenth, and no second costs more than another.
   */
  tileCost: 4000,
  costPerTick: 5000,
  /** Tiles built in one tick of the game at most. */
  tilesPerTick: 1,
  /** Tiles around each agent and the player, in every direction, that are built before the Scene is shown. */
  startRings: 1,
  /** Actors that came in one tick are counted in no faster than this, so that a large streamed Scene is no hitch. */
  actorsPerTick: 16,
  /** An actor or NavMesh Blocker that moves counts where it last rested until it has stood still this many ticks. */
  restTicks: 30,
  /** An actor that is spawned counts once it has stood still this many ticks: what flies by is never ground. */
  arriveTicks: 2,
  /** Models of more triangles than this get a copy as coarse as the cells (`coarseTriangles`). */
  coarseTriangles: 256,
  /** Vertices and triangles that the copies and indices of Models go through in a tick, several small Models or a part of one. */
  modelItemsPerTick: 32_768,
  /**
   * Tiles beside the straight way of an agent without a route, in every direction, that are built before those a search
   * for a way needs: an order, never an answer. 8 tiles are 51 m.
   */
  routeRings: 8,
  /**
   * Polygons that such searches look at in a tick, shared between them, how many of them look at once (an agent's ground
   * and its destination's), and how many are kept: one for each ground that someone is on.
   */
  searchPerTick: 64,
  searchesAtOnce: 2,
  searches: 8,
  /** An agent stands waiting this long in all (30 seconds at 60 ticks), for ground or for a way, before its walk ends. */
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

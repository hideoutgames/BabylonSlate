/**
 * How a Dynamic NavMesh is built while the game runs: every number a measurement on a device may change, in this one
 * place. Work and waits are counted in steps of game time, `stepsPerSecond` of them a second, as the crowd and timers
 * follow it: a frame of two steps does the work of two. So a level is ready at the same game time at 30, 60 and 120
 * frames a second. No clock is read: the same frames build the same tiles in the same tick on every device.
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
   * What a tile costs is counted in triangles: this many for the work every tile is, and those it takes in. Each step
   * pays `costPerStep` of it, and the next tile waits until the last one is paid off, for a step at least: an ordinary one
   * is built every step, one of 46,000 triangles every tenth, and no second costs more than another.
   */
  tileCost: 4000,
  costPerStep: 5000,
  stepsPerSecond: 60,
  /**
   * The most steps a tick does the work of, and so the most tiles it builds: what 30 frames a second need to keep up. A
   * longer frame is not made longer still by catching up; the level is then ready later.
   */
  stepsPerTick: 2,
  /** Tiles around each agent and the player, in every direction, that are built before the Scene is shown. */
  startRings: 1,
  /** Made-up tiles that are built and thrown away before the first Scene is shown (`DynamicNavMesh.warmUp`): more make loading longer and the first ticks no shorter. */
  warmTiles: 8,
  /** Actors that came at once are counted in no faster than this, so that a large streamed Scene is no hitch. */
  actorsPerStep: 16,
  /** An actor or NavMesh Blocker that moves counts where it last rested until it has stood still this many steps. */
  restSteps: 30,
  /** An actor that is spawned counts once it has stood still this many steps: what flies by is never ground. */
  arriveSteps: 2,
  /** Models of more triangles than this get a copy as coarse as the cells (`coarseTriangles`). */
  coarseTriangles: 256,
  /** Vertices and triangles that the copies and indices of Models go through in a step, several small Models or a part of one. */
  modelItemsPerStep: 32_768,
  /**
   * Tiles beside the straight way of an agent without a route, in every direction, that are built before those a search
   * for a way needs: an order, never an answer. 8 tiles are 51 m.
   */
  routeRings: 8,
  /**
   * Polygons that such searches look at in a step, shared between them, how many of them look at once (an agent's ground
   * and its destination's), and how many are kept: one for each ground that someone is on.
   */
  searchPerStep: 64,
  searchesAtOnce: 2,
  searches: 8,
  /** An agent stands waiting this many steps in all (30 seconds), for ground or for a way, before its walk ends. */
  patienceSteps: 1800,
  /** While a level has more ground than the mesh has tiles for, how many steps pass between two looks at who needs which. */
  lookEverySteps: 10,
  /**
   * Tiles the mesh holds at once, and polygons in one of them. Detour names a polygon with 22 bits for both, so twice
   * the tiles leaves half the polygons. 8192 tiles of 6.4 m are a filled square of 579 m.
   */
  maxTiles: 8192,
  maxPolysPerTile: 512,
} as const;

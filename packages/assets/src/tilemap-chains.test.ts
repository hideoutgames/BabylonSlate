import { describe, expect, it } from "vitest";
import type { Collision2DGeometry, Collision2DOutline } from "./collision-2d";
import {
  tilemapLayerLightOutlines,
  tilemapLayerPhysicsShapes,
  tilemapLightOutlines,
  TilemapOutlineCache,
  tilemapPhysicsInsides,
  tilemapPhysicsShapes,
} from "./tilemap-chains";
import { emptyChunkTiles, normalizeTilemapPayload, setTiles } from "./tilemap-payload";
import { normalizeTilesetPayload } from "./tileset-payload";

const box = (blocks: string) => ({ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks });

function fullTileset() {
  return normalizeTilesetPayload({
    tiles: [
      { id: 1, collision: [box("physicsAndLight")] },
      { id: 2, collision: [] },
      {
        id: 3,
        // Tile units, Y down from the top edge: bottom-left, bottom-right, top-right.
        collision: [{
          kind: "chain",
          points: [
            { x: 0, y: 1 },
            { x: 1, y: 1 },
            { x: 1, y: 0 },
          ],
          blocks: "physicsAndLight",
        }],
      },
      { id: 4, collision: [box("physics")] },
      { id: 5, collision: [box("light")] },
      // A full Physics Only box and a Light Only circle in one cell.
      { id: 6, collision: [box("physics"), { kind: "circle", x: 0.5, y: 0.5, radius: 0.25, blocks: "light" }] },
    ],
  });
}

type Chain = { points: Array<{ x: number; y: number }>; loop: boolean };

/** The layer's physics shapes, all of which these tiles make chains. */
function tilemapLayerChains(options: Parameters<typeof tilemapLayerPhysicsShapes>[0]): Chain[] {
  return tilemapLayerPhysicsShapes(options).map((shape: Collision2DGeometry) => {
    if (shape.kind !== "chain") throw new Error(`expected a chain, got ${shape.kind}`);
    return { points: shape.points, loop: shape.loop };
  });
}

function tilemapCollisionChains(...args: Parameters<typeof tilemapPhysicsShapes>): Chain[] {
  return tilemapPhysicsShapes(...args).map(({ geometry }) => {
    if (geometry.kind !== "chain") throw new Error(`expected a chain, got ${geometry.kind}`);
    return { points: geometry.points, loop: geometry.loop };
  });
}

/** Min x, max x, min y, max y of flat outline points. */
function outlineBounds(points: number[]): number[] {
  const xs = points.filter((_, index) => index % 2 === 0), ys = points.filter((_, index) => index % 2 === 1);
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
}

describe("tilemapLayerChains", () => {
  it.each([
    { chunkX: 0, chunkY: 0, width: 0.16, height: 0.16, bounds: [0, 0, 5.12, 5.12] },
    { chunkX: 3, chunkY: -2, width: 0.16, height: 0.24, bounds: [15.36, -15.36, 20.48, -7.68] },
  ])("merges a solid chunk at fractional world size $width x $height", ({ chunkX, chunkY, width, height, bounds }) => {
    const chains = tilemapLayerChains({
      chunks: [{ cx: chunkX, cy: chunkY, tiles: Array<number>(32 * 32).fill(1) }],
      chunkSize: 32,
      tileset: fullTileset(),
      worldTileWidth: width,
      worldTileHeight: height,
    });
    expect(chains).toHaveLength(1);
    expect(chains[0]?.loop).toBe(true);
    expect(chains[0]?.points).toHaveLength(4);
    const points = chains[0]!.points;
    expect(Math.min(...points.map((point) => point.x))).toBeCloseTo(bounds[0]!);
    expect(Math.min(...points.map((point) => point.y))).toBeCloseTo(bounds[1]!);
    expect(Math.max(...points.map((point) => point.x))).toBeCloseTo(bounds[2]!);
    expect(Math.max(...points.map((point) => point.y))).toBeCloseTo(bounds[3]!);
  });

  it("merges two adjacent solid tiles into one outer loop", () => {
    const tiles = emptyChunkTiles(2);
    tiles[0] = 1;
    tiles[1] = 1;
    const chains = tilemapLayerChains({
      chunks: [{ cx: 0, cy: 0, tiles }],
      chunkSize: 2,
      tileset: fullTileset(),
      worldTileWidth: 1,
      worldTileHeight: 1,
    });
    expect(chains).toHaveLength(1);
    expect(chains[0]?.loop).toBe(true);
    const points = chains[0]?.points ?? [];
    expect(points.length).toBeGreaterThanOrEqual(4);
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBe(2);
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...ys)).toBe(1);
  });

  it("cancels the shared edge so a 2x2 solid block has no internal vertices", () => {
    const tiles = emptyChunkTiles(2);
    tiles[0] = 1;
    tiles[1] = 1;
    tiles[2] = 1;
    tiles[3] = 1;
    const chains = tilemapLayerChains({
      chunks: [{ cx: 0, cy: 0, tiles }],
      chunkSize: 2,
      tileset: fullTileset(),
      worldTileWidth: 1,
      worldTileHeight: 1,
    });
    expect(chains).toHaveLength(1);
    expect(chains[0]?.loop).toBe(true);
    expect(chains[0]?.points).toHaveLength(4);
  });

  it("skips empty and non-colliding tiles", () => {
    const tiles = emptyChunkTiles(2);
    tiles[0] = 2;
    tiles[1] = 0;
    expect(
      tilemapLayerChains({
        chunks: [{ cx: 0, cy: 0, tiles }],
        chunkSize: 2,
        tileset: fullTileset(),
        worldTileWidth: 1,
        worldTileHeight: 1,
      }),
    ).toEqual([]);
  });

  it("emits custom chain points in tile-local 0-1 space, scaled to the world tile", () => {
    const tiles = emptyChunkTiles(2);
    tiles[0] = 3;
    const chains = tilemapLayerChains({
      chunks: [{ cx: 1, cy: 0, tiles }],
      chunkSize: 2,
      tileset: fullTileset(),
      worldTileWidth: 2,
      worldTileHeight: 2,
    });
    expect(chains).toEqual([
      {
        loop: false,
        points: [
          { x: 4, y: 0 },
          { x: 6, y: 0 },
          { x: 6, y: 2 },
        ],
      },
    ]);
  });

  it("resolves collision from the tileset that owns each GID", () => {
    const solid = normalizeTilesetPayload({
      tiles: [{ id: 1, collision: [box("physicsAndLight")] }],
    });
    const empty = normalizeTilesetPayload({
      tiles: [{ id: 1, collision: [] }],
    });
    const tiles = emptyChunkTiles(2);
    tiles[0] = 1;
    tiles[1] = 3;
    const chains = tilemapLayerChains({
      chunks: [{ cx: 0, cy: 0, tiles }],
      chunkSize: 2,
      tileset: solid,
      worldTileWidth: 1,
      worldTileHeight: 1,
      resolveGid: (gid) => {
        if (gid >= 3) return { tileset: empty, localId: gid - 2, guid: "empty" };
        if (gid > 0) return { tileset: solid, localId: gid, guid: "solid" };
        return null;
      },
    });
    expect(chains).toHaveLength(1);
    const xs = (chains[0]?.points ?? []).map((point) => point.x);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBe(1);
  });
});

describe("tilemapCollisionChains", () => {
  it("merges a collision layer's floor across chunk borders and skips other layers", () => {
    const tileset = fullTileset();
    // The bottom row of two side-by-side 2x2 chunks.
    const floor = emptyChunkTiles(2);
    floor[0] = 1;
    floor[1] = 1;
    const map = normalizeTilemapPayload({
      tileWidth: 1,
      tileHeight: 1,
      chunkSize: 2,
      layers: [
        {
          id: "ground",
          name: "Ground",
          collision: true,
          chunks: [{ cx: 0, cy: 0, tiles: floor }, { cx: 1, cy: 0, tiles: floor }],
        },
        {
          id: "deco",
          name: "Deco",
          collision: false,
          chunks: [{ cx: 0, cy: 3, tiles: floor }],
        },
      ],
    });
    const chains = tilemapCollisionChains(map, tileset, 0.5, 0.5);
    expect(chains).toHaveLength(1);
    expect(chains[0]!.loop).toBe(true);
    expect(chains[0]!.points).toHaveLength(4);
    const xs = chains[0]!.points.map((point) => point.x);
    const ys = chains[0]!.points.map((point) => point.y);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([0, 2, 0, 0.5]);
  });

  it("places an unbounded map's chains around its pivot, negative chunks included", () => {
    const tiles = emptyChunkTiles(2);
    // Cell (-2, -2) is solid; cell (-1, -2) carries a custom chain.
    tiles[0] = 1;
    tiles[1] = 3;
    const map = normalizeTilemapPayload({
      unbounded: true,
      pivot: { x: -1.5, y: 0.5 },
      tileWidth: 1,
      tileHeight: 1,
      chunkSize: 2,
      layers: [{ id: "ground", name: "Ground", collision: true, chunks: [{ cx: -1, cy: -1, tiles }] }],
    });
    const chains = tilemapCollisionChains(map, fullTileset(), 2, 2);
    expect(chains).toHaveLength(2);
    // The solid cell spans x -2..-1, y -2..-1 in tile units; less the pivot, times the 2-unit tile.
    const xs = chains[0]!.points.map((point) => point.x);
    const ys = chains[0]!.points.map((point) => point.y);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([-1, 1, -5, -3]);
    expect(chains[1]).toEqual({ loop: false, points: [{ x: 1, y: -5 }, { x: 3, y: -5 }, { x: 3, y: -3 }] });
  });
});

describe("tile shapes per Blocks", () => {
  const row = (ids: number[]) => {
    const tiles = emptyChunkTiles(4);
    ids.forEach((id, index) => { tiles[index] = id; });
    return { chunks: [{ cx: 0, cy: 0, tiles }], chunkSize: 4, tileset: fullTileset(), worldTileWidth: 1, worldTileHeight: 1 };
  };

  it("merges full cells with physics neighbours for physics and with light neighbours for light", () => {
    // Physics and Light, Physics Only, Light Only side by side.
    const options = row([1, 4, 5]);
    const physics = tilemapLayerChains(options);
    expect(physics).toHaveLength(1);
    expect(physics[0]!.points).toHaveLength(4);
    expect(outlineBounds(physics[0]!.points.flatMap((p) => [p.x, p.y]))).toEqual([0, 2, 0, 1]);
    const light = tilemapLayerLightOutlines(options);
    // Cells 0 and 2 are not neighbours, so each is its own loop; the Physics Only cell between casts nothing.
    expect(light.map((outline) => outlineBounds(outline.points))).toEqual([[0, 1, 0, 1], [2, 3, 0, 1]]);
    expect(light.every((outline) => outline.closed)).toBe(true);
  });

  it("tells the loop round solid cells from the ones round their holes, wherever the loops start and touch", () => {
    // Two rooms that meet at a corner of the block between them, and a cell alone in the second.
    const rows = ["########", "#..#...#", "#..#.#.#", "####...#", "########"];
    const map = setTiles(normalizeTilemapPayload({ width: 8, height: 5, chunkSize: 4, tilesets: [{ guid: "t", firstGid: 1, tileCount: 6 }], layers: [{ id: "l" }] }), "l",
      rows.flatMap((row, y) => [...row].map((cell, x) => ({ x, y, id: cell === "#" ? 1 : 0 }))));
    const bounds = tilemapLightOutlines(map, new Map([["t", fullTileset()]]), 1, 1).map((outline) => [outline.tiles, ...outlineBounds(outline.points)]);
    expect(bounds).toHaveLength(4);
    expect(bounds).toEqual(expect.arrayContaining([["solid", 0, 8, 0, 5], ["hole", 1, 3, 1, 3], ["hole", 4, 7, 1, 4], ["solid", 5, 6, 2, 3]]));
  });

  it("merges a Light Only cell with a Physics and Light neighbour for light only", () => {
    const options = row([1, 5]);
    expect(tilemapLayerLightOutlines(options).map((outline) => outlineBounds(outline.points))).toEqual([[0, 2, 0, 1]]);
    expect(tilemapLayerChains(options).map((chain) => outlineBounds(chain.points.flatMap((p) => [p.x, p.y])))).toEqual([[0, 1, 0, 1]]);
    // With collision switched off only Light Only shapes cast.
    expect(tilemapLayerLightOutlines({ ...options, lightOnly: true }).map((outline) => outlineBounds(outline.points))).toEqual([[1, 2, 0, 1]]);
  });

  it("splits a mixed cell: its full Physics Only box merges for physics, its Light Only circle casts alone", () => {
    const options = row([4, 6]);
    const physics = tilemapLayerChains(options);
    expect(physics.map((chain) => outlineBounds(chain.points.flatMap((p) => [p.x, p.y])))).toEqual([[0, 2, 0, 1]]);
    const light = tilemapLayerLightOutlines(options);
    expect(light).toHaveLength(1);
    expect(light[0]!.closed).toBe(true);
    expect(light[0]!.points).toHaveLength(32);
    const [minX, maxX, minY, maxY] = outlineBounds(light[0]!.points);
    expect([minX, maxX, minY, maxY].map((value) => Math.round(value * 1000) / 1000)).toEqual([1.25, 1.75, 0.25, 0.75]);
  });

  it("leaves Light Only tiles out of physics and Collision layers, and Blocks Light off layers out of light", () => {
    const tiles = emptyChunkTiles(2);
    tiles[0] = 5;
    tiles[1] = 4;
    const map = normalizeTilemapPayload({
      tileWidth: 1, tileHeight: 1, chunkSize: 2,
      layers: [
        { id: "lit", name: "Lit", collision: false, chunks: [{ cx: 0, cy: 0, tiles }] },
        { id: "dark", name: "Dark", collision: true, blocksLight: false, chunks: [{ cx: 0, cy: 2, tiles }] },
      ],
    });
    const physics = tilemapPhysicsShapes(map, fullTileset(), 1, 1);
    expect(physics.map(({ layerId }) => layerId)).toEqual(["dark"]);
    expect(outlineBounds((physics[0]!.geometry as Chain).points.flatMap((p) => [p.x, p.y]))).toEqual([1, 2, 4, 5]);
    const light = tilemapLightOutlines(map, fullTileset(), 1, 1);
    expect(light.map((outline) => outlineBounds(outline.points))).toEqual([[0, 1, 0, 1]]);
  });
});

describe("TilemapOutlineCache", () => {
  /** Three chunks in a row (4 x 4 cells each): a floor along row 0 across all of them, and a lone block in the last. */
  function rowMap() {
    const chunk = (cx: number, cells: number[]) => {
      const tiles = emptyChunkTiles(4);
      for (const cell of cells) tiles[cell] = 1;
      return { cx, cy: 0, tiles };
    };
    return normalizeTilemapPayload({
      width: 12, height: 4, chunkSize: 4, tilesets: [{ guid: "t", firstGid: 1, tileCount: 6 }],
      layers: [{ id: "ground", chunks: [chunk(0, [0, 1, 2, 3]), chunk(1, [0, 1, 2, 3]), chunk(2, [0, 1, 2, 3, 10])] }],
    });
  }

  /** The Tileset, counting every cell that reads tile 1's shapes. */
  function countingTilesets() {
    const tileset = fullTileset();
    const counter = { cells: 0 };
    const first = tileset.tiles[0]!, collision = first.collision;
    Object.defineProperty(first, "collision", { get: () => { counter.cells++; return collision; } });
    return { tilesets: new Map([["t", tileset]]), counter };
  }

  it("reads only the chunk a write changed and joins it with its neighbours as a full build does", () => {
    const { tilesets, counter } = countingTilesets();
    const physics = new TilemapOutlineCache<Collision2DGeometry>(), light = new TilemapOutlineCache<Collision2DOutline>();
    const build = (map: ReturnType<typeof rowMap>) => [
      tilemapPhysicsShapes(map, tilesets, 1, 1, physics).map(({ geometry }) => geometry),
      tilemapLightOutlines(map, tilesets, 1, 1, { cache: light }),
    ];
    let map = rowMap();
    const before = build(map);
    // The last cell of chunk 0 (a gap at the chunk border), then a cell above it, then the gap closed again.
    for (const write of [{ x: 3, y: 0, id: 0 }, { x: 3, y: 1, id: 1 }, { x: 3, y: 0, id: 1 }]) {
      map = setTiles(map, "ground", [write]);
      counter.cells = 0;
      const [shapes, outlines] = build(map);
      // Chunk 0 holds at most five solid cells, read a few times each per purpose; the other chunks' nine are not read.
      const own = map.layers[0]!.chunks[0]!.tiles.filter((gid) => gid === 1).length;
      expect(counter.cells).toBeLessThanOrEqual(own * 4);
      expect(shapes).toEqual(tilemapPhysicsShapes(map, tilesets, 1, 1).map(({ geometry }) => geometry));
      expect(outlines).toEqual(tilemapLightOutlines(map, tilesets, 1, 1));
      // The lone block in chunk 2 did not change, so it is the same shape object for physics and light.
      expect(before[0]!.filter((shape) => (shapes as unknown[]).includes(shape)).length).toBeGreaterThan(0);
      expect(before[1]!.filter((shape) => (outlines as unknown[]).includes(shape)).length).toBeGreaterThan(0);
    }
  });

  it("fills the whole solid tiles of each chunk once, and keeps what no write changed", () => {
    const tilesets = new Map([["t", fullTileset()]]), cache = new TilemapOutlineCache<Collision2DGeometry>();
    const cells = [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [1, 1], [2, 1], [1, 2], [9, 5]];
    // Beside them a chain tile, a Light Only one and an empty one, which fill nothing.
    let map = setTiles(normalizeTilemapPayload({ width: 16, height: 16, chunkSize: 4, tilesets: [{ guid: "t", firstGid: 1, tileCount: 6 }],
      layers: [{ id: "ground", chunks: [] }, { id: "decor", collision: false, chunks: [] }] }), "ground",
    [...cells.map(([x, y]) => ({ x: x!, y: y!, id: 1 })), { x: 0, y: 3, id: 3 }, { x: 3, y: 3, id: 5 }, { x: 12, y: 12, id: 2 }]);
    map = setTiles(map, "decor", [{ x: 7, y: 7, id: 1 }]);
    const build = () => tilemapPhysicsInsides(map, tilesets, 10, 20, cache);
    const before = build();
    expect(before.map(({ layerId, inside: { cx, cy } }) => [layerId, cx, cy])).toEqual([["ground", 0, 0], ["ground", 1, 0], ["ground", 2, 1]]);
    /** How many rectangles hold the middle of each cell. */
    const filled = new Map<string, number>();
    for (const { inside: { rects } } of before) for (let at = 0; at < rects.length; at += 4)
      for (let x = rects[at]! / 10; x < rects[at + 2]! / 10; x++) for (let y = rects[at + 1]! / 20; y < rects[at + 3]! / 20; y++)
        filled.set(`${x},${y}`, (filled.get(`${x},${y}`) ?? 0) + 1);
    expect(Object.fromEntries(filled)).toEqual(Object.fromEntries(cells.map(([x, y]) => [`${x},${y}`, 1])));
    map = setTiles(map, "ground", [{ x: 5, y: 0, id: 1 }]);
    const after = build();
    expect(after.map(({ inside }) => before.findIndex((entry) => entry.inside === inside))).toEqual([0, -1, 2]);
    expect([...after[1]!.inside.rects]).toEqual([40, 0, 60, 20]);
  });

  it("starts over when a tile's Tileset, the tile size or the pivot differs", () => {
    const cache = new TilemapOutlineCache<Collision2DGeometry>();
    const map = rowMap();
    const build = (source: typeof map, tilesets: Map<string, ReturnType<typeof fullTileset>>, size: number) =>
      tilemapPhysicsShapes(source, tilesets, size, size, cache);
    const tilesets = new Map([["t", fullTileset()]]);
    expect(build(map, tilesets, 1)).toHaveLength(2);
    expect(build(map, tilesets, 2)).toEqual(tilemapPhysicsShapes(map, tilesets, 2, 2));
    const moved = { ...map, unbounded: true as const, pivot: { x: 2, y: 0 } } as unknown as typeof map;
    expect(build(moved, tilesets, 2)).toEqual(tilemapPhysicsShapes(moved, tilesets, 2, 2));
    const open = fullTileset();
    open.tiles[0]!.collision = [];
    expect(build(moved, new Map([["t", open]]), 2)).toEqual([]);
  });
});

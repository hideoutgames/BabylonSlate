import { describe, expect, it } from "vitest";
import { decodeAssetDocument, encodeAssetDocument } from "./asset-document";
import { ensureTilesetTiles, normalizeTilesetPayload } from "./tileset-payload";
import {
  addTilemapLayer,
  addTilemapTileset,
  chunkCoordForTile,
  createDefaultTilemapPayload,
  decodeTileGid,
  duplicateTilemapLayer,
  emptyChunkTiles,
  encodeTileGid,
  getTile,
  localIndex,
  normalizeTilemapPayload,
  rechunkTilemap,
  removeTilemapTileset,
  renameTilemapLayer,
  reorderTilemapLayers,
  resizeTilemap,
  setTile,
  setTiles,
  TilemapChunkIndex,
  compactTilemapPayload,
  decodeTilemapRuns,
  encodeTilemapRuns,
  tilemapCellKey,
  tilemapTilesetGuids,
  boundedTilemapShift,
  centerTilemapPivot,
  setTilemapPivot,
  setTilemapUnbounded,
  TILEMAP_CELL_LIMIT,
  tileInBounds,
  tilemapPaintedExtent,
  tilemapPivot,
  translateTilemap,
  type TilemapPayload,
} from "./tilemap-payload";

describe("tilemap payload", () => {
  it("defaults to one collision layer, 32-tile chunks, and a 64×64 map", () => {
    const payload = createDefaultTilemapPayload();
    expect(payload.tilesets).toEqual([]);
    expect(payload.tileWidth).toBe(16);
    expect(payload.tileHeight).toBe(16);
    expect(payload.width).toBe(64);
    expect(payload.height).toBe(64);
    expect(payload.chunkSize).toBe(32);
    expect(payload.layers[0]?.chunks).toEqual([]);
    expect(payload.layers).toHaveLength(1);
    expect(payload.layers[0]).toMatchObject({
      id: "layer-1",
      name: "Ground",
      visible: true,
      collision: true,
      blocksLight: true,
      sortingLayer: "Default",
      orderInLayer: 0,
      parallax: { x: 1, y: 1 },
      chunks: [],
    });
    expect(emptyChunkTiles(32)).toHaveLength(1024);
    expect(emptyChunkTiles(32).every((id) => id === 0)).toBe(true);
  });

  it("indexes local tiles with (0,0) at the chunk bottom-left", () => {
    expect(localIndex(0, 0, 32)).toBe(0);
    expect(localIndex(1, 0, 32)).toBe(1);
    expect(localIndex(0, 1, 32)).toBe(32);
  });

  it("maps world tiles onto chunks, including negatives", () => {
    expect(chunkCoordForTile(0, 0, 32)).toEqual({ cx: 0, cy: 0, lx: 0, ly: 0 });
    expect(chunkCoordForTile(32, 31, 32)).toEqual({
      cx: 1,
      cy: 0,
      lx: 0,
      ly: 31,
    });
    expect(chunkCoordForTile(-1, -1, 32)).toEqual({
      cx: -1,
      cy: -1,
      lx: 31,
      ly: 31,
    });
  });

  it("sets and reads tiles, creating only the affected chunk", () => {
    let map = createDefaultTilemapPayload();
    map = setTile(map, "layer-1", 1, 2, 7);
    expect(getTile(map, "layer-1", 1, 2)).toBe(7);
    expect(getTile(map, "layer-1", 0, 0)).toBe(0);
    expect(map.layers[0]?.chunks).toHaveLength(1);
    expect(map.layers[0]?.chunks[0]).toMatchObject({ cx: 0, cy: 0 });
  });

  it("ignores setTile outside the map rectangle", () => {
    let map = createDefaultTilemapPayload();
    const before = map;
    map = setTile(map, "layer-1", 64, 0, 7);
    map = setTile(map, "layer-1", 0, 64, 7);
    map = setTile(map, "layer-1", -1, 0, 7);
    expect(map).toBe(before);
    expect(getTile(map, "layer-1", 64, 0)).toBe(0);
    expect(map.layers[0]?.chunks).toEqual([]);
  });

  it("migrates missing size to max(64, painted AABB + 1)", () => {
    const empty = normalizeTilemapPayload({ layers: [] });
    expect(empty.width).toBe(64);
    expect(empty.height).toBe(64);
    const tiles = emptyChunkTiles(32);
    tiles[localIndex(6, 0, 32)] = 3;
    const painted = normalizeTilemapPayload({
      chunkSize: 32,
      layers: [{ id: "layer-1", chunks: [{ cx: 2, cy: 1, tiles }] }],
    });
    expect(painted.width).toBe(71);
    expect(painted.height).toBe(64);
    expect(getTile(painted, "layer-1", 70, 32)).toBe(3);
  });

  it("clips tiles and drops empty chunks when the map shrinks", () => {
    let map = createDefaultTilemapPayload();
    map = setTile(map, "layer-1", 0, 0, 4);
    map = setTile(map, "layer-1", 5, 1, 9);
    map = resizeTilemap(map, 4, 4);
    expect(map.width).toBe(4);
    expect(map.height).toBe(4);
    expect(getTile(map, "layer-1", 0, 0)).toBe(4);
    expect(getTile(map, "layer-1", 5, 1)).toBe(0);
    expect(map.layers[0]?.chunks).toHaveLength(1);
    map = resizeTilemap(map, 0, -3);
    expect(map.width).toBe(1);
    expect(map.height).toBe(1);
  });

  it("gives a renamed or added layer a name no other has, as scripts find a layer by its name", () => {
    let map = addTilemapLayer(addTilemapLayer(createDefaultTilemapPayload(), "Props"), "Props");
    const names = () => map.layers.map((layer) => layer.name);
    expect(names()).toEqual(["Ground", "Props", "Props 2"]);
    map = renameTilemapLayer(map, "layer-3", "Ground");
    expect(names()).toEqual(["Ground", "Props", "Ground 2"]);
    map = renameTilemapLayer(map, "layer-2", "Ground");
    expect(names()).toEqual(["Ground", "Ground 3", "Ground 2"]);
    // Its own name is free to it.
    expect(renameTilemapLayer(map, "layer-2", "Ground 3")).toBe(map);
    map = renameTilemapLayer(map, "layer-1", "Floor");
    expect(names()).toEqual(["Floor", "Ground 3", "Ground 2"]);
  });

  it("returns a normalized payload as itself and keeps every untouched layer, chunk and tiles array", () => {
    let map = setTile(setTile(createDefaultTilemapPayload(), "layer-1", 0, 0, 3), "layer-1", 40, 0, 4);
    map = addTilemapLayer(map, "Props");
    const normalized = normalizeTilemapPayload(map);
    expect(normalized).toBe(map);
    // A painted cell copies its chunk only; the rest of the map keeps its identity.
    const painted = setTile(normalized, "layer-1", 1, 0, 5);
    const again = normalizeTilemapPayload(painted);
    expect(again).toBe(painted);
    expect(again.layers[1]).toBe(map.layers[1]);
    expect(again.layers[0]!.chunks[1]).toBe(map.layers[0]!.chunks[1]);
    expect(again.layers[0]!.chunks[0]!.tiles).not.toBe(map.layers[0]!.chunks[0]!.tiles);
    // Anything the stored form does not hold exactly is rebuilt.
    const short = { ...map, layers: [{ ...map.layers[0]!, chunks: [{ cx: 0, cy: 0, tiles: [3] }] }] };
    const fixed = normalizeTilemapPayload(short);
    expect(fixed).not.toBe(short);
    expect(fixed.layers[0]!.chunks[0]!.tiles).toHaveLength(32 * 32);
    const extra = normalizeTilemapPayload({ ...map, stale: true });
    expect(extra).not.toHaveProperty("stale");
    expect(extra.layers).toBe(map.layers);
  });

  it("re-cuts every layer on a new chunk size without moving or losing a cell", () => {
    let map: TilemapPayload = { ...createDefaultTilemapPayload(), chunkSize: 4, width: 10, height: 10 };
    map = addTilemapLayer(map, "Props");
    for (const [layer, x, y, gid] of [
      ["layer-1", 0, 0, 1], ["layer-1", 3, 3, 2], ["layer-1", 4, 0, 3], ["layer-1", 9, 9, 4], ["layer-2", 5, 6, 5],
    ] as const) map = setTile(map, layer, x, y, gid);
    const rechunked = rechunkTilemap(map, 3);
    expect(rechunked.chunkSize).toBe(3);
    expect(rechunked.layers.map((layer) => layer.chunks.map((chunk) => [chunk.cx, chunk.cy]))).toEqual([
      [[0, 0], [1, 0], [1, 1], [3, 3]],
      [[1, 2]],
    ]);
    for (const chunk of rechunked.layers.flatMap((layer) => layer.chunks)) expect(chunk.tiles).toHaveLength(9);
    const cells = (target: TilemapPayload) => [
      getTile(target, "layer-1", 0, 0), getTile(target, "layer-1", 3, 3), getTile(target, "layer-1", 4, 0),
      getTile(target, "layer-1", 9, 9), getTile(target, "layer-2", 5, 6), getTile(target, "layer-1", 1, 1),
    ];
    expect(cells(rechunked)).toEqual([1, 2, 3, 4, 5, 0]);
    expect(cells(rechunkTilemap(rechunked, 32))).toEqual([1, 2, 3, 4, 5, 0]);
    expect(rechunkTilemap(map, 4)).toBe(map);
    // The new size is a whole number of at least 1, as normalizing would store it.
    expect(rechunkTilemap(map, 0).chunkSize).toBe(1);
    expect(cells(rechunkTilemap(map, 0))).toEqual([1, 2, 3, 4, 5, 0]);
  });

  it("keys cells by number, negative coordinates included", () => {
    const keys = new Set<number>();
    for (const x of [-3, -1, 0, 1, 1000]) for (const y of [-2, 0, 7, 999]) keys.add(tilemapCellKey(x, y));
    expect(keys.size).toBe(20);
    expect(tilemapCellKey(-1, 0)).not.toBe(tilemapCellKey(0, -1));
  });

  it("normalizes missing layers and clamps chunk size", () => {
    const payload = normalizeTilemapPayload({
      chunkSize: 0,
      layers: [{ name: "BG", chunks: [{ cx: 0, cy: 0, tiles: [1] }] }],
    });
    expect(payload.chunkSize).toBe(32);
    expect(payload.layers[0]?.id).toBeTruthy();
    expect(payload.layers[0]?.chunks[0]?.tiles).toHaveLength(32 * 32);
    expect(payload.layers[0]?.chunks[0]?.tiles[0]).toBe(1);
  });

  it("preserves explicit false visibility/collision/blocks light and coerces layer fields", () => {
    const payload = normalizeTilemapPayload({
      layers: [
        {
          id: "bg",
          name: "Background",
          visible: false,
          collision: false,
          blocksLight: false,
          sortingLayer: "   ",
          orderInLayer: "nope",
          parallax: { x: "bad", y: 0.5 },
        },
        {
          name: "FG",
          parallax: null,
          orderInLayer: 3,
        },
      ],
    });
    expect(payload.layers[0]).toMatchObject({
      id: "bg",
      visible: false,
      collision: false,
      blocksLight: false,
      sortingLayer: "Default",
      orderInLayer: 0,
      parallax: { x: 1, y: 0.5 },
    });
    expect(payload.layers[1]).toMatchObject({
      id: "layer-2",
      name: "FG",
      visible: true,
      collision: true,
      blocksLight: true,
      orderInLayer: 3,
      parallax: { x: 1, y: 1 },
    });
  });

  it("adds and reorders named layers without dropping chunks", () => {
    let map = createDefaultTilemapPayload();
    map = setTile(map, "layer-1", 0, 0, 3);
    map = addTilemapLayer(map, "Foreground");
    expect(map.layers).toHaveLength(2);
    expect(map.layers[1]?.name).toBe("Foreground");
    expect(map.layers[1]?.id).not.toBe("layer-1");
    expect(map.layers[1]?.visible).toBe(true);
    expect(map.layers[1]?.collision).toBe(true);
    const ids = map.layers.map((layer) => layer.id);
    map = reorderTilemapLayers(map, [ids[1]!, ids[0]!]);
    expect(map.layers.map((layer) => layer.name)).toEqual(["Foreground", "Ground"]);
    expect(getTile(map, "layer-1", 0, 0)).toBe(3);
  });

  it("lists each tileset of the tileset list once", () => {
    const payload = normalizeTilemapPayload({
      tilesets: [
        { guid: "a", firstGid: 1, tileCount: 8 },
        { guid: "b", firstGid: 9, tileCount: 4 },
        { guid: "a", firstGid: 13, tileCount: 2 },
      ],
    });
    expect(tilemapTilesetGuids(payload)).toEqual(["a", "b"]);
  });

  it("keeps a Tileset ref's terrain stamp only when it is a non-empty string", () => {
    const payload = normalizeTilemapPayload({
      tilesets: [
        { guid: "a", firstGid: 1, tileCount: 8, terrainStamp: "1a2b3c4d" },
        { guid: "b", firstGid: 9, tileCount: 4, terrainStamp: "" },
        { guid: "c", firstGid: 13, tileCount: 2, terrainStamp: 7 },
      ],
    });
    expect(payload.tilesets).toEqual([
      { guid: "a", firstGid: 1, tileCount: 8, terrainStamp: "1a2b3c4d" },
      { guid: "b", firstGid: 9, tileCount: 4 },
      { guid: "c", firstGid: 13, tileCount: 2 },
    ]);
  });

  it("encodes and decodes Tiled-style GIDs without compacting on remove", () => {
    const ground = ensureTilesetTiles(
      normalizeTilesetPayload({
        atlasWidth: 32,
        atlasHeight: 16,
        tileWidth: 16,
        tileHeight: 16,
      }),
    );
    const deco = ensureTilesetTiles(
      normalizeTilesetPayload({
        atlasWidth: 16,
        atlasHeight: 16,
        tileWidth: 16,
        tileHeight: 16,
      }),
    );
    const payloads = new Map([
      ["ground", ground],
      ["deco", deco],
    ]);
    const ranges = (refs: TilemapPayload["tilesets"]) => refs.map(({ guid, firstGid, tileCount }) => ({ guid, firstGid, tileCount }));
    let map = addTilemapTileset(createDefaultTilemapPayload(), "ground", ground);
    map = addTilemapTileset(map, "deco", deco);
    expect(ranges(map.tilesets)).toEqual([
      { guid: "ground", firstGid: 1, tileCount: 2 },
      { guid: "deco", firstGid: 3, tileCount: 1 },
    ]);
    expect(encodeTileGid(1, 2)).toBe(2);
    expect(encodeTileGid(3, 1)).toBe(3);
    expect(decodeTileGid(map, 2, payloads)).toEqual({
      guid: "ground",
      localId: 2,
      tileset: ground,
    });
    expect(decodeTileGid(map, 3, payloads)).toEqual({
      guid: "deco",
      localId: 1,
      tileset: deco,
    });
    map = removeTilemapTileset(map, "ground");
    expect(ranges(map.tilesets)).toEqual([{ guid: "deco", firstGid: 3, tileCount: 1 }]);
    expect(decodeTileGid(map, 3, payloads)?.guid).toBe("deco");
    expect(decodeTileGid(map, 1, payloads)).toBeNull();
  });

  it("erases a removed tileset across layers before its GIDs can be reused", () => {
    const tileset = ensureTilesetTiles(normalizeTilesetPayload({
      atlasWidth: 32, atlasHeight: 16, tileWidth: 16, tileHeight: 16,
    }));
    let map = addTilemapTileset(createDefaultTilemapPayload(), "ground", tileset);
    map = addTilemapTileset(map, "props", tileset);
    map = addTilemapLayer(map);
    map = setTile(map, "layer-1", 0, 0, 1);
    map = setTile(map, "layer-1", 1, 0, 3);
    const hiddenId = map.layers[1]!.id;
    map = setTile(map, hiddenId, 0, 0, 4);
    map.layers[1] = { ...map.layers[1]!, visible: false };
    const removed = removeTilemapTileset(map, "props");
    expect(getTile(removed, "layer-1", 0, 0)).toBe(1);
    expect(getTile(removed, "layer-1", 1, 0)).toBe(0);
    expect(removed.layers[1]?.chunks).toEqual([]);
    expect(getTile(map, "layer-1", 1, 0)).toBe(3);
    expect(getTile(map, hiddenId, 0, 0)).toBe(4);
    const replacement = addTilemapTileset(removed, "replacement", tileset);
    expect(replacement.tilesets[1]?.firstGid).toBe(3);
    expect(getTile(replacement, "layer-1", 1, 0)).toBe(0);
  });

  it("leaves a map unchanged when the removed tileset is not listed", () => {
    const map = setTile(createDefaultTilemapPayload(), "layer-1", 0, 0, 1);
    expect(removeTilemapTileset(map, "missing")).toBe(map);
  });
});

describe("duplicateTilemapLayer", () => {
  it("copies a layer's settings and painted tiles right after it under a fresh id and copy name", () => {
    let map = addTilemapLayer(createDefaultTilemapPayload(), "Props");
    map = setTile(map, "layer-1", 2, 3, 7);
    map = { ...map, layers: map.layers.map((layer) => layer.id === "layer-1" ? { ...layer, collision: false, orderInLayer: 4, parallax: { x: 0.5, y: 1 } } : layer) };
    const result = duplicateTilemapLayer(map, "layer-1")!;
    expect(result.id).toBe("layer-3");
    expect(result.map.layers.map((layer) => [layer.id, layer.name])).toEqual([["layer-1", "Ground"], ["layer-3", "Ground_1"], ["layer-2", "Props"]]);
    const copy = result.map.layers[1]!;
    expect({ ...copy, id: "layer-1", name: "Ground" }).toEqual(map.layers[0]);
    expect(getTile(result.map, "layer-3", 2, 3)).toBe(7);
    // Painting the copy leaves the original's tiles alone.
    const painted = setTile(result.map, "layer-3", 2, 3, 9);
    expect(getTile(painted, "layer-1", 2, 3)).toBe(7);
    copy.parallax.x = 2;
    copy.chunks[0]!.tiles[0] = 5;
    expect(map.layers[0]!.parallax.x).toBe(0.5);
    expect(map.layers[0]!.chunks[0]!.tiles[0]).toBe(0);
    expect(duplicateTilemapLayer(map, "missing")).toBeNull();
  });
});

describe("setTiles with a chunk index", () => {
  const cells = (list: Array<[number, number, number]>) =>
    list.map(([x, y, id]) => ({ x, y, id }));
  const small = (): TilemapPayload => ({ ...createDefaultTilemapPayload(), chunkSize: 4 });
  const order = (map: TilemapPayload) =>
    map.layers[0]!.chunks.map((chunk) => `${chunk.cx},${chunk.cy}`);

  it("follows a stroke's writes with the chunk order and no-op results of plain writes", () => {
    const strokes: Array<Array<[number, number, number]>> = [
      [[0, 0, 1], [5, 0, 2]],
      [[9, 9, 3]],
      [[0, 0, 1]],
      [[5, 0, 0]],
      [[6, 1, 4]],
      [[0, 1, 5], [9, 9, 0]],
    ];
    const index = new TilemapChunkIndex(true);
    let plain = small();
    let indexed = small();
    const orders: string[][] = [];
    for (const stroke of strokes) {
      const previous = indexed;
      plain = setTiles(plain, "layer-1", cells(stroke));
      indexed = setTiles(indexed, "layer-1", cells(stroke), index);
      expect(indexed).toEqual(plain);
      // A write that changes nothing hands back the map it was given.
      if (stroke === strokes[2]) expect(indexed).toBe(previous);
      orders.push(order(indexed));
    }
    // A dropped chunk that is painted again joins the end, as with plain writes.
    expect(orders).toEqual([
      ["0,0", "1,0"],
      ["0,0", "1,0", "2,2"],
      ["0,0", "1,0", "2,2"],
      ["0,0", "2,2"],
      ["0,0", "2,2", "1,0"],
      ["0,0", "1,0"],
    ]);
  });

  it("re-derives from one base without earlier calls leaking in", () => {
    const base = setTiles(small(), "layer-1", cells([[0, 0, 1], [5, 0, 2]]));
    const index = new TilemapChunkIndex();
    for (const stroke of [
      [[9, 9, 3]],
      [[9, 9, 3], [5, 0, 0]],
      [[1, 0, 7]],
      [[9, 9, 3]],
    ] as Array<Array<[number, number, number]>>) {
      expect(setTiles(base, "layer-1", cells(stroke), index)).toEqual(
        setTiles(base, "layer-1", cells(stroke)),
      );
    }
    expect(order(base)).toEqual(["0,0", "1,0"]);
    expect(getTile(base, "layer-1", 5, 0)).toBe(2);
  });

  it("rebuilds when handed a map other than the one it describes", () => {
    const index = new TilemapChunkIndex(true);
    setTiles(small(), "layer-1", cells([[0, 0, 1]]), index);
    const other = setTiles(small(), "layer-1", cells([[9, 9, 2], [0, 5, 3]]));
    const erase = cells([[9, 9, 0]]);
    expect(setTiles(other, "layer-1", erase, index)).toEqual(setTiles(other, "layer-1", erase));
    expect(setTiles(other, "layer-1", erase, index).layers[0]!.chunks).toHaveLength(1);
  });

  it("matches plain writes on a layer that repeats a chunk", () => {
    const first = setTiles(small(), "layer-1", cells([[0, 0, 1]])).layers[0]!.chunks[0]!;
    const repeated = { ...first, tiles: first.tiles.map((id) => (id > 0 ? 2 : id)) };
    const map = { ...small(), layers: [{ ...small().layers[0]!, chunks: [first, repeated] }] };
    const write = cells([[1, 0, 5]]);
    expect(setTiles(map, "layer-1", write, new TilemapChunkIndex(true))).toEqual(
      setTiles(map, "layer-1", write),
    );
  });
});

describe("unbounded tilemaps", () => {
  /** An unbounded map of 4-tile chunks with `cells` painted on its first layer. */
  function unbounded(cells: Array<[number, number, number]> = [], pivot = { x: 0, y: 0 }): TilemapPayload {
    const base: TilemapPayload = { ...createDefaultTilemapPayload(), chunkSize: 4, unbounded: true, pivot };
    return setTiles(normalizeTilemapPayload(base), "layer-1", cells.map(([x, y, id]) => ({ x, y, id })));
  }
  const chunkKeys = (map: TilemapPayload) => map.layers[0]!.chunks.map((chunk) => [chunk.cx, chunk.cy]);

  it("stores the flag and a half-cell pivot instead of a size, and keeps its normalized form as itself", () => {
    const stored = normalizeTilemapPayload({ ...createDefaultTilemapPayload(), unbounded: true, pivot: { x: 1.3, y: -0.2 } });
    expect(stored).toMatchObject({ unbounded: true, pivot: { x: 1.5, y: 0 } });
    expect(Object.is(stored.pivot!.y, -0)).toBe(false);
    expect(stored).not.toHaveProperty("width");
    expect(stored).not.toHaveProperty("height");
    expect(normalizeTilemapPayload(stored)).toBe(stored);
    // A missing or malformed pivot is (0, 0).
    expect(normalizeTilemapPayload({ unbounded: true }).pivot).toEqual({ x: 0, y: 0 });
    expect(normalizeTilemapPayload({ unbounded: true, pivot: { x: "2", y: Number.NaN } }).pivot).toEqual({ x: 0, y: 0 });
    // Bounded maps have no pivot and stay as they were stored.
    const bounded = normalizeTilemapPayload({ ...createDefaultTilemapPayload(), unbounded: false, pivot: { x: 3, y: 3 } });
    expect(bounded).not.toHaveProperty("unbounded");
    expect(bounded).not.toHaveProperty("pivot");
    expect(bounded).toMatchObject({ width: 64, height: 64 });
    expect(tilemapPivot(bounded)).toEqual({ x: 0, y: 0 });
  });

  it("keeps negative chunks and merges a chunk listed twice, later painted cells on top", () => {
    const tiles = (entries: Array<[number, number]>) => {
      const out = emptyChunkTiles(2);
      for (const [at, gid] of entries) out[at] = gid;
      return out;
    };
    const lone = { cx: 3, cy: 0, tiles: tiles([[0, 9]]) };
    const map = normalizeTilemapPayload({
      unbounded: true,
      chunkSize: 2,
      layers: [{
        id: "layer-1",
        chunks: [
          { cx: -2, cy: -1, tiles: tiles([[0, 1], [1, 2]]) },
          lone,
          { cx: -2, cy: -1, tiles: tiles([[1, 5], [3, 6]]) },
        ],
      }],
    });
    expect(chunkKeys(map)).toEqual([[-2, -1], [3, 0]]);
    expect([[-4, -2], [-3, -2], [-3, -1], [-4, -1]].map(([x, y]) => getTile(map, "layer-1", x!, y!))).toEqual([1, 5, 6, 0]);
    expect(map.layers[0]!.chunks[1]).toBe(lone);
  });

  it("writes cells at any coordinate, negative ones and ones past a stored size included", () => {
    const map = unbounded([[-1, -1, 3], [-37, 5, 4], [200, -90, 5]]);
    expect([[-1, -1], [-37, 5], [200, -90]].map(([x, y]) => getTile(map, "layer-1", x!, y!))).toEqual([3, 4, 5]);
    expect(chunkKeys(map)).toEqual([[-1, -1], [-10, 1], [50, -23]]);
    // Only cells past the limit that keeps cell keys distinct are outside.
    expect(tileInBounds(map, -TILEMAP_CELL_LIMIT, TILEMAP_CELL_LIMIT)).toBe(true);
    expect(setTile(map, "layer-1", TILEMAP_CELL_LIMIT + 1, 0, 7)).toBe(map);
    // A size the map still carries clips nothing.
    const sized = { ...map, width: 2, height: 2 };
    expect(getTile(setTile(sized, "layer-1", 10, 10, 8), "layer-1", 10, 10)).toBe(8);
  });

  it("reads the painted extent across negative chunks, and nothing on an empty map", () => {
    expect(tilemapPaintedExtent(unbounded())).toBeNull();
    const map = addTilemapLayer(unbounded([[-5, 2, 1], [3, -7, 1]]));
    const both = setTile(map, "layer-2", 9, 0, 2);
    expect(tilemapPaintedExtent(map)).toEqual({ minX: -5, minY: -7, maxX: 3, maxY: 2 });
    expect(tilemapPaintedExtent(both)).toEqual({ minX: -5, minY: -7, maxX: 9, maxY: 2 });
  });

  it("switches to unbounded keeping every cell, the layers and the bounded origin", () => {
    const bounded = setTile(setTile({ ...createDefaultTilemapPayload(), chunkSize: 4 }, "layer-1", 0, 0, 1), "layer-1", 9, 3, 2);
    const switched = setTilemapUnbounded(bounded, true);
    expect(switched).toMatchObject({ unbounded: true, pivot: { x: 0, y: 0 } });
    expect(switched).not.toHaveProperty("width");
    expect(switched.layers).toBe(bounded.layers);
    expect(normalizeTilemapPayload(switched)).toBe(switched);
    expect(setTilemapUnbounded(switched, true)).toBe(switched);
    expect(setTilemapUnbounded(bounded, false)).toBe(bounded);
  });

  it("switches back to bounded, moving the tiles only when some lie at negative cells", () => {
    // Every tile at x ≥ 0, y ≥ 0: nothing moves and the size covers them.
    const positive = unbounded([[2, 1, 1], [6, 4, 2]], { x: 3, y: 2 });
    expect(boundedTilemapShift(positive)).toBeNull();
    const kept = setTilemapUnbounded(positive, false);
    expect(kept).toMatchObject({ width: 7, height: 5 });
    expect(kept).not.toHaveProperty("unbounded");
    expect(kept).not.toHaveProperty("pivot");
    expect(kept.layers).toBe(positive.layers);
    // A tile at a negative cell: the painted extent moves to start at cell 0, 0.
    const negative = unbounded([[-3, 1, 1], [2, -2, 2], [4, 0, 3]]);
    expect(boundedTilemapShift(negative)).toEqual({ x: 3, y: 2 });
    const moved = setTilemapUnbounded(negative, false);
    expect(moved).toMatchObject({ width: 8, height: 4 });
    expect([[0, 3], [5, 0], [7, 2]].map(([x, y]) => getTile(moved, "layer-1", x!, y!))).toEqual([1, 2, 3]);
    expect(tilemapPaintedExtent(moved)).toEqual({ minX: 0, minY: 0, maxX: 7, maxY: 3 });
    expect(moved.layers[0]!.chunks.every((chunk) => chunk.cx >= 0 && chunk.cy >= 0)).toBe(true);
    // Nothing painted: the default size.
    expect(setTilemapUnbounded(unbounded(), false)).toMatchObject({ width: 64, height: 64 });
  });

  it("translates every layer by whole cells without clipping", () => {
    const map = addTilemapLayer(unbounded([[0, 0, 1]]));
    const both = setTile(map, "layer-2", -1, 2, 2);
    const moved = translateTilemap(both, -6, 3);
    expect(getTile(moved, "layer-1", -6, 3)).toBe(1);
    expect(getTile(moved, "layer-2", -7, 5)).toBe(2);
    expect(getTile(moved, "layer-1", 0, 0)).toBe(0);
    expect(translateTilemap(both, 0, 0)).toBe(both);
  });

  it("moves the pivot on half cells only, and centres it on the painted extent", () => {
    const map = unbounded([[-3, -1, 1], [2, 4, 1]]);
    expect(setTilemapPivot(map, { x: 2.26, y: -1.74 }).pivot).toEqual({ x: 2.5, y: -1.5 });
    expect(setTilemapPivot(map, { x: 0.1, y: -0.1 })).toBe(map);
    const bounded = createDefaultTilemapPayload();
    expect(setTilemapPivot(bounded, { x: 4, y: 4 })).toBe(bounded);
    // Cells -3..2 × -1..4 span x -3..3 and y -1..5 in tile units.
    expect(centerTilemapPivot(map).pivot).toEqual({ x: 0, y: 2 });
    expect(centerTilemapPivot(unbounded([[0, 0, 1], [1, 0, 1]])).pivot).toEqual({ x: 1, y: 0.5 });
    const empty = unbounded([], { x: 4, y: 4 });
    expect(centerTilemapPivot(empty)).toBe(empty);
  });
});

describe("run-length stored chunks", () => {
  it("encodes and decodes count and gid pairs, cutting overlong runs and stopping at a malformed count", () => {
    expect(encodeTilemapRuns([0, 0, 0, 5, 5, 7, 0])).toEqual([3, 0, 2, 5, 1, 7, 1, 0]);
    expect(decodeTilemapRuns([3, 0, 2, 5, 1, 7, 1, 0], 7)).toEqual([0, 0, 0, 5, 5, 7, 0]);
    expect(decodeTilemapRuns([2, 9, 9, 4], 4)).toEqual([9, 9, 4, 4]);
    expect(decodeTilemapRuns([1, 3], 3)).toEqual([3, 0, 0]);
    expect(decodeTilemapRuns([1, 3, -2, 4, 1, 5], 4)).toEqual([3, 0, 0, 0]);
  });

  it("saves a .hasset whose chunks hold runs, which normalize back to the same cells", async () => {
    let map = createDefaultTilemapPayload();
    map = setTile(map, "layer-1", 3, 4, 17);
    map = setTile(map, "layer-1", 40, 1, 2);
    const compact = compactTilemapPayload(map) as { layers: Array<{ chunks: Array<Record<string, unknown>> }> };
    expect(compact.layers[0]!.chunks.every((chunk) => !("tiles" in chunk) && Array.isArray(chunk.runs))).toBe(true);
    expect(normalizeTilemapPayload(compact)).toEqual(map);
    // One painted cell per chunk: three pairs instead of 32 × 32 numbers.
    const bytes = await encodeAssetDocument({ type: "Tilemap", name: "Map", guid: "map", version: 1, payload: map as unknown as Record<string, unknown> });
    const stored = (await decodeAssetDocument(bytes)).payload as typeof compact;
    expect(stored.layers[0]!.chunks.map((chunk) => chunk.runs)).toEqual([[131, 0, 1, 17, 892, 0], [40, 0, 1, 2, 983, 0]]);
    expect(normalizeTilemapPayload(stored)).toEqual(map);
  });
});

import { collision2DBlocksLight, collision2DBlocksPhysics } from "@haptic/core";
import { describe, expect, it } from "vitest";
import {
  collision2DLightOutlines,
  collision2DPhysicsGeometry,
  isFullCollision2DBox,
  type Collision2DFrame,
  type Collision2DGeometry,
  type Collision2DOutline,
  type Collision2DShape,
} from "./collision-2d";
import { tilemapLightOutlines, TilemapOutlineCache, tilemapPhysicsShapes } from "./tilemap-chains";
import { decodeTileGid, normalizeTilemapPayload, setTiles, TilemapChunkIndex, tilemapPivot, type TilemapPayload } from "./tilemap-payload";
import { normalizeTilesetPayload, tilesetTileById } from "./tileset-payload";

type Point = { x: number; y: number };

const box = (blocks: string) => ({ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks });
const tileset = normalizeTilesetPayload({
  // Eight tiles in one row, so every id below is in the atlas.
  atlasWidth: 128, atlasHeight: 16, tileWidth: 16, tileHeight: 16,
  tiles: [
    { id: 1, collision: [box("physicsAndLight")] },
    { id: 2, collision: [] },
    { id: 3, collision: [{ kind: "chain", points: [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 0 }], blocks: "physicsAndLight" }] },
    { id: 4, collision: [box("physics")] },
    { id: 5, collision: [box("light")] },
    { id: 6, collision: [box("physics"), { kind: "circle", x: 0.5, y: 0.5, radius: 0.25, blocks: "light" }] },
    { id: 7, collision: [{ kind: "box", x: 0, y: 0.5, width: 1, height: 0.5, blocks: "physicsAndLight" }] },
    { id: 8, collision: [{ kind: "polygon", points: [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 0.5, y: 0 }], blocks: "physicsAndLight" }] },
  ],
});
const tilesets = new Map([["t", tileset]]);
const LAYERS = [
  { id: "ground" },
  { id: "decor", collision: false, blocksLight: false },
  { id: "glass", blocksLight: false },
  { id: "shade", collision: false },
];

/** Whether `at` is inside the ring (even-odd). */
function inside(ring: Point[], at: Point): boolean {
  let crossings = 0;
  ring.forEach((a, index) => {
    const b = ring[(index + 1) % ring.length]!;
    if (a.x === b.x && a.x > at.x && (a.y > at.y) !== (b.y > at.y)) crossings++;
  });
  return crossings % 2 === 1;
}

/**
 * The reference these tests hold the builder to: every full cell's four unit edges in chunk and cell order, counter-
 * clockwise, an edge dropped with the opposite one already there, then each loop walked along its edges from the first
 * one left, staying on the same cell where two cells touch at a corner, and keeping only the corners. A loop that does
 * not hold the cell it runs along is a hole.
 */
function referenceLoops(cells: Point[]): Array<{ ring: Point[]; hole: boolean }> {
  const key = (point: Point) => `${point.x},${point.y}`;
  type Edge = { from: Point; to: Point; cell: Point };
  const remaining = new Map<string, Edge>();
  for (const cell of cells) {
    const { x, y } = cell;
    const corners = [{ x, y }, { x: x + 1, y }, { x: x + 1, y: y + 1 }, { x, y: y + 1 }];
    for (let side = 0; side < 4; side++) {
      const from = corners[side]!, to = corners[(side + 1) % 4]!;
      if (!remaining.delete(`${key(to)}>${key(from)}`)) remaining.set(`${key(from)}>${key(to)}`, { from, to, cell });
    }
  }
  const leaving = new Map<string, Edge[]>();
  for (const edge of remaining.values()) leaving.set(key(edge.from), [...(leaving.get(key(edge.from)) ?? []), edge]);
  const loops: Array<{ ring: Point[]; hole: boolean }> = [];
  const walked = new Set<Edge>();
  for (const first of remaining.values()) {
    if (walked.has(first)) continue;
    const ring: Point[] = [];
    let edge = first;
    do {
      walked.add(edge);
      ring.push(edge.from);
      const next = leaving.get(key(edge.to))!;
      edge = next.find((candidate) => candidate.cell === edge.cell) ?? next[0]!;
    } while (edge !== first);
    const corners = ring.filter((point, index) => {
      const before = ring[(index + ring.length - 1) % ring.length]!, after = ring[(index + 1) % ring.length]!;
      return (before.x === point.x) !== (after.x === point.x);
    });
    loops.push({ ring: corners, hole: !inside(corners, { x: first.cell.x + 0.5, y: first.cell.y + 0.5 }) });
  }
  return loops;
}

/** One layer's reference shapes: merged loops first, then every other shape of each cell in chunk and cell order. */
function referenceLayer<T>(
  map: TilemapPayload, layer: TilemapPayload["layers"][number], size: number,
  takes: (shape: Collision2DShape) => boolean, place: (shapes: Collision2DShape[], frame: Collision2DFrame) => T[], loop: (points: Point[], hole: boolean) => T,
): T[] {
  const pivot = tilemapPivot(map);
  const full: Point[] = [];
  const placed: T[] = [];
  for (const chunk of layer.chunks) {
    chunk.tiles.forEach((gid, cell) => {
      const shapes = (gid > 0 ? tilesetTileById(tileset, gid)?.collision ?? [] : []).filter(takes);
      const x = chunk.cx * map.chunkSize + (cell % map.chunkSize), y = chunk.cy * map.chunkSize + Math.floor(cell / map.chunkSize);
      if (shapes.some(isFullCollision2DBox)) full.push({ x, y });
      const rest = shapes.filter((shape) => !isFullCollision2DBox(shape));
      if (rest.length) placed.push(...place(rest, { x: (x - pivot.x) * size, y: (y + 1 - pivot.y) * size, width: size, height: size }));
    });
  }
  const loops = referenceLoops(full).map(({ ring, hole }) => loop(ring.map((point) => ({ x: (point.x - pivot.x) * size, y: (point.y - pivot.y) * size })), hole));
  return [...loops, ...placed];
}

function referencePhysics(map: TilemapPayload, size: number): Array<{ layerId: string; geometry: Collision2DGeometry }> {
  return map.layers.filter((layer) => layer.collision).flatMap((layer) =>
    referenceLayer<Collision2DGeometry>(map, layer, size, (shape) => collision2DBlocksPhysics(shape.blocks), collision2DPhysicsGeometry,
      (points) => ({ kind: "chain", points, loop: true })).map((geometry) => ({ layerId: layer.id, geometry })));
}

function referenceLight(map: TilemapPayload, size: number, lightOnly: boolean): Collision2DOutline[] {
  return map.layers.filter((layer) => layer.blocksLight).flatMap((layer) =>
    referenceLayer<Collision2DOutline>(map, layer, size, (shape) => (lightOnly ? shape.blocks === "light" : collision2DBlocksLight(shape.blocks)),
      collision2DLightOutlines, (points, hole) => ({ closed: true, points: points.flatMap((point) => [point.x, point.y]), tiles: hole ? "hole" : "solid" })));
}

/** A repeatable stream of numbers in [0, 1). */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The builder's shapes for `map`, through the caches when given, held to the reference; returns the physics shapes. */
function expectReference(
  map: TilemapPayload, size: number,
  caches?: { physics: TilemapOutlineCache<Collision2DGeometry>; light: TilemapOutlineCache<Collision2DOutline>; lightOnly: TilemapOutlineCache<Collision2DOutline> },
) {
  const physics = tilemapPhysicsShapes(map, tilesets, size, size, caches?.physics);
  expect(physics).toEqual(referencePhysics(map, size));
  expect(tilemapLightOutlines(map, tilesets, size, size, { cache: caches?.light })).toEqual(referenceLight(map, size, false));
  expect(tilemapLightOutlines(map, tilesets, size, size, { lightOnly: true, cache: caches?.lightOnly })).toEqual(referenceLight(map, size, true));
  return physics;
}

const newCaches = () => ({ physics: new TilemapOutlineCache<Collision2DGeometry>(), light: new TilemapOutlineCache<Collision2DOutline>(), lightOnly: new TilemapOutlineCache<Collision2DOutline>() });

function emptyMap(chunkSize: number, unbounded: boolean, pivot = { x: 0, y: 0 }): TilemapPayload {
  return normalizeTilemapPayload({
    ...(unbounded ? { unbounded: true, pivot } : { width: chunkSize * 3, height: chunkSize * 3 }),
    chunkSize, tileWidth: 16, tileHeight: 16, tilesets: [{ guid: "t", firstGid: 1, tileCount: 8 }],
    layers: LAYERS.map((layer) => ({ ...layer, chunks: [] })),
  });
}

describe("tilemap outlines against the reference builder", () => {
  it("resolves every tile these maps paint", () => {
    const map = emptyMap(4, false);
    expect(tileset.tiles.map((tile) => decodeTileGid(map, tile.id, tilesets)?.localId)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it.each([
    ["a single tile", [[1, 1]]],
    ["two tiles that touch at a corner", [[1, 1], [2, 2]]],
    ["a corner touch across a chunk border", [[3, 3], [4, 4]]],
    ["a closed room around one empty cell", [[2, 2], [3, 2], [4, 2], [2, 3], [4, 3], [2, 4], [3, 4], [4, 4]]],
    ["a room whose hole touches a second hole at a corner", [[0, 0], [1, 0], [2, 0], [3, 0], [0, 1], [2, 1], [3, 1], [0, 2], [1, 2], [3, 2], [0, 3], [1, 3], [2, 3], [3, 3]]],
    ["a checkerboard", Array.from({ length: 18 }, (_, index) => [(index % 6), Math.floor(index / 6) * 2 + (index % 2)])],
  ] as const)("builds %s as the reference does", (_name, cells) => {
    for (const unbounded of [false, true]) {
      const map = setTiles(emptyMap(4, unbounded, { x: 1.5, y: -2 }), "ground", cells.map(([x, y]) => ({ x: x!, y: y!, id: 1 })));
      expectReference(map, 0.3);
    }
  });

  it("builds generated maps as the reference does, from nothing and through a cache over a run of edits", () => {
    let builds = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const random = seeded(seed);
      const int = (count: number) => Math.floor(random() * count);
      const chunkSize = [2, 3, 4][int(3)]!, span = chunkSize * 3;
      const unbounded = seed % 2 === 0, low = unbounded ? -span : 0;
      const tile = () => (random() < 0.7 ? 1 : 1 + int(8));
      const size = [1, 0.3, 0.16][int(3)]!;
      let map = emptyMap(chunkSize, unbounded, { x: int(5) - 2, y: int(5) / 2 });
      // Start from noise, a checkerboard (every corner a diagonal touch), a grid of closed rooms, or a solid block.
      const style = int(4), density = random();
      const start: Array<{ x: number; y: number; id: number }> = [];
      for (let y = low; y < span; y++) {
        for (let x = low; x < span; x++) {
          if (style === 0 ? random() < density : style === 1 ? (x + y) % 2 === 0 : style === 2 ? x % 4 === 0 || y % 4 === 0 : true)
            start.push({ x, y, id: style === 0 ? tile() : 1 });
        }
      }
      map = setTiles(map, "ground", start);
      const caches = newCaches();
      const indexes = new Map(LAYERS.map((layer) => [layer.id, new TilemapChunkIndex(true)]));
      expectReference(map, size, caches);
      for (let step = 0; step < 24; step++) {
        const layer = LAYERS[random() < 0.7 ? 0 : int(LAYERS.length)]!.id;
        const writes = Array.from({ length: random() < 0.8 ? 1 : 1 + int(6) }, () => {
          // Four writes in ten land beside a chunk border on each axis.
          const beside = (value: number) => (random() < 0.4 ? Math.floor(value / chunkSize) * chunkSize - int(2) : value);
          return { x: beside(low + int(span - low)), y: beside(low + int(span - low)), id: random() < 0.45 ? 0 : tile() };
        });
        map = random() < 0.5 ? setTiles(map, layer, writes, indexes.get(layer)) : setTiles(map, layer, writes);
        // Some builds see several writes at once.
        if (random() < 0.3) continue;
        expectReference(map, size, caches);
        expectReference(map, size);
        builds++;
      }
    }
    expect(builds).toBeGreaterThan(900);
    // About a thousand builds, each checked twice: four seconds on a quiet machine, so the default five is too tight.
  }, 30_000);

  it("orders a chunk that was emptied and painted again where a build from nothing does", () => {
    const caches = newCaches();
    let map = setTiles(emptyMap(4, false), "ground", [{ x: 1, y: 1, id: 1 }, { x: 6, y: 1, id: 3 }, { x: 9, y: 1, id: 1 }]);
    expectReference(map, 1, caches);
    // The first chunk's only tile goes and comes back between two builds, so the chunk now follows the others.
    map = setTiles(setTiles(map, "ground", [{ x: 1, y: 1, id: 0 }]), "ground", [{ x: 1, y: 1, id: 1 }]);
    expect(map.layers[0]!.chunks.map((chunk) => chunk.cx)).toEqual([1, 2, 0]);
    expectReference(map, 1, caches);
  });

  it("keeps the shape objects an edit leaves alone and replaces the ones it changes", () => {
    const caches = newCaches();
    let map = setTiles(emptyMap(4, false), "ground", [{ x: 0, y: 0, id: 1 }, { x: 5, y: 5, id: 1 }, { x: 6, y: 5, id: 3 }, { x: 10, y: 10, id: 1 }]);
    const before = expectReference(map, 1, caches).map((entry) => entry.geometry);
    map = setTiles(map, "ground", [{ x: 1, y: 0, id: 1 }]);
    const after = expectReference(map, 1, caches).map((entry) => entry.geometry);
    // The widened block is new; the two other blocks and the slope in another chunk are the objects they were.
    expect(after.map((shape) => before.indexOf(shape))).toEqual([-1, 1, 2, 3]);
    // A write to a layer that takes no part leaves every shape as it was.
    map = setTiles(map, "decor", [{ x: 3, y: 3, id: 1 }]);
    const decorated = expectReference(map, 1, caches).map((entry) => entry.geometry);
    expect(decorated.map((shape) => after.indexOf(shape))).toEqual([0, 1, 2, 3]);
  });
});

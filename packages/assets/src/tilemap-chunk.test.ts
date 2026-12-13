import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  normalizeGoldenText,
  readGolden,
  writeGolden,
} from "@haptic/test-kit";
import { tilemapChunkDraws, tilemapChunkVertexData, tilePlaceholderHsl } from "./tilemap-chunk";
import { emptyChunkTiles } from "./tilemap-payload";
import { normalizeTilesetPayload } from "./tileset-payload";

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
const UPDATE = process.env.UPDATE_GOLDENS === "1";

describe("tilemapChunkVertexData", () => {
  it("skips empty tile 0 and emits one XY quad in BL-BR-TR-TL order", () => {
    const tileset = normalizeTilesetPayload({
      atlasWidth: 16,
      atlasHeight: 16,
      tileWidth: 16,
      tileHeight: 16,
    });
    const tiles = emptyChunkTiles(2);
    tiles[0] = 1;
    const data = tilemapChunkVertexData({
      tiles,
      chunkSize: 2,
      chunkX: 0,
      chunkY: 0,
      tileset,
      worldTileWidth: 1,
      worldTileHeight: 1,
    });
    const inset = 0.5 / 16;
    expect(data.positions).toEqual([
      0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0,
    ]);
    // V = 0 at the image's top: the quad's bottom corners (first) read near 1, its top corners near 0.
    expect(data.uvs).toEqual([
      inset,
      1 - inset,
      1 - inset,
      1 - inset,
      1 - inset,
      inset,
      inset,
      inset,
    ]);
    expect(data.indices).toEqual([0, 1, 2, 0, 2, 3]);
  });

  it("joins neighboring chunks at exact grid boundaries without stretching tiles", () => {
    const tileset = normalizeTilesetPayload({
      atlasWidth: 16, atlasHeight: 16, tileWidth: 16, tileHeight: 16,
    });
    const left = tilemapChunkVertexData({
      tiles: [0, 1, 0, 0], chunkSize: 2, chunkX: 4, chunkY: 0,
      tileset, worldTileWidth: 0.16, worldTileHeight: 0.16,
    });
    const right = tilemapChunkVertexData({
      tiles: [1, 0, 0, 0], chunkSize: 2, chunkX: 5, chunkY: 0,
      tileset, worldTileWidth: 0.16, worldTileHeight: 0.16,
    });
    expect(left.positions[0]).toBe(1.44);
    expect(left.positions[3]).toBe(1.6);
    expect(right.positions[0]).toBe(1.6);
    expect(right.positions[3]).toBe(1.76);
    expect(left.positions[7]).toBe(0.16);
    expect(right.positions[7]).toBe(0.16);
  });

  it("is golden-stable for a two-tile chunk with margin and spacing", () => {
    const tileset = normalizeTilesetPayload({
      atlasWidth: 40,
      atlasHeight: 20,
      tileWidth: 16,
      tileHeight: 16,
      margin: 2,
      spacing: 2,
    });
    const tiles = emptyChunkTiles(2);
    tiles[0] = 1;
    tiles[3] = 2;
    const data = tilemapChunkVertexData({
      tiles,
      chunkSize: 2,
      chunkX: 1,
      chunkY: 0,
      tileset,
      worldTileWidth: 0.16,
      worldTileHeight: 0.16,
    });
    const serialized = `${JSON.stringify(data, null, 2)}\n`;
    const relative = "__fixtures__/tilemap-chunk.golden.json";
    if (UPDATE) {
      writeGolden(FIXTURE_DIR, relative, serialized);
    }
    expect(normalizeGoldenText(serialized)).toBe(
      normalizeGoldenText(readGolden(FIXTURE_DIR, relative)),
    );
  });

  it("keeps animated tiles out of the static chunk and in the animated set", () => {
    const tileset = normalizeTilesetPayload({
      atlasWidth: 32,
      atlasHeight: 16,
      tileWidth: 16,
      tileHeight: 16,
      tiles: [
        { id: 1, collision: [], animation: [] },
        { id: 2, collision: [], animation: [2, 3] },
      ],
    });
    const tiles = emptyChunkTiles(2);
    tiles[0] = 1;
    tiles[1] = 2;
    const staticData = tilemapChunkVertexData({
      tiles,
      chunkSize: 2,
      chunkX: 0,
      chunkY: 0,
      tileset,
      worldTileWidth: 1,
      worldTileHeight: 1,
      kind: "static",
    });
    const animatedData = tilemapChunkVertexData({
      tiles,
      chunkSize: 2,
      chunkX: 0,
      chunkY: 0,
      tileset,
      worldTileWidth: 1,
      worldTileHeight: 1,
      kind: "animated",
    });
    expect(staticData.positions).toHaveLength(12);
    expect(animatedData.positions).toHaveLength(12);
    expect(staticData.positions[0]).toBe(0);
    expect(animatedData.positions[0]).toBe(1);
  });

  it("colours each tile of an atlas without an image with the paint canvas hue", () => {
    const tileset = normalizeTilesetPayload({ atlasWidth: 128, atlasHeight: 16, tileWidth: 16, tileHeight: 16 });
    const tiles = emptyChunkTiles(2);
    tiles[0] = 1;
    tiles[1] = 2;
    tiles[2] = 7;
    const options = { tiles, chunkSize: 2, chunkX: 0, chunkY: 0, tileset, worldTileWidth: 1, worldTileHeight: 1 };
    const withColors = tilemapChunkVertexData({ ...options, placeholderColors: true });
    // Hand-derived from hsl(47 55% 48%), hsl(94 55% 48%) and hsl(329 55% 48%).
    const expected = [[0.744, 0.6296, 0.216], [0.4448, 0.744, 0.216], [0.744, 0.216, 0.4888]];
    expect(withColors.colors).toHaveLength(3 * 4 * 4);
    expected.forEach((rgb, quad) => {
      for (let corner = 0; corner < 4; corner++) {
        const at = (quad * 4 + corner) * 4;
        rgb.forEach((value, channel) => expect(withColors.colors![at + channel]).toBeCloseTo(value, 5));
        expect(withColors.colors![at + 3]).toBe(1);
      }
    });
    expect(tilemapChunkVertexData(options).colors).toBeUndefined();
    expect(tilePlaceholderHsl(7)).toEqual({ h: 329, s: 55, l: 48 });
  });

  it("draws only GIDs that belong to the requested atlas", () => {
    const ground = normalizeTilesetPayload({
      atlasWidth: 16,
      atlasHeight: 16,
      tileWidth: 16,
      tileHeight: 16,
    });
    const deco = normalizeTilesetPayload({
      atlasWidth: 32,
      atlasHeight: 16,
      tileWidth: 16,
      tileHeight: 16,
    });
    const tiles = emptyChunkTiles(2);
    tiles[0] = 1;
    tiles[1] = 3;
    const resolveGid = (gid: number) => {
      if (gid >= 3) return { tileset: deco, localId: gid - 2, guid: "deco" };
      if (gid > 0) return { tileset: ground, localId: gid, guid: "ground" };
      return null;
    };
    const groundDraw = tilemapChunkVertexData({
      tiles,
      chunkSize: 2,
      chunkX: 0,
      chunkY: 0,
      tileset: ground,
      worldTileWidth: 1,
      worldTileHeight: 1,
      resolveGid,
      atlasGuid: "ground",
    });
    const decoDraw = tilemapChunkVertexData({
      tiles,
      chunkSize: 2,
      chunkX: 0,
      chunkY: 0,
      tileset: deco,
      worldTileWidth: 1,
      worldTileHeight: 1,
      resolveGid,
      atlasGuid: "deco",
    });
    expect(groundDraw.positions).toEqual([
      0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0,
    ]);
    expect(decoDraw.positions).toEqual([
      1, 0, 0, 2, 0, 0, 2, 1, 0, 1, 1, 0,
    ]);
  });
});

describe("tilemapChunkDraws", () => {
  it("builds every atlas's static and animated draw of a chunk in one pass, as the per-draw builder does", () => {
    const ground = normalizeTilesetPayload({
      textureGuid: "ground-texture",
      atlasWidth: 32,
      atlasHeight: 16,
      tileWidth: 16,
      tileHeight: 16,
      tiles: [{ id: 2, animation: [1, 2] }],
    });
    const deco = normalizeTilesetPayload({ atlasWidth: 16, atlasHeight: 16, tileWidth: 16, tileHeight: 16 });
    const tiles = emptyChunkTiles(3);
    // Deco first, then ground static, a ground animated tile, a GID no atlas owns.
    Object.assign(tiles, { 0: 3, 1: 1, 4: 2, 5: 1, 7: 9 });
    const resolveGid = (gid: number) => {
      if (gid === 3) return { tileset: deco, localId: 1, guid: "deco" };
      if (gid === 1 || gid === 2) return { tileset: ground, localId: gid, guid: "ground" };
      return null;
    };
    const options = { tiles, chunkSize: 3, chunkX: 1, chunkY: -1, worldTileWidth: 0.5, worldTileHeight: 0.25, resolveGid };
    const draws = tilemapChunkDraws({ ...options, placeholderColors: (tileset) => !tileset.textureGuid });
    expect(draws.map((draw) => [draw.guid, draw.atlasIndex, draw.kind])).toEqual([
      ["deco", 0, "static"],
      ["ground", 1, "static"],
      ["ground", 1, "animated"],
    ]);
    for (const draw of draws) {
      expect(draw.data).toEqual(tilemapChunkVertexData({
        ...options,
        tileset: draw.tileset,
        kind: draw.kind,
        atlasGuid: draw.guid,
        placeholderColors: !draw.tileset.textureGuid,
      }));
    }
    expect(draws[0]!.data.colors).toHaveLength(16);
    expect(draws[1]!.data.colors).toBeUndefined();
    expect(draws[2]!.data.animatedTiles.map((tile) => tile.tile.id)).toEqual([2]);
  });
});

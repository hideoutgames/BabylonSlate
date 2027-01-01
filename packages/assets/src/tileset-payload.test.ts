import { describe, expect, it } from "vitest";
import type { Collision2D } from "./collision-2d";
import {
  applyTexturePixelSizeToTileset,
  atlasCellAt,
  createDefaultTilesetPayload,
  ensureTilesetTiles,
  normalizeTilesetPayload,
  setTilesetTerrains,
  tilesetAtlasColumns,
  tilesetAtlasRows,
  tilesetTileRect,
  tilesetTileUv,
  tilesetAnimationFrame,
} from "./tileset-payload";

const FULL: Collision2D = [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }];

describe("tileset payload", () => {
  it("keeps tile numbers for rows added below, and at twice the resolution once the tile size, margin and spacing are doubled", () => {
    // Two rows of four 16 px tiles, a 1 px margin and 2 px between them.
    const sheet = normalizeTilesetPayload({ textureGuid: "sheet", atlasWidth: 72, atlasHeight: 36, tileWidth: 16, tileHeight: 16, margin: 1, spacing: 2 });
    const at = (width: number, height: number) => applyTexturePixelSizeToTileset(sheet, () => ({ width, height }));
    const corner = (tileset: typeof sheet, id: number) => { const rect = tilesetTileRect(tileset, id); return rect && [rect.x, rect.y]; };
    expect([1, 4, 5, 9].map((id) => corner(sheet, id))).toEqual([[1, 1], [55, 1], [1, 19], null]);
    expect([1, 4, 5, 9].map((id) => corner(at(72, 54), id))).toEqual([[1, 1], [55, 1], [1, 19], [1, 37]]);
    const double = at(144, 72);
    expect(corner(double, 5)).not.toEqual([2, 38]);
    const cut = { ...double, tileWidth: 32, tileHeight: 32, margin: 2, spacing: 4 };
    expect([1, 4, 5, 9].map((id) => corner(cut, id))).toEqual([[2, 2], [110, 2], [2, 38], null]);
    // A Texture of unknown size leaves the Tileset as it is.
    expect(applyTexturePixelSizeToTileset(sheet, () => null)).toBe(sheet);
  });

  it("loops atlas frames at the authored duration with a legacy 100ms default", () => {
    const atlas = normalizeTilesetPayload({
      atlasWidth: 48, atlasHeight: 16,
      tiles: [
        { id: 1, animation: [2, 3] },
        { id: 2, animation: [3, 1], animationFrameDurationMs: 250 },
        { id: 3, animation: [99, 1], animationFrameDurationMs: -5 },
      ],
    });
    expect([0, 99, 100, 199, 200].map((t) => tilesetAnimationFrame(atlas, atlas.tiles[0]!, t)))
      .toEqual([2, 2, 3, 3, 2]);
    expect([249, 250, 500].map((t) => tilesetAnimationFrame(atlas, atlas.tiles[1]!, t)))
      .toEqual([3, 1, 3]);
    expect(tilesetAnimationFrame(atlas, atlas.tiles[2]!, 0)).toBe(3);
    expect(tilesetAnimationFrame(atlas, atlas.tiles[2]!, 100)).toBe(1);
    expect(tilesetAnimationFrame(atlas, atlas.tiles[0]!, Number.NaN)).toBe(2);
    expect(tilesetAnimationFrame(atlas, { id: 1, flags: 0, collision: FULL, animation: [2, 3] }, 100)).toBe(3);
  });
  it("defaults to a 16px grid with tile 1 and no collision", () => {
    const payload = createDefaultTilesetPayload();
    expect(payload.textureGuid).toBeNull();
    expect(payload.atlasWidth).toBe(16);
    expect(payload.atlasHeight).toBe(16);
    expect(payload.tileWidth).toBe(16);
    expect(payload.tileHeight).toBe(16);
    expect(payload.margin).toBe(0);
    expect(payload.spacing).toBe(0);
    expect(payload.tiles).toEqual([
      { id: 1, collision: [], flags: 0, animation: [] },
    ]);
  });

  it("decodes terrains and drops memberships of terrains the Tileset does not define", () => {
    const payload = ensureTilesetTiles(normalizeTilesetPayload({
      atlasWidth: 48,
      terrains: [
        { id: "grass", name: "Grass", style: "blob" },
        { id: "grass", name: "Copy", style: "sides" },
        { id: "rock", name: "", style: "hex" },
        { name: "No Id" },
      ],
      tiles: [
        { id: 1, terrain: { id: "grass", mask: 0x1ff } },
        { id: 2, terrain: { id: "sand", mask: 4 } },
        { id: 3, terrain: { id: "rock", mask: -1 } },
      ],
    }));
    expect(payload.terrains).toEqual([
      { id: "grass", name: "Grass", style: "blob" },
      { id: "rock", name: "rock", style: "sides" },
    ]);
    expect(payload.tiles.map((tile) => tile.terrain)).toEqual([
      { id: "grass", mask: 0xff },
      undefined,
      { id: "rock", mask: 0 },
    ]);
    // A Tileset saved before terrains decodes with no terrain keys at all.
    const legacy = normalizeTilesetPayload({ tiles: [{ id: 1, collision: FULL }] });
    expect("terrains" in legacy).toBe(false);
    expect("terrain" in legacy.tiles[0]!).toBe(false);
  });

  it("keeps border sets of other terrains and drops a tile of an undeclared set whole", () => {
    const payload = normalizeTilesetPayload({
      terrains: [
        { id: "grass", name: "Grass", style: "blob", borders: ["dirt", "grass", "lava", "dirt", 7, "sand"] },
        { id: "dirt", name: "Dirt", style: "sides", borders: [] },
        { id: "sand", name: "Sand", style: "sides", borders: "grass" },
      ],
      tiles: [
        { id: 1, terrain: { id: "grass", mask: 4, border: "dirt" } },
        { id: 2, terrain: { id: "grass", mask: 4, border: "lava" } },
        { id: 3, terrain: { id: "dirt", mask: 4, border: "grass" } },
        { id: 4, terrain: { id: "dirt", mask: 4, border: "" } },
        { id: 5, terrain: { id: "grass", mask: 4, border: "sand" } },
      ],
    });
    expect(payload.terrains).toEqual([
      { id: "grass", name: "Grass", style: "blob", borders: ["dirt", "sand"] },
      { id: "dirt", name: "Dirt", style: "sides" },
      { id: "sand", name: "Sand", style: "sides" },
    ]);
    // Undeclared sets lose the tile; they never fall back to the default set.
    expect(payload.tiles.map((tile) => tile.terrain)).toEqual([
      { id: "grass", mask: 4, border: "dirt" },
      undefined,
      undefined,
      { id: "dirt", mask: 4 },
      { id: "grass", mask: 4, border: "sand" },
    ]);
  });

  it("removes a terrain from the other terrains' borders with the tiles drawn against it", () => {
    const tileset = normalizeTilesetPayload({
      terrains: [
        { id: "grass", name: "Grass", style: "blob", borders: ["dirt", "sand"] },
        { id: "dirt", name: "Dirt", style: "sides", borders: ["grass"] },
        { id: "sand", name: "Sand", style: "sides" },
      ],
      tiles: [
        { id: 1, terrain: { id: "grass", mask: 4 } },
        { id: 2, terrain: { id: "grass", mask: 4, border: "dirt" } },
        { id: 3, terrain: { id: "grass", mask: 4, border: "sand" } },
        { id: 4, terrain: { id: "dirt", mask: 4, border: "grass" } },
        { id: 5, collision: FULL },
      ],
    });
    const withoutDirt = setTilesetTerrains(tileset, tileset.terrains!.filter((terrain) => terrain.id !== "dirt"));
    expect(withoutDirt.terrains).toEqual([
      { id: "grass", name: "Grass", style: "blob", borders: ["sand"] },
      { id: "sand", name: "Sand", style: "sides" },
    ]);
    expect(withoutDirt.tiles.map((tile) => tile.terrain)).toEqual([
      { id: "grass", mask: 4 },
      undefined,
      { id: "grass", mask: 4, border: "sand" },
      undefined,
      undefined,
    ]);
    expect(withoutDirt.tiles[4]).toBe(tileset.tiles[4]);
    // Dropping a border from a terrain's list takes that set's tiles out too.
    const grassOnly = setTilesetTerrains(withoutDirt, [{ id: "grass", name: "Grass", style: "blob" }]);
    expect(grassOnly.tiles.map((tile) => tile.terrain)).toEqual([{ id: "grass", mask: 4 }, undefined, undefined, undefined, undefined]);
    expect("terrains" in setTilesetTerrains(grassOnly, [])).toBe(false);
  });

  it("normalizes invalid sizes and drops tile id 0", () => {
    const payload = normalizeTilesetPayload({
      tileWidth: 0,
      tileHeight: -4,
      margin: -1,
      spacing: -2,
      atlasWidth: 0,
      tiles: [
        { id: 0, collision: FULL },
        { id: 2, collision: FULL, flags: 3 },
        { id: 2, collision: [] },
      ],
    });
    expect(payload.tileWidth).toBe(16);
    expect(payload.tileHeight).toBe(16);
    expect(payload.margin).toBe(0);
    expect(payload.spacing).toBe(0);
    expect(payload.atlasWidth).toBe(16);
    expect(payload.tiles.map((tile) => tile.id)).toEqual([2]);
    expect(payload.tiles[0]?.collision).toEqual(FULL);
    expect(payload.tiles[0]?.flags).toBe(3);
  });

  it("computes UVs with image-space row 0 at V = 0, v0 at the cell's bottom edge", () => {
    const tileset = normalizeTilesetPayload({
      atlasWidth: 64,
      atlasHeight: 32,
      tileWidth: 16,
      tileHeight: 16,
    });
    const du = 0.5 / 64;
    const dv = 0.5 / 32;
    expect(tilesetAtlasColumns(tileset)).toBe(4);
    expect(tilesetTileUv(tileset, 0)).toBeNull();
    // Tile 1 is the top row: V 0 (its top edge, v1) to 0.5 (its bottom edge, v0), inset half a texel.
    expect(tilesetTileUv(tileset, 1)).toEqual({
      u0: du,
      v0: 0.5 - dv,
      u1: 0.25 - du,
      v1: dv,
    });
    expect(tilesetTileUv(tileset, 5)).toEqual({
      u0: du,
      v0: 1 - dv,
      u1: 0.25 - du,
      v1: 0.5 + dv,
    });
  });

  it("insets GPU UVs so neighboring cells do not share an atlas edge", () => {
    const tileset = normalizeTilesetPayload({
      atlasWidth: 64,
      atlasHeight: 32,
      tileWidth: 16,
      tileHeight: 16,
    });
    const left = tilesetTileUv(tileset, 1);
    const right = tilesetTileUv(tileset, 2);
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    expect(left!.u1).not.toBe(right!.u0);
    expect(left!.u1).toBeLessThan(right!.u0);
  });

  it("clamps the UV inset to half the cell for 1px tiles", () => {
    const tileset = normalizeTilesetPayload({
      atlasWidth: 8,
      atlasHeight: 8,
      tileWidth: 1,
      tileHeight: 1,
    });
    const uv = tilesetTileUv(tileset, 1);
    expect(uv).toEqual({
      u0: 0.5 / 8,
      v0: 0.5 / 8,
      u1: 0.5 / 8,
      v1: 0.5 / 8,
    });
  });

  it("fills missing atlas cells so every tile can be authored", () => {
    const tileset = ensureTilesetTiles(
      normalizeTilesetPayload({
        atlasWidth: 32,
        atlasHeight: 16,
        tileWidth: 16,
        tileHeight: 16,
        tiles: [{ id: 1, collision: FULL, flags: 2, animation: [1, 2] }],
      }),
    );
    expect(tilesetAtlasRows(tileset)).toBe(1);
    expect(tileset.tiles.map((tile) => tile.id)).toEqual([1, 2]);
    expect(tileset.tiles[0]).toMatchObject({
      collision: FULL,
      flags: 2,
      animation: [1, 2],
    });
    expect(tileset.tiles[1]).toMatchObject({
      id: 2,
      collision: [],
      flags: 0,
      animation: [],
    });
  });

  it("returns image-space atlas rects with row 0 at the top", () => {
    const tileset = normalizeTilesetPayload({
      atlasWidth: 40,
      atlasHeight: 20,
      tileWidth: 16,
      tileHeight: 16,
      margin: 2,
      spacing: 2,
    });
    expect(tilesetTileRect(tileset, 0)).toBeNull();
    expect(tilesetTileRect(tileset, 1)).toEqual({
      x: 2,
      y: 2,
      width: 16,
      height: 16,
    });
    expect(tilesetTileRect(tileset, 2)).toEqual({
      x: 20,
      y: 2,
      width: 16,
      height: 16,
    });
  });

  it("maps a pointer on a displayed atlas onto a 1-based tile id", () => {
    const tileset = normalizeTilesetPayload({
      atlasWidth: 32,
      atlasHeight: 16,
      tileWidth: 16,
      tileHeight: 16,
    });
    expect(
      atlasCellAt({
        localX: 8,
        localY: 8,
        imageX: 0,
        imageY: 0,
        imageWidth: 32,
        imageHeight: 16,
        tileset,
      }),
    ).toBe(1);
    expect(
      atlasCellAt({
        localX: 24,
        localY: 8,
        imageX: 0,
        imageY: 0,
        imageWidth: 32,
        imageHeight: 16,
        tileset,
      }),
    ).toBe(2);
    expect(
      atlasCellAt({
        localX: -1,
        localY: 8,
        imageX: 0,
        imageY: 0,
        imageWidth: 32,
        imageHeight: 16,
        tileset,
      }),
    ).toBe(0);
  });
});

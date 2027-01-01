/** Tileset asset payload: atlas grid plus per-tile collision and flags (engineplan §13.3). */

import { parseCollision2D, type Collision2D } from "./collision-2d";

/**
 * Autotile style of a terrain: `sides` matches the 4 edge neighbours (16
 * variants); `blob` also matches corners whose two adjacent sides join (47).
 */
export type TilesetTerrainStyle = "sides" | "blob";

export const TILESET_TERRAIN_STYLES: readonly TilesetTerrainStyle[] = ["sides", "blob"];

/** A terrain the Tilemap terrain brush paints; its member tiles carry `terrain`. */
export interface TilesetTerrain {
  id: string;
  name: string;
  style: TilesetTerrainStyle;
  /**
   * Other terrains of this Tileset this terrain has a transition (border) set
   * for: its tiles whose `border` names one are drawn against that terrain.
   * Omitted when empty.
   */
  borders?: string[];
}

/**
 * Terrain membership of one tile. `mask` holds the neighbours the tile joins,
 * clockwise from north (`TERRAIN_N` = 1 … `TERRAIN_NW` = 128); the terrain's
 * style decides which bits count, so switching style keeps corner bits.
 * `border` puts the tile in its terrain's set drawn against that terrain (one
 * of the terrain's `borders`): its open sides show that terrain. Without it
 * the tile is in the default set, whose open sides show nothing.
 */
export interface TilesetTileTerrain {
  id: string;
  mask: number;
  border?: string;
}

export interface TilesetTile {
  id: number;
  /** Collision shapes over the tile cell (`collision-2d.ts`); empty is none. A full box merges with its neighbours'. */
  collision: Collision2D;
  flags: number;
  animation: number[];
  /** Loop duration per frame; omitted legacy values use 100 ms. */
  animationFrameDurationMs?: number;
  /** Omitted for tiles outside every terrain. */
  terrain?: TilesetTileTerrain;
}

export const DEFAULT_TILE_ANIMATION_FRAME_DURATION_MS = 100;

/** How long each frame of `tile`'s animation shows; an omitted or invalid value is 100 ms. */
export function tilesetAnimationFrameDurationMs(tile: TilesetTile): number {
  const duration = tile.animationFrameDurationMs;
  return duration && Number.isFinite(duration) && duration > 0 ? duration : DEFAULT_TILE_ANIMATION_FRAME_DURATION_MS;
}

/** Animation IDs address atlas cells directly; collision stays on the painted tile. */
export function tilesetAnimationFrame(tileset: TilesetPayload, tile: TilesetTile, elapsedMs: number): number {
  if (!tile.animation.length) return tile.id;
  const frameDuration = tilesetAnimationFrameDurationMs(tile);
  const time = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  const frame = tile.animation[Math.floor(time / frameDuration) % tile.animation.length]!;
  return Number.isInteger(frame) && tilesetTileRect(tileset, frame) ? frame : tile.id;
}

export interface TilesetPayload {
  textureGuid: string | null;
  atlasWidth: number;
  atlasHeight: number;
  tileWidth: number;
  tileHeight: number;
  margin: number;
  spacing: number;
  tiles: TilesetTile[];
  /** Autotile terrains; omitted when the Tileset has none. */
  terrains?: TilesetTerrain[];
}

/**
 * A region of a texture for a quad: U at its left (`u0`) and right (`u1`) edges, V at its bottom (`v0`) and top
 * (`v1`) edges. V = 0 is the image's top row (the engine's UV convention; 2D textures load unflipped), so a region's
 * `v0` is larger than its `v1`.
 */
export interface TileUv {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/** The whole texture, upright: U 0 to 1 left to right, V 1 at the bottom edge and 0 at the top. */
export const WHOLE_TEXTURE_UV: Readonly<TileUv> = Object.freeze({ u0: 0, v0: 1, u1: 1, v1: 0 });

/** Whether `uv` shows the whole texture upright. */
export function isWholeTextureUv(uv: Readonly<TileUv>): boolean {
  return uv.u0 === 0 && uv.v0 === 1 && uv.u1 === 1 && uv.v1 === 0;
}

export interface TileRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const DEFAULT_TILE = 16;

export function createDefaultTilesetPayload(): TilesetPayload {
  return {
    textureGuid: null,
    atlasWidth: DEFAULT_TILE,
    atlasHeight: DEFAULT_TILE,
    tileWidth: DEFAULT_TILE,
    tileHeight: DEFAULT_TILE,
    margin: 0,
    spacing: 0,
    tiles: [{ id: 1, collision: [], flags: 0, animation: [] }],
  };
}

export function normalizeTilesetPayload(value: unknown): TilesetPayload {
  const source =
    value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const tileWidth = positiveInt(source.tileWidth, DEFAULT_TILE);
  const tileHeight = positiveInt(source.tileHeight, DEFAULT_TILE);
  const atlasWidth = positiveInt(source.atlasWidth, tileWidth);
  const atlasHeight = positiveInt(source.atlasHeight, tileHeight);
  const terrains = normalizeTerrains(source.terrains);
  return {
    textureGuid: stringOrNull(source.textureGuid),
    atlasWidth,
    atlasHeight,
    tileWidth,
    tileHeight,
    margin: nonNegativeInt(source.margin, 0),
    spacing: nonNegativeInt(source.spacing, 0),
    tiles: normalizeTiles(source.tiles, terrainBorderSets(terrains)),
    ...(terrains.length > 0 ? { terrains } : {}),
  };
}

export function tilesetTerrainById(
  tileset: TilesetPayload,
  terrainId: string,
): TilesetTerrain | null {
  return tileset.terrains?.find((terrain) => terrain.id === terrainId) ?? null;
}

export function tilesetTileById(
  tileset: TilesetPayload,
  tileId: number,
): TilesetTile | null {
  if (tileId <= 0) return null;
  // `ensureTilesetTiles` stores tile `id` at index `id - 1`: one read per cell
  // instead of a scan while a chunk is meshed or chained.
  const direct = tileset.tiles[tileId - 1];
  if (direct?.id === tileId) return direct;
  return tileset.tiles.find((tile) => tile.id === tileId) ?? null;
}

/** Columns in the atlas grid (Tiled formula). */
export function tilesetAtlasColumns(tileset: TilesetPayload): number {
  const stride = tileset.tileWidth + tileset.spacing;
  if (stride <= 0) return 1;
  const usable = tileset.atlasWidth - 2 * tileset.margin + tileset.spacing;
  return Math.max(1, Math.floor(usable / stride));
}

export function tilesetAtlasRows(tileset: TilesetPayload): number {
  const stride = tileset.tileHeight + tileset.spacing;
  if (stride <= 0) return 1;
  const usable = tileset.atlasHeight - 2 * tileset.margin + tileset.spacing;
  return Math.max(1, Math.floor(usable / stride));
}

/** Tiles in the atlas grid (columns × rows); a tile id past it never draws. */
export function tilesetAtlasTileCount(tileset: TilesetPayload): number {
  return tilesetAtlasColumns(tileset) * tilesetAtlasRows(tileset);
}

/**
 * A Tileset cut from its Texture as it is now; an unknown Texture size leaves it as it is. The stored size is the
 * Texture's when the Tileset was last open, so loaders refresh it, as they size Sprites (`applyTexturePixelSizeToSprite`).
 */
export function applyTexturePixelSizeToTileset(
  tileset: TilesetPayload,
  sizeForGuid: (guid: string) => { width: number; height: number } | null | undefined,
): TilesetPayload {
  const size = tileset.textureGuid ? sizeForGuid(tileset.textureGuid) : null;
  if (!size || (tileset.atlasWidth === size.width && tileset.atlasHeight === size.height)) return tileset;
  return { ...tileset, atlasWidth: size.width, atlasHeight: size.height };
}

/** Ensure every atlas cell has a tile record so collision/flags/animation can be authored. */
export function ensureTilesetTiles(tileset: TilesetPayload): TilesetPayload {
  const count = tilesetAtlasTileCount(tileset);
  const byId = new Map(tileset.tiles.map((tile) => [tile.id, tile]));
  const tiles: TilesetTile[] = [];
  for (let id = 1; id <= count; id++) {
    tiles.push(
      byId.get(id) ?? { id, collision: [], flags: 0, animation: [] },
    );
  }
  return { ...tileset, tiles };
}

/** Image-space source rect for canvas `drawImage`. Row 0 is the top of the atlas. */
export function tilesetTileRect(
  tileset: TilesetPayload,
  tileId: number,
): TileRect | null {
  if (tileId <= 0) return null;
  const columns = tilesetAtlasColumns(tileset);
  const rows = tilesetAtlasRows(tileset);
  const index = tileId - 1;
  const col = index % columns;
  const row = Math.floor(index / columns);
  if (row < 0 || row >= rows) return null;
  const { tileWidth, tileHeight, margin, spacing } = tileset;
  return {
    x: margin + col * (tileWidth + spacing),
    y: margin + row * (tileHeight + spacing),
    width: tileWidth,
    height: tileHeight,
  };
}

/**
 * Normalized UVs for a 1-based atlas cell. Image-space row 0 is the top of the
 * texture and so is V = 0: `v0` (the quad's bottom edge) is the cell's bottom
 * row and `v1` its top. Inset by half a texel so
 * NEAREST sampling does not sit on a shared atlas edge (neighbor bleed /
 * alpha-test holes). Paint still uses `tilesetTileRect`. The inset affects
 * sampling only; tilemap geometry remains exactly on the shared grid edges.
 */
export function tilesetTileUv(
  tileset: TilesetPayload,
  tileId: number,
): TileUv | null {
  const rect = tilesetTileRect(tileset, tileId);
  if (!rect) return null;
  const { atlasWidth, atlasHeight } = tileset;
  if (atlasWidth <= 0 || atlasHeight <= 0) return null;
  let u0 = rect.x / atlasWidth;
  let u1 = (rect.x + rect.width) / atlasWidth;
  let v1 = rect.y / atlasHeight;
  let v0 = (rect.y + rect.height) / atlasHeight;
  const du = Math.min(0.5 / atlasWidth, (u1 - u0) / 2);
  const dv = Math.min(0.5 / atlasHeight, (v0 - v1) / 2);
  u0 += du;
  u1 -= du;
  v0 -= dv;
  v1 += dv;
  return {
    u0: roundUv(u0),
    v0: roundUv(v0),
    u1: roundUv(u1),
    v1: roundUv(v1),
  };
}

/** Map a pointer on a displayed atlas image onto a 1-based tile id (0 if outside). */
export function atlasCellAt(options: {
  localX: number;
  localY: number;
  imageX: number;
  imageY: number;
  imageWidth: number;
  imageHeight: number;
  tileset: TilesetPayload;
}): number {
  const { localX, localY, imageX, imageY, imageWidth, imageHeight, tileset } =
    options;
  if (imageWidth <= 0 || imageHeight <= 0) return 0;
  if (
    localX < imageX ||
    localY < imageY ||
    localX >= imageX + imageWidth ||
    localY >= imageY + imageHeight
  ) {
    return 0;
  }
  const ix = ((localX - imageX) / imageWidth) * tileset.atlasWidth;
  const iy = ((localY - imageY) / imageHeight) * tileset.atlasHeight;
  const strideX = tileset.tileWidth + tileset.spacing;
  const strideY = tileset.tileHeight + tileset.spacing;
  if (strideX <= 0 || strideY <= 0) return 0;
  const innerX = ix - tileset.margin;
  const innerY = iy - tileset.margin;
  if (innerX < 0 || innerY < 0) return 0;
  const col = Math.floor(innerX / strideX);
  const row = Math.floor(innerY / strideY);
  const inTileX = innerX - col * strideX;
  const inTileY = innerY - row * strideY;
  if (inTileX >= tileset.tileWidth || inTileY >= tileset.tileHeight) return 0;
  const columns = tilesetAtlasColumns(tileset);
  const rows = tilesetAtlasRows(tileset);
  if (col < 0 || row < 0 || col >= columns || row >= rows) return 0;
  return row * columns + col + 1;
}

function roundUv(value: number): number {
  return Math.round(value * 1e10) / 1e10;
}

function normalizeTerrains(value: unknown): TilesetTerrain[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  const rows: Array<{ terrain: TilesetTerrain; borders: unknown }> = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const id = stringOrNull(row.id);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    rows.push({
      terrain: {
        id,
        name: typeof row.name === "string" && row.name.trim() !== "" ? row.name : id,
        style: TILESET_TERRAIN_STYLES.includes(row.style as TilesetTerrainStyle)
          ? (row.style as TilesetTerrainStyle)
          : "sides",
      },
      borders: row.borders,
    });
  }
  return rows.map(({ terrain, borders }) =>
    withBorders(terrain, Array.isArray(borders) ? validTerrainBorders(terrain.id, borders, ids) : []));
}

/** Border ids a terrain may keep: other terrains of its Tileset, each once, in first order. */
function validTerrainBorders(
  terrainId: string,
  borders: readonly unknown[],
  terrainIds: ReadonlySet<string>,
): string[] {
  const kept: string[] = [];
  for (const border of borders) {
    if (typeof border !== "string" || border === terrainId || !terrainIds.has(border) || kept.includes(border)) continue;
    kept.push(border);
  }
  return kept;
}

/** `terrain` with `borders`, the key omitted when there are none. */
function withBorders(terrain: TilesetTerrain, borders: readonly string[]): TilesetTerrain {
  const next = { ...terrain };
  delete next.borders;
  if (borders.length > 0) next.borders = [...borders];
  return next;
}

/** Each terrain id with the border ids it declares. */
function terrainBorderSets(terrains: readonly TilesetTerrain[]): ReadonlyMap<string, ReadonlySet<string>> {
  return new Map(terrains.map((terrain) => [terrain.id, new Set(terrain.borders ?? [])]));
}

/**
 * `tileset` with `terrains` as its terrain list, keeping every membership
 * valid: a terrain keeps only borders naming another listed terrain, and a
 * tile leaves its terrain when that terrain is gone or no longer declares the
 * tile's border set. Removing a terrain therefore also drops it from the other
 * terrains' borders, with their tiles drawn against it. Empty keys are omitted.
 */
export function setTilesetTerrains(tileset: TilesetPayload, terrains: readonly TilesetTerrain[]): TilesetPayload {
  const ids = new Set(terrains.map((terrain) => terrain.id));
  const next = terrains.map((terrain) => withBorders(terrain, validTerrainBorders(terrain.id, terrain.borders ?? [], ids)));
  const declared = terrainBorderSets(next);
  const tiles = tileset.tiles.map((tile) => {
    const membership = tile.terrain;
    const borders = membership ? declared.get(membership.id) : undefined;
    if (!membership || (borders && (membership.border === undefined || borders.has(membership.border)))) return tile;
    const left = { ...tile };
    delete left.terrain;
    return left;
  });
  const payload: TilesetPayload = { ...tileset, tiles, terrains: next };
  if (next.length === 0) delete payload.terrains;
  return payload;
}

/**
 * Membership of a terrain the Tileset defines, in a set that terrain
 * declares; any other membership is dropped whole, so a tile of an undeclared
 * border set never falls into the default set.
 */
function normalizeTileTerrain(
  value: unknown,
  terrainBorders: ReadonlyMap<string, ReadonlySet<string>>,
): TilesetTileTerrain | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = stringOrNull(row.id);
  const borders = id ? terrainBorders.get(id) : undefined;
  if (!id || !borders) return null;
  const mask = nonNegativeInt(row.mask, 0) & 0xff;
  const border = stringOrNull(row.border);
  if (border === null) return { id, mask };
  return borders.has(border) ? { id, mask, border } : null;
}

function normalizeTiles(value: unknown, terrainBorders: ReadonlyMap<string, ReadonlySet<string>>): TilesetTile[] {
  if (!Array.isArray(value)) return createDefaultTilesetPayload().tiles;
  const seen = new Set<number>();
  const tiles: TilesetTile[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const id = Number(row.id);
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    tiles.push({
      id,
      collision: parseCollision2D(row.collision),
      flags: nonNegativeInt(row.flags, 0),
      animation: Array.isArray(row.animation)
        ? row.animation.map((n) => Number(n) || 0).filter((n) => n > 0)
        : [],
      animationFrameDurationMs: Math.max(1, positiveInt(row.animationFrameDurationMs, DEFAULT_TILE_ANIMATION_FRAME_DURATION_MS)),
      ...withTerrain(normalizeTileTerrain(row.terrain, terrainBorders)),
    });
  }
  return tiles;
}

function withTerrain(terrain: TilesetTileTerrain | null): { terrain?: TilesetTileTerrain } {
  return terrain ? { terrain } : {};
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback;
}

function nonNegativeInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

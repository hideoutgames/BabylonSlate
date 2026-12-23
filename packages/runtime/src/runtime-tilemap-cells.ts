import { setTiles, TilemapChunkIndex, type TilemapPayload } from "@haptic/assets";
import type { ActorComponent } from "@haptic/object-model";

/**
 * Set Tile's per-actor cells: a Tilemap component's own copy of its map for the session, made from the installed asset
 * at its first write. It lives with the component, so another actor drawing the same asset keeps the authored cells,
 * a destroyed actor (Stop, a Scene streamed out) takes its copy with it, and an actor made again (Play again, the Scene
 * streamed back in) starts from the authored cells. One per Tilemap asset the component showed, so one assigned later
 * shows its own cells. Never written to the asset, the Scene or a Save Game.
 */
const copies = new WeakMap<ActorComponent, Map<string, CellsCopy>>();

interface CellsCopy {
  map: TilemapPayload;
  /** Each written layer's chunk positions, so a write looks up its chunk instead of indexing the layer again. */
  indexes: Map<string, TilemapChunkIndex>;
}

/** The component's session copy of the map `assetGuid`, when Set Tile has written one. */
export function tilemapCellsCopy(component: ActorComponent, assetGuid: string | null | undefined): TilemapPayload | undefined {
  return assetGuid ? copies.get(component)?.get(assetGuid)?.map : undefined;
}

/** Write one cell into the component's session copy of `assetGuid`, made from `base` at its first write. Returns whether the cell changed. */
export function writeTilemapCell(
  component: ActorComponent, assetGuid: string, base: TilemapPayload, layerId: string, write: { x: number; y: number; gid: number },
): boolean {
  let maps = copies.get(component);
  const copy = maps?.get(assetGuid) ?? { map: base, indexes: new Map<string, TilemapChunkIndex>() };
  let index = copy.indexes.get(layerId);
  if (!index) copy.indexes.set(layerId, index = new TilemapChunkIndex(true));
  const next = setTiles(copy.map, layerId, [{ x: write.x, y: write.y, id: write.gid }], index);
  if (next === copy.map) return false;
  copy.map = next;
  if (!maps) copies.set(component, maps = new Map());
  maps.set(assetGuid, copy);
  return true;
}

/** The cells a Tilemap component shows: its session copy, else its installed asset's. */
export function componentTilemap(
  component: ActorComponent,
  assetGuid: string | null | undefined,
  installed: ReadonlyMap<string, TilemapPayload>,
): TilemapPayload | undefined {
  return tilemapCellsCopy(component, assetGuid) ?? (assetGuid ? installed.get(assetGuid) : undefined);
}

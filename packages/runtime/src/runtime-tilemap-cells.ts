import type { TilemapPayload } from "@haptic/assets";
import type { ActorComponent } from "@haptic/object-model";

/**
 * Set Tile's per-actor cells: a Tilemap component's own copy of its map for the session, made from the installed asset
 * at its first write. It lives with the component, so another actor drawing the same asset keeps the authored cells,
 * a destroyed actor (Stop, a Scene streamed out) takes its copy with it, and an actor made again (Play again, the Scene
 * streamed back in) starts from the authored cells. One per Tilemap asset the component showed, so one assigned later
 * shows its own cells. Never written to the asset, the Scene or a Save Game.
 */
const copies = new WeakMap<ActorComponent, Map<string, TilemapPayload>>();

/** The component's session copy of the map `assetGuid`, when Set Tile has written one. */
export function tilemapCellsCopy(component: ActorComponent, assetGuid: string | null | undefined): TilemapPayload | undefined {
  return assetGuid ? copies.get(component)?.get(assetGuid) : undefined;
}

export function setTilemapCellsCopy(component: ActorComponent, assetGuid: string, map: TilemapPayload): void {
  let maps = copies.get(component);
  if (!maps) copies.set(component, maps = new Map());
  maps.set(assetGuid, map);
}

/** The cells a Tilemap component shows: its session copy, else its installed asset's. */
export function componentTilemap(
  component: ActorComponent,
  assetGuid: string | null | undefined,
  installed: ReadonlyMap<string, TilemapPayload>,
): TilemapPayload | undefined {
  return tilemapCellsCopy(component, assetGuid) ?? (assetGuid ? installed.get(assetGuid) : undefined);
}

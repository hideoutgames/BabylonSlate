import type { TilemapPayload } from "@haptic/assets";
import type { ActorComponent } from "@haptic/object-model";

/**
 * Set Tile's per-actor cells: a Tilemap component's own copy of its map for the session, made from the installed asset
 * at its first write. It lives with the component, so another actor drawing the same asset keeps the authored cells,
 * a destroyed actor (Stop, a Scene streamed out) takes its copy with it, and an actor made again (Play again, the Scene
 * streamed back in) starts from the authored cells. Never written to the asset, the Scene or a Save Game.
 */
const copies = new WeakMap<ActorComponent, TilemapPayload>();

/** The component's session copy, when Set Tile has written one. */
export function tilemapCellsCopy(component: ActorComponent): TilemapPayload | undefined {
  return copies.get(component);
}

export function setTilemapCellsCopy(component: ActorComponent, map: TilemapPayload): void {
  copies.set(component, map);
}

/** The cells a Tilemap component shows: its session copy, else its installed asset's. */
export function componentTilemap(
  component: ActorComponent,
  assetGuid: string | null | undefined,
  installed: ReadonlyMap<string, TilemapPayload>,
): TilemapPayload | undefined {
  return copies.get(component) ?? (assetGuid ? installed.get(assetGuid) : undefined);
}

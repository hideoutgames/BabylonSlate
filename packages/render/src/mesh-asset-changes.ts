/**
 * What an asset install changed for the editor's visuals: `EditorSceneSync` rebuilds the actors that draw a changed asset
 * and keeps every other actor's meshes.
 */
import { isUIControl2DClass, type SerializedActor } from "@haptic/core";
import type { MeshAssetContext, MeshAssetKeys } from "./mesh-assets";

export interface MeshAssetChange {
  /** The units every Sprite and Tilemap converts its pixels with changed. */
  units: boolean;
  /** What a 2D text without a Font of its own draws with changed. */
  defaultFont: boolean;
  /** The assets whose content changed, came or went, and the installed ones that draw one of them. */
  guids: ReadonlySet<string>;
}

/** The change from the installed keys `before` to `after`, which are `assets`'; null when they are equal. */
export function changedMeshAssets(before: MeshAssetKeys, after: MeshAssetKeys, assets: MeshAssetContext | undefined): MeshAssetChange | null {
  const guids = new Set<string>();
  for (const [guid, key] of after.assets) if (before.assets.get(guid) !== key) guids.add(guid);
  for (const guid of before.assets.keys()) if (!after.assets.has(guid)) guids.add(guid);
  const units = before.units !== after.units;
  const defaultFont = before.defaultFont !== after.defaultFont || guids.has(assets?.fontDefaultGuid ?? "");
  if (guids.size === 0 && !units && !defaultFont) return null;
  // A Texture's Sprites, Sprite Animations and Tilesets, then those Tilesets' Tilemaps.
  const add = <T>(payloads: ReadonlyMap<string, T> | undefined, draws: (payload: T) => boolean) => {
    for (const [guid, payload] of payloads ?? []) if (!guids.has(guid) && draws(payload)) guids.add(guid);
  };
  const changed = (guid: string | null | undefined) => typeof guid === "string" && guids.has(guid);
  add(assets?.spritePayloads, (sprite) => changed(sprite.textureGuid));
  add(assets?.spriteAnimations, (animation) => changed(animation.sheet.textureGuid) || animation.frames.some((frame) => changed(frame.textureGuid)));
  add(assets?.tilesets, (tileset) => changed(tileset.textureGuid));
  add(assets?.tilemaps, (tilemap) => tilemap.tilesets.some((tileset) => changed(tileset.guid)));
  return { units, defaultFont, guids };
}

/** Whether `actor`'s visual is built from what changed: a component names a changed asset, or draws with the units or the font. */
export function drawsChangedAsset(actor: SerializedActor, change: MeshAssetChange): boolean {
  return (change.defaultFont && draws2DText(actor)) || actor.components.some(({ classId, properties }) =>
    (change.units && (classId === "SpriteComponent" || classId === "TilemapComponent")) || namesAny(properties, change.guids));
}

/** Whether `actor` draws glyphs, a UI control's labels included. */
export function draws2DText(actor: SerializedActor): boolean {
  return actor.components.some(({ classId }) => classId === "2DTextComponent" || classId === "2DRichTextComponent" || isUIControl2DClass(classId));
}

/** Whether a property names one of `guids`, whole or inside a longer value (a texture-backed Sprite, a Rich Text image). */
function namesAny(value: unknown, guids: ReadonlySet<string>): boolean {
  if (typeof value === "string") {
    if (guids.has(value)) return true;
    for (const guid of guids) if (value.length > guid.length && value.includes(guid)) return true;
    return false;
  }
  if (typeof value !== "object" || value === null) return false;
  return (Array.isArray(value) ? value : Object.values(value)).some((entry) => namesAny(entry, guids));
}

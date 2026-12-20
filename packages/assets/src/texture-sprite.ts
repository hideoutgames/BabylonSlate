import { resolvePixelsPerUnit } from "@haptic/core";
import { createDefaultSpritePayload, type SpritePayload } from "./sprite-payload";

/**
 * Texture-backed sprites: the Sprite value Convert to Sprite returns for a Texture. It names no asset; every
 * Sprite lookup (`resolveSpritePayload`) turns it into the Sprite that Create Sprite would make from the Texture.
 * The prefix holds a colon, which no asset guid does, so it never names a real asset; it is not `engine:`, which
 * names built-in content that is never loaded.
 */
export const TEXTURE_SPRITE_ID_PREFIX = "texture-sprite:";

/** The Sprite value showing `textureGuid` whole; an empty Texture gives the empty Sprite value. */
export function textureSpriteId(textureGuid: string | null | undefined): string {
  const guid = typeof textureGuid === "string" ? textureGuid.trim() : "";
  if (!guid) return "";
  // Converting a converted value keeps it: the Texture is what it names.
  return guid.startsWith(TEXTURE_SPRITE_ID_PREFIX) ? guid : `${TEXTURE_SPRITE_ID_PREFIX}${guid}`;
}

/** The Texture a texture-backed Sprite value shows; null for a Sprite asset guid or anything else. */
export function textureGuidOfSpriteId(id: unknown): string | null {
  if (typeof id !== "string" || !id.startsWith(TEXTURE_SPRITE_ID_PREFIX)) return null;
  const guid = id.slice(TEXTURE_SPRITE_ID_PREFIX.length);
  return guid.length > 0 ? guid : null;
}

/**
 * The asset a Sprite value needs loaded: the Texture for a texture-backed value, else the value itself (a Sprite
 * asset guid). Loaders and dependency walks read this, never the texture-backed id.
 */
export function spriteValueAssetGuid(id: string): string {
  return textureGuidOfSpriteId(id) ?? id;
}

/** Where a Sprite value resolves: stored Sprites, Texture pixel sizes and the project's Pixels per Unit. */
export interface SpritePayloadSources {
  spritePayloads?: ReadonlyMap<string, SpritePayload>;
  /** The Texture's pixel size; unknown leaves the quad at `DEFAULT_SPRITE_PIXEL_SIZE`. */
  textureSize?: (textureGuid: string) => { width: number; height: number } | null | undefined;
  /** The project's Pixels per Unit, which Create Sprite gives a new Sprite. */
  pixelsPerUnit?: number;
}

const MAX_CACHED_TEXTURE_SPRITES = 4096;
const textureSprites = new Map<string, SpritePayload>();

/**
 * The Sprite Create Sprite makes from `textureGuid`: the whole image, centred pivot, one full-image Physics And
 * Light box, the project's Pixels per Unit, sized from the Texture. Memoised per Texture, size and Pixels per
 * Unit, so per-frame lookups return the same object and allocate nothing; callers never mutate it.
 */
export function textureSpritePayload(
  textureGuid: string,
  size: { width: number; height: number } | null | undefined,
  pixelsPerUnit?: number,
): SpritePayload {
  const ppu = resolvePixelsPerUnit(pixelsPerUnit);
  const width = size && size.width > 0 ? size.width : undefined;
  const height = size && size.height > 0 ? size.height : undefined;
  const key = `${textureGuid}\u0000${width ?? ""}\u0000${height ?? ""}\u0000${ppu}`;
  let payload = textureSprites.get(key);
  if (!payload) {
    payload = { ...createDefaultSpritePayload(ppu), textureGuid };
    if (width !== undefined) payload.width = width;
    if (height !== undefined) payload.height = height;
    if (textureSprites.size >= MAX_CACHED_TEXTURE_SPRITES) textureSprites.clear();
    textureSprites.set(key, payload);
  }
  return payload;
}

/**
 * The Sprite a Sprite value shows: the stored Sprite for a Sprite asset guid, or for a texture-backed value
 * (`textureSpriteId`) the Sprite Create Sprite would make from its Texture. Every Sprite lookup goes through here.
 */
export function resolveSpritePayload(guid: unknown, sources: SpritePayloadSources | undefined): SpritePayload | undefined {
  if (typeof guid !== "string" || guid.length === 0) return undefined;
  const textureGuid = textureGuidOfSpriteId(guid);
  if (textureGuid === null) return sources?.spritePayloads?.get(guid);
  return textureSpritePayload(textureGuid, sources?.textureSize?.(textureGuid), sources?.pixelsPerUnit);
}

import { DEFAULT_PIXELS_PER_UNIT, resolvePixelsPerUnit } from "@haptic/core";
import { assetSourceHeader } from "./installed-asset";
import { sniffSourceImageSize } from "./image-size";
import { defaultSpriteCollision2D, parseCollision2D, type Collision2D } from "./collision-2d";

export const DEFAULT_SPRITE_PIVOT = { x: 0.5, y: 0.5 } as const;

/**
 * One image: a Texture shown whole, its pivot and its collision box. Moving
 * images are Sprite Animation assets.
 */
export interface SpritePayload {
  textureGuid: string | null;
  pixelsPerUnit: number;
  /** Normalized point of the image on the actor origin; v grows downward. */
  pivot: { x: number; y: number };
  /** Collision shapes over the image (`collision-2d.ts`); the default is one box over the whole image. */
  collision: Collision2D;
  /**
   * Pixel size of the Texture. Never authored: loaders fill it from the
   * Texture (`applyTexturePixelSizeToSprite`), and it sizes the quad.
   */
  width?: number;
  height?: number;
}

/** Quad size, in pixels, for a Sprite whose Texture size is not known yet. */
export const DEFAULT_SPRITE_PIXEL_SIZE = 100;

/** A new Sprite, drawn at the project's Pixels per Unit (`twoD.pixelsPerUnit`). */
export function createDefaultSpritePayload(pixelsPerUnit: number = DEFAULT_PIXELS_PER_UNIT): SpritePayload {
  return {
    textureGuid: null,
    pixelsPerUnit: resolvePixelsPerUnit(pixelsPerUnit),
    pivot: { x: DEFAULT_SPRITE_PIVOT.x, y: DEFAULT_SPRITE_PIVOT.y },
    collision: defaultSpriteCollision2D(),
  };
}

function positiveFinite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

/** Parse a stored Sprite; missing or invalid fields take their defaults. */
export function parseSpritePayload(value: unknown): SpritePayload {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const sprite: SpritePayload = {
    textureGuid: typeof source.textureGuid === "string" && source.textureGuid.length > 0 ? source.textureGuid : null,
    pixelsPerUnit: resolvePixelsPerUnit(source.pixelsPerUnit),
    pivot: parseSpritePivot(source.pivot),
    collision: parseSpriteCollision2D(source.collision),
  };
  const width = positiveFinite(source.width);
  const height = positiveFinite(source.height);
  if (width !== undefined) sprite.width = width;
  if (height !== undefined) sprite.height = height;
  return sprite;
}

/** World size of a Sprite's quad: its Texture's pixels over Pixels per Unit. */
export function spriteWorldSize(sprite: Pick<SpritePayload, "pixelsPerUnit" | "width" | "height">): { width: number; height: number } {
  const ppu = resolvePixelsPerUnit(sprite.pixelsPerUnit);
  return {
    width: (sprite.width ?? DEFAULT_SPRITE_PIXEL_SIZE) / ppu,
    height: (sprite.height ?? DEFAULT_SPRITE_PIXEL_SIZE) / ppu,
  };
}

/** Size a Sprite from its Texture; an unknown Texture size leaves it as it is. */
export function applyTexturePixelSizeToSprite(
  sprite: SpritePayload,
  sizeForGuid: (guid: string) => { width: number; height: number } | null | undefined,
): SpritePayload {
  const size = sprite.textureGuid ? sizeForGuid(sprite.textureGuid) : null;
  if (!size || (sprite.width === size.width && sprite.height === size.height)) return sprite;
  return { ...sprite, width: size.width, height: size.height };
}

/** Texture sizes by guid: the known ones, else read from the source bytes (PNG, JPEG, WebP, GIF), once per Texture. */
export function texturePixelSizeLookup(
  textureSizes: ReadonlyMap<string, { width: number; height: number }>,
  textureBytes: ReadonlyMap<string, Uint8Array | Blob>,
): (guid: string) => { width: number; height: number } | null {
  const cache = new Map<string, { width: number; height: number } | null>();
  return (guid) => {
    const known = textureSizes.get(guid) ?? cache.get(guid);
    if (known !== undefined) return known;
    const source = textureBytes.get(guid);
    const header = source ? assetSourceHeader(source) : undefined;
    const size = header ? sniffSourceImageSize(header) : null;
    cache.set(guid, size);
    return size;
  };
}

/** Fill missing Sprite pixel sizes from Texture source bytes (PNG, JPEG, WebP, GIF). */
export function hydrateSpritePixelSizes(
  sprites: ReadonlyMap<string, SpritePayload>,
  textureBytes: ReadonlyMap<string, Uint8Array | Blob>,
): Map<string, SpritePayload> {
  const next = new Map<string, SpritePayload>();
  for (const [guid, sprite] of sprites) {
    next.set(guid, applyTexturePixelSizeToSprite(sprite, (textureGuid) => {
      const source = textureBytes.get(textureGuid);
      const header = source ? assetSourceHeader(source) : undefined;
      return header ? sniffSourceImageSize(header) : null;
    }));
  }
  return next;
}

function clampUnit(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

/** A stored collision list; absent is the default full-image box, an empty list no collision. */
export function parseSpriteCollision2D(value: unknown): Collision2D {
  return Array.isArray(value) ? parseCollision2D(value) : defaultSpriteCollision2D();
}

export function parseSpritePivot(value: unknown): { x: number; y: number } {
  if (!value || typeof value !== "object") {
    return { x: DEFAULT_SPRITE_PIVOT.x, y: DEFAULT_SPRITE_PIVOT.y };
  }
  const source = value as Record<string, unknown>;
  return {
    x: clampUnit(
      typeof source.x === "number" ? source.x : DEFAULT_SPRITE_PIVOT.x,
      DEFAULT_SPRITE_PIVOT.x,
    ),
    y: clampUnit(
      typeof source.y === "number" ? source.y : DEFAULT_SPRITE_PIVOT.y,
      DEFAULT_SPRITE_PIVOT.y,
    ),
  };
}

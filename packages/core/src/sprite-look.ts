import { parseOverlayVisualStyle } from "./overlay-visual-style";

/**
 * A Sprite component's Tint, Flip X and Flip Y (`tint`, `flipX`, `flipY`): how its image draws, never its size,
 * collider or children. Tint multiplies the image's colour and alpha (`[r, g, b, a]`, white leaves it as it is); a flip
 * mirrors the image about the Sprite's pivot, as an Animation Graph's Flip Frame does, and combines with it.
 */
export type SpriteLook = { tint: [number, number, number, number]; flipX: boolean; flipY: boolean };

/** The component properties a Sprite's look reads. */
export const SPRITE_LOOK_KEYS: readonly string[] = ["tint", "flipX", "flipY"];

export const DEFAULT_SPRITE_TINT: readonly [number, number, number, number] = [1, 1, 1, 1];

/** A Sprite component's look from its properties: Tint as a 2D element's (channels at least 0, alpha 0 to 1), flips `true` only. */
export function parseSpriteLook(properties: unknown): SpriteLook {
  const source = properties && typeof properties === "object" ? properties as Record<string, unknown> : {};
  return {
    tint: parseOverlayVisualStyle({ tint: source.tint }).tint,
    flipX: source.flipX === true,
    flipY: source.flipY === true,
  };
}

/** White and unflipped: the Sprite draws exactly as without a look. */
export function isDefaultSpriteLook(look: SpriteLook): boolean {
  const [r, g, b, a] = look.tint;
  return !look.flipX && !look.flipY && r === 1 && g === 1 && b === 1 && a === 1;
}

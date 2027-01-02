import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";

const tables = new WeakSet<BaseTexture>();

/**
 * Marks a texture of numbers to interpolate, not a picture seen at a slope: it is read without anisotropy at every
 * quality level, whether the level is applied before the texture is made or after.
 */
export function markTableTexture(texture: BaseTexture): void {
  tables.add(texture);
  texture.anisotropicFilteringLevel = 1;
}

export const isTableTexture = (texture: BaseTexture): boolean => tables.has(texture);

/**
 * The engine's length unit. One world unit is one centimetre in 3D, one pixel of 2D world content at the default
 * Pixels Per Unit, and one design pixel in Scene Layers. Defaults that describe real-world lengths, speeds or
 * accelerations are written in metres and converted with `UNITS_PER_METRE`, so their physical meaning stays legible.
 */

/** World units in one metre: one unit is one centimetre. */
export const UNITS_PER_METRE = 100;

/** Earth's standard gravity in world units per second squared (9.81 m/s²). */
export const STANDARD_GRAVITY = 9.81 * UNITS_PER_METRE;

/** Default gravity of a Scene, a Scene Layer and a physics world, in world units per second squared. */
export const DEFAULT_GRAVITY: readonly [number, number, number] = [0, -STANDARD_GRAVITY, 0];

/** A fresh copy of `DEFAULT_GRAVITY` for documents and settings that own their gravity. */
export function defaultGravity(): [number, number, number] {
  return [DEFAULT_GRAVITY[0], DEFAULT_GRAVITY[1], DEFAULT_GRAVITY[2]];
}

/**
 * The default 2D Pixels Per Unit: Sprite and Tilemap texels per world unit. At 1 a texel is one unit, as in Scene
 * Layers, so 2D world content and layers share a scale.
 */
export const DEFAULT_PIXELS_PER_UNIT = 1;

/** An authored Pixels Per Unit, or `DEFAULT_PIXELS_PER_UNIT` when it is missing, not finite or not positive. */
export function resolvePixelsPerUnit(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : DEFAULT_PIXELS_PER_UNIT;
}

/** Metres to world units. */
export function metres(value: number): number {
  return value * UNITS_PER_METRE;
}

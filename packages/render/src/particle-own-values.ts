import type { Particle } from "@babylonjs/core/Particles/particle";

/**
 * What nodes gave this one particle for its whole life, by key. It is kept in Babylon's `metadata`, the one open field
 * that stays with a particle: when another particle dies, `recycleParticle` copies the last live one into the dead
 * one's object and hands `metadata` over with it, and every birth from the stock starts without any. `_properties` and
 * maps keyed by the object do neither.
 */
export function particleOwnValues(particle: Particle): Map<unknown, unknown> {
  return (particle.metadata as Map<unknown, unknown> | null) ?? (particle.metadata = new Map<unknown, unknown>());
}

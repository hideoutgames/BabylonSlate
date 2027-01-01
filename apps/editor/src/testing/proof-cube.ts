import type { Engine } from "@babylonjs/core/Engines/engine";
import { acquireMaterialTexture, materialTextureSampling, resourceCacheForEngine } from "@haptic/render";
import { buildFloatDdsCubeFixture } from "@haptic/test-kit/environment-fixtures";

/** The guid a proof's Cube Texture Sample names. */
export const PROOF_CUBE = "cube";

/**
 * A cube Texture of 8 by 8 texels a face, loaded as a Material loads one: the red of a face is its number from 1 (+X, -X,
 * +Y, -Y, +Z, -Z), and the green its mip level.
 */
export function acquireProofCube(engine: Engine) {
  const bytes = buildFloatDdsCubeFixture({ size: 8, color: (face, level) => [face + 1, level, 0.25, 0.5] });
  return acquireMaterialTexture(resourceCacheForEngine(engine), PROOF_CUBE, engine, bytes, materialTextureSampling("cube"))!;
}

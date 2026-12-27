import { Constants } from "@babylonjs/core/Engines/constants";
import type { EngineCapabilities } from "@babylonjs/core/Engines/engineCapabilities";

type DepthCapabilities = Pick<EngineCapabilities, "textureFloatRender" | "textureHalfFloatRender" | "blendFloat">;

/** The farthest view depth (world units) a geometry pass clears to: a half float holds none past 65504. */
export const GEOMETRY_VIEW_DEPTH_FAR = 65000;

/**
 * Texture type for a geometry pass's view-depth attachment. Transparent meshes
 * draw into the geometry targets with blending on, and blending into a 32-bit
 * float target needs EXT_float_blend.
 * iPads lack it, so every such draw failed; half float always blends.
 */
export function geometryDepthTextureType(
  caps: DepthCapabilities,
): number | undefined {
  if (caps.textureFloatRender && (caps.blendFloat || !caps.textureHalfFloatRender)) return Constants.TEXTURETYPE_FLOAT;
  return caps.textureHalfFloatRender ? Constants.TEXTURETYPE_HALF_FLOAT : undefined;
}

/**
 * GLSL for the view depth `z` as a surface writes it to a geometry pass. A half-float target stores a depth past 65504 as
 * infinity, and the difference of two infinities, which every depth-aware blur and upsample takes, is NaN: there it ends
 * at the far value the pass clears to. A 32-bit target keeps the depth as it is.
 */
export function geometryViewDepthGlsl(caps: DepthCapabilities, z: string): string {
  const far = GEOMETRY_VIEW_DEPTH_FAR.toFixed(1);
  return geometryDepthTextureType(caps) === Constants.TEXTURETYPE_HALF_FLOAT ? `clamp(${z}, -${far}, ${far})` : z;
}

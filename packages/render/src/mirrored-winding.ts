import type { Material } from "@babylonjs/core/Materials/material";

/**
 * Keeps a Material that culls no faces drawing a mirrored mesh (a negative scale) with its winding turned round. Babylon
 * leaves the winding of the last draw for such a Material unless it says it lights both sides, which a NodeMaterial
 * never does; `gl_FrontFacing` would then be false on the outside of the mesh, and its normals would be flipped inward.
 */
export function trackMirroredWinding(material: Material): void {
  (material as Material & { _twoSidedLighting?: boolean })._twoSidedLighting = true;
}

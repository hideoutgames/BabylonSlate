import type { Material } from "@babylonjs/core/Materials/material";

/**
 * Lets a two-sided `material`'s shader tell a mirrored mesh's front from its back. Babylon 9.40 works out which way a
 * mesh's triangles wind, from its world matrix among others, only for a Material that culls back faces or says it lights
 * both sides (`Mesh._getDrawSideOrientation`), which a Node Material never does: otherwise the last draw's answer stands,
 * and a two-sided surface scaled by a negative number is lit from behind.
 */
export function tellFrontFromBack(material: Material): void {
  Object.defineProperty(material, "_twoSidedLighting", { get: () => !material.backFaceCulling, configurable: true });
}

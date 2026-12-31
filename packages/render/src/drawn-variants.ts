import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { isInstanceSource } from "./instance-source";

/**
 * The Material variants Babylon draws `mesh` with, so a compile builds exactly those and no others. Babylon 9 draws a
 * mesh with thin instances only instanced (`hasThinInstances` forces hardware instancing); a mesh with instances draws
 * plain until one of them has shown, and instanced from then on, alone or once they are all gone too (the Babylon
 * patch's `hasInstances`). A source that only draws its instances (`markInstanceSource`) draws instanced
 * only, its instances or none. A leaf module: the warm-up and instance preparation both import it, and neither may
 * import the other.
 */
export function drawnMaterialVariants(mesh: Mesh): { plain: boolean; instanced: boolean } {
  if (isInstanceSource(mesh)) return { plain: false, instanced: true };
  return { plain: !mesh.hasThinInstances, instanced: mesh.hasThinInstances || mesh.hasInstances };
}

import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { markSceneSortingChanged } from "./sprite-batch-handle";

/**
 * Meshes at the same depth draw in the order they were built: opaque ones by `uniqueId`, blended ones by their place in
 * `scene.meshes`. These two functions give kept meshes the place that building them again would, without the disposals
 * and construction: `renewBuildOrder` at the point where each would be built, then `sortBuiltSince` once.
 */

/**
 * Gives `meshes` new unique ids, in the order they were built. The ids are never ones another mesh had, so nothing kept
 * by id (a Material's mesh map, the previous world matrices of the velocity pass) mistakes one mesh for another.
 */
export function renewBuildOrder(meshes: AbstractMesh[]): void {
  if (meshes.length > 1) meshes.sort((a, b) => a.uniqueId - b.uniqueId);
  for (const mesh of meshes) {
    const users = mesh.material?.meshMap;
    // An instance reads its source's Material, whose map holds the source alone.
    const mapped = !!users && users[mesh.uniqueId] === mesh;
    if (mapped) delete users[mesh.uniqueId];
    mesh.uniqueId = mesh.getScene().getUniqueId();
    if (mapped) users[mesh.uniqueId] = mesh;
  }
}

/**
 * Moves every mesh numbered after `since` (`scene.getUniqueId()` taken earlier) to the end of `scene.meshes`, by
 * `uniqueId`; the others keep their order.
 */
export function sortBuiltSince(scene: Scene, since: number): void {
  const meshes = scene.meshes;
  const built: AbstractMesh[] = [];
  let kept = 0;
  for (let index = 0; index < meshes.length; index++) {
    const mesh = meshes[index]!;
    if (mesh.uniqueId > since) built.push(mesh);
    else meshes[kept++] = mesh;
  }
  built.sort((a, b) => a.uniqueId - b.uniqueId);
  for (const mesh of built) meshes[kept++] = mesh;
  markSceneSortingChanged(scene);
}

import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import { PickingInfo } from "@babylonjs/core/Collisions/pickingInfo";
import { EDITOR_ACTOR_MESH_PREFIX } from "./scene-loader";
import { gpuPickMesh } from "./gpu-object-id-picker";
import { isRevealPending } from "./reveal-pending";
import { isColliderVisualTree } from "./collider-visual";
import { isEditorHelperMesh } from "./helper-mesh";
import { isSkyboxMesh } from "./skybox";

/** Visible world geometry, pickable or not: no editor helpers, sky, lines or collider visuals. */
export function isWorldSurface(mesh: AbstractMesh): boolean {
  return (
    mesh.isEnabled() &&
    mesh.isVisible &&
    mesh.visibility > 0 &&
    !(mesh instanceof LinesMesh) &&
    mesh.getTotalVertices() > 0 &&
    !mesh.infiniteDistance &&
    !isSkyboxMesh(mesh) &&
    !isEditorHelperMesh(mesh) &&
    !isColliderVisualTree(mesh)
  );
}

/** Resolve an imported part through its named actor ancestor. */
export function actorMeshName(mesh: { name: string; parent: unknown }): string {
  let node: { name: string; parent: unknown } | null = mesh;
  while (node) {
    if (
      /^actor-\d+$/.test(node.name) ||
      node.name.startsWith(EDITOR_ACTOR_MESH_PREFIX)
    ) {
      return node.name;
    }
    node = (node.parent as { name: string; parent: unknown } | null) ?? null;
  }
  return mesh.name;
}

/**
 * Explicit tap pick — used because skipPointerMovePicking is true (no hover).
 * Returns the mesh name / actor slot id when the pick hits an actor-* mesh.
 * `eligible` widens what a tap may hit beyond the pickable meshes.
 */
export function pickAtCanvas(
  scene: Scene,
  canvasX: number,
  canvasY: number,
  eligible: (mesh: AbstractMesh) => boolean = (mesh) => mesh.isPickable,
): { meshName: string; slotId: number | null; hit: PickingInfo } | null {
  scene.updateTransformMatrix();
  const camera = scene.activeCamera;
  if (camera) {
    for (const mesh of scene.meshes) {
      if (mesh.isWorldMatrixCameraDependent()) {
        mesh.computeWorldMatrix(true, camera);
      }
    }
  }
  // Babylon's default predicate, without a mesh a world view does not draw yet.
  const pick = scene.pick(canvasX, canvasY, (mesh) =>
    eligible(mesh) && mesh.isVisible && mesh.isReady() && mesh.isEnabled() && !isRevealPending(mesh), false);
  if (!pick?.hit || !pick.pickedMesh) {
    return null;
  }
  const meshName = actorMeshName(pick.pickedMesh);
  return {
    meshName,
    slotId: actorMeshSlot(meshName),
    hit: pick,
  };
}

/**
 * Tap pick of the editor viewport and Simulation Edit: GPU object-ID pass
 * (matches deformed geometry), falling back to the CPU ray when the GPU pass is
 * unavailable or not ready. `eligible` as `pickAtCanvas` takes it.
 */
export async function pickActorMeshName(
  scene: Scene,
  canvasX: number,
  canvasY: number,
  eligible?: (mesh: AbstractMesh) => boolean,
): Promise<string | null> {
  const mesh = await gpuPickMesh(scene, canvasX, canvasY, eligible);
  if (mesh !== undefined) return mesh ? actorMeshName(mesh) : null;
  // The view closed while the pass waited.
  if (scene.isDisposed) return null;
  return pickAtCanvas(scene, canvasX, canvasY, eligible)?.meshName ?? null;
}

/** The slot of a Play actor's mesh name (`actor-<slot>`), or null for any other mesh. */
export function actorMeshSlot(meshName: string | null): number | null {
  const match = meshName === null ? null : /^actor-(\d+)$/.exec(meshName);
  return match ? Number(match[1]) : null;
}

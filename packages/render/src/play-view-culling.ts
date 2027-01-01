import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { followPose, followsPose } from "./pose-bounds";
import { isSkyboxMesh } from "./skybox";
import { ObjectTable } from "./object-table";

/**
 * View culling for Play's world Scene. Babylon's Intermediate performance priority (Play's) marks every mesh it
 * constructs `alwaysSelectAsActiveMesh`, so the camera's cull would submit every enabled, visible mesh each frame,
 * behind the camera included. Play clears that mark on the meshes whose bounds the cull can trust, once each, before
 * the next cull (`settlePlayViewCulling`, from the forward graph's cull task): Babylon sets it after the mesh is
 * announced, and the engine's own always-drawn meshes (`drawWhateverTheView`) set it after construction too.
 *
 * Kept always drawn: those the engine marks (particle emitters, whose particles draw while the emitter is off screen;
 * debug overlays), meshes without geometry (they draw nothing), skyboxes and infinite-distance meshes, meshes whose
 * vertices a pose moves and no bounds follow (morph targets, baked vertex animation, and a skinned mesh whose bounds
 * cannot follow its skeleton: `pose-bounds.ts`) and thin instances whose bounds hold the source mesh alone (Babylon's,
 * unless refreshed); a regular instance as its source.
 *
 * Culled like any mesh, as the editor's view culls them: those whose bounds are made to hold what their vertex stage
 * does. A Material's padded bounds (`applyMaterialBounds`), a lattice's cage (`setMaterialBoundsExpansion`), water's
 * wave reach (`updateDynamicMaterialBounds`) and foliage cells, whose bounds hold every instance
 * (`markBoundsHoldInstances`).
 */

const alwaysDrawn = new WeakSet<AbstractMesh>();
const instanceBounds = new WeakSet<AbstractMesh>();

/** Marks `mesh` drawn whatever the camera's view, in every Scene (the culling below never clears it). */
export function drawWhateverTheView(mesh: AbstractMesh): void {
  alwaysDrawn.add(mesh);
  mesh.alwaysSelectAsActiveMesh = true;
}

/**
 * Marks a mesh whose bounds were refreshed to hold every one of its thin instances
 * (`thinInstanceRefreshBoundingInfo`), which change no more: the cull can trust them.
 */
export function markBoundsHoldInstances(mesh: AbstractMesh): void {
  instanceBounds.add(mesh);
}

/**
 * Whether a pose moves `mesh`'s vertices on the GPU with no bounds to follow it: morph targets, baked vertex
 * animation, and skinning unless the mesh's bounds follow its skeleton (`followsPose`); a regular instance as its
 * source. Its bounds hold the vertices as authored, which even a rest pose can put elsewhere, so no view may cull it
 * by them (`cullSceneByWhatShows`).
 */
export function posedBeyondBounds(mesh: AbstractMesh): boolean {
  const source = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh;
  if (!(source instanceof Mesh) || !(source.skeleton || source.morphTargetManager || source.bakedVertexAnimationManager)) return false;
  return !followsPose(source);
}

/**
 * Whether the cull must draw `mesh` whatever the view. A regular instance is culled by its own bounds (its source's
 * geometry through its world matrix) unless its source's vertices can leave them.
 */
export function keepsDrawingOutsideView(mesh: AbstractMesh): boolean {
  if (alwaysDrawn.has(mesh) || mesh.infiniteDistance || isSkyboxMesh(mesh)) return true;
  const source = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh;
  if (!(source instanceof Mesh) || source.getTotalVertices() === 0) return true;
  if (source.hasThinInstances && !instanceBounds.has(source)) return true;
  return posedBeyondBounds(source);
}

/**
 * Per culled Scene, the meshes already settled (each is settled once), and what its list was when last walked: its
 * length and last mesh, and how many removals the Scene had announced. Babylon appends a mesh to `scene.meshes`
 * (`addMesh`) and takes one out only in `removeMesh`, which announces it at once (`onMeshRemovedObservable`), so a mesh
 * added since the last walk changes the length, or is the last mesh, or shares the interval with an announced removal.
 */
type Culling = { removed: number; walked: { length: number; last: AbstractMesh | undefined; removed: number } | null };
const cullings = new WeakMap<Scene, Culling>();
/** The culling that settled each mesh: a mesh has one Scene. */
const settledBy = new ObjectTable<AbstractMesh, Culling>();

/**
 * Whether `mesh` is marked drawn whatever the view on purpose. In a Scene Play culls, Babylon's mark alone says
 * nothing: every mesh carries it until the next cull settles it, and one without geometry keeps it.
 */
export function drawnWhateverTheViewOnPurpose(mesh: AbstractMesh): boolean {
  if (!mesh.alwaysSelectAsActiveMesh) return false;
  return !cullings.has(mesh.getScene()) || alwaysDrawn.has(mesh) || posedBeyondBounds(mesh);
}

/** Culls `scene`'s meshes by view from its next cull on; returns the release. */
export function installPlayViewCulling(scene: Scene): () => void {
  const culling: Culling = { removed: 0, walked: null };
  cullings.set(scene, culling);
  const removals = scene.onMeshRemovedObservable.add(() => { culling.removed++; });
  return () => {
    scene.onMeshRemovedObservable.remove(removals);
    if (cullings.get(scene) === culling) cullings.delete(scene);
  };
}

/**
 * Clears Intermediate's always-drawn mark on `scene`'s meshes not settled yet; a no-op elsewhere. Babylon announces
 * new meshes only on a later task, so this walks the Scene's list, as the cull does after it, but only when the list
 * can hold a mesh added since the last walk (`Culling`): a steady frame reads three values instead.
 */
export function settlePlayViewCulling(scene: Scene): void {
  const culling = cullings.get(scene);
  if (!culling) return;
  const meshes = scene.meshes;
  const walked = culling.walked;
  if (walked && walked.length === meshes.length && walked.last === meshes.at(-1) && walked.removed === culling.removed) return;
  culling.walked = { length: meshes.length, last: meshes.at(-1), removed: culling.removed };
  for (const mesh of meshes) {
    if (settledBy.get(mesh) === culling) continue;
    settledBy.set(mesh, culling);
    // A skinned mesh's bounds follow its skeleton from here on, where they can: the cull may then trust them.
    followPose(mesh);
    if (mesh.alwaysSelectAsActiveMesh && !keepsDrawingOutsideView(mesh)) mesh.alwaysSelectAsActiveMesh = false;
  }
}

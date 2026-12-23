import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Observable } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";

/** Runs `run` at each notice of the Engine's `observable`, until `scene` is disposed or the returned release. */
function whileSceneLives(scene: Scene, observable: Observable<AbstractEngine>, run: () => void): () => void {
  const observer = observable.add(run);
  const disposed = scene.onDisposeObservable.addOnce(() => { observable.remove(observer); });
  return () => {
    observable.remove(observer);
    scene.onDisposeObservable.remove(disposed);
  };
}

/**
 * Runs `lost` each time `scene`'s graphics context is lost, until the Scene is disposed or the returned release: what is
 * let go here Babylon does not build again in the restored context.
 */
export function onContextLost(scene: Scene, lost: () => void): () => void {
  return whileSceneLives(scene, scene.getEngine().onContextLostObservable, lost);
}

/**
 * Runs `restored` after each restore of `scene`'s lost graphics context, until the Scene is disposed or the returned
 * release. A restored context holds nothing: Babylon builds again its programs, the textures that kept a source and the
 * buffers of what the Scene lists, and nothing else. An owner of anything else draws or uploads it again from here:
 * a render target drawn once and kept, a buffer of no listed mesh, a buffer written in part.
 */
export function onContextRestored(scene: Scene, restored: () => void): () => void {
  return whileSceneLives(scene, scene.getEngine().onContextRestoredObservable, restored);
}

/**
 * Builds the buffers of `mesh`, which its Scene does not list, again from the data they were last given: for a restored
 * context, where Babylon does this for the meshes and geometries a Scene lists. Every buffer must have been written whole.
 */
export function rebuildUnlistedMesh(mesh: Mesh): void {
  mesh.geometry?._rebuild();
  mesh._rebuild();
}

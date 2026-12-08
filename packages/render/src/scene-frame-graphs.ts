import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { Scene } from "@babylonjs/core/scene";

/**
 * Frame graphs the renderer owns explicitly instead of leaving them to `scene.frameGraphs` (Scene.dispose must not
 * race their asynchronous builds), by Scene: the render targets they allocated are still that Scene's
 * (`internalTexturesHeldByScene`).
 */
const owned = new WeakMap<Scene, Set<FrameGraph>>();

/** Takes `graph` out of `scene.frameGraphs` and records it as `scene`'s until `releaseSceneFrameGraph`. */
export function ownSceneFrameGraph(scene: Scene, graph: FrameGraph): void {
  scene.removeFrameGraph(graph);
  let graphs = owned.get(scene);
  if (!graphs) owned.set(scene, graphs = new Set());
  graphs.add(graph);
}

/** Forgets `graph` (disposed, or disposing). */
export function releaseSceneFrameGraph(scene: Scene, graph: FrameGraph): void {
  owned.get(scene)?.delete(graph);
}

/** The graphs the renderer owns for `scene`. */
export function ownedSceneFrameGraphs(scene: Scene): ReadonlySet<FrameGraph> {
  return owned.get(scene) ?? new Set();
}

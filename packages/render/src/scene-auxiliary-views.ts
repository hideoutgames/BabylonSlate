import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";

/** The scene view that is about to draw its objects: its camera, the size it draws its world at, and what occluders hide in it. */
export type SceneViewDrawing = { camera: Camera; width: number; height: number; occluded?: ReadonlySet<AbstractMesh> };

/**
 * Auxiliary views draw inside the scene view's FrameGraph, after Babylon's per-frame evaluation (world matrices,
 * skeletons, particle steps) and the view's shadow maps, and before its own objects: High and Full Quality Render Target
 * Captures first, then, once the view has culled and so knows which are hidden, what its Portals show. One drawer per
 * Scene and kind, the latest registration winning.
 */
export type AuxiliaryViewKind = "portals" | "captures";
type Drawer = (view: SceneViewDrawing) => void;
const drawers = new WeakMap<Scene, Partial<Record<AuxiliaryViewKind, Drawer>>>();

/** Returns the release; it clears only its own registration. */
export function registerSceneAuxiliaryViews(scene: Scene, draw: Drawer, kind: AuxiliaryViewKind = "captures"): () => void {
  let registered = drawers.get(scene);
  if (!registered) drawers.set(scene, (registered = {}));
  registered[kind] = draw;
  const kinds = registered;
  return () => { if (kinds[kind] === draw) delete kinds[kind]; };
}

/** Called by the scene view's graph at each kind's point of its frame. */
export function drawSceneAuxiliaryViews(scene: Scene, kind: AuxiliaryViewKind, view: SceneViewDrawing): void {
  drawers.get(scene)?.[kind]?.(view);
}

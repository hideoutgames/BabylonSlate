import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Scene } from "@babylonjs/core/scene";

/** The scene view that is about to draw its objects: its camera and the size it draws its world at. */
export type SceneViewDrawing = { camera: Camera; width: number; height: number };

/**
 * Auxiliary views (what the Scene's Portals show, High and Full Quality Render Target Captures) draw inside the scene
 * view's FrameGraph, after Babylon's per-frame evaluation (world matrices, skeletons, particle steps) and the view's
 * shadow maps, and before its own objects. One drawer per Scene and kind, the latest registration winning; Portals first.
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

/** Called by the scene view's graph at that point of its frame. */
export function drawSceneAuxiliaryViews(scene: Scene, view: SceneViewDrawing): void {
  const registered = drawers.get(scene);
  if (!registered) return;
  registered.portals?.(view);
  registered.captures?.(view);
}

// What the editor's test hooks read from the live Engines and a viewport's Scene, and how they aim its camera.
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { EngineStore } from "@babylonjs/core/Engines/engineStore";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { syncSceneRenderTransforms } from "./render-transform";

/** How many Engines are live: one per open project. */
export function liveEngineCount(): number {
  return EngineStore.Instances.length;
}

/** Every 2D text the live Engines' Scenes hold: the renderer that draws it, its font stack and its laid-out width in pixels. */
export function drawnTexts2D(): Array<{ name: string; renderer: string; fontStack: string; width: number }> {
  return EngineStore.Instances.flatMap((engine) => engine.scenes).flatMap((scene) => scene.meshes).flatMap((mesh) => {
    const metadata = mesh.metadata as { text2d?: boolean; text2dRenderer?: string; text2dFontStack?: string; text2dLayoutWidth?: number } | null;
    return metadata?.text2d === true && !mesh.isDisposed()
      ? [{ name: mesh.name, renderer: metadata.text2dRenderer ?? "", fontStack: metadata.text2dFontStack ?? "", width: metadata.text2dLayoutWidth ?? 0 }]
      : [];
  });
}

/** Aims an orbit camera from `position` at `target`, both in world units. */
export function aimOrbitCamera(camera: ArcRotateCamera, position: readonly number[], target: readonly number[]): void {
  camera.setTarget(Vector3.FromArray(target));
  camera.setPosition(Vector3.FromArray(position));
}

/**
 * Where a mesh's centre falls in the view of its Scene's active camera, as 0-1 fractions of the view's width and height
 * (top-left origin); null without a camera. Render transforms are synced first, as the next frame does before it draws:
 * between frames a node's pivot can still be the one made for its previous scale (mid-drag, for example).
 */
export function meshViewFraction(mesh: AbstractMesh): { x: number; y: number } | null {
  const scene = mesh.getScene();
  const camera = scene.activeCamera;
  if (!camera) return null;
  syncSceneRenderTransforms(scene);
  mesh.computeWorldMatrix(true);
  const ndc = Vector3.TransformCoordinates(
    mesh.getBoundingInfo().boundingBox.centerWorld,
    camera.getViewMatrix().multiply(camera.getProjectionMatrix()),
  );
  return { x: (ndc.x + 1) / 2, y: (1 - ndc.y) / 2 };
}

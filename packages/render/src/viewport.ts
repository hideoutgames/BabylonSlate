import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";

import { DEFAULT_CAMERA_ALPHA, DEFAULT_CAMERA_BETA, DEFAULT_CAMERA_RADIUS } from "./editor-camera";
import { installEngineDefaultMaterial } from "./default-material";

/**
 * Scene-only setup, kept apart from the canvas-bound engine factory so it is
 * testable under NullEngine (engineplan section 2.3).
 */
export function setupDefaultViewport(scene: Scene): void {
  installEngineDefaultMaterial(scene);
  const camera = new ArcRotateCamera(
    "camera",
    DEFAULT_CAMERA_ALPHA,
    DEFAULT_CAMERA_BETA,
    DEFAULT_CAMERA_RADIUS,
    Vector3.Zero(),
    scene,
  );
  scene.activeCamera = camera;
}

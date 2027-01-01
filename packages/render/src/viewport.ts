import { TargetCamera } from "@babylonjs/core/Cameras/targetCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";

import { DEFAULT_EDITOR_CAMERA_ORBIT } from "@haptic/core";
import { installEngineDefaultMaterial } from "./default-material";

/**
 * Scene-only setup, kept apart from the canvas-bound engine factory so it is
 * testable under NullEngine (engineplan section 2.3).
 * Its camera looks as the editor's does before it is moved, and takes no input: a game places its own.
 */
export function setupDefaultViewport(scene: Scene): void {
  installEngineDefaultMaterial(scene);
  const { alpha, beta, radius } = DEFAULT_EDITOR_CAMERA_ORBIT;
  const position = new Vector3(Math.cos(alpha) * Math.sin(beta), Math.cos(beta), Math.sin(alpha) * Math.sin(beta)).scaleInPlace(radius);
  const camera = new TargetCamera("camera", position, scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
}

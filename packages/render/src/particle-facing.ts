import { Camera } from "@babylonjs/core/Cameras/camera";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";

/** How far behind an orthographic camera the point lies that its particles turn to: far enough that they turn alike. */
const FAR_BEHIND = 1e7;

const facing = new WeakSet<IParticleSystem>();
const eye = new Vector3();

/**
 * Y Axis and Stretched particles turn, in the vertex shader, to the point `eyePosition`, which Babylon sets to the
 * camera's world position. That is wrong for two views, so each draw of `system` corrects it. With the floating origin on
 * (Large World Rendering) the shader's positions are relative to the eye. An orthographic camera looks along one
 * direction everywhere, so its particles turn to that and not to the camera: in a Scene Layer, whose camera stands close
 * to the layer's plane, they would be seen edge-on.
 */
export function faceParticlesToView(system: IParticleSystem): void {
  if (facing.has(system)) return;
  facing.add(system);
  system.onBeforeDrawParticlesObservable.add((effect: Effect | null) => {
    const scene = system.getScene(), camera = scene?.activeCamera;
    if (!effect || !scene || !camera) return;
    const orthographic = camera.mode === Camera.ORTHOGRAPHIC_CAMERA;
    if (!orthographic && !scene.floatingOriginMode) return;
    camera.globalPosition.subtractToRef(scene.floatingOriginOffset, eye);
    if (orthographic) {
      const view = scene.getViewMatrix().m;
      eye.addInPlaceFromFloats(-view[2]! * FAR_BEHIND, -view[6]! * FAR_BEHIND, -view[10]! * FAR_BEHIND);
    }
    effect.setVector3("eyePosition", eye);
  });
}

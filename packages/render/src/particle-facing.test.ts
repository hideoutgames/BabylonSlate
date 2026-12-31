import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { faceParticlesToView } from "./particle-facing";
import { createTestEngine } from "./test-support/test-engine";

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()?.(); vi.restoreAllMocks(); });

/**
 * The way a particle at world `position` turns, as Babylon's vertex shader finds it: from `eyePosition` to the position
 * it draws, which the floating origin has moved. `eyePosition` starts as Babylon sets it, the camera's world position.
 */
function turnsTo(position: Vector3, options: { camera: Vector3; target: Vector3; orthographic?: boolean; largeWorld?: boolean }): Vector3 {
  const { engine, scene: first } = createTestEngine();
  if (options.largeWorld) vi.spyOn(engine, "getCreationOptions").mockReturnValue({ useLargeWorldRendering: true });
  const scene = new Scene(engine);
  cleanups.push(() => { scene.dispose(); first.dispose(); engine.dispose(); });
  const camera = new FreeCamera("camera", options.camera, scene);
  camera.setTarget(options.target);
  if (options.orthographic) camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  scene.activeCamera = camera;
  camera.computeWorldMatrix();
  scene.updateTransformMatrix(true);
  scene.bindEyePosition(null);
  expect(scene.floatingOriginMode).toBe(options.largeWorld === true);
  const system = new ParticleSystem("particles", 16, scene);
  faceParticlesToView(system);
  // Bound again with another Material, it is corrected once.
  faceParticlesToView(system);
  const eye = camera.globalPosition.clone();
  const setVector3 = vi.fn((name: string, value: Vector3) => { expect(name).toBe("eyePosition"); eye.copyFrom(value); });
  system.onBeforeDrawParticlesObservable.notifyObservers({ setVector3 } as unknown as Effect);
  expect(setVector3.mock.calls.length).toBeLessThanOrEqual(1);
  const drawn = options.largeWorld ? position.subtract(scene.floatingOriginOffset) : position;
  return drawn.subtract(eye).normalize();
}

describe("the way Y Axis and Stretched particles turn", () => {
  it.each([false, true])("is from a perspective camera to the particle (Large World Rendering %s)", (largeWorld) => {
    // The camera 6 km out; the particle 30 to its right, 40 ahead.
    const way = turnsTo(new Vector3(600_030, 0, 600_040), { camera: new Vector3(600_000, 0, 600_000), target: new Vector3(600_000, 0, 600_100), largeWorld });
    expect([way.x, way.y, way.z]).toEqual([expect.closeTo(0.6, 4), expect.closeTo(0, 4), expect.closeTo(0.8, 4)]);
  });

  it.each([false, true])("is an orthographic camera's own direction for every particle (Large World Rendering %s)", (largeWorld) => {
    // As in a Scene Layer: the camera 10 before the layer's plane, a particle far to its side.
    for (const x of [-480, 0, 480]) {
      const way = turnsTo(new Vector3(x, -200, 0), { camera: new Vector3(0, 0, -10), target: new Vector3(0, 0, 100), orthographic: true, largeWorld });
      expect([way.x, way.y, way.z]).toEqual([expect.closeTo(0, 3), expect.closeTo(0, 3), expect.closeTo(1, 4)]);
    }
    // A camera turned 90 degrees looks along +X.
    const way = turnsTo(new Vector3(500, 0, 300), { camera: new Vector3(0, 0, 0), target: new Vector3(100, 0, 0), orthographic: true, largeWorld });
    expect([way.x, way.z]).toEqual([expect.closeTo(1, 4), expect.closeTo(0, 3)]);
  });
});

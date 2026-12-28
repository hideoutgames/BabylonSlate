import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import type { BasicEmitterPlan } from "@haptic/assets";

/** World accelerations of Local Space systems, with the emitter matrix they were last turned by. */
const worldGravity = new WeakMap<IParticleSystem, { acceleration: Vector3; matrix: Matrix | null; flag: number }>();
const inverse = new Matrix();

/**
 * Writes a Basic plan's gravity. Babylon adds `gravity` to a particle's direction, which is the emitter's own in Local
 * Space: without Local Gravity the world acceleration is kept here and turned into the emitter's space for every step.
 */
export function applyBasicGravity(system: IParticleSystem, plan: BasicEmitterPlan): void {
  system.gravity.fromArray(plan.gravity);
  if (!plan.isLocal || plan.localGravity || !system.gravity.lengthSquared()) {
    worldGravity.delete(system);
    return;
  }
  worldGravity.set(system, { acceleration: system.gravity.clone(), matrix: null, flag: -1 });
  turnWorldGravity(system);
}

/** Before each step, so gravity keeps falling down the world as the emitter turns; a still emitter costs a comparison. */
export function turnWorldGravity(system: IParticleSystem): void {
  const held = worldGravity.get(system);
  const emitter = system.emitter as AbstractMesh | Vector3 | null;
  if (!held || !emitter || !("getWorldMatrix" in emitter)) return;
  const matrix = emitter.getWorldMatrix() as Matrix;
  if (held.matrix === matrix && held.flag === matrix.updateFlag) return;
  held.matrix = matrix;
  held.flag = matrix.updateFlag;
  matrix.invertToRef(inverse);
  Vector3.TransformNormalToRef(held.acceleration, inverse, system.gravity);
}

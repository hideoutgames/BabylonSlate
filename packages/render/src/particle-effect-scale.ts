import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Particle } from "@babylonjs/core/Particles/particle";
import type { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import type { BasicEmitterPlan } from "@haptic/assets";

/**
 * Effect scale: one uniform factor for a slot, from its emitter node's absolute world scaling.
 *
 * Babylon already carries the emitter's world matrix into spawn positions and start directions
 * (World Space at birth, Local Space every frame), so shape extents and Speed scale by themselves.
 * Particle size has no system-level scale, so the effect scale adds it; in World Space it also
 * scales Speed Limit, and in Local Space it divides Gravity, which the matrix would otherwise scale.
 */

/** Below this relative difference two scales are the same: decomposing a rotated matrix is not exact. */
const EFFECT_SCALE_EPSILON = 1e-6;

/**
 * The geometric mean of the absolute world scaling, so uniform scale s gives s; non-uniform scale sizes
 * by the mean, a negative axis counts by magnitude and a zero axis gives 0. Within `EFFECT_SCALE_EPSILON`
 * of 1 it is exactly 1, so an unscaled actor writes the authored values bit for bit.
 * Reads the node's current world matrix; nothing is allocated.
 */
export function particleEffectScale(node: TransformNode): number {
  const scaling = node.absoluteScaling;
  const scale = Math.cbrt(Math.abs(scaling.x * scaling.y * scaling.z));
  if (!Number.isFinite(scale)) return 1;
  return Math.abs(scale - 1) < EFFECT_SCALE_EPSILON ? 1 : scale;
}

/** Whether a slot written at `applied` must be written again for `next`. */
export function particleEffectScaleChanged(applied: number, next: number): boolean {
  return Math.abs(next - applied) > EFFECT_SCALE_EPSILON * Math.max(1, Math.abs(applied));
}

/**
 * A Basic plan as an effect at `scale` looks: Scale X and Y multiply the size (constant, range and the size
 * curve, on GPU and CPU alike, fixed per particle at birth); Speed Limit scales in World Space (Local Space
 * compares local speeds, which the matrix already scales); Local Space Gravity is divided so the world
 * acceleration stays the authored one. Speed and the shape already scale through the emitter's world
 * matrix. Scale 1 returns `plan` itself.
 */
export function scaleBasicEmitterPlan(plan: BasicEmitterPlan, scale: number): BasicEmitterPlan {
  if (scale === 1) return plan;
  const limitVelocity = plan.gradients.limitVelocity;
  const gravity = plan.gravity;
  return {
    ...plan,
    scaleX: { min: plan.scaleX.min * scale, max: plan.scaleX.max * scale },
    scaleY: { min: plan.scaleY.min * scale, max: plan.scaleY.max * scale },
    gravity: plan.isLocal && scale > 0 ? [gravity[0] / scale, gravity[1] / scale, gravity[2] / scale] : gravity,
    gradients: {
      ...plan.gradients,
      limitVelocity: limitVelocity && !plan.isLocal ? limitVelocity.map((key) => ({ t: key.t, factor: key.factor * scale })) : limitVelocity,
    },
  };
}

/** The effect scale a graph particle was born with; absent on particles born before it was installed. */
type ScaledParticle = Particle & { hapticEffectScale?: number };

/** Babylon 9.29 CPU vertex layout: position (3), colour (4), angle (1), then size X and Y. */
const SIZE_X_OFFSET = 8;

type VertexWriter = (index: number, particle: Particle, offsetX: number, offsetY: number) => void;
type GraphSystemInternals = {
  _sizeCreation: { process: (particle: Particle, system: ParticleSystem) => void };
  _appendParticleVertex: VertexWriter;
  _vertexData: Float32Array;
  _vertexBufferSize: number;
};

/** What a node-built system's particles are born at; `scale` is read at each birth. */
export type ParticleGraphEffectScale = { scale: number };

/**
 * Scales a node-built system's drawn size by the effect scale each particle was born with, without
 * touching the authored graph: every Size and Scale the graph reads and writes stays in authored
 * units, and only the size Babylon writes into the vertex buffer is multiplied. Live particles keep
 * their birth scale; set `scale` on the returned holder for particles born from now on.
 */
export function installParticleGraphEffectScale(system: ParticleSystem, scale: number): ParticleGraphEffectScale {
  const holder: ParticleGraphEffectScale = { scale };
  const internals = system as unknown as GraphSystemInternals;
  const create = internals._sizeCreation.process;
  internals._sizeCreation.process = (particle, owner) => {
    create(particle, owner);
    (particle as ScaledParticle).hapticEffectScale = holder.scale;
  };
  const write = internals._appendParticleVertex;
  internals._appendParticleVertex = function appendScaledParticleVertex(index, particle, offsetX, offsetY) {
    write.call(this, index, particle, offsetX, offsetY);
    const factor = (particle as ScaledParticle).hapticEffectScale;
    if (factor === undefined || factor === 1) return;
    const data = internals._vertexData;
    const offset = index * internals._vertexBufferSize + SIZE_X_OFFSET;
    data[offset] = data[offset]! * factor;
    data[offset + 1] = data[offset + 1]! * factor;
  };
  return holder;
}

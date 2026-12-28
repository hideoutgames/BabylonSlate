import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { ConeParticleEmitter } from "@babylonjs/core/Particles/EmitterTypes/coneParticleEmitter";
import type { HemisphericParticleEmitter } from "@babylonjs/core/Particles/EmitterTypes/hemisphericParticleEmitter";
import type { SphereParticleEmitter } from "@babylonjs/core/Particles/EmitterTypes/sphereParticleEmitter";
import { ConeShapeBlock } from "@babylonjs/core/Particles/Node/Blocks/Emitters/coneShapeBlock";
import { SphereShapeBlock } from "@babylonjs/core/Particles/Node/Blocks/Emitters/sphereShapeBlock";
import type { NodeParticleConnectionPoint } from "@babylonjs/core/Particles/Node/nodeParticleBlockConnectionPoint";
import type { NodeParticleBuildState } from "@babylonjs/core/Particles/Node/nodeParticleBuildState";
import type { Particle } from "@babylonjs/core/Particles/particle";
import type { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";

/**
 * Sphere, Hemisphere and Cone launch particles away from the emitter in its own space, scattered evenly by Direction
 * Randomizer, as Babylon's GPU emitters do with Haptic's patch of `Shaders/gpuUpdateParticles.vertex.js`. Babylon
 * 9.40's CPU emitters and node blocks take that direction in world space and turn it by the emitter again, so under a
 * turned actor particles left the shape sideways, and scatter only toward positive X, Y and Z.
 */
function scatter(outward: Vector3, amount: number): Vector3 {
  outward.normalize();
  if (amount) outward.addInPlaceFromFloats((2 * Math.random() - 1) * amount, (2 * Math.random() - 1) * amount, (2 * Math.random() - 1) * amount).normalize();
  return outward;
}

type CreationItem = { process: (particle: Particle, system: ParticleSystem) => void };
type CreationSystem = ParticleSystem & { _positionCreation: CreationItem; _directionCreation: CreationItem };
type BornParticle = Particle & { _properties: { initialDirection?: Vector3 | null; localPosition?: Vector3 | null } };

/**
 * Replaces the birth of `block`'s particles. `place` gives a point and the way out from the emitter there, both in the
 * emitter's space; the way out does not depend on the radius, so a shape of radius 0 still launches in every direction.
 * With both directions connected Babylon's own direction process stays.
 */
function launchOutward(block: SphereShapeBlock | ConeShapeBlock, state: NodeParticleBuildState, place: (point: Vector3, outward: Vector3) => void): void {
  const system = block.particle.getConnectedValue(state) as CreationSystem;
  const point = new Vector3(), outward = new Vector3();
  system._positionCreation.process = (particle) => {
    state.particleContext = particle;
    state.systemContext = system;
    place(point, outward);
    if (system.isLocal) particle.position.copyFrom(point);
    else Vector3.TransformCoordinatesToRef(point, state.emitterWorldMatrix!, particle.position);
    const properties = (particle as BornParticle)._properties;
    if (properties.localPosition) properties.localPosition.copyFrom(particle.position);
    else properties.localPosition = particle.position.clone();
  };
  if (block.direction1.isConnected && block.direction2.isConnected) return;
  system._directionCreation.process = (particle) => {
    state.particleContext = particle;
    state.systemContext = system;
    scatter(outward, block.directionRandomizer.getConnectedValue(state) as number);
    if (system.isLocal) particle.direction.copyFrom(outward);
    else Vector3.TransformNormalToRef(outward, state.emitterWorldMatrix!, particle.direction);
    (particle as BornParticle)._properties.initialDirection = particle.direction.clone();
  };
}

const read = (port: NodeParticleConnectionPoint, state: NodeParticleBuildState) => port.getConnectedValue(state) as number;

export class HapticSphereShapeBlock extends SphereShapeBlock {
  override getClassName(): string {
    return "HapticSphereShapeBlock";
  }

  override _build(state: NodeParticleBuildState): void {
    super._build(state);
    launchOutward(this, state, (point, outward) => {
      const distance = read(this.radius, state) * (1 - Math.random() * read(this.radiusRange, state));
      const theta = Math.acos(2 * Math.random() - 1), phi = Math.random() * 2 * Math.PI;
      const y = Math.cos(theta);
      outward.set(Math.cos(phi) * Math.sin(theta), this.isHemispheric ? Math.abs(y) : y, Math.sin(phi) * Math.sin(theta));
      outward.scaleToRef(distance, point);
    });
  }
}

export class HapticConeShapeBlock extends ConeShapeBlock {
  override getClassName(): string {
    return "HapticConeShapeBlock";
  }

  override _build(state: NodeParticleBuildState): void {
    super._build(state);
    launchOutward(this, state, (point, outward) => {
      const radius = read(this.radius, state);
      // Babylon's cone: along Y from the tip, a height of 1 / tan(half the angle) for a radius of 1.
      const along = this.emitFromSpawnPointOnly ? 0.0001 : 1 - (Math.random() * read(this.heightRange, state)) ** 2;
      const across = 1 - Math.random() * read(this.radiusRange, state), turn = Math.random() * 2 * Math.PI;
      outward.set(across * Math.sin(turn), 1 / Math.tan(read(this.angle, state) / 2), across * Math.cos(turn));
      outward.scaleToRef(along * radius, point);
    });
  }
}

type RadialEmitter = SphereParticleEmitter | HemisphericParticleEmitter | ConeParticleEmitter;

/** The same launch for a Basic emitter's CPU system; its GPU one runs the patched shader. */
export function launchBasicEmitterOutward(emitter: RadialEmitter): void {
  const inverse = new Matrix(), origin = new Vector3(), outward = new Vector3();
  emitter.startDirectionFunction = (worldMatrix, directionToUpdate, particle, isLocal) => {
    // A new particle's position is in world space in both Spaces. Taken from the emitter first: far from the world's
    // origin the inverse alone is too coarse for a cone's tip.
    worldMatrix.invertToRef(inverse);
    particle.position.subtractToRef(worldMatrix.getTranslationToRef(origin), outward);
    Vector3.TransformNormalToRef(outward, inverse, outward);
    scatter(outward, emitter.directionRandomizer);
    if (isLocal) directionToUpdate.copyFrom(outward);
    else Vector3.TransformNormalToRef(outward, worldMatrix, directionToUpdate);
  };
}

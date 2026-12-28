import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { ConeShapeBlock } from "@babylonjs/core/Particles/Node/Blocks/Emitters/coneShapeBlock";
import { SphereShapeBlock } from "@babylonjs/core/Particles/Node/Blocks/Emitters/sphereShapeBlock";
import type { NodeParticleBuildState } from "@babylonjs/core/Particles/Node/nodeParticleBuildState";
import type { Particle } from "@babylonjs/core/Particles/particle";
import type { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";

type DirectionSystem = ParticleSystem & { _directionCreation: { process: (particle: Particle, system: ParticleSystem) => void } };
type BornParticle = Particle & { _properties: { initialDirection?: Vector3 | null } };

/**
 * Sphere and Cone launch particles away from the emitter in its own space, as Babylon's GPU emitters do. Babylon 9.40's
 * node blocks take that direction in world space and then turn it by the emitter again, so under a turned actor
 * particles left the shape sideways. With both directions connected Babylon's own process stays.
 */
function launchOutward(block: SphereShapeBlock | ConeShapeBlock, state: NodeParticleBuildState): void {
  if (block.direction1.isConnected && block.direction2.isConnected) return;
  const system = block.particle.getConnectedValue(state) as DirectionSystem;
  const outward = new Vector3();
  system._directionCreation.process = (particle) => {
    state.particleContext = particle;
    state.systemContext = system;
    const scatter = block.directionRandomizer.getConnectedValue(state) as number;
    // A new particle's position is in world space in both Spaces.
    Vector3.TransformCoordinatesToRef(particle.position, state.emitterInverseWorldMatrix!, outward);
    outward.normalize();
    outward.addInPlaceFromFloats(Math.random() * scatter, Math.random() * scatter, Math.random() * scatter);
    outward.normalize();
    if (system.isLocal) particle.direction.copyFrom(outward);
    else Vector3.TransformNormalToRef(outward, state.emitterWorldMatrix!, particle.direction);
    (particle as BornParticle)._properties.initialDirection = particle.direction.clone();
  };
}

export class HapticSphereShapeBlock extends SphereShapeBlock {
  override getClassName(): string {
    return "HapticSphereShapeBlock";
  }

  override _build(state: NodeParticleBuildState): void {
    super._build(state);
    launchOutward(this, state);
  }
}

export class HapticConeShapeBlock extends ConeShapeBlock {
  override getClassName(): string {
    return "HapticConeShapeBlock";
  }

  override _build(state: NodeParticleBuildState): void {
    super._build(state);
    launchOutward(this, state);
  }
}

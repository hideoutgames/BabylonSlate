import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NodeParticleBlockConnectionPointTypes } from "@babylonjs/core/Particles/Node/Enums/nodeParticleBlockConnectionPointTypes";
import { ParticleRandomBlock, ParticleRandomBlockLocks } from "@babylonjs/core/Particles/Node/Blocks/particleRandomBlock";
import { NodeParticleBlock } from "@babylonjs/core/Particles/Node/nodeParticleBlock";
import type { NodeParticleConnectionPoint } from "@babylonjs/core/Particles/Node/nodeParticleBlockConnectionPoint";
import type { NodeParticleBuildState } from "@babylonjs/core/Particles/Node/nodeParticleBuildState";
import { particleOwnValues } from "./particle-own-values";

/**
 * Random, whose Per Particle mode rolls once in a particle's life and keeps the value with it (`particleOwnValues`).
 * Babylon 9.40 remembers only the last particle that read it, so in an Update node the value changed every frame unless
 * a single particle was alive.
 */
export class HapticRandomBlock extends ParticleRandomBlock {
  override getClassName(): string {
    return "HapticRandomBlock";
  }

  override _build(): void {
    super._build();
    if (this.lockMode !== ParticleRandomBlockLocks.PerParticle) return;
    // Babylon's own function, asked to roll on every read; this one decides when to.
    const roll = this.output._storedFunction!;
    this.output._storedFunction = (state: NodeParticleBuildState) => {
      const own = state.particleContext && particleOwnValues(state.particleContext);
      if (own?.has(this)) return own.get(this);
      this.lockMode = ParticleRandomBlockLocks.None;
      const value = roll(state);
      this.lockMode = ParticleRandomBlockLocks.PerParticle;
      own?.set(this, value);
      return value;
    };
  }
}

/** A Float held between two limits; one that is not a finite number becomes the lower limit, as a typed one would be. */
export class HapticBoundBlock extends NodeParticleBlock {
  private readonly minimum: number;
  private readonly maximum: number;

  constructor(name: string, minimum: number, maximum: number) {
    super(name);
    this.minimum = minimum;
    this.maximum = maximum;
    this.registerInput("value", NodeParticleBlockConnectionPointTypes.Float);
    this.registerOutput("output", NodeParticleBlockConnectionPointTypes.Float);
  }

  override getClassName(): string {
    return "HapticBoundBlock";
  }

  get value(): NodeParticleConnectionPoint {
    return this._inputs[0]!;
  }

  get output(): NodeParticleConnectionPoint {
    return this._outputs[0]!;
  }

  override _build(): void {
    this.output._storedFunction = (state) => {
      const value = this.value.getConnectedValue(state) as number;
      return Number.isFinite(value) ? Math.min(this.maximum, Math.max(this.minimum, value)) : this.minimum;
    };
  }
}

/** A world vector (no position) in the emitter's own space at this step, as a Local Space system's directions are. */
export class HapticEmitterSpaceBlock extends NodeParticleBlock {
  constructor(name: string) {
    super(name);
    this.registerInput("input", NodeParticleBlockConnectionPointTypes.Vector3);
    this.registerOutput("output", NodeParticleBlockConnectionPointTypes.Vector3);
  }

  override getClassName(): string {
    return "HapticEmitterSpaceBlock";
  }

  get input(): NodeParticleConnectionPoint {
    return this._inputs[0]!;
  }

  get output(): NodeParticleConnectionPoint {
    return this._outputs[0]!;
  }

  override _build(): void {
    // One vector for every read: Gravity, its only reader, multiplies it into a value of its own at once.
    const turned = new Vector3();
    this.output._storedFunction = (state) =>
      Vector3.TransformNormalToRef(this.input.getConnectedValue(state) as Vector3, state.emitterInverseWorldMatrix!, turned);
  }
}

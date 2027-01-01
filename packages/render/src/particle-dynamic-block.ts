import { NodeParticleBlockConnectionPointTypes } from "@babylonjs/core/Particles/Node/Enums/nodeParticleBlockConnectionPointTypes";
import { NodeParticleBlock } from "@babylonjs/core/Particles/Node/nodeParticleBlock";
import type { NodeParticleConnectionPoint } from "@babylonjs/core/Particles/Node/nodeParticleBlockConnectionPoint";
import type { NodeParticleBuildState } from "@babylonjs/core/Particles/Node/nodeParticleBuildState";
import type { Particle } from "@babylonjs/core/Particles/particle";
import type { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { setParticleDynamics } from "./particle-material-values";
import { particleOwnValues } from "./particle-own-values";
import { DYNAMIC_PARAMETER_PINS } from "./particle-read-blocks";
import { appendParticleUpdate } from "./particle-sprite-sheet";

const KEY = "dynamicParameters";
const UNSET = [1, 1, 1, 1];

/** Update Dynamic Parameters: what the Material's Dynamic Parameter node reads of each particle, set anew each frame. */
export class HapticDynamicParametersBlock extends NodeParticleBlock {
  constructor(name: string) {
    super(name);
    this.registerInput("particle", NodeParticleBlockConnectionPointTypes.Particle);
    for (const pin of DYNAMIC_PARAMETER_PINS) this.registerInput(pin, NodeParticleBlockConnectionPointTypes.Float, true, 1);
    this.registerOutput("output", NodeParticleBlockConnectionPointTypes.Particle);
  }

  override getClassName(): string {
    return "HapticDynamicParametersBlock";
  }

  get particle(): NodeParticleConnectionPoint {
    return this._inputs[0]!;
  }

  get parameters(): NodeParticleConnectionPoint[] {
    return this._inputs.slice(1);
  }

  get output(): NodeParticleConnectionPoint {
    return this._outputs[0]!;
  }

  override _build(state: NodeParticleBuildState): void {
    const system = this.particle.getConnectedValue(state) as ParticleSystem;
    const parameters = this.parameters;
    setParticleDynamics(system, { of: (particle: Particle) => (particleOwnValues(particle).get(KEY) as number[] | undefined) ?? UNSET });
    appendParticleUpdate(system, (particle) => {
      state.particleContext = particle;
      state.systemContext = system;
      const own = particleOwnValues(particle);
      let values = own.get(KEY) as number[] | undefined;
      if (!values) own.set(KEY, (values = [...UNSET]));
      for (let index = 0; index < 4; index += 1) {
        const value = Number(parameters[index]!.getConnectedValue(state));
        values[index] = Number.isFinite(value) ? value : 0;
      }
    });
    this.output._storedValue = system;
  }
}

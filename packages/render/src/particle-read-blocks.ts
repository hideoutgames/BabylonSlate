import { NodeMaterialBlockConnectionPointTypes as Types } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";

/**
 * What the particle vertex programs hand the pixels of a Material that reads them (`particle-material-values.ts`), the
 * same over a whole particle: its middle, from the eye's origin, and the share of its life that is over; its velocity in
 * the world; its width and height.
 */
export const PARTICLE_VALUE_VARYINGS = [["vHapticParticlePlace", Types.Vector4], ["vHapticParticleVelocity", Types.Vector3], ["vHapticParticleSize", Types.Vector2]] as const;

/** Each value by the node that gives it: its pin and type, and its GLSL over those varyings. */
export const PARTICLE_VALUES = {
  "input.particlePosition": { pin: "position", type: Types.Vector3, zero: "vec3(0.0)", glsl: "vHapticParticlePlace.xyz" },
  // (0, 0, 0) for a particle at rest.
  "input.particleDirection": { pin: "direction", type: Types.Vector3, zero: "vec3(0.0)", glsl: "vHapticParticleVelocity / max(length(vHapticParticleVelocity), 1e-6)" },
  "input.particleSpeed": { pin: "speed", type: Types.Float, zero: "0.0", glsl: "length(vHapticParticleVelocity)" },
  "input.particleRelativeTime": { pin: "time", type: Types.Float, zero: "0.0", glsl: "vHapticParticlePlace.w" },
  "input.particleSize": { pin: "size", type: Types.Vector2, zero: "vec2(0.0)", glsl: "vHapticParticleSize" },
} as const;
export type ParticleValueNode = keyof typeof PARTICLE_VALUES;

/** One value of the particle a pixel belongs to; 0 in a preview, whose mesh is no particle. */
export class ParticleValueBlock extends NodeMaterialBlock {
  private readonly node: ParticleValueNode;
  /** Whether it needs the values of a particle's vertex program. */
  readonly readsParticle: boolean;
  constructor(name: string, node: ParticleValueNode, preview = false) {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.node = node;
    this.readsParticle = !preview;
    this.registerOutput("result", PARTICLE_VALUES[node].type);
  }
  get output() { return this._outputs[0]!; }
  override getClassName(): string { return "ParticleValueBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const { glsl, zero } = PARTICLE_VALUES[this.node];
    if (this.readsParticle) for (const [varying, type] of PARTICLE_VALUE_VARYINGS) state._emitVaryingFromString(varying, type);
    state.compilationString += `${state._declareOutput(this.output)} = ${this.readsParticle ? glsl : zero};\n`;
    return this;
  }
}

/** Whether a built particle-domain Material reads a value of its particles. */
export function readsParticleValues(material: NodeMaterial): boolean {
  return material.attachedBlocks.some((block) => block instanceof ParticleValueBlock && block.readsParticle);
}

import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import { checkedShader } from "./checked-shader";
import "@babylonjs/core/Shaders/ShadersInclude/helperFunctions";

/** GLSL for the color `value` (a variable) as an encoding takes it: below 0 there is none, as the power of it is no number. */
export const encodableColor = (value: string): string => `vec4(max(${value}.rgb, vec3(0.0)), ${value}.a)`;

/** Has the fragment output whose code stands from `start` on encode no color below 0, where it encodes (`convertToGammaSpace`). */
export function encodeOutputFromZero(state: NodeMaterialBuildState, start: number): void {
  const built = checkedShader(state.compilationString.slice(start), "encoding of a fragment output")
    .replace("toGammaSpace(gl_FragColor)", `toGammaSpace(${encodableColor("gl_FragColor")})`);
  state.compilationString = state.compilationString.slice(0, start) + built.value;
}

/**
 * A colour moved between linear and display space on its RGB, alpha kept: `display` encodes (`toGammaSpace`, the
 * encoding a fragment output's `convertToGammaSpace` applies), `linear` decodes (`toLinearSpace`). Every Material
 * graph's colour is linear; this is where a display-space colour enters one (Particle Color) or where the graph's
 * colour meets display colours (a glyph's span colour, the particle blend). A colour below 0 has no encoding (its power
 * is no number) and counts as 0. Binds nothing, so draws still batch.
 */
export class ColorEncodingBlock extends NodeMaterialBlock {
  readonly to: "display" | "linear";
  constructor(name: string, to: "display" | "linear") {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.to = to;
    this.registerInput("input", Types.Color4);
    this.registerOutput("output", Types.Color4);
  }
  get input(): NodeMaterialConnectionPoint { return this._inputs[0]!; }
  get output(): NodeMaterialConnectionPoint { return this._outputs[0]!; }
  override getClassName(): string { return "ColorEncodingBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state._emitFunctionFromInclude("helperFunctions", `//${this.name}`);
    const convert = this.to === "display" ? "toGammaSpace" : "toLinearSpace", color = this.input.associatedVariableName;
    state.compilationString += `${state._declareOutput(this.output)} = ${convert}(${encodableColor(color)});\n`;
    return this;
  }
}
RegisterClass("BABYLON.ColorEncodingBlock", ColorEncodingBlock);

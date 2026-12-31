import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterialBlockConnectionPointTypes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";

/** GLSL for one output over the inputs' variable names, in pin order. */
export type Formula = (...inputs: string[]) => string;

/** GLSL functions a formula calls: a name of its own for each, and the source. */
export interface FormulaHelper { name: string; source: string }

/** A node that is one formula, in whichever stage reads it. */
export class FormulaBlock extends NodeMaterialBlock {
  private readonly formula: Formula;
  private readonly helper: FormulaHelper | undefined;
  constructor(
    name: string,
    inputs: Readonly<Record<string, NodeMaterialBlockConnectionPointTypes>>,
    output: NodeMaterialBlockConnectionPointTypes,
    formula: Formula,
    helper?: FormulaHelper,
  ) {
    super(name, NodeMaterialBlockTargets.Neutral);
    this.formula = formula;
    this.helper = helper;
    for (const [pin, type] of Object.entries(inputs)) this.registerInput(pin, type);
    // Its variable takes this name, and `out` is a word GLSL keeps for itself.
    this.registerOutput("result", output);
  }
  get output() { return this._outputs[0]!; }
  override getClassName(): string { return "FormulaBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    if (this.helper) state._emitFunction(this.helper.name, `${this.helper.source}\n`, `// ${this.name}`);
    state.compilationString += `${state._declareOutput(this.output)} = ${this.formula(...this._inputs.map((input) => input.associatedVariableName))};\n`;
    return this;
  }
}

/**
 * Formulas whose GLSL reads the same for a Float and for each channel of a vector, by node type. A Float stands for
 * every channel of a wider value, so every operand has the output's width.
 */
export const CHANNEL_FORMULAS = {
  // ln(v) / ln(10).
  "math.log10": { pins: ["value"], formula: (v) => `log(${v}) * 0.4342944819` },
  "math.biasScale": { pins: ["value", "bias", "scale"], formula: (v, bias, scale) => `(${v} + ${bias}) * ${scale}` },
  "color.blendColorBurn": { pins: ["base", "blend"], formula: (a, b) => `1.0 - (1.0 - ${a}) / max(${b}, 0.00001)` },
  "color.blendColorDodge": { pins: ["base", "blend"], formula: (a, b) => `${a} / max(1.0 - ${b}, 0.00001)` },
  "color.blendDifference": { pins: ["base", "blend"], formula: (a, b) => `abs(${a} - ${b})` },
  "color.blendExclusion": { pins: ["base", "blend"], formula: (a, b) => `${a} + ${b} - 2.0 * ${a} * ${b}` },
  // The four below meet at a Blend of 0.5, so which side takes it does not show.
  "color.blendHardLight": {
    pins: ["base", "blend"],
    formula: (a, b) => `mix(2.0 * ${a} * ${b}, 1.0 - 2.0 * (1.0 - ${a}) * (1.0 - ${b}), step(0.5, ${b}))`,
  },
  "color.blendSoftLight": {
    pins: ["base", "blend"],
    formula: (a, b) => `mix(${a} * (${b} + 0.5), 1.0 - (1.0 - ${a}) * (1.5 - ${b}), step(0.5, ${b}))`,
  },
  "color.blendLinearBurn": { pins: ["base", "blend"], formula: (a, b) => `${a} + ${b} - 1.0` },
  "color.blendLinearLight": { pins: ["base", "blend"], formula: (a, b) => `${a} + 2.0 * ${b} - 1.0` },
  "color.blendPinLight": {
    pins: ["base", "blend"],
    formula: (a, b) => `mix(min(${a}, 2.0 * ${b}), max(${a}, 2.0 * ${b} - 1.0), step(0.5, ${b}))`,
  },
} as const satisfies Record<string, { pins: readonly string[]; formula: Formula }>;

/** If: `equal` where A and B are within 0.00001 of each other, else `greater` or `less`; without `equal`, `greater` too where they are the same. */
export const ifFormula = (equalWired: boolean): Formula => equalWired
  ? (a, b, greater, equal, less) => `(abs(${a} - ${b}) > 0.00001 ? (${a} >= ${b} ? ${greater} : ${less}) : ${equal})`
  : (a, b, greater, less) => `(${a} >= ${b} ? ${greater} : ${less})`;

/**
 * How far turning `position` about the axis through `pivot` moves it, for a World Position Offset. A positive angle
 * turns as `cross(axis, position)` points. An axis of no length turns nothing.
 */
export const ROTATE_ABOUT_AXIS: FormulaHelper = {
  name: "hapticRotateAboutAxis",
  source: `vec3 hapticRotateAboutAxis(vec3 axis, float turn, vec3 pivot, vec3 position) {
  vec3 unit = axis / max(length(axis), 1e-9);
  vec3 arm = position - pivot;
  arm -= unit * dot(unit, arm);
  float angle = radians(mod(turn, 360.0));
  return arm * (cos(angle) - 1.0) + cross(unit, arm) * sin(angle);
}`,
};

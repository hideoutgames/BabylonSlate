import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";

/**
 * A normal map colour whose bend (red and green about 0.5) is scaled by Strength. Babylon's own strength divides the
 * surface normal by it instead: the same for positive values, but no normal at 0 and one pointing inward below it.
 */
export class NormalMapStrengthBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Neutral);
    this.registerInput("packed", Types.Vector3);
    this.registerInput("strength", Types.Float);
    this.registerOutput("scaled", Types.Vector3);
  }
  get packed() { return this._inputs[0]!; }
  get strength() { return this._inputs[1]!; }
  get output() { return this._outputs[0]!; }
  override getClassName(): string { return "NormalMapStrengthBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const packed = this.packed.associatedVariableName;
    state.compilationString += `${state._declareOutput(this.output)} = vec3((${packed}.xy - 0.5) * ${this.strength.associatedVariableName} + 0.5, ${packed}.z);\n`;
    return this;
  }
}
RegisterClass("BABYLON.NormalMapStrengthBlock", NormalMapStrengthBlock);

import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";

/** A direction at length 1, and (0, 0, 0) where there is none: GLSL's `normalize` of a zero vector is undefined. */
export class UnitDirectionBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Neutral);
    this.registerInput("input", Types.Vector3);
    this.registerOutput("unit", Types.Vector3);
  }
  get input() { return this._inputs[0]!; }
  get output() { return this._outputs[0]!; }
  override getClassName(): string { return "UnitDirectionBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const value = this.input.associatedVariableName;
    state.compilationString += `${state._declareOutput(this.output)} = ${value} / max(length(${value}), 1e-9);\n`;
    return this;
  }
}
RegisterClass("BABYLON.UnitDirectionBlock", UnitDirectionBlock);

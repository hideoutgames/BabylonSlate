import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";

/**
 * The world normal a geometry buffer's texel holds: stored as `normal * 0.5 + 0.5` in eight bits, so it is unpacked and
 * brought back to length 1. (0, 0, 0) where there is none: sky, which the pass clears to 0, and water, which writes a
 * zero normal.
 */
export class SceneNormalBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.registerInput("packed", Types.Color3);
    this.registerOutput("normal", Types.Vector3);
  }
  get packed() { return this._inputs[0]!; }
  get normal() { return this._outputs[0]!; }
  override getClassName(): string { return "SceneNormalBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const packed = this.packed.associatedVariableName, unpacked = state._getFreeVariableName("sceneNormalUnpacked");
    state.compilationString += `vec3 ${unpacked} = ${packed} * 2.0 - 1.0;\n`
      + `${state._declareOutput(this.normal)} = dot(${packed}, ${packed}) > 0.0 && dot(${unpacked}, ${unpacked}) > 0.25 ? normalize(${unpacked}) : vec3(0.0);\n`;
    return this;
  }
}
RegisterClass("BABYLON.SceneNormalBlock", SceneNormalBlock);

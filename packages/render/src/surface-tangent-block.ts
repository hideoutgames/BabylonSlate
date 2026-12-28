import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";

/**
 * The direction U grows in along a surface, at length 1: the mesh's own tangent, or per pixel on a mesh without tangents
 * (Babylon's `TANGENT` define) the derivative of the position by U, square to the normal as a stored tangent is. That
 * derivative comes from the positions and UVs alone, so back faces, mirrored UVs and negative scales need no sign of
 * their own. (0, 0, 0) where there is neither, and in the vertex stage, which has no derivatives.
 */
export class SurfaceTangentBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Neutral);
    this.registerInput("tangent", Types.Vector3);
    this.registerInput("worldPosition", Types.Vector4);
    this.registerInput("worldNormal", Types.Vector3);
    this.registerInput("uv", Types.Vector2);
    this.registerOutput("unit", Types.Vector3);
  }
  get tangent() { return this._inputs[0]!; }
  get worldPosition() { return this._inputs[1]!; }
  get worldNormal() { return this._inputs[2]!; }
  get uv() { return this._inputs[3]!; }
  get output() { return this._outputs[0]!; }
  override getClassName(): string { return "SurfaceTangentBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const out = this.output.associatedVariableName;
    let code = `${state._declareOutput(this.output)} = ${this.tangent.associatedVariableName};\n`;
    if (state.target === NodeMaterialBlockTargets.Fragment) {
      const p = `${this.worldPosition.associatedVariableName}.xyz`, uv = this.uv.associatedVariableName;
      const normal = this.worldNormal.associatedVariableName;
      const x = state._getFreeVariableName("tangentUvX"), y = state._getFreeVariableName("tangentUvY");
      code += `#ifndef TANGENT\nvec2 ${x} = dFdx(${uv}), ${y} = dFdy(${uv});\n`
        + `${out} = (dFdx(${p}) * ${y}.y - dFdy(${p}) * ${x}.y) * sign(${x}.x * ${y}.y - ${y}.x * ${x}.y);\n`
        + `${out} -= ${normal} * (dot(${normal}, ${out}) / max(dot(${normal}, ${normal}), 1e-9));\n#endif\n`;
    }
    state.compilationString += `${code}${out} /= max(length(${out}), 1e-12);\n`;
    return this;
  }
}
RegisterClass("BABYLON.SurfaceTangentBlock", SurfaceTangentBlock);

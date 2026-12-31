import { NodeMaterialBlockConnectionPointTypes as Types } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { surfaceFrontFacing } from "./surface-facing";

/** Two Sided Sign: 1 on the outside of the mesh, -1 on its inside. */
export class TwoSidedSignBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.registerOutput("facingSign", Types.Float);
  }
  get sign() { return this._outputs[0]!; }
  override getClassName(): string { return "TwoSidedSignBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state.compilationString += `${state._declareOutput(this.sign)} = ${surfaceFrontFacing(state)} ? 1.0 : -1.0;\n`;
    return this;
  }
}

/**
 * What a mesh's world matrix makes of its axes: the way its up axis points in the world and how long each axis is. In
 * the vertex stage, where an instance's own matrix is; the same for every vertex.
 */
export class MeshAxesBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Vertex);
    this.registerInput("world", Types.Matrix);
    this.registerOutput("worldUp", Types.Vector3);
    this.registerOutput("worldScale", Types.Vector3);
  }
  get world() { return this._inputs[0]!; }
  get up() { return this._outputs[0]!; }
  get scale() { return this._outputs[1]!; }
  override getClassName(): string { return "MeshAxesBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const world = this.world.associatedVariableName;
    if (this.up.hasEndpoints) state.compilationString += `${state._declareOutput(this.up)} = ${world}[1].xyz / max(length(${world}[1].xyz), 1e-9);\n`;
    if (this.scale.hasEndpoints) {
      state.compilationString += `${state._declareOutput(this.scale)} = vec3(length(${world}[0].xyz), length(${world}[1].xyz), length(${world}[2].xyz));\n`;
    }
    return this;
  }
}

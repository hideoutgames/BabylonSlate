import { NodeMaterialBlockConnectionPointTypes as Types } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { meshFileAxes } from "./mesh-file-axes";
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
 * What a component's world matrix makes of its axes: the way its up axis points in the world and how long each axis is.
 * In the vertex stage, where an instance's own matrix is; the same for every vertex. An imported model's own nodes and
 * Import Scale are in the mesh's matrix and taken out (`meshFileAxes`).
 */
export class MeshAxesBlock extends NodeMaterialBlock {
  private fileUniform = "";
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
  override bind(effect: Effect, _material: NodeMaterial, mesh?: AbstractMesh): void {
    effect.setMatrix(this.fileUniform, mesh ? meshFileAxes(mesh) : Matrix.IdentityReadOnly);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    this.fileUniform = state._getFreeVariableName("hapticFileAxes");
    state._emitUniformFromString(this.fileUniform, Types.Matrix);
    state.sharedData.forcedBindableBlocks.push(this);
    const world = state._getFreeVariableName("componentAxes");
    state.compilationString += `mat3 ${world} = mat3(${this.world.associatedVariableName}) * mat3(${this.fileUniform});\n`;
    if (this.up.hasEndpoints) state.compilationString += `${state._declareOutput(this.up)} = ${world}[1] / max(length(${world}[1]), 1e-9);\n`;
    if (this.scale.hasEndpoints) {
      state.compilationString += `${state._declareOutput(this.scale)} = vec3(length(${world}[0]), length(${world}[1]), length(${world}[2]));\n`;
    }
    return this;
  }
}

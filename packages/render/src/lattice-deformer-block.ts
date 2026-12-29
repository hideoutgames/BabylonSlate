import { VectorSplitterBlock } from "@babylonjs/core/Materials/Node/Blocks/vectorSplitterBlock";
import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterial, NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import type { MaterialPlumbing } from "./material-block-registry";
import { bindMeshLatticeDeformer, hasMeshLatticeDeformer } from "./lattice-deformer-binding";
import { WorldTangentBlock } from "./surface-tangent-block";
import { emitLatticeMirror } from "./surface-facing";
import { ViewVectorBlock } from "./view-vector-block";
import { LATTICE_SAMPLER, LATTICE_UNIFORMS, latticeShaderDeclarations, latticeShaderFunctions } from "./lattice-deformer-shader";

export class LatticeDeformerBlock extends NodeMaterialBlock {
  private scene?: Scene;
  constructor(name: string, scene?: Scene) {
    super(name, NodeMaterialBlockTargets.Vertex);
    this.scene = scene;
    this.registerInput("position", Types.Vector4);
    this.registerInput("normal", Types.Vector4);
    this.registerInput("tangent", Types.Vector4, true);
    this.registerOutput("positionOut", Types.Vector4);
    this.registerOutput("normalOut", Types.Vector4);
    this.registerOutput("tangentOut", Types.Vector4);
  }
  get position() { return this._inputs[0]!; }
  get normal() { return this._inputs[1]!; }
  get tangent() { return this._inputs[2]!; }
  get positionOut() { return this._outputs[0]!; }
  get normalOut() { return this._outputs[1]!; }
  get tangentOut() { return this._outputs[2]!; }
  override getClassName(): string { return "LatticeDeformerBlock"; }
  override _deserialize(data: unknown, scene: Scene, rootUrl: string): void { super._deserialize(data, scene, rootUrl); this.scene = scene; }
  override prepareDefines(defines: NodeMaterialDefines, _material: NodeMaterial, mesh?: AbstractMesh): void {
    defines.setValue("HAPTIC_LATTICE", hasMeshLatticeDeformer(mesh), true);
  }
  /** An instance drawn as a mesh of its own (its winding apart from its source's) binds by its own mesh, not `mesh`, its source. */
  override bind(effect: Effect, _material: NodeMaterial, mesh?: Mesh, subMesh?: SubMesh): void { bindMeshLatticeDeformer(effect, subMesh?.getEffectiveMesh() ?? mesh); }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state.sharedData.blocksWithDefines.push(this);
    state.sharedData.forcedBindableBlocks.push(this);
    const scene = this.scene ?? state.sharedData.nodeMaterial.getScene();
    if (!scene) throw new Error("Lattice block requires its material scene.");
    for (const name of LATTICE_UNIFORMS) if (!state.uniforms.includes(name)) state.uniforms.push(name);
    if (!state.samplers.includes(LATTICE_SAMPLER)) {
      state.samplers.push(LATTICE_SAMPLER);
      state._samplerDeclaration += latticeShaderDeclarations();
    }
    state._emitFunction("hapticLattice", latticeShaderFunctions(scene), "");
    const position = this.position.associatedVariableName, normal = this.normal.associatedVariableName;
    const result = state._getFreeVariableName("hapticLatticeResult");
    const outPosition = this.positionOut.associatedVariableName, outNormal = this.normalOut.associatedVariableName;
    state.compilationString += `${state._declareOutput(this.positionOut)} = ${position};\n${state._declareOutput(this.normalOut)} = ${normal};\n`;
    if (this.tangent.isConnected) state.compilationString += `${state._declareOutput(this.tangentOut)} = ${this.tangent.associatedVariableName};\n`;
    state.compilationString += `#ifdef HAPTIC_LATTICE\nHapticLatticeResult ${result} = hapticLattice(${position}.xyz);\n${outPosition} = vec4(${result}.position,${position}.w);\n${outNormal} = vec4(hapticLatticeNormal(${result}.jacobian,${normal}.xyz),${normal}.w);\n${emitLatticeMirror(state, `${result}.jacobian`)}`;
    // A cage turned inside out mirrors the surface: the handedness turns over with it, as for a mesh's own matrix.
    if (this.tangent.isConnected) state.compilationString += `${this.tangentOut.associatedVariableName} = vec4(hapticLatticeTangent(${result}.jacobian,${this.tangent.associatedVariableName}.xyz,${outNormal}.xyz),determinant(${result}.jacobian) < 0.0 ? -${this.tangent.associatedVariableName}.w : ${this.tangent.associatedVariableName}.w);\n`;
    // A unit normal at every vertex, whatever the mesh's scale: the light block reads how short it gets between them.
    state.compilationString += `#endif\n${outNormal}.xyz /= max(length(${outNormal}.xyz), 1e-9);\n`;
    return this;
  }
}
RegisterClass("BABYLON.LatticeDeformerBlock", LatticeDeformerBlock);

/** Called once after authored WPO; later graph taps see final geometry. */
export function applyLatticeDeformerPlumbing(name: string, created: NodeMaterialBlock[], plumbing: MaterialPlumbing, scene: Scene, includeTangent = false): void {
  if (!plumbing.worldPosition || !plumbing.worldNormal4) return;
  const block = new LatticeDeformerBlock(`${name}_lattice`, scene);
  plumbing.worldPosition.connectTo(block.position); plumbing.worldNormal4.connectTo(block.normal);
  if (includeTangent && plumbing.localTangent && plumbing.world) {
    const tangent = new WorldTangentBlock(`${name}_worldTangent`);
    plumbing.localTangent.connectTo(tangent.tangent); plumbing.world.connectTo(tangent.world);
    tangent.output.connectTo(block.tangent); created.push(tangent);
    const split = new VectorSplitterBlock(`${name}_latticeTangentSplit`);
    block.tangentOut.connectTo(split.xyzw); plumbing.worldTangent = split.xyzOut; plumbing.worldTangent4 = block.tangentOut; created.push(split);
  }
  const normal = new VectorSplitterBlock(`${name}_latticeNormal`);
  block.normalOut.connectTo(normal.xyzw);
  plumbing.worldPosition = block.positionOut; plumbing.worldNormal4 = block.normalOut; plumbing.worldNormal = normal.xyzOut;
  created.push(block, normal);
  if (plumbing.cameraPosition && plumbing.view && plumbing.projection) {
    // The view vector at the deformed position.
    const direction = new ViewVectorBlock(`${name}_latticeViewDirection`);
    block.positionOut.connectTo(direction.worldPosition); plumbing.cameraPosition.connectTo(direction.cameraPosition);
    plumbing.view.connectTo(direction.view); plumbing.projection.connectTo(direction.projection);
    plumbing.viewDirection = direction.output;
    created.push(direction);
  }
}

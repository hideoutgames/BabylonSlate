import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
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

/**
 * A mesh's stored tangent in the world, for the vertex stage: XYZ turned and stretched by the vertex's own matrix (bones
 * and instances included), as a direction in the surface is, and W its handedness, turned over where that matrix mirrors.
 */
export class WorldTangentBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Vertex);
    this.registerInput("tangent", Types.Vector4);
    this.registerInput("world", Types.Matrix);
    this.registerOutput("output", Types.Vector4);
  }
  get tangent() { return this._inputs[0]!; }
  get world() { return this._inputs[1]!; }
  get output() { return this._outputs[0]!; }
  override getClassName(): string { return "WorldTangentBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const out = this.output.associatedVariableName, tangent = this.tangent.associatedVariableName;
    const world = `mat3(${this.world.associatedVariableName})`;
    state.compilationString += `${state._declareOutput(this.output)} = vec4(0.0);\n#ifdef TANGENT\n`
      + `${out} = vec4(${world} * ${tangent}.xyz, determinant(${world}) < 0.0 ? -${tangent}.w : ${tangent}.w);\n#endif\n`;
    return this;
  }
}
RegisterClass("BABYLON.WorldTangentBlock", WorldTangentBlock);

/**
 * Normal Map's result: along the mesh's own tangents where it has them (Babylon's `TANGENT` define), else `derived`,
 * Babylon's frame from the change of position and UV per pixel. The tangents lie along the mesh's first UV set, so a map
 * laid out by any other UV (`mapUv` not `meshUv`) keeps the derived frame, as does a vertex whose tangent is no direction.
 */
export class StoredTangentNormalBlock extends NodeMaterialBlock {
  /** The pin the map's UV is wired into, and the mesh's own first UV set. */
  mapUv: NodeMaterialConnectionPoint | null = null;
  meshUv: NodeMaterialConnectionPoint | null = null;

  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.registerInput("derived", Types.Vector4);
    this.registerInput("packed", Types.Vector3);
    this.registerInput("worldNormal", Types.Vector4);
    this.registerInput("worldTangent", Types.Vector4);
    this.registerOutput("output", Types.Vector3);
  }
  get derived() { return this._inputs[0]!; }
  /** The map's colour with its Strength applied. */
  get packed() { return this._inputs[1]!; }
  /** The unit normal the derived frame is built around. */
  get worldNormal() { return this._inputs[2]!; }
  /** `WorldTangentBlock`'s tangent and handedness. */
  get worldTangent() { return this._inputs[3]!; }
  get output() { return this._outputs[0]!; }
  override getClassName(): string { return "StoredTangentNormalBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const out = this.output.associatedVariableName;
    state.compilationString += `${state._declareOutput(this.output)} = ${this.derived.associatedVariableName}.xyz;\n`;
    if (!this.meshUv || this.mapUv?.connectedPoint !== this.meshUv) return this;
    const n = `${this.worldNormal.associatedVariableName}.xyz`, stored = this.worldTangent.associatedVariableName;
    const t = state._getFreeVariableName("storedTangent"), length = state._getFreeVariableName("storedTangentLength"), m = state._getFreeVariableName("storedMap");
    // Green points toward the image's top, which is where glTF's bitangent, cross(normal, tangent) by its handedness, points.
    state.compilationString += `#ifdef TANGENT\nvec3 ${t} = ${stored}.xyz - ${n} * dot(${n}, ${stored}.xyz);\nfloat ${length} = length(${t});\n`
      + `if (${length} > 1e-6) {\n${t} /= ${length};\nvec3 ${m} = ${this.packed.associatedVariableName} * 2.0 - 1.0;\n`
      + `${out} = normalize(${t} * ${m}.x + cross(${n}, ${t}) * (${stored}.w < 0.0 ? -${m}.y : ${m}.y) + ${n} * ${m}.z);\n}\n#endif\n`;
    return this;
  }
}
RegisterClass("BABYLON.StoredTangentNormalBlock", StoredTangentNormalBlock);

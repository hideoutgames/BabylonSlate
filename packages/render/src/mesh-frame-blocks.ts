import { NodeMaterialBlockConnectionPointTypes as Types } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { drawBatchMember, type DrawBatchShared } from "./draw-batch-world-block";
import { meshComponentBounds } from "./mesh-component-bounds";
import { meshFileAxes, meshFileMatrix } from "./mesh-file-axes";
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
 * A mesh's component in the world, with the box and the sphere around it, and the mesh's vertices in the component's
 * space. In the vertex stage, where an instance's own matrix is. An imported model's own nodes and Import Scale are in
 * the mesh's matrix: they are taken out of it (`meshFileAxes`) and put on the vertices (`meshFileMatrix`), so "local" is
 * the component's space for a Model as for a shape. One block serves every node of a Material that reads it, and writes
 * only what they read.
 */
export class MeshAxesBlock extends NodeMaterialBlock {
  private axesUniform = "";
  private fileUniform = "";
  /** The bounds in the component's space (`meshComponentBounds`): their middle and radius, and half their size. */
  private sphereUniform = "";
  private extentUniform = "";
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Vertex);
    this.registerInput("world", Types.Matrix);
    this.registerInput("position", Types.Vector3, true);
    this.registerInput("normal", Types.Vector3, true);
    this.registerOutput("worldUp", Types.Vector3);
    this.registerOutput("worldScale", Types.Vector3);
    this.registerOutput("localPosition", Types.Vector3);
    this.registerOutput("localNormal", Types.Vector3);
    for (const row of ["X", "Y", "Z"]) this.registerOutput(`componentRow${row}`, Types.Vector4);
    this.registerOutput("componentOrigin", Types.Vector3);
    this.registerOutput("boundsCenter", Types.Vector3);
    this.registerOutput("boundsExtent", Types.Vector3);
    this.registerOutput("boundsRadius", Types.Float);
  }
  get world() { return this._inputs[0]!; }
  /** The mesh's own vertex, as its file has it. */
  get position() { return this._inputs[1]!; }
  get normal() { return this._inputs[2]!; }
  /** The way the component's up axis points in the world. */
  get up() { return this._outputs[0]!; }
  /** How long each of the component's axes is in the world. */
  get scale() { return this._outputs[1]!; }
  get localPosition() { return this._outputs[2]!; }
  get localNormal() { return this._outputs[3]!; }
  /** The three rows that take a place in the component to the world, its origin last (`space-transform-blocks.ts`). */
  get rows() { return this._outputs.slice(4, 7); }
  /** Where the component stands, from the eye's origin. */
  get origin() { return this._outputs[7]!; }
  /** The middle of what it draws, from there too. */
  get center() { return this._outputs[8]!; }
  /** Half the size, along the world's axes, of the box that holds it as it is turned. */
  get extent() { return this._outputs[9]!; }
  get radius() { return this._outputs[10]!; }
  override getClassName(): string { return "MeshAxesBlock"; }
  override bind(effect: Effect, _material: NodeMaterial, drawn?: AbstractMesh): void {
    const mesh = drawn && drawBatchMember(drawn);
    if (this.axesUniform) effect.setMatrix(this.axesUniform, mesh ? meshFileAxes(mesh) : Matrix.IdentityReadOnly);
    if (this.fileUniform) effect.setMatrix(this.fileUniform, mesh ? meshFileMatrix(mesh) : Matrix.IdentityReadOnly);
    if (!mesh || !(this.sphereUniform || this.extentUniform)) return;
    const bounds = meshComponentBounds(mesh), { center, extent } = bounds;
    if (this.sphereUniform) effect.setFloat4(this.sphereUniform, center.x, center.y, center.z, this.radius.hasEndpoints ? bounds.radius : 0);
    if (this.extentUniform) effect.setFloat3(this.extentUniform, extent.x, extent.y, extent.z);
  }
  /** Every number `bind` sets of `mesh`: meshes that have the same may share a draw (`markDrawBatchMaterial`). */
  readonly shared: DrawBatchShared = (mesh, put) => {
    if (this.axesUniform) for (const value of meshFileAxes(mesh).asArray()) put(value);
    if (this.fileUniform) for (const value of meshFileMatrix(mesh).asArray()) put(value);
    if (!(this.sphereUniform || this.extentUniform)) return;
    const bounds = meshComponentBounds(mesh), { center, extent } = bounds;
    if (this.sphereUniform) { put(center.x); put(center.y); put(center.z); if (this.radius.hasEndpoints) put(bounds.radius); }
    if (this.extentUniform) { put(extent.x); put(extent.y); put(extent.z); }
  };
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const uniform = (name: string, type = Types.Matrix) => {
      const own = state._getFreeVariableName(name);
      state._emitUniformFromString(own, type);
      return own;
    };
    const rows = this.rows.filter((row) => row.hasEndpoints);
    const { origin, center, extent, radius } = this;
    const inWorld = [this.up, this.scale, origin, center, extent, radius, ...rows].some((output) => output.hasEndpoints);
    this.axesUniform = inWorld ? uniform("hapticFileAxes") : "";
    this.fileUniform = this.localPosition.hasEndpoints || this.localNormal.hasEndpoints ? uniform("hapticFileMatrix") : "";
    this.sphereUniform = center.hasEndpoints || radius.hasEndpoints ? uniform("hapticBoundsSphere", Types.Vector4) : "";
    this.extentUniform = extent.hasEndpoints || radius.hasEndpoints ? uniform("hapticBoundsExtent", Types.Vector3) : "";
    state.sharedData.forcedBindableBlocks.push(this);
    if (inWorld) {
      const world = state._getFreeVariableName("componentAxes");
      state.compilationString += `mat4 ${world} = ${this.world.associatedVariableName} * ${this.axesUniform};\n`;
      if (this.up.hasEndpoints) state.compilationString += `${state._declareOutput(this.up)} = ${world}[1].xyz / max(length(${world}[1].xyz), 1e-9);\n`;
      if (this.scale.hasEndpoints) {
        state.compilationString += `${state._declareOutput(this.scale)} = vec3(length(${world}[0].xyz), length(${world}[1].xyz), length(${world}[2].xyz));\n`;
      }
      if (origin.hasEndpoints) state.compilationString += `${state._declareOutput(origin)} = ${world}[3].xyz;\n`;
      if (center.hasEndpoints) state.compilationString += `${state._declareOutput(center)} = (${world} * vec4(${this.sphereUniform}.xyz, 1.0)).xyz;\n`;
      // The box that holds a turned box, and as Unreal has it, no sphere that is larger than the box's own.
      const box = [0, 1, 2].map((axis) => `abs(${world}[${axis}].xyz) * ${this.extentUniform}.${"xyz"[axis]}`).join(" + ");
      if (extent.hasEndpoints) state.compilationString += `${state._declareOutput(extent)} = ${box};\n`;
      if (radius.hasEndpoints) {
        const longest = [0, 1, 2].map((axis) => `length(${world}[${axis}].xyz)`);
        state.compilationString += `${state._declareOutput(radius)} = min(${this.sphereUniform}.w * max(${longest[0]}, max(${longest[1]}, ${longest[2]})), length(${box}));\n`;
      }
      for (const row of rows) {
        const axis = "xyz"[this.rows.indexOf(row)]!;
        state.compilationString += `${state._declareOutput(row)} = vec4(${[0, 1, 2, 3].map((column) => `${world}[${column}].${axis}`).join(", ")});\n`;
      }
    }
    if (this.localPosition.hasEndpoints) {
      state.compilationString += `${state._declareOutput(this.localPosition)} = (${this.fileUniform} * vec4(${this.position.associatedVariableName}, 1.0)).xyz;\n`;
    }
    if (this.localNormal.hasEndpoints) {
      // By the inverse turned over, which keeps a normal square to a surface that its file stretches: for three columns
      // their cross products, and their side where the file mirrors.
      const [turn, normal] = ["fileTurn", "componentNormal"].map((name) => state._getFreeVariableName(name)), own = this.normal.associatedVariableName;
      state.compilationString += `mat3 ${turn} = mat3(${this.fileUniform});\n`
        + `vec3 ${normal} = cross(${turn}[1], ${turn}[2]) * ${own}.x + cross(${turn}[2], ${turn}[0]) * ${own}.y + cross(${turn}[0], ${turn}[1]) * ${own}.z;\n`
        + `${normal} *= dot(${turn}[0], cross(${turn}[1], ${turn}[2])) < 0.0 ? -1.0 : 1.0;\n`
        + `${state._declareOutput(this.localNormal)} = ${normal} / max(length(${normal}), 1e-9);\n`;
    }
    return this;
  }
}

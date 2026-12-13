import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";

/**
 * The unit view vector at a surface point P, toward the viewer: `normalize(eye - P)` under a perspective projection,
 * and the parallel camera vector (minus the camera's forward axis) under an orthographic one, where every pixel's ray
 * is parallel. The one definition the surface plumbing's View Direction, Fresnel, the lighting's V and the decal
 * projection share. A uniform-driven select, no define: `projection[3][3]` is 1 for an orthographic projection and 0
 * for a perspective one (reverse or infinite depth too), and the view matrix's third row is the camera's forward axis
 * in world space (Babylon is left-handed, the camera looks along view +Z). Rotation only, so it holds under the
 * floating origin's eye-relative view matrix. One return, no early one: decal programs include it
 * (`decal-projection-block.ts` on ANGLE's Direct3D 11 back end).
 */
export const HAPTIC_VIEW_VECTOR_GLSL = `vec3 hapticViewVector(vec3 eye, vec3 P, mat4 view, mat4 projection) {
  return projection[3][3] > 0.5 ? -normalize(vec3(view[0][2], view[1][2], view[2][2])) : normalize(eye - P);
}
`;

/** Emits `hapticViewVector` once into the stage `state` builds. */
export function emitViewVectorFunction(state: NodeMaterialBuildState): void {
  state._emitFunction("hapticViewVector", HAPTIC_VIEW_VECTOR_GLSL, "// Haptic view vector");
}

/**
 * `hapticViewVector` as a block: neutral, so a vertex reader (World Position Offset) builds it in the vertex stage and a
 * fragment reader per pixel from the interpolated world position, never an interpolated direction.
 */
export class ViewVectorBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Neutral);
    this.registerInput("worldPosition", Types.Vector4);
    this.registerInput("cameraPosition", Types.Vector3);
    this.registerInput("view", Types.Matrix);
    this.registerInput("projection", Types.Matrix);
    this.registerOutput("output", Types.Vector3);
  }

  override getClassName(): string {
    return "ViewVectorBlock";
  }

  get worldPosition(): NodeMaterialConnectionPoint { return this._inputs[0]!; }
  get cameraPosition(): NodeMaterialConnectionPoint { return this._inputs[1]!; }
  get view(): NodeMaterialConnectionPoint { return this._inputs[2]!; }
  get projection(): NodeMaterialConnectionPoint { return this._inputs[3]!; }
  get output(): NodeMaterialConnectionPoint { return this._outputs[0]!; }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    emitViewVectorFunction(state);
    const name = (point: NodeMaterialConnectionPoint) => point.associatedVariableName;
    state.compilationString += `${state._declareOutput(this.output)} = hapticViewVector(${name(this.cameraPosition)}, ${name(this.worldPosition)}.xyz, ${name(this.view)}, ${name(this.projection)});\n`;
    return this;
  }
}
RegisterClass("BABYLON.ViewVectorBlock", ViewVectorBlock);

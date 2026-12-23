import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import { DRAW_BATCH_TINT_KIND, drawBatchValue } from "./draw-batch-world-block";
import { overlayVisualStyle } from "./overlay-visual-style";

/** Per-component values on an otherwise shared, immutable authored material. */
export class OverlayStyleBlock extends NodeMaterialBlock {
  private uniform = "";
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.registerOutput("rgba", Types.Color4);
    this.registerOutput("linearRgb", Types.Color3);
    this.registerOutput("alpha", Types.Float);
  }
  get rgba() { return this._outputs[0]!; }
  /** The tint decoded, to multiply linear colour the output encodes for display afterwards. */
  get linearRgb() { return this._outputs[1]!; }
  get alpha() { return this._outputs[2]!; }
  override getClassName(): string { return "OverlayStyleBlock"; }
  override bind(effect: Effect, _material: NodeMaterial, mesh?: Mesh): void {
    const { opacity, tint } = overlayVisualStyle(mesh);
    effect.setFloat4(this.uniform, tint[0], tint[1], tint[2], tint[3] * opacity);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    this.uniform = state._getFreeVariableName("overlayVisualTint");
    state._emitUniformFromString(this.uniform, Types.Vector4);
    state.sharedData.forcedBindableBlocks.push(this);
    // The component's tint: bound, or a draw batch's own per vertex.
    const value = drawBatchValue(state, DRAW_BATCH_TINT_KIND, this.uniform);
    state.compilationString += `${state._declareOutput(this.rgba)} = ${value};\n`;
    if (this.linearRgb.hasEndpoints) {
      state._emitFunctionFromInclude("helperFunctions", `//${this.name}`);
      state.compilationString += `${state._declareOutput(this.linearRgb)} = toLinearSpace(${value}.rgb);\n`;
    }
    state.compilationString += `${state._declareOutput(this.alpha)} = ${value}.a;\n`;
    return this;
  }
}
RegisterClass("BABYLON.OverlayStyleBlock", OverlayStyleBlock);

import { NodeMaterialBlockConnectionPointTypes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { ImageSourceBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/imageSourceBlock";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import { NodeMaterialConnectionPointDirection, type NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import { NodeMaterialConnectionPointCustomObject } from "@babylonjs/core/Materials/Node/nodeMaterialConnectionPointCustomObject";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { gameTextureSize } from "./nearest-textures";

/**
 * Texture Size: the width and height of the texture its source draws, and one over each. A uniform, not GLSL's
 * `textureSize`: that is the size of the upload, which the editor can make smaller than the game's (Editor Texture LOD).
 */
export class TextureSizeBlock extends NodeMaterialBlock {
  private uniformName = "";
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Neutral);
    this.registerInput("source", NodeMaterialBlockConnectionPointTypes.Object, false, NodeMaterialBlockTargets.VertexAndFragment,
      new NodeMaterialConnectionPointCustomObject("source", this, NodeMaterialConnectionPointDirection.Input, ImageSourceBlock, "ImageSourceBlock"));
    this.registerOutput("size", NodeMaterialBlockConnectionPointTypes.Vector2);
    this.registerOutput("texelSize", NodeMaterialBlockConnectionPointTypes.Vector2);
  }
  override getClassName(): string { return "TextureSizeBlock"; }
  get source(): NodeMaterialConnectionPoint { return this._inputs[0]!; }
  get size(): NodeMaterialConnectionPoint { return this._outputs[0]!; }
  get texelSize(): NodeMaterialConnectionPoint { return this._outputs[1]!; }
  override bind(effect: Effect, material: NodeMaterial): void {
    const texture = (this._inputs[0]!.connectedPoint?.ownerBlock as ImageSourceBlock | undefined)?.texture;
    const size = texture && gameTextureSize(material.getScene().getEngine(), texture);
    // One that has not loaded has no size yet, and its Material does not draw.
    const width = size?.width || 1, height = size?.height || 1;
    effect.setFloat4(this.uniformName, width, height, 1 / width, 1 / height);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    this.uniformName = state._getFreeVariableName(`${this.name}_pixels`);
    state._emitUniformFromString(this.uniformName, NodeMaterialBlockConnectionPointTypes.Vector4);
    state.sharedData.bindableBlocks.push(this);
    state.compilationString += `${state._declareOutput(this.size)} = ${this.uniformName}.xy;\n${state._declareOutput(this.texelSize)} = ${this.uniformName}.zw;\n`;
    return this;
  }
}

import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import { NodeMaterialConnectionPointDirection, type NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import { NodeMaterialConnectionPointCustomObject } from "@babylonjs/core/Materials/Node/nodeMaterialConnectionPointCustomObject";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import "@babylonjs/core/Shaders/ShadersInclude/helperFunctions";
import { materialTextureLodBias } from "./texture-quality";

/**
 * The cube that Cube Texture Samples read: a Cube Texture Parameter's, or what is picked on a sample. It only holds it: each
 * sample binds it to a sampler of its own.
 */
export class CubeTextureSourceBlock extends NodeMaterialBlock {
  /** A cube, which a Material's texture leases pass on as the `Texture` every other node has (`acquireMaterialTexture`). */
  texture: Texture | null = null;
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.VertexAndFragment);
    this.registerOutput("source", Types.Object, NodeMaterialBlockTargets.VertexAndFragment,
      new NodeMaterialConnectionPointCustomObject("source", this, NodeMaterialConnectionPointDirection.Output, CubeTextureSourceBlock, "CubeTextureSourceBlock"));
  }
  get source(): NodeMaterialConnectionPoint { return this._outputs[0]!; }
  override getClassName(): string { return "CubeTextureSourceBlock"; }
}

/**
 * Cube Texture Sample: the linear color of a cube Texture along a world direction, as `EnvironmentSampleBlock` reads the
 * Scene's with the same axes, at the mip level the GPU picks, or the one wired in. A direction of no length reads along +Z.
 */
export class CubeTextureSampleBlock extends NodeMaterialBlock {
  private sampler = "";
  /** Whether it stores RGBD, whether its colors are encoded for display, and which way its Z goes. */
  private storage = "";
  constructor(name: string, vertex: boolean) {
    super(name, vertex ? NodeMaterialBlockTargets.Vertex : NodeMaterialBlockTargets.Fragment);
    this.registerInput("source", Types.Object, false, NodeMaterialBlockTargets.VertexAndFragment,
      new NodeMaterialConnectionPointCustomObject("source", this, NodeMaterialConnectionPointDirection.Input, CubeTextureSourceBlock, "CubeTextureSourceBlock"));
    this.registerInput("direction", Types.Vector3);
    this.registerInput("lod", Types.Float, true);
    this.registerOutput("rgba", Types.Color4);
    this.registerOutput("rgb", Types.Color3);
    for (const channel of ["r", "g", "b", "a"]) this.registerOutput(channel, Types.Float);
  }
  get source(): NodeMaterialConnectionPoint { return this._inputs[0]!; }
  get direction(): NodeMaterialConnectionPoint { return this._inputs[1]!; }
  get lod(): NodeMaterialConnectionPoint { return this._inputs[2]!; }
  get texture(): Texture | null { return (this.source.connectedPoint?.ownerBlock as CubeTextureSourceBlock | undefined)?.texture ?? null; }
  override getClassName(): string { return "CubeTextureSampleBlock"; }
  override isReady(): boolean { return this.texture?.isReadyOrNotBlocking() !== false; }
  override bind(effect: Effect, material: NodeMaterial): void {
    const texture = this.texture;
    if (!texture) return;
    effect.setTexture(this.sampler, texture);
    const turnedZ = (texture as unknown as { invertZ?: boolean }).invertZ === true;
    effect.setFloat3(this.storage, texture.isRGBD ? 1 : 0, texture.gammaSpace ? 1 : 0, turnedZ !== material.getScene().useRightHandedSystem ? -1 : 1);
    effect.setFloat("hapticTextureLodBias", materialTextureLodBias(material));
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const { blockingBlocks, textureBlocks, bindableBlocks } = state.sharedData;
    blockingBlocks.push(this);
    textureBlocks.push(this as unknown as (typeof textureBlocks)[number]);
    bindableBlocks.push(this);
    this.sampler = state._getFreeVariableName(`${this.name}Cube`);
    this.storage = state._getFreeVariableName("cubeStorage");
    state._emitCubeSampler(this.sampler);
    state._emitUniformFromString(this.storage, Types.Vector3);
    state._emitFunctionFromInclude("helperFunctions", "Cube Texture Sample");
    const along = state._getFreeVariableName("cubeDirection"), color = state._getFreeVariableName("cubeColor");
    let read = `textureLod(${this.sampler}, ${along}, ${this.lod.isConnected ? this.lod.associatedVariableName : "0.0"})`;
    if (!this.lod.isConnected && state.target === NodeMaterialBlockTargets.Fragment) {
      state._emitUniformFromString("hapticTextureLodBias", Types.Float);
      read = `textureCube(${this.sampler}, ${along}, hapticTextureLodBias)`;
    }
    state.compilationString += `vec3 ${along} = clamp(${this.direction.associatedVariableName}, vec3(-1e8), vec3(1e8));\n`
      + `${along} = dot(${along}, ${along}) > 1e-12 ? ${along} * vec3(1.0, 1.0, ${this.storage}.z) : vec3(0.0, 0.0, ${this.storage}.z);\n`
      + `vec4 ${color} = ${read};\n`
      + `if (${this.storage}.x > 0.5) { ${color} = vec4(fromRGBD(${color}), 1.0); } else if (${this.storage}.y > 0.5) { ${color}.rgb = toLinearSpace(${color}.rgb); }\n`;
    for (const output of this._outputs)
      if (output.hasEndpoints) state.compilationString += `${state._declareOutput(output)} = ${color}.${output.name};\n`;
    return this;
  }
}
RegisterClass("BABYLON.CubeTextureSourceBlock", CubeTextureSourceBlock);
RegisterClass("BABYLON.CubeTextureSampleBlock", CubeTextureSampleBlock);

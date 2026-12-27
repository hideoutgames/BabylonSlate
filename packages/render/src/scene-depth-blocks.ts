import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterial, NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import { sceneDepthForPass } from "./material-scene-depth";

/*
 * Scene Depth, Pixel Depth and Depth Fade in a Surface Material. All three measure along the camera's forward axis, in
 * world units (Distance), and Depth is that distance between the camera's near (0) and far (1) planes, as the
 * Post-Process Scene Depth gives it. Without a depth to read (`sceneDepthForPass`) nothing is behind the surface: Scene
 * Depth reads the far plane and Depth Fade is 1.
 */

/** The pass drawn has the solid scene's depth. */
export const SCENE_DEPTH_DEFINE = "HAPTIC_SCENE_DEPTH";
const SAMPLER = "hapticSceneDepthSampler";
/** The projection's z terms (row 2 and 3, columns 2 and 3), which turn a raw depth back into a view depth. */
const PROJECTION_UNIFORM = "hapticSceneDepthProjection";
/** What a raw depth holds besides the distance, along NDC x and y: an oblique near plane's (a Portal's view), else 0. */
const SLOPE_UNIFORM = "hapticSceneDepthSlope";
/** Raw depth to NDC z: (scale, offset). */
const RANGE_UNIFORM = "hapticSceneDepthRange";

/**
 * `hapticSceneZ` is the view depth of the solid scene at a pixel. `hapticSceneBehind` is that of what lies behind a
 * surface `own` deep at this pixel: at the edge of something in front of the surface, a multisampled pixel's one depth
 * sample can be that object's, so the farthest neighbour behind the surface stands in, and with none of them behind
 * it, nothing is (`far`). Otherwise a foam line would outline every object in front of the surface.
 */
const HELPERS = `
float hapticSceneZ(ivec2 pixel) {
  ivec2 size = textureSize(${SAMPLER}, 0);
  float ndc = texelFetch(${SAMPLER}, clamp(pixel, ivec2(0), size - ivec2(1)), 0).r * ${RANGE_UNIFORM}.x + ${RANGE_UNIFORM}.y;
  ndc -= dot(${SLOPE_UNIFORM}, (vec2(pixel) + 0.5) / vec2(size) * 2.0 - 1.0);
  vec4 p = ${PROJECTION_UNIFORM};
  float w = ndc * p.y - p.x;
  return abs((p.z - ndc * p.w) / (abs(w) > 1e-12 ? w : 1e-12));
}
float hapticSceneBehind(float own, float far) {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  float z = hapticSceneZ(pixel);
  if (z >= own) return min(z, far);
  float behind = max(max(hapticSceneZ(pixel + ivec2(1, 0)), hapticSceneZ(pixel - ivec2(1, 0))),
    max(hapticSceneZ(pixel + ivec2(0, 1)), hapticSceneZ(pixel - ivec2(0, 1))));
  return behind >= own ? min(behind, far) : far;
}
`;

abstract class SceneDepthReaderBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.registerInput("worldPosition", Types.Vector4);
    this.registerInput("view", Types.Matrix);
    this.registerInput("camera", Types.Vector4);
  }
  get worldPosition(): NodeMaterialConnectionPoint { return this._inputs[0]!; }
  get view(): NodeMaterialConnectionPoint { return this._inputs[1]!; }
  /** Babylon's camera parameters: y the near plane, z the far. */
  get camera(): NodeMaterialConnectionPoint { return this._inputs[2]!; }
  /** This surface's own view depth. */
  protected own(): string { return `abs((${this.view.associatedVariableName} * vec4(${this.worldPosition.associatedVariableName}.xyz, 1.0)).z)`; }
  protected far(): string { return `${this.camera.associatedVariableName}.z`; }
  /** A distance between the near and far planes, 0 to 1. */
  protected normalized(distance: string): string {
    const camera = this.camera.associatedVariableName;
    return `((${distance}) - ${camera}.y) / (${camera}.z - ${camera}.y)`;
  }
  protected declare(state: NodeMaterialBuildState, output: NodeMaterialConnectionPoint, value: string): string {
    return output.hasEndpoints ? `${state._declareOutput(output)} = ${value};\n` : "";
  }
  /** Declares the sampler, its uniforms and helpers, and has the pass's depth bound with every draw. */
  protected readDepth(state: NodeMaterialBuildState): void {
    state.sharedData.blocksWithDefines.push(this);
    state.sharedData.bindableBlocks.push(this);
    state._emitUniformFromString(PROJECTION_UNIFORM, Types.Vector4, SCENE_DEPTH_DEFINE);
    state._emitUniformFromString(RANGE_UNIFORM, Types.Vector2, SCENE_DEPTH_DEFINE);
    state._emitUniformFromString(SLOPE_UNIFORM, Types.Vector2, SCENE_DEPTH_DEFINE);
    if (!state.samplers.includes(SAMPLER)) {
      state.samplers.push(SAMPLER);
      state._samplerDeclaration += `#ifdef ${SCENE_DEPTH_DEFINE}\nuniform highp sampler2D ${SAMPLER};\n#endif\n`;
    }
    state._emitFunction("hapticSceneBehind", `#ifdef ${SCENE_DEPTH_DEFINE}\n${HELPERS}#endif\n`, "");
  }
  override prepareDefines(defines: NodeMaterialDefines, material: NodeMaterial): void {
    const scene = material.getScene();
    defines.setValue(SCENE_DEPTH_DEFINE, sceneDepthForPass(scene, scene.getEngine().currentRenderPassId) !== null, true);
  }
  override bind(effect: Effect, material: NodeMaterial): void {
    const scene = material.getScene(), engine = scene.getEngine();
    const depth = sceneDepthForPass(scene, engine.currentRenderPassId);
    if (!depth) return;
    effect.setTexture(SAMPLER, depth.texture);
    const m = scene.getProjectionMatrix().m;
    effect.setFloat4(PROJECTION_UNIFORM, m[10]!, m[11]!, m[14]!, m[15]!);
    // Perspective alone: an oblique near plane tilts the depth by the view's x and y, which NDC holds over the distance.
    effect.setFloat2(SLOPE_UNIFORM, m[11] ? m[2]! / (m[0] || 1) : 0, m[11] ? m[6]! / (m[5] || 1) : 0);
    if (engine.isNDCHalfZRange) effect.setFloat2(RANGE_UNIFORM, 1, 0);
    else effect.setFloat2(RANGE_UNIFORM, 2, -1);
  }
}

/** Scene Depth: the solid scene behind this pixel, or at a screen UV (V = 0 at the top). */
export class SurfaceSceneDepthBlock extends SceneDepthReaderBlock {
  constructor(name: string) {
    super(name);
    this.registerInput("uv", Types.Vector2, true);
    this.registerOutput("depth", Types.Float);
    // Not "distance": the output's name is its shader variable's, which would hide GLSL's own function.
    this.registerOutput("viewDistance", Types.Float);
  }
  get uv(): NodeMaterialConnectionPoint { return this._inputs[3]!; }
  get depth(): NodeMaterialConnectionPoint { return this._outputs[0]!; }
  get distance(): NodeMaterialConnectionPoint { return this._outputs[1]!; }
  override getClassName(): string { return "SurfaceSceneDepthBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    this.readDepth(state);
    const z = state._getFreeVariableName("sceneZ");
    const uv = this.uv.associatedVariableName;
    const read = this.uv.isConnected
      ? `min(hapticSceneZ(ivec2(vec2(${uv}.x, 1.0 - ${uv}.y) * vec2(textureSize(${SAMPLER}, 0)))), ${this.far()})`
      : `hapticSceneBehind(${this.own()}, ${this.far()})`;
    state.compilationString += `float ${z} = ${this.far()};\n#ifdef ${SCENE_DEPTH_DEFINE}\n${z} = ${read};\n#endif\n`
      + this.declare(state, this.depth, this.normalized(z)) + this.declare(state, this.distance, z);
    return this;
  }
}
RegisterClass("BABYLON.SurfaceSceneDepthBlock", SurfaceSceneDepthBlock);

/** Pixel Depth: this surface's own depth, in every pass. */
export class PixelDepthBlock extends SceneDepthReaderBlock {
  constructor(name: string) {
    super(name);
    this.registerOutput("depth", Types.Float);
    // Not "distance": the output's name is its shader variable's, which would hide GLSL's own function.
    this.registerOutput("viewDistance", Types.Float);
  }
  get depth(): NodeMaterialConnectionPoint { return this._outputs[0]!; }
  get distance(): NodeMaterialConnectionPoint { return this._outputs[1]!; }
  override getClassName(): string { return "PixelDepthBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state.compilationString += this.declare(state, this.depth, this.normalized(this.own())) + this.declare(state, this.distance, this.own());
    return this;
  }
}
RegisterClass("BABYLON.PixelDepthBlock", PixelDepthBlock);

/** Depth Fade: 0 where the surface touches what is behind it, 1 from `distance` world units behind it on. */
export class DepthFadeBlock extends SceneDepthReaderBlock {
  constructor(name: string) {
    super(name);
    this.registerInput("distance", Types.Float);
    this.registerOutput("fade", Types.Float);
  }
  get distance(): NodeMaterialConnectionPoint { return this._inputs[3]!; }
  get fade(): NodeMaterialConnectionPoint { return this._outputs[0]!; }
  override getClassName(): string { return "DepthFadeBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    this.readDepth(state);
    const own = state._getFreeVariableName("ownZ"), fade = this.fade.associatedVariableName;
    state.compilationString += `${state._declareOutput(this.fade)} = 1.0;\n#ifdef ${SCENE_DEPTH_DEFINE}\nfloat ${own} = ${this.own()};\n`
      + `${fade} = clamp((hapticSceneBehind(${own}, ${this.far()}) - ${own}) / max(${this.distance.associatedVariableName}, 0.0001), 0.0, 1.0);\n#endif\n`;
    return this;
  }
}
RegisterClass("BABYLON.DepthFadeBlock", DepthFadeBlock);

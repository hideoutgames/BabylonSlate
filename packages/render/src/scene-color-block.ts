import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterial, NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import type { Effect } from "@babylonjs/core/Materials/effect";
import "@babylonjs/core/Shaders/ShadersInclude/helperFunctions";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import { emitSceneFogFactor, emitSceneFogTint } from "./scene-fog-block";
import { sceneColorForPass } from "./water-scene-copy";

/** The pass drawn has the solid scene's color to read. */
export const SCENE_COLOR_DEFINE = "HAPTIC_SCENE_COLOR";
const SAMPLER = "hapticSceneColorSampler";
/** 1 / the pass's size in pixels. */
const PIXEL_UNIFORM = "hapticSceneColorPixel";
/** The color is a plain copy of the target the pass draws into (`TargetSceneColorEntry`). */
const OWN_DEFINE = "HAPTIC_SCENE_COLOR_OWN";
/** The part of that copy the pass drew; whether it holds display color, and its alpha where nothing drew (-1: it marks nothing). */
const WITHIN_UNIFORM = "hapticSceneColorWithin", HOLDS_UNIFORM = "hapticSceneColorHolds";

/**
 * Scene Color in a Surface Material: the linear color of the solid scene behind this pixel, or at a screen UV (V = 0 at
 * the top); black where the pass has none. A Translucent surface gets the scene's fog of its own after the graph
 * (`SceneFogBlock`), over a color that has all its fog already, so the block takes that much off it first: light that
 * comes through a clear pane is fogged once, however much of it the graph lets through.
 */
export class SurfaceSceneColorBlock extends NodeMaterialBlock {
  /** Whether the surface's own fog goes toward the fog's color, as a Translucent one's does. */
  private readonly fogged: boolean;
  constructor(name: string, fogged: boolean) {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.fogged = fogged;
    this.registerInput("worldPosition", Types.Vector4);
    this.registerInput("view", Types.Matrix);
    this.registerInput("uv", Types.Vector2, true);
    this.registerOutput("rgba", Types.Color4);
    this.registerOutput("rgb", Types.Color3);
    this.registerOutput("a", Types.Float);
  }
  get worldPosition(): NodeMaterialConnectionPoint { return this._inputs[0]!; }
  get view(): NodeMaterialConnectionPoint { return this._inputs[1]!; }
  get uv(): NodeMaterialConnectionPoint { return this._inputs[2]!; }
  get rgba(): NodeMaterialConnectionPoint { return this._outputs[0]!; }
  get rgb(): NodeMaterialConnectionPoint { return this._outputs[1]!; }
  get a(): NodeMaterialConnectionPoint { return this._outputs[2]!; }
  override getClassName(): string { return "SurfaceSceneColorBlock"; }
  override prepareDefines(defines: NodeMaterialDefines, material: NodeMaterial): void {
    const scene = material.getScene();
    const copy = sceneColorForPass(scene, scene.getEngine().currentRenderPassId);
    defines.setValue(SCENE_COLOR_DEFINE, copy !== null, true);
    defines.setValue(OWN_DEFINE, copy !== null && "own" in copy, true);
  }
  override bind(effect: Effect, material: NodeMaterial): void {
    const scene = material.getScene();
    const copy = sceneColorForPass(scene, scene.getEngine().currentRenderPassId);
    if (!copy) return;
    effect.setTexture(SAMPLER, copy.texture);
    effect.setFloat2(PIXEL_UNIFORM, copy.invSize[0], copy.invSize[1]);
    if (!("own" in copy)) return;
    const { within, encoded, openAlpha } = copy.own;
    effect.setFloat4(WITHIN_UNIFORM, within[0], within[1], within[2], within[3]);
    effect.setFloat2(HOLDS_UNIFORM, encoded ? 1 : 0, openAlpha ?? -1);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state.sharedData.blocksWithDefines.push(this);
    // A resized view binds another texture, which a frozen Material would miss.
    state.sharedData.forcedBindableBlocks.push(this);
    state._emitUniformFromString(PIXEL_UNIFORM, Types.Vector2, SCENE_COLOR_DEFINE);
    state._emitUniformFromString(WITHIN_UNIFORM, Types.Vector4, OWN_DEFINE);
    state._emitUniformFromString(HOLDS_UNIFORM, Types.Vector2, OWN_DEFINE);
    state._emitFunctionFromInclude("helperFunctions", "Scene Color decoding");
    if (!state.samplers.includes(SAMPLER)) {
      state.samplers.push(SAMPLER);
      state._samplerDeclaration += `#ifdef ${SCENE_COLOR_DEFINE}\nuniform highp sampler2D ${SAMPLER};\n#endif\n`;
    }
    const color = state._getFreeVariableName("sceneColor"), held = state._getFreeVariableName("sceneColorHeld"), uv = this.uv.associatedVariableName;
    // The copy's own first row is the bottom one. Its alpha is water's: the distance behind the pixel.
    const at = this.uv.isConnected ? `vec2(${uv}.x, 1.0 - ${uv}.y)` : `gl_FragCoord.xy * ${PIXEL_UNIFORM}`;
    let unfogged = "";
    if (this.fogged) {
      emitSceneFogFactor(state);
      emitSceneFogTint(state);
      const from = state._getFreeVariableName("sceneColorFrom"), keep = state._getFreeVariableName("sceneColorKeep");
      unfogged = `#ifdef FOG\nvec3 ${from} = (${this.view.associatedVariableName} * vec4(${this.worldPosition.associatedVariableName}.xyz, 1.0)).xyz;\n`
        + `float ${keep} = max(sceneFogKeep(${from}), 0.01);\n${color} = (${color} - sceneFogTint(${from}) * (1.0 - ${keep})) / ${keep};\n#endif\n`;
    }
    state.compilationString += `vec3 ${color} = vec3(0.0);\n#ifdef ${SCENE_COLOR_DEFINE}\n#ifdef ${OWN_DEFINE}\n`
      + `vec4 ${held} = textureLod(${SAMPLER}, clamp(${at}, ${WITHIN_UNIFORM}.xy, ${WITHIN_UNIFORM}.zw), 0.0);\n`
      // Nothing drew there: the pixel stays open, for what shows in the picture's place to show through this surface too.
      + `if (abs(${held}.a - ${HOLDS_UNIFORM}.y) < 0.5) discard;\n${color} = ${HOLDS_UNIFORM}.x > 0.5 ? toLinearSpace(${held}.rgb) : ${held}.rgb;\n`
      + `#else\n${color} = textureLod(${SAMPLER}, ${at}, 0.0).rgb;\n#endif\n${unfogged}#endif\n`;
    for (const [output, value] of [[this.rgba, `vec4(${color}, 1.0)`], [this.rgb, color], [this.a, "1.0"]] as const)
      if (output.hasEndpoints) state.compilationString += `${state._declareOutput(output)} = ${value};\n`;
    return this;
  }
}
RegisterClass("BABYLON.SurfaceSceneColorBlock", SurfaceSceneColorBlock);

import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterial, NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { GetFogState } from "@babylonjs/core/Materials/materialHelper.functions";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import "@babylonjs/core/Shaders/ShadersInclude/fogFragmentDeclaration";
import "@babylonjs/core/Shaders/ShadersInclude/helperFunctions";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { isTwoDViewCamera } from "./ortho-depth-fit";
import { skyFogGlow } from "./sky-fog";

/** The scene's fog (mode, start, end, density), for Babylon's fog factor (`emitSceneFogFactor`). */
const SCENE_FOG_UNIFORM = "sceneFogInfo";
/** The scene's fog colour, linear, as surfaces mix toward it (`sceneFogTint` adds the sun's glow). */
const SCENE_FOG_COLOR_UNIFORM = "sceneFogColor";
/** What fog that takes the sky's colour adds towards the sun, linear, and the direction to the sun in view space. */
const SCENE_FOG_GLOW_UNIFORM = "sceneFogGlow";
const SCENE_FOG_SUN_UNIFORM = "sceneFogToSun";
const linearFog = new Color3();
const viewSun = new Vector3();

/**
 * Binds `SCENE_FOG_UNIFORM`: none (mode 0) in a 2D view, whose camera stands hundreds of metres back in front of
 * everything it shows. Allocation-free.
 */
export function bindSceneFog(effect: Effect, scene: Scene): void {
  if (scene.activeCamera && isTwoDViewCamera(scene.activeCamera)) effect.setFloat4(SCENE_FOG_UNIFORM, 0, 0, 0, 0);
  else effect.setFloat4(SCENE_FOG_UNIFORM, scene.fogMode, scene.fogStart, scene.fogEnd, scene.fogDensity);
}

/** Binds what `sceneFogTint` reads: the scene's fog colour, linear as the shader's `toLinearSpace` makes it, and the sky's glow. Allocation-free. */
export function bindSceneFogColor(effect: Effect, scene: Scene): void {
  scene.fogColor.toLinearSpaceToRef(linearFog, scene.getEngine().useExactSrgbConversions);
  effect.setFloat4(SCENE_FOG_COLOR_UNIFORM, linearFog.r, linearFog.g, linearFog.b, 0);
  const sky = skyFogGlow(scene);
  if (!sky) {
    effect.setFloat4(SCENE_FOG_GLOW_UNIFORM, 0, 0, 0, 0);
    effect.setFloat4(SCENE_FOG_SUN_UNIFORM, 0, 0, 0, 0);
    return;
  }
  Vector3.TransformNormalToRef(sky.toSun, scene.getViewMatrix(), viewSun);
  effect.setFloat4(SCENE_FOG_GLOW_UNIFORM, sky.glow.r, sky.glow.g, sky.glow.b, 0);
  effect.setFloat4(SCENE_FOG_SUN_UNIFORM, viewSun.x, viewSun.y, viewSun.z, 0);
}

/** The glow's share at the cosine to the sun: a wide lobe and a narrow one, close to haze's own phase. The shader has the same. */
export function sceneFogGlowShare(cosine: number): number {
  const toward = Math.max(0, cosine) ** 4;
  return 0.4 * toward + 0.6 * toward ** 6;
}

/**
 * Declares how much of a surface the scene's fog keeps, one rule for every surface: Babylon PBR's, the fog factor in
 * linear space, `toLinearSpace(CalcFogFactor(view-space position, SCENE_FOG_UNIFORM))` (`sceneFogKeep`), from the
 * include Babylon's fog uses (emitted once per program). A `vec3` `viewPosition`; meaningful under `FOG`.
 */
export function emitSceneFogFactor(state: NodeMaterialBuildState): void {
  state._emitUniformFromString(SCENE_FOG_UNIFORM, Types.Vector4);
  state._emitFunctionFromInclude("helperFunctions", "");
  state._emitFunctionFromInclude("fogFragmentDeclaration", "", {
    removeUniforms: true, removeVaryings: true, removeIfDef: false,
    replaceStrings: [{ search: /float CalcFogFactor\(\)/, replace: "float CalcFogFactor(vec3 vFogDistance, vec4 vFogInfos)" }],
  });
  state._emitFunction("sceneFogKeep", `#ifdef FOG\nfloat sceneFogKeep(vec3 viewPosition) { return toLinearSpace(CalcFogFactor(viewPosition, ${SCENE_FOG_UNIFORM})); }\n#endif\n`, "");
}

/**
 * Declares the linear colour the scene's fog takes a surface toward along its view ray (`sceneFogTint`): the fog colour,
 * brighter towards the sun where the fog takes the sky's colour, so far ground meets the sky behind it. Meaningful
 * under `FOG`.
 */
export function emitSceneFogTint(state: NodeMaterialBuildState): void {
  for (const uniform of [SCENE_FOG_COLOR_UNIFORM, SCENE_FOG_GLOW_UNIFORM, SCENE_FOG_SUN_UNIFORM]) state._emitUniformFromString(uniform, Types.Vector4);
  state._emitFunction("sceneFogTint", `#ifdef FOG
vec3 sceneFogTint(vec3 viewPosition) {
  float toward = max(dot(viewPosition, ${SCENE_FOG_SUN_UNIFORM}.xyz) / max(length(viewPosition), 0.0001), 0.0);
  toward *= toward;
  toward *= toward;
  float narrow = toward * toward * toward;
  return ${SCENE_FOG_COLOR_UNIFORM}.rgb + ${SCENE_FOG_GLOW_UNIFORM}.rgb * (0.4 * toward + 0.6 * narrow * narrow);
}
#endif
`, "");
}

/**
 * Scene Fog: the scene's fog over a surface's linear colour, by the one rule every surface fogs by (`sceneFogKeep`,
 * Babylon PBR's linear-space fog factor) toward the scene's linear fog colour (`sceneFogTint`). The compiler adds it to every Surface
 * Material; the water nodes that undo or read the fog use the same factor.
 */
export class SceneFogBlock extends NodeMaterialBlock {
  /** The input and output are display-space (the legacy CEL surface's): fogged in linear by the same rule between. */
  displaySpace = false;
  /**
   * What the fog takes the colour toward: the fog colour, or for a colour the blend adds (black) or multiplies the
   * scene by (white), the value that leaves the scene as it is, so the fog hides the blended surface as it hides the
   * scene behind it. Set before the build.
   */
  toward: "fog" | "black" | "white" = "fog";
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.registerInput("input", Types.Color3);
    this.registerInput("worldPosition", Types.Vector4);
    // Optional only where View Position is connected instead.
    this.registerInput("view", Types.Matrix, true);
    /** Optional: the view-space position (per vertex, as Standard's `vFogDistance` is, or a decal's); used in place of view × world position. */
    this.registerInput("viewPosition", Types.Vector4, true);
    this.registerOutput("output", Types.Color3);
  }
  get input() { return this._inputs[0]!; }
  get worldPosition() { return this._inputs[1]!; }
  get view() { return this._inputs[2]!; }
  get viewPosition() { return this._inputs[3]!; }
  get output() { return this._outputs[0]!; }
  override getClassName(): string { return "SceneFogBlock"; }
  override prepareDefines(defines: NodeMaterialDefines, material: NodeMaterial, mesh?: AbstractMesh): void {
    if (!mesh) return;
    // As Babylon's Fog block sets it: other blocks' fog terms read it too.
    defines.setValue("FOG", material.fogEnabled && GetFogState(mesh, mesh.getScene()));
  }
  override bind(effect: Effect, _material: NodeMaterial, mesh?: AbstractMesh): void {
    if (!mesh) return;
    const scene = mesh.getScene();
    bindSceneFog(effect, scene);
    bindSceneFogColor(effect, scene);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state.sharedData.blocksWithDefines.push(this);
    state.sharedData.bindableBlocks.push(this);
    emitSceneFogFactor(state);
    emitSceneFogTint(state);
    const output = this.output.associatedVariableName, input = this.input.associatedVariableName;
    const keep = state._getFreeVariableName("fogKeep");
    const linear = this.displaySpace ? `toLinearSpace(${input}.rgb)` : `${input}.rgb`;
    const position = state._getFreeVariableName("fogPosition");
    const target = this.toward === "black" ? "vec3(0.0)" : this.toward === "white" ? "vec3(1.0)" : `sceneFogTint(${position})`;
    const fogged = `${keep} * ${linear} + (1.0 - ${keep}) * ${target}`;
    state.compilationString += `${state._declareOutput(this.output)} = ${input}.rgb;\n#ifdef FOG\n`
      + `vec3 ${position} = ${this.viewPosition.isConnected ? this.viewPosition.associatedVariableName
        : `(${this.view.associatedVariableName} * vec4(${this.worldPosition.associatedVariableName}.xyz, 1.0))`}.xyz;\n`
      + `${state._declareLocalVar(keep, Types.Float)} = sceneFogKeep(${position});\n`
      + `${output} = ${this.displaySpace ? `toGammaSpace(${fogged})` : fogged};\n#endif\n`;
    return this;
  }
}
RegisterClass("BABYLON.SceneFogBlock", SceneFogBlock);

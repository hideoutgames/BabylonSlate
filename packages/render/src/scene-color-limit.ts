import { FragmentOutputBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/fragmentOutputBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";

/**
 * The largest magnitude a color of the scene is written with. A Scene Linear view draws into half floats, which end at
 * 65,504, and Bloom's packed targets at 64,512 in blue: a larger value becomes infinity there, which Bloom spreads over
 * its whole reach and the tone curve makes an invalid color. A division by 0 in a Material or a very bright light gives one.
 */
export const SCENE_COLOR_LIMIT = 64_000;

/** GLSL for the color `value` within what a scene color holds, in both directions; every smaller value is as it was. */
export const limitSceneColorGlsl = (value: string): string => `clamp(${value}, -${SCENE_COLOR_LIMIT}.0, ${SCENE_COLOR_LIMIT}.0)`;

/**
 * GLSL for the color `value` (a variable) as a pass that blurs or encodes it reads it: blending adds and multiplies past
 * the limit, which stores infinity of either sign, and a blend with infinity an invalid number. Above the limit it is the
 * limit; below it, or not a number, 0, for a comparison with that fails.
 */
export const readSceneColorGlsl = (value: string): string =>
  `mix(vec3(0.0), min(${value}, vec3(${SCENE_COLOR_LIMIT}.0)), greaterThanEqual(${value}, vec3(-${SCENE_COLOR_LIMIT}.0)))`;

/** Limits what the output block just emitted wrote, for the blocks that write a scene color. */
export function emitSceneColorLimit(state: NodeMaterialBuildState): void {
  state.compilationString += `gl_FragColor.rgb = ${limitSceneColorGlsl("gl_FragColor.rgb")};\n`;
}

/** The output of a Decal or Post-Process Material: Babylon's, within what a scene color holds. */
export class SceneFragmentOutputBlock extends FragmentOutputBlock {
  override getClassName(): string { return "SceneFragmentOutputBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    emitSceneColorLimit(state);
    return this;
  }
}
RegisterClass("BABYLON.SceneFragmentOutputBlock", SceneFragmentOutputBlock);

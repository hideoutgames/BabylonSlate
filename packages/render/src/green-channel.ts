import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { flipsGreenChannel } from "./nearest-textures";

/** What a block that reads a texture keeps for `turnGreen`: the define of its last build, and the build it is of. */
export interface GreenTurn { define: string; build: object | null }
export const noGreenTurn = (): GreenTurn => ({ define: "", build: null });

/** The variable Babylon's texture blocks read a texel into, before anything is made of it. */
const texelOf = (block: NodeMaterialBlock) => (block as unknown as { _tempTextureRead: string })._tempTextureRead;

/**
 * Flip Green Channel: turns the green of the texel that `block` has just read round, under a define that only a Texture
 * with the setting has (`defineGreenTurn`), so the program of any other stays as it was. One define a build, for both
 * shader stages.
 */
export function turnGreen(block: NodeMaterialBlock, turn: GreenTurn, state: NodeMaterialBuildState): string {
  if (turn.build !== state.sharedData) {
    turn.build = state.sharedData;
    turn.define = state._getFreeDefineName("TEXTURE_GREEN_TURNED");
  }
  const texel = texelOf(block);
  return `#ifdef ${turn.define}\n${texel}.g = 1.0 - ${texel}.g;\n#endif\n`;
}

/** `code` with that where the texel of `block` has been read; as it is where it reads none, as in the stage that a sample is not for. */
export function withGreenTurned(block: NodeMaterialBlock, turn: GreenTurn, state: NodeMaterialBuildState, code: string): string {
  const texel = texelOf(block), read = new RegExp(`vec4 ${texel} ?= ?[^;]*;\\n`).exec(code);
  if (read) return code.slice(0, read.index + read[0].length) + turnGreen(block, turn, state) + code.slice(read.index + read[0].length);
  if (texel && new RegExp(`\\b${texel}\\b`).test(code)) throw new Error("Babylon's texture sample no longer declares its texel as this block turns its green round.");
  return code;
}

export function defineGreenTurn(turn: GreenTurn, defines: NodeMaterialDefines, texture: BaseTexture | null, engine: AbstractEngine | undefined): void {
  if (turn.define && defines._areTexturesDirty) defines.setValue(turn.define, !!texture && !!engine && flipsGreenChannel(engine, texture), true);
}

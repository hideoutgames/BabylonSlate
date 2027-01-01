import { TriPlanarBlock } from "@babylonjs/core/Materials/Node/Blocks/triPlanarBlock";
import type { NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { defineGreenTurn, noGreenTurn, turnGreen } from "./green-channel";

/** Babylon 9.40's projections as its lookup declares them: the normal, then each axis's UV as two world coordinates. */
const PROJECTIONS = /vec3 (\w+) = [^;]+;\s*vec2 (\w+) = (\w+)\.yz;\s*vec2 (\w+) = \w+\.zx;\s*vec2 (\w+) = \w+\.xy;/;

/**
 * Babylon's Triplanar with its projections in the engine's UV convention: seen from outside, an image reads upright and
 * the right way round on each side of an upright box. Walls take V down the world's Y and U to the right; a floor, seen
 * from above with +Z away, and a ceiling, seen from below with +Z up, take V toward -Z. A projection's U turns round
 * with the surface's side of its axis, where that projection's weight is zero, so no seam shows. Babylon's own UVs have V
 * growing up on the Z walls, V growing sideways on the X walls and every far side mirrored.
 */
export class UprightTriPlanarBlock extends TriPlanarBlock {
  private readonly greenTurn = noGreenTurn();
  override prepareDefines(defines: NodeMaterialDefines): void {
    super.prepareDefines(defines);
    defineGreenTurn(this.greenTurn, defines, this.texture, this.texture?._texture?.getEngine() ?? undefined);
  }
  protected override _generateTextureLookup(state: NodeMaterialBuildState): void {
    const before = state.compilationString;
    state.compilationString = "";
    super._generateTextureLookup(state);
    const lookup = state.compilationString;
    if (!PROJECTIONS.test(lookup)) throw new Error("Babylon's Triplanar no longer declares its projections as this block turns them.");
    state.compilationString = before + lookup.replace(PROJECTIONS, (declared, normal: string, x: string, position: string, y: string, z: string) => `${declared}
            ${x} = vec2(${normal}.x < 0.0 ? -${position}.z : ${position}.z, -${position}.y);
            ${y} = vec2(${normal}.y < 0.0 ? -${position}.x : ${position}.x, -${position}.z);
            ${z} = vec2(${normal}.z < 0.0 ? ${position}.x : -${position}.x, -${position}.y);`) + `\n${turnGreen(this, this.greenTurn, state)}`;
  }
}

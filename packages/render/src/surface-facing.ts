import { NodeMaterialBlockConnectionPointTypes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { PerturbNormalBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/perturbNormalBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import { checkedShader } from "./checked-shader";

/** Negative where a Lattice cage mirrors the surface and the draw's winding does not follow (`LatticeDeformerBlock`), in programs drawn under a cage alone. */
const LATTICE_MIRROR = "vHapticLatticeMirror";

/**
 * In the vertex stage: says whether the cage whose matrix is `jacobian` mirrors the surface at this vertex apart from
 * the draw's winding, which `hapticLatticeEnabled` above 1 says is turned round for the cage (`setMeshWindingTurned`).
 */
export function emitLatticeMirror(state: NodeMaterialBuildState, jacobian: string): string {
  state._emitVaryingFromString(LATTICE_MIRROR, NodeMaterialBlockConnectionPointTypes.Float, "HAPTIC_LATTICE");
  return `${LATTICE_MIRROR} = (determinant(${jacobian}) < 0.0) == (hapticLatticeEnabled > 1.5) ? 1.0 : -1.0;\n`;
}

/**
 * In the fragment stage: whether the pixel shows the outside of its mesh. The draw turns its winding round for a mesh
 * whose own matrix mirrors, and for one whose centre is in a cage that mirrors whole. `gl_FrontFacing` is false on the
 * outside where the surface does not follow that: the part of such a mesh that stands out of the cage, the part in the
 * cage of a mesh whose centre is out of it, and the part that a cage mirrors which does not mirror whole. So under a
 * cage each vertex works it out.
 */
export function surfaceFrontFacing(state: NodeMaterialBuildState): string {
  state._emitFunction("hapticFrontFacing", `#ifdef HAPTIC_LATTICE
#define HAPTIC_FRONT_FACING (gl_FrontFacing == (${LATTICE_MIRROR} > 0.0))
#else
#define HAPTIC_FRONT_FACING gl_FrontFacing
#endif
`, "// Haptic front facing");
  return "HAPTIC_FRONT_FACING";
}

/** Babylon's Perturb Normal, whose frame worked out per pixel turns with the side of the surface it is on. */
export class SurfacePerturbNormalBlock extends PerturbNormalBlock {
  override getClassName(): string { return "SurfacePerturbNormalBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    const before = state.compilationString;
    const facing = surfaceFrontFacing(state);
    super._buildBlock(state);
    const built = checkedShader(state.compilationString.slice(before.length), "normal map facing").replaceAll("gl_FrontFacing", facing, 3);
    state.compilationString = before + built.value;
    return this;
  }
}
RegisterClass("BABYLON.SurfacePerturbNormalBlock", SurfacePerturbNormalBlock);

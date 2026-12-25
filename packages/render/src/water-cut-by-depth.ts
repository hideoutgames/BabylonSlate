import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { waterDebugOff } from "./water-debug";
import { isWaterSurfaceMesh } from "./water-mesh-surface";
import { isMainWaterPass } from "./water-scene-copy";

/**
 * Whether the colour draw of the water `mesh` with `material` in the pass `renderPassId` is cut by depth: its depth
 * pre-pass, drawn right before it, discarded the removed water, so the colour draw tests for that very depth
 * (`TransparentDepthPrePass`) and is rejected there before it shades, instead of shading water it then discards. The
 * Water Cut block compiles the matching colour variant (`WATER_CUT_BY_DEPTH_DEFINE`), so both ask here. Only a view's
 * scene-copy water pass, whose water is a variant of its own already (it samples the copy) and which only its own pass
 * probes: anywhere else a probe outside the pass would compile a second variant that nothing draws.
 */
export function waterCutByDepth(scene: Scene, renderPassId: number, material: Material, mesh: AbstractMesh | undefined): boolean {
  return mesh !== undefined && material.needDepthPrePass && isWaterSurfaceMesh(mesh) && isMainWaterPass(scene, renderPassId) &&
    // Depth peeling draws blended meshes itself, without their pre-passes.
    !scene.useOrderIndependentTransparency && !waterDebugOff(scene, "prepass");
}

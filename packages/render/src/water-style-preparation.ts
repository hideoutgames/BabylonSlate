import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { waterStyleDefinition, type WaterDefinition, type WaterStyling } from "@haptic/core";
import { prepareMaterialSuccessor, type MaterialSuccessor } from "./material-successor";
import { acquireWaterVariant, type AuthoredMaterialVariant } from "./material-compiler";
import { drawnWaterStyling } from "./render-settings";
import { keepWaterSpectra, prepareWaterSpectra } from "./water-fft";
import { materialSceneCopyUse } from "./water-node-blocks";
import { withWaterStyling } from "./water-style-state";
import { builtInWaterMaterial } from "./water-template";

/**
 * A Water Style a running view gets ready to draw behind the one it draws: the spectra of its waves, and for another
 * shading its Material, compiled for every pass that draws each surface. The water is then whole and moving in every frame
 * of a switch, and nothing waits for a shader.
 */
export class WaterStylePreparation {
  readonly styling: WaterStyling;
  /** What the Material another shading draws with reads of the view's scene copy. */
  readonly sceneCopyUse: ReturnType<typeof materialSceneCopyUse>;
  private readonly scene: Scene;
  /** Another shading's Material; null where the surfaces keep theirs. */
  private readonly variant: AuthoredMaterialVariant | null = null;
  private readonly successors = new Map<AbstractMesh, MaterialSuccessor>();
  private readonly spectra: Parameters<typeof prepareWaterSpectra>[2] = new Map();
  constructor(scene: Scene, styling: WaterStyling) {
    this.scene = scene;
    this.styling = styling;
    const { shading } = waterStyleDefinition(styling.style);
    // Styles of one shading differ in values alone.
    if (shading !== waterStyleDefinition(drawnWaterStyling(scene).style).shading) this.variant = acquireWaterVariant(builtInWaterMaterial(scene, shading)) ?? null;
    this.sceneCopyUse = materialSceneCopyUse(this.variant?.compiled.material);
  }

  /**
   * One update's work; true once the view can draw the style on `builtIn` (its surfaces of built-in water that a pass
   * draws) with the waves of `definitions`.
   */
  advance(builtIn: Iterable<AbstractMesh>, definitions: Iterable<WaterDefinition>): boolean {
    const within = <T>(ask: () => T) => withWaterStyling(this.styling, ask);
    let ready = within(() => prepareWaterSpectra(this.scene, definitions, this.spectra));
    const material = this.variant?.compiled.material;
    if (material) for (const mesh of builtIn) {
      let successor = this.successors.get(mesh);
      if (!successor) this.successors.set(mesh, successor = prepareMaterialSuccessor(mesh, material, within));
      if (successor.ready) continue;
      ready = false;
      successor.keepAsking();
    }
    if (ready) keepWaterSpectra(this.scene, this.spectra);
    return ready;
  }

  /** Lets go of what the surfaces hold themselves by now, or never will. */
  release(): void {
    for (const successor of this.successors.values()) successor.release();
    void this.variant?.release().catch((error: unknown) => console.warn(`[render] Water variant release failed: ${String(error)}`));
  }
}

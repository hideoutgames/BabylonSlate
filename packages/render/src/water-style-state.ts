import type { Scene } from "@babylonjs/core/scene";
import type { WaterStyleEase, WaterStyling } from "@haptic/core";

/**
 * Each scene's Water Style as its water surfaces draw it now, from its first surface on (`createWaterMesh`): behind the
 * settings while a view still gets the next style ready. A leaf module: the settings (`drawnWaterStyling`) and the surfaces
 * read it without importing each other.
 */
export const waterStyleEases = new WeakMap<Scene, WaterStyleEase>();

let probed: WaterStyling | undefined;
/** The styling `withWaterStyling` asks about, or undefined for the one drawn. */
export function probedWaterStyling(): WaterStyling | undefined {
  return probed;
}
/** Runs `ask` with the scene's water styled by `styling`: the simulation it shows and the defines it compiles, before it is drawn. */
export function withWaterStyling<T>(styling: WaterStyling, ask: () => T): T {
  const outer = probed;
  probed = styling;
  try {
    return ask();
  } finally {
    probed = outer;
  }
}

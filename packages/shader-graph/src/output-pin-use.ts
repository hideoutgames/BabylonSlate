import type { MaterialDocument } from "./document";

/**
 * The output-node inputs a Material's Blend Mode and Shading Model leave unread, each with the warning that says why.
 * This is the one table of what the compiler (`attachSurfaceShading`, the Masked clip and `attachDecalShading` in
 * render's `material-compiler.ts`) reads; a render test compiles every combination and holds the two in step.
 *
 * - Surface and Landscape: Opacity is read only by the blending modes (Translucent, Additive, Multiply) and by Masked
 *   as its clip mask while Alpha Clip is unset; a Surface drawn on a Scene Layer reads it in every mode. Alpha Clip is
 *   read only by Masked. Unlit reads no Metallic, Specular, Roughness, Environment Influence or Ambient Occlusion (Normal
 *   still feeds the geometry buffers).
 * - Decal: Opaque reads no Opacity (it clips by the decal's fade); Unlit reads no Metallic, Roughness, Normal or Ambient
 *   Occlusion.
 * - Portal: Opaque reads no Mask.
 * - Every other domain reads all of its output's inputs.
 *
 * `alphaClipSet`: Alpha Clip is wired or holds a value of its own, which Masked then clips by instead of Opacity.
 */
export function ignoredMaterialOutputPins(
  material: Pick<MaterialDocument, "domain" | "blendMode" | "shadingModel">,
  alphaClipSet: boolean,
): ReadonlyMap<string, string> {
  const ignored = new Map<string, string>();
  const { domain, blendMode } = material;
  const unlit = material.shadingModel === "unlit";
  if (domain === "surface" || domain === "landscape") {
    const onSceneLayer = domain === "surface" ? ", except on a Scene Layer" : "";
    if (blendMode === "opaque") ignored.set("opacity", `Opacity is not used when Blend Mode is Opaque${onSceneLayer}. Disconnect or reset it, or change the Blend Mode.`);
    if (blendMode === "masked" && alphaClipSet) {
      ignored.set("opacity", `Opacity is not used when Blend Mode is Masked and Alpha Clip is set${onSceneLayer}. Disconnect or reset it, or change the Blend Mode.`);
    }
    if (blendMode !== "masked") ignored.set("alphaClip", "Alpha Clip is used only when Blend Mode is Masked. Disconnect or reset it, or change the Blend Mode.");
    if (unlit) {
      for (const [pinId, name] of [["metallic", "Metallic"], ["specular", "Specular"], ["roughness", "Roughness"], ["environmentInfluence", "Environment Influence"], ["ambientOcclusion", "Ambient Occlusion"]]) {
        ignored.set(pinId!, `${name} is not used by an Unlit Material. Disconnect or reset it, or change the Shading Model.`);
      }
    }
  } else if (domain === "decal") {
    if (blendMode === "opaque") ignored.set("opacity", "Opacity is not used when Blend Mode is Opaque. Disconnect or reset it, or change the Blend Mode.");
    if (unlit) {
      for (const [pinId, name] of [["metallic", "Metallic"], ["roughness", "Roughness"], ["normal", "Normal"], ["ambientOcclusion", "Ambient Occlusion"]]) {
        ignored.set(pinId!, `${name} is not used by an Unlit Material. Disconnect or reset it, or change the Shading Model.`);
      }
    }
  } else if (domain === "portal" && blendMode === "opaque") {
    ignored.set("mask", "Mask is not used when Blend Mode is Opaque. Disconnect or reset it, or change the Blend Mode.");
  }
  return ignored;
}

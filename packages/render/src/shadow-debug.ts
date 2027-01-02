import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { Light } from "@babylonjs/core/Lights/light";
import type { Scene } from "@babylonjs/core/scene";
import { SHADOW_DEBUG_PARTS, SHADOW_DEBUG_PARTS_OFF, type ShadowDebugPart } from "@haptic/core";
import { renderSettingsOwner } from "./render-settings";

/** Per settings owner, the parts (`SHADOW_DEBUG_PARTS`) a Play session's `shadowdebug` switched from how they start; never saved. */
const switched = new WeakMap<Scene, ReadonlySet<ShadowDebugPart>>();
const NONE: ReadonlySet<ShadowDebugPart> = new Set();

/** Whether `part` of shadow drawing is switched off for `scene` (through its settings owner, so its views follow it). */
export function shadowDebugOff(scene: Scene, part: ShadowDebugPart): boolean {
  return (switched.get(renderSettingsOwner(scene)) ?? NONE).has(part) !== SHADOW_DEBUG_PARTS_OFF.includes(part);
}

/**
 * Whether `light`'s map passes are switched off for `scene`: every map's (`passes`), the sun's (`sunpasses`) or a spot
 * or point light's (`localpasses`).
 */
export function shadowPassesOff(scene: Scene, light: Light): boolean {
  const parts = switched.get(renderSettingsOwner(scene)) ?? NONE;
  if (!parts.size) return false;
  return parts.has("passes") || parts.has(light instanceof DirectionalLight ? "sunpasses" : "localpasses");
}

/**
 * Switches `part` on or off for `scene`'s owner; true when that changed it. Apply it through
 * `SceneShadowController.setDebug`, which also has every map draw again.
 */
export function writeSceneShadowDebug(scene: Scene, part: ShadowDebugPart, enabled: boolean): boolean {
  const owner = renderSettingsOwner(scene), current = switched.get(owner) ?? NONE, asStarted = enabled !== SHADOW_DEBUG_PARTS_OFF.includes(part);
  if (current.has(part) !== asStarted) return false;
  const next = new Set(current);
  if (asStarted) next.delete(part); else next.add(part);
  switched.set(owner, next);
  return true;
}

/** `RenderDiagnostics.settings`' `shadows.debug`: the parts switched from how they start, in `SHADOW_DEBUG_PARTS` order, or `none`. */
export function shadowDebugFingerprint(scene: Scene): string {
  const parts = SHADOW_DEBUG_PARTS.filter((part) => shadowDebugOff(scene, part) !== SHADOW_DEBUG_PARTS_OFF.includes(part));
  return parts.length ? parts.join(",") : "none";
}

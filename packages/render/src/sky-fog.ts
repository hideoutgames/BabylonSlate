import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { isTwoDViewCamera } from "./ortho-depth-fit";

/** The haze an Atmosphere shows at the horizon, linear: away from the sun, and what the sun's glow adds towards it. */
export interface SkyFogColors {
  color: Color3;
  glow: Color3;
  toSun: Vector3;
}

interface SceneFog {
  /** The scene's own Fog Color, as authored. */
  authored: Color3;
  matchesSky: boolean;
  skies: Map<object, SkyFogColors>;
}

const fogs = new WeakMap<Scene, SceneFog>();

function sceneFog(scene: Scene): SceneFog {
  let fog = fogs.get(scene);
  if (!fog) fogs.set(scene, (fog = { authored: scene.fogColor.clone(), matchesSky: false, skies: new Map() }));
  return fog;
}

function sky(fog: SceneFog): SkyFogColors | null {
  if (!fog.matchesSky) return null;
  for (const colors of fog.skies.values()) return colors;
  return null;
}

/** `scene.fogColor` holds the colour every reader of the fog takes; only the sun's glow is the sky's own. */
function apply(scene: Scene, fog: SceneFog): void {
  const colors = sky(fog);
  if (colors) colors.color.toGammaSpaceToRef(scene.fogColor, scene.getEngine().useExactSrgbConversions);
  else scene.fogColor.copyFrom(fog.authored);
}

/** The scene's Fog Color and whether the fog takes the sky's colour instead, where an Atmosphere draws one. */
export function setSceneFogColor(scene: Scene, authored: Color3, matchesSky: boolean): void {
  const fog = sceneFog(scene);
  fog.authored = authored.clone();
  fog.matchesSky = matchesSky;
  apply(scene, fog);
}

/** What `owner`'s sky colours the fog with, or null once it is gone. Copied. */
export function setSkyFog(scene: Scene, owner: object, colors: SkyFogColors | null): void {
  const fog = sceneFog(scene);
  if (colors) fog.skies.set(owner, { color: colors.color.clone(), glow: colors.glow.clone(), toSun: colors.toSun.clone() });
  else fog.skies.delete(owner);
  apply(scene, fog);
}

/**
 * GLSL: how much of the sun's glow the fog shows (`FOG_GLOW_SHARE`) along a direction `cosine` (an expression) from the
 * sun: a wide lobe and a narrow one, close to haze's own phase. Surfaces and the sky take the one rule, so they meet.
 */
export const FOG_GLOW_SHARE = "(0.4 * toward + 0.6 * narrow * narrow)";
export const fogGlowSource = (cosine: string): string => `  float toward = max(${cosine}, 0.0);
  toward *= toward;
  toward *= toward;
  float narrow = toward * toward * toward;
`;

/** The glow the fog takes towards the sun, or null where the scene's own colour fogs it. */
export function skyFogGlow(scene: Scene): Pick<SkyFogColors, "glow" | "toSun"> | null {
  const fog = fogs.get(scene);
  return fog ? sky(fog) : null;
}

const hazeless = new WeakSet<Scene>();

/** Draws with the sky as the light sees it, without the fog's haze over it (`skyHaze`): a Reflection Probe's capture. */
export function withoutSkyHaze<T>(scene: Scene, draw: () => T): T {
  if (hazeless.has(scene)) return draw();
  hazeless.add(scene);
  try { return draw(); } finally { hazeless.delete(scene); }
}

/**
 * The fog the drawn sky fades into at the horizon: what the scene's distance fog takes a surface toward at any distance
 * (`sceneFogTint`), so the sea and far ground end without a line. Null where the sky stays as it is: without fog, with
 * fog that keeps its own colour, in a 2D view, which has none (`bindSceneFog`), and in a Reflection Probe.
 */
export function skyHaze(scene: Scene): SkyFogColors | null {
  if (!scene.fogEnabled || scene.fogMode === Scene.FOGMODE_NONE || hazeless.has(scene)) return null;
  if (scene.fogMode !== Scene.FOGMODE_LINEAR && !(scene.fogDensity > 0)) return null;
  if (scene.activeCamera && isTwoDViewCamera(scene.activeCamera)) return null;
  const fog = fogs.get(scene);
  return fog ? sky(fog) : null;
}

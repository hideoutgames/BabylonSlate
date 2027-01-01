import type { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { Scene } from "@babylonjs/core/scene";

type Rgb = readonly [number, number, number];

/** A sky that tints the sun and the fog while it is drawn: a hidden one does neither. */
export interface SkyOwner {
  readonly drawn: boolean;
}

const UNTINTED: Rgb = [1, 1, 1];
const tints = new WeakMap<Scene, Map<SkyOwner, Rgb>>();

/** What `owner` (a Skybox's Atmosphere) leaves of the sunlight, or null once it is gone. */
export function setSunTint(scene: Scene, owner: SkyOwner, tint: Rgb | null): void {
  let owners = tints.get(scene);
  if (!owners) tints.set(scene, (owners = new Map()));
  if (tint) owners.set(owner, tint);
  else owners.delete(owner);
}

/**
 * The share of a Directional Light's colour that reaches the ground through the Scene's Atmosphere: all of it with the
 * sun 45° up, redder and dimmer as it sets, none below the horizon. White without an Atmosphere that is drawn. Everything that
 * lights by the sun multiplies by it: surfaces, volumetric fog and water.
 */
export function sunTint(light: DirectionalLight): Rgb {
  const owners = tints.get(light.getScene());
  if (!owners?.size) return UNTINTED;
  for (const owner of owners.keys()) if (owner.drawn) return owners.get(owner)!;
  return UNTINTED;
}

import type { Camera } from "@babylonjs/core/Cameras/camera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { sunTint } from "./sun-tint";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { VolumetricLightingSettings } from "@haptic/core";
import { HAPTIC_SHADOW_ATLAS } from "./haptic-lighting-shader";
import { reachesFogVolume } from "./fog-volumes";
import { spotClusterSphere } from "./light-clusters";
import { bindHapticLights, hapticShadowViews } from "./haptic-lights";
import {
  isAuthoredLightEnabled,
  isDirectionalLightExcluded,
  isForwardLightExcluded,
} from "./light-policy";
import { shadowAtlasTexture } from "./shadow-atlas";

export type VolumeLight = DirectionalLight | PointLight | SpotLight;
export type VolumeShadow = {
  kind: "none" | "cube" | "compare" | "cascades";
  /** The light's views of the atlas (a spot light's one, a point light's faces, the sun's cascades). */
  cascades: number;
  /** The light's first view. */
  first: number;
};

/**
 * What each slot samples this frame (`volumeShadow{i}.x` in the march): the kind is a uniform, so a light change never
 * compiles another march. A spot light's view is `compare`, a point light's faces `cube` and the sun's cascades
 * `cascades`.
 */
export const VOLUME_SHADOW_CODE = { none: 0, compare: 1, cube: 2, cascades: 3 } as const;

/** The lights taking the march's slots, in slot order (valid below `count`). */
export interface VolumetricSlots {
  readonly lights: (VolumeLight | undefined)[];
  count: number;
}

export function createVolumetricSlots(): VolumetricSlots {
  return { lights: [], count: 0 };
}

// Selection scratch, emptied before each fill returns so no light stays retained.
const picked: (VolumeLight | undefined)[] = [];
const pickedDistance: number[] = [];

const lampDirection = new Vector3();
const lampSphere = { x: 0, y: 0, z: 0, radius: 0 };

/** Whether a lamp at `position` may light one of the Fog Volumes selected for the view: a point light within its range, a spot light within its cone. */
function lightsFogVolume(scene: Scene, light: PointLight | SpotLight, position: Vector3, direction: Vector3): boolean {
  if (!(light instanceof SpotLight)) return reachesFogVolume(scene, position.x, position.y, position.z, light.range);
  spotClusterSphere(position.x, position.y, position.z, direction.normalizeToRef(lampDirection), light.range, Math.cos(light.angle / 2), lampSphere);
  return reachesFogVolume(scene, lampSphere.x, lampSphere.y, lampSphere.z, lampSphere.radius);
}

/** Whether `a` outranks `b` for a place among the lights taking part: directional lights first, then render
 * priority, then nearest to the camera. */
function outranks(a: VolumeLight, distanceA: number, b: VolumeLight, distanceB: number): boolean {
  return (
    (Number(b instanceof DirectionalLight) - Number(a instanceof DirectionalLight) ||
      b.renderPriority - a.renderPriority ||
      distanceA - distanceB ||
      a.uniqueId - b.uniqueId) < 0
  );
}

/** Slot order: the directional light first (only the first slot reads cascades), then creation. */
function slotsBefore(a: VolumeLight, b: VolumeLight): boolean {
  return (Number(b instanceof DirectionalLight) - Number(a instanceof DirectionalLight) || a.uniqueId - b.uniqueId) < 0;
}

/**
 * Fills `slots` with the lights that take part: the directional light first, then the others by creation. Bounded and
 * deterministic; borrowed cluster children stay eligible. Distance (with directional lights and render priority)
 * chooses which lights take part, not their slots, so lights crossing in distance keep their slots. A point or spot
 * light takes part while its range reaches within `reach` of the camera: Volumetric Distance, or the farthest bound
 * Fog Volume when that is farther. Without scene-wide density one that reaches no Fog Volume selected for the view
 * (`selectFogVolumes`) has no fog to light and takes no slot from one that does. Allocates nothing once the scratch has grown to the light count.
 */
export function fillVolumetricSlots(
  slots: VolumetricSlots,
  scene: Scene,
  camera: Camera,
  settings: VolumetricLightingSettings,
  reach = settings.maxDistance,
): void {
  const limit = settings.maxLights;
  const previous = slots.count;
  let count = 0;
  if (scene.lightsEnabled) {
    const lights = scene.lights;
    for (let index = 0; index < lights.length; index++) {
      const light = lights[index]!;
      if (
        !(
          light instanceof DirectionalLight ||
          light instanceof PointLight ||
          light instanceof SpotLight
        ) ||
        !isAuthoredLightEnabled(light) ||
        light.intensity <= 0 ||
        light.isDisposed() ||
        isDirectionalLightExcluded(light) ||
        isForwardLightExcluded(light) ||
        (light.parent && !light.parent.isEnabled())
      )
        continue;
      // A parent moved since its world matrix was cached; recomputing an unchanged one would invalidate its subtree.
      if (light.parent && !light.parent.isSynchronized()) light.parent.computeWorldMatrix(true);
      const transformed = light.computeTransformedInformation();
      const position = transformed ? light.transformedPosition : light.position;
      const distance =
        light instanceof DirectionalLight
          ? -1
          : Vector3.DistanceSquared(position, camera.globalPosition);
      if (distance > (reach + light.range) ** 2) continue;
      if (settings.density <= 0 && !(light instanceof DirectionalLight) &&
        !lightsFogVolume(scene, light, position, transformed ? light.transformedDirection : light.direction)) continue;
      // Insert among the best `limit` so far, shifting the tail (and dropping the last when full).
      let at = count;
      while (at > 0 && outranks(light, distance, picked[at - 1]!, pickedDistance[at - 1]!)) at--;
      if (at >= limit) continue;
      for (let i = count < limit ? count : limit - 1; i > at; i--) {
        picked[i] = picked[i - 1];
        pickedDistance[i] = pickedDistance[i - 1]!;
      }
      picked[at] = light;
      pickedDistance[at] = distance;
      if (count < limit) count++;
    }
  }
  // Insertion sort into slot order: at most `maxLights` entries.
  for (let i = 0; i < count; i++) {
    const light = picked[i]!;
    picked[i] = undefined;
    let at = i;
    while (at > 0 && slotsBefore(light, slots.lights[at - 1]!)) {
      slots.lights[at] = slots.lights[at - 1];
      at--;
    }
    slots.lights[at] = light;
  }
  slots.count = count;
  for (let i = count; i < previous; i++) slots.lights[i] = undefined;
}

const views = { first: 0, count: 0 };

/** A light's shadow, its views of the atlas (`hapticShadowViews`), written into `out`. */
function shadowShape(scene: Scene, light: VolumeLight, out: VolumeShadow): VolumeShadow {
  const shadowed = hapticShadowViews(scene, light, views);
  out.kind = !shadowed ? "none" : light instanceof DirectionalLight ? "cascades" : light instanceof SpotLight ? "compare" : "cube";
  out.cascades = shadowed ? views.count : 0;
  out.first = shadowed ? views.first : 0;
  return out;
}

/**
 * Binds the lights to the march's `slotCount` slots, slot by slot, and the count of lights taking part; slots past it
 * are skipped by the march. Each slot's shadow is resolved here, after the graph's shadow task: its light's views of
 * the atlas, read from the light block (`volumeShadow{i}`: kind, views, first view), which holds the rendering camera's
 * sun; a light with no views drawn draws unshadowed.
 */
export function bindVolumetricLights(
  effect: Effect,
  scene: Scene,
  camera: Camera,
  slots: VolumetricSlots,
  slotCount: number,
  scratch: VolumeShadow,
): void {
  const count = Math.min(slots.count, slotCount);
  effect.setFloat("volumeLightCount", count);
  bindHapticLights(scene, effect);
  effect.setDepthStencilTexture(HAPTIC_SHADOW_ATLAS, shadowAtlasTexture(scene));
  for (let i = 0; i < slotCount; i++) {
    const light = i < count ? slots.lights[i] : undefined;
    let kind: VolumeShadow["kind"] = "none";
    if (light) {
      const transformed = light.computeTransformedInformation();
      const position = transformed ? light.transformedPosition : light.position;
      const directional = light instanceof DirectionalLight;
      const spot = light instanceof SpotLight;
      const direction =
        directional || spot
          ? transformed
            ? light.transformedDirection
            : light.direction
          : Vector3.Forward();
      const dirLen = Math.hypot(direction.x, direction.y, direction.z);
      const invDirLen = dirLen > 1e-6 ? 1 / dirLen : 0;
      effect.setFloat4(
        `volumePosition${i}`,
        position.x,
        position.y,
        position.z,
        directional ? 0 : spot ? 2 : 1,
      );
      effect.setFloat4(
        `volumeDirection${i}`,
        invDirLen > 0 ? direction.x * invDirLen : 0,
        invDirLen > 0 ? direction.y * invDirLen : 0,
        invDirLen > 0 ? direction.z * invDirLen : 1,
        spot ? Math.cos(light.angle / 2) : -1,
      );
      const intensity = light.isEnabled() ? light.getScaledIntensity() : 0;
      const tint = light instanceof DirectionalLight ? sunTint(light) : null;
      effect.setFloat4(
        `volumeColor${i}`,
        light.diffuse.r * intensity * (tint?.[0] ?? 1),
        light.diffuse.g * intensity * (tint?.[1] ?? 1),
        light.diffuse.b * intensity * (tint?.[2] ?? 1),
        Math.min(1e6, light.range),
      );
      effect.setFloat2(
        `volumeCone${i}`,
        spot ? Math.cos(light.innerAngle / 2) : 1,
        spot ? light.exponent : 1,
      );
      const min = light.getDepthMinZ(camera);
      effect.setFloat2(`volumeDepth${i}`, min, min + light.getDepthMaxZ(camera));
      kind = shadowShape(scene, light, scratch).kind;
    }
    const code = VOLUME_SHADOW_CODE[kind];
    effect.setFloat4(`volumeShadow${i}`, code, kind === "none" ? 0 : scratch.cascades, kind === "none" ? 0 : scratch.first, 0);
  }
}

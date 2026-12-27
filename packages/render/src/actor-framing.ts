import { UNITS_PER_METRE, type SerializedActor } from "@haptic/core";
import { parseNavMeshActorSettings } from "@haptic/navigation";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  EDITOR_CAMERA_NEAR_CLIP,
  MAX_CAMERA_RADIUS,
  MIN_CAMERA_RADIUS,
} from "./editor-camera-state";
import { visualHierarchyBoundingVectors } from "./visual-meshes";

/** Extra orbit radius as a multiple of the visual AABB diagonal. */
export const ACTOR_FRAMING_RADIUS_PADDING = 1.5;

/**
 * Closest one-shot framing distance. Close enough that a small prop fills the
 * view instead of pulling back past nearby actors (such as the scene Camera).
 */
export const ACTOR_FRAMING_MIN_RADIUS = 3 * UNITS_PER_METRE;

/** A world-space box Frame Selection shows. */
export type FramingBounds = { min: Vector3; max: Vector3 };

/**
 * What an actor that draws no mesh for its volume spans, for Frame Selection: a NavMesh's Bake Bounds when they are
 * on (flat at Z 0 on the X/Y plane, whose bounds have no depth), else the navmesh it baked (`bakedSurface`, its debug mesh's bounds) or, not baked yet, what it bakes from
 * (`navigationGeometry`, the drawn static geometry). Null for every other actor: what it draws is its extent (a Fog
 * Volume, Reflection Probe or Water draws its volume, a NavMesh Blocker or Blocking Volume its box).
 */
export function authoredActorFramingBounds(
  actor: Pick<SerializedActor, "components"> | undefined,
  sources: { bakedSurface?: () => FramingBounds | null; navigationGeometry?: () => FramingBounds | null } = {},
): FramingBounds | null {
  const navMesh = actor?.components.find((component) => component.classId === "NavMeshComponent");
  if (!navMesh) return null;
  const settings = parseNavMeshActorSettings(navMesh.properties ?? {});
  if (settings.bakeBoundsEnabled) {
    const { bakeBoundsMin: a, bakeBoundsMax: b } = settings;
    const flat = settings.plane === "xy";
    return {
      min: new Vector3(Math.min(a.x, b.x), Math.min(a.y, b.y), flat ? 0 : Math.min(a.z, b.z)),
      max: new Vector3(Math.max(a.x, b.x), Math.max(a.y, b.y), flat ? 0 : Math.max(a.z, b.z)),
    };
  }
  return sources.bakedSurface?.() ?? sources.navigationGeometry?.() ?? null;
}

/** The box an actor is framed by: `bounds` when it has an authored extent, else its drawn parts' world AABB. */
export function actorFramingBox(root: AbstractMesh, bounds?: FramingBounds | null): FramingBounds {
  return bounds ?? visualHierarchyBoundingVectors(root);
}

/** The box around all of `boxes`, for framing several actors at once; null when there are none. */
export function combinedFramingBounds(boxes: readonly FramingBounds[]): FramingBounds | null {
  const [first, ...rest] = boxes;
  return first ? rest.reduce<FramingBounds>((all, box) => ({
    min: Vector3.Minimize(all.min, box.min),
    max: Vector3.Maximize(all.max, box.max),
  }), first) : null;
}

/** World-space center of drawn parts (not only the actor origin), or of `bounds` (`authoredActorFramingBounds`). */
export function actorFramingTarget(root: AbstractMesh, bounds?: FramingBounds | null): Vector3 {
  const { min, max } = actorFramingBox(root, bounds);
  return min.add(max).scale(0.5);
}

/**
 * One-shot 3D viewing distance: a close floor for helpers and props, bounds padding
 * so large meshes do not swallow the eye, and a floor above the near plane.
 */
export function actorFramingRadius(
  root: AbstractMesh,
  options?: { minZ?: number; defaultRadius?: number; bounds?: FramingBounds | null },
): number {
  const { min, max } = actorFramingBox(root, options?.bounds);
  const diagonal = Vector3.Distance(min, max);
  const minZ = options?.minZ ?? EDITOR_CAMERA_NEAR_CLIP;
  const defaultRadius = options?.defaultRadius ?? ACTOR_FRAMING_MIN_RADIUS;
  const desired = Math.max(
    defaultRadius,
    diagonal * ACTOR_FRAMING_RADIUS_PADDING,
    minZ * 2,
    MIN_CAMERA_RADIUS,
  );
  return Math.min(MAX_CAMERA_RADIUS, desired);
}

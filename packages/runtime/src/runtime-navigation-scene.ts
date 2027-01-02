import type { SerializedScene } from "@haptic/core";

/** The settings of a Scene's first NavMesh whose Type is Dynamic; null without one. */
export function dynamicNavMeshOf(scene: SerializedScene | undefined): Record<string, unknown> | null {
  for (const actor of scene?.actors ?? []) for (const { classId, properties } of actor.components) {
    if (classId === "NavMeshComponent" && properties.type === "dynamic") return properties;
  }
  return null;
}

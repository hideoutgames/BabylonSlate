import { humanizePropertyLabel } from "@haptic/core";
import type { ActorComponent } from "@haptic/object-model";
import { actorDisplayName } from "./actor-world-transform";

/** "ParticleSystem" as messages name it: "Particle System" ("2DPostProcessingPanel": "2D Post-Processing Panel"). */
export function typeLabel(type: string): string {
  return type.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2") || "Asset";
}

/** `2D Post-Processing Panel of actor "Hud"`: the component's class without its suffix, and its actor's name. */
export function componentLabel(component: ActorComponent): string {
  const owner = component.owner;
  return `${humanizePropertyLabel(typeLabel(component.classId.replace(/Component$/, "")))}${owner ? ` of actor "${actorDisplayName(owner)}"` : ""}`;
}

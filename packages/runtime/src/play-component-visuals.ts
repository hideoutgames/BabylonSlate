import { componentPlayMeshKind, componentPlayVisual, type OverlayButtons } from "@haptic/core";
import type { ActorComponent } from "@haptic/object-model";
import { otherWorldShape, type PhysicsWorldKind } from "@haptic/physics";
import { meshKindOf } from "./component-assets";

/**
 * Whether Play sends a visual for `component` now: its class's `inPlay` (`ENGINE_COMPONENT_DESCRIPTORS`), and what its own
 * properties ask. `physics`: the Physics World of the Scene, which draws no Collider that it leaves out.
 */
export function isPlayRenderable(component: ActorComponent, buttons: OverlayButtons | undefined, physics: PhysicsWorldKind): boolean {
  if (component.destroyed || component.getVariable("editorOnly") === true) return false;
  switch (componentPlayVisual(component.classId)) {
    case "always": return true;
    case "never": return false;
    case "inLayer": return !!component.owner?.sceneLayerId;
    case "inWorld": return !component.owner?.sceneLayerId;
    case "asked": return component.classId === "2DButtonComponent"
      ? buttons?.drawn.has(component.guid) === true
      : component.getVariable("renderInGame") === true &&
        !otherWorldShape(component.getVariable("shape"), component.owner?.sceneLayerId ? "2d" : physics);
  }
}

/** The mesh kind Assign Mesh names `component`'s visual by; null when its class has none. */
export function playMeshKindOf(component: ActorComponent): string | null {
  const kind = componentPlayMeshKind(component.classId);
  if (kind === "mesh") return meshKindOf(component);
  if (kind === "collider") return `collider:${JSON.stringify(component.getVariable("shape") ?? {})}`;
  if (kind === "light") {
    const light = component.getVariable("lightKind");
    return `light:${typeof light === "string" ? light : "point"}`;
  }
  return kind;
}

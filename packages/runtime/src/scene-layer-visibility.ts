import {
  isOverlayVisibilityComponentClass, normalizeOverlayVisibility, overlayVisibilityChildrenHitTestable, overlayVisibilityDrawn,
  overlayVisibilitySelfHitTestable, storedOverlayVisibility, type OverlayVisibility,
} from "@haptic/core";
import { Actor, ActorComponent } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";
import { actorHoldingBox } from "./scene-layer-layout-inputs";

/**
 * Scene Layer element Visibility in Play (`overlay-visibility.ts`). A Scene Layer actor and a 2D component store it in
 * their `visibility` variable, the only visibility scripts, Timelines and the layout read or write for them. What draws
 * follows from it: `SceneLayerLayout` writes each element's `visible` variable from its laid-out `drawn` (its own
 * state and everything holding it), which the renderer, input and focus read, and which nothing else writes for them.
 */

/** Whether `owner` has a Visibility: an actor of a Scene Layer or a 2D component. */
export function hasLayerVisibility(owner: Actor | ActorComponent): boolean {
  return owner instanceof Actor ? !!owner.sceneLayerId : isOverlayVisibilityComponentClass(owner.classId);
}

/** A Scene Layer element's own Visibility. */
export const layerVisibilityOf = (owner: Actor | ActorComponent): OverlayVisibility => normalizeOverlayVisibility(owner.getVariable("visibility"));

/** Whether a Scene Layer element's own Visibility draws (Visible or either Not Hit-Testable state). */
export const layerVisibilityDrawn = (owner: Actor | ActorComponent): boolean => overlayVisibilityDrawn(layerVisibilityOf(owner));

/** Store `state` as the element's Visibility (unset at Visible). */
export function writeLayerVisibility(owner: Actor | ActorComponent, state: OverlayVisibility, write: (name: string, value: unknown) => void = (name, value) => owner.setVariable(name, value)): void {
  const stored = storedOverlayVisibility(state);
  if (owner.getVariable("visibility") === stored) return;
  write("visibility", stored);
}

/** Whether `parent` lets its child actor `child` take input by Visibility: neither it nor the box of its that holds the child, with what that is in, is Not Hit-Testable (Self and All Children). */
export function layerParentHoldsInput(parent: Actor, child: Actor): boolean {
  if (!overlayVisibilityChildrenHitTestable(layerVisibilityOf(parent))) return false;
  const box = actorHoldingBox(parent, child);
  return !box || overlayVisibilityChildrenHitTestable(layerVisibilityOf(box)) && heldComponentTakesInput(box);
}

/**
 * Whether a Scene Layer actor's own visuals take pointer input by Visibility (as the layout's `hitTestable`): it is
 * Visible, and nothing holding it (its parent actors and the boxes of theirs it is in) is Not Hit-Testable (Self and
 * All Children), Hidden or Collapsed.
 */
export function layerActorTakesPointer(actor: Actor, findActor: (guid: string) => Actor | undefined): boolean {
  if (!overlayVisibilitySelfHitTestable(layerVisibilityOf(actor))) return false;
  const seen = new Set<Actor>([actor]);
  let child = actor;
  for (let parentId = actorParentGuid(actor); parentId;) {
    const parent = findActor(parentId);
    if (!parent || seen.has(parent) || parent.sceneLayerId !== actor.sceneLayerId) break;
    if (!layerParentHoldsInput(parent, child)) return false;
    seen.add(parent);
    child = parent;
    parentId = actorParentGuid(parent);
  }
  return true;
}

/** Whether a 2D component takes pointer input and focus by Visibility: it is Visible and no component holding it is Not Hit-Testable (Self and All Children). */
export function layerComponentTakesInput(component: ActorComponent): boolean {
  return overlayVisibilitySelfHitTestable(layerVisibilityOf(component)) && heldComponentTakesInput(component);
}

/** Whether no component `component` is attached under is Not Hit-Testable (Self and All Children). */
function heldComponentTakesInput(component: ActorComponent): boolean {
  const seen = new Set<ActorComponent>([component]);
  for (let parentId = component.parentId; parentId;) {
    const parent = component.owner?.components.find((entry) => entry.guid === parentId || entry.sourceId === parentId);
    if (!parent || seen.has(parent)) break;
    if (!overlayVisibilityChildrenHitTestable(layerVisibilityOf(parent))) return false;
    seen.add(parent);
    parentId = parent.parentId;
  }
  return true;
}

/**
 * Adding into the selection in a Scene Layer host: a new element goes into the one selected container (an actor or
 * component that lays children out in slots) instead of the layer's root, taking the container's default slot, or
 * a grid's next free cell.
 */
import {
  isOverlaySlotParent,
  isOverlaySlotParentClass,
  isSceneLayerAnchorActor,
  overlayActorRootBox,
  overlaySlotInNextGridCell,
  type OverlayLayoutSlot,
  type SerializedActor,
  type SerializedComponent,
} from "@haptic/core";
import { isSceneLayerExclusiveComponent } from "@haptic/object-model";

/** The selected actor new elements go into: the one selected actor, when it lays children out; otherwise null. */
export function selectedPlaceContainer(
  actors: readonly SerializedActor[],
  selectedActorIds: readonly string[],
): SerializedActor | null {
  if (selectedActorIds.length !== 1) return null;
  const actor = actors.find((entry) => entry.id === selectedActorIds[0]);
  return actor && !isSceneLayerAnchorActor(actor) && isOverlaySlotParent(actor) ? actor : null;
}

/**
 * New actors placed into `container`: its children, at its origin for it to lay them out, each with the container's
 * default slot or, in a Uniform Grid or Grid Panel, the next free cell after its children and the actors placed
 * before it. A 2D Anchor actor pins to the layer itself, so it stays where it was placed, at the root.
 */
export function placeIntoContainer(
  actors: readonly SerializedActor[],
  placed: readonly SerializedActor[],
  container: SerializedActor,
): SerializedActor[] {
  const box = overlayActorRootBox(container);
  const siblings: unknown[] = actors.filter((actor) => actor.parentId === container.id).map((actor) => actor.layoutSlot);
  return placed.map((actor) => {
    if (isSceneLayerAnchorActor(actor)) return actor;
    const slot = overlaySlotInNextGridCell(undefined, box, siblings);
    siblings.push(slot);
    const child: SerializedActor = {
      ...actor,
      parentId: container.id,
      transform: { ...actor.transform, position: [0, 0, actor.transform.position[2]] },
    };
    if (slot) child.layoutSlot = slot;
    else delete child.layoutSlot;
    return child;
  });
}

/**
 * Helpers decorate the element they sit on and take no slot; a new one stays a root component. (A 2D Button on a
 * surface is such a helper too, which layout works out for itself wherever it sits.)
 */
const HELPER_COMPONENT_CLASS_IDS: ReadonlySet<string> = new Set([
  "2DAnchorComponent",
  "2DFocusTargetComponent",
  "2DMaskComponent",
]);

/** Whether a new component of this class (or of a project class with this ancestry) is a 2D element that a container lays out. */
function laidOutComponent(classId: string, ancestry: readonly string[] = []): boolean {
  const engine = [classId, ...ancestry].find(isSceneLayerExclusiveComponent);
  return engine !== undefined && !HELPER_COMPONENT_CLASS_IDS.has(engine);
}

/** The slot a component joining `parent` among `components` stores, as `placeIntoContainer` gives an actor. */
export function componentSlotUnder(
  components: ReadonlyArray<{ parentId?: string | null; properties: Readonly<Record<string, unknown>> }>,
  parent: { id: string; classId: string; properties?: Readonly<Record<string, unknown>> },
): OverlayLayoutSlot | undefined {
  const siblings = components.filter((component) => component.parentId === parent.id).map((component) => component.properties.layoutSlot);
  return overlaySlotInNextGridCell(undefined, parent, siblings);
}

/**
 * Where Add Component puts a new component on one actor in a Scene Layer: under the actor's root container (its root
 * layout box, else its first root component that lays children out) when the new component is a laid-out 2D element,
 * with that container's default slot or next free grid cell; null keeps it a root component.
 */
export function addedComponentPlacement(
  components: readonly SerializedComponent[],
  classId: string,
  ancestry?: readonly string[],
): { parentId: string; layoutSlot?: OverlayLayoutSlot } | null {
  if (!laidOutComponent(classId, ancestry)) return null;
  const parent = overlayActorRootBox({ components }) ??
    components.find((component) => !component.parentId && isOverlaySlotParentClass(component.classId));
  if (!parent) return null;
  const slot = componentSlotUnder(components, parent);
  return { parentId: parent.id, ...(slot ? { layoutSlot: slot } : {}) };
}

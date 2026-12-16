/**
 * Adding into the selection in a Scene Layer host: a new element goes into the one selected container (an actor that
 * is a layout box, a 2D Panel framing its content, or a 2D Button drawing its own rectangle, whose label it centres)
 * instead of the layer's root, taking the container's default slot, or a grid's next free cell. Other 2D elements can
 * hold children too (a 2D Slider, a 2D Texture), but adding next to them is the common case, so they are not
 * containers here. Add Component on one actor follows the box and Panel rule only: a 2D Button there makes the
 * actor's visual clickable.
 */
import {
  isOverlayHelperActor,
  isOverlaySlotBoxClass,
  OVERLAY_BUTTON_CLASS_ID,
  overlayActorContentSized,
  overlayActorRootBox,
  overlayActorRootVisual,
  overlaySlotInNextGridCell,
  type OverlayLayoutSlot,
  type SerializedActor,
  type SerializedComponent,
} from "@haptic/core";
import { isSceneLayerExclusiveComponent } from "@haptic/object-model";

const PANEL_CLASS_ID = "2DPanelComponent";

/** Whether a root component of this class makes its actor a container. */
const isContainerClass = (classId: string) => isOverlaySlotBoxClass(classId) || classId === PANEL_CLASS_ID;

/** The container component of an actor's components: its root layout box, else its root 2D Panel. */
function rootContainer<C extends { classId: string; parentId?: string | null; destroyed?: boolean }>(components: readonly C[]): C | undefined {
  const roots = components.filter((component) => !component.parentId && !component.destroyed);
  return overlayActorRootBox({ components: roots }) ?? roots.find((component) => isContainerClass(component.classId));
}

/**
 * Whether an actor is a 2D Button that draws its own rectangle and centres the actors it holds: its root visual is the
 * button, with no other visual on the actor (beside a 2D Text or 2D Texture the button only makes that visual
 * clickable) and not a helper making its parent's visual clickable.
 */
function isButtonContainer(actor: SerializedActor, actors: readonly SerializedActor[]): boolean {
  if (overlayActorRootVisual(actor)?.classId !== OVERLAY_BUTTON_CLASS_ID || !overlayActorContentSized(actor)) return false;
  const parent = actor.parentId ? actors.find((entry) => entry.id === actor.parentId) : undefined;
  return !isOverlayHelperActor(actor, parent);
}

/** The selected actor new elements go into: the one selected actor, when it is a container; otherwise null. */
export function selectedPlaceContainer(
  actors: readonly SerializedActor[],
  selectedActorIds: readonly string[],
): SerializedActor | null {
  if (selectedActorIds.length !== 1) return null;
  const actor = actors.find((entry) => entry.id === selectedActorIds[0]);
  return actor && (rootContainer(actor.components) || isButtonContainer(actor, actors)) ? actor : null;
}

/**
 * New actors placed into `container`: its children, at its origin for it to lay them out, each with the container's
 * default slot (none stored: a 2D Button centres it) or, in a Uniform Grid or Grid Panel, the next free cell after its children and the actors placed
 * before it.
 */
export function placeIntoContainer(
  actors: readonly SerializedActor[],
  placed: readonly SerializedActor[],
  container: SerializedActor,
): SerializedActor[] {
  const box = overlayActorRootBox(container);
  const siblings: unknown[] = actors.filter((actor) => actor.parentId === container.id).map((actor) => actor.layoutSlot);
  return placed.map((actor) => {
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
  "2DFocusTargetComponent",
  "2DMaskComponent",
]);

/** Whether a new component of this class (or of a project class with this ancestry) is a 2D element that a container lays out. */
export function isLaidOutComponentClass(classId: string, ancestry: readonly string[] = []): boolean {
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
 * layout box, else its root 2D Panel) when the new component is a laid-out 2D element, with that container's default
 * slot or next free grid cell; null keeps it a root component.
 */
export function addedComponentPlacement(
  components: readonly SerializedComponent[],
  classId: string,
  ancestry?: readonly string[],
): { parentId: string; layoutSlot?: OverlayLayoutSlot } | null {
  if (!isLaidOutComponentClass(classId, ancestry)) return null;
  const parent = rootContainer(components);
  if (!parent) return null;
  const slot = componentSlotUnder(components, parent);
  return { parentId: parent.id, ...(slot ? { layoutSlot: slot } : {}) };
}

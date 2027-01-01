import { serializedVirtualizedItem } from "./overlay-containers";
import { normalizeOverlayLayoutSlot, overlayActorRootBox, overlayActorRootVisual, overlayComponentsTurnedOff, overlayHolderOff, overlayNamedSlotComponent } from "./overlay-slot";
import type { SerializedActor } from "./scene";

/**
 * What a 2D Button that is off turns off with itself, as Unreal does with what a disabled widget holds: everything in it
 * at any depth, its child components and its child actors. It takes no input and no focus and shows its disabled look,
 * while its own Enabled stays as it is and holds again once the button is on.
 *
 * - A button holds what is attached under it, and a visual with an empty 2D Button on it, or beside it on its actor, is a
 *   button too (`overlayHolderOff`).
 * - It holds the child actors of its actor where it is, or makes, what those are in: a Virtualized List or Grid, the Named
 *   Slot their slot names, the actor's root box, else its root visual.
 * - A 2D Button alone on a child actor makes its parent's visual clickable and holds nothing of it.
 *
 * Play settles this where an Enabled or the tree changes (the runtime's `scene-layer-turned-off.ts`); the editor asks it
 * of its document.
 */
type TurnedOffActor = Pick<SerializedActor, "id" | "parentId" | "components" | "properties" | "layoutSlot">;

/** The component of `parent` that its child actor is in, for a 2D Button that holds both; none where the parent draws no rectangle. */
function holderOf(parent: TurnedOffActor, child: TurnedOffActor): TurnedOffActor["components"][number] | undefined {
  const listId = serializedVirtualizedItem(child.properties)?.containerId;
  return (listId ? parent.components.find((component) => component.id === listId) : undefined) ??
    overlayNamedSlotComponent(parent.components, normalizeOverlayLayoutSlot(child.layoutSlot)?.slotName) ?? overlayActorRootBox(parent) ?? overlayActorRootVisual(parent);
}

/** Whether an actor stands in a Class viewport for one component of the Class, whose id it has; the one it is under is that component's parent. */
const isStandIn = (actor: TurnedOffActor): boolean => actor.components.some((component) => component.id === actor.id);

/** The ids of the components that a 2D Button turns off, by actor; an actor with none of them has no entry. */
export function overlayTurnedOff(actors: readonly TurnedOffActor[]): ReadonlyMap<string, ReadonlySet<string>> {
  const result = new Map<string, ReadonlySet<string>>();
  // Most layers have no button that is off.
  if (!actors.some((actor) => actor.components.some((component) => component.classId === "2DButtonComponent" && component.properties.enabled === false))) return result;
  const byId = new Map(actors.map((actor) => [actor.id, actor]));
  const standIns = actors.filter(isStandIn).map((actor) => ({ ...actor.components.find((component) => component.id === actor.id)!, parentId: actor.parentId }));
  const held = new Map<string, boolean>();
  const isHeld = (actor: TurnedOffActor): boolean => {
    const known = held.get(actor.id);
    if (known !== undefined) return known;
    // Also what a parent cycle answers.
    held.set(actor.id, false);
    const parent = actor.parentId ? byId.get(actor.parentId) : undefined, standIn = !!parent && isStandIn(parent);
    const holder = parent && (standIn ? standIns.find((component) => component.id === parent.id) : holderOf(parent, actor)), components = standIn ? standIns : parent?.components ?? [];
    const off = !!parent && (isHeld(parent) || !!holder && (overlayHolderOff(holder, components) || overlayComponentsTurnedOff(components, false).has(holder.id)));
    held.set(actor.id, off);
    return off;
  };
  for (const actor of actors) {
    const off = overlayComponentsTurnedOff(actor.components, isHeld(actor));
    if (off.size > 0) result.set(actor.id, off);
  }
  return result;
}

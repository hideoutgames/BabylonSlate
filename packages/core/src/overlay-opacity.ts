import { serializedVirtualizedItem } from "./overlay-containers";
import { normalizeOverlayLayoutSlot, overlayActorRootBox, overlayNamedSlotComponent } from "./overlay-slot";
import { overlayOpacityValue, supportsOverlayOpacity } from "./overlay-visual-style";
import type { SerializedActor } from "./scene";

/**
 * Scene Layer inherited Opacity, in the manner of Unreal's Render Opacity: every 2D element with an Opacity
 * (`supportsOverlayOpacity`) multiplies everything under it, so a faded container fades its whole content. An element
 * draws with its own Opacity times its inherited multiplier, which this resolves.
 *
 * - A component inherits from the component it is attached under (its own value times that one's inherited), and a
 *   root component from its actor.
 * - An actor inherits from its parent actor's container: the component holding it by name (a Virtualized List or
 *   Grid's item, `containerComponentId`), else the Named Slot its slot names (`slotName`), else the parent's root layout box (`overlayActorRootBox`, the box that places
 *   it), else the parent's first root component with an Opacity. A parent with none of these (a 2D Mask or Focus
 *   Target helper, an actor with no 2D element) passes its own inherited multiplier through.
 * - Tint is not inherited.
 */

/** One actor as the resolver reads it: its Outliner parent and its components with their attach parents and Opacity. */
export interface OverlayOpacityActor {
  id: string;
  parentId: string | null;
  /** The parent's component that holds this actor by name (a Virtualized List or Grid's generated item); else unset. */
  containerComponentId?: string | null;
  /** The Slot Name its slot asks for: the parent's Named Slot of that name holds it. */
  slotName?: string;
  /** `properties` holds a Named Slot's Slot Name. */
  components: readonly { id: string; classId: string; parentId?: string | null; opacity?: unknown; properties?: Readonly<Record<string, unknown>> }[];
}

/** For each actor (by id), each component's inherited multiplier (by component id): its ancestors' Opacity, without its own. */
export type OverlayInheritedOpacity = Map<string, Map<string, number>>;

/** Each component's inherited multiplier. Components and actors under a parent cycle inherit 1 from the cycle. */
export function overlayInheritedOpacity(actors: readonly OverlayOpacityActor[]): OverlayInheritedOpacity {
  const byId = new Map<string, OverlayOpacityActor>();
  for (const actor of actors) if (!byId.has(actor.id)) byId.set(actor.id, actor);
  const actorInherited = new Map<string, number>();
  const effective = new Map<string, Map<string, number>>();
  const actorVisits = new Set<string>();

  const effectiveOf = (actor: OverlayOpacityActor, componentId: string, visiting: Set<string>): number => {
    let cache = effective.get(actor.id);
    if (!cache) effective.set(actor.id, cache = new Map());
    const known = cache.get(componentId);
    if (known !== undefined) return known;
    const component = actor.components.find((entry) => entry.id === componentId);
    if (!component || visiting.has(componentId)) return 1;
    visiting.add(componentId);
    const own = supportsOverlayOpacity(component.classId) ? overlayOpacityValue(component.opacity) : 1;
    const value = own * inheritedOf(actor, component, visiting);
    visiting.delete(componentId);
    cache.set(componentId, value);
    return value;
  };

  const inheritedOf = (actor: OverlayOpacityActor, component: OverlayOpacityActor["components"][number], visiting: Set<string>): number => {
    const parentId = component.parentId;
    if (parentId && parentId !== component.id && actor.components.some((entry) => entry.id === parentId)) return effectiveOf(actor, parentId, visiting);
    return inheritedOfActor(actor);
  };

  const inheritedOfActor = (actor: OverlayOpacityActor): number => {
    const known = actorInherited.get(actor.id);
    if (known !== undefined) return known;
    const parent = actor.parentId && actor.parentId !== actor.id ? byId.get(actor.parentId) : undefined;
    if (!parent || actorVisits.has(actor.id)) return 1;
    actorVisits.add(actor.id);
    const value = containerOpacity(parent, actor);
    actorVisits.delete(actor.id);
    actorInherited.set(actor.id, value);
    return value;
  };

  const containerOpacity = (parent: OverlayOpacityActor, { containerComponentId, slotName }: OverlayOpacityActor): number => {
    const list = containerComponentId ? parent.components.find((component) => component.id === containerComponentId) : undefined;
    const container = list ?? overlayNamedSlotComponent(parent.components, slotName) ?? overlayActorRootBox(parent) ??
      parent.components.find((component) => !isAttached(parent, component) && supportsOverlayOpacity(component.classId));
    return container ? effectiveOf(parent, container.id, new Set()) : inheritedOfActor(parent);
  };

  const result: OverlayInheritedOpacity = new Map();
  for (const actor of byId.values()) {
    const entry = new Map<string, number>();
    for (const component of actor.components) entry.set(component.id, inheritedOf(actor, component, new Set([component.id])));
    result.set(actor.id, entry);
  }
  return result;
}

function isAttached(actor: OverlayOpacityActor, component: OverlayOpacityActor["components"][number]): boolean {
  const parentId = component.parentId;
  return !!parentId && parentId !== component.id && actor.components.some((entry) => entry.id === parentId);
}

/** A document actor as the resolver reads it: a generated list item (`virtualizedContainerId`) is held by its list. */
export function serializedOverlayOpacityActor(actor: Pick<SerializedActor, "id" | "parentId" | "components" | "properties" | "layoutSlot">): OverlayOpacityActor {
  return {
    id: actor.id,
    parentId: actor.parentId ?? null,
    containerComponentId: serializedVirtualizedItem(actor.properties)?.containerId ?? null,
    slotName: normalizeOverlayLayoutSlot(actor.layoutSlot)?.slotName,
    components: actor.components.map((component) => ({ id: component.id, classId: component.classId, parentId: component.parentId, opacity: component.properties?.opacity, properties: component.properties })),
  };
}

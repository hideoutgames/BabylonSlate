import { normalizeOverlayLayoutPadding, normalizeOverlayLayoutSlot, type OverlayLayoutPadding, type OverlayLayoutSlot, type VirtualizedItem } from "@haptic/core";
import type { Actor, ActorComponent } from "@haptic/object-model";

/**
 * What a Scene Layer's layout reads from its owners' variables. `SceneLayerLayout` builds its inputs with these and
 * `SceneLayerLayoutGate` compares one written owner against them, so both read exactly the same values.
 */
const LAYOUT_PROPERTY_KEYS = ["width", "height", "widthMode", "heightMode", "fillWeight", "gap", "horizontalAlignment", "verticalAlignment", "paddingLeft", "paddingRight", "paddingTop", "paddingBottom", "scrollX", "scrollY", "scrollAxis", "visible", "enabled", "size", "text", "wrapWidth", "wrapHeight", "textureGuid", "itemClassId", "itemCount", "itemWidth", "itemHeight", "columns", "overscan", "useSafeArea", "safeLeft", "safeRight", "safeTop", "safeBottom", "insetLeft", "insetRight", "insetTop", "insetBottom"] as const;

/** A component value the layout reads; any other value counts as unset. */
const isLayoutValue = (value: unknown): boolean =>
  typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value);

/** A component's slot data and padding (`layoutSlot`, `layoutPadding`) as the layout reads them, undefined at defaults. */
const componentLayoutBlocks = (component: ActorComponent) => ({
  layoutSlot: normalizeOverlayLayoutSlot(component.getVariable("layoutSlot")),
  layoutPadding: normalizeOverlayLayoutPadding(component.getVariable("layoutPadding")),
});

/** The variables of a component that its layout reads, by name. */
export function layoutProperties(component: ActorComponent): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const key of LAYOUT_PROPERTY_KEYS) {
    const value = component.getVariable(key);
    if (isLayoutValue(value)) properties[key] = value;
  }
  const { layoutSlot, layoutPadding } = componentLayoutBlocks(component);
  if (layoutSlot) properties.layoutSlot = layoutSlot;
  if (layoutPadding) properties.layoutPadding = layoutPadding;
  return properties;
}

/** Whether `layoutProperties(component)` would equal `recorded`, without building it. */
export function sameLayoutProperties(component: ActorComponent, recorded: Readonly<Record<string, unknown>>): boolean {
  for (const key of LAYOUT_PROPERTY_KEYS) {
    const value = component.getVariable(key);
    // A recorded value is never undefined, so an unset key compares as undefined on both sides.
    if ((isLayoutValue(value) ? value : undefined) !== recorded[key]) return false;
  }
  const { layoutSlot, layoutPadding } = componentLayoutBlocks(component);
  return sameLayoutBlock(layoutSlot, recorded.layoutSlot as object | undefined) && sameLayoutBlock(layoutPadding, recorded.layoutPadding as object | undefined);
}

export const actorLayoutName = (actor: Actor): string => String(actor.getVariable("name") ?? "");

export function actorLayoutParentId(actor: Actor): string | null {
  const parentId = actor.getVariable("parentId");
  return typeof parentId === "string" ? parentId : null;
}

/** An actor's slot data as the layout reads it (`normalizeOverlayLayoutSlot`), undefined at defaults. */
export const actorLayoutSlot = (actor: Actor): OverlayLayoutSlot | undefined => normalizeOverlayLayoutSlot(actor.getVariable("layoutSlot"));

/** An actor's padding for its slotted children as the layout reads it, undefined at 0. */
export const actorLayoutPadding = (actor: Actor): OverlayLayoutPadding | undefined => normalizeOverlayLayoutPadding(actor.getVariable("layoutPadding"));

/** Whether two read slot or padding blocks hold the same values. */
export function sameLayoutBlock(a: object | undefined, b: object | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>, keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

export const actorLayoutVisible = (actor: Actor): boolean =>
  actor.getVariable("visible") !== false && actor.getVariable("enabled") !== false;

/** The virtualized container and item index an actor stands for, when it is a container's item. */
export function actorVirtualItem(actor: Actor): VirtualizedItem | undefined {
  const index = actor.getVariable("itemIndex"), containerId = actor.getVariable("virtualizedContainerId");
  return typeof index === "number" && Number.isSafeInteger(index) && index >= 0 && typeof containerId === "string"
    ? { containerId, index } : undefined;
}

/** Whether `actorVirtualItem(actor)` would equal `recorded`, without building it. */
export function sameActorVirtualItem(actor: Actor, recorded: VirtualizedItem | undefined): boolean {
  const index = actor.getVariable("itemIndex"), containerId = actor.getVariable("virtualizedContainerId");
  const item = typeof index === "number" && Number.isSafeInteger(index) && index >= 0 && typeof containerId === "string";
  return item ? recorded?.containerId === containerId && recorded.index === index : recorded === undefined;
}

import {
  isOverlayLayoutClass, normalizeOverlayLayoutContainer, overlayContainerClipping, OVERLAY_CLIPPING_MODES, normalizeOverlayLayoutSize, normalizeOverlayLayoutSlot,
  overlayActorRootVisual, overlaySlotSchema, overlaySlotSchemaForComponent, resolveOverlaySlot, OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS,
  OVERLAY_SLOT_VERTICAL_ALIGNMENTS, type OverlaySlotSchema,
} from "@haptic/core";
import { Actor, ActorComponent, type World } from "@haptic/object-model";

/**
 * Scene Layer layout from scripts (the Get / Set Layout Slot, Container and Size Limits nodes), on a Scene Layer actor
 * or a 2D component alike. Values are the stored blocks (`layoutSlot`, `layoutContainer`, `layoutSize`); a slot reads
 * with its parent's defaults for what it does not store. Margins and padding are a Vector 4 in the order Left (x),
 * Top (y), Right (z), Bottom (w), in layer units. A write stores the block variable, so the layout gate lays the layer
 * out again on its next pass; a layout box's padding is its own Padding properties.
 */
export type LayoutBlockName = "slot" | "container" | "size";
type Vec4 = { x: number; y: number; z: number; w: number };

const finite = (value: unknown): number | undefined => typeof value === "number" && Number.isFinite(value) ? value : undefined;
const vec4Of = (value: unknown): Vec4 | undefined => {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : undefined;
  const x = finite(source?.x), y = finite(source?.y), z = finite(source?.z), w = finite(source?.w);
  return x === undefined || y === undefined || z === undefined || w === undefined ? undefined : { x, y, z, w };
};
const plain = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {};

/** The schema `target`'s parent gives it: its parent actor's or component's, or one cell for a free element. */
function schemaOf(world: World | undefined, target: Actor | ActorComponent): OverlaySlotSchema {
  if (target instanceof ActorComponent) {
    const parent = target.parentId ? target.owner?.components.find((component) => component.guid === target.parentId && !component.destroyed) : undefined;
    const siblings = target.owner?.components.filter((component) => !component.destroyed).map((component) => ({ classId: component.classId })) ?? [];
    return overlaySlotSchemaForComponent(parent ? { classId: parent.classId, properties: { scrollAxis: parent.getVariable("scrollAxis"), orientation: parent.getVariable("orientation") } } : { classId: "" }, siblings);
  }
  const parentId = target.getVariable("parentId");
  const parent = typeof parentId === "string" ? world?.findActor(parentId) : undefined;
  return overlaySlotSchema({ components: parent ? parent.components.filter((component) => !component.destroyed).map((component) => ({
    classId: component.classId, parentId: component.parentId, properties: { scrollAxis: component.getVariable("scrollAxis"), orientation: component.getVariable("orientation") },
  })) : [] });
}

const isBox = (target: Actor | ActorComponent): target is ActorComponent => target instanceof ActorComponent && isOverlayLayoutClass(target.classId);
/**
 * An actor's root visual (`overlayActorRootVisual`): the actor and it are one element, whose Size To Content is either
 * one's, so scripts read it from both and write it to the visual.
 */
const rootVisualOf = (target: Actor | ActorComponent): ActorComponent | undefined =>
  target instanceof Actor ? overlayActorRootVisual({ components: target.components.filter((component) => !component.destroyed) }) : undefined;
const storedSizeToContent = (owner: Actor | ActorComponent | undefined) => normalizeOverlayLayoutContainer(owner?.getVariable("layoutContainer"))?.sizeToContent === true;

/** `target`'s layout block as scripts read it. */
export function scriptLayoutBlock(world: World | undefined, target: unknown, block: LayoutBlockName): Record<string, unknown> {
  if (!(target instanceof Actor) && !(target instanceof ActorComponent)) return {};
  if (block === "slot") {
    const slot = resolveOverlaySlot(target.getVariable("layoutSlot"), schemaOf(world, target));
    return {
      horizontalAlignment: slot.horizontalAlignment, verticalAlignment: slot.verticalAlignment,
      padding: { x: slot.paddingLeft, y: slot.paddingTop, z: slot.paddingRight, w: slot.paddingBottom }, size: slot.size, fillWeight: slot.fillWeight,
      fillEmptySpace: slot.fillEmptySpace, row: slot.row, column: slot.column, rowSpan: slot.rowSpan, columnSpan: slot.columnSpan,
    };
  }
  if (block === "container") {
    const container = normalizeOverlayLayoutContainer(target.getVariable("layoutContainer"));
    const clipping = overlayContainerClipping(container);
    if (isBox(target)) {
      const side = (key: string) => finite(target.getVariable(key)) ?? 0;
      return { padding: { x: side("paddingLeft"), y: side("paddingTop"), z: side("paddingRight"), w: side("paddingBottom") }, sizeToContent: false, clipping };
    }
    const sizeToContent = container?.sizeToContent === true || storedSizeToContent(rootVisualOf(target));
    return { padding: { x: container?.paddingLeft ?? 0, y: container?.paddingTop ?? 0, z: container?.paddingRight ?? 0, w: container?.paddingBottom ?? 0 }, sizeToContent, clipping };
  }
  const limits = normalizeOverlayLayoutSize(target.getVariable("layoutSize"));
  // A limit that is not set reads as -1.
  return { minWidth: limits?.minWidth ?? -1, maxWidth: limits?.maxWidth ?? -1, minHeight: limits?.minHeight ?? -1, maxHeight: limits?.maxHeight ?? -1 };
}

/**
 * Write `fields` of `target`'s layout block (lengths in pixels, as stored): for a slot `horizontalAlignment`, `verticalAlignment`, `padding`, `size`,
 * `fillWeight`, `fillEmptySpace`, `row`, `column`, `rowSpan`, `columnSpan`; for a container `padding`, `sizeToContent`, `clipping` (`inherit`, `overflow`, `clip`); for size limits the four limits (negative clears one).
 * Invalid values leave their field as it was. `write` stores a variable.
 */
export function setScriptLayoutBlock(target: unknown, block: LayoutBlockName, fields: Readonly<Record<string, unknown>>,
  write: (owner: Actor | ActorComponent, name: string, value: unknown) => void): void {
  if (!(target instanceof Actor) && !(target instanceof ActorComponent) || target.destroyed) return;
  if (block === "slot") {
    const slot = plain(target.getVariable("layoutSlot"));
    if ((OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS as readonly unknown[]).includes(fields.horizontalAlignment)) slot.horizontalAlignment = fields.horizontalAlignment;
    if ((OVERLAY_SLOT_VERTICAL_ALIGNMENTS as readonly unknown[]).includes(fields.verticalAlignment)) slot.verticalAlignment = fields.verticalAlignment;
    const padding = vec4Of(fields.padding);
    if (padding) Object.assign(slot, { paddingLeft: padding.x, paddingTop: padding.y, paddingRight: padding.z, paddingBottom: padding.w });
    if (fields.size === "auto" || fields.size === "fill") slot.size = fields.size;
    if (finite(fields.fillWeight) !== undefined) slot.fillWeight = fields.fillWeight;
    if (typeof fields.fillEmptySpace === "boolean") slot.fillEmptySpace = fields.fillEmptySpace;
    // Row and Column from 0, spans from 1; anything else leaves the field as it was.
    for (const [key, min] of [["row", 0], ["column", 0], ["rowSpan", 1], ["columnSpan", 1]] as const) {
      const value = finite(fields[key]);
      if (value !== undefined && value >= min) slot[key] = Math.floor(value);
    }
    write(target, "layoutSlot", normalizeOverlayLayoutSlot(slot));
    return;
  }
  if (block === "container") {
    const padding = vec4Of(fields.padding);
    const container = plain(target.getVariable("layoutContainer"));
    const clipping = (OVERLAY_CLIPPING_MODES as readonly unknown[]).includes(fields.clipping) ? fields.clipping : undefined;
    if (clipping !== undefined) container.clipping = clipping;
    if (isBox(target)) {
      if (padding) for (const [key, value] of [["paddingLeft", padding.x], ["paddingTop", padding.y], ["paddingRight", padding.z], ["paddingBottom", padding.w]] as const) write(target, key, Math.max(0, value));
      // A box keeps its Padding in its own properties and only its Clipping in the container block.
      if (clipping !== undefined) write(target, "layoutContainer", normalizeOverlayLayoutContainer(container));
      return;
    }
    if (padding) Object.assign(container, { paddingLeft: padding.x, paddingTop: padding.y, paddingRight: padding.z, paddingBottom: padding.w });
    const visual = typeof fields.sizeToContent === "boolean" ? rootVisualOf(target) : undefined;
    if (visual) {
      // One element: its Size To Content lives on its visual, so the actor's own block never disagrees with it.
      const own = plain(visual.getVariable("layoutContainer"));
      own.sizeToContent = fields.sizeToContent;
      write(visual, "layoutContainer", normalizeOverlayLayoutContainer(own));
      delete container.sizeToContent;
    } else if (typeof fields.sizeToContent === "boolean") container.sizeToContent = fields.sizeToContent;
    write(target, "layoutContainer", normalizeOverlayLayoutContainer(container));
    return;
  }
  const limits = plain(target.getVariable("layoutSize"));
  for (const key of ["minWidth", "maxWidth", "minHeight", "maxHeight"] as const) {
    const value = finite(fields[key]);
    if (value === undefined) continue;
    if (value < 0) delete limits[key]; else limits[key] = value;
  }
  write(target, "layoutSize", normalizeOverlayLayoutSize(limits));
}

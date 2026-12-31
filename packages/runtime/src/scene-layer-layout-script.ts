import {
  isOverlayContentSizedClass, isOverlayLayoutClass, normalizeOverlayLayoutContainer, overlayActorContentSized, overlaySlotParent, overlaySlotParentComponent, overlayContainerClipping, OVERLAY_CLIPPING_MODES, normalizeOverlayLayoutSize, normalizeOverlayLayoutSlot,
  overlayActorRootBox, overlayActorRootVisual, OVERLAY_CONTAINER_PADDING_KEYS, overlaySlotSchema, overlaySlotSchemaForComponent, resolveOverlaySlot, OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS,
  OVERLAY_SLOT_VERTICAL_ALIGNMENTS, type OverlaySlotSchema, normalizeOverlayCanvasSlot, resolveOverlayCanvasSlot,
} from "@haptic/core";
import { Actor, ActorComponent, type World } from "@haptic/object-model";
import { actorLayoutParentId, overlaySlotActor } from "./scene-layer-layout-inputs";

/**
 * Scene Layer layout from scripts (the Get / Set Layout Slot, Container and Size Limits nodes), on a Scene Layer actor
 * or a 2D component alike, and a top-level layer actor's Canvas slot (Get Canvas Slot, Set Canvas Anchors and Set Canvas
 * Alignment: anchors and alignment as Vector 2s of 0–1 fractions, X from the left, Y from the top). Values are the stored blocks (`layoutSlot`, `layoutContainer`, `layoutSize`); a slot reads
 * with its parent's defaults for what it does not store. Margins and padding are a Vector 4 in the order Left (x),
 * Top (y), Right (z), Bottom (w), in layer units. A write stores the block variable, so the element's tree
 * lays out again on the next pass; a layout box's padding is its own Padding properties.
 */
export type LayoutBlockName = "slot" | "container" | "size" | "canvas";
type Vec4 = { x: number; y: number; z: number; w: number };

const finite = (value: unknown): number | undefined => typeof value === "number" && Number.isFinite(value) ? value : undefined;
const vec4Of = (value: unknown): Vec4 | undefined => {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : undefined;
  const x = finite(source?.x), y = finite(source?.y), z = finite(source?.z), w = finite(source?.w);
  return x === undefined || y === undefined || z === undefined || w === undefined ? undefined : { x, y, z, w };
};
const vec2Of = (value: unknown): { x: number; y: number } | undefined => {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : undefined;
  const x = finite(source?.x), y = finite(source?.y);
  return x === undefined || y === undefined ? undefined : { x, y };
};
/**
 * Whether `target` is a top-level Scene Layer actor: one with no live parent actor in its layer. Only it has a Canvas
 * slot; a child follows its parent.
 */
function topLevelLayerActor(world: World | undefined, target: unknown): target is Actor {
  if (!(target instanceof Actor) || !target.sceneLayerId || target.destroyed) return false;
  const parentId = actorLayoutParentId(target);
  const parent = parentId ? world?.findActor(parentId) : undefined;
  return !parent || parent.destroyed || parent.sceneLayerId !== target.sceneLayerId;
}
const plain = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {};

/** The schema `target`'s parent gives it: its parent actor's or component's, or one cell for a free element. */
function schemaOf(world: World | undefined, target: Actor | ActorComponent): OverlaySlotSchema {
  if (target instanceof ActorComponent) {
    const parent = target.parentId ? target.owner?.components.find((component) => component.guid === target.parentId && !component.destroyed) : undefined;
    return overlaySlotSchemaForComponent(parent ? { id: parent.guid, classId: parent.classId, parentId: parent.parentId,
      properties: { scrollAxis: parent.getVariable("scrollAxis"), orientation: parent.getVariable("orientation") } } : { classId: "" },
    target.owner ? overlaySlotActor(target.owner).components : []);
  }
  const parentId = target.getVariable("parentId");
  const parent = typeof parentId === "string" ? world?.findActor(parentId) : undefined;
  // A child naming one of its parent's Named Slots is placed by that slot.
  return overlaySlotSchema({ components: parent ? parent.components.filter((component) => !component.destroyed).map((component) => ({
    classId: component.classId, parentId: component.parentId,
    properties: { scrollAxis: component.getVariable("scrollAxis"), orientation: component.getVariable("orientation"), slotName: component.getVariable("slotName") },
  })) : [] }, normalizeOverlayLayoutSlot(target.getVariable("layoutSlot"))?.slotName);
}

const isBox = (target: Actor | ActorComponent): target is ActorComponent => target instanceof ActorComponent && isOverlayLayoutClass(target.classId);
/**
 * An actor's root visual (`overlayActorRootVisual`): the actor and it are one element, whose Size to Content is either
 * one's and whose Content Padding is the visual's, so scripts read Size to Content from both and write both to the visual.
 */
const rootVisualOf = (target: Actor | ActorComponent): ActorComponent | undefined =>
  target instanceof Actor ? overlayActorRootVisual({ components: target.components.filter((component) => !component.destroyed) }) : undefined;
/** The layout box whose padding is `target`'s: a box itself, or the root box that places an actor's children. */
const paddedBoxOf = (target: Actor | ActorComponent): ActorComponent | undefined =>
  target instanceof Actor ? overlayActorRootBox(target) : isBox(target) ? target : undefined;
const storedSizeToContent = (owner: Actor | ActorComponent | undefined) => normalizeOverlayLayoutContainer(owner?.getVariable("layoutContainer"))?.sizeToContent === true;

/**
 * Whether `target` is a placed content-sized element (`overlayActorContentSized`, `isOverlayContentSizedClass`): a
 * slotted panel, button, Background Blur or Post-Processing Panel, or the root visual of a slotted actor that is one.
 * Its content always sizes it, so its Size to Content reads true and a write of it changes nothing.
 */
function slottedContentSized(world: World | undefined, target: Actor | ActorComponent): boolean {
  if (target instanceof ActorComponent) {
    if (!isOverlayContentSizedClass(target.classId) || !target.owner) return false;
    const byId = new Map(overlaySlotActor(target.owner).components.map((component) => [component.id, component]));
    if (overlaySlotParentComponent({ id: target.guid, classId: target.classId, parentId: target.parentId }, (id) => byId.get(id))) return true;
    return rootVisualOf(target.owner) === target && slottedContentSized(world, target.owner);
  }
  const actor = overlaySlotActor(target);
  if (!overlayActorContentSized(actor)) return false;
  return !!overlaySlotParent(actor, (id) => { const parent = world?.findActor(id); return parent ? overlaySlotActor(parent) : undefined; });
}

/** What an object that is no layer element reads: an element without the setting. */
const NO_ELEMENT = new ActorComponent({ classId: "ActorComponent" });

/** `target`'s layout block as scripts read it; any object that is no layer element (a Scene Layer, None) reads the defaults. */
export function scriptLayoutBlock(world: World | undefined, object: unknown, block: LayoutBlockName): Record<string, unknown> {
  const target = object instanceof Actor || object instanceof ActorComponent ? object : NO_ELEMENT;
  if (block === "canvas") {
    // Anything but a top-level layer actor reads the canvas's centre and a centred Alignment.
    const rootAnchor = target instanceof Actor && target.sceneLayerId ? world?.findSceneLayer(target.sceneLayerId)?.canvas.rootAnchor : undefined;
    const slot = resolveOverlayCanvasSlot(topLevelLayerActor(world, target) ? target.getVariable("canvasSlot") : undefined, rootAnchor);
    return {
      anchorMin: { x: slot.anchorMin[0], y: slot.anchorMin[1] }, anchorMax: { x: slot.anchorMax[0], y: slot.anchorMax[1] },
      alignment: { x: slot.alignment[0], y: slot.alignment[1] },
    };
  }
  if (block === "slot") {
    const slot = resolveOverlaySlot(target.getVariable("layoutSlot"), schemaOf(world, target));
    return {
      horizontalAlignment: slot.horizontalAlignment, verticalAlignment: slot.verticalAlignment,
      padding: { x: slot.paddingLeft, y: slot.paddingTop, z: slot.paddingRight, w: slot.paddingBottom }, size: slot.size, fillWeight: slot.fillWeight,
      fillEmptySpace: slot.fillEmptySpace, row: slot.row, column: slot.column, rowSpan: slot.rowSpan, columnSpan: slot.columnSpan,
      // The Named Slot it asks for, "" for none (Default).
      slotName: target instanceof Actor ? normalizeOverlayLayoutSlot(target.getVariable("layoutSlot"))?.slotName ?? "" : "",
    };
  }
  if (block === "container") {
    const container = normalizeOverlayLayoutContainer(target.getVariable("layoutContainer"));
    const clipping = overlayContainerClipping(container);
    const box = paddedBoxOf(target);
    if (box) {
      const side = (key: string) => finite(box.getVariable(key)) ?? 0;
      return { padding: { x: side("paddingLeft"), y: side("paddingTop"), z: side("paddingRight"), w: side("paddingBottom") }, sizeToContent: false, clipping };
    }
    const visual = rootVisualOf(target);
    const sizeToContent = container?.sizeToContent === true || storedSizeToContent(visual) || slottedContentSized(world, target);
    // One element: an actor's Content Padding is its root visual's.
    const padded = visual ? normalizeOverlayLayoutContainer(visual.getVariable("layoutContainer")) : container;
    return { padding: { x: padded?.paddingLeft ?? 0, y: padded?.paddingTop ?? 0, z: padded?.paddingRight ?? 0, w: padded?.paddingBottom ?? 0 }, sizeToContent, clipping };
  }
  const limits = normalizeOverlayLayoutSize(target.getVariable("layoutSize"));
  // A limit that is not set reads as -1.
  return { minWidth: limits?.minWidth ?? -1, maxWidth: limits?.maxWidth ?? -1, minHeight: limits?.minHeight ?? -1, maxHeight: limits?.maxHeight ?? -1 };
}

const SLOT_SIZES = ["auto", "fill"] as const;

/** "a, b or c". */
export function optionNames(options: readonly string[]): string {
  return options.length < 2 ? options.join("") : `${options.slice(0, -1).join(", ")} or ${options.at(-1)}`;
}

/** Warns that a typed option name is not one `options` holds; an absent or empty value leaves the field silently. */
function unknownOption(warn: ((message: string) => void) | undefined, node: string, field: string, value: unknown, options: readonly string[]): void {
  if (typeof value !== "string" || value === "" || options.includes(value)) return;
  warn?.(`${node} does not know "${value}", so it leaves ${field} as it was. Use ${optionNames(options)}.`);
}

/**
 * Write `fields` of `target`'s layout block (lengths in pixels, as stored): for a slot `horizontalAlignment`, `verticalAlignment`, `padding`, `size`,
 * `fillWeight`, `fillEmptySpace`, `slotName` (an actor's; "" clears it), `row`, `column`, `rowSpan`, `columnSpan`; for a container `padding`, `sizeToContent`, `clipping` (`inherit`, `overflow`, `clip`); for size limits the four limits (negative clears one).
 * for a top-level layer actor's Canvas slot `anchorMin` and `anchorMax` (both, or neither), `alignment`, each a Vector 2
 * (clamped to 0–1, Max at least Min); on any other object it warns (`warn`) and writes nothing.
 * Invalid values leave their field as it was, and a placed content-sized element's Size to Content is not written
 * (`slottedContentSized`). `write` stores a variable.
 */
export function setScriptLayoutBlock(target: unknown, block: LayoutBlockName, fields: Readonly<Record<string, unknown>>,
  write: (owner: Actor | ActorComponent, name: string, value: unknown) => void, world?: World, warn?: (message: string) => void): void {
  if (!(target instanceof Actor) && !(target instanceof ActorComponent) || target.destroyed) return;
  if (block === "canvas") {
    if (!topLevelLayerActor(world, target)) {
      warn?.("Set Canvas Anchors and Set Canvas Alignment apply only to a Scene Layer actor with no parent; a child follows its parent.");
      return;
    }
    const slot = plain(target.getVariable("canvasSlot"));
    const min = vec2Of(fields.anchorMin), max = vec2Of(fields.anchorMax), alignment = vec2Of(fields.alignment);
    if (min && max) Object.assign(slot, { anchorMinX: min.x, anchorMinY: min.y, anchorMaxX: max.x, anchorMaxY: max.y });
    if (alignment) Object.assign(slot, { alignmentX: alignment.x, alignmentY: alignment.y });
    if (!(min && max) && !alignment) return;
    write(target, "canvasSlot", normalizeOverlayCanvasSlot(slot));
    return;
  }
  if (block === "slot") {
    unknownOption(warn, "Set Slot Alignment", "Horizontal Alignment", fields.horizontalAlignment, OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS);
    unknownOption(warn, "Set Slot Alignment", "Vertical Alignment", fields.verticalAlignment, OVERLAY_SLOT_VERTICAL_ALIGNMENTS);
    unknownOption(warn, "Set Slot Size", "Size", fields.size, SLOT_SIZES);
    const slot = plain(target.getVariable("layoutSlot"));
    if ((OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS as readonly unknown[]).includes(fields.horizontalAlignment)) slot.horizontalAlignment = fields.horizontalAlignment;
    if ((OVERLAY_SLOT_VERTICAL_ALIGNMENTS as readonly unknown[]).includes(fields.verticalAlignment)) slot.verticalAlignment = fields.verticalAlignment;
    const padding = vec4Of(fields.padding);
    if (padding) Object.assign(slot, { paddingLeft: padding.x, paddingTop: padding.y, paddingRight: padding.z, paddingBottom: padding.w });
    if (fields.size === "auto" || fields.size === "fill") slot.size = fields.size;
    if (finite(fields.fillWeight) !== undefined) slot.fillWeight = fields.fillWeight;
    if (typeof fields.fillEmptySpace === "boolean") slot.fillEmptySpace = fields.fillEmptySpace;
    // A Slot Name routes an actor into its parent's Named Slot of that name; "" goes back to Default. Components have none.
    if (typeof fields.slotName === "string" && target instanceof Actor) {
      if (fields.slotName === "") delete slot.slotName; else slot.slotName = fields.slotName;
    }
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
    unknownOption(warn, "Set Clipping", "Clipping", fields.clipping, OVERLAY_CLIPPING_MODES);
    const clipping = (OVERLAY_CLIPPING_MODES as readonly unknown[]).includes(fields.clipping) ? fields.clipping : undefined;
    if (clipping !== undefined) container.clipping = clipping;
    const box = paddedBoxOf(target);
    if (box) {
      if (padding) for (const [key, value] of [["paddingLeft", padding.x], ["paddingTop", padding.y], ["paddingRight", padding.z], ["paddingBottom", padding.w]] as const) write(box, key, Math.max(0, value));
      // A box keeps its Padding in its own properties and only its Clipping in the container block; its actor has a Clipping of its own.
      if (clipping !== undefined) write(target, "layoutContainer", normalizeOverlayLayoutContainer(container));
      return;
    }
    const sizeToContent = typeof fields.sizeToContent === "boolean" && !slottedContentSized(world, target) ? fields.sizeToContent : undefined;
    if (sizeToContent === undefined && padding === undefined && clipping === undefined) return;
    // One element: an actor's Content Padding and Size to Content live on its root visual, so its own block never disagrees with it.
    const visual = rootVisualOf(target), shared = visual ? plain(visual.getVariable("layoutContainer")) : container;
    if (padding) Object.assign(shared, { paddingLeft: padding.x, paddingTop: padding.y, paddingRight: padding.z, paddingBottom: padding.w });
    if (sizeToContent !== undefined) shared.sizeToContent = sizeToContent;
    if (visual && (padding || sizeToContent !== undefined)) {
      for (const key of [...OVERLAY_CONTAINER_PADDING_KEYS, "sizeToContent"]) delete container[key];
      write(visual, "layoutContainer", normalizeOverlayLayoutContainer(shared));
    }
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

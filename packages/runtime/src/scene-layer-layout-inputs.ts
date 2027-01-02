import {
  normalizeOverlayLayoutContainer, normalizeOverlayLayoutSize, normalizeOverlayLayoutSlot, OVERLAY_LAYOUT_REVEALED_KEY, OVERLAY_PANEL_BOX_LAYOUT_KEYS,
  OVERLAY_PANEL_BOX_LAYOUT_LIST_KEYS, OVERLAY_GRID_TRACK_LIMIT, TEXT2D_LINE_WRAP_KEY, normalizeOverlayVisibility, parseOverlayGridFill, type OverlayLayoutBlocks, type OverlayVisibility,
  overlayActorRootBox, overlayNamedSlotComponent, type VirtualizedItem, normalizeOverlayCanvasSlot, type OverlayCanvasSlot, inverseQuat, quatRotateVector, type QuatObject, type Transform, type Vec3Object,
} from "@haptic/core";
import type { Actor, ActorComponent } from "@haptic/object-model";

/**
 * What a Scene Layer's layout reads from its owners' variables. `SceneLayerLayout` builds its inputs with these and
 * `SceneLayerActorRecord` compares one written owner against them, so both read exactly the same values. Text reads
 * every property its glyph layout depends on (face, size, style, wrap), so a write that changes a text's measured size
 * lays the layer out again and any other does not.
 */
const LAYOUT_PROPERTY_KEYS = ["width", "height", "widthMode", "heightMode", "gap", "paddingLeft", "paddingRight", "paddingTop", "paddingBottom",
  "scrollX", "scrollY", "scrollAxis", "visibility", "enabled", "size", "pixelScale", "fontAssetGuid", "renderer", "bold", "italic", "outline", "text",
  "wrapWidth", "wrapHeight", "autoWrap", "overflowPolicy", "minDesiredWidth", TEXT2D_LINE_WRAP_KEY, "radius", "textureGuid", "itemClassId", "itemCount", "itemWidth", "itemHeight", "columns", "overscan", "useSafeArea",
  "safeLeft", "safeRight", "safeTop", "safeBottom", "insetLeft", "insetRight", "insetTop", "insetBottom", "slotName", ...OVERLAY_PANEL_BOX_LAYOUT_KEYS] as const;

/** A component value the layout reads; any other value counts as unset. */
const isLayoutValue = (value: unknown): boolean =>
  typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value);

/**
 * What a text draws beyond its variables, which the layout measures: a Rich Text's drawn text (its Decorators expanded)
 * and, while a Size to Revealed reveal plays, its started characters.
 */
export interface SceneLayerTextInputs {
  /** Advances whenever the layout fonts change, which any text may measure from. */
  readonly fontsRevision: number;
  /** Advances whenever a drawn text or a revealed count changes, on whichever layer its Rich Text is. */
  readonly revealRevision: number;
  drawnText(component: ActorComponent): unknown;
  revealedUnits(component: ActorComponent): number | undefined;
}

/** A component's layout blocks as the layout reads them, each undefined at its defaults. */
const componentLayoutBlocks = (component: ActorComponent): OverlayLayoutBlocks => ({
  layoutSlot: normalizeOverlayLayoutSlot(component.getVariable("layoutSlot")),
  layoutContainer: normalizeOverlayLayoutContainer(component.getVariable("layoutContainer")),
  layoutSize: normalizeOverlayLayoutSize(component.getVariable("layoutSize")),
});

/** The variables of a component that its layout reads, by name, with what it draws beyond them (`SceneLayerTextInputs`). */
export function layoutProperties(component: ActorComponent, text?: SceneLayerTextInputs): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const key of LAYOUT_PROPERTY_KEYS) {
    const value = component.getVariable(key);
    if (isLayoutValue(value)) properties[key] = value;
  }
  // A Grid Panel's Column Fill and Row Fill, as the layout reads them (`parseOverlayGridFill`).
  for (const key of OVERLAY_PANEL_BOX_LAYOUT_LIST_KEYS) {
    const value = component.getVariable(key);
    if (Array.isArray(value)) properties[key] = parseOverlayGridFill(value);
  }
  const blocks = componentLayoutBlocks(component);
  if (blocks.layoutSlot) properties.layoutSlot = blocks.layoutSlot;
  if (blocks.layoutContainer) properties.layoutContainer = blocks.layoutContainer;
  if (blocks.layoutSize) properties.layoutSize = blocks.layoutSize;
  if (text && component.classId === "2DRichTextComponent") {
    const drawn = text.drawnText(component);
    if (typeof drawn === "string") properties.text = drawn;
    const revealed = text.revealedUnits(component);
    if (revealed !== undefined) properties[OVERLAY_LAYOUT_REVEALED_KEY] = revealed;
  }
  return properties;
}

/** Whether `layoutProperties(component, text)` would equal `recorded`, without building it. */
export function sameLayoutProperties(component: ActorComponent, recorded: Readonly<Record<string, unknown>>, text?: SceneLayerTextInputs): boolean {
  const rich = !!text && component.classId === "2DRichTextComponent";
  for (let index = 0; index < LAYOUT_PROPERTY_KEYS.length; index += 1) {
    const key = LAYOUT_PROPERTY_KEYS[index]!;
    if (rich && key === "text") continue;
    const value = component.getVariable(key);
    // A recorded value is never undefined, so an unset key compares as undefined on both sides.
    if ((isLayoutValue(value) ? value : undefined) !== recorded[key]) return false;
  }
  if (rich) {
    const drawn = text!.drawnText(component);
    if ((typeof drawn === "string" ? drawn : isLayoutValue(component.getVariable("text")) ? component.getVariable("text") : undefined) !== recorded.text) return false;
    if (text!.revealedUnits(component) !== recorded[OVERLAY_LAYOUT_REVEALED_KEY]) return false;
  }
  for (let index = 0; index < OVERLAY_PANEL_BOX_LAYOUT_LIST_KEYS.length; index += 1) {
    const key = OVERLAY_PANEL_BOX_LAYOUT_LIST_KEYS[index]!, value = component.getVariable(key), read = recorded[key];
    if (!Array.isArray(value)) { if (read !== undefined) return false; continue; }
    if (!Array.isArray(read) || !sameGridFill(value, read)) return false;
  }
  return sameLayoutBlock(normalizeOverlayLayoutSlot(component.getVariable("layoutSlot")), recorded.layoutSlot as object | undefined) &&
    sameLayoutBlock(normalizeOverlayLayoutContainer(component.getVariable("layoutContainer")), recorded.layoutContainer as object | undefined) &&
    sameLayoutBlock(normalizeOverlayLayoutSize(component.getVariable("layoutSize")), recorded.layoutSize as object | undefined);
}


/** Whether a live list reads as the recorded Column Fill or Row Fill (`parseOverlayGridFill`), without building it. */
function sameGridFill(value: readonly unknown[], read: readonly unknown[]): boolean {
  if (Math.min(value.length, OVERLAY_GRID_TRACK_LIMIT) !== read.length) return false;
  for (let index = 0; index < read.length; index++) {
    const entry = value[index];
    if ((typeof entry === "number" && Number.isFinite(entry) ? Math.max(0, entry) : 0) !== read[index]) return false;
  }
  return true;
}

/**
 * Whether an actor's pose is the one layout placed it at from a design pose. A write ends that whatever it writes: a
 * stretched box scaled back to 1 stands where layout had placed it from another scale.
 */
export const holdsLayoutDesign = (actor: Actor): boolean => actor.scriptTransform !== actor.transform;

const sameQuat = (a: QuatObject, b: QuatObject): boolean => a.x === b.x && a.y === b.y && a.z === b.z && a.w === b.w;

/**
 * `location` moved as if fixed to an actor posed at `from` that goes to `to`. Exactly reversed by swapping the two: an
 * axis either pose scales to nothing keeps its distance, as its scale could not be taken back.
 */
export function moveBetweenPoses(location: Readonly<Vec3Object>, from: Transform, to: Transform): Vec3Object {
  const ratio = (axis: "x" | "y" | "z") => from.scale[axis] === 0 || to.scale[axis] === 0 ? 1 : to.scale[axis] / from.scale[axis];
  const x = ratio("x"), y = ratio("y"), z = ratio("z");
  let offset: Vec3Object = { x: location.x - from.position.x, y: location.y - from.position.y, z: location.z - from.position.z };
  if (x !== 1 || y !== 1 || z !== 1 || !sameQuat(from.rotation, to.rotation)) {
    const local = quatRotateVector(inverseQuat(from.rotation), offset);
    offset = quatRotateVector(to.rotation, { x: local.x * x, y: local.y * y, z: local.z * z });
  }
  return { x: to.position.x + offset.x, y: to.position.y + offset.y, z: to.position.z + offset.z };
}

/**
 * The variables of an actor that the functions below read. `SceneLayerWrites` hears of writes to these alone, so a
 * script's own variables, which every actor of a game may write each tick, cost the layers nothing.
 */
export const ACTOR_LAYOUT_VARIABLES: ReadonlySet<string> = new Set([
  "name", "parentId", "layoutSlot", "layoutContainer", "layoutSize", "canvasSlot", "enabled", "visibility", "itemIndex", "virtualizedContainerId",
]);

export const actorLayoutName = (actor: Actor): string => String(actor.getVariable("name") ?? "");

export function actorLayoutParentId(actor: Actor): string | null {
  const parentId = actor.getVariable("parentId");
  return typeof parentId === "string" ? parentId : null;
}

/** A live actor as core's slot and button rules read it (`overlaySlotParent`, `overlayButtons`). */
export const overlaySlotActor = (actor: Actor) => ({ id: actor.guid, parentId: actorLayoutParentId(actor),
  components: actor.components.filter((component) => !component.destroyed).map((component) => ({
    id: component.guid, classId: component.classId, parentId: component.parentId,
    ...(component.classId === "2DButtonComponent" ? { properties: Object.fromEntries(component.variables) } : {}),
  })) });

/** An actor's layout blocks: a component's three, and a top-level actor's Canvas slot. */
export type ActorLayoutBlocks = OverlayLayoutBlocks & { canvasSlot?: OverlayCanvasSlot };

/** An actor's layout blocks (`layoutSlot`, `layoutContainer`, `layoutSize`, `canvasSlot`) as the layout reads them, defaulted blocks left out. */
export function actorLayoutBlocks(actor: Actor): ActorLayoutBlocks {
  const layoutSlot = normalizeOverlayLayoutSlot(actor.getVariable("layoutSlot"));
  const layoutContainer = normalizeOverlayLayoutContainer(actor.getVariable("layoutContainer"));
  const layoutSize = normalizeOverlayLayoutSize(actor.getVariable("layoutSize"));
  const canvasSlot = normalizeOverlayCanvasSlot(actor.getVariable("canvasSlot"));
  return { ...(layoutSlot ? { layoutSlot } : {}), ...(layoutContainer ? { layoutContainer } : {}), ...(layoutSize ? { layoutSize } : {}), ...(canvasSlot ? { canvasSlot } : {}) };
}

/** Whether an actor's layout blocks equal recorded ones. */
export function sameActorLayoutBlocks(actor: Actor, recorded: ActorLayoutBlocks | undefined): boolean {
  const blocks = actorLayoutBlocks(actor);
  return sameLayoutBlock(blocks.layoutSlot, recorded?.layoutSlot) && sameLayoutBlock(blocks.layoutContainer, recorded?.layoutContainer) &&
    sameLayoutBlock(blocks.layoutSize, recorded?.layoutSize) && sameLayoutBlock(blocks.canvasSlot, recorded?.canvasSlot);
}

/** Whether two read layout blocks hold the same values. */
export function sameLayoutBlock(a: object | undefined, b: object | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>, keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

/**
 * An actor's Visibility as the layout reads it (`overlay-visibility.ts`; a disabled actor counts as Collapsed). Its
 * `visible` variable is not read: the layout writes it (what draws).
 */
export const actorLayoutVisibility = (actor: Actor): OverlayVisibility =>
  actor.getVariable("enabled") === false ? "collapsed" : normalizeOverlayVisibility(actor.getVariable("visibility"));

/** The virtualized container and item index an actor stands for, when it is a container's item. */
export function actorVirtualItem(actor: Actor): VirtualizedItem | undefined {
  const index = actor.getVariable("itemIndex"), containerId = actor.getVariable("virtualizedContainerId");
  return typeof index === "number" && Number.isSafeInteger(index) && index >= 0 && typeof containerId === "string"
    ? { containerId, index } : undefined;
}

/**
 * The layout box of `parent` that holds its child actor `actor`, as layout seats it: a virtualized item's list, else the
 * Named Slot its slot names, else the parent's root box; none where the parent has no box.
 */
export function actorHoldingBox(parent: Actor, actor: Actor): ActorComponent | undefined {
  const listId = actorVirtualItem(actor)?.containerId;
  const list = listId === undefined ? undefined : parent.components.find((component) => !component.destroyed && component.guid === listId);
  if (list) return list;
  const slotName = normalizeOverlayLayoutSlot(actor.getVariable("layoutSlot"))?.slotName;
  const named = slotName === undefined ? undefined : overlayNamedSlotComponent(parent.components.map((component) =>
    ({ component, classId: component.classId, destroyed: component.destroyed, properties: { slotName: component.getVariable("slotName") } })), slotName);
  return named?.component ?? overlayActorRootBox(parent);
}

/** Whether `actorVirtualItem(actor)` would equal `recorded`, without building it. */
export function sameActorVirtualItem(actor: Actor, recorded: VirtualizedItem | undefined): boolean {
  const index = actor.getVariable("itemIndex"), containerId = actor.getVariable("virtualizedContainerId");
  const item = typeof index === "number" && Number.isSafeInteger(index) && index >= 0 && typeof containerId === "string";
  return item ? recorded?.containerId === containerId && recorded.index === index : recorded === undefined;
}

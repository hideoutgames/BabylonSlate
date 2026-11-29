import { UI_CONTROL_2D_CLASS_IDS } from "./ui-controls2d-classes";

/**
 * Slotted children of 2D Scene Layer elements: an actor whose spatial parent draws a 2D rectangle is placed by that
 * parent from its own slot data (alignment and margins) inside the parent's rectangle less the parent's padding, and
 * never inherits the parent's scale. Margins and padding are layer units, like the layout boxes' padding and gap.
 */
export const OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS = ["left", "center", "right", "fill"] as const;
export const OVERLAY_SLOT_VERTICAL_ALIGNMENTS = ["top", "center", "bottom", "fill"] as const;
export type OverlaySlotHorizontalAlignment = (typeof OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS)[number];
export type OverlaySlotVerticalAlignment = (typeof OVERLAY_SLOT_VERTICAL_ALIGNMENTS)[number];

/** Slot data of an actor. An unset alignment follows its parent (a layout box's own alignment, else Center). */
export interface OverlayLayoutSlot {
  horizontalAlignment?: OverlaySlotHorizontalAlignment;
  verticalAlignment?: OverlaySlotVerticalAlignment;
  marginLeft: number;
  marginRight: number;
  marginTop: number;
  marginBottom: number;
}

/** Inset of a slot parent's rectangle for its slotted children (layout boxes use their own Padding settings). */
export interface OverlayLayoutPadding {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Left, Top, Right, Bottom: the order the Inspector's Margin field edits them. */
export const OVERLAY_SLOT_MARGIN_KEYS = ["marginLeft", "marginTop", "marginRight", "marginBottom"] as const;
export const OVERLAY_PADDING_KEYS = ["left", "top", "right", "bottom"] as const;

const DEFAULT_SLOT: OverlayLayoutSlot = Object.freeze({ marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0 });
const DEFAULT_PADDING: OverlayLayoutPadding = Object.freeze({ left: 0, right: 0, top: 0, bottom: 0 });

const length = (value: unknown): number => typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;
const member = <T extends string>(options: readonly T[], value: unknown): T | undefined =>
  (options as readonly unknown[]).includes(value) ? value as T : undefined;

/** The slot data an actor holds, or undefined when every value is its default (the block is then omitted). */
export function normalizeOverlayLayoutSlot(value: unknown): OverlayLayoutSlot | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const horizontalAlignment = member(OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS, source.horizontalAlignment);
  const verticalAlignment = member(OVERLAY_SLOT_VERTICAL_ALIGNMENTS, source.verticalAlignment);
  const slot: OverlayLayoutSlot = {
    ...(horizontalAlignment ? { horizontalAlignment } : {}),
    ...(verticalAlignment ? { verticalAlignment } : {}),
    marginLeft: length(source.marginLeft), marginRight: length(source.marginRight),
    marginTop: length(source.marginTop), marginBottom: length(source.marginBottom),
  };
  return horizontalAlignment || verticalAlignment || OVERLAY_SLOT_MARGIN_KEYS.some((key) => slot[key] > 0) ? slot : undefined;
}

/** An actor's padding, or undefined when every side is 0. */
export function normalizeOverlayLayoutPadding(value: unknown): OverlayLayoutPadding | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const padding = { left: length(source.left), right: length(source.right), top: length(source.top), bottom: length(source.bottom) };
  return OVERLAY_PADDING_KEYS.some((key) => padding[key] > 0) ? padding : undefined;
}

/** The slot data an actor holds, with defaults. */
export function overlayLayoutSlotOf(actor: { layoutSlot?: unknown }): OverlayLayoutSlot {
  return normalizeOverlayLayoutSlot(actor.layoutSlot) ?? DEFAULT_SLOT;
}

/** The padding an actor holds, with defaults. */
export function overlayLayoutPaddingOf(actor: { layoutPadding?: unknown }): OverlayLayoutPadding {
  return normalizeOverlayLayoutPadding(actor.layoutPadding) ?? DEFAULT_PADDING;
}

/** A layout box's own alignment as the slot alignment its children follow when theirs is unset. */
export function overlaySlotAlignmentFromBox(axis: "horizontal", value: "start" | "center" | "end" | "stretch"): OverlaySlotHorizontalAlignment;
export function overlaySlotAlignmentFromBox(axis: "vertical", value: "start" | "center" | "end" | "stretch"): OverlaySlotVerticalAlignment;
export function overlaySlotAlignmentFromBox(axis: "horizontal" | "vertical", value: "start" | "center" | "end" | "stretch"): OverlaySlotHorizontalAlignment | OverlaySlotVerticalAlignment {
  if (value === "stretch") return "fill";
  if (value === "center") return "center";
  if (axis === "horizontal") return value === "end" ? "right" : "left";
  return value === "end" ? "bottom" : "top";
}

/** Components whose rectangle is the actor's unit square times its own scale. */
export const OVERLAY_SCALE_SIZED_CLASS_IDS = ["2DPanelComponent", "2DButtonComponent", "2DTextureComponent", "2DMaterialComponent", "2DPostProcessingPanelComponent"] as const;
/** Layout boxes whose resolved rectangle holds slotted children (Padding, Spacer, Mask and Anchor are not boxes). */
export const OVERLAY_SLOT_BOX_CLASS_IDS = ["2DScrollBoxComponent", "2DVerticalBoxComponent", "2DHorizontalBoxComponent", "2DOverlayBoxComponent",
  "2DVirtualizedListComponent", "2DVirtualizedGridComponent", "2DMaskPanelComponent", "2DSafeAreaComponent"] as const;
const SLOT_PARENT_CLASSES: ReadonlySet<string> = new Set<string>([...OVERLAY_SCALE_SIZED_CLASS_IDS, ...UI_CONTROL_2D_CLASS_IDS, ...OVERLAY_SLOT_BOX_CLASS_IDS]);
const SCALE_SIZED_CLASSES: ReadonlySet<string> = new Set<string>(OVERLAY_SCALE_SIZED_CLASS_IDS);
const SLOT_BOX_CLASSES: ReadonlySet<string> = new Set<string>(OVERLAY_SLOT_BOX_CLASS_IDS);
/** What makes a parent "have a surface" for the interaction-only 2D Button helper rule. */
const SURFACE_CLASSES: ReadonlySet<string> = new Set<string>([...UI_CONTROL_2D_CLASS_IDS, "2DJoystickComponent", "2DTextureComponent", "2DMaterialComponent",
  "2DPanelComponent", "2DTextComponent", "2DRichTextComponent", "2DPainterComponent", "SpriteComponent", "MeshComponent"]);

type SlotActor = { id: string; parentId: string | null; components: readonly { classId: string; destroyed?: boolean }[] };
const live = (actor: SlotActor) => actor.components.filter((component) => !component.destroyed);

export const isOverlayScaleSizedClass = (classId: string): boolean => SCALE_SIZED_CLASSES.has(classId);
export const isOverlaySlotBoxClass = (classId: string): boolean => SLOT_BOX_CLASSES.has(classId);

/** Whether an actor draws a 2D rectangle that places its child actors: a 2D surface, a UI control or a layout box. */
export function isOverlaySlotParent(actor: SlotActor): boolean {
  return live(actor).some((component) => SLOT_PARENT_CLASSES.has(component.classId));
}

/** Whether a slot parent places its children with its own Padding (non-box parents) rather than a box's settings. */
export function overlaySlotParentUsesPadding(actor: SlotActor): boolean {
  const components = live(actor);
  return components.some((component) => SLOT_PARENT_CLASSES.has(component.classId)) &&
    !components.some((component) => SLOT_BOX_CLASSES.has(component.classId));
}

type SlotComponent = { classId: string; destroyed?: boolean; parentId?: string | null; properties?: Readonly<Record<string, unknown>> };
const boxAlignment = (value: unknown): "start" | "center" | "end" | "stretch" => value === "center" || value === "end" || value === "stretch" ? value : "start";
const PROXY_CLASSES: ReadonlySet<string> = new Set<string>([...OVERLAY_SLOT_BOX_CLASS_IDS, "2DSpacerComponent"]);

/** The alignment a slot parent gives children whose own is unset: its root layout box's alignment, else Center. */
export function overlaySlotDefaultAlignment(parent: { components: readonly SlotComponent[] }): { horizontal: OverlaySlotHorizontalAlignment; vertical: OverlaySlotVerticalAlignment } {
  return overlayBoxSlotDefaults(parent.components.find((component) => !component.destroyed && !component.parentId && PROXY_CLASSES.has(component.classId)));
}

/** The alignment a box component gives the children that follow it; Center for any other parent and virtualized lists. */
export function overlayBoxSlotDefaults(box: SlotComponent | undefined): { horizontal: OverlaySlotHorizontalAlignment; vertical: OverlaySlotVerticalAlignment } {
  if (!box || !PROXY_CLASSES.has(box.classId) || box.classId === "2DVirtualizedListComponent" || box.classId === "2DVirtualizedGridComponent") return { horizontal: "center", vertical: "center" };
  return {
    horizontal: overlaySlotAlignmentFromBox("horizontal", boxAlignment(box.properties?.horizontalAlignment)),
    vertical: overlaySlotAlignmentFromBox("vertical", boxAlignment(box.properties?.verticalAlignment)),
  };
}

/** A slotted actor's alignment as the layout applies it: its own, or its parent's default. */
export function resolvedOverlaySlotAlignment(actor: { layoutSlot?: unknown }, parent: { components: readonly SlotComponent[] }): { horizontal: OverlaySlotHorizontalAlignment; vertical: OverlaySlotVerticalAlignment } {
  const slot = overlayLayoutSlotOf(actor), defaults = overlaySlotDefaultAlignment(parent);
  return { horizontal: slot.horizontalAlignment ?? defaults.horizontal, vertical: slot.verticalAlignment ?? defaults.vertical };
}

const isAnchorCarrier = (actor: SlotActor): boolean => {
  const components = live(actor);
  return components.length > 0 && components.every((component) => component.classId === "2DAnchorComponent");
};

const HELPER_CLASSES: ReadonlySet<string> = new Set(["2DButtonComponent", "2DFocusTargetComponent", "2DMaskComponent", "2DAnchorComponent"]);
/**
 * A helper actor that decorates its parent and occupies no slot: only Masks, Anchors, Focus Targets, and a 2D Button
 * that is interaction-only because its parent draws a surface.
 */
function isHelper(actor: SlotActor, parent: SlotActor | undefined): boolean {
  const components = live(actor);
  if (components.length === 0 || !components.every((component) => HELPER_CLASSES.has(component.classId))) return false;
  return !components.some((component) => component.classId === "2DButtonComponent") ||
    !!parent && live(parent).some((component) => SURFACE_CLASSES.has(component.classId));
}

/**
 * The slot parent that places `actor`, looking through 2D Anchor carriers as parenting does, or null when the actor is
 * free: its spatial parent draws no rectangle, or it is a helper (an anchor carrier, the interaction-only button).
 */
export function overlaySlotParent<A extends SlotActor>(actor: A, actorById: (id: string) => A | undefined): A | null {
  if (isAnchorCarrier(actor) || !actor.parentId) return null;
  const direct = actorById(actor.parentId);
  if (isHelper(actor, direct)) return null;
  const seen = new Set([actor.id]);
  for (let parent = direct; parent && !seen.has(parent.id); parent = parent.parentId ? actorById(parent.parentId) : undefined) {
    seen.add(parent.id);
    if (isAnchorCarrier(parent)) continue;
    return isOverlaySlotParent(parent) ? parent : null;
  }
  return null;
}

type ComponentLike = { id: string; classId: string; parentId?: string | null; destroyed?: boolean; properties?: Readonly<Record<string, unknown>> };

/** Whether a component class draws a rectangle that places its child components. */
export const isOverlaySlotParentClass = (classId: string): boolean => SLOT_PARENT_CLASSES.has(classId);

/** Whether a slot-parent component class places its children with its own Padding rather than a box's settings. */
export const overlaySlotParentClassUsesPadding = (classId: string): boolean => SLOT_PARENT_CLASSES.has(classId) && !SLOT_BOX_CLASSES.has(classId);

/**
 * The parent component that places `component` inside one actor, as `overlaySlotParent` does for actors, or null:
 * a root component, a parent that draws no rectangle, or a helper (Button, Focus Target, Mask, Anchor). Its slot data
 * and padding are the component properties `layoutSlot` and `layoutPadding`.
 */
export function overlaySlotParentComponent<C extends ComponentLike>(component: C, componentById: (id: string) => C | undefined): C | null {
  if (!component.parentId || HELPER_CLASSES.has(component.classId)) return null;
  const parent = componentById(component.parentId);
  return parent && !parent.destroyed && SLOT_PARENT_CLASSES.has(parent.classId) ? parent : null;
}

/** A component's slot data, with defaults. */
export const overlayComponentSlotOf = (component: { properties?: Readonly<Record<string, unknown>> }): OverlayLayoutSlot =>
  overlayLayoutSlotOf({ layoutSlot: component.properties?.layoutSlot });

/** A component's padding for its slotted children, with defaults. */
export const overlayComponentPaddingOf = (component: { properties?: Readonly<Record<string, unknown>> }): OverlayLayoutPadding =>
  overlayLayoutPaddingOf({ layoutPadding: component.properties?.layoutPadding });


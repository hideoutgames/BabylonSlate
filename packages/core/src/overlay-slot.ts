import { UI_CONTROL_2D_CLASS_IDS } from "./ui-controls2d-classes";
import { overlayLayoutUnits } from "./overlay-units";

export { overlayLayoutPixels, overlayLayoutUnits } from "./overlay-units";
import {
  OVERLAY_GRID_PANEL_CLASS_ID, OVERLAY_GRID_TRACK_LIMIT, OVERLAY_PANEL_BOX_CLASSES, OVERLAY_SIZE_BOX_CLASS_ID, OVERLAY_UNIFORM_GRID_CLASS_ID, OVERLAY_WRAP_BOX_CLASS_ID, overlayNextGridCell,
  parseOverlayGridPanelProperties,
} from "./overlay-panel-boxes";

/**
 * Scene Layer slots, in the manner of Unreal's panel slots: every element reports a desired size, and the element that
 * places it (its slot parent) arranges it into a cell from its slot data, whose fields depend on the parent's type
 * (`overlaySlotSchema`). A slotted element has no layout transform: its stored position, rotation and scale are not read
 * by layout, except that a scale-sized visual keeps its own Width and Height in its scale XY. Slot and container
 * padding, gaps, box sizes and size limits are stored in pixels; layout converts them to layer units once
 * (`overlayLayoutUnits`, at the layer's Pixels Per Unit).
 */
export const OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS = ["left", "center", "right", "fill"] as const;
export const OVERLAY_SLOT_VERTICAL_ALIGNMENTS = ["top", "center", "bottom", "fill"] as const;
/** How a stack child takes the stack's main axis: its desired size, or a weighted share of what Auto children leave. */
export const OVERLAY_SLOT_SIZE_RULES = ["auto", "fill"] as const;
export type OverlaySlotHorizontalAlignment = (typeof OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS)[number];
export type OverlaySlotVerticalAlignment = (typeof OVERLAY_SLOT_VERTICAL_ALIGNMENTS)[number];
export type OverlaySlotSizeRule = (typeof OVERLAY_SLOT_SIZE_RULES)[number];

/**
 * The slot data an element stores (`layoutSlot`): a field left out takes the default of its parent's slot schema, so an
 * element moved to another kind of parent starts from that parent's defaults (`resolveOverlaySlot`).
 */
export interface OverlayLayoutSlot {
  horizontalAlignment?: OverlaySlotHorizontalAlignment;
  verticalAlignment?: OverlaySlotVerticalAlignment;
  /** The space kept around the element inside its cell, in pixels (Unreal's slot Padding). */
  paddingLeft?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  /** Stack parents only. */
  size?: OverlaySlotSizeRule;
  /** Stack parents only: a Fill child's share of the space Auto children leave. */
  fillWeight?: number;
  /** Wrap Box parents only: the child grows to take what its line leaves. */
  fillEmptySpace?: boolean;
  /** Uniform Grid and Grid Panel parents only: the child's cell, from 0. */
  row?: number;
  column?: number;
  /** Grid Panel parents only: how many rows and columns the child's cell spans, at least 1. */
  rowSpan?: number;
  columnSpan?: number;
  /**
   * Actor slots only: the Slot Name of the 2D Named Slot on the parent actor this child goes into (`overlayNamedSlotComponent`).
   * Absent, or naming no Named Slot there, the child goes where it would without it (the parent's root box or rectangle).
   */
  slotName?: string;
}

/** A slot with every field its parent's schema gives it. */
export interface ResolvedOverlaySlot {
  horizontalAlignment: OverlaySlotHorizontalAlignment;
  verticalAlignment: OverlaySlotVerticalAlignment;
  paddingLeft: number;
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  size: OverlaySlotSizeRule;
  fillWeight: number;
  fillEmptySpace: boolean;
  row: number;
  column: number;
  rowSpan: number;
  columnSpan: number;
}

/**
 * Whether a slot container draws what it holds outside its rectangle, as Unreal's widget Clipping: Inherit takes the
 * effective mode of the nearest slot-container ancestor (Allow Overflow at the top), Allow Overflow adds no clip of its
 * own, and Clip draws everything it holds only inside its laid-out rectangle (its full bounds, not the padded box).
 */
export const OVERLAY_CLIPPING_MODES = ["inherit", "overflow", "clip"] as const;
export type OverlayClipping = (typeof OVERLAY_CLIPPING_MODES)[number];
/** What a container's Clipping resolves to once Inherit has looked at its ancestors. */
export type OverlayEffectiveClipping = Exclude<OverlayClipping, "inherit">;

/**
 * What a slot parent does for its children (`layoutContainer`): the inset of its rectangle (pixels), its Clipping (omitted at
 * Inherit) and, for a scale-sized visual, Size To Content (its size becomes its children's). Layout boxes keep their own
 * Padding properties instead, and store only Clipping here.
 */
export interface OverlayLayoutContainer {
  paddingLeft?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  sizeToContent?: boolean;
  clipping?: OverlayEffectiveClipping;
}

/** Optional limits on an element's size (`layoutSize`), in pixels; a limit left out is none. Max wins over Fill, Min over Max. */
export interface OverlayLayoutSize {
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
}

export type OverlayLayoutInsets = { left: number; top: number; right: number; bottom: number };

/** The four-number order slot and container padding take everywhere they are one value (scripts, Padding fields): Left, Top, Right, Bottom. */
export const OVERLAY_SLOT_PADDING_KEYS = ["paddingLeft", "paddingTop", "paddingRight", "paddingBottom"] as const;
export const OVERLAY_CONTAINER_PADDING_KEYS = ["paddingLeft", "paddingTop", "paddingRight", "paddingBottom"] as const;
export const OVERLAY_LAYOUT_SIZE_KEYS = ["minWidth", "maxWidth", "minHeight", "maxHeight"] as const;

const length = (value: unknown): number | undefined => typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : undefined;
/** A grid index: a whole number from `min`, at most the track limit. */
const index = (value: unknown, min: number): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(OVERLAY_GRID_TRACK_LIMIT - 1 + min, Math.max(min, Math.floor(value))) : undefined;
const member = <T extends string>(options: readonly T[], value: unknown): T | undefined =>
  (options as readonly unknown[]).includes(value) ? value as T : undefined;
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/**
 * The slot data an element stores, or undefined when it stores none (the block is then omitted). Zero padding, Auto,
 * weight 1, Fill Empty Space off, row and column 0 and spans of 1 are left out.
 */
export function normalizeOverlayLayoutSlot(value: unknown): OverlayLayoutSlot | undefined {
  const source = record(value);
  if (!source) return undefined;
  const slot: OverlayLayoutSlot = {};
  const horizontalAlignment = member(OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS, source.horizontalAlignment);
  const verticalAlignment = member(OVERLAY_SLOT_VERTICAL_ALIGNMENTS, source.verticalAlignment);
  if (horizontalAlignment) slot.horizontalAlignment = horizontalAlignment;
  if (verticalAlignment) slot.verticalAlignment = verticalAlignment;
  for (const key of OVERLAY_SLOT_PADDING_KEYS) {
    const padding = length(source[key]);
    if (padding) slot[key] = padding;
  }
  if (source.size === "fill") slot.size = "fill";
  const weight = length(source.fillWeight);
  if (weight !== undefined && weight !== 1) slot.fillWeight = weight;
  if (source.fillEmptySpace === true) slot.fillEmptySpace = true;
  if (typeof source.slotName === "string" && source.slotName !== "") slot.slotName = source.slotName;
  for (const key of ["row", "column"] as const) {
    const cell = index(source[key], 0);
    if (cell) slot[key] = cell;
  }
  for (const key of ["rowSpan", "columnSpan"] as const) {
    const span = index(source[key], 1);
    if (span !== undefined && span > 1) slot[key] = span;
  }
  return Object.keys(slot).length > 0 ? slot : undefined;
}

/** The container settings an element stores, or undefined at the defaults (no padding, Size To Content off, Clipping Inherit). */
export function normalizeOverlayLayoutContainer(value: unknown): OverlayLayoutContainer | undefined {
  const source = record(value);
  if (!source) return undefined;
  const container: OverlayLayoutContainer = {};
  for (const key of OVERLAY_CONTAINER_PADDING_KEYS) {
    const padding = length(source[key]);
    if (padding) container[key] = padding;
  }
  if (source.sizeToContent === true) container.sizeToContent = true;
  if (source.clipping === "overflow" || source.clipping === "clip") container.clipping = source.clipping;
  return Object.keys(container).length > 0 ? container : undefined;
}

/** A container's stored Clipping: Inherit when it stores none. */
export const overlayContainerClipping = (container: OverlayLayoutContainer | undefined): OverlayClipping => container?.clipping ?? "inherit";

/** A container's effective Clipping: its own mode, or for Inherit the effective mode of the slot container holding it. */
export function resolveOverlayClipping(stored: OverlayClipping | undefined, inherited: OverlayEffectiveClipping): OverlayEffectiveClipping {
  return stored === "overflow" || stored === "clip" ? stored : inherited;
}

/** The size limits an element stores, or undefined when it has none. */
export function normalizeOverlayLayoutSize(value: unknown): OverlayLayoutSize | undefined {
  const source = record(value);
  if (!source) return undefined;
  const limits: OverlayLayoutSize = {};
  for (const key of OVERLAY_LAYOUT_SIZE_KEYS) {
    const limit = length(source[key]);
    if (limit !== undefined) limits[key] = limit;
  }
  return Object.keys(limits).length > 0 ? limits : undefined;
}

/** The three layout blocks of an actor or of a component's properties, as stored (undefined at defaults). */
export type OverlayLayoutBlocks = { layoutSlot?: OverlayLayoutSlot; layoutContainer?: OverlayLayoutContainer; layoutSize?: OverlayLayoutSize };
export const OVERLAY_LAYOUT_BLOCK_KEYS = ["layoutSlot", "layoutContainer", "layoutSize"] as const;

/** Every layout block a source holds, normalized, with defaulted blocks left out. */
export function normalizeOverlayLayoutBlocks(source: { layoutSlot?: unknown; layoutContainer?: unknown; layoutSize?: unknown }): OverlayLayoutBlocks {
  const layoutSlot = normalizeOverlayLayoutSlot(source.layoutSlot);
  const layoutContainer = normalizeOverlayLayoutContainer(source.layoutContainer);
  const layoutSize = normalizeOverlayLayoutSize(source.layoutSize);
  return { ...(layoutSlot ? { layoutSlot } : {}), ...(layoutContainer ? { layoutContainer } : {}), ...(layoutSize ? { layoutSize } : {}) };
}

/** A container's padding as insets (0 where unset): stored pixels, or layer units given the layer's `pixelsPerUnit`. */
export function overlayContainerPadding(container: OverlayLayoutContainer | undefined, pixelsPerUnit?: number): OverlayLayoutInsets {
  const side = (value: number | undefined) => pixelsPerUnit === undefined ? value ?? 0 : overlayLayoutUnits(value ?? 0, pixelsPerUnit);
  return { left: side(container?.paddingLeft), top: side(container?.paddingTop), right: side(container?.paddingRight), bottom: side(container?.paddingBottom) };
}

/** Size limits in layer units at the layer's Pixels Per Unit (they are stored in pixels). */
export function overlayLayoutSizeUnits(limits: OverlayLayoutSize | undefined, pixelsPerUnit: number): OverlayLayoutSize | undefined {
  if (!limits) return undefined;
  const result: OverlayLayoutSize = {};
  for (const key of OVERLAY_LAYOUT_SIZE_KEYS) if (limits[key] !== undefined) result[key] = overlayLayoutUnits(limits[key], pixelsPerUnit);
  return result;
}

/** A resolved slot with its padding in layer units at the layer's Pixels Per Unit (it is stored in pixels). */
export function overlaySlotUnits(slot: ResolvedOverlaySlot, pixelsPerUnit: number): ResolvedOverlaySlot {
  return {
    ...slot, paddingLeft: overlayLayoutUnits(slot.paddingLeft, pixelsPerUnit), paddingTop: overlayLayoutUnits(slot.paddingTop, pixelsPerUnit),
    paddingRight: overlayLayoutUnits(slot.paddingRight, pixelsPerUnit), paddingBottom: overlayLayoutUnits(slot.paddingBottom, pixelsPerUnit),
  };
}

/** Clamp a size to its limits: Max first, then Min, so Min wins a conflict. */
export function clampOverlaySize(size: number, axis: 0 | 1, limits: OverlayLayoutSize | undefined): number {
  if (!limits) return size;
  const min = axis ? limits.minHeight : limits.minWidth, max = axis ? limits.maxHeight : limits.maxWidth;
  let value = size;
  if (max !== undefined) value = Math.min(value, max);
  if (min !== undefined) value = Math.max(value, min);
  return value;
}

/** Components whose rectangle is the actor's unit square (a Texture's pixel size) times their scale: their Size is that scale. */
export const OVERLAY_SCALE_SIZED_CLASS_IDS = ["2DPanelComponent", "2DButtonComponent", "2DTextureComponent", "2DMaterialComponent", "2DPostProcessingPanelComponent",
  "2DBackgroundBlurComponent"] as const;
/**
 * 2D Named Slot (UMG's Named Slot): a box in a SceneLayerActor Class where each placed instance puts its own content. It
 * arranges what it holds as an Overlay Box does and is always sized by that content. A child actor of an instance goes
 * into it when its slot's `slotName` is the Named Slot's Slot Name (`slotName` property, default "Content", compared
 * exactly; an empty name is no target).
 */
export const OVERLAY_NAMED_SLOT_CLASS_ID = "2DNamedSlotComponent";
export const OVERLAY_NAMED_SLOT_DEFAULT_NAME = "Content";
/** Layout boxes whose resolved rectangle holds slotted children (Spacer, Mask and Anchor are not boxes). */
export const OVERLAY_SLOT_BOX_CLASS_IDS = ["2DScrollBoxComponent", "2DVerticalBoxComponent", "2DHorizontalBoxComponent", "2DOverlayBoxComponent",
  "2DVirtualizedListComponent", "2DVirtualizedGridComponent", "2DMaskPanelComponent", "2DSafeAreaComponent", OVERLAY_NAMED_SLOT_CLASS_ID, ...OVERLAY_PANEL_BOX_CLASSES] as const;

type NamedSlotCandidate = { classId: string; destroyed?: boolean; properties?: Readonly<Record<string, unknown>> };
/** A Named Slot component's Slot Name: its `slotName`, "Content" when it stores none; "" (no target) when empty. */
export function overlayNamedSlotName(component: NamedSlotCandidate): string {
  const name = component.properties?.slotName;
  return typeof name === "string" ? name : OVERLAY_NAMED_SLOT_DEFAULT_NAME;
}
/** An actor's live Named Slots with a name, in component order (duplicates included: the first one is the target). */
export function overlayNamedSlots<C extends NamedSlotCandidate>(components: readonly C[]): C[] {
  return components.filter((component) => !component.destroyed && component.classId === OVERLAY_NAMED_SLOT_CLASS_ID && overlayNamedSlotName(component) !== "");
}
/** The Named Slot of `components` a child with slot name `slotName` goes into: the first with that name, else undefined. */
export function overlayNamedSlotComponent<C extends NamedSlotCandidate>(components: readonly C[], slotName: unknown): C | undefined {
  if (typeof slotName !== "string" || slotName === "") return undefined;
  return overlayNamedSlots(components).find((component) => overlayNamedSlotName(component) === slotName);
}
const SLOT_PARENT_CLASSES: ReadonlySet<string> = new Set<string>([...OVERLAY_SCALE_SIZED_CLASS_IDS, ...UI_CONTROL_2D_CLASS_IDS, ...OVERLAY_SLOT_BOX_CLASS_IDS]);
const SCALE_SIZED_CLASSES: ReadonlySet<string> = new Set<string>(OVERLAY_SCALE_SIZED_CLASS_IDS);
const SLOT_BOX_CLASSES: ReadonlySet<string> = new Set<string>(OVERLAY_SLOT_BOX_CLASS_IDS);
const VIRTUALIZED_CLASSES: ReadonlySet<string> = new Set(["2DVirtualizedListComponent", "2DVirtualizedGridComponent"]);
/** What makes a parent "have a surface" for the interaction-only 2D Button helper rule. */
const SURFACE_CLASSES: ReadonlySet<string> = new Set<string>([...UI_CONTROL_2D_CLASS_IDS, "2DJoystickComponent", "2DTextureComponent", "2DMaterialComponent",
  "2DPanelComponent", "2DBackgroundBlurComponent", "2DTextComponent", "2DRichTextComponent", "2DPainterComponent", "SpriteComponent", "MeshComponent"]);

type SlotActor = { id: string; parentId: string | null; components: readonly { classId: string; destroyed?: boolean; parentId?: string | null; properties?: Readonly<Record<string, unknown>> }[] };
const live = (actor: Pick<SlotActor, "components">) => actor.components.filter((component) => !component.destroyed);

export const isOverlayScaleSizedClass = (classId: string): boolean => SCALE_SIZED_CLASSES.has(classId);
export const isOverlaySlotBoxClass = (classId: string): boolean => SLOT_BOX_CLASSES.has(classId);

/**
 * Slot containers that always clip what they hold by their nature (to their padded box): a Scroll Box and the
 * virtualized lists scroll, and a Mask Panel exists to clip. They have no Clipping setting and count as Clip for an
 * Inherit container inside them, as does the actor a 2D Mask decorates.
 */
const ALWAYS_CLIPPING_CLASSES: ReadonlySet<string> = new Set(["2DScrollBoxComponent", "2DVirtualizedListComponent", "2DVirtualizedGridComponent", "2DMaskPanelComponent"]);
export const overlayClassAlwaysClips = (classId: string): boolean => ALWAYS_CLIPPING_CLASSES.has(classId);
/** Whether a slot-parent class has a Clipping setting (every slot parent but those that always clip). */
export const overlayClassHasClipping = (classId: string): boolean => SLOT_PARENT_CLASSES.has(classId) && !ALWAYS_CLIPPING_CLASSES.has(classId);

/** Whether an actor draws a 2D rectangle that places its child actors: a 2D surface, a UI control or a layout box. */
export function isOverlaySlotParent(actor: SlotActor): boolean {
  return live(actor).some((component) => SLOT_PARENT_CLASSES.has(component.classId));
}

/** Whether a slot parent places its children with its own container Padding (non-box parents) rather than a box's Padding. */
export function overlaySlotParentUsesPadding(actor: SlotActor): boolean {
  const components = live(actor);
  return components.some((component) => SLOT_PARENT_CLASSES.has(component.classId)) &&
    !components.some((component) => SLOT_BOX_CLASSES.has(component.classId));
}

/** Whether an element of this class can size itself to its children (Size To Content): the scale-sized visuals. */
export const overlayClassSizesToContent = isOverlayScaleSizedClass;

/**
 * Scale-sized visuals that have no size of their own in a slot, as Unreal's Border and Button: slotted, they are their
 * content plus their Padding (Size Limits, a Fill or the cell decide the rest), whatever their scale or Size To Content.
 * Free, they keep their own size. A 2D Texture and a 2D Material keep their own size in a slot too.
 */
export const OVERLAY_CONTENT_SIZED_CLASS_IDS = ["2DPanelComponent", "2DButtonComponent", "2DBackgroundBlurComponent", "2DPostProcessingPanelComponent"] as const;
const CONTENT_SIZED_CLASSES: ReadonlySet<string> = new Set<string>(OVERLAY_CONTENT_SIZED_CLASS_IDS);
export const isOverlayContentSizedClass = (classId: string): boolean => CONTENT_SIZED_CLASSES.has(classId);

/**
 * Whether an actor's element is content-sized when slotted (`OVERLAY_CONTENT_SIZED_CLASS_IDS`): its root visual
 * (`overlayActorRootVisual`) is a panel, button, Background Blur or Post Processing Panel. A root 2D Button beside a
 * surface (a text, say) is interaction-only, so that actor keeps its own size; a root layout box makes it a box.
 */
export function overlayActorContentSized(actor: Pick<SlotActor, "components">): boolean {
  const visual = overlayActorRootVisual(actor);
  if (!visual || !CONTENT_SIZED_CLASSES.has(visual.classId)) return false;
  return visual.classId !== "2DButtonComponent" || !live(actor).some((component) => SURFACE_CLASSES.has(component.classId));
}

/** Whether an actor can size itself to its children: its root draws a scale-sized visual and is no layout box. */
export function overlayActorSizesToContent(actor: Pick<SlotActor, "components">): boolean {
  const roots = live(actor).filter((component) => !component.parentId);
  return roots.some((component) => SCALE_SIZED_CLASSES.has(component.classId)) && !roots.some((component) => SLOT_BOX_CLASSES.has(component.classId));
}

/** How a slot parent arranges its children, and the defaults of the slots it gives them. */
export type OverlaySlotSchema =
  /** Vertical Box, Horizontal Box, Scroll Box along its scroll axis: Size (Auto / Fill) and Fill Weight on `axis`, alignments and padding. */
  | { kind: "stack"; axis: "horizontal" | "vertical"; defaults: ResolvedOverlaySlot }
  /** Overlay Box, Mask Panel, Safe Area, Size Box, Scale Box, scale-sized visuals, UI controls: one cell, the parent's rectangle less its padding; defaults by parent (`overlaySlotSchemaForComponent`). */
  | { kind: "cell"; defaults: ResolvedOverlaySlot }
  /** Wrap Box: lines along `axis` that wrap; Fill Empty Space, alignments (across the line) and padding. */
  | { kind: "wrap"; axis: "horizontal" | "vertical"; defaults: ResolvedOverlaySlot }
  /** Uniform Grid: equal cells by Row and Column; alignments and padding. */
  | { kind: "uniformGrid"; defaults: ResolvedOverlaySlot }
  /** Grid Panel: cells by Row, Column, Row Span and Column Span over sized tracks; alignments and padding. */
  | { kind: "grid"; defaults: ResolvedOverlaySlot }
  /** Virtualized List and Grid: their items are generated and placed in item cells, with no authored slot. */
  | { kind: "generated"; defaults: ResolvedOverlaySlot };

const SLOT_FIELD_DEFAULTS = { paddingLeft: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, size: "auto", fillWeight: 1, fillEmptySpace: false, row: 0, column: 0, rowSpan: 1, columnSpan: 1 } as const;
/** Fill on both axes: stacks, Wrap Box, Grid Panel, Size Box, Safe Area and panel-like visuals (Unreal's Border). */
const FILL_DEFAULTS: ResolvedOverlaySlot = Object.freeze({ horizontalAlignment: "fill", verticalAlignment: "fill", ...SLOT_FIELD_DEFAULTS });
/** Centred: a 2D Button, UI controls, Scale Box, Mask Panel and virtualized items. */
const CENTER_DEFAULTS: ResolvedOverlaySlot = Object.freeze({ horizontalAlignment: "center", verticalAlignment: "center", ...SLOT_FIELD_DEFAULTS });
/** Top-left: Overlay Box and Uniform Grid. */
const LEFT_TOP_DEFAULTS: ResolvedOverlaySlot = Object.freeze({ horizontalAlignment: "left", verticalAlignment: "top", ...SLOT_FIELD_DEFAULTS });
/** Scale-sized visuals that frame what they hold, as Unreal's Border: their children fill them by default. */
const PANEL_LIKE_CLASSES: ReadonlySet<string> = new Set(["2DPanelComponent", "2DTextureComponent", "2DMaterialComponent", "2DBackgroundBlurComponent", "2DPostProcessingPanelComponent"]);
const FILL_BOX_CLASSES: ReadonlySet<string> = new Set([OVERLAY_SIZE_BOX_CLASS_ID, "2DSafeAreaComponent"]);
type SchemaComponent = { classId: string; destroyed?: boolean; properties?: Readonly<Record<string, unknown>> };
const hasButton = (components: readonly SchemaComponent[]) => components.some((component) => !component.destroyed && component.classId === "2DButtonComponent");

/**
 * The schema a slot-parent component (`{ classId, properties }`) gives its slotted children. `siblings` are the
 * components of its actor: a panel-like visual beside a 2D Button is a button, so its children are centred.
 */
export function overlaySlotSchemaForComponent(parent: SchemaComponent, siblings?: readonly SchemaComponent[]): OverlaySlotSchema {
  if (VIRTUALIZED_CLASSES.has(parent.classId)) return { kind: "generated", defaults: CENTER_DEFAULTS };
  if (parent.classId === "2DVerticalBoxComponent") return { kind: "stack", axis: "vertical", defaults: FILL_DEFAULTS };
  if (parent.classId === "2DHorizontalBoxComponent") return { kind: "stack", axis: "horizontal", defaults: FILL_DEFAULTS };
  if (parent.classId === "2DScrollBoxComponent") return { kind: "stack", axis: parent.properties?.scrollAxis === "horizontal" ? "horizontal" : "vertical", defaults: FILL_DEFAULTS };
  if (parent.classId === OVERLAY_WRAP_BOX_CLASS_ID) return { kind: "wrap", axis: parent.properties?.orientation === "vertical" ? "vertical" : "horizontal", defaults: FILL_DEFAULTS };
  if (parent.classId === OVERLAY_UNIFORM_GRID_CLASS_ID) return { kind: "uniformGrid", defaults: LEFT_TOP_DEFAULTS };
  if (parent.classId === OVERLAY_GRID_PANEL_CLASS_ID) return { kind: "grid", defaults: FILL_DEFAULTS };
  if (parent.classId === "2DOverlayBoxComponent" || parent.classId === OVERLAY_NAMED_SLOT_CLASS_ID) return { kind: "cell", defaults: LEFT_TOP_DEFAULTS };
  if (FILL_BOX_CLASSES.has(parent.classId)) return { kind: "cell", defaults: FILL_DEFAULTS };
  if (PANEL_LIKE_CLASSES.has(parent.classId) && !(siblings && hasButton(siblings))) return { kind: "cell", defaults: FILL_DEFAULTS };
  return { kind: "cell", defaults: CENTER_DEFAULTS };
}

/** The box component that lends an actor its rectangle and arranges its child actors: its first root layout box. */
export function overlayActorRootBox<C extends { classId: string; destroyed?: boolean; parentId?: string | null }>(actor: { components: readonly C[] }): C | undefined {
  return actor.components.find((component) => !component.destroyed && !component.parentId && SLOT_BOX_CLASSES.has(component.classId));
}

/**
 * The schema a slot-parent actor gives its slotted child actors: the Named Slot's its `slotName` names; else its root box's; else one cell, centred for an actor
 * with a 2D Button (a panel and a button make a button), filled for a panel-like visual, centred otherwise.
 */
export function overlaySlotSchema(parent: { components: readonly { classId: string; destroyed?: boolean; parentId?: string | null; properties?: Readonly<Record<string, unknown>> }[] },
  slotName?: unknown): OverlaySlotSchema {
  // A child naming one of the parent's Named Slots is placed by it (an Overlay Box's schema).
  const named = overlayNamedSlotComponent(parent.components, slotName);
  if (named) return overlaySlotSchemaForComponent(named);
  const box = overlayActorRootBox(parent);
  if (box) return overlaySlotSchemaForComponent(box);
  if (hasButton(parent.components)) return { kind: "cell", defaults: CENTER_DEFAULTS };
  const panel = parent.components.some((component) => !component.destroyed && PANEL_LIKE_CLASSES.has(component.classId));
  return { kind: "cell", defaults: panel ? FILL_DEFAULTS : CENTER_DEFAULTS };
}

/**
 * An actor's own visual when it is one scale-sized element (`overlayActorSizesToContent`): its first root scale-sized
 * component that draws (a 2D Button beside one is interaction-only), else its root 2D Button. The actor's rectangle and
 * this visual are one element: its Size To Content is either one's, and its content both their slotted children.
 */
export function overlayActorRootVisual<C extends { classId: string; destroyed?: boolean; parentId?: string | null }>(actor: { components: readonly C[] }): C | undefined {
  if (!overlayActorSizesToContent(actor)) return undefined;
  const roots = actor.components.filter((component) => !component.destroyed && !component.parentId && SCALE_SIZED_CLASSES.has(component.classId));
  return roots.find((component) => component.classId !== "2DButtonComponent") ?? roots[0];
}

/** Whether an actor's element asks to size itself to its content: Size To Content on the actor or on its root visual. */
export function overlayActorElementSizesToContent(actor: Pick<SlotActor, "components"> & { layoutContainer?: unknown }): boolean {
  if (!overlayActorSizesToContent(actor)) return false;
  if (normalizeOverlayLayoutContainer(actor.layoutContainer)?.sizeToContent === true) return true;
  return normalizeOverlayLayoutContainer(overlayActorRootVisual(actor)?.properties?.layoutContainer)?.sizeToContent === true;
}

/**
 * A stored slot completed with its parent schema's defaults. Size and Fill Weight only apply in a stack, Fill Empty
 * Space in a Wrap Box, Row and Column in either grid and the spans in a Grid Panel; elsewhere they take their defaults.
 */
export function resolveOverlaySlot(stored: unknown, schema: OverlaySlotSchema): ResolvedOverlaySlot {
  const slot = normalizeOverlayLayoutSlot(stored) ?? {};
  const defaults = schema.defaults;
  if (schema.kind === "generated") return defaults;
  const grid = schema.kind === "uniformGrid" || schema.kind === "grid";
  return {
    horizontalAlignment: slot.horizontalAlignment ?? defaults.horizontalAlignment,
    verticalAlignment: slot.verticalAlignment ?? defaults.verticalAlignment,
    paddingLeft: slot.paddingLeft ?? 0, paddingTop: slot.paddingTop ?? 0, paddingRight: slot.paddingRight ?? 0, paddingBottom: slot.paddingBottom ?? 0,
    size: schema.kind === "stack" ? slot.size ?? defaults.size : "auto",
    fillWeight: schema.kind === "stack" ? slot.fillWeight ?? defaults.fillWeight : 1,
    fillEmptySpace: schema.kind === "wrap" && slot.fillEmptySpace === true,
    row: grid ? slot.row ?? 0 : 0,
    column: grid ? slot.column ?? 0 : 0,
    rowSpan: schema.kind === "grid" ? slot.rowSpan ?? 1 : 1,
    columnSpan: schema.kind === "grid" ? slot.columnSpan ?? 1 : 1,
  };
}

/**
 * A stored slot with only the fields `schema` has, as an element whose parent changes kind keeps it: alignments and
 * padding always; Size and Fill Weight in a stack, Fill Empty Space in a Wrap Box, Row and Column in either grid, the
 * spans in a Grid Panel; nothing for generated items. Undefined when nothing is left.
 */
export function overlaySlotForSchema(stored: unknown, schema: OverlaySlotSchema): OverlayLayoutSlot | undefined {
  const slot = normalizeOverlayLayoutSlot(stored);
  if (!slot || schema.kind === "generated") return undefined;
  const kept: OverlayLayoutSlot = { ...slot };
  if (schema.kind !== "stack") { delete kept.size; delete kept.fillWeight; }
  if (schema.kind !== "wrap") delete kept.fillEmptySpace;
  if (schema.kind !== "uniformGrid" && schema.kind !== "grid") { delete kept.row; delete kept.column; }
  if (schema.kind !== "grid") { delete kept.rowSpan; delete kept.columnSpan; }
  return normalizeOverlayLayoutSlot(kept);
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

/** Whether a slot-parent component class places its children with its own container Padding rather than a box's Padding. */
export const overlaySlotParentClassUsesPadding = (classId: string): boolean => SLOT_PARENT_CLASSES.has(classId) && !SLOT_BOX_CLASSES.has(classId);

/**
 * The parent component that places `component` inside one actor, as `overlaySlotParent` does for actors, or null:
 * a root component, a parent that draws no rectangle, or a helper (Focus Target, Mask, Anchor, and a 2D Button that
 * is interaction-only because a sibling draws a surface; without `siblings`, every Button). Its layout blocks are the
 * component properties `layoutSlot`, `layoutContainer` and `layoutSize`.
 */
export function overlaySlotParentComponent<C extends ComponentLike>(component: C, componentById: (id: string) => C | undefined, siblings?: readonly C[]): C | null {
  if (!component.parentId) return null;
  const drawingButton = component.classId === "2DButtonComponent" && !!siblings && !siblings.some((sibling) => !sibling.destroyed && SURFACE_CLASSES.has(sibling.classId));
  if (HELPER_CLASSES.has(component.classId) && !drawingButton) return null;
  const parent = componentById(component.parentId);
  return parent && !parent.destroyed && SLOT_PARENT_CLASSES.has(parent.classId) ? parent : null;
}

/** A slotted actor's slot as layout applies it, from its parent's schema. */
export function resolvedOverlayActorSlot(actor: { layoutSlot?: unknown }, parent: Parameters<typeof overlaySlotSchema>[0]): ResolvedOverlaySlot {
  return resolveOverlaySlot(actor.layoutSlot, overlaySlotSchema(parent, normalizeOverlayLayoutSlot(actor.layoutSlot)?.slotName));
}

/** A slotted component's slot as layout applies it, from its parent component's schema. */
export function resolvedOverlayComponentSlot(component: { properties?: Readonly<Record<string, unknown>> }, parent: SchemaComponent, siblings?: readonly SchemaComponent[]): ResolvedOverlaySlot {
  return resolveOverlaySlot(component.properties?.layoutSlot, overlaySlotSchemaForComponent(parent, siblings));
}

/** Whether a box lays its children out in grid cells by Row and Column (Uniform Grid, Grid Panel). */
export const isOverlayGridClass = (classId: string): boolean => classId === OVERLAY_UNIFORM_GRID_CLASS_ID || classId === OVERLAY_GRID_PANEL_CLASS_ID;

/**
 * The slot an element joining the box `parent` (a component; undefined for a parent without a root box) stores: in a
 * Uniform Grid or Grid Panel, its stored slot with Row and Column of the next free cell after `siblings` (the slots its
 * new siblings store, cells their spans cover counting as taken), so children dropped in one by one fill the grid
 * rather than stacking in the first cell; any other parent keeps the stored slot as it is.
 */
export function overlaySlotInNextGridCell(stored: unknown, parent: { classId: string; properties?: Readonly<Record<string, unknown>> } | undefined,
  siblings: readonly unknown[]): OverlayLayoutSlot | undefined {
  const slot = normalizeOverlayLayoutSlot(stored);
  const schema = parent ? overlaySlotSchemaForComponent(parent) : undefined;
  if (!schema || schema.kind !== "uniformGrid" && schema.kind !== "grid") return slot;
  const taken: Array<{ row: number; column: number }> = [];
  for (const sibling of siblings) {
    const cell = resolveOverlaySlot(sibling, schema);
    for (let row = cell.row; row < cell.row + cell.rowSpan; row++) for (let column = cell.column; column < cell.column + cell.columnSpan; column++) taken.push({ row, column });
  }
  const columns = schema.kind === "grid" ? parseOverlayGridPanelProperties(parent!.properties).columnFill.length : 0;
  const { row, column } = overlayNextGridCell(taken, columns);
  return normalizeOverlayLayoutSlot({ ...slot, row, column });
}

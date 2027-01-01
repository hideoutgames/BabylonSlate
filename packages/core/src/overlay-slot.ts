import { UI_CONTROL_2D_CLASS_IDS } from "./ui-controls2d-classes";
import { OVERLAY_BUTTON_CLASS_ID, overlayButtonHasMaterial } from "./overlay-button";
import {
  OVERLAY_GRID_PANEL_CLASS_ID, OVERLAY_GRID_TRACK_LIMIT, OVERLAY_PANEL_BOX_CLASSES, OVERLAY_SIZE_BOX_CLASS_ID, OVERLAY_UNIFORM_GRID_CLASS_ID, OVERLAY_WRAP_BOX_CLASS_ID, overlayNextGridCell,
  parseOverlayGridPanelProperties,
} from "./overlay-panel-boxes";

/**
 * Scene Layer slots, in the manner of Unreal's panel slots: every element reports a desired size, and the element that
 * places it (its slot parent) arranges it into a cell from its slot data, whose fields depend on the parent's type
 * (`overlaySlotSchema`). A slotted element has no layout transform: its stored position, rotation and scale are not read
 * by layout, except that a scale-sized visual keeps its own Width and Height in its scale XY. Slot and container
 * padding, gaps, box sizes and size limits are layer units, which are design pixels.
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
 * Inherit) and, for a scale-sized visual, Size to Content (its size becomes its children's). Layout boxes keep their own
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

/** The container settings an element stores, or undefined at the defaults (no padding, Size to Content off, Clipping Inherit). */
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

/** A container's padding as insets (0 where unset). */
export function overlayContainerPadding(container: OverlayLayoutContainer | undefined): OverlayLayoutInsets {
  return { left: container?.paddingLeft ?? 0, top: container?.paddingTop ?? 0, right: container?.paddingRight ?? 0, bottom: container?.paddingBottom ?? 0 };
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

/**
 * The side, in layer units (design pixels), of the square a scale-sized visual draws at scale 1 (`OVERLAY_SCALE_SIZED_CLASS_IDS`):
 * a 2D Panel, 2D Button, 2D Material, 2D Background Blur or Post-Processing Panel at scale 1 is 100 × 100 pixels.
 */
export const OVERLAY_SURFACE_SIZE = 100;

/**
 * Components whose rectangle is the actor's `OVERLAY_SURFACE_SIZE` square (a Texture's pixel size) times their scale:
 * their Size is that square times their scale.
 */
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
/** Layout boxes whose resolved rectangle holds slotted children (Spacer and Mask are not boxes). */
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

type SlotActorComponent = { id?: string; classId: string; destroyed?: boolean; parentId?: string | null; properties?: Readonly<Record<string, unknown>> };
type SlotActor = { id: string; parentId: string | null; components: readonly SlotActorComponent[] };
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

/** Whether an element of this class can size itself to its children (Size to Content): the scale-sized visuals. */
export const overlayClassSizesToContent = isOverlayScaleSizedClass;

/**
 * Scale-sized visuals that have no size of their own in a slot, as Unreal's Border and Button: slotted, they are their
 * content plus their Padding (Size Limits, a Fill or the cell decide the rest), whatever their scale or Size to Content.
 * Free, they keep their own size. A 2D Texture and a 2D Material keep their own size in a slot too.
 */
export const OVERLAY_CONTENT_SIZED_CLASS_IDS = ["2DPanelComponent", "2DButtonComponent", "2DBackgroundBlurComponent", "2DPostProcessingPanelComponent"] as const;
const CONTENT_SIZED_CLASSES: ReadonlySet<string> = new Set<string>(OVERLAY_CONTENT_SIZED_CLASS_IDS);
export const isOverlayContentSizedClass = (classId: string): boolean => CONTENT_SIZED_CLASSES.has(classId);

/**
 * Whether an actor's element is content-sized when slotted (`OVERLAY_CONTENT_SIZED_CLASS_IDS`): its root visual
 * (`overlayActorRootVisual`) is a panel, button, Background Blur or Post-Processing Panel, and the only one that draws
 * at its root. A root 2D Button beside a surface (a text, say) only makes it clickable, and a panel beside another root
 * surface is a background to it, not a frame around child content: such an actor keeps its own size, the largest of
 * what it draws, as a free one does (sized by its content, an empty panel would size the whole actor, its text
 * included, to nothing). A root layout box makes it a box.
 */
export function overlayActorContentSized(actor: Pick<SlotActor, "components">): boolean {
  const visual = overlayActorRootVisual(actor);
  return !!visual && CONTENT_SIZED_CLASSES.has(visual.classId) &&
    !live(actor).some((component) => component !== visual && !component.parentId && SURFACE_CLASSES.has(component.classId));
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
/**
 * Whether a component whose `enabled` holds `enabled` takes no input, with what it holds: a Post-Processing Panel's
 * Enabled only stops its Material, so its content takes input as under any other element. All keep their cell.
 */
export const overlayComponentOff = (classId: string, enabled: unknown): boolean => enabled === false && classId !== "2DPostProcessingPanelComponent";
/** Scale-sized visuals that frame what they hold, as Unreal's Border: their children fill them by default. */
const PANEL_LIKE_CLASSES: ReadonlySet<string> = new Set(["2DPanelComponent", "2DTextureComponent", "2DMaterialComponent", "2DBackgroundBlurComponent", "2DPostProcessingPanelComponent"]);
const FILL_BOX_CLASSES: ReadonlySet<string> = new Set([OVERLAY_SIZE_BOX_CLASS_ID, "2DSafeAreaComponent"]);
const hasButton = (components: readonly SlotActorComponent[]) => components.some((component) => !component.destroyed && component.classId === OVERLAY_BUTTON_CLASS_ID);
/** Whether `button` is an empty 2D Button on `visual`, or beside it at the actor's root: it makes the visual a button. */
const makesButton = (button: SlotActorComponent, visual: SlotActorComponent, siblings: readonly SlotActorComponent[]) => visual.classId !== OVERLAY_BUTTON_CLASS_ID &&
  !button.destroyed && button.classId === OVERLAY_BUTTON_CLASS_ID && (button.parentId ? button.parentId === visual.id : !visual.parentId) && !holdsElement(button, siblings);
const isButtonVisual = (visual: SlotActorComponent, siblings: readonly SlotActorComponent[]) => siblings.some((button) => makesButton(button, visual, siblings));

/**
 * The schema a slot-parent component (`{ classId, properties }`) gives its slotted children. `siblings` are the
 * components of its actor: a panel-like visual that a 2D Button makes clickable is a button, so its children are centred.
 */
export function overlaySlotSchemaForComponent(parent: SlotActorComponent, siblings?: readonly SlotActorComponent[]): OverlaySlotSchema {
  if (VIRTUALIZED_CLASSES.has(parent.classId)) return { kind: "generated", defaults: CENTER_DEFAULTS };
  if (parent.classId === "2DVerticalBoxComponent") return { kind: "stack", axis: "vertical", defaults: FILL_DEFAULTS };
  if (parent.classId === "2DHorizontalBoxComponent") return { kind: "stack", axis: "horizontal", defaults: FILL_DEFAULTS };
  if (parent.classId === "2DScrollBoxComponent") return { kind: "stack", axis: parent.properties?.scrollAxis === "horizontal" ? "horizontal" : "vertical", defaults: FILL_DEFAULTS };
  if (parent.classId === OVERLAY_WRAP_BOX_CLASS_ID) return { kind: "wrap", axis: parent.properties?.orientation === "vertical" ? "vertical" : "horizontal", defaults: FILL_DEFAULTS };
  if (parent.classId === OVERLAY_UNIFORM_GRID_CLASS_ID) return { kind: "uniformGrid", defaults: LEFT_TOP_DEFAULTS };
  if (parent.classId === OVERLAY_GRID_PANEL_CLASS_ID) return { kind: "grid", defaults: FILL_DEFAULTS };
  if (parent.classId === "2DOverlayBoxComponent" || parent.classId === OVERLAY_NAMED_SLOT_CLASS_ID) return { kind: "cell", defaults: LEFT_TOP_DEFAULTS };
  if (FILL_BOX_CLASSES.has(parent.classId)) return { kind: "cell", defaults: FILL_DEFAULTS };
  if (PANEL_LIKE_CLASSES.has(parent.classId) && !(siblings && isButtonVisual(parent, siblings))) return { kind: "cell", defaults: FILL_DEFAULTS };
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
 * this visual are one element: its Size to Content is either one's, its Content Padding the visual's
 * (`overlayActorElementPadding`), and its content both their slotted children.
 */
export function overlayActorRootVisual<C extends { classId: string; destroyed?: boolean; parentId?: string | null }>(actor: { components: readonly C[] }): C | undefined {
  if (!overlayActorSizesToContent(actor)) return undefined;
  const roots = actor.components.filter((component) => !component.destroyed && !component.parentId && SCALE_SIZED_CLASSES.has(component.classId));
  return roots.find((component) => component.classId !== "2DButtonComponent") ?? roots[0];
}

/**
 * An actor element's Content Padding: its root visual's (`overlayActorRootVisual`), one setting for both, which insets
 * its child actors and the visual's child components alike; without a root visual the actor's own.
 */
export function overlayActorElementPadding(actor: Pick<SlotActor, "components"> & { layoutContainer?: unknown }): OverlayLayoutInsets {
  const visual = overlayActorRootVisual(actor);
  return overlayContainerPadding(normalizeOverlayLayoutContainer(visual ? visual.properties?.layoutContainer : actor.layoutContainer));
}

/** Whether an actor's element asks to size itself to its content: Size to Content on the actor or on its root visual. */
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

/** Whether a component is a 2D element a button can hold: a visual, a layout box, a Spacer or another button, not a sound or a script. */
const isElementClass = (classId: string): boolean => SURFACE_CLASSES.has(classId) || SLOT_PARENT_CLASSES.has(classId) || classId === "2DSpacerComponent";
/** Whether a component places a button it holds: a layout box, a button, a Post-Processing Panel. On a visual a button keeps its own place. */
const placesButtons = (classId: string): boolean => SLOT_PARENT_CLASSES.has(classId) && !SURFACE_CLASSES.has(classId);
const holdsElement = (holder: SlotActorComponent, components: readonly SlotActorComponent[]): boolean =>
  holder.id !== undefined && components.some((component) => !component.destroyed && component.parentId === holder.id && isElementClass(component.classId));

/** The components holding `component` inside its actor, nearest first. */
function holdersOf(component: SlotActorComponent, components: readonly SlotActorComponent[]): SlotActorComponent[] {
  const holders: SlotActorComponent[] = [];
  for (let at: SlotActorComponent | undefined = component; at?.parentId;) {
    const parentId: string = at.parentId;
    at = components.find((entry) => !entry.destroyed && entry.id === parentId);
    if (!at || at === component || holders.includes(at)) break;
    holders.push(at);
  }
  return holders;
}
const holdingButton = (component: SlotActorComponent, components: readonly SlotActorComponent[]) =>
  holdersOf(component, components).find((holder) => holder.classId === OVERLAY_BUTTON_CLASS_ID);

const isButtonOff = (component: SlotActorComponent) => !component.destroyed && component.classId === OVERLAY_BUTTON_CLASS_ID && component.properties?.enabled === false;

/** Whether `holder`, one of an actor's `components`, is a 2D Button that is off, or a visual whose 2D Buttons (`makesButton`) all are: what it holds is off with it. */
export function overlayHolderOff(holder: SlotActorComponent, components: readonly SlotActorComponent[]): boolean {
  if (holder.classId === OVERLAY_BUTTON_CLASS_ID) return isButtonOff(holder);
  if (!SURFACE_CLASSES.has(holder.classId) || !components.some(isButtonOff)) return false;
  const buttons = components.filter((button) => makesButton(button, holder, components));
  return buttons.length > 0 && buttons.every(isButtonOff);
}

const NOTHING_OFF: ReadonlySet<string> = new Set();
/**
 * The ids of an actor's components that a 2D Button holding them turns off with itself, at any depth, as Unreal does with
 * what a disabled widget holds (`overlay-turned-off.ts`). `held`: one that holds the actor does.
 */
export function overlayComponentsTurnedOff(components: readonly SlotActorComponent[], held: boolean): ReadonlySet<string> {
  if (!held && !components.some(isButtonOff)) return NOTHING_OFF;
  return new Set(components.filter((component) => held || holdersOf(component, components).some((holder) => overlayHolderOff(holder, components) && !makesButton(component, holder, components)))
    .map((component) => component.id!));
}

/** Whether an actor draws a visual (a 2D surface, a sprite, a mesh) of its own, not one of its 2D Buttons' content: what a button can make clickable. */
export const overlayActorDraws = (actor: Pick<SlotActor, "components">): boolean => actor.components.some((component) =>
  !component.destroyed && SURFACE_CLASSES.has(component.classId) && !holdingButton(component, actor.components));

/** Whether an actor is content to a 2D Button actor holding it (a label, an icon, a box), rather than a sound or a helper. */
export const isOverlayElementActor = (actor: Pick<SlotActor, "components">): boolean => live(actor).some((component) =>
  component.classId !== OVERLAY_BUTTON_CLASS_ID && isElementClass(component.classId));

/** What an actor's 2D Buttons are (`overlayButtons`), by component id. */
export interface OverlayButtons {
  /** The buttons that are elements: laid out or placed, drawn, clicked and focused as their own rectangles. */
  readonly elements: ReadonlySet<string>;
  /** The others, in component order: each only makes a visual clickable, its actor's or, when that draws none, its parent's. */
  readonly areas: readonly string[];
  /** The buttons that draw a rectangle: every element, and a click area on its own actor's visual while it names a state Material. */
  readonly drawn: ReadonlySet<string>;
  /**
   * The buttons a click on a component goes to (several are ambiguous): the button itself, else the nearest one that holds
   * it or makes it or its holder clickable. `behind`: that button, or among several the visual it makes clickable, lies
   * behind the component, a label or caption, which so lets a hit through unless its own Hit Test takes it. `holds`: it
   * holds the component, or makes what holds it clickable. One that is `off` is passed for the next that holds it, where
   * there is one.
   */
  clicked(component: SlotActorComponent, off?: (buttonId: string) => boolean): { readonly buttons: readonly string[]; readonly behind: boolean; readonly holds: boolean };
}

/**
 * The one rule for what a 2D Button is, in Play, the viewports and the previews. It is an element when it holds
 * something (components, or, as its actor's only visual, the actors `holdsActors` says it has), when a layout box or
 * another button places it, or when there is no visual for it to make clickable. Any other is a click area. So is one a
 * box places but nothing gives a size (no Material, Content Padding, Size Limits, slot settings or box that stretches
 * it): as an element it would be 0 × 0, where nothing can click it.
 */
export function overlayButtons(actor: Pick<SlotActor, "components">, around: { parent?: Pick<SlotActor, "components">; holdsActors?: boolean } = {}): OverlayButtons {
  const components = live(actor), draws = overlayActorDraws(actor), clickable = draws || !!around.parent && overlayActorDraws(around.parent);
  const buttons = components.filter((component) => component.classId === OVERLAY_BUTTON_CLASS_ID);
  const parentClass = (button: SlotActorComponent) => (button.parentId && components.find((entry) => entry.id === button.parentId)?.classId) || "";
  const sized = (button: SlotActorComponent) => {
    const { properties = {} } = button, { kind, defaults } = overlaySlotSchemaForComponent({ classId: parentClass(button) });
    const padding = overlayContainerPadding(normalizeOverlayLayoutContainer(properties.layoutContainer));
    return overlayButtonHasMaterial(properties) || !!normalizeOverlayLayoutSlot(properties.layoutSlot) || !!normalizeOverlayLayoutSize(properties.layoutSize)
      || Object.values(padding).some((side) => side > 0) || defaults === FILL_DEFAULTS && kind !== "stack" && kind !== "wrap";
  };
  const isElement = (button: SlotActorComponent) => holdsElement(button, components)
    || !SURFACE_CLASSES.has(parentClass(button)) && (!clickable || !!holdingButton(button, components) || placesButtons(parentClass(button)) && sized(button))
    || !draws && around.holdsActors === true && overlayActorRootVisual(actor) === button;
  const elements = new Set(buttons.filter(isElement).map((button) => button.id!));
  const areas = buttons.filter((button) => !elements.has(button.id!));
  const ids = (list: readonly SlotActorComponent[]) => list.map((button) => button.id!);
  return {
    elements, areas: ids(areas),
    drawn: new Set(ids(buttons.filter((button) => elements.has(button.id!) ||
      (draws || SURFACE_CLASSES.has(parentClass(button))) && overlayButtonHasMaterial(button.properties)))),
    clicked(component, off = () => false) {
      let nearest: ReturnType<OverlayButtons["clicked"]> | undefined;
      for (const at of [component, ...holdersOf(component, components)]) {
        const found = at.classId === OVERLAY_BUTTON_CLASS_ID ? [at] : areas.filter((button) => button.parentId === at.id);
        if (!found.length) continue;
        const click = { buttons: ids(found), behind: at !== component && (found[0] === at || buttons.length > 1), holds: at !== component };
        if (!click.buttons.every(off)) return click;
        nearest ??= click;
      }
      if (nearest) return nearest;
      // An actor's only button makes all it draws clickable; among several, one on a visual only that visual.
      return { buttons: ids(buttons.length < 2 ? areas : areas.filter((button) => !SURFACE_CLASSES.has(parentClass(button)))), behind: false, holds: false };
    },
  };
}

const HELPER_CLASSES: ReadonlySet<string> = new Set([OVERLAY_BUTTON_CLASS_ID, "2DFocusTargetComponent", "2DMaskComponent"]);
/**
 * A helper actor that decorates its parent and occupies no slot: only Masks, Focus Targets, and a 2D Button under a
 * parent that draws a visual, which it makes clickable while it holds nothing.
 */
export function isOverlayHelperActor(actor: Pick<SlotActor, "components">, parent: Pick<SlotActor, "components"> | undefined): boolean {
  const components = live(actor);
  if (components.length === 0 || !components.every((component) => HELPER_CLASSES.has(component.classId))) return false;
  return !components.some((component) => component.classId === OVERLAY_BUTTON_CLASS_ID) || !!parent && overlayActorDraws(parent);
}

/**
 * The slot parent that places `actor`, or null when the actor is free: it has no parent, its parent draws no
 * rectangle, or it is a helper (the interaction-only button).
 */
export function overlaySlotParent<A extends SlotActor>(actor: A, actorById: (id: string) => A | undefined): A | null {
  if (!actor.parentId || actor.parentId === actor.id) return null;
  const parent = actorById(actor.parentId);
  if (!parent || isOverlayHelperActor(actor, parent)) return null;
  return isOverlaySlotParent(parent) ? parent : null;
}

type ComponentLike = { id: string; classId: string; parentId?: string | null; destroyed?: boolean; properties?: Readonly<Record<string, unknown>> };

/** Whether a component class draws a rectangle that places its child components. */
export const isOverlaySlotParentClass = (classId: string): boolean => SLOT_PARENT_CLASSES.has(classId);

/** Whether a slot-parent component class places its children with its own container Padding rather than a box's Padding. */
export const overlaySlotParentClassUsesPadding = (classId: string): boolean => SLOT_PARENT_CLASSES.has(classId) && !SLOT_BOX_CLASSES.has(classId);

/**
 * The parent component that places `component` inside one actor, as `overlaySlotParent` does for actors, or null:
 * a root component, a parent that draws no rectangle, a helper (Focus Target, Mask) or a 2D Button on a visual, which
 * keeps its own place there. Its layout blocks are the component properties `layoutSlot`, `layoutContainer` and `layoutSize`.
 */
export function overlaySlotParentComponent<C extends ComponentLike>(component: C, componentById: (id: string) => C | undefined): C | null {
  const button = component.classId === OVERLAY_BUTTON_CLASS_ID;
  if (!component.parentId || !button && HELPER_CLASSES.has(component.classId)) return null;
  const parent = componentById(component.parentId);
  return parent && !parent.destroyed && (button ? placesButtons(parent.classId) : SLOT_PARENT_CLASSES.has(parent.classId)) ? parent : null;
}

/** A slotted actor's slot as layout applies it, from its parent's schema. */
export function resolvedOverlayActorSlot(actor: { layoutSlot?: unknown }, parent: Parameters<typeof overlaySlotSchema>[0]): ResolvedOverlaySlot {
  return resolveOverlaySlot(actor.layoutSlot, overlaySlotSchema(parent, normalizeOverlayLayoutSlot(actor.layoutSlot)?.slotName));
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

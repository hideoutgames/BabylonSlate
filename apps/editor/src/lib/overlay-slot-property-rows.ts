import {
  isOverlayContentSizedClass,
  isOverlayLayoutClass,
  isOverlayScaleSizedClass,
  isUIControl2DClass,
  normalizeOverlayLayoutContainer,
  normalizeOverlayLayoutSize,
  normalizeOverlayLayoutSlot,
  overlayActorContentSized,
  overlayActorElementSizesToContent,
  overlayActorRootVisual,
  overlayActorSizesToContent,
  overlayClassHasClipping,
  overlayContainerClipping,
  overlayClassSizesToContent,
  overlaySlotParent,
  overlaySlotParentClassUsesPadding,
  overlaySlotParentComponent,
  overlaySlotParentUsesPadding,
  overlaySlotSchema,
  overlaySlotSchemaForComponent,
  overlayNamedSlotName,
  overlayNamedSlots,
  resolveOverlaySlot,
  OVERLAY_LAYOUT_SIZE_KEYS,
  OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS,
  OVERLAY_SLOT_VERTICAL_ALIGNMENTS,
  type OverlayClipping,
  type OverlayEffectiveClipping,
  type OverlayLayoutContainer,
  type OverlayLayoutSize,
  type OverlayLayoutSlot,
  type OverlaySlotSchema,
  type ResolvedOverlaySlot,
  type SerializedActor,
  type SerializedComponent,
} from "@haptic/core";
import { humanizePropertyLabel, type AlignmentOption, type MarginValue, type PropertyRow } from "@haptic/editor-kit";
import type { OverlayLaidOut } from "./overlay-laid-out";
import {
  EMPTY_SIZE_TO_CONTENT_DESCRIPTION, overlayComponentSizeCandidate, overlaySizeCandidate, overlaySizeDrivable, overlaySizeItem, overlaySizeRow, overlaySizeOwner, pendingOverlaySizeRow,
  withOverlaySizeEdit, type OverlaySizeEdit, type OverlaySizeItem, type SizeLink,
} from "./overlay-size-rows";
import { LAYOUT_PIXEL_ROW } from "./component-property-row-helpers";

type ActorLookup = (id: string) => SerializedActor | undefined;
type UpdateActors = (update: (actor: SerializedActor) => SerializedActor) => void;
type ComponentUpdate = (property: string, value: unknown) => void;

/** Slot alignments as the Alignment control offers them. */
export const SLOT_HORIZONTAL_ALIGNMENT_OPTIONS: readonly AlignmentOption[] = [
  { value: "left", label: "Left", glyph: "start" },
  { value: "center", label: "Center", glyph: "center" },
  { value: "right", label: "Right", glyph: "end" },
  { value: "fill", label: "Fill", glyph: "fill" },
] satisfies (AlignmentOption & { value: (typeof OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS)[number] })[];
export const SLOT_VERTICAL_ALIGNMENT_OPTIONS: readonly AlignmentOption[] = [
  { value: "top", label: "Top", glyph: "start" },
  { value: "center", label: "Center", glyph: "center" },
  { value: "bottom", label: "Bottom", glyph: "end" },
  { value: "fill", label: "Fill", glyph: "fill" },
] satisfies (AlignmentOption & { value: (typeof OVERLAY_SLOT_VERTICAL_ALIGNMENTS)[number] })[];
const SIZE_RULE_OPTIONS = [{ value: "auto", label: "Auto" }, { value: "fill", label: "Fill" }];
const CLIPPING_LABELS: Record<OverlayClipping, string> = { inherit: "Inherit", overflow: "Allow Overflow", clip: "Clip" };
const CLIPPING_OPTIONS = (["inherit", "overflow", "clip"] as const).map((value) => ({ value, label: CLIPPING_LABELS[value] }));

/**
 * The Clipping row of containers storing `stored`: an Inherit selection shows what it resolves to (`resolved`, from
 * the layout; omitted while unknown or when the selection's differ) as its live state.
 */
function clippingRow(id: string, stored: readonly OverlayClipping[], resolved: ReadonlyArray<OverlayEffectiveClipping | undefined>,
  write: (clipping: OverlayEffectiveClipping | undefined) => void): PropertyRow {
  const first = stored[0]!, mixed = stored.some((value) => value !== first);
  const inherited = !mixed && first === "inherit" && resolved[0] && resolved.every((value) => value === resolved[0]) ? resolved[0] : undefined;
  return {
    kind: "enum", id, label: "Clipping", value: first, mixed, defaultValue: "inherit", options: CLIPPING_OPTIONS,
    description: "Inherit follows the container that holds this one.",
    ...(inherited ? { status: `Inherits ${CLIPPING_LABELS[inherited]}` } : {}),
    onChange: (value) => write(value === "overflow" || value === "clip" ? value : undefined),
  };
}
const SIZE_LIMIT_LABELS: Record<(typeof OVERLAY_LAYOUT_SIZE_KEYS)[number], string> = { minWidth: "Min Width", maxWidth: "Max Width", minHeight: "Min Height", maxHeight: "Max Height" };

const NO_PADDING: MarginValue = [0, 0, 0, 0];
/** Tooltips that tell the slot's Padding (around the element) from the container's (around its children). */
export const SLOT_PADDING_DESCRIPTION = "Space kept around this element inside its cell.";
export const CONTAINER_PADDING_DESCRIPTION = "Space kept between this element's edges and its children.";
/** The container's padding row label, so an element that is both a slot and a container never shows two rows named Padding. */
export const CONTAINER_PADDING_LABEL = "Content Padding";
const slotPaddingValue = (slot: ResolvedOverlaySlot): MarginValue => [slot.paddingLeft, slot.paddingTop, slot.paddingRight, slot.paddingBottom];
const slotPaddingFields = ([paddingLeft, paddingTop, paddingRight, paddingBottom]: MarginValue) => ({ paddingLeft, paddingTop, paddingRight, paddingBottom });
const containerPadding = (container: OverlayLayoutContainer | undefined): MarginValue =>
  [container?.paddingLeft ?? 0, container?.paddingTop ?? 0, container?.paddingRight ?? 0, container?.paddingBottom ?? 0];
const paddingFields = ([paddingLeft, paddingTop, paddingRight, paddingBottom]: MarginValue) => ({ paddingLeft, paddingTop, paddingRight, paddingBottom });
/** Per side: whether the values differ. */
const mixedSides = (values: readonly MarginValue[]) => [0, 1, 2, 3].map((side) => values.some((value) => value[side] !== values[0]![side]));

/** The actor with `layoutSlot` replaced (omitted when it stores nothing). */
export function withOverlayLayoutSlot(actor: SerializedActor, slot: Partial<OverlayLayoutSlot>): SerializedActor {
  const next = { ...actor };
  const normalized = normalizeOverlayLayoutSlot(slot);
  if (normalized) next.layoutSlot = normalized; else delete next.layoutSlot;
  return next;
}

/** The actor with `layoutContainer` replaced (omitted at its defaults). */
export function withOverlayLayoutContainer(actor: SerializedActor, container: Partial<OverlayLayoutContainer>): SerializedActor {
  const next = { ...actor };
  const normalized = normalizeOverlayLayoutContainer(container);
  if (normalized) next.layoutContainer = normalized; else delete next.layoutContainer;
  return next;
}

/** The actor with `layoutSize` replaced (omitted without limits). */
export function withOverlayLayoutSize(actor: SerializedActor, limits: Partial<OverlayLayoutSize>): SerializedActor {
  const next = { ...actor };
  const normalized = normalizeOverlayLayoutSize(limits);
  if (normalized) next.layoutSize = normalized; else delete next.layoutSize;
  return next;
}

/** Whether every actor is placed by a slot parent: its Position, Rotation and Scale rows give way to its Slot rows. */
export function allOverlaySlotted(actors: readonly SerializedActor[], lookup: ActorLookup): boolean {
  return actors.length > 0 && actors.every((actor) => overlaySlotParent(actor, lookup));
}

/** Whether an actor asks to size itself to its children (Size to Content on it or on its root visual, `overlayActorElementSizesToContent`). */
const asksSizeToContent = (actor: SerializedActor) => overlayActorElementSizesToContent(actor);
/**
 * Whether Size to Content sizes an actor: it asks to and holds content (an empty one keeps its own size), from the
 * layout's `contentSized`; before the layout is known, whether it asks.
 */
const sizesToContent = (actor: SerializedActor, laidOut?: OverlayLaidOut | null) => asksSizeToContent(actor) && (laidOut ? laidOut.contentSized(actor.id) : true);
const componentAsksSizeToContent = (component: SerializedComponent) =>
  overlayClassSizesToContent(component.classId) && normalizeOverlayLayoutContainer(component.properties.layoutContainer)?.sizeToContent === true;
const STC_STATUS = "Size to Content sets the size";
/** What sets a placed panel's, button's, Background Blur's or Post-Processing Panel's size where no Fill does: it has none of its own. */
const CONTENT_STATUS = "Content sets the size";
/** Whether a placed actor has no size of its own (`overlayActorContentSized`): its content and Padding size it. */
const placedContentSized = (actor: SerializedActor, lookup: ActorLookup) => overlayActorContentSized(actor) && !!overlaySlotParent(actor, lookup);

/**
 * The actor with its element's Size to Content set (`overlayActorElementSizesToContent`): stored on its root visual,
 * the block its component card shows too, and cleared from the actor's own block, so the two never disagree.
 */
export function withOverlayElementSizeToContent(actor: SerializedActor, value: boolean): SerializedActor {
  const visual = overlayActorRootVisual(actor);
  if (!visual) return withOverlayLayoutContainer(actor, { ...normalizeOverlayLayoutContainer(actor.layoutContainer), sizeToContent: value || undefined });
  const own = normalizeOverlayLayoutContainer(actor.layoutContainer);
  const next = own?.sizeToContent ? withOverlayLayoutContainer(actor, { ...own, sizeToContent: undefined }) : { ...actor };
  next.components = actor.components.map((component) => {
    if (component !== visual) return component;
    const container = normalizeOverlayLayoutContainer({ ...normalizeOverlayLayoutContainer(component.properties.layoutContainer), sizeToContent: value || undefined });
    const properties = { ...component.properties };
    if (container) properties.layoutContainer = container; else delete properties.layoutContainer;
    return { ...component, properties };
  });
  return next;
}

/**
 * Whether a slot fills its parent on each axis: Fill alignment, and on a stack's main axis also Size Fill (an Auto
 * slot is the element's own size there, whatever its alignment), along a Wrap Box's lines Fill Empty Space.
 */
function slotFills(slot: ResolvedOverlaySlot, schema: OverlaySlotSchema): { width: boolean; height: boolean } {
  const main = schema.kind === "stack" || schema.kind === "wrap" ? schema.axis : null;
  const mainFills = schema.kind === "wrap" ? slot.fillEmptySpace : slot.size === "fill";
  return {
    width: slot.horizontalAlignment === "fill" && (main !== "horizontal" || mainFills),
    height: slot.verticalAlignment === "fill" && (main !== "vertical" || mainFills),
  };
}

/**
 * What sets an element's own size on each axis, as the status a disabled Width or Height row shows: a Fill slot on
 * its axis, else `sizedBy` (Size to Content, or the content of an element with no size of its own: its desired size,
 * which a Fill overrides).
 */
function fillStatus(width: boolean, height: boolean, sizedBy?: string): { width?: string; height?: string } {
  return {
    ...(width ? { width: "Fill sets the width" } : sizedBy ? { width: sizedBy } : {}),
    ...(height ? { height: "Fill sets the height" } : sizedBy ? { height: sizedBy } : {}),
  };
}

/**
 * The Slot rows of elements placed by parents of one kind, from that kind's schema (`overlaySlotSchema`): Size and Fill
 * Weight in a stack, Row and Column in a grid (and Row Span and Column Span in a Grid Panel), Fill Empty Space in a Wrap
 * Box, then Horizontal and Vertical Alignment and Padding (pixels). Each shows the value the layout applies (a field
 * the element does not store shows its parent's default); Reset clears the stored field.
 */
function slotRows(idPrefix: string, slots: readonly ResolvedOverlaySlot[], schemas: readonly OverlaySlotSchema[],
  write: (index: number, fields: Partial<OverlayLayoutSlot> | ((slot: ResolvedOverlaySlot) => Partial<OverlayLayoutSlot>)) => void,
  writeAll: (fields: (slot: ResolvedOverlaySlot, index: number) => Partial<OverlayLayoutSlot>) => void): PropertyRow[] {
  const first = slots[0]!, schema = schemas[0]!;
  if (schemas.some((entry) => entry.kind === "generated")) return [];
  const stack = schemas.every((entry) => entry.kind === "stack");
  const alignment = (axis: "horizontal" | "vertical", options: readonly AlignmentOption[]): PropertyRow => {
    const key = axis === "horizontal" ? "horizontalAlignment" : "verticalAlignment";
    return {
      kind: "alignment", id: `${idPrefix}-slot-${key}`, label: humanizePropertyLabel(key), axis, options,
      value: first[key], mixed: slots.some((slot) => slot[key] !== first[key]),
      defaultValue: schemas.every((entry) => entry.defaults[key] === schema.defaults[key]) ? schema.defaults[key] : null,
      // Reset (null) clears the stored field: the parent's default applies again.
      onChange: (value) => writeAll(() => ({ [key]: value ?? undefined })),
    };
  };
  const paddings = slots.map(slotPaddingValue), sides = mixedSides(paddings);
  const fill = slots.every((slot) => slot.size === "fill");
  const grid = schemas.every((entry) => entry.kind === "uniformGrid" || entry.kind === "grid");
  const spans = schemas.every((entry) => entry.kind === "grid");
  const wrap = schemas.every((entry) => entry.kind === "wrap");
  // Each element's own value, so a mixed row edits each from its own and Escape puts each back.
  const own = (key: "row" | "column" | "rowSpan" | "columnSpan" | "fillWeight") => slots.length > 1 ? {
    itemValues: slots.map((slot) => slot[key]),
    onItemValuesChange: (values: number[]) => writeAll((slot, index) => ({ [key]: values[index] ?? slot[key] })),
  } : {};
  const cell = (key: "row" | "column" | "rowSpan" | "columnSpan", label: string, min: number): PropertyRow => ({
    kind: "number", id: `${idPrefix}-slot-${key}`, label, value: first[key], mixed: slots.some((slot) => slot[key] !== first[key]),
    defaultValue: min, min, precision: 0, onChange: (value: number) => writeAll(() => ({ [key]: value })), ...own(key),
  });
  return [
    ...(grid ? [cell("row", "Row", 0), cell("column", "Column", 0)] : []),
    ...(spans ? [cell("rowSpan", "Row Span", 1), cell("columnSpan", "Column Span", 1)] : []),
    ...(wrap ? [{
      kind: "boolean", id: `${idPrefix}-slot-fill-empty-space`, label: "Fill Empty Space", value: first.fillEmptySpace,
      mixed: slots.some((slot) => slot.fillEmptySpace !== first.fillEmptySpace), defaultValue: false,
      onChange: (value: boolean) => writeAll(() => ({ fillEmptySpace: value || undefined })),
    } satisfies PropertyRow] : []),
    ...(stack ? [{
      kind: "enum", id: `${idPrefix}-slot-size`, label: "Size", value: first.size, mixed: slots.some((slot) => slot.size !== first.size),
      defaultValue: "auto", options: SIZE_RULE_OPTIONS, onChange: (value: string) => writeAll(() => ({ size: value === "fill" ? "fill" : undefined })),
    } satisfies PropertyRow, {
      kind: "number", id: `${idPrefix}-slot-fill-weight`, label: "Fill Weight", value: first.fillWeight, mixed: slots.some((slot) => slot.fillWeight !== first.fillWeight),
      defaultValue: 1, min: 0, precision: 2, disabled: !fill, ...(fill ? {} : { status: "Used when Size is Fill" }),
      onChange: (value: number) => writeAll(() => ({ fillWeight: value })), ...own("fillWeight"),
    } satisfies PropertyRow] : []),
    alignment("horizontal", SLOT_HORIZONTAL_ALIGNMENT_OPTIONS),
    alignment("vertical", SLOT_VERTICAL_ALIGNMENT_OPTIONS),
    {
      kind: "margin", id: `${idPrefix}-slot-padding`, label: "Padding", value: paddings[0]!, defaultValue: NO_PADDING, min: 0, ...LAYOUT_PIXEL_ROW, description: SLOT_PADDING_DESCRIPTION,
      mixed: sides.some(Boolean), mixedSides: sides, itemValues: paddings,
      onChange: (value) => writeAll(() => slotPaddingFields(value)),
      onItemValuesChange: (values) => values.forEach((value, index) => write(index, slotPaddingFields(value))),
    },
  ];
}

/** Rows for the four size limits (`layoutSize`, pixels): a number, or empty for none. */
function sizeLimitRows(idPrefix: string, limits: ReadonlyArray<OverlayLayoutSize | undefined>, writeAll: (key: keyof OverlayLayoutSize, value: number | undefined) => void): PropertyRow[] {
  return OVERLAY_LAYOUT_SIZE_KEYS.map((key): PropertyRow => {
    const text = (entry: OverlayLayoutSize | undefined) => entry?.[key] === undefined ? "" : String(entry[key]);
    return {
      kind: "text", id: `${idPrefix}-size-${key}`, label: SIZE_LIMIT_LABELS[key], value: text(limits[0]), unit: LAYOUT_PIXEL_ROW.unit,
      mixed: limits.some((entry) => text(entry) !== text(limits[0])), defaultValue: "",
      onChange: (value) => {
        const trimmed = value.trim();
        if (!trimmed) { writeAll(key, undefined); return; }
        const parsed = Number(trimmed);
        if (Number.isFinite(parsed) && parsed >= 0) writeAll(key, parsed);
      },
    };
  });
}

/** The Slot rows of actors that are all slotted (`slotRows`); none for a mixed or free selection. */
export function overlaySlotPropertyRows(actors: readonly SerializedActor[], lookup: ActorLookup, update: UpdateActors): PropertyRow[] {
  const parents = actors.map((actor) => overlaySlotParent(actor, lookup));
  if (actors.length === 0 || parents.some((parent) => !parent)) return [];
  const schemas = parents.map((parent, index) => overlaySlotSchema(parent!, storedSlotName(actors[index]!)));
  const slots = actors.map((actor, index) => resolveOverlaySlot(actor.layoutSlot, schemas[index]!));
  const apply = (actor: SerializedActor, fields: Partial<OverlayLayoutSlot>) =>
    overlaySlotParent(actor, lookup) ? withOverlayLayoutSlot(actor, { ...normalizeOverlayLayoutSlot(actor.layoutSlot), ...fields }) : actor;
  const ids = new Map(actors.map((actor, index) => [actor.id, index]));
  const named = namedSlotRow(actors, parents as SerializedActor[], (slotName) => update((actor) => ids.has(actor.id) ? apply(actor, { slotName }) : actor));
  return [...named, ...slotRows("actor", slots, schemas,
    (index, fields) => update((actor) => ids.get(actor.id) === index ? apply(actor, typeof fields === "function" ? fields(slots[index]!) : fields) : actor),
    (fields) => update((actor) => { const index = ids.get(actor.id); return index === undefined ? actor : apply(actor, fields(slots[index]!, index)); }))];
}

const storedSlotName = (actor: SerializedActor): string | undefined => normalizeOverlayLayoutSlot(actor.layoutSlot)?.slotName;

/**
 * The Slot row of children of one parent actor that has Named Slots: Default plus each Slot Name in component order; a
 * stored name the parent no longer has shows as `Missing: <name>` (and lays out as Default). None otherwise.
 */
function namedSlotRow(actors: readonly SerializedActor[], parents: readonly SerializedActor[], write: (slotName: string | undefined) => void): PropertyRow[] {
  const parent = parents[0]!;
  if (parents.some((entry) => entry.id !== parent.id)) return [];
  const names = [...new Set(overlayNamedSlots(parent.components).map((component) => overlayNamedSlotName(component)))];
  if (names.length === 0) return [];
  const values = actors.map((actor) => storedSlotName(actor) ?? "");
  const missing = [...new Set(values.filter((value) => value !== "" && !names.includes(value)))];
  return [{
    kind: "enum", id: "actor-slot-name", label: "Slot", value: values[0]!, mixed: values.some((value) => value !== values[0]), defaultValue: "",
    options: [{ value: "", label: "Default" }, ...names.map((name) => ({ value: name, label: name })), ...missing.map((name) => ({ value: name, label: `Missing: ${name}` }))],
    onChange: (value: string) => write(value || undefined),
  }];
}

/**
 * The Container rows of actors that are all slot parents without a layout box (boxes keep their own Padding and
 * Clipping): Padding, Size to Content when every one is a scale-sized visual with a size of its own (not a placed
 * panel or button, which its content always sizes: `lookup` finds its parent), and Clipping, showing what an Inherit
 * one resolves to (`clipping`, the layout's, by actor id). Content Padding is left out when no actor's has an effect
 * (`contentPaddingsInUse`; `holdsActors` says whether an actor places child actors, and without it the row always shows).
 */
export function overlayContainerPropertyRows(actors: readonly SerializedActor[], update: UpdateActors, clipping?: (actorId: string) => OverlayEffectiveClipping | undefined,
  lookup?: ActorLookup, holdsActors?: (actor: SerializedActor) => boolean): PropertyRow[] {
  if (actors.length === 0 || !actors.every(overlaySlotParentUsesPadding)) return [];
  const padded = !holdsActors || actors.some((actor) => contentPaddingsInUse(actor, holdsActors(actor)).actor);
  const containers = actors.map((actor) => normalizeOverlayLayoutContainer(actor.layoutContainer));
  const paddings = containers.map(containerPadding), sides = mixedSides(paddings);
  const apply = (actor: SerializedActor, fields: Partial<OverlayLayoutContainer>) =>
    overlaySlotParentUsesPadding(actor) ? withOverlayLayoutContainer(actor, { ...normalizeOverlayLayoutContainer(actor.layoutContainer), ...fields }) : actor;
  const sizable = actors.every((actor) => overlayActorSizesToContent(actor) && !(lookup && placedContentSized(actor, lookup)));
  // One element with its root visual: the row shows and writes the Size to Content its card shows.
  const sized = actors.map(asksSizeToContent);
  return [
    ...(padded ? [{
      kind: "margin", id: "actor-padding", label: CONTAINER_PADDING_LABEL, value: paddings[0]!, defaultValue: NO_PADDING, min: 0, ...LAYOUT_PIXEL_ROW, description: CONTAINER_PADDING_DESCRIPTION,
      mixed: sides.some(Boolean), mixedSides: sides, itemValues: paddings,
      onChange: (value) => update((actor) => apply(actor, paddingFields(value))),
      onItemValuesChange: (values) => {
        const byId = new Map(actors.map((actor, index) => [actor.id, values[index]]));
        update((actor) => { const value = byId.get(actor.id); return value ? apply(actor, paddingFields(value)) : actor; });
      },
    } satisfies PropertyRow] : []),
    ...(sizable ? [{
      kind: "boolean", id: "actor-size-to-content", label: "Size to Content", value: sized[0]!, mixed: sized.some((value) => value !== sized[0]),
      defaultValue: false, description: "Sizes this element to its children and Padding instead of its own Width and Height.",
      onChange: (value: boolean) => update((actor) => overlayActorSizesToContent(actor) && overlaySlotParentUsesPadding(actor) ? withOverlayElementSizeToContent(actor, value) : actor),
    } satisfies PropertyRow] : []),
    clippingRow("actor-clipping", containers.map(overlayContainerClipping), actors.map((actor) => clipping?.(actor.id)),
      (value) => update((actor) => apply(actor, { clipping: value }))),
  ];
}

/** Whether an actor places child actors: one of `actors` has it as its slot parent (`overlaySlotParent`). */
export const overlayActorHoldsActors = (actor: SerializedActor, actors: readonly SerializedActor[]): boolean =>
  actors.some((child) => child.parentId === actor.id && overlaySlotParent(child, (id) => id === actor.id ? actor : undefined) !== null);

/**
 * Which of an actor element's two Content Paddings has an effect, so the Inspector shows only that row: the actor's insets
 * the child actors it places (`holdsActors`), its root visual's the components placed beneath that visual. While the
 * element holds nothing the actor's row shows, and the visual's only when it stores one, which then counts too.
 */
function contentPaddingsInUse(actor: SerializedActor, holdsActors: boolean): { actor: boolean; visual: boolean } {
  const visual = overlayActorRootVisual(actor);
  if (!visual) return { actor: true, visual: false };
  const holdsComponents = actor.components.some((component) => parentComponentOf(component, actor.components)?.id === visual.id);
  if (holdsActors || holdsComponents) return { actor: holdsActors, visual: holdsComponents };
  return { actor: true, visual: containerPadding(normalizeOverlayLayoutContainer(visual.properties.layoutContainer)).some((side) => side > 0) };
}

/** The Size Limits rows of actors that are all slotted or all sized to their content: Min and Max Width and Height. */
export function overlaySizeLimitPropertyRows(actors: readonly SerializedActor[], lookup: ActorLookup, update: UpdateActors): PropertyRow[] {
  if (actors.length === 0 || !(allOverlaySlotted(actors, lookup) || actors.every(asksSizeToContent))) return [];
  return sizeLimitRows("actor", actors.map((actor) => normalizeOverlayLayoutSize(actor.layoutSize)),
    (key, value) => update((actor) => withOverlayLayoutSize(actor, { ...normalizeOverlayLayoutSize(actor.layoutSize), [key]: value })));
}

/** What layout gives one axis of a selection: the shared value, or mixed; undefined until layout inputs are ready. */
export type LaidOutValue = { value: number; mixed: boolean } | undefined;
/** Values below this apart are the same laid-out size (float noise from arranging). */
const LAID_OUT_EPSILON = 1e-6;

/** One axis of every item's laid-out pair: the first item's value, mixed when another differs; undefined when any is unknown. */
export function laidOutValue(pairs: ReadonlyArray<readonly [number, number] | undefined>, axis: 0 | 1, scale = 1): LaidOutValue {
  if (pairs.length === 0 || pairs.some((pair) => !pair)) return undefined;
  const values = pairs.map((pair) => Math.abs(pair![axis]) * scale);
  return { value: values[0]!, mixed: values.some((value) => Math.abs(value - values[0]!) > LAID_OUT_EPSILON) };
}

/**
 * A row for an axis layout sizes (Fill, Size to Content): disabled, saying why, and showing the size layout gives it
 * (`laid`, computed from the current document, as a number row like any other). Until the layout inputs are ready it is
 * an empty field rather than an estimate or the stored value, which is not what draws.
 */
export const laidOutAxisRow = (id: string, label: string, reason: string, laid?: LaidOutValue, precision = 2, unit?: string): PropertyRow => laid
  ? { kind: "number", id, label, value: laid.value, mixed: laid.mixed, precision, disabled: true, status: reason, ...(unit ? { unit } : {}), onChange: () => {} }
  : { kind: "text", id, label, value: "", readOnly: true, disabled: true, status: reason, onChange: () => {} };

/** The Scale row's link state, which the Size row replacing it shares (one stored lock per element). */
function scaleLinkOf(scale: PropertyRow | undefined): SizeLink | undefined {
  if (scale?.kind !== "vector3" || !scale.onLinkedChange) return undefined;
  return { linked: scale.linked, onLinkedChange: scale.onLinkedChange, ...(scale.itemLinked ? { itemLinked: scale.itemLinked } : {}) };
}

/** Per axis, the reason layout sets it for any of a selection (`Layout sets the width` when theirs differ). */
function selectionAxisStatus(each: ReadonlyArray<{ width?: string; height?: string }>): { width?: string; height?: string } {
  const axisStatus = (axis: "width" | "height") => {
    const reasons = each.map((entry) => entry[axis]);
    if (!reasons.some(Boolean)) return undefined;
    return reasons.every((reason) => reason === reasons[0]) ? reasons[0] : `Layout sets the ${axis}`;
  };
  return { width: axisStatus("width"), height: axisStatus("height") };
}

/** One status for both axes: theirs joined when they differ. */
const sizeReason = (status: { width?: string; height?: string }) =>
  status.width && status.height && status.width !== status.height ? `${status.width}; ${status.height}` : status.width ?? status.height;

/**
 * The Size row of `actors` (`overlaySizeRow`, id `actor-size`), or an empty one until layout inputs are ready; null
 * when an editable axis cannot drive an actor's scale (it keeps Scale).
 */
function actorSizeRow(actors: readonly SerializedActor[], laidOut: OverlayLaidOut | null | undefined, status: { width?: string; height?: string },
  link: SizeLink | undefined, update: UpdateActors | undefined, description?: string): PropertyRow | null {
  if (!laidOut) return pendingOverlaySizeRow("actor-size", sizeReason(status));
  const items = actors.map((actor) => overlaySizeItem(laidOut, actor.transform.scale, { actorId: actor.id }, overlaySizeOwner(actor)));
  if (items.some((item) => !item)) return pendingOverlaySizeRow("actor-size", sizeReason(status));
  if (!(status.width && status.height) && !items.every((item) => overlaySizeDrivable(item!))) return null;
  const index = new Map(actors.map((actor, position) => [actor.id, position]));
  return overlaySizeRow("actor-size", items as OverlaySizeItem[], {
    status, link, ...(description ? { description } : {}),
    write: (edits) => update?.((actor) => withOverlaySizeEdit(actor, edits[index.get(actor.id) ?? -1])),
  });
}

/**
 * The actor transform rows split for Scene Layer layout, with Size (pixels, `overlaySizeRow`) in place of Scale for 2D
 * content. A slotted selection has no layout transform: no Position, Rotation or Scale; a scale-sized visual's own Size
 * goes to its own group (`size`, writing its scale, disabled on an axis its slot fills or Size to Content sets, there
 * showing the laid-out size from `laidOut`), and Z-Order stays (`zOrder`). A free selection whose actors all draw 2D
 * content layout measures (`overlaySizeCandidate`) shows Size instead of Scale (disabled, showing the laid-out size,
 * while Size to Content sizes it); others (3D geometry, an empty actor, a selection mixing free and slotted actors, an
 * actor whose scale cannot size it) keep Scale. `update` writes the selection's Size edits as one change.
 */
export function overlayTransformGroups(rows: readonly PropertyRow[], actors: readonly SerializedActor[], lookup: ActorLookup, laidOut?: OverlayLaidOut | null,
  update?: UpdateActors): { transform: PropertyRow[]; size: PropertyRow[]; zOrder: PropertyRow[] } {
  const scale = rows.find((row) => row.id === "actor-scale");
  const link = scaleLinkOf(scale);
  const withSize = (size: PropertyRow | null) => size ? rows.map((row) => row === scale ? size : row) : [...rows];
  const slotted = actors.some((actor) => overlaySlotParent(actor, lookup));
  if (actors.length > 0 && actors.every((actor) => sizesToContent(actor, laidOut)) && !slotted) {
    return { transform: withSize(scale ? actorSizeRow(actors, laidOut, { width: STC_STATUS, height: STC_STATUS }, undefined, undefined) : null), size: [], zOrder: [] };
  }
  if (!allOverlaySlotted(actors, lookup)) {
    const sized = scale && !slotted && actors.length > 0 && actors.every(overlaySizeCandidate);
    // Size to Content is on but an actor holds nothing yet: its typed Size lasts only until it does, so the row says so.
    const emptySized = !!laidOut && actors.some((actor) => asksSizeToContent(actor) && !laidOut.contentSized(actor.id));
    return { transform: withSize(sized ? actorSizeRow(actors, laidOut, {}, link, update, emptySized ? EMPTY_SIZE_TO_CONTENT_DESCRIPTION : undefined) : null), size: [], zOrder: [] };
  }
  const layoutIds = new Set(["actor-position", "actor-rotation", "actor-scale", "actor-z-order"]);
  const visuals = actors.every((actor) => actor.components.some((component) => isOverlayScaleSizedClass(component.classId)) && overlaySlotParentUsesPadding(actor));
  let size: PropertyRow[] = [];
  if (visuals && scale) {
    const fills = actors.map((actor) => {
      const schema = overlaySlotSchema(overlaySlotParent(actor, lookup)!, storedSlotName(actor));
      return slotFills(resolveOverlaySlot(actor.layoutSlot, schema), schema);
    });
    // An axis layout sets for any selected element is shown, not edited: an edit would write a scale that does not draw.
    // A placed panel or button has no size of its own: a Fill or its content sets both axes.
    const status = selectionAxisStatus(actors.map((actor, index) => fillStatus(fills[index]!.width, fills[index]!.height,
      overlayActorContentSized(actor) ? CONTENT_STATUS : sizesToContent(actor, laidOut) ? STC_STATUS : undefined)));
    const row = actorSizeRow(actors, laidOut, status, link, update);
    size = row ? [row] : [];
  }
  return { transform: rows.filter((row) => !layoutIds.has(row.id)), size, zOrder: rows.filter((row) => row.id === "actor-z-order") };
}

/**
 * `next` with a slotted actor's stored X and Y put back: a transform edit over a selection that mixes free and slotted
 * actors moves only the free ones.
 */
export function keepSlottedPosition(before: SerializedActor, next: SerializedActor, lookup: ActorLookup): SerializedActor {
  if (!overlaySlotParent(before, lookup)) return next;
  const [x, y] = before.transform.position, position = next.transform.position;
  if (position[0] === x && position[1] === y) return next;
  return { ...next, transform: { ...next.transform, position: [x, y, position[2]] } };
}

const parentComponentOf = (component: SerializedComponent, siblings: readonly SerializedComponent[]) => {
  const byId = new Map(siblings.map((entry) => [entry.id, entry]));
  return overlaySlotParentComponent(component, (id) => byId.get(id));
};

/** The Slot rows of a component placed by its parent component, edited as its `layoutSlot` property. */
export function componentSlotPropertyRows(actorId: string, component: SerializedComponent, siblings: readonly SerializedComponent[], update: ComponentUpdate): PropertyRow[] {
  const parent = parentComponentOf(component, siblings);
  if (!parent) return [];
  const schema = overlaySlotSchemaForComponent(parent, siblings), slot = resolveOverlaySlot(component.properties.layoutSlot, schema);
  const write = (fields: Partial<OverlayLayoutSlot>) => update("layoutSlot", normalizeOverlayLayoutSlot({ ...normalizeOverlayLayoutSlot(component.properties.layoutSlot), ...fields }));
  return slotRows(`${actorId}-${component.id}`, [slot], [schema], (_index, fields) => write(typeof fields === "function" ? fields(slot) : fields), (fields) => write(fields(slot, 0)));
}

/**
 * The Container rows of a slot-parent component: without a layout box Padding and, for a scale-sized visual with a
 * size of its own, Size to Content (not a panel or button placed under a parent component among `siblings`, nor the
 * visual of a placed actor, `element.placed`: content always sizes those); then Clipping on every one that has it (not
 * a Scroll Box, Mask Panel or virtualized list, which always clip), showing what Inherit resolves to (`resolved`, the layout's).
 * An actor's root visual whose Padding has no effect (`element.unpadded`) has no Padding row.
 */
export function componentPaddingPropertyRows(actorId: string, component: SerializedComponent, update: ComponentUpdate, resolved?: OverlayEffectiveClipping,
  element?: ElementSizeToContent, siblings?: readonly SerializedComponent[]): PropertyRow[] {
  if (!overlayClassHasClipping(component.classId)) return [];
  const container = normalizeOverlayLayoutContainer(component.properties.layoutContainer);
  const write = (fields: Partial<OverlayLayoutContainer>) => update("layoutContainer", normalizeOverlayLayoutContainer({ ...container, ...fields }));
  const clipping = clippingRow(`${actorId}-${component.id}-clipping`, [overlayContainerClipping(container)], [resolved], (value) => write({ clipping: value }));
  if (!overlaySlotParentClassUsesPadding(component.classId)) return [clipping];
  return [
    ...(element?.unpadded ? [] : [{
      kind: "margin", id: `${actorId}-${component.id}-padding`, label: CONTAINER_PADDING_LABEL, value: containerPadding(container), defaultValue: NO_PADDING, min: 0, ...LAYOUT_PIXEL_ROW, description: CONTAINER_PADDING_DESCRIPTION,
      onChange: (value) => write(paddingFields(value)),
    } satisfies PropertyRow]),
    ...(overlayClassSizesToContent(component.classId) && !element?.placed && !(isOverlayContentSizedClass(component.classId) && siblings && parentComponentOf(component, siblings)) ? [{
      kind: "boolean", id: `${actorId}-${component.id}-size-to-content`, label: "Size to Content", value: element ? element.value : container?.sizeToContent === true,
      defaultValue: false, description: "Sizes this element to its children and Padding instead of its own Width and Height.",
      onChange: (value: boolean) => element ? element.write(value) : write({ sizeToContent: value || undefined }),
    } satisfies PropertyRow] : []),
    clipping,
  ];
}

/**
 * An actor's root visual's Size to Content as one element with its actor (`overlayActorElementSizesToContent`): the
 * card row shows and writes what the actor's own row does (`withOverlayElementSizeToContent`). `placed`: the actor is
 * a placed panel or button, which its content always sizes, so the card has no row. `unpadded`: the visual's own Content
 * Padding has no effect (`contentPaddingsInUse`), so the card leaves that row to the actor's.
 */
export type ElementSizeToContent = { value: boolean; write: (value: boolean) => void; placed?: boolean; unpadded?: boolean };

/**
 * The element Size to Content of `component` when it is `actor`'s root visual (`lookup` finds its parent, `holdsActors`
 * whether it places child actors); undefined otherwise.
 */
export function overlayElementSizeToContent(actor: SerializedActor, component: SerializedComponent, update: UpdateActors, lookup?: ActorLookup,
  holdsActors?: boolean): ElementSizeToContent | undefined {
  if (overlayActorRootVisual(actor)?.id !== component.id) return undefined;
  return { value: asksSizeToContent(actor), write: (value) => update((entry) => entry.id === actor.id ? withOverlayElementSizeToContent(entry, value) : entry),
    ...(lookup && placedContentSized(actor, lookup) ? { placed: true } : {}),
    ...(holdsActors !== undefined && !contentPaddingsInUse(actor, holdsActors).visual ? { unpadded: true } : {}) };
}

/** The Size Limits rows of a component that is slotted or sized to its content. */
export function componentSizeLimitPropertyRows(actorId: string, component: SerializedComponent, siblings: readonly SerializedComponent[], update: ComponentUpdate): PropertyRow[] {
  if (!parentComponentOf(component, siblings) && !componentAsksSizeToContent(component)) return [];
  const limits = normalizeOverlayLayoutSize(component.properties.layoutSize);
  return sizeLimitRows(`${actorId}-${component.id}`, [limits], (key, value) => update("layoutSize", normalizeOverlayLayoutSize({ ...limits, [key]: value })));
}

/**
 * A SceneLayerActor Class component's transform rows (its Prefab stand-in in `laidOut`, keyed by component id), with
 * Size (pixels, `overlaySizeRow`) in place of Scale for 2D content layout measures. A slotted component has no Position,
 * Rotation or Scale (its slot places and sizes it): a scale-sized visual shows Size, disabled on an axis its slot fills
 * or Size to Content sets and there showing its laid-out size; Z-Order stays. A free component shows Size (disabled,
 * showing its laid-out size, while Size to Content sizes it); one whose scale cannot size it keeps Scale. Until
 * `laidOut` is ready Size is empty. `write` applies a Size edit (its scale, a 2D Text's wrap, or its own Width and Height). `layer`: the Class is a
 * SceneLayerActor, so a free Sprite shows Size too.
 */
export function slottedComponentTransformRows(rows: readonly PropertyRow[], component: SerializedComponent, siblings: readonly SerializedComponent[],
  laidOut?: OverlayLaidOut | null, write?: (edit: OverlaySizeEdit) => void, options: { layer?: boolean } = {}): PropertyRow[] {
  const parent = parentComponentOf(component, siblings);
  // A Prefab's stand-ins are keyed by component id; an empty Size to Content element keeps its own size.
  const sized = componentAsksSizeToContent(component) && (laidOut ? laidOut.contentSized(component.id) : true);
  const scale = rows.find((row) => row.id.endsWith("-scale"));
  const id = `${scale?.id.slice(0, -"-scale".length) ?? component.id}-size`;
  // Size to Content is on but the component holds nothing yet: its typed Size lasts only until it does, so the row says so.
  const emptySized = !parent && !!laidOut && !sized && componentAsksSizeToContent(component);
  const sizeRow = (status: { width?: string; height?: string }, owner?: SerializedComponent): PropertyRow | null => {
    if (scale?.kind !== "vector3") return null;
    const item = laidOut ? overlaySizeItem(laidOut, component.transform?.scale ?? [1, 1, 1], { actorId: component.id }, owner) : undefined;
    if (!laidOut || !item) return pendingOverlaySizeRow(id, sizeReason(status));
    if (!(status.width && status.height) && !overlaySizeDrivable(item)) return null;
    return overlaySizeRow(id, [item], { status, link: scaleLinkOf(scale), ...(emptySized ? { description: EMPTY_SIZE_TO_CONTENT_DESCRIPTION } : {}),
      write: ([edit]) => { if (edit) write?.(edit); } });
  };
  if (!parent) {
    if (!overlayComponentSizeCandidate(component, options.layer)) return [...rows];
    // A stand-in holds only its component at its origin, so a text is resized by its wrap, as the box does, and a
    // component with its own Width and Height by those (`overlaySizeItem` reads which from its class).
    const size = sizeRow(sized ? { width: STC_STATUS, height: STC_STATUS } : {}, component);
    return size ? rows.map((row) => row === scale ? size : row) : [...rows];
  }
  const schema = overlaySlotSchemaForComponent(parent, siblings), fills = slotFills(resolveOverlaySlot(component.properties.layoutSlot, schema), schema);
  // A placed panel or button has no size of its own: a Fill or its content sets it.
  const sizedBy = isOverlayContentSizedClass(component.classId) ? CONTENT_STATUS : sized ? STC_STATUS : undefined;
  const size = isOverlayScaleSizedClass(component.classId) ? sizeRow(fillStatus(fills.width, fills.height, sizedBy)) : null;
  return [...rows.filter((row) => row.id.endsWith("-z-order")), ...(size ? [size] : [])];
}

/** Components a slot resizes through their own properties (`resizeComponent` in the layout): texts, UI controls, Painters, Joysticks. */
const RESIZED_TEXT = new Set(["2DTextComponent", "2DRichTextComponent"]);
const JOYSTICK = "2DJoystickComponent";
const resizedByProperties = (classId: string) => RESIZED_TEXT.has(classId) || isUIControl2DClass(classId) || classId === "2DPainterComponent" || classId === JOYSTICK;
/** A Joystick takes the radius of the smaller side of the size its slot gives it, so a Fill on either axis sets it. */
const RADIUS_STATUS = "Fill sets the radius";

/** Which of a component's own axes layout sets, as the status a disabled row shows; with what it draws when known. */
export type ComponentLayoutAxes = { width?: string; height?: string; size?: readonly [number, number] };
/** A text its slot lays out is as high as its lines (or a Fill's cell): its Wrap Height is not read. */
const LINES_STATUS = "Lines set the height";

/**
 * The axes of a component that a slot sizes through its own properties (a 2D Text's Wrap Width and Wrap Height, a UI
 * control's or Painter's Width and Height, a Joystick's Background Radius): an axis its own slot fills under a parent
 * component, or, for a root part of a slotted actor without a root layout box, an axis the actor's slot fills (the
 * actor's parts are resized to the actor's cell). A text its slot lays out always has its height set: by a Fill, else
 * by its lines; with Auto Wrap Text off a Fill sets neither axis (it keeps its own size). Null when layout sets neither.
 */
export function componentLayoutAxes(actor: SerializedActor, component: SerializedComponent, lookup: ActorLookup, laidOut?: OverlayLaidOut | null): ComponentLayoutAxes | null {
  if (!resizedByProperties(component.classId)) return null;
  const parent = parentComponentOf(component, actor.components);
  let fills: { width: boolean; height: boolean } | null = null;
  if (parent) {
    const schema = overlaySlotSchemaForComponent(parent, actor.components);
    fills = slotFills(resolveOverlaySlot(component.properties.layoutSlot, schema), schema);
  } else if (!component.parentId) {
    const slotParent = overlaySlotParent(actor, lookup);
    const rootBox = actor.components.some((entry) => !entry.parentId && isOverlayLayoutClass(entry.classId) && entry.classId !== "2DMaskComponent");
    const scaleSized = actor.components.some((entry) => isOverlayScaleSizedClass(entry.classId));
    if (slotParent && !rootBox && !scaleSized) {
      const schema = overlaySlotSchema(slotParent, storedSlotName(actor));
      fills = slotFills(resolveOverlaySlot(actor.layoutSlot, schema), schema);
    }
  }
  if (!fills) return null;
  const text = RESIZED_TEXT.has(component.classId);
  // An unwrapped text keeps its own size, unless its Overflow Policy (Clip, Ellipsis) gives it its cell's box.
  const policy = component.properties.overflowPolicy;
  const wraps = !text || component.properties.autoWrap !== false || policy === "clip" || policy === "ellipsis";
  const status = fillStatus(fills.width && wraps, fills.height && wraps);
  if (text && !status.height) status.height = LINES_STATUS;
  if (!status.width && !status.height) return null;
  const size = laidOut?.size(actor.id, component.id);
  return { ...status, ...(size ? { size } : {}) };
}

/**
 * A component's own size rows with the axes layout sets (`componentLayoutAxes`) disabled, saying why and showing the
 * laid-out size in pixels, the unit those properties store: a 2D Text's Wrap Width and Wrap Height, a UI control's or
 * Painter's Width and Height, a Joystick's Background Radius (half its laid-out smaller side). Other rows pass through.
 */
export function withComponentLayoutAxes(rows: readonly PropertyRow[], actorId: string, component: SerializedComponent, axes: ComponentLayoutAxes | null | undefined): PropertyRow[] {
  if (!axes) return [...rows];
  if (component.classId === JOYSTICK) {
    const id = `${actorId}-${component.id}-radius`;
    const radius = axes.size ? { value: Math.min(Math.abs(axes.size[0]), Math.abs(axes.size[1])) / 2, mixed: false } : undefined;
    return rows.map((row) => row.id === id ? laidOutAxisRow(id, row.label, RADIUS_STATUS, radius, 0, "px") : row);
  }
  const text = RESIZED_TEXT.has(component.classId);
  const keys: Record<"width" | "height", string> = text ? { width: "wrapWidth", height: "wrapHeight" } : { width: "width", height: "height" };
  return rows.map((row) => {
    for (const [axis, index] of [["width", 0], ["height", 1]] as const) {
      const reason = axes[axis];
      if (!reason || row.id !== `${actorId}-${component.id}-${keys[axis]}`) continue;
      return laidOutAxisRow(row.id, row.label, reason, laidOutValue([axes.size], index), 0, "px");
    }
    return row;
  });
}

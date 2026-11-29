import {
  isOverlayScaleSizedClass,
  normalizeOverlayLayoutContainer,
  normalizeOverlayLayoutSize,
  normalizeOverlayLayoutSlot,
  overlayActorSizesToContent,
  overlayClassSizesToContent,
  overlaySlotParent,
  overlaySlotParentClassUsesPadding,
  overlaySlotParentComponent,
  overlaySlotParentUsesPadding,
  overlaySlotSchema,
  overlaySlotSchemaForComponent,
  resolveOverlaySlot,
  OVERLAY_LAYOUT_SIZE_KEYS,
  OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS,
  OVERLAY_SLOT_VERTICAL_ALIGNMENTS,
  type OverlayLayoutContainer,
  type OverlayLayoutSize,
  type OverlayLayoutSlot,
  type OverlaySlotSchema,
  type ResolvedOverlaySlot,
  type SerializedActor,
  type SerializedComponent,
} from "@haptic/core";
import { humanizePropertyLabel, type AlignmentOption, type MarginValue, type PropertyRow } from "@haptic/editor-kit";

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
const SIZE_LIMIT_LABELS: Record<(typeof OVERLAY_LAYOUT_SIZE_KEYS)[number], string> = { minWidth: "Min Width", maxWidth: "Max Width", minHeight: "Min Height", maxHeight: "Max Height" };

const NO_MARGIN: MarginValue = [0, 0, 0, 0];
const slotMargin = (slot: ResolvedOverlaySlot): MarginValue => [slot.marginLeft, slot.marginTop, slot.marginRight, slot.marginBottom];
const slotMargins = ([marginLeft, marginTop, marginRight, marginBottom]: MarginValue) => ({ marginLeft, marginTop, marginRight, marginBottom });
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

/** Whether a free actor sizes itself to its children (Size To Content on a scale-sized visual). */
const sizesToContent = (actor: SerializedActor) => normalizeOverlayLayoutContainer(actor.layoutContainer)?.sizeToContent === true && overlayActorSizesToContent(actor);
const componentSizesToContent = (component: SerializedComponent) =>
  overlayClassSizesToContent(component.classId) && normalizeOverlayLayoutContainer(component.properties.layoutContainer)?.sizeToContent === true;
const STC_STATUS = "Size To Content sets the size";

/**
 * Whether a slot fills its parent on each axis: Fill alignment, and on a stack's main axis also Size Fill (an Auto
 * slot is the element's own size there, whatever its alignment).
 */
function slotFills(slot: ResolvedOverlaySlot, schema: OverlaySlotSchema): { width: boolean; height: boolean } {
  const main = schema.kind === "stack" ? schema.axis : null;
  return {
    width: slot.horizontalAlignment === "fill" && (main !== "horizontal" || slot.size === "fill"),
    height: slot.verticalAlignment === "fill" && (main !== "vertical" || slot.size === "fill"),
  };
}

/** What a Fill or Size To Content sets of an element's own size, as the status a disabled Width or Height row shows. */
function fillStatus(width: boolean, height: boolean, sized: boolean): { width?: string; height?: string } {
  if (sized) return { width: STC_STATUS, height: STC_STATUS };
  return { ...(width ? { width: "Fill sets the width" } : {}), ...(height ? { height: "Fill sets the height" } : {}) };
}

/**
 * The Slot rows of elements placed by parents of one kind, from that kind's schema (`overlaySlotSchema`): Size and Fill
 * Weight in a stack, then Horizontal and Vertical Alignment and Margin. Each shows the value the layout applies (a field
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
  const margins = slots.map(slotMargin), sides = mixedSides(margins);
  const fill = slots.every((slot) => slot.size === "fill");
  return [
    ...(stack ? [{
      kind: "enum", id: `${idPrefix}-slot-size`, label: "Size", value: first.size, mixed: slots.some((slot) => slot.size !== first.size),
      defaultValue: "auto", options: SIZE_RULE_OPTIONS, onChange: (value: string) => writeAll(() => ({ size: value === "fill" ? "fill" : undefined })),
    } satisfies PropertyRow, {
      kind: "number", id: `${idPrefix}-slot-fill-weight`, label: "Fill Weight", value: first.fillWeight, mixed: slots.some((slot) => slot.fillWeight !== first.fillWeight),
      defaultValue: 1, min: 0, precision: 2, disabled: !fill, ...(fill ? {} : { status: "Used when Size is Fill" }),
      onChange: (value: number) => writeAll(() => ({ fillWeight: value })),
    } satisfies PropertyRow] : []),
    alignment("horizontal", SLOT_HORIZONTAL_ALIGNMENT_OPTIONS),
    alignment("vertical", SLOT_VERTICAL_ALIGNMENT_OPTIONS),
    {
      kind: "margin", id: `${idPrefix}-slot-margin`, label: "Margin", value: margins[0]!, defaultValue: NO_MARGIN, min: 0,
      mixed: sides.some(Boolean), mixedSides: sides, itemValues: margins,
      onChange: (value) => writeAll(() => slotMargins(value)),
      onItemValuesChange: (values) => values.forEach((value, index) => write(index, slotMargins(value))),
    },
  ];
}

/** Rows for the four size limits (`layoutSize`): a number, or empty for none. */
function sizeLimitRows(idPrefix: string, limits: ReadonlyArray<OverlayLayoutSize | undefined>, writeAll: (key: keyof OverlayLayoutSize, value: number | undefined) => void): PropertyRow[] {
  return OVERLAY_LAYOUT_SIZE_KEYS.map((key): PropertyRow => {
    const text = (entry: OverlayLayoutSize | undefined) => entry?.[key] === undefined ? "" : String(entry[key]);
    return {
      kind: "text", id: `${idPrefix}-size-${key}`, label: SIZE_LIMIT_LABELS[key], value: text(limits[0]),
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
  const schemas = parents.map((parent) => overlaySlotSchema(parent!));
  const slots = actors.map((actor, index) => resolveOverlaySlot(actor.layoutSlot, schemas[index]!));
  const apply = (actor: SerializedActor, fields: Partial<OverlayLayoutSlot>) =>
    overlaySlotParent(actor, lookup) ? withOverlayLayoutSlot(actor, { ...normalizeOverlayLayoutSlot(actor.layoutSlot), ...fields }) : actor;
  const ids = new Map(actors.map((actor, index) => [actor.id, index]));
  return slotRows("actor", slots, schemas,
    (index, fields) => update((actor) => ids.get(actor.id) === index ? apply(actor, typeof fields === "function" ? fields(slots[index]!) : fields) : actor),
    (fields) => update((actor) => { const index = ids.get(actor.id); return index === undefined ? actor : apply(actor, fields(slots[index]!, index)); }));
}

/**
 * The Container rows of actors that are all slot parents without a layout box (boxes keep their own Padding): Padding,
 * and Size To Content when every one is a scale-sized visual.
 */
export function overlayContainerPropertyRows(actors: readonly SerializedActor[], update: UpdateActors): PropertyRow[] {
  if (actors.length === 0 || !actors.every(overlaySlotParentUsesPadding)) return [];
  const containers = actors.map((actor) => normalizeOverlayLayoutContainer(actor.layoutContainer));
  const paddings = containers.map(containerPadding), sides = mixedSides(paddings);
  const apply = (actor: SerializedActor, fields: Partial<OverlayLayoutContainer>) =>
    overlaySlotParentUsesPadding(actor) ? withOverlayLayoutContainer(actor, { ...normalizeOverlayLayoutContainer(actor.layoutContainer), ...fields }) : actor;
  const sizable = actors.every(overlayActorSizesToContent);
  const sized = containers.map((container) => container?.sizeToContent === true);
  return [
    {
      kind: "margin", id: "actor-padding", label: "Padding", value: paddings[0]!, defaultValue: NO_MARGIN, min: 0,
      mixed: sides.some(Boolean), mixedSides: sides, itemValues: paddings,
      onChange: (value) => update((actor) => apply(actor, paddingFields(value))),
      onItemValuesChange: (values) => {
        const byId = new Map(actors.map((actor, index) => [actor.id, values[index]]));
        update((actor) => { const value = byId.get(actor.id); return value ? apply(actor, paddingFields(value)) : actor; });
      },
    },
    ...(sizable ? [{
      kind: "boolean", id: "actor-size-to-content", label: "Size To Content", value: sized[0]!, mixed: sized.some((value) => value !== sized[0]),
      defaultValue: false, description: "Sizes this element to its children and Padding instead of its own Width and Height.",
      onChange: (value: boolean) => update((actor) => overlayActorSizesToContent(actor) ? apply(actor, { sizeToContent: value || undefined }) : actor),
    } satisfies PropertyRow] : []),
  ];
}

/** The Size Limits rows of actors that are all slotted or all sized to their content: Min and Max Width and Height. */
export function overlaySizeLimitPropertyRows(actors: readonly SerializedActor[], lookup: ActorLookup, update: UpdateActors): PropertyRow[] {
  if (actors.length === 0 || !(allOverlaySlotted(actors, lookup) || actors.every(sizesToContent))) return [];
  return sizeLimitRows("actor", actors.map((actor) => normalizeOverlayLayoutSize(actor.layoutSize)),
    (key, value) => update((actor) => withOverlayLayoutSize(actor, { ...normalizeOverlayLayoutSize(actor.layoutSize), [key]: value })));
}

/**
 * A row for an axis layout sizes (Fill, Size To Content): an empty disabled field that says why. The stored scale is
 * not what draws, and the laid-out size is the viewport's, settled after this render, so neither is shown.
 */
const laidOutAxisRow = (id: string, label: string, reason: string): PropertyRow => ({
  kind: "text", id, label, value: "", readOnly: true, disabled: true, status: reason, onChange: () => {},
});

/**
 * A transform row split into Width and Height number rows (its X and Y); an axis layout sets is an empty disabled
 * field with `status` saying why (`laidOutAxisRow`).
 */
function sizeRowsFrom(scale: PropertyRow | undefined, idPrefix: string, status: { width?: string; height?: string }): PropertyRow[] {
  if (!scale || scale.kind !== "vector3") return [];
  const axisRow = (axis: 0 | 1, label: string, reason: string | undefined): PropertyRow => reason
    ? laidOutAxisRow(`${idPrefix}-size-${axis ? "height" : "width"}`, label, reason) : ({
    kind: "number", id: `${idPrefix}-size-${axis ? "height" : "width"}`, label,
    value: Math.abs(scale.value[axis]), defaultValue: scale.defaultValue ? Math.abs(scale.defaultValue[axis]) : 1, min: 0, precision: 2,
    mixed: scale.mixedAxes?.[axis] ?? false, disabled: scale.disabled,
    onChange: (value) => {
      const next = [...scale.value] as typeof scale.value;
      next[axis] = value;
      scale.onChange(next);
    },
  });
  return [axisRow(0, "Width", status.width), axisRow(1, "Height", status.height)];
}

/**
 * The actor transform rows split for Scene Layer layout. A slotted selection has no layout transform: no Position,
 * Rotation or Scale; a scale-sized visual's own Size shows as Width and Height (`size`, writing its scale, disabled on
 * an axis its slot fills or Size To Content sets), and Z-Order stays (`zOrder`). A free selection keeps its rows, with
 * Scale disabled while Size To Content sizes it; a mixed one keeps them all.
 */
export function overlayTransformGroups(rows: readonly PropertyRow[], actors: readonly SerializedActor[], lookup: ActorLookup):
  { transform: PropertyRow[]; size: PropertyRow[]; zOrder: PropertyRow[] } {
  if (actors.length > 0 && actors.every(sizesToContent) && !actors.some((actor) => overlaySlotParent(actor, lookup))) {
    return { transform: rows.map((row) => row.id === "actor-scale" ? { ...row, disabled: true, status: STC_STATUS } : row), size: [], zOrder: [] };
  }
  if (!allOverlaySlotted(actors, lookup)) return { transform: [...rows], size: [], zOrder: [] };
  const layoutIds = new Set(["actor-position", "actor-rotation", "actor-scale", "actor-z-order"]);
  const scale = rows.find((row) => row.id === "actor-scale");
  const visuals = actors.every((actor) => actor.components.some((component) => isOverlayScaleSizedClass(component.classId)) && overlaySlotParentUsesPadding(actor));
  const textures = actors.some((actor) => actor.components.some((component) => component.classId === "2DTextureComponent"));
  let size: PropertyRow[] = [];
  if (visuals && scale) {
    const fills = actors.map((actor) => {
      const schema = overlaySlotSchema(overlaySlotParent(actor, lookup)!);
      return slotFills(resolveOverlaySlot(actor.layoutSlot, schema), schema);
    });
    const status = fillStatus(fills.every((fill) => fill.width), fills.every((fill) => fill.height), actors.every(sizesToContent));
    // A Texture's own size is its pixels times its scale: it keeps its Scale row, empty while layout sets both axes.
    const laid = [status.width, status.height].filter(Boolean).join("; ");
    size = !textures ? sizeRowsFrom(scale, "actor", status)
      : status.width && status.height ? [laidOutAxisRow(scale.id, scale.label, status.width === status.height ? status.width : laid)]
      : [{ ...scale, ...(laid ? { status: `${laid}; Scale sets the other axis` } : {}) }];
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
  return overlaySlotParentComponent(component, (id) => byId.get(id), siblings);
};

/** The Slot rows of a component placed by its parent component, edited as its `layoutSlot` property. */
export function componentSlotPropertyRows(actorId: string, component: SerializedComponent, siblings: readonly SerializedComponent[], update: ComponentUpdate): PropertyRow[] {
  const parent = parentComponentOf(component, siblings);
  if (!parent) return [];
  const schema = overlaySlotSchemaForComponent(parent), slot = resolveOverlaySlot(component.properties.layoutSlot, schema);
  const write = (fields: Partial<OverlayLayoutSlot>) => update("layoutSlot", normalizeOverlayLayoutSlot({ ...normalizeOverlayLayoutSlot(component.properties.layoutSlot), ...fields }));
  return slotRows(`${actorId}-${component.id}`, [slot], [schema], (_index, fields) => write(typeof fields === "function" ? fields(slot) : fields), (fields) => write(fields(slot, 0)));
}

/** The Container rows of a slot-parent component without a layout box: Padding, and Size To Content for a scale-sized visual. */
export function componentPaddingPropertyRows(actorId: string, component: SerializedComponent, update: ComponentUpdate): PropertyRow[] {
  if (!overlaySlotParentClassUsesPadding(component.classId)) return [];
  const container = normalizeOverlayLayoutContainer(component.properties.layoutContainer);
  const write = (fields: Partial<OverlayLayoutContainer>) => update("layoutContainer", normalizeOverlayLayoutContainer({ ...container, ...fields }));
  return [
    {
      kind: "margin", id: `${actorId}-${component.id}-padding`, label: "Padding", value: containerPadding(container), defaultValue: NO_MARGIN, min: 0,
      onChange: (value) => write(paddingFields(value)),
    },
    ...(overlayClassSizesToContent(component.classId) ? [{
      kind: "boolean", id: `${actorId}-${component.id}-size-to-content`, label: "Size To Content", value: container?.sizeToContent === true,
      defaultValue: false, description: "Sizes this element to its children and Padding instead of its own Width and Height.",
      onChange: (value: boolean) => write({ sizeToContent: value || undefined }),
    } satisfies PropertyRow] : []),
  ];
}

/** The Size Limits rows of a component that is slotted or sized to its content. */
export function componentSizeLimitPropertyRows(actorId: string, component: SerializedComponent, siblings: readonly SerializedComponent[], update: ComponentUpdate): PropertyRow[] {
  if (!parentComponentOf(component, siblings) && !componentSizesToContent(component)) return [];
  const limits = normalizeOverlayLayoutSize(component.properties.layoutSize);
  return sizeLimitRows(`${actorId}-${component.id}`, [limits], (key, value) => update("layoutSize", normalizeOverlayLayoutSize({ ...limits, [key]: value })));
}

/**
 * A slotted component's transform rows: no Position, Rotation or Scale (its slot places and sizes it); a scale-sized
 * visual's scale shows as Width and Height, disabled on an axis its slot fills or Size To Content sets; Z-Order stays.
 * A free component sized to its content keeps its rows with Scale disabled.
 */
export function slottedComponentTransformRows(rows: readonly PropertyRow[], component: SerializedComponent, siblings: readonly SerializedComponent[]): PropertyRow[] {
  const parent = parentComponentOf(component, siblings);
  const sized = componentSizesToContent(component);
  if (!parent) return rows.map((row) => sized && row.id.endsWith("-scale") ? { ...row, disabled: true, status: STC_STATUS } : row);
  const schema = overlaySlotSchemaForComponent(parent), fills = slotFills(resolveOverlaySlot(component.properties.layoutSlot, schema), schema);
  const scale = rows.find((row) => row.id.endsWith("-scale"));
  const prefix = scale?.id.slice(0, -"-scale".length) ?? component.id;
  const size = isOverlayScaleSizedClass(component.classId) && component.classId !== "2DTextureComponent"
    ? sizeRowsFrom(scale, prefix, fillStatus(fills.width, fills.height, sized)) : [];
  return [...rows.filter((row) => row.id.endsWith("-z-order")), ...size];
}

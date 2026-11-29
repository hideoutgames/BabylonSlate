import {
  normalizeOverlayLayoutPadding,
  overlayBoxSlotDefaults,
  overlayComponentPaddingOf,
  overlayComponentSlotOf,
  overlaySlotParentClassUsesPadding,
  overlaySlotParentComponent,
  type SerializedComponent,
  normalizeOverlayLayoutSlot,
  OVERLAY_PADDING_KEYS,
  OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS,
  OVERLAY_SLOT_MARGIN_KEYS,
  OVERLAY_SLOT_VERTICAL_ALIGNMENTS,
  overlayLayoutPaddingOf,
  overlayLayoutSlotOf,
  overlaySlotDefaultAlignment,
  overlaySlotParent,
  overlaySlotParentUsesPadding,
  type OverlayLayoutPadding,
  type OverlayLayoutSlot,
  type SerializedActor,
} from "@haptic/core";
import { humanizePropertyLabel, type AlignmentOption, type MarginValue, type PropertyRow } from "@haptic/editor-kit";

type ActorLookup = (id: string) => SerializedActor | undefined;
type UpdateActors = (update: (actor: SerializedActor) => SerializedActor) => void;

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

const NO_MARGIN: MarginValue = [0, 0, 0, 0];
const slotMargin = (slot: OverlayLayoutSlot): MarginValue => OVERLAY_SLOT_MARGIN_KEYS.map((key) => slot[key]) as MarginValue;
const slotMargins = ([marginLeft, marginTop, marginRight, marginBottom]: MarginValue) => ({ marginLeft, marginTop, marginRight, marginBottom });
const paddingMargin = (padding: OverlayLayoutPadding): MarginValue => OVERLAY_PADDING_KEYS.map((key) => padding[key]) as MarginValue;
const marginPadding = ([left, top, right, bottom]: MarginValue): OverlayLayoutPadding => ({ left, top, right, bottom });
/** Per side: whether the values differ. */
const mixedSides = (values: readonly MarginValue[]) => [0, 1, 2, 3].map((side) => values.some((value) => value[side] !== values[0]![side]));

/** The actor with `layoutSlot` replaced (omitted when every value is its default). */
export function withOverlayLayoutSlot(actor: SerializedActor, slot: Partial<OverlayLayoutSlot>): SerializedActor {
  const next = { ...actor };
  const normalized = normalizeOverlayLayoutSlot(slot);
  if (normalized) next.layoutSlot = normalized; else delete next.layoutSlot;
  return next;
}

/** The actor with `layoutPadding` replaced (omitted at 0). */
export function withOverlayLayoutPadding(actor: SerializedActor, padding: OverlayLayoutPadding): SerializedActor {
  const next = { ...actor };
  const normalized = normalizeOverlayLayoutPadding(padding);
  if (normalized) next.layoutPadding = normalized; else delete next.layoutPadding;
  return next;
}

/** Whether every actor is placed by a slot parent: its Position rows give way to the Slot rows. */
export function allOverlaySlotted(actors: readonly SerializedActor[], lookup: ActorLookup): boolean {
  return actors.length > 0 && actors.every((actor) => overlaySlotParent(actor, lookup));
}

/**
 * Slot rows for actors that are all slotted: Horizontal and Vertical Alignment (an unset alignment follows the
 * parent, shown dimmed, and picking the parent's value unsets it again), then Margin.
 */
export function overlaySlotPropertyRows(actors: readonly SerializedActor[], lookup: ActorLookup, update: UpdateActors): PropertyRow[] {
  const parents = actors.map((actor) => overlaySlotParent(actor, lookup));
  if (actors.length === 0 || parents.some((parent) => !parent)) return [];
  const entries = actors.map((actor, index) => ({ slot: overlayLayoutSlotOf(actor), defaults: overlaySlotDefaultAlignment(parents[index]!) }));
  const first = entries[0]!;
  const alignment = (axis: "horizontal" | "vertical", options: readonly AlignmentOption[]): PropertyRow => {
    const key = axis === "horizontal" ? "horizontalAlignment" : "verticalAlignment";
    const own = entries.map((entry) => entry.slot[key] ?? null);
    return {
      kind: "alignment",
      id: `actor-slot-${key}`,
      label: humanizePropertyLabel(key),
      axis,
      options,
      value: own[0]!,
      inheritedValue: first.defaults[axis],
      // Unset differs from set, and two unset values differ when their parents do.
      mixed: entries.some((entry, index) => own[index] !== own[0] || own[index] === null && entry.defaults[axis] !== first.defaults[axis]),
      defaultValue: null,
      onChange: (value) => update((actor) => {
        const parent = overlaySlotParent(actor, lookup);
        if (!parent) return actor;
        const follows = value === null || overlaySlotDefaultAlignment(parent)[axis] === value;
        return withOverlayLayoutSlot(actor, { ...overlayLayoutSlotOf(actor), [key]: follows ? undefined : value });
      }),
    };
  };
  const margins = entries.map((entry) => slotMargin(entry.slot));
  const sides = mixedSides(margins);
  const setMargin = (actor: SerializedActor, value: MarginValue) =>
    overlaySlotParent(actor, lookup) ? withOverlayLayoutSlot(actor, { ...overlayLayoutSlotOf(actor), ...slotMargins(value) }) : actor;
  const byActor = (values: readonly MarginValue[]) => {
    const byId = new Map(actors.map((actor, index) => [actor.id, values[index]]));
    update((actor) => {
      const value = byId.get(actor.id);
      return value ? setMargin(actor, value) : actor;
    });
  };
  return [
    alignment("horizontal", SLOT_HORIZONTAL_ALIGNMENT_OPTIONS),
    alignment("vertical", SLOT_VERTICAL_ALIGNMENT_OPTIONS),
    {
      kind: "margin",
      id: "actor-slot-margin",
      label: "Margin",
      value: margins[0]!,
      defaultValue: NO_MARGIN,
      min: 0,
      mixed: sides.some(Boolean),
      mixedSides: sides,
      itemValues: margins,
      onChange: (value) => update((actor) => setMargin(actor, value)),
      onItemValuesChange: byActor,
    },
  ];
}

/** The Padding row for actors that are all slot parents without a layout box (boxes keep their own Padding settings). */
export function overlayPaddingPropertyRows(actors: readonly SerializedActor[], update: UpdateActors): PropertyRow[] {
  if (actors.length === 0 || !actors.every(overlaySlotParentUsesPadding)) return [];
  const paddings = actors.map((actor) => paddingMargin(overlayLayoutPaddingOf(actor)));
  const sides = mixedSides(paddings);
  const setPadding = (actor: SerializedActor, value: MarginValue) =>
    overlaySlotParentUsesPadding(actor) ? withOverlayLayoutPadding(actor, marginPadding(value)) : actor;
  return [{
    kind: "margin",
    id: "actor-padding",
    label: "Padding",
    value: paddings[0]!,
    defaultValue: NO_MARGIN,
    min: 0,
    mixed: sides.some(Boolean),
    mixedSides: sides,
    itemValues: paddings,
    onChange: (value) => update((actor) => setPadding(actor, value)),
    onItemValuesChange: (values) => {
      const byId = new Map(actors.map((actor, index) => [actor.id, values[index]]));
      update((actor) => {
        const value = byId.get(actor.id);
        return value ? setPadding(actor, value) : actor;
      });
    },
  }];
}

/**
 * `next` with a slotted actor's stored X and Y put back: a transform edit over a selection that mixes free and slotted
 * actors moves only the free ones (Z-Order, rotation and scale still apply to all).
 */
export function keepSlottedPosition(before: SerializedActor, next: SerializedActor, lookup: ActorLookup): SerializedActor {
  if (!overlaySlotParent(before, lookup)) return next;
  const [x, y] = before.transform.position, position = next.transform.position;
  if (position[0] === x && position[1] === y) return next;
  return { ...next, transform: { ...next.transform, position: [x, y, position[2]] } };
}

type ComponentUpdate = (property: string, value: unknown) => void;

/**
 * Slot rows of a component placed by its parent component (`overlaySlotParentComponent`), edited as its `layoutSlot`
 * property: the same rows as an actor's, resolved the same way.
 */
export function componentSlotPropertyRows(actorId: string, component: SerializedComponent, siblings: readonly SerializedComponent[], update: ComponentUpdate): PropertyRow[] {
  const byId = new Map(siblings.map((entry) => [entry.id, entry]));
  const parent = overlaySlotParentComponent(component, (id) => byId.get(id));
  if (!parent) return [];
  const slot = overlayComponentSlotOf(component), defaults = overlayBoxSlotDefaults(parent);
  const write = (next: Partial<OverlayLayoutSlot>) => update("layoutSlot", normalizeOverlayLayoutSlot({ ...overlayComponentSlotOf(component), ...next }));
  const alignment = (axis: "horizontal" | "vertical", options: readonly AlignmentOption[]): PropertyRow => {
    const key = axis === "horizontal" ? "horizontalAlignment" : "verticalAlignment";
    return {
      kind: "alignment", id: `${actorId}-${component.id}-slot-${key}`, label: humanizePropertyLabel(key), axis, options,
      value: slot[key] ?? null, inheritedValue: defaults[axis], defaultValue: null,
      onChange: (value) => write({ [key]: value === null || value === defaults[axis] ? undefined : value }),
    };
  };
  return [
    alignment("horizontal", SLOT_HORIZONTAL_ALIGNMENT_OPTIONS),
    alignment("vertical", SLOT_VERTICAL_ALIGNMENT_OPTIONS),
    {
      kind: "margin", id: `${actorId}-${component.id}-slot-margin`, label: "Margin", value: slotMargin(slot), defaultValue: NO_MARGIN, min: 0,
      onChange: (value) => write(slotMargins(value)),
    },
  ];
}

/** The Padding row of a slot-parent component without a layout box, edited as its `layoutPadding` property. */
export function componentPaddingPropertyRows(actorId: string, component: SerializedComponent, update: ComponentUpdate): PropertyRow[] {
  if (!overlaySlotParentClassUsesPadding(component.classId)) return [];
  return [{
    kind: "margin", id: `${actorId}-${component.id}-padding`, label: "Padding", value: paddingMargin(overlayComponentPaddingOf(component)),
    defaultValue: NO_MARGIN, min: 0,
    onChange: (value) => update("layoutPadding", normalizeOverlayLayoutPadding(marginPadding(value))),
  }];
}

/** A slotted component's transform rows: no Position, and Scale says what a Fill alignment sets (`slottedTransformRows`). */
export function slottedComponentTransformRows(rows: readonly PropertyRow[], component: SerializedComponent, siblings: readonly SerializedComponent[]): PropertyRow[] {
  const byId = new Map(siblings.map((entry) => [entry.id, entry]));
  const parent = overlaySlotParentComponent(component, (id) => byId.get(id));
  if (!parent) return [...rows];
  const slot = overlayComponentSlotOf(component), defaults = overlayBoxSlotDefaults(parent);
  const width = (slot.horizontalAlignment ?? defaults.horizontal) === "fill", height = (slot.verticalAlignment ?? defaults.vertical) === "fill";
  return rows.filter((row) => !row.id.endsWith("-position")).map((row) => {
    if (!row.id.endsWith("-scale") || !width && !height) return row;
    if (width && height) return { ...row, disabled: true, status: "Fill sets the width and height" };
    return { ...row, status: width ? "Fill sets the width" : "Fill sets the height" };
  });
}

/**
 * The transform rows of slotted actors: no Position (their slot places them), and a Scale that says which size a
 * Fill alignment sets instead, disabled when Fill sets both.
 */
export function slottedTransformRows(rows: readonly PropertyRow[], actors: readonly SerializedActor[], lookup: ActorLookup): PropertyRow[] {
  if (!allOverlaySlotted(actors, lookup)) return [...rows];
  const fills = actors.map((actor) => {
    const parent = overlaySlotParent(actor, lookup)!, slot = overlayLayoutSlotOf(actor), defaults = overlaySlotDefaultAlignment(parent);
    return [(slot.horizontalAlignment ?? defaults.horizontal) === "fill", (slot.verticalAlignment ?? defaults.vertical) === "fill"] as const;
  });
  const width = fills.every(([x]) => x), height = fills.every(([, y]) => y);
  return rows.filter((row) => row.id !== "actor-position").map((row) => {
    if (row.id !== "actor-scale" || !width && !height) return row;
    if (width && height) return { ...row, disabled: true, status: "Fill sets the width and height" };
    return { ...row, status: width ? "Fill sets the width" : "Fill sets the height" };
  });
}

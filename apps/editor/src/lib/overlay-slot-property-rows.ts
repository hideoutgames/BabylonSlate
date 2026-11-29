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
import { humanizePropertyLabel, type PropertyRow } from "@haptic/editor-kit";

type ActorLookup = (id: string) => SerializedActor | undefined;
type UpdateActors = (update: (actor: SerializedActor) => SerializedActor) => void;

const MARGIN_LABELS: Record<(typeof OVERLAY_SLOT_MARGIN_KEYS)[number], string> = {
  marginLeft: "Margin Left", marginRight: "Margin Right", marginTop: "Margin Top", marginBottom: "Margin Bottom",
};
const PADDING_LABELS: Record<(typeof OVERLAY_PADDING_KEYS)[number], string> = {
  left: "Padding Left", right: "Padding Right", top: "Padding Top", bottom: "Padding Bottom",
};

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
 * Slot rows for actors that are all slotted: Horizontal and Vertical Alignment, showing the resolved value (an unset
 * alignment follows the parent, and picking the parent's value unsets it again), then the four margins.
 */
export function overlaySlotPropertyRows(actors: readonly SerializedActor[], lookup: ActorLookup, update: UpdateActors): PropertyRow[] {
  const parents = actors.map((actor) => overlaySlotParent(actor, lookup));
  if (actors.length === 0 || parents.some((parent) => !parent)) return [];
  const resolved = actors.map((actor, index) => {
    const slot = overlayLayoutSlotOf(actor), defaults = overlaySlotDefaultAlignment(parents[index]!);
    return { slot, defaults, horizontal: slot.horizontalAlignment ?? defaults.horizontal, vertical: slot.verticalAlignment ?? defaults.vertical };
  });
  const first = resolved[0]!;
  const alignment = <A extends "horizontal" | "vertical">(axis: A, options: readonly string[]): PropertyRow => {
    const key = axis === "horizontal" ? "horizontalAlignment" : "verticalAlignment";
    const sharedDefault = resolved.every((entry) => entry.defaults[axis] === first.defaults[axis]) ? first.defaults[axis] : undefined;
    return {
      kind: "enum",
      id: `actor-slot-${key}`,
      label: humanizePropertyLabel(key),
      value: first[axis],
      mixed: resolved.some((entry) => entry[axis] !== first[axis]),
      ...(sharedDefault ? { defaultValue: sharedDefault } : {}),
      options: options.map((value) => ({ value, label: humanizePropertyLabel(value) })),
      onChange: (value) => update((actor) => {
        const parent = overlaySlotParent(actor, lookup);
        if (!parent) return actor;
        const follows = overlaySlotDefaultAlignment(parent)[axis] === value;
        return withOverlayLayoutSlot(actor, { ...overlayLayoutSlotOf(actor), [key]: follows ? undefined : value });
      }),
    };
  };
  const margin = (key: (typeof OVERLAY_SLOT_MARGIN_KEYS)[number]): PropertyRow => ({
    kind: "number",
    id: `actor-slot-${key}`,
    label: MARGIN_LABELS[key],
    value: first.slot[key],
    defaultValue: 0,
    min: 0,
    mixed: resolved.some((entry) => entry.slot[key] !== first.slot[key]),
    itemValues: resolved.map((entry) => entry.slot[key]),
    onChange: (value) => update((actor) => overlaySlotParent(actor, lookup) ? withOverlayLayoutSlot(actor, { ...overlayLayoutSlotOf(actor), [key]: value }) : actor),
    onItemValuesChange: (values) => {
      const byId = new Map(actors.map((actor, index) => [actor.id, values[index]]));
      update((actor) => {
        const value = byId.get(actor.id);
        return value === undefined ? actor : withOverlayLayoutSlot(actor, { ...overlayLayoutSlotOf(actor), [key]: value });
      });
    },
  });
  return [
    alignment("horizontal", OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS),
    alignment("vertical", OVERLAY_SLOT_VERTICAL_ALIGNMENTS),
    ...OVERLAY_SLOT_MARGIN_KEYS.map(margin),
  ];
}

/** Padding rows for actors that are all slot parents without a layout box (boxes keep their own Padding settings). */
export function overlayPaddingPropertyRows(actors: readonly SerializedActor[], update: UpdateActors): PropertyRow[] {
  if (actors.length === 0 || !actors.every(overlaySlotParentUsesPadding)) return [];
  const paddings = actors.map(overlayLayoutPaddingOf), first = paddings[0]!;
  return OVERLAY_PADDING_KEYS.map((key): PropertyRow => ({
    kind: "number",
    id: `actor-padding-${key}`,
    label: PADDING_LABELS[key],
    value: first[key],
    defaultValue: 0,
    min: 0,
    mixed: paddings.some((padding) => padding[key] !== first[key]),
    itemValues: paddings.map((padding) => padding[key]),
    onChange: (value) => update((actor) => overlaySlotParentUsesPadding(actor) ? withOverlayLayoutPadding(actor, { ...overlayLayoutPaddingOf(actor), [key]: value }) : actor),
    onItemValuesChange: (values) => {
      const byId = new Map(actors.map((actor, index) => [actor.id, values[index]]));
      update((actor) => {
        const value = byId.get(actor.id);
        return value === undefined ? actor : withOverlayLayoutPadding(actor, { ...overlayLayoutPaddingOf(actor), [key]: value });
      });
    },
  }));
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
  const alignment = (axis: "horizontal" | "vertical", options: readonly string[]): PropertyRow => {
    const key = axis === "horizontal" ? "horizontalAlignment" : "verticalAlignment";
    return {
      kind: "enum", id: `${actorId}-${component.id}-slot-${key}`, label: humanizePropertyLabel(key),
      value: slot[key] ?? defaults[axis], defaultValue: defaults[axis],
      options: options.map((value) => ({ value, label: humanizePropertyLabel(value) })),
      onChange: (value) => write({ [key]: value === defaults[axis] ? undefined : value }),
    };
  };
  return [
    alignment("horizontal", OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS),
    alignment("vertical", OVERLAY_SLOT_VERTICAL_ALIGNMENTS),
    ...OVERLAY_SLOT_MARGIN_KEYS.map((key): PropertyRow => ({
      kind: "number", id: `${actorId}-${component.id}-slot-${key}`, label: MARGIN_LABELS[key], value: slot[key], defaultValue: 0, min: 0,
      onChange: (value) => write({ [key]: value }),
    })),
  ];
}

/** Padding rows of a slot-parent component without a layout box, edited as its `layoutPadding` property. */
export function componentPaddingPropertyRows(actorId: string, component: SerializedComponent, update: ComponentUpdate): PropertyRow[] {
  if (!overlaySlotParentClassUsesPadding(component.classId)) return [];
  const padding = overlayComponentPaddingOf(component);
  return OVERLAY_PADDING_KEYS.map((key): PropertyRow => ({
    kind: "number", id: `${actorId}-${component.id}-padding-${key}`, label: PADDING_LABELS[key], value: padding[key], defaultValue: 0, min: 0,
    onChange: (value) => update("layoutPadding", normalizeOverlayLayoutPadding({ ...overlayComponentPaddingOf(component), [key]: value })),
  }));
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

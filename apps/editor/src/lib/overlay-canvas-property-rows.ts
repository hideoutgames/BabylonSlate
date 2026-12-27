import {
  isOverlayCanvasSizedActor,
  normalizeOverlayCanvasSlot,
  OVERLAY_CANVAS_ANCHOR_KEYS,
  OVERLAY_CANVAS_ANCHOR_PRESETS,
  overlayCanvasAlignmentOffset,
  overlayCanvasAnchorPreset,
  overlayCanvasOffsets,
  overlayCanvasPoseFromOffsets,
  overlayCanvasStretches,
  resolveOverlayCanvasSlot,
  type OverlayCanvasAxisOffsets,
  type OverlayCanvasSlot,
  type ResolvedOverlayCanvasSlot,
  type SceneLayerAnchor,
  type SceneLayerRect,
  type SerializedActor,
} from "@haptic/core";
import type { PropertyRow, Vector3Value } from "@haptic/editor-kit";
import { LAYOUT_PIXEL_ROW } from "./component-property-row-helpers";
import type { OverlayLaidOut } from "./overlay-laid-out";
import { followingRows } from "./override-row";
import { overlaySizeDrivable, overlaySizeEdit, overlaySizeItem, overlaySizeOwner, withOverlaySizeEdit } from "./overlay-size-rows";

/**
 * Canvas rows of a top-level Scene Layer actor (`overlay-canvas-slot.ts`): its Anchors (Unreal's sixteen presets, and
 * Anchor Min and Anchor Max), the Offsets they give its design pose in pixels, and its Alignment. Changing anchors keeps
 * the element where it is on the design canvas, as Unreal's designer does; an Offset edit writes its design Position
 * (and, on a stretched axis, its size); an Alignment edit keeps it where it is by moving its Position to the new point.
 */

type ActorLookup = (id: string) => SerializedActor | undefined;
type UpdateActors = (update: (actor: SerializedActor) => SerializedActor) => void;

/** What the Canvas rows read: the layer's design canvas and Root Anchor, and the layout of the document. */
export interface OverlayCanvasRowsContext {
  /** The design canvas in layer units (`sceneLayerPlayCanvas`). */
  design: SceneLayerRect;
  rootAnchor: SceneLayerAnchor;
  laidOut: OverlayLaidOut | null;
}

const PRESET_OPTIONS = OVERLAY_CANVAS_ANCHOR_PRESETS.map((preset) => ({ value: preset.id, label: preset.label, mark: { min: preset.min, max: preset.max } }));
const AXES = ["X", "Y"];
/** Shown on Anchors when a stretch cannot size the element. */
export const CANVAS_POINT_STATUS = "Cannot stretch: follows the middle of its anchors";

/** Whether an actor is top-level in its layer: no parent actor (a parent that is gone counts as none). */
export function isTopLevelLayerActor(actor: SerializedActor, lookup: ActorLookup): boolean {
  return !actor.parentId || actor.parentId === actor.id || !lookup(actor.parentId);
}

/** `actor` with its Canvas slot `fields` merged in (normalized; omitted when it stores nothing). */
export function withCanvasSlot(actor: SerializedActor, fields: Partial<Record<keyof OverlayCanvasSlot, number | undefined>>): SerializedActor {
  const merged: Record<string, unknown> = { ...actor.canvasSlot, ...fields };
  for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
  const canvasSlot = normalizeOverlayCanvasSlot(merged);
  const next = { ...actor, ...(canvasSlot ? { canvasSlot } : {}) };
  if (!canvasSlot) delete next.canvasSlot;
  return next;
}

/** An actor's design pose as the Canvas rows read it: its Position (its Alignment point) and drawn size, layer units. */
function poseOf(actor: SerializedActor, laidOut: OverlayLaidOut): { position: [number, number]; size: readonly [number, number] } | undefined {
  const size = laidOut.size(actor.id);
  return size ? { position: [actor.transform.position[0], actor.transform.position[1]], size } : undefined;
}

/** The angle a 2D actor is turned by, radians. */
const angleOf = (actor: SerializedActor) => {
  const [x, y, z, w] = actor.transform.rotation;
  return Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
};

/**
 * `actor` at a new design Position and, for `sizePx` (pixels), a new drawn size: its Position, and a size edit as the
 * Size row writes it. A size its content sets has nothing to write, so it stays.
 */
function withPose(actor: SerializedActor, laidOut: OverlayLaidOut, position: readonly [number, number], sizePx?: readonly [number, number]): SerializedActor {
  const moved = { ...actor, transform: { ...actor.transform, position: [position[0], position[1], actor.transform.position[2]] as [number, number, number] } };
  const item = sizePx && overlaySizeItem(laidOut, actor.transform.scale, { actorId: actor.id }, overlaySizeOwner(actor));
  return item && overlaySizeDrivable(item) ? withOverlaySizeEdit(moved, overlaySizeEdit(item, sizePx)) : moved;
}

/**
 * The Canvas rows of `actors` (one or more selected, every one top-level in a Scene Layer), or none. Every selected
 * actor shows the Anchors; sized UI elements (`isOverlayCanvasSizedActor`) also show their Offsets, when their anchors
 * stretch on the same axes, and Alignment.
 */
export function overlayCanvasPropertyRows(actors: readonly SerializedActor[], lookup: ActorLookup, context: OverlayCanvasRowsContext,
  update: UpdateActors): PropertyRow[] {
  if (actors.length === 0 || !actors.every((actor) => isTopLevelLayerActor(actor, lookup))) return [];
  const slots = actors.map((actor) => resolveOverlayCanvasSlot(actor.canvasSlot, context.rootAnchor));
  const ids = new Set(actors.map((actor) => actor.id));
  const indexOf = new Map(actors.map((actor, index) => [actor.id, index]));
  const each = (write: (actor: SerializedActor, slot: ResolvedOverlayCanvasSlot) => SerializedActor) =>
    update((actor) => ids.has(actor.id) ? write(actor, slots[indexOf.get(actor.id)!]!) : actor);
  const presets = slots.map((slot) => overlayCanvasAnchorPreset(slot) ?? "");
  const sized = actors.map(isOverlayCanvasSizedActor);
  const cannotStretch = actors.some((_, index) => !sized[index] && (overlayCanvasStretches(slots[index]!, 0) || overlayCanvasStretches(slots[index]!, 1)));
  const anchorFields = (min: readonly [number, number], max: readonly [number, number]) =>
    ({ anchorMinX: min[0], anchorMinY: min[1], anchorMaxX: max[0], anchorMaxY: max[1] });
  const vectorRow = (id: string, label: string, values: Vector3Value[], defaultValue: Vector3Value, onEach: (actor: SerializedActor, slot: ResolvedOverlayCanvasSlot, value: [number, number]) => SerializedActor,
    description: string): PropertyRow => {
    const value = values[0]!;
    const mixedAxes = [0, 1, 2].map((axis) => values.some((entry) => entry[axis] !== value[axis]));
    const write = (next: (index: number) => [number, number]) => each((actor, slot) => onEach(actor, slot, next(indexOf.get(actor.id)!)));
    return {
      kind: "vector3", id, label, axes: AXES, value, defaultValue, description, sensitivity: 0.01,
      mixed: mixedAxes.some(Boolean), mixedAxes,
      onChange: (next) => write(() => [next[0], next[1]]),
      onAxisChange: (axis, next) => write((index) => {
        const own: [number, number] = [values[index]![0], values[index]![1]];
        own[axis] = next;
        return own;
      }),
      ...(actors.length > 1 ? {
        itemValues: values,
        onItemValuesChange: (next: Vector3Value[]) => write((index) => [next[index]?.[0] ?? values[index]![0], next[index]?.[1] ?? values[index]![1]]),
      } : {}),
    };
  };
  const rootDefault = resolveOverlayCanvasSlot(undefined, context.rootAnchor);
  const resetAnchors = (actor: SerializedActor) => withCanvasSlot(actor, Object.fromEntries(OVERLAY_CANVAS_ANCHOR_KEYS.map((key) => [key, undefined])));
  const rows: PropertyRow[] = [
    {
      kind: "anchor-grid", id: "actor-canvas-anchors", label: "Anchors", columns: 4, options: PRESET_OPTIONS,
      value: presets[0]!, mixed: presets.some((preset) => preset !== presets[0]),
      // An element without anchors of its own follows the layer's Root Pivot.
      defaultValue: overlayCanvasAnchorPreset(rootDefault), inherits: true,
      overridden: actors.some((actor) => OVERLAY_CANVAS_ANCHOR_KEYS.some((key) => actor.canvasSlot?.[key] !== undefined)),
      onReset: () => each(resetAnchors),
      description: "The points of the layer it follows when the screen is a different shape from the canvas.",
      ...(cannotStretch ? { status: CANVAS_POINT_STATUS } : {}),
      onChange: (id) => {
        const preset = OVERLAY_CANVAS_ANCHOR_PRESETS.find((entry) => entry.id === id);
        if (preset) each((actor) => withCanvasSlot(actor, anchorFields(preset.min, preset.max)));
      },
    },
    ...followingRows([vectorRow("actor-canvas-anchor-min", "Anchor Min", slots.map((slot) => [slot.anchorMin[0], slot.anchorMin[1], 0]), [rootDefault.anchorMin[0], rootDefault.anchorMin[1], 0],
      (actor, slot, value) => value[0] === rootDefault.anchorMin[0] && value[1] === rootDefault.anchorMin[1] && slot.anchorMax[0] === rootDefault.anchorMax[0] && slot.anchorMax[1] === rootDefault.anchorMax[1]
        ? resetAnchors(actor) : withCanvasSlot(actor, anchorFields(value, [Math.max(value[0], slot.anchorMax[0]), Math.max(value[1], slot.anchorMax[1])])),
      "Where its anchors start, as fractions of the canvas from its top-left corner."),
    vectorRow("actor-canvas-anchor-max", "Anchor Max", slots.map((slot) => [slot.anchorMax[0], slot.anchorMax[1], 0]), [rootDefault.anchorMax[0], rootDefault.anchorMax[1], 0],
      (actor, slot, value) => value[0] === rootDefault.anchorMax[0] && value[1] === rootDefault.anchorMax[1] && slot.anchorMin[0] === rootDefault.anchorMin[0] && slot.anchorMin[1] === rootDefault.anchorMin[1]
        ? resetAnchors(actor) : withCanvasSlot(actor, anchorFields([Math.min(value[0], slot.anchorMin[0]), Math.min(value[1], slot.anchorMin[1])], value)),
      "Where its anchors end; above Anchor Min on an axis, it stretches between them.")]),
  ];
  if (!sized.every(Boolean)) return rows;
  rows.push(...offsetRows(actors, slots, context, update, ids, indexOf));
  rows.push(vectorRow("actor-canvas-alignment", "Alignment", slots.map((slot) => [slot.alignment[0], slot.alignment[1], 0]), [0.5, 0.5, 0],
    (actor, slot, value) => {
      const size = context.laidOut?.size(actor.id);
      const next = withCanvasSlot(actor, { alignmentX: value[0], alignmentY: value[1] });
      if (!size) return next;
      // Keep it where it is: its Position moves to the new Alignment point.
      const before = overlayCanvasAlignmentOffset(size, slot.alignment, angleOf(actor));
      const after = overlayCanvasAlignmentOffset(size, [Math.min(1, Math.max(0, value[0])), Math.min(1, Math.max(0, value[1]))], angleOf(actor));
      const [x, y, z] = actor.transform.position;
      return { ...next, transform: { ...next.transform, position: [x + before[0] - after[0], y + before[1] - after[1], z] } };
    },
    "The point of it its Position names, which stays put when its content resizes it, from its top-left corner."));
  return rows;
}

/** One axis's Offset rows' labels: a point's Offset, or a stretch's two insets. */
const OFFSET_LABELS: Record<0 | 1, { point: string; start: string; end: string }> = {
  0: { point: "Offset X", start: "Offset Left", end: "Offset Right" },
  1: { point: "Offset Y", start: "Offset Top", end: "Offset Bottom" },
};

/** The derived Offset rows, in pixels, when every selected element stretches on the same axes and its size is known. */
function offsetRows(actors: readonly SerializedActor[], slots: readonly ResolvedOverlayCanvasSlot[], context: OverlayCanvasRowsContext, update: UpdateActors,
  ids: ReadonlySet<string>, indexOf: ReadonlyMap<string, number>): PropertyRow[] {
  const laidOut = context.laidOut;
  if (!laidOut) return [];
  const poses = actors.map((actor) => poseOf(actor, laidOut));
  if (poses.some((pose) => !pose)) return [];
  const kinds = ([0, 1] as const).map((axis) => slots.map((slot) => overlayCanvasStretches(slot, axis)));
  if (kinds.some((axis) => axis.some((stretch) => stretch !== axis[0]))) return [];
  const offsets = actors.map((_, index) => overlayCanvasOffsets(poses[index]!, slots[index]!, context.design));
  const rows: PropertyRow[] = [];
  for (const axis of [0, 1] as const) {
    const fields: Array<"offset" | "start" | "end"> = kinds[axis]![0] ? ["start", "end"] : ["offset"];
    for (const field of fields) {
      const read = (entry: OverlayCanvasAxisOffsets) => field === "offset" ? (entry.kind === "point" ? entry.offset : 0) : entry.kind === "stretch" ? entry[field] : 0;
      const values = offsets.map((entry) => read(entry[axis]));
      const write = (next: (index: number) => number) => update((actor) => {
        if (!ids.has(actor.id)) return actor;
        const index = indexOf.get(actor.id)!;
        const own = offsets[index]!.map((entry) => ({ ...entry })) as [OverlayCanvasAxisOffsets, OverlayCanvasAxisOffsets];
        const target = own[axis];
        if (target.kind === "point") target.offset = next(index);
        else target[field as "start" | "end"] = next(index);
        const pose = overlayCanvasPoseFromOffsets(own, slots[index]!, context.design);
        // An inset moves an edge: the size changes on that axis; an Offset moves it at its own size.
        if (target.kind === "point") return withPose(actor, laidOut, pose.position);
        const sizePx: [number, number] = [poses[index]!.size[0], poses[index]!.size[1]];
        sizePx[axis] = pose.size[axis];
        return withPose(actor, laidOut, pose.position, sizePx);
      });
      const labels = OFFSET_LABELS[axis];
      rows.push({
        kind: "number", id: `actor-canvas-offset-${field === "offset" ? (axis === 0 ? "x" : "y") : field === "start" ? (axis === 0 ? "left" : "top") : (axis === 0 ? "right" : "bottom")}`,
        label: field === "offset" ? labels.point : field === "start" ? labels.start : labels.end, ...LAYOUT_PIXEL_ROW,
        ...(field === "offset" ? { description: axis === 0 ? "From its anchor point to its Alignment point, in pixels." : "From its anchor point down to its Alignment point, in pixels." } : {}),
        value: values[0]!, mixed: values.some((value) => Math.abs(value - values[0]!) > 1e-6),
        onChange: (value) => write(() => value),
        ...(actors.length > 1 ? { itemValues: values, onItemValuesChange: (next: number[]) => write((index) => next[index] ?? values[index]!) } : {}),
      });
    }
  }
  return rows;
}

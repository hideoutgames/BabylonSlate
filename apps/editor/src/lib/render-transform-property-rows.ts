import {
  DEFAULT_RENDER_TRANSFORM,
  isOverlayLayoutClass,
  isOverlaySlotBoxClass,
  normalizeRenderTransform,
  renderTransformOf,
  SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS,
  type RenderTransform2D,
  type SerializedActor,
  type SerializedComponent,
} from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import type { ScaleLink } from "./linked-scale";
import { followingRows } from "./override-row";

type Pair = "translation" | "scale" | "shear" | "pivot";
const PAIRS: ReadonlyArray<{ key: Pair; label: string; unit?: string }> = [
  { key: "translation", label: "Translation" },
  { key: "scale", label: "Scale" },
  { key: "shear", label: "Shear", unit: "deg" },
  { key: "pivot", label: "Pivot" },
];

/** The actor with `renderTransform` replaced (omitted at defaults). */
export function withActorRenderTransform(actor: SerializedActor, transform: RenderTransform2D): SerializedActor {
  const next = { ...actor };
  const normalized = normalizeRenderTransform(transform);
  if (normalized) next.renderTransform = normalized; else delete next.renderTransform;
  return next;
}

/**
 * Render Transform rows over one or more owners' transforms: Translation, Rotation, Scale (with the owner's link
 * toggle when given), Shear and Pivot, mixed where the owners differ. `write` applies a patch to every owner, or to
 * the owner at `index` alone (a mixed axis edits each from its own value).
 */
function rows(
  idPrefix: string,
  labelPrefix: string,
  values: readonly RenderTransform2D[],
  write: (patch: (transform: RenderTransform2D, index: number) => Partial<RenderTransform2D>) => void,
  scaleLink?: ScaleLink,
  defaults: RenderTransform2D = DEFAULT_RENDER_TRANSFORM,
): PropertyRow[] {
  const first = values[0];
  if (!first) return [];
  const pairRow = ({ key, label, unit }: (typeof PAIRS)[number]): PropertyRow => {
    const fallback = defaults[key];
    const mixedAxes = [0, 1].map((axis) => values.some((entry) => entry[key][axis] !== first[key][axis]));
    return {
      kind: "vector3",
      id: `${idPrefix}-render-${key}`,
      label: `${labelPrefix}${label}`,
      ...(unit ? { unit } : {}),
      value: [first[key][0], first[key][1], 0],
      defaultValue: [fallback[0], fallback[1], 0],
      axes: ["X", "Y"],
      mixed: mixedAxes.some(Boolean),
      mixedAxes,
      ...(key === "scale" && scaleLink ? scaleLink : {}),
      itemValues: values.map((entry) => [entry[key][0], entry[key][1], 0]),
      onChange: (next) => write(() => ({ [key]: [next[0], next[1]] })),
      onAxisChange: (axis, value) => write((transform) => ({ [key]: axis === 0 ? [value, transform[key][1]] : [transform[key][0], value] })),
      onItemValuesChange: (items) => write((_, index) => {
        const item = items[index];
        return item ? { [key]: [item[0], item[1]] } : {};
      }),
    };
  };
  const [translation, scale, shear, pivot] = PAIRS.map(pairRow);
  return [
    translation!,
    {
      kind: "number",
      id: `${idPrefix}-render-rotation`,
      label: `${labelPrefix}Rotation`,
      unit: "deg",
      value: first.rotation,
      defaultValue: defaults.rotation,
      mixed: values.some((entry) => entry.rotation !== first.rotation),
      itemValues: values.map((entry) => entry.rotation),
      onChange: (rotation) => write(() => ({ rotation })),
      onItemValuesChange: (items) => write((transform, index) => ({ rotation: items[index] ?? transform.rotation })),
    },
    scale!,
    shear!,
    pivot!,
  ];
}

/** The Render Transform group of Scene Layer actors (one edit writes every selected actor). */
export function actorRenderTransformPropertyRows(
  actors: readonly SerializedActor[],
  update: (update: (actor: SerializedActor) => SerializedActor) => void,
  options: { scaleLink?: ScaleLink } = {},
): PropertyRow[] {
  const values = actors.map((actor) => renderTransformOf(actor.renderTransform));
  const index = new Map(actors.map((actor, position) => [actor.id, position]));
  return rows("actor", "", values, (patch) => update((actor) => {
    const position = index.get(actor.id);
    if (position === undefined) return actor;
    const current = renderTransformOf(actor.renderTransform);
    return withActorRenderTransform(actor, renderTransformOf({ ...current, ...patch(current, position) }));
  }), options.scaleLink);
}

const NON_DRAWING_CLASSES: ReadonlySet<string> = new Set(["2DFocusTargetComponent", "2DMaskComponent"]);
const OVERLAY_CLASSES: ReadonlySet<string> = new Set(SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS);

/**
 * Whether a component class draws a 2D visual, or holds others, that a render transform can move: every 2D component
 * but helpers (Focus Target, Mask) and layout parts that hold nothing (Spacer). A layout box's moves what it
 * holds.
 */
export const hasComponentRenderTransform = (classId: string): boolean =>
  OVERLAY_CLASSES.has(classId) && !NON_DRAWING_CLASSES.has(classId) && (!isOverlayLayoutClass(classId) || isOverlaySlotBoxClass(classId));

/**
 * A 2D component's Render Transform rows, edited as its `renderTransform` property: its card's **Render Transform**
 * grid. `template` is the Class's component a placed or inherited one follows, whose values the rows Reset to.
 */
export function componentRenderTransformPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: (property: string, value: unknown) => void,
  options: { scaleLink?: ScaleLink; template?: SerializedComponent } = {},
): PropertyRow[] {
  if (!hasComponentRenderTransform(component.classId)) return [];
  const current = renderTransformOf(component.properties.renderTransform);
  const own = rows(`${actorId}-${component.id}`, "", [current], (patch) =>
    update("renderTransform", normalizeRenderTransform({ ...current, ...patch(current, 0) })), options.scaleLink,
    renderTransformOf(options.template?.properties.renderTransform));
  return options.template ? followingRows(own) : own;
}

import {
  isOverlayLayoutClass,
  isOverlayScaleSizedClass,
  isSceneLayer3DActor,
  isUIControl2DClass,
  isVirtualizedOverlayClass,
  parseOverlayLayoutProperties,
  parsePainter2DProperties,
  parseUIControl2DProperties,
  TEXT2D_COMPONENT_CLASS_IDS,
  text2DWrapForDrawnSize,
  type SerializedActor,
  type SerializedComponent,
} from "@haptic/core";
import type { PropertyRow, Vector3Value } from "@haptic/editor-kit";
import type { OverlayLaidOut } from "./overlay-laid-out";

/**
 * Scene Layer Size: a 2D element's drawn width and height in design pixels (layer units), which
 * the Inspector shows instead of Scale. Nothing new is stored: Size is its natural size (what layout measures at its own
 * scale 1) times its own scale times the scale it inherits, and an edit writes its own X and Y scale, a single 2D
 * Text's Wrap Width and Wrap Height, as the viewport's transform box does, or the Width and Height of a single
 * component that has its own (`overlayOwnSize`), so what it draws is resized, never stretched.
 */

type Pair = readonly [number, number];
type Axis = 0 | 1;

/** One element a Size row sizes. */
export interface OverlaySizeItem {
  /** What its own scale sizes, layer units at its scale 1 (`OverlayLaidOut.natural`). */
  natural: Pair;
  /** The absolute scale it inherits (`OverlayLaidOut.inherited`). */
  inherited: Pair;
  /** Its stored scale. */
  scale: readonly [number, number, number];
  /** A single 2D Text: an edit writes Wrap Width and Wrap Height instead of scale; with its unwrapped size at scale 1. */
  text?: { unwrapped: Pair };
  /**
   * A single component with its own Width and Height (`overlayOwnSize`): on each axis listed an edit writes that
   * property instead of scale, and Reset gives it the value here, its class's default.
   */
  own?: OverlayOwnSize;
  /** What layout draws, layer units, shown on an axis layout sets (Fill, Size to Content). */
  laid?: Pair;
}

/** The axes a component sizes by its own Width and Height, each with its class's default. */
export type OverlayOwnSize = { width?: number; height?: number };
const OWN_KEYS = ["width", "height"] as const;

/** What a Size edit writes to one element; null when it changes nothing. */
export interface OverlaySizeEdit {
  scale?: [number, number, number];
  wrap?: { wrapWidth?: number; wrapHeight?: number };
  /** The Width and Height of the component that has its own (`overlayOwnSize`). */
  size?: { width?: number; height?: number };
}

/** Whether an axis is sized by a property (a text's wrap, a component's own Width or Height) rather than scale. */
const byProperty = (item: OverlaySizeItem, axis: Axis) => !!item.text || item.own?.[OWN_KEYS[axis]] !== undefined;

/** Whether Size can show and drive an element: its own scale sizes both axes, and one sized by a property is drawn at all. */
export function overlaySizeDrivable(item: OverlaySizeItem): boolean {
  const axis = (index: Axis) => item.natural[index] > 0 && item.inherited[index] > 0 && (!byProperty(item, index) || item.scale[index] !== 0);
  return axis(0) && axis(1);
}

/** The element's drawn size in pixels: its natural size times its own and inherited scale. */
export function overlaySizePixels(item: OverlaySizeItem): [number, number] {
  return [0, 1].map((axis) => Math.abs(item.scale[axis]!) * item.natural[axis]! * item.inherited[axis]!) as [number, number];
}

/** Its size at its scale 1: the natural size it is reset to (a text unwrapped, a component's own default Width and Height). */
export function overlaySizeResetPixels(item: OverlaySizeItem): [number, number] {
  const natural = item.text?.unwrapped ?? [item.own?.width ?? item.natural[0], item.own?.height ?? item.natural[1]];
  return [natural[0] * item.inherited[0], natural[1] * item.inherited[1]];
}

/**
 * What sizing `item` to `next` pixels writes: on each axis that changed and is not `disabledAxes`, its scale (sign
 * kept, positive from zero) so it draws `next`, a text's wrap, or a component's own Width or Height (`item.own`).
 * `reset` gives it scale 1, clears a text's wrap and gives an own Width and Height their defaults.
 */
export function overlaySizeEdit(item: OverlaySizeItem, next: Pair,
  options: { reset?: boolean; disabledAxes?: readonly boolean[] } = {}): OverlaySizeEdit | null {
  const scale: [number, number, number] = [item.scale[0], item.scale[1], item.scale[2]];
  if (options.reset) {
    const keep = options.disabledAxes ?? [];
    if (!keep[0]) scale[0] = 1;
    if (!keep[1]) scale[1] = 1;
    if (item.text) return { scale, wrap: { ...(keep[0] ? {} : { wrapWidth: 0 }), ...(keep[1] ? {} : { wrapHeight: 0 }) } };
    const size: NonNullable<OverlaySizeEdit["size"]> = {};
    for (const axis of [0, 1] as const) { const key = OWN_KEYS[axis], value = item.own?.[key]; if (value !== undefined && !keep[axis]) size[key] = value; }
    return Object.keys(size).length > 0 ? { scale, size } : { scale };
  }
  const current = overlaySizePixels(item);
  const wrap: { wrapWidth?: number; wrapHeight?: number } = {};
  const size: NonNullable<OverlaySizeEdit["size"]> = {};
  let changed = false, scaled = false;
  for (const axis of [0, 1] as const) {
    const value = Math.max(0, next[axis]);
    if (options.disabledAxes?.[axis] || Object.is(value, current[axis])) continue;
    changed = true;
    if (item.text) {
      // The wrap that draws `value` design pixels at its own and inherited scale, as the transform box writes it.
      wrap[axis === 0 ? "wrapWidth" : "wrapHeight"] =
        text2DWrapForDrawnSize(value, item.scale[axis] * item.inherited[axis]);
    } else if (item.own?.[OWN_KEYS[axis]] !== undefined) {
      // The Width or Height that draws `value` design pixels at its own and inherited scale, which it keeps.
      size[OWN_KEYS[axis]] = value / (Math.abs(item.scale[axis]) * item.inherited[axis]);
    } else {
      scaled = true;
      scale[axis] = (Math.sign(item.scale[axis]) || 1) * value / (item.natural[axis] * item.inherited[axis]);
    }
  }
  if (!changed) return null;
  if (item.text) return { wrap };
  if (Object.keys(size).length === 0) return { scale };
  return scaled ? { scale, size } : { size };
}

/** Link state copied from the Scale row a Size row replaces, so both share one stored lock. */
export type SizeLink = Pick<Extract<PropertyRow, { kind: "vector3" }>, "linked" | "onLinkedChange" | "itemLinked">;

/** One short tooltip sentence: the unit and what an edit writes, by what the selection is sized through. */
const SIZE_DESCRIPTION = "Drawn size in pixels; editing it sets Scale (Wrap Width and Wrap Height on a 2D Text).";
const OWN_SIZE_DESCRIPTION = "Drawn size in pixels; editing it sets this element's Width and Height.";
/**
 * The Size tooltip of an element with Size to Content on that holds nothing yet: it still has its own size, which its
 * first child replaces (and with it the Offsets its anchors derive from that size).
 */
export const EMPTY_SIZE_TO_CONTENT_DESCRIPTION = "Size to Content replaces this size once the element holds something; turn it off to keep it.";
const ownSized = (item: OverlaySizeItem) => item.own?.width !== undefined && item.own.height !== undefined;
const SIZE_AXES = ["W", "H"];

/**
 * The Size row of `items` (one per selected element, the primary first): Width and Height in pixels, its stored lock
 * (`link`, the Scale row's), and on an axis layout sets (`status`) disabled, showing the laid-out size and saying why.
 * A multi-selection shows Mixed Values where sizes differ and sizes each element by its own natural size; `write` gets
 * every element's edit (null for unchanged) at once, so an edit is one change.
 */
export function overlaySizeRow(id: string, items: readonly OverlaySizeItem[], options: {
  status?: { width?: string; height?: string };
  link?: SizeLink;
  /** A tooltip sentence in place of the row's own, for something about this selection the user needs (`EMPTY_SIZE_TO_CONTENT_DESCRIPTION`). */
  description?: string;
  write: (edits: ReadonlyArray<OverlaySizeEdit | null>) => void;
}): PropertyRow {
  const status = options.status ?? {};
  const disabledAxes = [Boolean(status.width), Boolean(status.height), false];
  const shown = items.map((item): Vector3Value => {
    const drawn = overlaySizePixels(item);
    const laid = item.laid ? [Math.abs(item.laid[0]), Math.abs(item.laid[1])] : drawn;
    return [disabledAxes[0] ? laid[0]! : drawn[0], disabledAxes[1] ? laid[1]! : drawn[1], 0];
  });
  const first = shown[0]!;
  const mixedAxes = [0, 1, 2].map((axis) => shown.some((value) => Math.abs(value[axis]! - first[axis]!) > 1e-6));
  const reset = overlaySizeResetPixels(items[0]!);
  const defaultValue: Vector3Value = [reset[0], reset[1], 0];
  const write = (next: (index: number) => Pair, isReset = false) =>
    options.write(items.map((item, index) => overlaySizeEdit(item, next(index), { reset: isReset, disabledAxes })));
  const reason = status.width && status.height && status.width !== status.height
    ? `${status.width}; ${status.height}` : status.width ?? status.height;
  const all = disabledAxes[0] && disabledAxes[1];
  return {
    kind: "vector3", id, label: "Size", unit: "px", axes: SIZE_AXES, description: options.description ?? (items.every(ownSized) ? OWN_SIZE_DESCRIPTION : SIZE_DESCRIPTION),
    value: first, mixed: mixedAxes.some(Boolean), mixedAxes,
    // Reset gives every element its natural size, each its own.
    ...(all ? { disabled: true } : { defaultValue }),
    ...(disabledAxes.some(Boolean) && !all ? { disabledAxes } : {}),
    ...(reason ? { status: reason } : {}),
    ...(all ? {} : options.link),
    onChange: (value) => value === defaultValue ? write(() => [0, 0], true) : write(() => [value[0], value[1]]),
    onAxisChange: (axis, value) => write((index) => {
      const own = [...shown[index]!];
      own[axis] = value;
      return [own[0]!, own[1]!];
    }),
    ...(items.length > 1 ? {
      itemValues: shown,
      onItemValuesChange: (values: Vector3Value[]) => write((index) => [values[index]?.[0] ?? shown[index]![0], values[index]?.[1] ?? shown[index]![1]]),
    } : {}),
  };
}

/**
 * The Size row of elements whose sizes are not known yet (the viewport has not published its layout inputs): empty
 * rather than an estimate, with `reason` when layout sets the size.
 */
export function pendingOverlaySizeRow(id: string, reason?: string): PropertyRow {
  return { kind: "text", id, label: "Size", value: "", readOnly: true, disabled: true, ...(reason ? { status: reason } : {}), onChange: () => {} };
}

const TEXT_CLASSES: ReadonlySet<string> = new Set(TEXT2D_COMPONENT_CLASS_IDS);
/** Components layout measures what they draw from (their own size, or their pixels, times their scale). */
const measured = (classId: string) => isOverlayScaleSizedClass(classId) || isUIControl2DClass(classId) || TEXT_CLASSES.has(classId)
  || classId === "2DPainterComponent" || classId === "2DJoystickComponent" || isOverlayLayoutClass(classId) && classId !== "2DMaskComponent";
const identity = (component: SerializedComponent) => {
  const t = component.transform;
  return !t || t.position.every((value) => value === 0) && t.rotation[0] === 0 && t.rotation[1] === 0 && t.rotation[2] === 0
    && t.rotation[3] === 1 && t.scale.every((value) => value === 1);
};

const SPRITE = "SpriteComponent";
/** Visuals with no fixed bounds of their own: a Tilemap is its painted tiles, a Particle its moving particles. */
const UNBOUNDED_VISUALS: ReadonlySet<string> = new Set(["TilemapComponent", "ParticleComponent"]);

/**
 * Whether a Scene Layer actor can show Size: it draws a bounded 2D visual at its root (a Sprite, which `spriteSize`
 * measures, or a 2D visual, control, text or box, which layout measures) and nothing unbounded (a Tilemap, a Particle)
 * or 3D. Others (an empty actor, a group) keep Scale.
 */
export function overlaySizeCandidate(actor: SerializedActor): boolean {
  const components = actor.components;
  if (isSceneLayer3DActor(actor) || components.some((component) => UNBOUNDED_VISUALS.has(component.classId))) return false;
  return components.some((component) => !component.parentId && (measured(component.classId) || component.classId === SPRITE));
}

/**
 * Whether a SceneLayerActor Class component can show Size: one layout measures (see `overlaySizeCandidate`), or a
 * Sprite when the Class is a SceneLayerActor (`layer`; a world Actor's Sprite keeps Scale).
 */
export function overlayComponentSizeCandidate(component: SerializedComponent, layer = false): boolean {
  return measured(component.classId) || layer && component.classId === SPRITE;
}

/**
 * The axes a component sizes by its own Width and Height, with its class's defaults: a UI control and a Painter both,
 * a Virtualized List or Grid each axis whose mode is Fixed (a Content axis is its items). Undefined for every other
 * class: scale sizes it, or a text's wrap.
 */
export function overlayOwnSize(component: Pick<SerializedComponent, "classId" | "properties">): OverlayOwnSize | undefined {
  const { classId } = component;
  if (isUIControl2DClass(classId)) { const { width, height } = parseUIControl2DProperties(classId, {}); return { width, height }; }
  if (classId === "2DPainterComponent") { const { width, height } = parsePainter2DProperties({}); return { width, height }; }
  if (!isVirtualizedOverlayClass(classId)) return undefined;
  const stored = parseOverlayLayoutProperties(component.properties, classId), { width, height } = parseOverlayLayoutProperties({}, classId);
  const own = { ...(stored.widthMode === "fixed" ? { width } : {}), ...(stored.heightMode === "fixed" ? { height } : {}) };
  return Object.keys(own).length > 0 ? own : undefined;
}

/** The Width and Height `component` stores, or draws with where it stores none, on the axes `own` (`overlayOwnSize`) lists. */
function storedOwnSize({ classId, properties }: Pick<SerializedComponent, "classId" | "properties">, own: OverlayOwnSize): OverlayOwnSize {
  const { width, height } = isUIControl2DClass(classId) ? parseUIControl2DProperties(classId, properties)
    : classId === "2DPainterComponent" ? parsePainter2DProperties(properties) : parseOverlayLayoutProperties(properties, classId);
  return { ...(own.width === undefined ? {} : { width }), ...(own.height === undefined ? {} : { height }) };
}

/**
 * A viewport resize of `component` from scale `from` to `to` as a Size edit writes it: the Width and Height it has of its
 * own take the change and keep the scale, so what it draws is resized, never stretched. Null when it changes no such axis.
 */
export function overlayOwnSizeResize(component: SerializedComponent, from: readonly [number, number, number], to: readonly [number, number, number]):
  { scale: [number, number, number]; size: OverlayOwnSize } | null {
  const own = overlayOwnSize(component);
  if (!own) return null;
  const stored = storedOwnSize(component, own), size: OverlayOwnSize = {};
  const scale: [number, number, number] = [to[0], to[1], to[2]];
  for (const axis of [0, 1] as const) {
    const value = stored[OWN_KEYS[axis]], factor = to[axis] / from[axis];
    if (value === undefined || !Number.isFinite(factor)) continue;
    // A side dragged past the other mirrors the element, which only its scale can.
    scale[axis] = factor < 0 ? -from[axis] : from[axis];
    if (Math.abs(Math.abs(factor) - 1) > 1e-6) size[OWN_KEYS[axis]] = value * Math.abs(factor);
  }
  return Object.keys(size).length > 0 ? { scale, size } : null;
}

/**
 * The component a Size edit resizes through its own properties instead of the actor's scale: the only component of an
 * actor, at its root and origin (it is the actor's own visual), when it is a 2D Text or Rich Text (its wrap, as the
 * transform box writes) or has its own Width and Height (`overlayOwnSize`).
 */
export function overlaySizeOwner(actor: SerializedActor): SerializedComponent | undefined {
  const components = actor.components;
  const only = components.length === 1 ? components[0] : undefined;
  return only && !only.parentId && identity(only) && (TEXT_CLASSES.has(only.classId) || overlayOwnSize(only)) ? only : undefined;
}

/**
 * The Size item of a laid-out element (actor or, in a Prefab, a component's stand-in); undefined until known. `owner`
 * is the component its properties size it through (`overlaySizeOwner`), if any.
 */
export function overlaySizeItem(laidOut: OverlayLaidOut, scale: readonly [number, number, number], key: { actorId: string; componentId?: string },
  owner?: SerializedComponent): OverlaySizeItem | undefined {
  const natural = laidOut.natural(key.actorId, key.componentId), inherited = laidOut.inherited(key.actorId, key.componentId);
  if (!natural || !inherited) return undefined;
  const laid = laidOut.size(key.actorId, key.componentId);
  const text = owner && TEXT_CLASSES.has(owner.classId), own = owner && !text ? overlayOwnSize(owner) : undefined;
  return { natural, inherited, scale, ...(laid ? { laid } : {}), ...(text ? { text: { unwrapped: laidOut.unwrappedTextSize(owner) } } : {}), ...(own ? { own } : {}) };
}

/** `actor` with `edit` applied: its scale, its text's wrap, or the Width and Height of its component that has its own. */
export function withOverlaySizeEdit(actor: SerializedActor, edit: OverlaySizeEdit | null | undefined): SerializedActor {
  if (!edit) return actor;
  let next = actor;
  if (edit.scale) next = { ...next, transform: { ...next.transform, scale: edit.scale } };
  const wrap = edit.wrap;
  if (wrap) {
    next = {
      ...next,
      components: next.components.map((component) => TEXT_CLASSES.has(component.classId)
        ? { ...component, properties: { ...component.properties, ...wrap } } : component),
    };
  }
  const size = edit.size;
  if (size) {
    next = {
      ...next,
      components: next.components.map((component) => overlayOwnSize(component)
        ? { ...component, properties: { ...component.properties, ...size } } : component),
    };
  }
  return next;
}

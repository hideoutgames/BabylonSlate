import { SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS } from "./engine-components";

/**
 * Scene Layer element Visibility, as Unreal's widget Visibility: one stored setting on Scene Layer actors
 * (`SerializedActor.visibility`) and 2D components (their `visibility` property), omitted at Visible. It is the only
 * visibility a Scene Layer element stores or reads: 3D actors keep `visible` and Hidden In Game.
 *
 * - `visible`: drawn, laid out and hit-testable.
 * - `collapsed`: not drawn, takes no cell (its parent lays out as if it were not there), no input, no focus.
 * - `hidden`: not drawn, no input, no focus, but keeps its cell and desired size.
 * - `hitTestInvisible`: drawn and laid out; it and everything it holds take no pointer input and no focus.
 * - `selfHitTestInvisible`: drawn and laid out; only its own visuals take no pointer input and no focus, what it holds still does.
 *
 * Collapsed and Hidden on a parent apply to everything it holds (child actors and child components, recursively).
 */
export const OVERLAY_VISIBILITY_STATES = ["visible", "collapsed", "hidden", "hitTestInvisible", "selfHitTestInvisible"] as const;
export type OverlayVisibility = (typeof OVERLAY_VISIBILITY_STATES)[number];
/** The property (component) and field (actor) that store it. */
export const OVERLAY_VISIBILITY_KEY = "visibility";

const STATES: ReadonlySet<string> = new Set(OVERLAY_VISIBILITY_STATES);

/** A stored Visibility, or Visible for anything else. */
export function normalizeOverlayVisibility(value: unknown): OverlayVisibility {
  return typeof value === "string" && STATES.has(value) ? value as OverlayVisibility : "visible";
}

/** The value to store: omitted (undefined) at Visible. */
export const storedOverlayVisibility = (value: unknown): Exclude<OverlayVisibility, "visible"> | undefined => {
  const state = normalizeOverlayVisibility(value);
  return state === "visible" ? undefined : state;
};

/** Whether an element in this state draws (Visible and both Not Hit-Testable states). */
export const overlayVisibilityDrawn = (state: OverlayVisibility): boolean => state !== "collapsed" && state !== "hidden";
/** Whether an element in this state takes a cell in its parent's layout (all but Collapsed). */
export const overlayVisibilityLaidOut = (state: OverlayVisibility): boolean => state !== "collapsed";
/** Whether an element in this state takes pointer input and focus itself (Visible only). */
export const overlayVisibilitySelfHitTestable = (state: OverlayVisibility): boolean => state === "visible";
/** Whether what an element in this state holds may take pointer input and focus (Visible and Not Hit-Testable (Self Only)). */
export const overlayVisibilityChildrenHitTestable = (state: OverlayVisibility): boolean => state === "visible" || state === "selfHitTestInvisible";
/** The state the Boolean visibility nodes and Timeline Visible tracks write on a Scene Layer element: Visible or Collapsed. */
export const overlayVisibilityFromVisible = (visible: boolean): OverlayVisibility => visible ? "visible" : "collapsed";

const COMPONENT_CLASSES: ReadonlySet<string> = new Set<string>(SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS);
/** Whether a component class has a Visibility: the 2D components (Scene Layer only, `SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS`). */
export const isOverlayVisibilityComponentClass = (classId: string): boolean => COMPONENT_CLASSES.has(classId);

/** A Scene Layer actor's Visibility (`SerializedActor.visibility`). */
export const overlayActorVisibility = (actor: { visibility?: unknown }): OverlayVisibility => normalizeOverlayVisibility(actor.visibility);
/** A 2D component's Visibility (its `visibility` property). */
export const overlayComponentVisibility = (component: { properties?: Readonly<Record<string, unknown>> }): OverlayVisibility =>
  normalizeOverlayVisibility(component.properties?.[OVERLAY_VISIBILITY_KEY]);

/** `actor` with its Visibility set, the field omitted at Visible. */
export function withOverlayActorVisibility<A extends { visibility?: Exclude<OverlayVisibility, "visible"> }>(actor: A, state: OverlayVisibility): A {
  const next = { ...actor };
  const stored = storedOverlayVisibility(state);
  if (stored) next.visibility = stored; else delete next.visibility;
  return next;
}

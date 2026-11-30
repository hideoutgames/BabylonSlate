/**
 * How far the viewport toolbar collapses in a narrow viewport panel. The rail never collapses;
 * the top-left and view islands share one row and must never overlap.
 *
 * - `0`: everything shows with its labels.
 * - `1`: "World" / "Local", the snap value, the shading label and the brush target name become
 *   icon-only (their tooltips and accessible names keep the full text).
 * - `2`: gizmo space, Drag Select and Drop move into the top-left island's **More** menu; the
 *   2D / 3D switch and Game Camera move into the View menu; in brush modes only Radius stays inline.
 */
export type ViewportToolbarCollapse = 0 | 1 | 2;

/** Widths (CSS px) measured from the rendered compact islands, rounded up. */
export const TOOLBAR_EDGE_PX = 8;
/** Space between the rail and the top-left island. */
export const TOOLBAR_SLOT_GAP_PX = 6;
/** The least space left between the top-left and view islands. */
export const TOOLBAR_ISLAND_CLEARANCE_PX = 12;
/** Island padding and border on both sides. */
export const ISLAND_CHROME_PX = 8;
export const ISLAND_ITEM_GAP_PX = 2;
export const ISLAND_SEPARATOR_PX = 7;
export const RAIL_PX = 36;
export const ICON_BUTTON_PX = 36;
/** A caret-only menu button (Grid Settings, brush settings). */
export const CARET_BUTTON_PX = 20;
export const GIZMO_SPACE_LABELED_PX = 76;
/** Snap with its value; long rotation and scale steps (`22.5°`, `0.125`) fit. */
export const SNAP_LABELED_PX = 72;
/** Brush target with its name (truncated at `BRUSH_TARGET_LABEL_MAX_PX`) and caret. */
export const BRUSH_TARGET_LABELED_PX = 150;
export const BRUSH_TARGET_LABEL_MAX_PX = 96;
export const BRUSH_TARGET_ICON_PX = 48;
/** An inline brush field: its name as the scrub handle, then the value. */
export const BRUSH_FIELD_PX = 96;
export const MODE_SWITCH_PX = 68;
/** View menu with the longest shading label (Wireframe) and caret. */
export const VIEW_LABELED_PX = 112;
export const VIEW_ICON_PX = 48;

export interface ViewportToolbarControls {
  /** The tool rail at the left edge (gizmo or brush tools). */
  rail: boolean;
  /** Landscape or Foliage brush mode: the top-left island holds the target and brush fields. */
  brush: "landscape" | "foliage" | null;
  gizmoSpace: boolean;
  dragSelect: boolean;
  drop: boolean;
  /** The host's own controls at the start of the view island (measured). */
  extraPx: number;
  modeSwitch: boolean;
  gameCamera: boolean;
  /** Whether the View menu names the current shading. */
  shadingLabel: boolean;
}

function island(items: readonly number[]): number {
  const shown = items.filter((width) => width > 0);
  if (shown.length === 0) return 0;
  return ISLAND_CHROME_PX + shown.reduce((sum, width) => sum + width, 0) + ISLAND_ITEM_GAP_PX * (shown.length - 1);
}

function topLeftWidth(level: ViewportToolbarCollapse, c: ViewportToolbarControls): number {
  if (c.brush) {
    const target = level === 0 ? BRUSH_TARGET_LABELED_PX : BRUSH_TARGET_ICON_PX;
    // Landscape: Radius, Strength, Falloff; Foliage: Radius, Density and the placement caret.
    // Collapsed, Radius stays and the caret holds the rest.
    const fields = level === 2
      ? [BRUSH_FIELD_PX, CARET_BUTTON_PX]
      : c.brush === "landscape"
        ? [BRUSH_FIELD_PX, BRUSH_FIELD_PX, BRUSH_FIELD_PX]
        : [BRUSH_FIELD_PX, BRUSH_FIELD_PX, CARET_BUTTON_PX];
    return island([target, ISLAND_SEPARATOR_PX, ...fields]);
  }
  const snap = [level === 0 ? SNAP_LABELED_PX : ICON_BUTTON_PX, CARET_BUTTON_PX];
  if (level === 2) {
    const more = c.gizmoSpace || c.dragSelect || c.drop;
    return island([...snap, ...(more ? [ISLAND_SEPARATOR_PX, ICON_BUTTON_PX] : [])]);
  }
  const space = c.gizmoSpace ? [level === 0 ? GIZMO_SPACE_LABELED_PX : ICON_BUTTON_PX, ISLAND_SEPARATOR_PX] : [];
  const selection = [c.dragSelect ? ICON_BUTTON_PX : 0, c.drop ? ICON_BUTTON_PX : 0].filter((width) => width > 0);
  return island([...space, ...snap, ...(selection.length ? [ISLAND_SEPARATOR_PX, ...selection] : [])]);
}

function viewWidth(level: ViewportToolbarCollapse, c: ViewportToolbarControls): number {
  const extra = c.extraPx > 0 ? [c.extraPx, ISLAND_SEPARATOR_PX] : [];
  const inline = level < 2;
  const mode = c.modeSwitch && inline ? [MODE_SWITCH_PX, ISLAND_SEPARATOR_PX] : [];
  const view = level === 0 && c.shadingLabel ? VIEW_LABELED_PX : VIEW_ICON_PX;
  const camera = c.gameCamera && inline ? ICON_BUTTON_PX : 0;
  return island([...extra, ...mode, view, camera, ICON_BUTTON_PX]);
}

/** The row the two top islands need at `level`, edges and gaps included. */
export function viewportToolbarRowWidth(level: ViewportToolbarCollapse, controls: ViewportToolbarControls): number {
  const rail = controls.rail ? RAIL_PX + TOOLBAR_SLOT_GAP_PX : 0;
  return TOOLBAR_EDGE_PX + rail + topLeftWidth(level, controls) + TOOLBAR_ISLAND_CLEARANCE_PX + viewWidth(level, controls) + TOOLBAR_EDGE_PX;
}

/**
 * The least collapse at which both top islands fit `availablePx` side by side. An unmeasured
 * panel (0 or less, before layout or in a DOM without layout) shows everything.
 */
export function viewportToolbarCollapseLevel(availablePx: number, controls: ViewportToolbarControls): ViewportToolbarCollapse {
  if (!(availablePx > 0)) return 0;
  if (viewportToolbarRowWidth(0, controls) <= availablePx) return 0;
  if (viewportToolbarRowWidth(1, controls) <= availablePx) return 1;
  return 2;
}

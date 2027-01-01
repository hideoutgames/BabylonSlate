import { OVERLAY_VISIBILITY_STATES, type OverlayVisibility } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";

const VISIBILITY_LABELS: Record<OverlayVisibility, string> = {
  visible: "Visible",
  collapsed: "Collapsed",
  hidden: "Hidden",
  hitTestInvisible: "Not Hit-Testable (Self and All Children)",
  selfHitTestInvisible: "Not Hit-Testable (Self Only)",
};
/** The Visibility states as the Inspector offers them (`overlay-visibility.ts`). */
export const OVERLAY_VISIBILITY_OPTIONS = OVERLAY_VISIBILITY_STATES.map((value) => ({ value, label: VISIBILITY_LABELS[value] }));

/**
 * The **Visibility** row of Scene Layer actors or a 2D component (`values`, one per selected element): one of the five
 * states, Visible by default; `write` stores the chosen one (omitted at Visible).
 */
export function overlayVisibilityRow(id: string, values: readonly OverlayVisibility[], write: (state: OverlayVisibility) => void): PropertyRow {
  const first = values[0] ?? "visible";
  return {
    kind: "enum", id, label: "Visibility", value: first, mixed: values.some((value) => value !== first), defaultValue: "visible",
    options: OVERLAY_VISIBILITY_OPTIONS,
    verbatim: true,
    description: "Hidden keeps its place in the layout; Collapsed gives it up.",
    onChange: (value) => write((OVERLAY_VISIBILITY_STATES as readonly string[]).includes(value) ? value as OverlayVisibility : "visible"),
  };
}

/** Actions in the graph's top-right island, in their display order. */
export type GraphToolbarAction = "copy" | "paste" | "duplicate" | "delete" | "breakLinks" | "format";

const ACTION_GROUPS: readonly (readonly GraphToolbarAction[])[] = [
  ["copy", "paste", "duplicate"],
  ["delete", "breakLinks"],
  ["format"],
];

/** First to move into More when the island does not fit; Copy and Paste go last. */
const COLLAPSE_ORDER: readonly GraphToolbarAction[] = ["format", "breakLinks", "duplicate", "delete", "paste", "copy"];

// The island's box model (`.toolbar-island`, `size="icon-sm"` buttons): 3px padding and
// a 1px border each side, 2px gaps, 28px buttons, 1px separators with 3px margins.
const ISLAND_CHROME = 8;
const GAP = 2;
const BUTTON = 28;
const SEPARATOR = 7;

function islandWidth(groups: readonly number[], extraWidth: number, scale: number): number {
  const items: number[] = [];
  for (const count of groups) {
    if (count === 0) continue;
    if (items.length > 0) items.push(SEPARATOR);
    for (let index = 0; index < count; index += 1) items.push(BUTTON * scale);
  }
  if (extraWidth > 0) {
    if (items.length > 0) items.push(SEPARATOR);
    items.push(extraWidth);
  }
  if (items.length === 0) return 0;
  return ISLAND_CHROME + items.reduce((sum, width) => sum + width, 0) + GAP * (items.length - 1);
}

/**
 * The actions that move into the island's More menu so it fits `availableWidth`
 * (the room right of the graph's left column), taken in `COLLAPSE_ORDER`. `extraWidth`
 * is the host's own controls after Format, which always stay; `buttonScale` is Touch Target Size (`densityScale`). An unknown width (0 or
 * less: not laid out yet) collapses nothing.
 */
export function graphToolbarOverflow(
  actions: readonly GraphToolbarAction[],
  availableWidth: number,
  extraWidth = 0,
  buttonScale = 1,
): GraphToolbarAction[] {
  if (!(availableWidth > 0)) return [];
  const shown = new Set(actions);
  const overflow: GraphToolbarAction[] = [];
  const width = () => islandWidth(
    [...ACTION_GROUPS.map((group) => group.filter((action) => shown.has(action)).length), overflow.length > 0 ? 1 : 0],
    extraWidth,
    buttonScale,
  );
  for (const action of COLLAPSE_ORDER) {
    if (width() <= availableWidth) break;
    if (!shown.has(action)) continue;
    shown.delete(action);
    overflow.push(action);
  }
  return overflow;
}

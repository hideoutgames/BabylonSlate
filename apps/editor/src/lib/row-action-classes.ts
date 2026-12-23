/**
 * A tree row control that takes room only where it is wanted: on a selected row, on the one under a mouse or holding
 * the focus, and while its own menu is open. Elsewhere the row's name has the room. `data-active="true"` keeps a
 * control that shows a set flag (hidden, locked) on every row (`.quiet-row-action` in `editor-chrome.css`).
 */
export const QUIET_ROW_ACTION = "quiet-row-action";

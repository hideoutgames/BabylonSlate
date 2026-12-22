import type { MessageBoxSyncOptions } from "electron";

const BUTTONS = ["Cancel", "Discard Changes"];

/**
 * Whether a page with unsaved work may unload. The editor's page refuses to (`beforeunload`), and Electron then keeps
 * the window open without a word, so closing it, quitting and reloading ask the person here. Cancel, the default and
 * what Escape answers, keeps the page.
 */
export function confirmsDiscardingChanges(ask: (options: MessageBoxSyncOptions) => number): boolean {
  return ask({
    type: "warning",
    message: "This project has unsaved changes.",
    detail: "Discard them, or choose Cancel to go back and save. Discarded changes can't be recovered.",
    buttons: BUTTONS,
    defaultId: BUTTONS.indexOf("Cancel"),
    cancelId: BUTTONS.indexOf("Cancel"),
    noLink: true,
  }) === BUTTONS.indexOf("Discard Changes");
}

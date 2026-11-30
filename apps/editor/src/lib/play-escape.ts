import { keepsNativeEditing } from "@haptic/editor-kit";
import { modalPopupOpen } from "./modal-popup";

/**
 * Whether a keydown is an Escape nothing else claimed, so it stops editor Play. Read it from a
 * bubble-phase `window` listener: by then popups (dialogs, menus, popovers, selects, tooltips, the
 * nonmodal console), field editors and canvases that act on Escape have called `preventDefault`
 * or stopped it. A text field keeps Escape for its own edit, and an open modal keeps the keyboard.
 */
export function escapeStopsPlay(event: KeyboardEvent): boolean {
  return event.key === "Escape" && !event.repeat && !event.isComposing && event.keyCode !== 229 &&
    !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey &&
    !keepsNativeEditing(event.target) && !modalPopupOpen();
}

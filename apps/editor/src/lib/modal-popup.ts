/**
 * Open modal popups: DialogContent and modal SheetContent set `aria-modal`
 * (Base UI does not), alert dialogs carry their own role. A popup in its exit
 * animation is `data-closed` and no longer counts.
 */
const MODAL_SELECTOR =
  '[role="dialog"][aria-modal="true"]:not([data-closed]), [role="alertdialog"]:not([data-closed])';

/** Whether a modal popup is open: it owns the keyboard, so editor shortcuts and Play's Escape wait. */
export function modalPopupOpen(): boolean {
  return typeof document !== "undefined" && document.querySelector(MODAL_SELECTOR) !== null;
}

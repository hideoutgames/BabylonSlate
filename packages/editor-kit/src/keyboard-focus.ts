import type { KeyboardEvent as ReactKeyboardEvent } from "react";

/** Whether the last input was a key, and whether the focus now held was moved by one. One page, one keyboard. */
let lastInputWasKey = false;
let focusWasKey = false;

/** Follows how the page's focus moves. The app mounts it once; until then every focus counts as the pointer's. */
export function trackKeyboardFocus(root: Document): () => void {
  const onPointerDown = () => {
    lastInputWasKey = false;
    focusWasKey = false;
  };
  const onKeyDown = () => {
    lastInputWasKey = true;
  };
  const onFocusIn = () => {
    focusWasKey = lastInputWasKey;
  };
  root.addEventListener("pointerdown", onPointerDown, true);
  root.addEventListener("keydown", onKeyDown, true);
  root.addEventListener("focusin", onFocusIn, true);
  return () => {
    onPointerDown();
    root.removeEventListener("pointerdown", onPointerDown, true);
    root.removeEventListener("keydown", onKeyDown, true);
    root.removeEventListener("focusin", onFocusIn, true);
  };
}

/** Whether a key, not the pointer, was used last: what a dialog opened from code focuses first. */
export const lastInputWasKeyboard = () => lastInputWasKey;

/** Whether the focused control was reached with the keyboard. */
export const focusCameByKeyboard = () => focusWasKey;

/**
 * Ends a field's edit on Enter or Escape by leaving it, which applies or drops the text. A field reached with the
 * keyboard takes the focus back, so the next Tab, and what a screen reader says, go on from it.
 */
export function endFieldEdit(field: HTMLElement): void {
  const stay = focusWasKey;
  field.blur();
  if (stay && field.isConnected) field.focus({ preventScroll: true });
}

/** An Escape with nothing typed, in a dialog's field the keyboard stays in: it is the dialog's, which it closes. */
export function escapeIsDialogs(event: ReactKeyboardEvent<HTMLElement>, edited: boolean): boolean {
  return !edited && focusWasKey && event.key === "Escape" && event.currentTarget.closest('[role="dialog"], [role="alertdialog"]') !== null;
}

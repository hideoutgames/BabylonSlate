import { useEffect } from "react";
import { isSoftKeyboardField } from "@haptic/editor-kit";
import { MIN_KEYBOARD_INSET_PX, visibleViewportRect } from "./use-on-screen-keyboard-inset";

/** Room left between the field and the edge of what is visible. */
const FIELD_MARGIN_PX = 12;
/** Quiet time after the last keyboard or viewport event: the browser's own reveal has run by then. */
export const KEYBOARD_SETTLE_MS = 150;

interface Span { top: number; bottom: number }

/** Whether the on-screen keyboard covers part of the page. A pinch zoom shrinks the visual viewport too and is left alone. */
function keyboardCoversPage(): boolean {
  const viewport = window.visualViewport;
  return Boolean(viewport && viewport.scale === 1 && window.innerHeight - viewport.height >= MIN_KEYBOARD_INSET_PX);
}

function focusedField(): HTMLElement | null {
  const focused = document.activeElement;
  return focused instanceof HTMLElement && isSoftKeyboardField(focused) ? focused : null;
}

/** The field's box, or its caret's in rich text, which can be longer than the screen. */
function fieldSpan(field: HTMLElement): Span {
  if (field.isContentEditable) {
    const selection = window.getSelection();
    const caret = selection?.rangeCount && field.contains(selection.anchorNode)
      ? selection.getRangeAt(0).getBoundingClientRect?.() : undefined;
    if (caret && caret.height > 0) return caret;
  }
  return field.getBoundingClientRect();
}

/** How far `span` must move up (positive) or down to lie in `band` with the margin; 0 when it is inside already. */
function offsetInto(span: Span, band: Span): number {
  if (span.top >= band.top && span.bottom <= band.bottom) return 0;
  const toTop = span.top - band.top - FIELD_MARGIN_PX;
  if (span.top < band.top) return toTop;
  // One too tall for the band shows its start.
  return Math.min(span.bottom - band.bottom + FIELD_MARGIN_PX, Math.max(0, toTop));
}

function scrollContainersToField(field: HTMLElement, visible: Span): void {
  for (let element = field.parentElement; element && element !== document.body; element = element.parentElement) {
    if (element.scrollHeight <= element.clientHeight) continue;
    const { overflowY } = getComputedStyle(element);
    if (overflowY !== "auto" && overflowY !== "scroll") continue;
    const box = element.getBoundingClientRect();
    const span = fieldSpan(field);
    const shown = { top: Math.max(box.top, visible.top), bottom: Math.min(box.bottom, visible.bottom) };
    // A container (nearly) all under the keyboard cannot show the field there: it only keeps it inside itself.
    const offset = offsetInto(span, shown.bottom - shown.top >= span.bottom - span.top ? shown : box);
    if (offset !== 0) element.scrollTop += offset;
  }
}

/** What moves to bring the field up: the page, or the dialog or popup that holds it. */
function movableAncestor(field: HTMLElement): HTMLElement {
  const root = document.getElementById("root");
  const inPage = root?.contains(field) ?? false;
  let movable: HTMLElement = inPage ? root! : field;
  for (let element: HTMLElement | null = field; element && element !== document.body && element !== root; element = element.parentElement) {
    const { position } = getComputedStyle(element);
    if (position === "fixed" || (!inPage && position === "absolute")) movable = element;
  }
  return movable;
}

interface Shift { element: HTMLElement; amount: number; apply: (amount: number) => void }

function shiftOf(element: HTMLElement): Shift {
  let apply: (amount: number) => void;
  if (element.id === "root") {
    // Not a transform: that would make the page the frame of the `position: fixed` layers inside it.
    apply = (amount) => {
      element.style.position = amount ? "relative" : "";
      element.style.top = amount ? `${-amount}px` : "";
    };
  } else {
    // Dialogs are centred with `translate`, popups placed with `transform`: the shift takes the one that is free.
    const property = getComputedStyle(element).transform === "none" ? "transform" : "translate";
    const before = element.style[property];
    apply = (amount) => {
      element.style[property] = !amount ? before : property === "transform" ? `translateY(${-amount}px)` : `0 ${-amount}px`;
    };
  }
  return { element, amount: 0, apply };
}

/**
 * Keeps the focused text field in the part of the window above the on-screen
 * keyboard. iOS reveals a field the user taps, but not one focused by script
 * with `preventScroll` (every inline rename after a create) and not one that
 * takes over a keyboard already open.
 *
 * Checked once a text field has taken focus or the keyboard has changed size,
 * and the browser's own reveal has had time to run: a field that is visible by
 * then never moves. Otherwise its scroll containers scroll first, and only what
 * they cannot do moves the page (or the field's dialog), which goes back when
 * the keyboard closes. Does nothing without an on-screen keyboard.
 */
export function keepFieldAboveKeyboard(): () => void {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shift: Shift | null = null;
  let height = viewport.height;

  const setShift = (amount: number) => {
    if (!shift) return;
    // Never further than the strips outside the visible part, so no empty page shows.
    const visible = visibleViewportRect();
    const next = Math.round(Math.min(Math.max(amount, -visible.top), Math.max(0, window.innerHeight - visible.bottom)));
    if (next !== shift.amount) shift.apply(next);
    shift.amount = next;
  };
  const clearShift = () => {
    if (shift?.amount) shift.apply(0);
    shift = null;
  };
  const check = () => {
    timer = undefined;
    if (!keyboardCoversPage()) return;
    const field = focusedField();
    if (!field) return;
    scrollContainersToField(field, visibleViewportRect());
    const element = movableAncestor(field);
    if (shift && shift.element !== element) clearShift();
    const offset = offsetInto(fieldSpan(field), visibleViewportRect());
    if (offset === 0) return;
    shift ??= shiftOf(element);
    setShift(shift.amount + offset);
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(check, KEYBOARD_SETTLE_MS);
  };
  const onFocusIn = () => {
    if (keyboardCoversPage() && focusedField()) schedule();
  };
  const onViewportChange = () => {
    const resized = viewport.height !== height;
    height = viewport.height;
    if (!keyboardCoversPage()) {
      clearTimeout(timer);
      timer = undefined;
      clearShift();
      return;
    }
    if (shift) setShift(shift.amount);
    // A pan alone only puts off a check that is due: the user may look elsewhere on the page.
    if (resized || timer !== undefined) schedule();
  };

  document.addEventListener("focusin", onFocusIn);
  viewport.addEventListener("resize", onViewportChange);
  viewport.addEventListener("scroll", onViewportChange);
  window.addEventListener("resize", onViewportChange);
  return () => {
    document.removeEventListener("focusin", onFocusIn);
    viewport.removeEventListener("resize", onViewportChange);
    viewport.removeEventListener("scroll", onViewportChange);
    window.removeEventListener("resize", onViewportChange);
    clearTimeout(timer);
    clearShift();
  };
}

/** Runs {@link keepFieldAboveKeyboard} for the whole app. */
export function useKeepFieldAboveKeyboard(): void {
  useEffect(() => keepFieldAboveKeyboard(), []);
}

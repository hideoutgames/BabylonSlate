import { isCoarsePointerEnvironment } from "./prevent-document-overscroll";

/** How long the proxy field holds the keyboard for a field that has not mounted yet. */
export const SOFT_KEYBOARD_PRIME_MS = 2000;

/** Same-tap focus moves the proxy takes back, so two focus owners cannot loop. */
const MAX_RECLAIMS = 3;

const PROXY_ATTRIBUTE = "data-soft-keyboard-proxy";

/** Input types that raise a text keyboard. */
const TEXT_INPUT_TYPES = new Set(["", "text", "search", "url", "email", "tel", "password", "number"]);

interface Primed {
  input: HTMLInputElement;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** True until the task of the priming tap ends. */
  inTap: boolean;
  reclaims: number;
  onFocusIn: (event: FocusEvent) => void;
}

let primed: Primed | null = null;
let lastPointerType: string | null = null;

// The gesture's pointer is read from the press that started it: a menu
// item's or a button's `click` is not a PointerEvent in every WebKit.
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", (event) => {
    lastPointerType = event.pointerType;
  }, { capture: true, passive: true });
}

function gesturePointerType(): string | null {
  const current = typeof window === "undefined" ? undefined : (window as { event?: Event }).event;
  if (current && typeof KeyboardEvent !== "undefined" && current instanceof KeyboardEvent) return "keyboard";
  const type = current && "pointerType" in current ? (current as PointerEvent).pointerType : "";
  return type || lastPointerType;
}

function hasSoftKeyboard(): boolean {
  return isCoarsePointerEnvironment() || Boolean(window.matchMedia?.("(any-pointer: coarse)").matches);
}

function isTextEntry(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(target.getAttribute("type")?.toLowerCase() ?? "");
  return target instanceof HTMLElement && target.isContentEditable;
}

/** Whether `target` is a field the on-screen keyboard types into; never the proxy that holds the keyboard for one. */
export function isSoftKeyboardField(target: EventTarget | null): boolean {
  if (!isTextEntry(target) || (target as HTMLElement).hasAttribute(PROXY_ATTRIBUTE)) return false;
  return !(target as HTMLInputElement).readOnly;
}

function release(entry: Primed, blur: boolean): void {
  if (primed === entry) primed = null;
  clearTimeout(entry.timer);
  document.removeEventListener("focusin", entry.onFocusIn, true);
  if (blur && document.activeElement === entry.input) entry.input.blur();
  entry.input.remove();
}

function hold(entry: Primed): void {
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => release(entry, true), SOFT_KEYBOARD_PRIME_MS);
  entry.inTap = true;
  entry.reclaims = 0;
  setTimeout(() => { entry.inTap = false; }, 0);
}

/**
 * Opens the on-screen keyboard for a text field that is focused only later,
 * after an asynchronous step (New Folder, then its inline rename).
 *
 * iOS raises the keyboard for `focus()` only inside a user gesture, but keeps
 * it up while focus moves from one text field to another. Called synchronously
 * in a touch or pen tap's handler, this focuses a hidden proxy field at once;
 * the real field's later `focus()` inherits the open keyboard. The proxy is
 * removed as soon as a later focus lands anywhere else, or blurred and removed
 * after `SOFT_KEYBOARD_PRIME_MS` when nothing takes focus, so the keyboard
 * closes again. A focus move to a non-text element during the same tap (a menu
 * item focusing itself after its action ran) is taken back.
 *
 * A no-op for mouse and keyboard actions, outside a user activation, and on
 * hosts without a touch screen. A second call reuses the same proxy.
 */
export function primeSoftKeyboard(): void {
  if (typeof document === "undefined" || !document.body) return;
  const pointerType = gesturePointerType();
  if (pointerType !== "touch" && pointerType !== "pen") return;
  if (!hasSoftKeyboard()) return;
  const activation = (navigator as { userActivation?: { isActive: boolean } }).userActivation;
  if (activation && !activation.isActive) return;
  if (primed) {
    // Already holding the keyboard: keep the same proxy for the new wait.
    hold(primed);
    if (document.activeElement !== primed.input) primed.input.focus({ preventScroll: true });
    return;
  }

  const input = document.createElement("input");
  input.type = "text";
  input.setAttribute(PROXY_ATTRIBUTE, "");
  input.setAttribute("aria-hidden", "true");
  input.tabIndex = -1;
  input.autocomplete = "off";
  input.setAttribute("autocorrect", "off");
  input.setAttribute("autocapitalize", "off");
  input.spellcheck = false;
  // Inside the visual viewport, so focusing it scrolls nothing; 16px text keeps
  // iOS from zooming. Never `readonly`: a read-only field raises no keyboard.
  const viewport = window.visualViewport;
  Object.assign(input.style, {
    position: "fixed",
    top: `${viewport?.offsetTop ?? 0}px`,
    left: `${viewport?.offsetLeft ?? 0}px`,
    width: "1px",
    height: "1px",
    margin: "0",
    padding: "0",
    border: "0",
    opacity: "0",
    fontSize: "16px",
    pointerEvents: "none",
    caretColor: "transparent",
  });
  const entry: Primed = {
    input,
    timer: undefined,
    inTap: true,
    reclaims: 0,
    onFocusIn: (event) => {
      if (event.target === input) return;
      if (entry.inTap && entry.reclaims < MAX_RECLAIMS && !isTextEntry(event.target)) {
        entry.reclaims += 1;
        input.focus({ preventScroll: true });
        return;
      }
      release(entry, false);
    },
  };
  hold(entry);
  primed = entry;
  document.body.append(input);
  input.focus({ preventScroll: true });
  // Registered after the proxy's own focus, so only a later focus ends it.
  document.addEventListener("focusin", entry.onFocusIn, true);
}

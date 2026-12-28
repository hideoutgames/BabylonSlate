import { focusCameByKeyboard, trackKeyboardFocus } from "@haptic/editor-kit";

/** Marks the control focus goes to when what had it went with its whole document: the active document tab. */
export const KEYBOARD_HOME_ATTRIBUTE = "data-keyboard-home";
/** The control that starts Play, where focus returns when Play closes over the keyboard's focus. */
export const PLAY_LAUNCH_ATTRIBUTE = "data-play-launch";
/** Marks a surface without dock panels whose controls stand in for each other, as those of one dock panel do. */
export const KEYBOARD_SCOPE_ATTRIBUTE = "data-keyboard-scope";

const FOCUSABLE = 'a[href], button, input, select, textarea, [contenteditable="true"], [tabindex]';
const DIALOG = '[role="dialog"], [role="alertdialog"]';
const SCOPE = `.dv-groupview, ${DIALOG}, [${KEYBOARD_SCOPE_ATTRIBUTE}], main`;
/** A key press shows its effect at once; one that opens a document first is met again when the focus leaves. */
const GRACE_MS = 1000;
const GRACE_INTERVAL_MS = 60;
/** While a dialog has the focus, or a project opens and there is no control to go to yet. */
const WAIT_INTERVAL_MS = 250;
const WAIT_MS = 30_000;

const shown = (element: Element): boolean =>
  element.isConnected && (element.checkVisibility?.({ visibilityProperty: true }) ?? true);

/** A tile of a grid with one Tab stop is reached by arrow keys, so it counts too. */
const focusable = (element: HTMLElement) =>
  element.isConnected && (element.tabIndex >= 0 || element.hasAttribute("data-grid-key")) && !element.matches(":disabled") && shown(element);

/** Whether a key press on `origin` can remove or hide it: text editing cannot, nor a game's own keys, bar Stop. */
function acts(event: KeyboardEvent, origin: HTMLElement): boolean {
  if (origin instanceof HTMLCanvasElement) return event.key === "Escape";
  if (["Shift", "Control", "Meta", "Alt"].includes(event.key)) return false;
  if (event.key === "Enter" || event.key === "Escape") return true;
  if (origin.isContentEditable || origin.matches('input:not([type="checkbox"], [type="radio"], [type="range"]), textarea')) return false;
  return event.ctrlKey || event.metaKey || event.altKey || event.key === " " || event.key === "Delete" || event.key === "Backspace";
}

interface Watch {
  origin: HTMLElement;
  /** The origin's ancestors, nearest first, as they were at the key press. */
  ancestors: Element[];
  /** The controls of the origin's panel in order at the key press, and the origin's place among them. */
  order: HTMLElement[];
  index: number;
}

function watchOf(origin: HTMLElement): Watch {
  const ancestors: Element[] = [];
  for (let parent = origin.parentElement; parent; parent = parent.parentElement) ancestors.push(parent);
  const order = [...origin.closest(SCOPE)?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []];
  return { origin, ancestors, order, index: order.indexOf(origin) };
}

/**
 * Where focus continues once `origin` is gone: the next control where it was, else the one before, else what took its
 * place (a renamed tile, once more a button), else the home.
 */
function successor({ origin, ancestors, order, index }: Watch, root: Document): HTMLElement | null {
  const home = root.querySelector<HTMLElement>(`[${KEYBOARD_HOME_ATTRIBUTE}]`);
  const play = origin instanceof HTMLCanvasElement ? root.querySelector<HTMLElement>(`[${PLAY_LAUNCH_ATTRIBUTE}]`) : null;
  // Disabled until Play has stopped: the watch goes on.
  if (play) return focusable(play) ? play : null;
  const place = ancestors.find((ancestor) => ancestor.isConnected);
  // Hidden with its document, or removed from the tab strip or the documents' own container: the document changed.
  if (!place || place === root.body || (home && (place.matches("main, main > *") || place.contains(home))) || !shown(place)) return home;
  const near = (element: HTMLElement) => place.contains(element) && !origin.contains(element) && focusable(element);
  return order.slice(index + 1).find(near) ?? order.slice(0, Math.max(0, index)).reverse().find(near) ??
    [...place.querySelectorAll<HTMLElement>(FOCUSABLE)].find(near) ?? home;
}

/**
 * Keeps the focus of a person using the keyboard when their key press removes or hides the focused control (Remove on
 * a component, a closed tab, a tile whose asset opened): the browser would drop it to the page, and the next Tab would
 * start from the top. A control focused with a pointer is left alone, and so is one that let its focus go itself.
 */
export function keepKeyboardFocus(root: Document): () => void {
  const untrack = trackKeyboardFocus(root);
  let watch: Watch | null = null;
  let until = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pause = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const forget = () => {
    pause();
    watch = null;
  };
  const look = (wait: number) => {
    timer = setTimeout(keyboardFocusPoll, wait);
  };
  function keyboardFocusPoll() {
    timer = undefined;
    if (!watch) return;
    const active = root.activeElement;
    if (active === watch.origin) {
      if (Date.now() < until) look(GRACE_INTERVAL_MS);
      return;
    }
    if (active && active !== root.body) {
      // A dialog hands the focus back when it closes, or drops it if the origin went meanwhile.
      if (!active.closest(DIALOG)) return forget();
      until = Date.now() + WAIT_MS;
      return look(WAIT_INTERVAL_MS);
    }
    if (shown(watch.origin)) return forget();
    const next = successor(watch, root);
    if (next) {
      forget();
      next.focus();
    } else if (Date.now() < until + WAIT_MS) look(WAIT_INTERVAL_MS);
    else forget();
  }
  const begin = () => {
    pause();
    until = Date.now() + GRACE_MS;
    look(GRACE_INTERVAL_MS);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const origin = root.activeElement;
    if (!focusCameByKeyboard() || !(origin instanceof HTMLElement) || origin === root.body || !acts(event, origin)) return;
    watch = watchOf(origin);
    begin();
  };
  // A document that took longer to open hides the control only now: hiding it takes its focus.
  const onFocusOut = (event: FocusEvent) => {
    if (watch && timer === undefined && event.target === watch.origin && !event.relatedTarget) begin();
  };
  root.addEventListener("pointerdown", forget, true);
  root.addEventListener("keydown", onKeyDown, true);
  root.addEventListener("focusout", onFocusOut, true);
  return () => {
    forget();
    untrack();
    root.removeEventListener("pointerdown", forget, true);
    root.removeEventListener("keydown", onKeyDown, true);
    root.removeEventListener("focusout", onFocusOut, true);
  };
}

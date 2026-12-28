/** Marks the control focus goes to when what had it went with its whole document: the active document tab. */
export const KEYBOARD_HOME_ATTRIBUTE = "data-keyboard-home";

const FOCUSABLE = 'a[href], button, input, select, textarea, [contenteditable="true"], [tabindex]';
/** A key's action may open a file or a progress dialog first, so its outcome is watched this long. */
const WATCH_MS = 30_000;
const WATCH_INTERVAL_MS = 60;

const shown = (element: Element | null): element is HTMLElement =>
  element instanceof HTMLElement && element.isConnected && (element.checkVisibility?.({ visibilityProperty: true }) ?? true);

const focusable = (element: HTMLElement) => shown(element) && element.tabIndex >= 0 && !element.matches(":disabled");

/** The control that starts Play, where focus returns when Play closes over the keyboard's focus. */
export const PLAY_LAUNCH_ATTRIBUTE = "data-play-launch";

/** Whether a key press on `origin` can act on it: typed text cannot, and a game's canvas takes its keys itself, bar Stop. */
function acts(event: KeyboardEvent, origin: HTMLElement): boolean {
  if (origin instanceof HTMLCanvasElement) return event.key === "Escape";
  if (["Shift", "Control", "Meta", "Alt"].includes(event.key)) return false;
  if (event.ctrlKey || event.metaKey || event.key === "Enter" || event.key === "Escape") return true;
  const text = origin.isContentEditable || origin.matches('input:not([type="checkbox"], [type="radio"], [type="range"]), textarea');
  return !text && (event.key === " " || event.key === "Delete" || event.key === "Backspace");
}

interface Watch {
  origin: HTMLElement;
  /** The origin's ancestors, nearest first, as they were at the key press. */
  ancestors: Element[];
  /** Every control of the page in order at the key press, and the origin's place in it. */
  order: HTMLElement[];
  index: number;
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
  if (!place || !shown(place) || place === root.body || place.matches("main, main > *") || (home && place.contains(home))) return home;
  const near = (element: HTMLElement) => place.contains(element) && focusable(element);
  return order.slice(index + 1).find(near) ?? order.slice(0, index).reverse().find(near) ??
    [...place.querySelectorAll<HTMLElement>(FOCUSABLE)].find(near) ?? home;
}

/**
 * Keeps the focus of a person using the keyboard when their key press removes or hides the focused control (Remove on
 * a component, a closed tab, a tile whose asset opened): the browser would drop it to the page, and the next Tab would
 * start from the top. A control focused with a pointer is left alone, and so is one that let its focus go itself.
 */
export function keepKeyboardFocus(root: Document): () => void {
  let byKeyboard = false;
  let lastInputWasKey = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
  };
  const onPointerDown = () => {
    lastInputWasKey = false;
    byKeyboard = false;
    stop();
  };
  const onFocusIn = () => {
    byKeyboard = lastInputWasKey;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    lastInputWasKey = true;
    const origin = root.activeElement;
    // The press that moves focus off a clicked control arrives before the focus does.
    if (!byKeyboard || !(origin instanceof HTMLElement) || origin === root.body) return;
    if (!acts(event, origin)) return;
    stop();
    const ancestors: Element[] = [];
    for (let parent = origin.parentElement; parent; parent = parent.parentElement) ancestors.push(parent);
    const order = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => !origin.contains(element) || element === origin);
    const watch: Watch = { origin, ancestors, order, index: order.indexOf(origin) };
    const until = Date.now() + WATCH_MS;
    timer = setInterval(() => {
      const active = root.activeElement;
      if (Date.now() > until) return stop();
      // Still there while its action runs, or a dialog that hands focus back when it closes.
      if (active && active !== root.body && shown(active) && (active === origin || active.closest('[role="dialog"], [role="alertdialog"]'))) return;
      if (active && active !== root.body && shown(active)) return stop();
      if (shown(origin)) return stop();
      const next = successor(watch, root);
      if (!next) return;
      stop();
      next.focus();
      byKeyboard = true;
    }, WATCH_INTERVAL_MS);
  };
  root.addEventListener("pointerdown", onPointerDown, true);
  root.addEventListener("focusin", onFocusIn, true);
  root.addEventListener("keydown", onKeyDown, true);
  return () => {
    stop();
    root.removeEventListener("pointerdown", onPointerDown, true);
    root.removeEventListener("focusin", onFocusIn, true);
    root.removeEventListener("keydown", onKeyDown, true);
  };
}

import { doubleTapWindowMs, holdDelayMs, keepsNativeEditing } from "@haptic/editor-kit";

/** How far a finger may move and still tap, and how far apart two taps may be: the game's own Double Tap (`gestures.ts` in `@haptic/input`). */
const TAP_MOVE_PX = 8;
const TAP_GAP_PX = 32;
/** How long the second tap's `click` may take; without one (a game that prevents it), Play stops then. */
const CLICK_WAIT_MS = 250;

/**
 * Calls `stop` on a double tap on the Play screen, for a Play whose toolbar is hidden: a touch device has no Escape.
 * Two taps of one finger, alone on the screen, at one place within the Double-Tap Time. The game gets the taps too.
 * Only the screen itself counts, `root` or the game's canvas in it, not a control or a panel over the game, and a tap
 * while a text field of the game is edited stays with it, as Escape does (`escapeStopsPlay`).
 *
 * `stop` waits for the second tap's `click`, as the Stop button does: a finger's mouse events and click come after it
 * lifts, and once Play is gone they would press the editor underneath.
 */
export function attachDoubleTapStop(root: HTMLElement, stop: () => void): () => void {
  let press: { id: number; x: number; y: number; at: number } | null = null;
  let last: { x: number; y: number; at: number } | null = null;
  let stopping = 0;
  const forget = () => { press = null; last = null; };
  const finish = () => {
    window.clearTimeout(stopping);
    stopping = 0;
    stop();
  };
  const down = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || stopping) return;
    const onScreen = event.target === root || event.target instanceof HTMLCanvasElement;
    if (!event.isPrimary || !onScreen) forget();
    else press = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp };
  };
  const move = (event: PointerEvent) => {
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_MOVE_PX) forget();
  };
  const up = (event: PointerEvent) => {
    if (press?.id !== event.pointerId) return;
    const { x, y, at } = press;
    press = null;
    if (event.timeStamp - at >= holdDelayMs() || Math.hypot(event.clientX - x, event.clientY - y) > TAP_MOVE_PX) return forget();
    const second = last && event.timeStamp - last.at <= doubleTapWindowMs() && Math.hypot(x - last.x, y - last.y) <= TAP_GAP_PX;
    last = second ? null : { x, y, at: event.timeStamp };
    if (second && !keepsNativeEditing(document.activeElement)) stopping = window.setTimeout(finish, CLICK_WAIT_MS);
  };
  const clicked = (event: Event) => {
    if (!stopping) return;
    event.preventDefault();
    event.stopPropagation();
    finish();
  };
  const listening = new AbortController();
  // Before the game's own handlers, which may take the pointer.
  const options = { capture: true, signal: listening.signal } as const;
  root.addEventListener("pointerdown", down, options);
  root.addEventListener("pointermove", move, options);
  root.addEventListener("pointerup", up, options);
  root.addEventListener("pointercancel", forget, options);
  root.addEventListener("click", clicked, options);
  return () => {
    listening.abort();
    window.clearTimeout(stopping);
  };
}

import { doubleTapWindowMs, holdDelayMs } from "@haptic/editor-kit";

/** How far a finger may move and still tap, and how far apart two taps may be: the game's own Double Tap (`gestures.ts` in `@haptic/input`). */
const TAP_MOVE_PX = 8;
const TAP_GAP_PX = 32;

/**
 * Calls `stop` on a double tap on the Play screen, for a Play whose toolbar is hidden: a touch device has no Escape.
 * Two taps of one finger, alone on the screen, at one place within the Double-Tap Time. The game gets the taps too.
 * Only the screen itself counts, `root` or the game's canvas in it, not a control or a panel over the game.
 */
export function attachDoubleTapStop(root: HTMLElement, stop: () => void): () => void {
  let press: { id: number; x: number; y: number; at: number } | null = null;
  let last: { x: number; y: number; at: number } | null = null;
  const forget = () => { press = null; last = null; };
  const down = (event: PointerEvent) => {
    if (event.pointerType !== "touch") return;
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
    if (second) stop();
  };
  const listening = new AbortController();
  // Before the game's own handlers, which may take the pointer.
  const options = { capture: true, signal: listening.signal } as const;
  root.addEventListener("pointerdown", down, options);
  root.addEventListener("pointermove", move, options);
  root.addEventListener("pointerup", up, options);
  root.addEventListener("pointercancel", forget, options);
  return () => listening.abort();
}

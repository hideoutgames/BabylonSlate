import { DEFAULT_INPUT_MODE, inputModeReachesScene, type InputMode } from "@haptic/core";

export interface PlayMouseLock {
  /** The browser has the mouse locked to the game view. */
  locked(): boolean;
  /** Locked, or asked for and not yet answered: the browser takes the pointer's capture away as it locks. */
  engaged(): boolean;
  /** `setMouseLock`: the game wants the lock (an Input Axis reads the mouse, or Set Mouse Lock); `ask` for it without a press. */
  setAllowed(allowed: boolean, ask?: boolean): void;
  setCursorVisible(visible: boolean): void;
  setInputMode(mode: InputMode): void;
  /** A mouse press on the game view, which no Scene Layer control took: the gesture a lock needs. */
  press(): void;
  /** Whether the view takes game input may have changed (a pause, Simulation Edit, the free camera). */
  sync(): void;
  dispose(): void;
}

/**
 * Locks the mouse to the game view (Pointer Lock) while the game looks around with it. The lock is wanted while the game
 * allows it (`setAllowed`), the cursor is hidden, the input mode reaches the Scene and the view takes game input
 * (`takesInput`). A browser locks only from a gesture, so a press asks, and a refused or released lock is asked for again
 * at the next one.
 *
 * It lets go when it is no longer wanted, when the view or the page loses focus or is hidden, and on dispose; the
 * browser lets go on Escape. A lock the game itself gave up (Show Cursor, Layers Only, Set Mouse Lock) comes back when
 * the game wants it again, where the browser allows that without a press; one the player or the host ended waits for one.
 * A script that asks for the lock (Set Mouse Lock) gets it the same way: just after a press or a key, which count as a
 * gesture for a moment, or else at the next press.
 */
export function createPlayMouseLock({ canvas, takesInput, onLocked }: {
  canvas: HTMLCanvasElement;
  takesInput: () => boolean;
  /** The lock began: the mouse no longer points at anything. */
  onLocked: () => void;
}): PlayMouseLock {
  let allowed = false;
  let cursorVisible = false;
  let inputMode: InputMode = DEFAULT_INPUT_MODE;
  let disposed = false;
  let pending = false;
  /** The view was left while the browser had not answered yet: let go as it does. */
  let abandoned = false;
  /** The game may lock without a press: it gave up a lock it held, or a script asked for one. */
  let unprompted = false;
  let wasLocked = false;

  // Read each time: a canvas outside a document (an offscreen or stub canvas) has none.
  const page = () => canvas.ownerDocument as Document | null | undefined;
  const locked = () => page()?.pointerLockElement === canvas;
  const wanted = () => !disposed && allowed && !cursorVisible && inputModeReachesScene(inputMode) && takesInput();
  const exit = () => { if (locked()) page()?.exitPointerLock?.(); };

  const events = page();
  const view = events?.defaultView;
  const detachAnswers = () => {
    events?.removeEventListener?.("pointerlockchange", settle);
    events?.removeEventListener?.("pointerlockerror", settle);
  };
  const settle = () => {
    pending = false;
    const now = locked();
    if (now && (abandoned || !wanted())) exit();
    else if (now && !wasLocked) onLocked();
    abandoned = false;
    wasLocked = now;
    if (disposed && !now) detachAnswers();
  };
  const request = () => {
    if (pending || locked() || typeof canvas.requestPointerLock !== "function") return;
    pending = true;
    abandoned = false;
    unprompted = false;
    try {
      // Older browsers answer with the events alone.
      const answer = canvas.requestPointerLock() as Promise<void> | undefined;
      answer?.then(settle, settle);
    } catch { pending = false; }
  };
  /** The player or the host left the view: nothing locks again until the next press. */
  const leave = () => {
    unprompted = false;
    abandoned = pending;
    exit();
  };
  /** The game's own reasons changed. */
  const follow = () => {
    if (wanted()) {
      if (unprompted && page()?.activeElement === canvas) request();
      return;
    }
    if (locked() || (pending && !abandoned)) unprompted = true;
    exit();
  };

  const onHidden = () => { if (page()?.hidden) leave(); };
  events?.addEventListener?.("pointerlockchange", settle);
  events?.addEventListener?.("pointerlockerror", settle);
  events?.addEventListener?.("visibilitychange", onHidden);
  view?.addEventListener?.("blur", leave);
  canvas.addEventListener?.("blur", leave);

  return {
    locked,
    engaged: () => pending || locked(),
    setAllowed: (next, ask) => { allowed = next; if (ask) unprompted = true; follow(); },
    setCursorVisible: (visible) => { cursorVisible = visible; follow(); },
    setInputMode: (mode) => { inputMode = mode; follow(); },
    press: () => { if (wanted()) request(); },
    sync: () => { if (!takesInput()) leave(); },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      leave();
      // An unanswered request may still lock: its answer lets go first (`settle`).
      if (!pending && !locked()) detachAnswers();
      events?.removeEventListener?.("visibilitychange", onHidden);
      view?.removeEventListener?.("blur", leave);
      canvas.removeEventListener?.("blur", leave);
    },
  };
}

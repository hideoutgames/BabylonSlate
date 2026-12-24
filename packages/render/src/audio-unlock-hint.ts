/**
 * What Play, Simulate and Preview Build say over the game while its sounds wait for the browser, or null when none do.
 * An exported game never says it: how a game announces its sound is its author's.
 */
export function audioUnlockHint(stats: { queued: number; unlocked: boolean }): string | null {
  if (stats.queued === 0 || stats.unlocked) return null;
  return globalThis.matchMedia?.("(pointer: coarse)").matches ? "Tap for Sound" : "Click or Press a Key for Sound";
}

type ListenerTarget = Pick<EventTarget, "addEventListener" | "removeEventListener">;

/**
 * Browsers start audio only inside a user activation: a key press (not Escape) or a pointer or touch on the page
 * (pointerdown and touchstart for a mouse; pointerup and touchend for a finger). Gamepad input is not an activation,
 * so a game played with a gamepad alone starts its audio at the first key, click or tap. Each such event calls
 * `unlock` (it also restarts sounds the browser refused since); pointers count on the game's `pointer` target only,
 * keys anywhere on the page's `keys` target, as the game reads them. A refused unlock is reported once through
 * `onFailure`, and again only after one succeeded, so a game played on the keyboard does not report every key.
 * A canvas outside a page has no window: its `keys` is null and only pointers count.
 */
export function unlockAudioOnUserActivation(
  unlock: () => Promise<void>,
  targets: { pointer: ListenerTarget; keys: ListenerTarget | null; onFailure?: (error: unknown) => void },
): () => void {
  let reported = false;
  const attempt = () => {
    let pending: Promise<void>;
    try { pending = unlock(); } catch (error) { pending = Promise.reject(error); }
    pending.then(() => { reported = false; }, (error: unknown) => {
      if (reported) return;
      reported = true;
      targets.onFailure?.(error);
    });
  };
  const onKey = (event: Event) => {
    const key = event as KeyboardEvent;
    if (key.repeat || key.key === "Escape") return;
    attempt();
  };
  const pointerEvents = ["pointerdown", "pointerup", "touchstart", "touchend"] as const;
  for (const type of pointerEvents) targets.pointer.addEventListener(type, attempt);
  targets.keys?.addEventListener("keydown", onKey);
  return () => {
    for (const type of pointerEvents) targets.pointer.removeEventListener(type, attempt);
    targets.keys?.removeEventListener("keydown", onKey);
  };
}

/**
 * Calls `ended` when a pressed pointer is over, however its release shows: lifted, cancelled or stripped of its capture
 * wherever on the page that lands, or lost by the page (a system gesture, an alert, another app), which shows as a
 * blurred window, a hidden page, the pointer moving with nothing pressed, a new first pointer of its kind (the only one
 * of it) or a touch that leaves no finger on the page. `ended` runs in the capture phase, before the page's own
 * listeners, and may run again for the same pointer until the returned function stops watching.
 */
export function watchPointerRelease(
  { pointerId, pointerType }: Pick<PointerEvent, "pointerId" | "pointerType">,
  ended: (event: Event) => void,
): () => void {
  const ownEnd = (event: PointerEvent) => {
    if (event.pointerId === pointerId) ended(event);
  };
  const moved = (event: PointerEvent) => {
    if (event.pointerId === pointerId && event.buttons === 0) ended(event);
  };
  const pressed = (event: PointerEvent) => {
    if (event.isPrimary && event.pointerType === pointerType) ended(event);
  };
  const touchEnded = (event: TouchEvent) => {
    if (pointerType === "touch" && event.touches.length === 0) ended(event);
  };
  const hidden = (event: Event) => {
    if (document.hidden) ended(event);
  };
  const ends = ["pointerup", "pointercancel", "lostpointercapture"] as const;
  const touchEnds = ["touchend", "touchcancel"] as const;
  for (const type of ends) window.addEventListener(type, ownEnd, true);
  for (const type of touchEnds) window.addEventListener(type, touchEnded, true);
  window.addEventListener("pointermove", moved, true);
  window.addEventListener("pointerdown", pressed, true);
  window.addEventListener("blur", ended);
  document.addEventListener("visibilitychange", hidden);
  return () => {
    for (const type of ends) window.removeEventListener(type, ownEnd, true);
    for (const type of touchEnds) window.removeEventListener(type, touchEnded, true);
    window.removeEventListener("pointermove", moved, true);
    window.removeEventListener("pointerdown", pressed, true);
    window.removeEventListener("blur", ended);
    document.removeEventListener("visibilitychange", hidden);
  };
}

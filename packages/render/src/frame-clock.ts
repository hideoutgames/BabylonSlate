/**
 * How long after the animation frame's time a reading may still use it. A render function runs within its frame, well
 * inside this; one called from a task long after the last frame reads the time it runs at instead.
 */
const FRAME_TIME_STALE_MS = 100;

/**
 * The current animation frame's time, in milliseconds on `performance`'s timeline: the time the browser stamps the
 * frame with (`document.timeline.currentTime`, the `requestAnimationFrame` timestamp), the same for every callback of
 * the frame and spaced by the display's refresh. `performance.now()` read inside a callback also counts whatever ran
 * before it in the frame, so steps that pace motion or frames (the frame cap, spring-arm lag, camera blends, snapshot
 * interpolation) read this instead. Without a document (Node, workers) or outside a frame, it is `performance.now()`.
 */
export function frameClockMs(): number {
  const now = performance.now();
  const time = typeof document !== "undefined" ? document.timeline?.currentTime : undefined;
  return typeof time === "number" && time <= now && now - time < FRAME_TIME_STALE_MS ? time : now;
}

/** {@link frameClockMs} on the shared epoch clock (`performance.timeOrigin` plus it), which snapshot pose times use. */
export function frameEpochMs(): number {
  return performance.timeOrigin + frameClockMs();
}

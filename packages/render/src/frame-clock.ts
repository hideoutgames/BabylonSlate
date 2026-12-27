/**
 * How long after the animation frame's time a reading may still use it. A render function runs within its frame, well
 * inside this; one called from a task long after the last frame reads the time it runs at instead.
 */
const FRAME_TIME_STALE_MS = 100;

/** The animation frame a task runs for (`runAtFrameTime`), while it runs. */
let taskFrameTime: number | null = null;

/**
 * Runs `callback`, given `time`, as part of the animation frame stamped with it, from a task posted by it (`engine-frame-phase.ts`): the
 * readings below give that frame's time in it, however late the page's other tasks let it run: a late frame that read
 * the time it runs at would put the next one, whose own time is older, before it, and that frame would not be due. A
 * page's own timeline cannot be asked there, as WebKit moves it on once the animation frame's callbacks have run.
 */
export function runAtFrameTime(time: number, callback: FrameRequestCallback): void {
  const previous = taskFrameTime;
  taskFrameTime = time;
  try { callback(time); } finally { taskFrameTime = previous; }
}

/**
 * The current animation frame's time, in milliseconds on `performance`'s timeline: the time the browser stamps the
 * frame with (`document.timeline.currentTime`, the `requestAnimationFrame` timestamp), the same for every callback of
 * the frame and spaced by the display's refresh. `performance.now()` read inside a callback also counts whatever ran
 * before it in the frame, so steps that pace motion or frames (the frame cap, spring-arm lag, camera blends, snapshot
 * interpolation) read this instead. Without a document (Node, workers) or outside a frame, it is `performance.now()`.
 */
export function frameClockMs(): number {
  const now = performance.now();
  return now - frameWorkMs(now);
}

/**
 * How far into its animation frame a reading at `now` (`performance.now()`) is: the work the frame ran before it. Zero
 * without a document or outside a frame. A clock on another timeline subtracts it to read the frame's own time.
 */
export function frameWorkMs(now: number = performance.now()): number {
  if (taskFrameTime !== null) return Math.max(0, now - taskFrameTime);
  const time = typeof document !== "undefined" ? document.timeline?.currentTime : undefined;
  return typeof time === "number" && time <= now && now - time < FRAME_TIME_STALE_MS ? now - time : 0;
}

/** {@link frameClockMs} on the shared epoch clock (`performance.timeOrigin` plus it), which snapshot pose times use. */
export function frameEpochMs(): number {
  return performance.timeOrigin + frameClockMs();
}

/** Slack for a due time that lands on a frame boundary to within rounding: that frame is due, never the next. */
const TICK_INTERVAL_EPSILON_SECONDS = 1e-9;

/**
 * The schedule of one Tick Interval, in seconds of game time (the Event Tick's own delta, so time dilation stretches
 * it and a game pause holds it). Lives on the object that ticks: `Actor` for Actor Defaults, a Code instance for a
 * Code class that is not an Actor.
 */
export interface TickIntervalSchedule {
  /** Game seconds since the last Event Tick (or since the schedule started): the next Event Tick's Delta Seconds. */
  tickIntervalElapsed: number;
  /** Game seconds until the next Event Tick is due; at or below 0 it is due. */
  tickIntervalRemaining: number;
  /** The interval the schedule runs for; 0 while none runs (Tick Interval 0 ticks every frame). */
  tickIntervalScheduled: number;
}

/**
 * Where in its interval an actor's first Event Tick falls, from its spawn order: the base-2 radical inverse (0, 1/2,
 * 1/4, 3/4, 1/8, …), so actors of one Class spread evenly over the interval, any power of two of them exactly, and an
 * actor keeps its phase when others are destroyed. Deterministic and independent of the frame rate.
 */
export function tickIntervalPhase(spawnOrder: number): number {
  let bits = Math.max(0, Math.floor(spawnOrder)) >>> 0;
  bits = ((bits & 0x55555555) << 1) | ((bits >>> 1) & 0x55555555);
  bits = ((bits & 0x33333333) << 2) | ((bits >>> 2) & 0x33333333);
  bits = ((bits & 0x0f0f0f0f) << 4) | ((bits >>> 4) & 0x0f0f0f0f);
  bits = ((bits & 0x00ff00ff) << 8) | ((bits >>> 8) & 0x00ff00ff);
  bits = ((bits << 16) | (bits >>> 16)) >>> 0;
  return bits / 4294967296;
}

/**
 * One frame of a Tick Interval schedule: adds the frame's game `deltaSeconds` and returns the Event Tick's Delta
 * Seconds (the game time since the last one) on the first frame at or past the interval, else -1. Due times keep
 * their phase (a frame that overshoots one does not delay the next), and a frame that spans several intervals runs
 * Event Tick once. The first Event Tick comes `interval × (1 − phase)` after the schedule starts; a changed interval
 * applies at once, keeping the current wait unless the new interval is shorter.
 */
export function advanceTickInterval(schedule: TickIntervalSchedule, interval: number, phase: number, deltaSeconds: number): number {
  if (schedule.tickIntervalScheduled !== interval) {
    if (schedule.tickIntervalScheduled > 0) {
      schedule.tickIntervalRemaining = Math.min(schedule.tickIntervalRemaining, interval);
    } else {
      schedule.tickIntervalRemaining = interval * (1 - phase);
      schedule.tickIntervalElapsed = 0;
    }
    schedule.tickIntervalScheduled = interval;
  }
  const delta = deltaSeconds > 0 ? deltaSeconds : 0;
  schedule.tickIntervalElapsed += delta;
  let remaining = schedule.tickIntervalRemaining - delta;
  if (remaining > TICK_INTERVAL_EPSILON_SECONDS) {
    schedule.tickIntervalRemaining = remaining;
    return -1;
  }
  // The next due time after this frame, on the same phase; whole intervals this frame passed are dropped.
  remaining += (Math.floor((TICK_INTERVAL_EPSILON_SECONDS - remaining) / interval) + 1) * interval;
  schedule.tickIntervalRemaining = remaining;
  const elapsed = schedule.tickIntervalElapsed;
  schedule.tickIntervalElapsed = 0;
  return elapsed;
}

/** Stop a schedule (Tick Interval 0): a later interval starts afresh from its phase. */
export function clearTickInterval(schedule: TickIntervalSchedule): void {
  schedule.tickIntervalScheduled = 0;
  schedule.tickIntervalElapsed = 0;
}

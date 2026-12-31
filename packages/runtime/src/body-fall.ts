import { UNITS_PER_METRE } from "@haptic/core";

/** Slower than this up or down (5 cm a second), a body is at rest: less is the jitter of one that stands on something. */
const REST_SPEED = 0.05 * UNITS_PER_METRE;
/** How long, in simulated seconds, a body is that slow before it counts as at rest: longer than the top of a jump. */
const REST_SECONDS = 0.25;
/** How far below its lowest point (1 cm) a body comes for the point to count as a new one. */
const LOWER_STEP = 0.01 * UNITS_PER_METRE;
/** The shortest time, in simulated seconds, without a new lowest point after which a body is not coming down. */
const MIN_ARC_SECONDS = 0.5;

/**
 * What a body's height says of its fall, kept while its actor carries out a Move to and moved on once a tick. It is read
 * from poses, since a speed reads zero as a drop begins and not zero for a body a script holds in place, and counts
 * simulated time alone, so a slowed or frozen game waits with the body.
 */
export interface BodyFall {
  /** The World tick that moved it on last. */
  tick: number;
  /** World height in the last tick that advanced time. */
  y: number;
  /** Seconds at rest since the first tick that was; null while the body moves up or down. */
  rest: number | null;
  /** The lowest point (the furthest along the pull) since the body last stood or rested, and the highest since that one. */
  low: number;
  high: number;
  /** Seconds since `low`. */
  since: number;
  /** Something pulls the body, and it is on its way down or on an arc that comes down again. */
  falling: boolean;
}

/** A record that has seen one height: falling until ticks show otherwise. */
export function startBodyFall(y: number, tick: number): BodyFall {
  return { tick, y, rest: null, low: y, high: y, since: 0, falling: true };
}

/**
 * Moves `fall` on by a tick of `seconds` that brought the body to height `y`, `pull` being gravity along Y on it (units
 * per second squared; negative is down) and `reach` the height an arc may rise to at least. The body is no longer
 * falling once either holds:
 * - It is at rest: it rests on something, is held up or floats.
 * - It reached no new lowest point for longer than the longest free arc it can be on, up to `reach` or as high as it
 *   went, and at least `MIN_ARC_SECONDS`: it bobs or is pushed about.
 * `stands` says it is on the ground, where no arc has begun.
 */
export function moveBodyFall(fall: BodyFall, y: number, seconds: number, pull: number, reach: number, stands: boolean): void {
  if (!(seconds > 0)) return;
  const strength = Math.abs(pull);
  // A free body's speed changes by `strength * REST_SECONDS` meanwhile, so under a quarter of that no arc has a top this slow
  // for this long, however weak the pull and however long the ticks.
  const slow = strength > 0 ? Math.min(REST_SPEED, (strength * REST_SECONDS) / 4) : REST_SPEED;
  fall.rest = Math.abs(y - fall.y) >= slow * seconds ? null : fall.rest === null ? 0 : fall.rest + seconds;
  fall.y = y;
  const rests = fall.rest !== null && fall.rest >= REST_SECONDS - 1e-9;
  const down = Math.sign(pull);
  // Ticks see the arc begin and end up to one tick late: its time is over once it was over a tick ago.
  const waited = fall.since;
  fall.since += seconds;
  if (rests || stands || (y - fall.low) * down >= LOWER_STEP) {
    fall.low = fall.high = y;
    fall.since = 0;
    fall.falling = down !== 0 && !rests;
    return;
  }
  if ((y - fall.high) * down < 0) fall.high = y;
  // To its start and the step below it, which makes the new lowest point.
  const arc = 2 * Math.sqrt((2 * (Math.max(reach, Math.abs(fall.high - fall.low)) + LOWER_STEP)) / strength);
  fall.falling = down !== 0 && waited <= Math.max(MIN_ARC_SECONDS, arc);
}

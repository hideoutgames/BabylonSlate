/**
 * The host side of the per-frame game logic: the page sends the game one frame signal per presented frame, with at
 * most one in flight, and the worker answers each with `frameDone` after that frame's commands and pose.
 *
 * - {@link FrameDeltaSmoother} turns the signals' frame times into Delta Seconds: whole refresh intervals.
 * - {@link FrameCredit} keeps one signal outstanding and restores the credit when an answer never comes.
 * - {@link HostFrameDriver} combines them for a render loop (`GameFrameSource`), for a worker or an in-process runtime.
 *
 * Everything here is allocation-free per frame.
 */
import type { BridgeHostMessage } from "./channels";

/**
 * When an Engine runs its frame within the browser's: in the animation frame, or in a task right after the browser's
 * rendering update (`engine-frame-phase.ts` in `@haptic/render`).
 */
export type FramePhase = "animationFrame" | "afterUpdate";

/** The phase of an Engine a game plays on. */
export const PLAY_FRAME_PHASE: FramePhase = "afterUpdate";

/**
 * How a playing Engine under a frame cap of two or more refresh intervals waits for its next frame: on a timer, asking
 * for one animation frame just before it, or by asking for every animation frame and sitting out those in between.
 */
export type FramePacing = "timer" | "everyFrame";

/** The pacing of an Engine a game plays on. */
export const PLAY_FRAME_PACING: FramePacing = "timer";

/** A delta within this fraction of a whole number of refresh intervals is that many intervals exactly. */
const SNAP_TOLERANCE = 0.15;
/** Frames the refresh interval is measured over, at most. */
const ESTIMATE_FRAMES = 240;
/** Real time the measurement spans, at most: long enough to tell 59.94 Hz from 60 Hz through 1 ms timer steps. */
const ESTIMATE_WINDOW_MS = 4000;
/** Frames measured before the first estimate. */
const MIN_ESTIMATE_FRAMES = 4;
/** Deltas spanning more intervals than this (a stall) are passed on but not measured. */
const MAX_MEASURED_UNITS = 4;
/** Frames in a row that fit no whole interval before the display is measured again (its refresh rate changed). */
const RESEED_MISSES = 8;
/** How close to a common refresh rate the mean of frames counted by the caller (`observe`) is taken as it: their times may be many milliseconds off. */
const OBSERVED_KNOWN_TOLERANCE = 1e-2;
/** Real time `observe` measures before it moves the interval: by then errors of 10 ms are a hundredth of it. */
const OBSERVED_MIN_MS = 1000;
/** How far timestamps may be from the true refresh times, in milliseconds: WebKit's timers outside cross-origin isolation. */
const TIMESTAMP_QUANTUM_MS = 1.5;
/** The closest a measured interval must come to a common refresh rate, relatively, to be taken as it in any case. */
const MIN_RELATIVE_TOLERANCE = 1e-4;
/** Common display refresh rates: a measured interval this close to one of them is taken as it, exactly. */
const KNOWN_REFRESH_INTERVALS_MS = [
  23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 72, 75, 85, 90, 96, 100, 119.88, 120, 144, 165, 180, 240,
].map((hz) => 1000 / hz);

function nearestKnownInterval(intervalMs: number): number {
  let best = KNOWN_REFRESH_INTERVALS_MS[0]!;
  for (const known of KNOWN_REFRESH_INTERVALS_MS) if (Math.abs(known - intervalMs) < Math.abs(best - intervalMs)) best = known;
  return best;
}

/**
 * Delta Seconds from frame times, as Godot smooths them: it measures the display's refresh interval and passes on a
 * delta within ±15% of n intervals as exactly n intervals, carrying the difference (the residual) into the next frame,
 * so summed output stays within 15% of an interval of real time. A steady display at 59.94, 60, 90, 120 or 144 Hz then
 * gives the same delta every frame, even when the timestamps are coarsened to whole milliseconds (WebKit's timers
 * outside cross-origin isolation): those errors cancel in the residual instead of reaching the game. A delta that fits
 * no whole number of intervals (a stall, a frame missed by part of an interval) is passed on with the residual; eight in
 * a row mean the refresh rate changed, and it is measured again.
 */
export class FrameDeltaSmoother {
  private readonly raw = new Float64Array(ESTIMATE_FRAMES);
  private readonly units = new Float64Array(ESTIMATE_FRAMES);
  private head = 0;
  private count = 0;
  private sumRaw = 0;
  private sumUnits = 0;
  private interval = 0;
  private residual = 0;
  private misses = 0;

  /**
   * The measured refresh interval in milliseconds; 0 while it is being measured. A display that slows to a whole
   * multiple of it (ProMotion 120 to 60 Hz, Low Power Mode halving the frame rate) keeps it, as frames of that many
   * intervals; only a faster or unrelated rate is measured again.
   */
  get intervalMs(): number {
    return this.interval;
  }

  /** Real time passed on minus real time measured so far, in milliseconds: within 15% of an interval. */
  get residualMs(): number {
    return this.residual;
  }

  /** Forget the residual (time that will never be shown: a pause, a hidden page). The measured interval stays. */
  reset(): void {
    this.residual = 0;
    this.misses = 0;
  }

  /** The smoothed delta, in milliseconds, for a frame `deltaMs` after the previous one. Allocates nothing. */
  next(deltaMs: number): number {
    if (!(deltaMs > 0) || !Number.isFinite(deltaMs)) return 0;
    const interval = this.interval;
    if (interval <= 0) {
      this.measure(deltaMs, 1);
      this.estimate();
      return deltaMs;
    }
    const carried = deltaMs + this.residual;
    const units = Math.round(carried / interval);
    if (units >= 1 && Math.abs(carried - units * interval) <= SNAP_TOLERANCE * interval) {
      this.misses = 0;
      const smoothed = units * interval;
      this.residual = carried - smoothed;
      if (units <= MAX_MEASURED_UNITS) this.measure(deltaMs, units);
      this.estimate();
      return smoothed;
    }
    this.residual = 0;
    if (++this.misses >= RESEED_MISSES) this.forgetInterval();
    return carried > 0 ? carried : 0;
  }

  /**
   * A frame `deltaMs` after the previous one that the caller knows to span `units` refresh intervals, however far off its
   * time is (WebKit stamps an animation frame with when it runs, up to half an interval late): it joins the measurement,
   * whose mean evens those errors out. Needs an interval already; changes no residual.
   */
  observe(deltaMs: number, units: number): void {
    if (this.interval <= 0 || !(deltaMs > 0) || units > MAX_MEASURED_UNITS) return;
    this.measure(deltaMs, units);
    if (this.sumRaw < OBSERVED_MIN_MS) return;
    const measured = this.sumRaw / this.sumUnits, known = nearestKnownInterval(measured);
    if (Math.abs(this.interval - measured) <= OBSERVED_KNOWN_TOLERANCE * measured && this.interval === nearestKnownInterval(this.interval)) return;
    this.interval = Math.abs(measured - known) <= OBSERVED_KNOWN_TOLERANCE * known ? known : measured;
  }

  private measure(deltaMs: number, units: number): void {
    if (this.count === ESTIMATE_FRAMES) this.evictOldest();
    const index = (this.head + this.count) % ESTIMATE_FRAMES;
    this.raw[index] = deltaMs;
    this.units[index] = units;
    this.count++;
    this.sumRaw += deltaMs;
    this.sumUnits += units;
    while (this.count > MIN_ESTIMATE_FRAMES && this.sumRaw - this.raw[this.head]! >= ESTIMATE_WINDOW_MS) this.evictOldest();
    // Running sums drift by rounding over a long session: add them up again once per lap of the ring.
    if (index === 0) {
      let raw = 0;
      let units = 0;
      for (let i = 0; i < this.count; i++) {
        const at = (this.head + i) % ESTIMATE_FRAMES;
        raw += this.raw[at]!;
        units += this.units[at]!;
      }
      this.sumRaw = raw;
      this.sumUnits = units;
    }
  }

  private evictOldest(): void {
    this.sumRaw -= this.raw[this.head]!;
    this.sumUnits -= this.units[this.head]!;
    this.head = (this.head + 1) % ESTIMATE_FRAMES;
    this.count--;
  }

  /**
   * The interval is the measured deltas' sum over the intervals they span. It is taken as a common refresh rate when
   * within what the measurement can tell (the timestamp quantum over the measured time); otherwise it moves only when
   * the measurement leaves that band, so the output stays constant while the display does.
   */
  private estimate(): void {
    if (this.count < MIN_ESTIMATE_FRAMES || this.sumUnits <= 0) return;
    const measured = this.sumRaw / this.sumUnits;
    const tolerance = Math.max(MIN_RELATIVE_TOLERANCE, TIMESTAMP_QUANTUM_MS / this.sumRaw);
    const known = nearestKnownInterval(measured);
    if (Math.abs(measured - known) <= tolerance * known) {
      this.interval = known;
      return;
    }
    if (this.interval <= 0 || Math.abs(measured - this.interval) > tolerance * this.interval) this.interval = measured;
  }

  /** Measures the display anew: it no longer has the measured interval. */
  forgetInterval(): void {
    this.interval = 0;
    this.forgetFrames();
  }

  /** Drops the measured frames and keeps the interval, for `observe` to correct from frames of its own. */
  forgetFrames(): void {
    this.residual = 0;
    this.misses = 0;
    this.head = 0;
    this.count = 0;
    this.sumRaw = 0;
    this.sumUnits = 0;
  }
}

/** How long a frame signal may stay unanswered before the host reports it and sends the next one. */
export const FRAME_WATCHDOG_MS = 250;

/**
 * The host's one frame signal in flight. A cadence tick that finds the credit taken is remembered as missed: its frame
 * is sent from the answer that frees the credit. A signal unanswered for {@link FRAME_WATCHDOG_MS} gives the credit
 * back, so a lost answer cannot stop the game.
 */
export class FrameCredit {
  private serial = 0;
  private sentAt = 0;

  /** Whether a signal is outstanding. */
  get busy(): boolean {
    return this.serial !== 0;
  }

  /** The outstanding signal's serial; 0 when none. */
  get outstanding(): number {
    return this.serial;
  }

  /** Take the credit for signal `serial`, sent at `nowMs`; false (nothing changes) while another is outstanding. */
  take(serial: number, nowMs: number): boolean {
    if (this.serial !== 0) return false;
    this.serial = serial;
    this.sentAt = nowMs;
    return true;
  }

  /** An answer: true when it answers the outstanding signal, whose credit returns; an older signal's answer is stale. */
  answer(serial: number): boolean {
    if (serial === 0 || serial !== this.serial) return false;
    this.serial = 0;
    return true;
  }

  /** How long the outstanding signal has waited at `nowMs`. */
  waited(nowMs: number): number {
    return this.serial === 0 ? 0 : nowMs - this.sentAt;
  }

  /** At `nowMs`, restore the credit of a signal unanswered for the watchdog time; returns how long it waited, else 0. */
  expire(nowMs: number): number {
    if (this.serial === 0) return 0;
    const waited = nowMs - this.sentAt;
    if (waited < FRAME_WATCHDOG_MS) return 0;
    this.serial = 0;
    return waited;
  }

  clear(): void {
    this.serial = 0;
  }
}

/** One frame signal: the fields of the bridge's `frame` message. Reused by the driver; read it during `send` only. */
export interface FrameSignal {
  serial: number;
  /** The time the frame stands for, in epoch milliseconds (`performance.timeOrigin` plus the page's frame clock). */
  frameTimeMs: number;
  deltaSeconds: number;
  /** Input events captured since the previous signal, encoded; null when there were none. */
  input: ArrayBuffer | null;
}

/** Where a host's frame signals go: a game worker, or an in-process runtime that runs each one as it is sent. */
export interface HostFrameTarget {
  /** True for an in-process runtime: `send` has run the frame when it returns, so no answer is awaited. */
  readonly synchronous: boolean;
  send(signal: Readonly<FrameSignal>): void;
}

/** What a Play render loop drives each presented frame (`EngineHandle.attachGameFrames`). */
export interface GameFrameSource {
  /** A game-frame cadence tick at `nowMs` (the page's frame clock), before the frame samples its snapshot. */
  beforeSample(nowMs: number): void;
  /** The same tick, after the frame sampled its snapshot and before it draws. */
  afterSample(nowMs: number): void;
  /**
   * Whether the newest pose is the answer to the previous tick's signal (or this tick's, in-process), so the frame
   * shows it as it is, with no presentation delay or interpolation.
   */
  paired(): boolean;
  /** The next frame carries no elapsed time (the page was hidden). */
  resetClock(): void;
  /** True while frames go to another thread whose shared-memory poses may be read only up to the frames it answered. */
  readonly gatesSharedPoses: boolean;
}

export interface HostFrameDriverOptions {
  /**
   * Take the input captured for frame `serial`, encoded, or null when there is none. Events captured after this call
   * belong to the next frame, `serial + 1` (the input stamp).
   */
  takeInput(serial: number): ArrayBuffer | null;
  /** The page's clock (`performance.now`), read when an answer arrives between frames. */
  now?: () => number;
  /** `performance.timeOrigin`: frame times travel on the epoch clock poses are stamped with. */
  timeOrigin?: number;
  /** Signal `serial` went unanswered for `waitedMs` (at least {@link FRAME_WATCHDOG_MS}); its credit was restored. */
  onStall?(serial: number, waitedMs: number): void;
}

/**
 * The page's game-frame driver, shared by editor Play and the player. Each game-frame tick of the render loop sends one
 * frame signal with the input captured since the last one:
 *
 * - In-process (`synchronous` target), the signal runs the frame before the frame samples its snapshot, so the frame
 *   shows the logic it just ran.
 * - To a worker, the signal goes after the frame sampled, so frame k + 1 shows logic frame k. While a signal is
 *   outstanding, ticks send nothing; the answer to the last one then sends the missed tick's frame at once, so a worker
 *   that answers a little late loses no logic frame, and its pose is shown at the next tick. Ticks missed meanwhile fold
 *   their time into that frame's delta.
 *
 * Delta Seconds are the signal times' differences through a {@link FrameDeltaSmoother}; the first signal after
 * `resetClock`, a resume or an attach carries none.
 */
export class HostFrameDriver implements GameFrameSource {
  private target: HostFrameTarget | null = null;
  private readonly smoother = new FrameDeltaSmoother();
  private readonly credit = new FrameCredit();
  private readonly signal: FrameSignal = { serial: 0, frameTimeMs: 0, deltaSeconds: 0, input: null };
  private readonly options: HostFrameDriverOptions;
  private readonly now: () => number;
  private lastSerial = 0;
  /** Game-frame ticks so far, the tick the newest signal stands for and the tick of the newest answered one. */
  private ticks = 0;
  private sentTick = -1;
  private answeredTick = -1;
  /** A tick that found the credit taken, and its time; -1 when none waits. */
  private missedTick = -1;
  private missedAt = 0;
  /** The page time the previous signal stood for; NaN when the next carries no elapsed time. */
  private lastTimeMs = Number.NaN;
  private suspended = false;
  private busyTicks = 0;
  private answerMs = 0;

  /**
   * How the game keeps up, for diagnostics: game-frame ticks so far, those that found the game still on an earlier
   * frame, and how long it took to answer the last signal. The page never blocks on an answer: a late one leaves the
   * next frames showing an older pose.
   */
  get pace(): { ticks: number; busyTicks: number; answerMs: number } {
    return { ticks: this.ticks, busyTicks: this.busyTicks, answerMs: this.answerMs };
  }

  constructor(options: HostFrameDriverOptions) {
    this.options = options;
    this.now = options.now ?? (() => performance.now());
  }

  /** The serial of the newest signal sent; events captured now travel with the next one. */
  get serial(): number {
    return this.lastSerial;
  }

  /** The measured display refresh interval, in milliseconds (0 while measuring; see `FrameDeltaSmoother.intervalMs`). */
  get refreshIntervalMs(): number {
    return this.smoother.intervalMs;
  }

  get gatesSharedPoses(): boolean {
    return this.target !== null && !this.target.synchronous;
  }

  /** Send frames to `target` (null: send none). Starts a new timeline: the first frame carries no elapsed time. */
  attach(target: HostFrameTarget | null): void {
    this.target = target;
    this.credit.clear();
    this.sentTick = this.answeredTick = this.missedTick = -1;
    this.resetClock();
  }

  /** Stop sending frames (the app is in the background); resuming starts a new timeline. */
  setSuspended(suspended: boolean): void {
    if (suspended === this.suspended) return;
    this.suspended = suspended;
    this.missedTick = -1;
    if (!suspended) this.resetClock();
  }

  resetClock(): void {
    this.lastTimeMs = Number.NaN;
    this.smoother.reset();
  }

  beforeSample(nowMs: number): void {
    const target = this.target;
    if (!target || this.suspended) return;
    this.ticks++;
    if (target.synchronous) this.send(target, nowMs, this.ticks);
  }

  afterSample(nowMs: number): void {
    const target = this.target;
    if (!target || target.synchronous || this.suspended) return;
    // The answer is lost or the worker is stuck: say so, and go on with the next frame (unpaired until one answers).
    const waited = this.credit.expire(this.now());
    if (waited > 0) this.options.onStall?.(this.lastSerial, waited);
    if (this.credit.busy) {
      this.busyTicks++;
      this.missedTick = this.ticks;
      this.missedAt = nowMs;
      return;
    }
    this.missedTick = -1;
    this.send(target, nowMs, this.ticks);
  }

  /** The worker answered signal `serial`. When a tick wanted a frame meanwhile, that frame is sent now. */
  frameDone(serial: number): void {
    const waited = this.credit.waited(this.now());
    if (!this.credit.answer(serial)) return;
    this.answerMs = waited;
    this.answeredTick = this.sentTick;
    const target = this.target;
    if (this.missedTick > this.sentTick && target && !this.suspended) {
      const tick = this.missedTick;
      this.missedTick = -1;
      this.send(target, this.missedAt, tick);
    }
  }

  paired(): boolean {
    if (!this.target || this.answeredTick < 0) return false;
    if (this.target.synchronous) return this.answeredTick === this.ticks;
    return !this.credit.busy && this.answeredTick >= this.ticks - 1;
  }

  private send(target: HostFrameTarget, timeMs: number, tick: number): void {
    const serial = this.lastSerial = (this.lastSerial + 1) >>> 0 || 1;
    const elapsed = Number.isNaN(this.lastTimeMs) ? 0 : this.smoother.next(timeMs - this.lastTimeMs);
    this.lastTimeMs = timeMs;
    const signal = this.signal;
    signal.serial = serial;
    signal.frameTimeMs = (this.options.timeOrigin ?? performance.timeOrigin) + timeMs;
    signal.deltaSeconds = elapsed / 1000;
    signal.input = this.options.takeInput(serial);
    this.sentTick = tick;
    if (target.synchronous) this.answeredTick = tick;
    else this.credit.take(serial, this.now());
    try {
      target.send(signal);
    } finally {
      signal.input = null;
    }
  }
}

/**
 * A worker host's `frame` post: one envelope and transfer list reused for every signal (a post clones and detaches
 * before it returns), the input buffer transferred when there is one.
 */
export function createFrameSignalPoster(
  post: (message: BridgeHostMessage, transfer: Transferable[]) => void,
): (signal: Readonly<FrameSignal>) => void {
  const message: Extract<BridgeHostMessage, { channel: "frame" }> = { channel: "frame", serial: 0, frameTimeMs: 0, deltaSeconds: 0, input: null };
  const none: Transferable[] = [];
  const withInput: [ArrayBuffer] = [new ArrayBuffer(0)];
  return (signal) => {
    message.serial = signal.serial;
    message.frameTimeMs = signal.frameTimeMs;
    message.deltaSeconds = signal.deltaSeconds;
    message.input = signal.input;
    try {
      if (signal.input) {
        withInput[0] = signal.input;
        post(message, withInput);
      } else post(message, none);
    } finally {
      message.input = null;
    }
  };
}

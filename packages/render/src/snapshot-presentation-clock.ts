/**
 * How long the largest pose age seen holds before the delay may shrink: longer than any beat between the tick and
 * the frame cadence (two 60 Hz ticks over a 144 Hz display repeat every few frames), so a steady beat keeps one delay.
 */
const PEAK_HOLD_MS = 500;
/** Ages within this of the held peak renew its hold: clocks are coarsened, so the same beat reads a little apart. */
const PEAK_RENEW_MS = 0.25;
/** Fraction of elapsed frame time the delay may shrink by: the shown time runs at most this much fast while it does. */
const DELAY_FALL_RATE = 0.02;
/** Fraction of elapsed frame time the delay may grow by: the shown time runs at most this much slow while it does. */
const DELAY_RISE_RATE = 0.1;
/**
 * The most the delay changes in one frame, whatever the frame's length: at the rates above a 60 Hz frame moves it at
 * most 1.7 ms, and a frame seconds long (a stalled or software-rendered view) must not move it by a tenth of that.
 */
const DELAY_MAX_STEP_MS = 2;
/**
 * An age this far from the delay, or a frame this long after the last, is a new timeline (a resume, a load, a stalled
 * host or view): the delay starts over at it.
 */
const DELAY_RESET_MS = 250;

/**
 * The time a rendered frame shows the simulation at. Poses arrive with the time they stand for (`poseTimeMs`) on
 * their own cadence, from a host whose clock and phase the renderer does not share. Each frame's age of the newest
 * pose (`frameMs - poseMs`) varies with that beat: a frame that draws before the tick of its vsync lands sees an older
 * pose than one after it, and a display faster than the tick rate sees the same pose over several frames. The clock
 * shows every frame at one delay behind its own time, the largest age of the recent frames, so the shown time
 * advances exactly with frame time and the newest pose is always at or after it. When the beat is the same every
 * frame (a 60 Hz tick drawn at 60 Hz in a fixed phase) the delay is that age and each frame shows its newest pose, as
 * presenting the latest pose would; otherwise frames between poses interpolate. Changes of the delay are spread
 * over time (`DELAY_FALL_RATE`, `DELAY_RISE_RATE`), so they never show as a jump.
 */
export class SnapshotPresentationClock {
  private delay = 0;
  private peak = 0;
  private peakAt = 0;
  private lastFrameMs = 0;
  private started = false;

  /** Forget the timeline: the next frame shows its newest pose and starts the delay there. */
  reset(): void {
    this.started = false;
  }

  /** The time a frame drawn at `frameMs` shows, given the newest pose it has stands for `poseMs`. Allocates nothing. */
  displayTime(frameMs: number, poseMs: number): number {
    const age = frameMs - poseMs;
    // Frames this far apart (a stalled or software-rendered view) gain nothing from a sub-tick delay: they show the
    // newest pose, as a new timeline does.
    if (!this.started || frameMs < this.lastFrameMs || frameMs - this.lastFrameMs > DELAY_RESET_MS
      || Math.abs(age - this.delay) > DELAY_RESET_MS) {
      this.started = true;
      this.delay = this.peak = age;
      this.peakAt = this.lastFrameMs = frameMs;
      return poseMs;
    }
    const elapsed = frameMs - this.lastFrameMs;
    this.lastFrameMs = frameMs;
    if (age >= this.peak - PEAK_RENEW_MS) {
      if (age > this.peak) this.peak = age;
      this.peakAt = frameMs;
    } else if (frameMs - this.peakAt > PEAK_HOLD_MS) {
      this.peak = Math.max(age, this.peak - DELAY_FALL_RATE * elapsed);
    }
    if (this.peak > this.delay) this.delay = Math.min(this.peak, this.delay + Math.min(DELAY_MAX_STEP_MS, DELAY_RISE_RATE * elapsed));
    else this.delay = Math.max(this.peak, this.delay - Math.min(DELAY_MAX_STEP_MS, DELAY_FALL_RATE * elapsed));
    return frameMs - this.delay;
  }
}

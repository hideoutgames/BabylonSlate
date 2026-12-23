/** How long the frames of an idle view must have been alike before it holds its picture. */
export const STILL_AFTER_MS = 500;
/** How many of them at least, whatever their rate. */
const STILL_FRAMES = 4;
/** A held view draws one frame this often, so a change nothing announced shows within it. */
export const STILL_CHECK_MS = 1000;
/** An attempt whose first frames all differ, or that has found no still run for so long, is given up for a while. */
const MOVING_FRAMES = 4;
const ATTEMPT_MS = 2000;
/** The wait before the next attempt: the first, doubled after each attempt in a row that failed, up to the last. */
const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 16_000;

/**
 * Whether an idle view stands still: frames in a row asked the same of the GPU (`gl-frame-fingerprint.ts`), so drawing
 * another would show the picture it already shows. The view then draws only a check a second (`STILL_CHECK_MS`) and
 * holds its picture between them, until its owner reports activity (`wake`) or a check draws something else.
 *
 * A view where something moves (a Material that reads Time, water, particles) never looks still and draws on as
 * before; recording its frames costs CPU time, so an attempt that finds it moving is not repeated for a while.
 */
export class StillView {
  private last: number | null = null;
  private alikeSince = 0;
  private alike = 0;
  private differing = 0;
  private attemptAt: number | null = null;
  private retryAt = 0;
  private retryMs = RETRY_MIN_MS;
  private still = false;
  private checkedAt = 0;

  /** Whether the view holds its picture at `now` rather than draw the frame that is due. */
  holds(now: number): boolean {
    return this.still && now - this.checkedAt < STILL_CHECK_MS;
  }

  /** Whether the frame about to be drawn at `now` is to be recorded for `drew`. */
  wantsRecord(now: number): boolean {
    return this.still || now >= this.retryAt;
  }

  /** The idle view drew at `now` a frame recorded as `fingerprint` (null: one no other equals). */
  drew(now: number, fingerprint: number | null): void {
    const same = fingerprint !== null && fingerprint === this.last;
    this.last = fingerprint;
    this.checkedAt = now;
    if (this.still) {
      if (same) return;
      this.wake();
    }
    this.attemptAt ??= now;
    if (same) {
      this.alike += 1;
      if (this.alike >= STILL_FRAMES && now - this.alikeSince >= STILL_AFTER_MS) {
        this.still = true;
        this.retryMs = RETRY_MIN_MS;
        return;
      }
    } else {
      this.alikeSince = now;
      this.alike = 0;
      this.differing += 1;
    }
    if (this.differing > MOVING_FRAMES && this.alike === 0 || now - this.attemptAt >= ATTEMPT_MS) {
      this.reset();
      this.retryAt = now + this.retryMs;
      this.retryMs = Math.min(RETRY_MAX_MS, this.retryMs * 2);
    }
  }

  /** The view has something to draw, or may have: it draws every frame again, and looks for stillness once it idles. */
  wake(): void {
    if (!this.still && this.attemptAt === null) return;
    this.reset();
    this.retryAt = 0;
  }

  /** Whether the view stands still, its checks included. */
  get isStill(): boolean {
    return this.still;
  }

  private reset(): void {
    this.still = false;
    this.last = null;
    this.alike = 0;
    this.differing = 0;
    this.attemptAt = null;
  }
}

/** The real time Get Frames Per Second averages over, in seconds. */
export const FRAME_RATE_WINDOW_SECONDS = 1;

/**
 * Get Frames Per Second: the frames of the last second of real time, as frames per second. Each frame records its
 * real length (`record`); the rate is the frames in the window over the window's length, so one long frame lowers it
 * at once and time dilation and the game pause do not change it.
 */
export class FrameRateMeter {
  private readonly deltas: number[] = [];
  private first = 0;
  private sum = 0;

  record(realDeltaSeconds: number): void {
    if (!(realDeltaSeconds > 0) || !Number.isFinite(realDeltaSeconds)) return;
    this.deltas.push(realDeltaSeconds);
    this.sum += realDeltaSeconds;
    // Keep the newest frames that fit the window, and always the last one.
    while (this.deltas.length - this.first > 1 && this.sum - this.deltas[this.first]! >= FRAME_RATE_WINDOW_SECONDS) {
      this.sum -= this.deltas[this.first]!;
      this.first++;
    }
    if (this.first > 64) {
      this.deltas.splice(0, this.first);
      this.first = 0;
    }
  }

  /** Frames per second over the window; 0 before the first frame. */
  framesPerSecond(): number {
    const count = this.deltas.length - this.first;
    return count > 0 && this.sum > 0 ? count / this.sum : 0;
  }
}

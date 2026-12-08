/**
 * Longest an editor Play resumed from a stop waits for its first tick before showing its view anyway. The session
 * reports every completed tick (`PlaySession.afterNextTick`); this only covers frames that never come, such as
 * a game held for loading or shaders, or a page whose animation frames stopped.
 */
export const PLAY_BREAK_RESUME_FALLBACK_MS = 500;

/**
 * Resume from an editor Play stop keeps Play's view hidden until one tick runs without stopping again, so a
 * breakpoint the next tick hits moves the stop without the view showing for a frame in between.
 *
 * Each stop (a pause cause from the runtime) counts; Resume marks the stop it leaves. Once the session runs, the
 * wait begins only if Play has not stopped since that mark, and the view shows only if the wait is still the
 * latest: a stop, or a pause, in the meantime ends it.
 */
export class PlayBreakResume {
  private stops = 0;
  private pending: number | null = null;

  /** A pause cause stopped Play, again or for the first time: a wait to show the view is over. */
  stopped(): void {
    this.stops += 1;
    this.pending = null;
  }

  /** Resume was asked for: the stop it leaves, for `begin`. */
  mark(): number {
    return this.stops;
  }

  /** The session runs again after the Resume that took `mark`: wait for a tick, unless Play stopped again since. */
  begin(mark: number): boolean {
    if (mark !== this.stops) return false;
    this.pending = mark;
    return true;
  }

  /** The tick came (or the fallback): true when that wait is still the latest, so the view shows again. */
  settle(mark: number): boolean {
    if (this.pending !== mark || this.stops !== mark) return false;
    this.pending = null;
    return true;
  }

  /** Paused again during the wait: Play stays stopped. True when a wait was cancelled. */
  cancel(): boolean {
    const waiting = this.pending !== null;
    this.pending = null;
    return waiting;
  }
}

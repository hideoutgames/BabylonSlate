/** Values kept: a frame drawn more snapshots behind than this reads the oldest. */
const HISTORY = 8;

/**
 * A value the worker sends once per tick, tagged with the snapshot frame it belongs to (the tile animation time), so a
 * frame shows it at the time it shows the poses (`SnapshotSampler.shownFrames`) instead of stepping each tick.
 * Allocation-free after construction.
 */
export class FramePairedValue {
  private readonly frames = new Float64Array(HISTORY);
  private readonly values = new Float64Array(HISTORY);
  private count = 0;

  /** No value yet (or since `clear`). */
  get empty(): boolean {
    return this.count === 0;
  }

  /** Records `value` for `frameId`; a frame id at or before the newest starts the history again (a new session). */
  set(frameId: number, value: number): void {
    if (!Number.isFinite(frameId) || !Number.isFinite(value)) return;
    if (this.count > 0 && frameId <= this.frames[this.count - 1]!) this.count = 0;
    if (this.count === HISTORY) {
      this.frames.copyWithin(0, 1);
      this.values.copyWithin(0, 1);
      this.count--;
    }
    this.frames[this.count] = frameId;
    this.values[this.count] = value;
    this.count++;
  }

  clear(): void {
    this.count = 0;
  }

  /** The newest value sent for `frameId` or an earlier frame; the oldest kept for an older frame; NaN when empty. */
  at(frameId: number): number {
    for (let i = this.count - 1; i >= 0; i--) if (this.frames[i]! <= frameId) return this.values[i]!;
    return this.count > 0 ? this.values[0]! : NaN;
  }

  /** The value `fraction` of the way from frame `from`'s to frame `to`'s (past `to` when `fraction` exceeds 1). */
  shown(from: number, to: number, fraction: number): number {
    const a = this.at(from);
    const b = this.at(to);
    return a + (b - a) * fraction;
  }
}

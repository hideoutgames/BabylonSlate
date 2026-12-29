/** A frame that took longer (a hidden tab, a breakpoint) advances a preview no further than this. */
const MAX_FRAME_SECONDS = 0.1;

export interface PreviewPlayback {
  readonly playing: boolean;
  readonly speed: number;
}

/** What an animation editor's preview plays by: the snapshot its window reads, and a clock with play, pause and speed. */
export abstract class PreviewSession<Snapshot extends PreviewPlayback> {
  protected snapshot: Snapshot;
  protected readonly listeners = new Set<() => void>();
  /** How often the person changed something, against the preview playing on: an idle one draws at half its rate. */
  changes = 0;

  protected constructor(snapshot: Snapshot) {
    this.snapshot = snapshot;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): Snapshot => this.snapshot;

  /** Advances by `dtSeconds` already scaled by Speed, or 0 to show where it stands. */
  abstract tick(dtSeconds: number): void;

  /** Feeds a frame of real time from the Preview window's clock; nothing advances while paused. */
  advanceRealTime(seconds: number): void {
    if (!this.snapshot.playing) return;
    this.tick(Math.min(MAX_FRAME_SECONDS, Math.max(0, seconds)) * this.snapshot.speed);
  }

  setPlaying(playing: boolean): void {
    if (this.snapshot.playing === playing) return;
    this.changes += 1;
    this.publish({ playing } as Partial<Snapshot>);
  }

  setSpeed(speed: number): void {
    this.changes += 1;
    this.publish({ speed } as Partial<Snapshot>);
  }

  protected publish(patch: Partial<Snapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of [...this.listeners]) listener();
  }
}

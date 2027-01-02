/**
 * Whether something saved is being restored now: what Is Loading reads. True in what the restore itself runs
 * (the Begin Play of what it makes, Event On Game Loaded), which is all synchronous; a graph that waits goes on after
 * it and reads false. Load Game raises it (`SessionBoundaries`). One place for every restore: a streamed Scene that restores its kept state
 * raises it in the same way.
 */
export class GameLoading {
  private loading = false;
  /** The restore is making objects, rather than running an event of one. */
  private making = false;

  get active(): boolean {
    return this.loading;
  }

  /** Whether an object that enters the world now is of the restore, and not one that a script made in an event of it. */
  get makes(): boolean {
    return this.making;
  }

  /** The restore's own work: its objects' events are of it, whenever they run. */
  restore<T>(work: () => T): T {
    return this.within(true, true, work);
  }

  /** Runs an event: of the restore, or of anything else that comes about meanwhile. */
  event<T>(ofRestore: boolean, run: () => T): T {
    return this.within(ofRestore, false, run);
  }

  private within<T>(loading: boolean, making: boolean, run: () => T): T {
    const before = [this.loading, this.making] as const;
    this.loading = loading;
    this.making = making;
    try { return run(); } finally { [this.loading, this.making] = before; }
  }
}

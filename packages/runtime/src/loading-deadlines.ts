/** How long a host may take to answer a load it was asked to show, while its page shows. */
const LOADING_DEADLINE_MS = 30_000;

interface LoadingDeadline {
  expire: () => void;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * The deadlines of loads that wait for the host's page: a loading paint, a Scene Layer's readiness. A hidden page paints
 * nothing, so none runs while it is hidden, and each starts over once it shows.
 */
export class LoadingDeadlines {
  private readonly waiting = new Set<LoadingDeadline>();
  private hidden = false;

  /** Calls `expire` once the deadline passes, unless the returned end comes first. */
  start(expire: () => void): () => void {
    const deadline: LoadingDeadline = { expire };
    this.waiting.add(deadline);
    if (!this.hidden) this.run(deadline);
    return () => this.end(deadline);
  }

  setHidden(hidden: boolean): void {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    for (const deadline of this.waiting) {
      clearTimeout(deadline.timer);
      if (!hidden) this.run(deadline);
    }
  }

  private run(deadline: LoadingDeadline): void {
    deadline.timer = setTimeout(() => {
      this.end(deadline);
      deadline.expire();
    }, LOADING_DEADLINE_MS);
  }

  private end(deadline: LoadingDeadline): void {
    clearTimeout(deadline.timer);
    this.waiting.delete(deadline);
  }
}

/** The garbage collections a thread's `CollectionCounter` has seen since it started. */
export interface CollectionCounts {
  /** Every collection, and those of them that were full. */
  all: number;
  full: number;
  /** When each of the last full ones was seen, in ms since the counter started. */
  fullAtMs: number[];
}

const KEPT_TIMES = 200;

/**
 * Counts a thread's garbage collections without an inspector, by what they reclaim (`collections`, a Soak).
 *
 * WebKit collects partially (what is new since the last collection) or fully. An object dropped at once is reclaimed by
 * the next collection of either kind; one a collection passed over is old, and once dropped only a full collection
 * reclaims it. So a young canary counts every collection, and one old canary, dropped, the full ones; a second old one
 * is held to take its place at once. The browser tells of a reclaimed object in a later task: collections closer
 * together than that count as one, and so does a full collection before any other has passed over the first old canary.
 */
export class CollectionCounter {
  private readonly counts: CollectionCounts = { all: 0, full: 0, fullAtMs: [] };
  private readonly changed?: (counts: Readonly<CollectionCounts>) => void;
  private readonly now: () => number;
  private readonly startedAt: number;
  private registry: FinalizationRegistry<"young" | "old"> | null;
  /** Holds the old canary to drop next. */
  private readonly spare: object[] = [];
  /** Whether an old canary is dropped and waits for a full collection. */
  private waiting = false;

  /** `changed` hears of every collection counted. */
  constructor(changed?: (counts: Readonly<CollectionCounts>) => void, now: () => number = () => performance.now()) {
    this.changed = changed;
    this.now = now;
    this.startedAt = now();
    this.registry = new FinalizationRegistry((kind) => this.reclaimed(kind));
    this.spare[0] = this.canary("old");
    this.canary("young");
  }

  read(): CollectionCounts {
    return { ...this.counts, fullAtMs: [...this.counts.fullAtMs] };
  }

  stop(): void {
    this.registry = null;
    this.spare.length = 0;
  }

  private canary(kind: "young" | "old"): object {
    const canary = { kind };
    this.registry!.register(canary, kind);
    return canary;
  }

  private reclaimed(kind: "young" | "old"): void {
    if (!this.registry) return;
    if (kind === "young") {
      this.counts.all += 1;
      this.canary("young");
      // That collection passed over the first spare.
      if (!this.waiting) this.dropSpare();
    } else {
      this.counts.full += 1;
      this.counts.fullAtMs.push(Math.round(this.now() - this.startedAt));
      if (this.counts.fullAtMs.length > KEPT_TIMES) this.counts.fullAtMs.shift();
      this.dropSpare();
    }
    this.changed?.(this.read());
  }

  private dropSpare(): void {
    this.waiting = true;
    this.spare[0] = this.canary("old");
  }
}

/** One line for the log: `collections (page), 420 s: 162, 1 full (at 312 s)`. */
export function formatCollections(thread: string, counts: Readonly<CollectionCounts>, seconds: number): string {
  const times = counts.fullAtMs.map((ms) => `${Math.round(ms / 1000)} s`).join(", ");
  return `collections (${thread}), ${Math.round(seconds)} s: ${counts.all}, ${counts.full} full${times ? ` (at ${times})` : ""}`;
}

const NUDGE_STEP_BYTES = 64 * 1024 ** 2, NUDGE_STEPS_A_FRAME = 4, NUDGE_MAX_BYTES = 16 * 1024 ** 3;

/**
 * Leads WebKit to one full collection that frees something, from which on it starts further ones itself
 * (`collections nudge`, to try on a device). Its timer waits as long as the last full collection took over what has been
 * added since times the share that one freed: after one that freed nothing, as during a load, it never runs. Buffers
 * made and dropped untouched count at their size and take no memory: enough of them pass the size at which WebKit
 * collects fully, and all of them are freed. Resolves with the bytes made; `failed` where the browser refused one.
 */
export async function nudgeCollector(nextFrame: () => Promise<unknown>, allocate: (bytes: number) => void = (bytes) => void new ArrayBuffer(bytes).byteLength): Promise<{ bytes: number; full: number; failed: boolean }> {
  const counter = new CollectionCounter();
  let bytes = 0, failed = false;
  try {
    while (counter.read().full === 0 && bytes < NUDGE_MAX_BYTES) {
      for (let step = 0; step < NUDGE_STEPS_A_FRAME; step += 1, bytes += NUDGE_STEP_BYTES) allocate(NUDGE_STEP_BYTES);
      await nextFrame();
    }
  } catch {
    failed = true;
  }
  const { full } = counter.read();
  counter.stop();
  return { bytes, full, failed };
}

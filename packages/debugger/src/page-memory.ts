import { ALLOCATION_REPORT_MS, AllocationAccount, formatAllocationReport } from "./allocation-account";
import { CollectionCounter, formatCollections, nudgeCollector, type CollectionCounts } from "./collection-counter";

/**
 * The page's part of the `allocations` and `collections` commands, in Play and in the player alike: the game's worker
 * counts for itself (`RuntimeConsole`) and sends what it counted, and this counts the page's own and logs both.
 */
export interface PageMemoryCounters {
  /** Takes a command of the runtime that is for it. */
  receive(command: { type: string }): boolean;
  /** Each thread's newest allocation table. */
  reports(): Readonly<Record<string, string>>;
  /** The page's collections, and the worker's as it last sent them; null while they are not counted. */
  collections(): { page: CollectionCounts; worker: CollectionCounts | null } | null;
  /** Puts back what the counting replaced. */
  stop(): void;
}

export function createPageMemoryCounters(log: (text: string) => void): PageMemoryCounters {
  let stopAccount: (() => void) | null = null;
  const reports: Record<string, string> = {};
  const report = (thread: string, text: string) => {
    reports[thread] = text;
    log(text);
  };
  const account = (enabled: boolean) => {
    stopAccount?.();
    stopAccount = null;
    if (!enabled) return;
    const allocations = new AllocationAccount(), collections = new CollectionCounter(), startedAt = performance.now();
    const timer = setInterval(() => report("page",
      `${formatAllocationReport("page", allocations.report())}\n${formatCollections("page", collections.read(), (performance.now() - startedAt) / 1000)}`), ALLOCATION_REPORT_MS);
    stopAccount = () => {
      clearInterval(timer);
      allocations.stop();
      collections.stop();
    };
  };
  let page: CollectionCounter | null = null, worker: CollectionCounts | null = null;
  const count = (enabled: boolean) => {
    page?.stop();
    page = enabled ? new CollectionCounter() : null;
    worker = null;
  };
  const nudge = () => {
    const startedAt = performance.now();
    void nudgeCollector(() => new Promise((resolve) => setTimeout(resolve, 16))).then(({ bytes, full, failed }) =>
      log(`collections nudge: ${full} full after ${Math.round(bytes / 1048576)} MB of dropped buffers in ${Math.round(performance.now() - startedAt)} ms${failed ? "; the browser refused the next" : ""}`));
  };
  return {
    receive(command) {
      const { type, enabled, counts, text } = command as { type: string; enabled?: boolean; counts?: CollectionCounts; text?: string };
      if (type === "setAllocationAccountDebug") account(enabled === true);
      else if (type === "setCollectionCountDebug") count(enabled === true);
      else if (type === "nudgeCollectionsDebug") nudge();
      else if (type === "collectionCount") worker = counts ?? null;
      else if (type === "allocationReport") report("worker", text ?? "");
      else return false;
      return true;
    },
    reports: () => reports,
    collections: () => page && { page: page.read(), worker },
    stop() {
      account(false);
      count(false);
    },
  };
}

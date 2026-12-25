import type { Page } from "@playwright/test";

/**
 * WebKit's own account of a page's memory, from the inspector protocol Playwright drives it with. Playwright offers no
 * public session for WebKit, so this reaches its page's (1.66); a version that moves it fails here, by name.
 */
type Session = { send(method: string, params?: object): Promise<Record<string, unknown>>; on(event: string, listener: (value: never) => void): void };

export interface WebKitHeap {
  /** Every collection so far: `full` ones look at the whole heap, `partial` ones only at what is new. */
  collections: Array<{ type: "full" | "partial"; atMs: number; ms: number }>;
  /** Megabytes by kind (`javascript`, `jit`, `images`, `layers`, `page`, `other`), about twice a second. */
  memory: Array<{ atMs: number; mb: Record<string, number> }>;
  collect(): Promise<void>;
  /** What is alive after a collection, by class, largest first. */
  classes(): Promise<Array<{ name: string; count: number; mb: number }>>;
}

export async function watchWebKitHeap(page: Page): Promise<WebKitHeap> {
  const internal = page as unknown as { _connection?: { toImpl?(value: unknown): { delegate?: { _session?: Session } } | undefined } };
  const session = internal._connection?.toImpl?.(page)?.delegate?._session;
  if (!session) throw new Error("This Playwright keeps its WebKit page session elsewhere.");
  const started = Date.now();
  const collections: WebKitHeap["collections"] = [];
  const memory: WebKitHeap["memory"] = [];
  session.on("Heap.garbageCollected", ({ collection }: { collection: { type: "full" | "partial"; startTime: number; endTime: number } }) => {
    collections.push({ type: collection.type, atMs: Date.now() - started, ms: Math.round((collection.endTime - collection.startTime) * 10_000) / 10 });
  });
  session.on("Memory.trackingUpdate", ({ event }: { event: { categories: Array<{ type: string; size: number }> } }) => {
    memory.push({ atMs: Date.now() - started, mb: Object.fromEntries(event.categories.map(({ type, size }) => [type, Math.round(size / 1048576)])) });
  });
  await session.send("Heap.enable");
  await session.send("Memory.enable");
  await session.send("Memory.startTracking");
  return {
    collections,
    memory,
    collect: async () => { await session.send("Heap.gc"); },
    classes: async () => {
      const { snapshotData } = (await session.send("Heap.snapshot")) as { snapshotData: string };
      const { nodes, nodeClassNames } = JSON.parse(snapshotData) as { nodes: number[]; nodeClassNames: string[] };
      const classes = new Map<number, { count: number; bytes: number }>();
      // Each node is its id, its size (with what it reports outside the heap), its class and its flags.
      for (let index = 0; index + 3 < nodes.length; index += 4) {
        const entry = classes.get(nodes[index + 2]!) ?? { count: 0, bytes: 0 };
        entry.count += 1;
        entry.bytes += nodes[index + 1]!;
        classes.set(nodes[index + 2]!, entry);
      }
      return [...classes].sort((a, b) => b[1].bytes - a[1].bytes)
        .map(([index, { count, bytes }]) => ({ name: nodeClassNames[index] ?? `class ${index}`, count, mb: Math.round((bytes / 1048576) * 100) / 100 }));
    },
  };
}

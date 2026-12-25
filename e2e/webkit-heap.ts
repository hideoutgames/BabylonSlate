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
  /** The same with the total, and who holds the large ones: the class and property names on the way from a root. */
  inventory(): Promise<WebKitInventory>;
}

export interface WebKitInventory {
  totalMb: number;
  nodes: number;
  classes: Array<{ name: string; count: number; mb: number }>;
  largeOwners: Array<{ name: string; count: number; mb: number }>;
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
    classes: async () => (await take(session)).classes,
    inventory: () => take(session),
  };
}

/** Nodes from this size up are looked at one by one; the rest count under their class. */
const LARGE_NODE_BYTES = 16 * 1024;
const megabytes = (bytes: number) => Math.round((bytes / 1048576) * 100) / 100;

async function take(session: Session): Promise<WebKitInventory> {
  const { snapshotData } = (await session.send("Heap.snapshot")) as { snapshotData: string };
  const { nodes, nodeClassNames, edges, edgeTypes, edgeNames } = JSON.parse(snapshotData) as {
    nodes: number[]; nodeClassNames: string[]; edges: number[]; edgeTypes: string[]; edgeNames: string[];
  };
  // A node is its id, its size (with what it reports outside the heap), its class and its flags.
  const count = nodes.length / 4;
  const ordinal = new Map<number, number>();
  for (let node = 0; node < count; node += 1) ordinal.set(nodes[node * 4]!, node);
  // An edge is its two nodes' ids, its type, and a name or an index; edges come sorted by where they start.
  const parent = new Int32Array(count).fill(-1), through = new Int32Array(count).fill(-1);
  const firstEdge = new Int32Array(count).fill(-1);
  for (let edge = edges.length / 4 - 1; edge >= 0; edge -= 1) firstEdge[ordinal.get(edges[edge * 4]!)!] = edge;
  const queue = new Int32Array(count);
  let read = 0, written = 1;
  parent[0] = 0;
  while (read < written) {
    const node = queue[read++]!, id = nodes[node * 4]!;
    for (let edge = firstEdge[node]!; edge >= 0 && edges[edge * 4] === id; edge += 1) {
      const to = ordinal.get(edges[edge * 4 + 1]!)!;
      if (parent[to] !== -1) continue;
      parent[to] = node;
      through[to] = edge;
      queue[written++] = to;
    }
  }
  const className = (node: number) => nodeClassNames[nodes[node * 4 + 2]!] ?? "?";
  /** The shortest way from a root, its last steps: who holds the node. */
  const path = (node: number) => {
    const steps: string[] = [];
    for (let at = node; at > 0 && parent[at]! >= 0 && steps.length < 7; at = parent[at]!) {
      const edge = through[at]!, type = edgeTypes[edges[edge * 4 + 2]!];
      const label = type === "Property" || type === "Variable" ? `.${edgeNames[edges[edge * 4 + 3]!]}` : type === "Index" ? "[]" : "~";
      steps.unshift(`${className(parent[at]!)}${label}`);
    }
    return steps.join(" ");
  };
  const classes = new Map<string, { count: number; bytes: number }>();
  const owners = new Map<string, { count: number; bytes: number }>();
  const add = (to: Map<string, { count: number; bytes: number }>, key: string, bytes: number) => {
    const entry = to.get(key) ?? { count: 0, bytes: 0 };
    entry.count += 1;
    entry.bytes += bytes;
    to.set(key, entry);
  };
  let total = 0;
  for (let node = 0; node < count; node += 1) {
    const bytes = nodes[node * 4 + 1]!;
    total += bytes;
    add(classes, className(node), bytes);
    if (bytes >= LARGE_NODE_BYTES) add(owners, `${className(node)} < ${path(node)}`, bytes);
  }
  const list = (from: Map<string, { count: number; bytes: number }>) => [...from].sort((a, b) => b[1].bytes - a[1].bytes)
    .map(([name, entry]) => ({ name, count: entry.count, mb: megabytes(entry.bytes) }));
  return { totalMb: megabytes(total), nodes: count, classes: list(classes), largeOwners: list(owners).slice(0, 150) };
}

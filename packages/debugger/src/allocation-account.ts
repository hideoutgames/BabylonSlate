/**
 * Who allocates memory outside a thread's JavaScript heap, by call site, in any browser (the `allocations` console
 * command). WebKit has no heap profiler a page can reach, and such memory shows only in the process's footprint.
 *
 * While it runs, the thread's `ArrayBuffer`, typed arrays, their `slice` and `subarray`, `structuredClone`, every
 * `postMessage`, the WebGL uploads and pixel readbacks are replaced by ones that count; `stop` puts the originals back, so it costs
 * nothing when off. It also counts what a Map or Set leaves behind (`clearedBytes`). It cannot see plain objects, closures or strings, nor what the browser allocates by itself.
 *
 * A stack is taken for each allocation of `LARGE_BYTES` or more, and for one in every `SAMPLE_BYTES` of smaller ones,
 * which then stands for those since the last: rates are right on average, single small sites are not exact.
 */

/** What a view object itself takes, about: its memory is the buffer's. */
const VIEW_BYTES = 96;
/**
 * What JavaScriptCore keeps until its next full collection of the tables a Map or Set outgrows or is emptied of, by
 * measurement: each points to the one that follows it, so once one of them is old all later ones outlive every partial
 * collection. A Map cleared and refilled at each frame therefore leaves all its tables; a new Map, an array or
 * overwritten entries do not. A `clear` leaves a table even when nothing was in it, and refilling to the size it had
 * leaves those it grows through, each four times the last.
 */
const DELETED_ENTRY_BYTES = 75;
const CLEARED_TABLE_BYTES = 224;
function clearedBytes(size: number): number {
  let bytes = CLEARED_TABLE_BYTES;
  // A table of `room * 2` is half full at `room` entries, where it grows.
  for (let room = 4; room < size; room *= 4) bytes += room * 4 * 40;
  return bytes;
}
const LARGE_BYTES = 4096;
const SAMPLE_BYTES = 16384;
/** Call sites one report names, largest first. */
const REPORT_SITES = 40;
const STACK_FRAMES = 5;
/** How often a running account is logged. */
export const ALLOCATION_REPORT_MS = 15_000;

export interface AllocationSite {
  /** What was allocated (`Float32Array`, `slice`, `post commands`, `upload bufferSubData`) and from where, innermost first. */
  site: string;
  bytesPerSecond: number;
  /** Bytes of its large buffers the browser has not collected: held, or garbage it has not come to. */
  uncollectedBytes: number;
  /** For a Map or Set: the entries it drops a second, and the most it held when it did. */
  dropped?: { entriesPerSecond: number; size: number };
}

export interface AllocationReport {
  seconds: number;
  bytesPerSecond: number;
  /** The rate by what allocated: `buffers`, `views`, `messages` (copied), `transfers` (moved, not copied), `uploads`, `readbacks` (pixels), `tables` (`clearedBytes`). */
  byKind: Record<string, number>;
  sites: AllocationSite[];
}

type Kind = "tables" | "buffers" | "views" | "messages" | "transfers" | "uploads" | "readbacks";
type Global = Record<string, unknown>;
type Callable = (this: unknown, ...args: unknown[]) => unknown;

const VIEWS = ["Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array", "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array"];
const UPLOADS = ["bufferData", "bufferSubData", "texImage2D", "texSubImage2D", "texImage3D", "texSubImage3D", "compressedTexSubImage2D", "uniform1fv", "uniform2fv", "uniform3fv", "uniform4fv", "uniformMatrix3fv", "uniformMatrix4fv"];

/** Roughly what a copy of `value` takes, a few levels deep; the buffers in `moved` are not copied. */
function copiedBytes(value: unknown, moved: ReadonlySet<unknown>, depth = 0): number {
  if (typeof value === "string") return 16 + value.length;
  if (typeof value !== "object" || value === null) return 8;
  if (ArrayBuffer.isView(value)) return VIEW_BYTES + (moved.has(value.buffer) ? 0 : value.byteLength);
  if (value instanceof ArrayBuffer) return VIEW_BYTES + (moved.has(value) ? 0 : value.byteLength);
  let bytes = 32;
  if (depth > 5) return bytes;
  if (Array.isArray(value)) for (const entry of value) bytes += copiedBytes(entry, moved, depth + 1);
  else for (const key in value) bytes += 8 + copiedBytes((value as Record<string, unknown>)[key], moved, depth + 1);
  return bytes;
}

/** The stack's frames, innermost first: V8 heads them with a line that says "Error", JavaScriptCore does not. */
const stackLines = (): string[] => (new Error().stack ?? "").split("\n").map((line) => line.trim()).filter((line) => line && !/^Error:?$/.test(line));

/** The allocation's callers, innermost first, without the `own` frames of this file or the page's address. */
function callers(own: number): string {
  return stackLines().slice(own, own + STACK_FRAMES)
    .map((line) => line.replace(/^at /, "").replace(/(?:https?|capacitor|file):\/\/[^/]*\/(?:[^\s():]*\/)?/g, ""))
    .join(" < ");
}

export class AllocationAccount {
  private readonly scope: Global;
  private readonly now: () => number;
  private readonly restore: Array<() => void> = [];
  private readonly sites = new Map<string, number>();
  private readonly uncollected = new Map<string, number>();
  private readonly usedTables = new WeakSet<object>();
  private readonly drops = new Map<string, { entries: number; size: number }>();
  private readonly byKind = new Map<Kind, number>();
  private readonly collected = new FinalizationRegistry<{ site: string; bytes: number }>(({ site, bytes }) => {
    const left = (this.uncollected.get(site) ?? 0) - bytes;
    if (left > 0) this.uncollected.set(site, left);
    else this.uncollected.delete(site);
  });
  private since: number;
  private small = 0;
  /** How many of this file's own frames stand before the caller's, for a constructor and for a method. */
  private readonly own = { construct: 0, method: 0 };
  private through: "construct" | "method" = "method";
  private depth = 0;
  private measuring = false;
  /** While an allocation is made or counted, what it allocates in turn is its own. */
  private busy = false;

  constructor(scope: object = globalThis, now: () => number = () => performance.now()) {
    this.scope = scope as Global;
    this.now = now;
    this.since = now();
    for (const name of ["ArrayBuffer", ...VIEWS]) this.countConstructor(name);
    // The abstract class all typed arrays extend holds their methods.
    const shared = Object.getPrototypeOf(Uint8Array.prototype) as Global;
    this.countMethod(shared, "slice", (made) => this.note("buffers", "slice", (made as ArrayBufferView).byteLength + VIEW_BYTES, (made as ArrayBufferView).buffer));
    this.countMethod(shared, "subarray", () => this.note("views", "subarray", VIEW_BYTES));
    this.countMethod(ArrayBuffer.prototype as unknown as Global, "slice", (made) => this.note("buffers", "ArrayBuffer.slice", (made as ArrayBuffer).byteLength, made as ArrayBuffer));
    this.countMethod(this.scope, "structuredClone", (_made, args) => this.notePost("structuredClone", args));
    if (Object.hasOwn(this.scope, "postMessage") && !("document" in this.scope)) this.countMethod(this.scope, "postMessage", (_made, args) => this.notePost("post", args));
    for (const name of ["Worker", "MessagePort", "DedicatedWorkerGlobalScope"]) {
      const prototype = (this.scope[name] as { prototype?: Global } | undefined)?.prototype;
      if (prototype && Object.hasOwn(prototype, "postMessage")) this.countMethod(prototype, "postMessage", (_made, args) => this.notePost("post", args));
    }
    const context = (this.scope.WebGL2RenderingContext as { prototype?: Global } | undefined)?.prototype;
    if (context) for (const name of UPLOADS)
      this.countMethod(context, name, (_made, args) => {
        const data = args.find((arg) => ArrayBuffer.isView(arg)) as ArrayBufferView | undefined;
        if (data) this.note("uploads", `upload ${name}`, data.byteLength);
      });
    if (context) for (const name of ["readPixels", "getBufferSubData"])
      this.countMethod(context, name, (_made, args) => {
        const data = args.find((arg) => ArrayBuffer.isView(arg)) as ArrayBufferView | undefined;
        // Into a pixel buffer it takes no memory of the page: the call still counts, by its pixels.
        this.note("readbacks", name, data ? data.byteLength : Number(args[2]) * Number(args[3]) * 4);
      });
    for (const name of ["CanvasRenderingContext2D", "OffscreenCanvasRenderingContext2D"]) {
      const canvas = (this.scope[name] as { prototype?: Global } | undefined)?.prototype;
      if (canvas) this.countMethod(canvas, "getImageData", (made) => this.note("readbacks", "getImageData", (made as ImageData).data.byteLength, (made as ImageData).data.buffer));
    }
    for (const name of ["Map", "Set"] as const) {
      const prototype = (this.scope[name] as { prototype: Global }).prototype;
      this.countDrop(prototype, "clear", name);
      this.countDrop(prototype, "delete", name);
    }
    this.measureOwnFrames();
  }

  /** Engines differ in the frames a proxy and a call through one add, so each is counted once from a known caller. */
  private measureOwnFrames(): void {
    const errors = Error as unknown as { stackTraceLimit?: number };
    const limit = errors.stackTraceLimit;
    errors.stackTraceLimit = 200;
    this.restore.push(() => { errors.stackTraceLimit = limit; });
    const Bytes = this.scope.Uint8Array as Uint8ArrayConstructor;
    const caller = () => {
      // Two more when a site is named: `stackLines` and `callers`.
      const direct = stackLines().length;
      this.measuring = true;
      const made = new Bytes(8);
      this.own.construct = this.depth - direct + 2;
      made.slice();
      this.own.method = this.depth - direct + 2;
      this.measuring = false;
    };
    caller();
    this.sites.clear();
    this.byKind.clear();
  }

  /** The rates since the last report or the start; begins the next window. */
  report(): AllocationReport {
    const now = this.now(), seconds = Math.max(0.001, (now - this.since) / 1000);
    const rate = (bytes: number) => Math.round(bytes / seconds);
    const names = new Set([...this.sites.keys(), ...this.uncollected.keys()]);
    const sites = [...names].map((site) => ({
      site, bytesPerSecond: rate(this.sites.get(site) ?? 0), uncollectedBytes: this.uncollected.get(site) ?? 0,
      ...(this.drops.has(site) ? { dropped: { entriesPerSecond: rate(this.drops.get(site)!.entries), size: this.drops.get(site)!.size } } : {}),
    })).sort((a, b) => b.bytesPerSecond - a.bytesPerSecond || b.uncollectedBytes - a.uncollectedBytes).slice(0, REPORT_SITES);
    const byKind = Object.fromEntries([...this.byKind].map(([kind, bytes]) => [kind, rate(bytes)]));
    const total = [...this.byKind.values()].reduce((sum, bytes) => sum + bytes, 0);
    this.sites.clear();
    this.byKind.clear();
    this.drops.clear();
    this.since = now;
    return { seconds: Math.round(seconds * 10) / 10, bytesPerSecond: rate(total), byKind, sites };
  }

  /** Puts every original back. */
  stop(): void {
    for (const undo of this.restore.splice(0).reverse()) undo();
  }

  /** Counts `bytes` for the code that asked, and returns its site when this call stands for it. */
  private note(kind: Kind, what: string, bytes: number, buffer?: ArrayBufferLike): string | undefined {
    if (this.measuring) {
      this.depth = stackLines().length;
      return undefined;
    }
    this.byKind.set(kind, (this.byKind.get(kind) ?? 0) + bytes);
    let counted = bytes;
    if (bytes < LARGE_BYTES) {
      this.small += bytes;
      if (this.small < SAMPLE_BYTES) return undefined;
      counted = this.small;
      this.small = 0;
    }
    const site = `${what} < ${callers(this.own[this.through])}`;
    this.sites.set(site, (this.sites.get(site) ?? 0) + counted);
    if (!buffer || bytes < LARGE_BYTES) return site;
    this.uncollected.set(site, (this.uncollected.get(site) ?? 0) + bytes);
    this.collected.register(buffer, { site, bytes });
    return site;
  }

  private notePost(what: string, args: readonly unknown[]): void {
    const list = Array.isArray(args[1]) ? args[1] : (args[1] as { transfer?: unknown[] } | undefined)?.transfer ?? [];
    const moved = new Set<unknown>(list);
    const message = args[0] as { channel?: string; type?: string; payload?: unknown } | null;
    let transferred = 0;
    for (const buffer of moved) if (buffer instanceof ArrayBuffer) transferred += buffer.byteLength;
    const label = `${what} ${message?.channel ?? message?.type ?? typeof message}`;
    if (transferred) this.note("transfers", `${label} (moved)`, transferred);
    // A batch is many commands from many places: each counts under its own type.
    if (message?.channel === "commands" && Array.isArray(message.payload))
      for (const command of message.payload as Array<{ type?: string } | undefined>) this.note("messages", `${what} ${command?.type}`, copiedBytes(command, moved));
    else this.note("messages", `${label} ${(message?.payload as { type?: string } | undefined)?.type ?? ""}`, copiedBytes(message, moved));
  }

  /** Counts the entries a Map or Set drops; the account's own are not counted. */
  private countDrop(prototype: Global, method: "clear" | "delete", name: "Map" | "Set"): void {
    const own = new Set<unknown>([this.sites, this.uncollected, this.byKind, this.drops]);
    const what = `${name}.${method}` as const;
    const pending = { entries: 0 };
    const used = this.usedTables;
    let size = 0;
    this.countMethod(prototype, method, (dropped) => {
      const entries = method === "clear" ? size : dropped === true ? 1 : 0;
      if (method === "delete" && entries === 0) return;
      // A sample stands for the small drops before it, whose entries it then carries too.
      pending.entries += entries;
      const site = this.note("tables", what, method === "clear" ? clearedBytes(size) : DELETED_ENTRY_BYTES);
      if (!site) return;
      const drops = this.drops.get(site) ?? { entries: 0, size: 0 };
      drops.entries += pending.entries;
      drops.size = Math.max(drops.size, size);
      this.drops.set(site, drops);
      pending.entries = 0;
    }, (table) => {
      if (own.has(table)) return false;
      size = (table as { size: number }).size;
      // One that never held anything has no table to leave.
      if (size > 0) used.add(table as object);
      return used.has(table as object);
    });
  }

  /** Runs `count` after an original has made something, unless another counted call made it. */
  private counted<T>(through: "construct" | "method", make: () => T, count: (made: T) => void): T {
    if (this.busy) return make();
    this.busy = true;
    this.through = through;
    try {
      const made = make();
      count(made);
      return made;
    } finally {
      this.busy = false;
    }
  }

  private countConstructor(name: string): void {
    const Original = this.scope[name] as (new (...args: unknown[]) => ArrayBuffer | ArrayBufferView) | undefined;
    if (!Original) return;
    const prototype = Original.prototype as { constructor: unknown };
    const Counting: typeof Original = new Proxy(Original, {
      construct: (target, args, newTarget) => this.counted("construct",
        () => Reflect.construct(target, args, newTarget === Counting ? target : newTarget) as ArrayBuffer | ArrayBufferView,
        (made) => {
          if (!ArrayBuffer.isView(made)) this.note("buffers", name, made.byteLength, made);
          else if (args[0] instanceof ArrayBuffer || made.buffer === args[0]) this.note("views", name, VIEW_BYTES);
          // Asking a small array for its buffer makes WebKit give it one of its own: only a large one is asked.
          else this.note("buffers", name, made.byteLength + VIEW_BYTES, made.byteLength >= LARGE_BYTES ? made.buffer : undefined);
        },
      ),
    });
    this.scope[name] = Counting;
    // Code compares `view.constructor` with the global: both are the counting one meanwhile.
    prototype.constructor = Counting;
    this.restore.push(() => {
      this.scope[name] = Original;
      prototype.constructor = Original;
    });
  }

  private countMethod(owner: Global, name: string, count: (made: unknown, args: readonly unknown[]) => void, applies?: (target: unknown) => boolean): void {
    const descriptor = Object.getOwnPropertyDescriptor(owner, name);
    const original = descriptor?.value as Callable | undefined;
    if (typeof original !== "function") return;
    const counted = <T>(make: () => T, after: (made: T) => void) => this.counted("method", make, after);
    // A post moves its buffers away as it is made: it is counted first.
    const before = name === "postMessage" || name === "structuredClone";
    const skips = applies && ((target: unknown) => this.busy || !applies(target));
    owner[name] = function (this: unknown, ...args: unknown[]) {
      if (skips?.(this)) return original.apply(this, args);
      return before
        ? counted(() => { count(undefined, args); return original.apply(this, args); }, () => {})
        : counted(() => original.apply(this, args), (made) => count(made, args));
    };
    this.restore.push(() => Object.defineProperty(owner, name, descriptor!));
  }
}

const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(2)} MB` : `${(bytes / 1024).toFixed(1)} KB`);

/** A report as the console prints it. */
export function formatAllocationReport(thread: string, report: AllocationReport): string {
  const kinds = Object.entries(report.byKind).sort((a, b) => b[1] - a[1]).map(([kind, bytes]) => `${kind} ${size(bytes)}/s`).join(", ");
  return [
    `allocations (${thread}), ${report.seconds} s: ${size(report.bytesPerSecond)}/s${kinds ? ` (${kinds})` : ""}`,
    ...report.sites.map(({ site, bytesPerSecond, uncollectedBytes, dropped }) =>
      `  ${size(bytesPerSecond)}/s${uncollectedBytes ? `, ${size(uncollectedBytes)} uncollected` : ""}${dropped ? ` (${dropped.entriesPerSecond} entries/s, up to ${dropped.size} held)` : ""}: ${site}`),
  ].join("\n");
}

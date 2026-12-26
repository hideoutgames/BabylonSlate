import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CollectionCounter, formatCollections, nudgeCollector } from "./collection-counter";

afterEach(() => { vi.unstubAllGlobals(); });

/** A `FinalizationRegistry` a test tells what was reclaimed. */
function toldRegistry() {
  const registered: string[] = [];
  let tell: (kind: string) => void = () => {};
  vi.stubGlobal("FinalizationRegistry", class {
    constructor(callback: (kind: string) => void) { tell = callback; }
    register(_target: object, kind: string) { registered.push(kind); }
  });
  return { registered, reclaim: (kind: "young" | "old") => tell(kind) };
}

describe("nudgeCollector", () => {
  it("makes dropped buffers a few a frame until a full collection is seen, and no more", async () => {
    const { reclaim } = toldRegistry();
    let frames = 0, made = 0;
    const result = await nudgeCollector(async () => { if (++frames === 3) { reclaim("young"); reclaim("old"); } }, (bytes) => { made += bytes; });
    expect(result).toEqual({ bytes: 12 * 64 * 1024 ** 2, full: 1, failed: false });
    expect(made).toBe(result.bytes);
  });

  it("gives up at its limit, and where the browser refuses a buffer", async () => {
    toldRegistry();
    expect(await nudgeCollector(async () => {}, () => {})).toEqual({ bytes: 16 * 1024 ** 3, full: 0, failed: false });
    expect(await nudgeCollector(async () => {}, () => { throw new RangeError("Array buffer allocation failed"); })).toEqual({ bytes: 0, full: 0, failed: true });
  });
});

describe("CollectionCounter", () => {
  it("counts what the runtime collects, each full collection once", async () => {
    setFlagsFromString("--expose-gc");
    const collect = runInNewContext("gc") as () => void;
    const task = () => new Promise((resolve) => setTimeout(resolve, 5));
    const heard = vi.fn();
    const counter = new CollectionCounter(heard);
    await task();
    // Node's are full: the first passes over the old canary, each after it reclaims one.
    for (let made = 1; made <= 4; made++) {
      collect();
      await task();
      expect(counter.read()).toMatchObject({ all: made, full: made - 1 });
    }
    expect(counter.read().fullAtMs).toHaveLength(3);
    expect(heard).toHaveBeenCalled();
    counter.stop();
    collect();
    await task();
    expect(counter.read().all).toBe(4);
  });

  it("tells a partial collection from a full one by the old canary, of which one at a time waits", () => {
    const { registered, reclaim } = toldRegistry();
    let now = 100;
    const counter = new CollectionCounter(undefined, () => now);
    for (let partial = 0; partial < 5; partial++) reclaim("young");
    expect(counter.read()).toEqual({ all: 5, full: 0, fullAtMs: [] });
    // The first one, dropped, and the one held in its place: later partial collections drop no more.
    expect(registered.filter((kind) => kind === "old")).toHaveLength(2);
    now = 4100;
    reclaim("young");
    reclaim("old");
    reclaim("old");
    expect(counter.read()).toEqual({ all: 6, full: 2, fullAtMs: [4000, 4000] });
    expect(formatCollections("page", counter.read(), 60)).toBe("collections (page), 60 s: 6, 2 full (at 4 s, 4 s)");
  });
});

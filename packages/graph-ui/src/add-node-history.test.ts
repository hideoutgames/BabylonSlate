import { describe, expect, it } from "vitest";
import {
  AddNodeHistory,
  HALF_LIFE_DAYS,
  MAX_CONTEXTS,
  MAX_PICKS_PER_CONTEXT,
  addNodeHistoryContexts,
  type AddNodeHistoryBackend,
  type AddNodeHistoryContexts,
  type AddNodeHistoryRecord,
} from "./add-node-history";
import type { SerializedPin } from "./graph-types";

const DAY_MS = 86_400_000;

function fakeBackend(initial: unknown[] = []) {
  const saved = new Map<string, AddNodeHistoryRecord>(
    initial.map((record) => [(record as AddNodeHistoryRecord).key, record as AddNodeHistoryRecord]),
  );
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let gated = false;
  const backend: AddNodeHistoryBackend = {
    loadAll: async () => {
      if (gated) await gate;
      return [...saved.values()] as AddNodeHistoryRecord[];
    },
    write: async (put, remove) => {
      for (const record of put) saved.set(record.key, structuredClone(record));
      for (const key of remove) saved.delete(key);
    },
    clear: async () => saved.clear(),
  };
  return {
    backend,
    saved,
    holdLoad: () => {
      gated = true;
      return release;
    },
  };
}

function clock(day = 20_000) {
  const time = { now: day * DAY_MS };
  return { time, now: () => time.now };
}

const nodes = (...ids: string[]) => ids.map((id) => ({ id }));
const ids = (list: Array<{ id: string }>) => list.map((node) => node.id);

/** Contexts of a pin dragged in a graph scope: the pin, its type, the scope. */
const pinAt = (pin: string, type = "float", scope = "material"): AddNodeHistoryContexts =>
  ({ exact: `${scope}|${pin}`, type: `${scope}|${type}`, scope });
const noPin = (scope = "material"): AddNodeHistoryContexts => ({ scope });

describe("addNodeHistoryContexts", () => {
  const pin: SerializedPin = { id: "out", name: "Out", kind: "data", direction: "out", type: { kind: "float" } };

  it("keys a dragged pin by node type and pin, by type kind and direction, and by scope", () => {
    expect(addNodeHistoryContexts("material", pin, "const.float")).toEqual({
      exact: 'material|const.float|out|out|{"kind":"float"}',
      type: "material|out|float",
      scope: "material",
    });
    expect(addNodeHistoryContexts("material", pin)).toEqual({ type: "material|out|float", scope: "material" });
    expect(addNodeHistoryContexts("script")).toEqual({ scope: "script" });
  });
});

describe("AddNodeHistory", () => {
  it("promotes a node picked twice from the same pin, not once, and not yet at another pin of its type", () => {
    const history = new AddNodeHistory(fakeBackend().backend, clock().now);
    const ordered = nodes("branch", "print", "delay");
    expect(ids(history.rank(pinAt("a"), ordered))).toEqual(["branch", "print", "delay"]);
    // One pick: 1 + 0.5 + 0.25 = 1.75.
    history.record(pinAt("a"), "delay");
    expect(ids(history.rank(pinAt("a"), ordered))).toEqual(["branch", "print", "delay"]);
    // Two: 3.5.
    history.record(pinAt("a"), "delay");
    expect(ids(history.rank(pinAt("a"), ordered))).toEqual(["delay", "branch", "print"]);
    // Another pin of the type: 0.5 × 2 + 0.25 × 2 = 1.5.
    expect(ids(history.rank(pinAt("b"), ordered))).toEqual(["branch", "print", "delay"]);
  });

  it("promotes a node at a pin after three picks from other pins of its type, never from another type", () => {
    const history = new AddNodeHistory(fakeBackend().backend, clock().now);
    const ordered = nodes("branch", "delay");
    history.record(pinAt("b"), "delay");
    history.record(pinAt("c"), "delay");
    // 0.75 per pick elsewhere: 1.5 after two.
    expect(ids(history.rank(pinAt("a"), ordered))).toEqual(["branch", "delay"]);
    history.record(pinAt("c"), "delay");
    // 2.25 after three.
    expect(ids(history.rank(pinAt("a"), ordered))).toEqual(["delay", "branch"]);
    // A vector pin shares only the scope: 0.25 × 3.
    expect(ids(history.rank(pinAt("v", "vec3"), ordered))).toEqual(["branch", "delay"]);
  });

  it("blends the scope's picks made without a pin, a quarter each", () => {
    const history = new AddNodeHistory(fakeBackend().backend, clock().now);
    for (let pick = 0; pick < 4; pick++) history.record(noPin(), "multiply");
    history.record(pinAt("a"), "add");
    expect(Object.fromEntries(history.scores(noPin()))).toEqual({ multiply: 1, add: 0.25 });
    expect(Object.fromEntries(history.scores(pinAt("a")))).toEqual({ multiply: 1, add: 1.75 });
    expect(history.scores(noPin("script")).size).toBe(0);
    // Eight no-pin picks reach the promotion score at a pin: 0.25 × 8 = 2.
    const ordered = nodes("add", "multiply");
    for (let pick = 0; pick < 3; pick++) history.record(noPin(), "multiply");
    expect(ids(history.rank(pinAt("z", "vec2"), ordered))).toEqual(["add", "multiply"]);
    history.record(noPin(), "multiply");
    expect(ids(history.rank(pinAt("z", "vec2"), ordered))).toEqual(["multiply", "add"]);
  });

  it("orders promoted nodes by score, keeps the default order for ties, and caps the promoted rows", () => {
    const history = new AddNodeHistory(fakeBackend().backend, clock().now);
    const ordered = nodes("a", "b", "c", "d", "e", "f", "g", "h");
    for (const id of ["h", "g", "f", "e", "d", "c"]) {
      history.record(pinAt("pin"), id);
      history.record(pinAt("pin"), id);
    }
    history.record(pinAt("pin"), "h");
    expect(ids(history.rank(pinAt("pin"), ordered))).toEqual(["h", "c", "d", "e", "f", "a", "b", "g"]);
  });

  it("only promotes nodes that are still offered", () => {
    const history = new AddNodeHistory(fakeBackend().backend, clock().now);
    history.record(pinAt("pin"), "removed");
    history.record(pinAt("pin"), "removed");
    expect(ids(history.rank(pinAt("pin"), nodes("a", "b")))).toEqual(["a", "b"]);
  });

  it("lets old picks fade below the promotion threshold", () => {
    const { time, now } = clock();
    const history = new AddNodeHistory(fakeBackend().backend, now);
    history.record(pinAt("pin"), "delay");
    history.record(pinAt("pin"), "delay");
    // One half-life later 3.5 has decayed to 1.75.
    time.now += HALF_LIFE_DAYS * DAY_MS;
    expect(history.scores(pinAt("pin")).get("delay")).toBe(1.75);
    expect(ids(history.rank(pinAt("pin"), nodes("print", "delay")))).toEqual(["print", "delay"]);
    history.record(pinAt("pin"), "delay");
    expect(ids(history.rank(pinAt("pin"), nodes("print", "delay")))).toEqual(["delay", "print"]);
  });

  it("keeps only the strongest picks per context", async () => {
    const { backend, saved } = fakeBackend();
    const history = new AddNodeHistory(backend, clock().now);
    history.record(pinAt("pin"), "favourite");
    for (let index = 0; index < MAX_PICKS_PER_CONTEXT; index++) {
      history.record(pinAt("pin"), "favourite");
      history.record(pinAt("pin"), `node-${index}`);
    }
    await history.flush();
    for (const key of ["material|pin", "material|float", "material"]) {
      const picks = Object.keys(saved.get(key)!.picks);
      expect(picks).toHaveLength(MAX_PICKS_PER_CONTEXT);
      expect(picks).toContain("favourite");
      expect(picks).toContain(`node-${MAX_PICKS_PER_CONTEXT - 1}`);
      expect(picks).not.toContain("node-0");
    }
  });

  it("evicts the least recently used context beyond the limit, never the shared keys a pick refreshes", async () => {
    const { backend, saved } = fakeBackend();
    const history = new AddNodeHistory(backend, clock().now);
    const at = (index: number): AddNodeHistoryContexts => ({ exact: `pin-${index}`, scope: "scope" });
    // The scope key is created first but every pick refreshes it: pin-0 and pin-1 go, then
    // re-picking pin-0 and a new pin evict pin-2 and pin-3.
    for (let index = 0; index <= MAX_CONTEXTS; index++) history.record(at(index), "a");
    history.record(at(0), "a");
    history.record(at(MAX_CONTEXTS + 1), "a");
    await history.flush();
    expect(saved.size).toBe(MAX_CONTEXTS);
    expect(saved.has("scope")).toBe(true);
    expect(saved.has("pin-0")).toBe(true);
    expect([1, 2, 3].map((index) => saved.has(`pin-${index}`))).toEqual([false, false, false]);
    expect(saved.has("pin-4")).toBe(true);
  });

  it("saves every context of a pick and restores them through the backend", async () => {
    const day = 20_000;
    const { backend, saved } = fakeBackend();
    const history = new AddNodeHistory(backend, clock(day).now);
    history.record(pinAt("a"), "delay");
    history.record(noPin(), "print");
    await history.flush();
    expect(Object.fromEntries([...saved].map(([key, record]) => [key, record.picks]))).toEqual({
      "material|a": { delay: [1, day] },
      "material|float": { delay: [1, day] },
      material: { print: [1, day], delay: [1, day] },
    });
    const restored = new AddNodeHistory(backend, clock(day).now);
    await restored.load();
    expect(Object.fromEntries(restored.scores(pinAt("a")))).toEqual({ delay: 1.75, print: 0.25 });
  });

  it("restores saved picks, skips unreadable records, and keeps picks made while loading", async () => {
    const day = 20_000;
    const { backend, holdLoad } = fakeBackend([
      { key: "material|pin", day, picks: { delay: [2, day] } },
      { key: "material|late", day, picks: { print: [5, day] } },
      { key: "material|broken", day, picks: { print: "many" } },
      "not a record",
    ]);
    const release = holdLoad();
    const history = new AddNodeHistory(backend, clock(day).now);
    const loading = history.load();
    history.record(pinAt("late"), "branch");
    history.record(pinAt("late"), "branch");
    release();
    await loading;
    expect(ids(history.rank(pinAt("pin"), nodes("print", "delay")))).toEqual(["delay", "print"]);
    // The record made while loading wins over the saved one for the same key.
    expect(ids(history.rank(pinAt("late"), nodes("print", "branch")))).toEqual(["branch", "print"]);
    expect(ids(history.rank(pinAt("broken"), nodes("x", "print")))).toEqual(["x", "print"]);
  });

  it("clears memory and saved history, ignoring a load that finishes afterwards", async () => {
    const day = 20_000;
    const { backend, saved, holdLoad } = fakeBackend([
      { key: "material|pin", day, picks: { delay: [3, day] } },
    ]);
    const release = holdLoad();
    const history = new AddNodeHistory(backend, clock(day).now);
    const loading = history.load();
    await history.clear();
    release();
    await loading;
    expect(history.isEmpty()).toBe(true);
    expect(saved.size).toBe(0);
    expect(ids(history.rank(pinAt("pin"), nodes("print", "delay")))).toEqual(["print", "delay"]);
  });
});

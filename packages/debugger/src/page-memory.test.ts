import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALLOCATION_REPORT_MS } from "./allocation-account";
import { createPageMemoryCounters } from "./page-memory";

describe("the page's memory counters", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("log the page's table and the worker's while allocations is on, and put everything back once it is off", () => {
    const logs: string[] = [], counters = createPageMemoryCounters((text) => logs.push(text)), plain = ArrayBuffer;
    expect(counters.receive({ type: "setAllocationAccountDebug", enabled: true } as never)).toBe(true);
    expect(globalThis.ArrayBuffer).not.toBe(plain);
    vi.advanceTimersByTime(ALLOCATION_REPORT_MS);
    counters.receive({ type: "allocationReport", text: "worker table" } as never);
    expect(logs).toHaveLength(2);
    expect(logs[0]).toContain("page");
    expect(Object.keys(counters.reports())).toEqual(["page", "worker"]);
    counters.receive({ type: "setAllocationAccountDebug", enabled: false } as never);
    vi.advanceTimersByTime(ALLOCATION_REPORT_MS * 2);
    expect([logs.length, globalThis.ArrayBuffer]).toEqual([2, plain]);
  });

  it("count the collections of both threads while asked, and leave other commands alone", () => {
    const counters = createPageMemoryCounters(() => {}), counts = { any: 3, full: 1 } as never;
    expect([counters.receive({ type: "print" }), counters.collections()]).toEqual([false, null]);
    counters.receive({ type: "setCollectionCountDebug", enabled: true } as never);
    counters.receive({ type: "collectionCount", counts } as never);
    expect(counters.collections()).toMatchObject({ worker: counts });
    counters.stop();
    expect(counters.collections()).toBeNull();
  });
});

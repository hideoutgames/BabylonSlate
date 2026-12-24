import { describe, expect, it } from "vitest";
import { mapWithConcurrency } from "./map-with-concurrency";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));

describe("mapWithConcurrency", () => {
  it("starts items in order and never runs more than the limit at once", async () => {
    const started: number[] = [];
    let running = 0, most = 0;
    await mapWithConcurrency([0, 1, 2, 3, 4, 5, 6], 3, async (item) => {
      started.push(item);
      most = Math.max(most, ++running);
      await tick();
      running -= 1;
    });
    expect(started).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(most).toBe(3);
    await mapWithConcurrency([], 3, () => Promise.reject(new Error("no item to run")));
  });

  it("starts nothing after a failure and reports it once what was under way has ended", async () => {
    const started: number[] = [], ended: number[] = [];
    const run = mapWithConcurrency([0, 1, 2, 3, 4], 2, async (item) => {
      started.push(item);
      if (item === 0) throw new Error("first");
      await tick();
      ended.push(item);
      throw new Error("second");
    });
    await expect(run).rejects.toThrow("first");
    expect(started).toEqual([0, 1]);
    expect(ended).toEqual([1]);
  });
});

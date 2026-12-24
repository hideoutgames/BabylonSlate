import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engineFrameBackpressure } from "./frame-backpressure";
import { readPixelsBehindFence, submitGpuFence } from "./gpu-fence";
import { submitPresentedFrame } from "./presented-frame";
import { losableContext } from "./test-support/losable-context";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("a fence of a graphics context that is lost", () => {
  it("answers that its context is lost, before and after a restore, and is neither asked for nor freed in the restored one", () => {
    const { engine, foreign, live, lose, restore, pass } = losableContext();
    const fence = submitGpuFence(engine)!;
    expect(fence.poll()).toBe("pending");
    lose();
    expect(fence.poll()).toBe("lost");
    restore();
    pass();
    expect([fence.lost, fence.poll()]).toEqual([true, "lost"]);
    fence.dispose();
    expect(foreign).toEqual([]);
    // One of the restored context waits and goes as ever.
    const next = submitGpuFence(engine)!;
    expect(live.size).toBe(1);
    expect([next.lost, next.poll()]).toEqual([false, "passed"]);
    next.dispose();
    expect(live.size).toBe(0);
  });

  it("is not made in a lost context, nor is a pixel read of one kept waiting", async () => {
    const { engine, foreign, live, lose, restore } = losableContext();
    lose();
    expect(submitGpuFence(engine)).toBeNull();
    const read = readPixelsBehindFence(engine, 1, 1, new Uint8Array(4));
    expect(await read).toBeNull();
    restore();
    expect([foreign, live.size]).toEqual([[], 0]);
  });

  it("holds back no frame of the restored context, though the last frames before the loss left theirs unfinished", () => {
    const { engine, foreign, live, lose, restore } = losableContext();
    const gate = engineFrameBackpressure(engine);
    const frame = () => {
      const rendered = gate.admit();
      engine.frameId += 1;
      engine.onEndFrameObservable.notifyObservers(engine);
      return rendered;
    };
    expect([frame(), frame(), frame()]).toEqual([true, true, false]);
    lose();
    restore();
    expect([frame(), frame(), frame()]).toEqual([true, true, false]);
    expect(live.size).toBe(2);
    expect(foreign).toEqual([]);
  });

  it("ends a pixel read with no pixels, though the context was restored before the read asked again", async () => {
    const { engine, foreign, lose, restore } = losableContext();
    const read = readPixelsBehindFence(engine, 1, 1, new Uint8Array(4));
    await vi.advanceTimersByTimeAsync(10);
    lose();
    restore();
    await vi.advanceTimersByTimeAsync(10);
    expect(await read).toBeNull();
    expect(foreign).toEqual([]);
  });

  it("rejects a presented frame as lost, though the context was restored before it asked again", async () => {
    const { engine, foreign, lose, restore, pass } = losableContext();
    const presented = expect(submitPresentedFrame(engine, () => {}).completed).rejects.toThrow("Rendering context was lost");
    lose();
    restore();
    pass();
    await vi.advanceTimersByTimeAsync(10);
    await presented;
    expect(foreign).toEqual([]);
  });
});

it("reads pixels once the GPU has drawn them, and frees what the read made", async () => {
  const { engine, live, pass } = losableContext();
  const out = new Float32Array(4);
  let read: Float32Array | null | undefined;
  void readPixelsBehindFence(engine, 1, 1, out).then((pixels) => { read = pixels; });
  await vi.advanceTimersByTimeAsync(20);
  expect([read, live.size]).toEqual([undefined, 2]);
  pass();
  await vi.advanceTimersByTimeAsync(10);
  expect(read).toBe(out);
  expect([...out]).toEqual([1, 1, 1, 1]);
  expect(live.size).toBe(0);
});

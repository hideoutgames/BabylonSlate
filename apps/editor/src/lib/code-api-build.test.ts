import { afterEach, describe, expect, it, vi } from "vitest";

/** A fresh copy of the module, so each case starts before the session's build. */
async function freshCodeApi() {
  vi.resetModules();
  return await import("./code-api");
}

type Idle = (callback: (deadline: { timeRemaining(): number }) => void) => number;

afterEach(() => {
  delete (globalThis as { requestIdleCallback?: Idle }).requestIdleCallback;
});

describe("the node API build", () => {
  it("runs in idle slices, a few nodes each, until it is done", async () => {
    const slices: Array<() => void> = [];
    let remaining = 0;
    (globalThis as { requestIdleCallback?: Idle }).requestIdleCallback = (callback) => {
      slices.push(() => callback({ timeRemaining: () => remaining-- }));
      return slices.length;
    };
    const { scheduleCodeNodeApiBuild, codeNodeApiReady } = await freshCodeApi();
    const built = scheduleCodeNodeApiBuild();
    expect(codeNodeApiReady()).toBe(false);
    // Each slice has time for a few nodes only.
    let ran = 0;
    while (!codeNodeApiReady()) {
      remaining = 6;
      slices.shift()!();
      ran++;
    }
    expect(ran).toBeGreaterThan(10);
    expect((await built).functions.length).toBeGreaterThan(600);
  });

  it("is finished at once by a compile or completion that needs it, never built twice", async () => {
    (globalThis as { requestIdleCallback?: Idle }).requestIdleCallback = () => 1;
    const { scheduleCodeNodeApiBuild, codeNodeApi, codeNodeApiReady } = await freshCodeApi();
    const built = scheduleCodeNodeApiBuild();
    expect(scheduleCodeNodeApiBuild()).toBe(built);
    expect(codeNodeApiReady()).toBe(false);
    const api = codeNodeApi();
    expect(await built).toBe(api);
    expect(codeNodeApi()).toBe(api);
    expect(await scheduleCodeNodeApiBuild()).toBe(api);
  });
});

import { describe, expect, it, vi } from "vitest";
import { createPlayerConsoleHost } from "./console-host";

describe("player console host", () => {
  it("coalesces live inspection separately from command responses and settles on stop", async () => {
    const controls: unknown[] = [];
    const host = createPlayerConsoleHost({
      post: (control) => controls.push(control),
    });
    const first = host.inspectWorld();
    const repeated = host.inspectWorld();
    const command = host.execute("pause");
    expect(controls).toEqual([
      { type: "inspect" },
      { type: "console", line: "pause" },
    ]);
    host.receive({ type: "consoleResult", success: true, output: "Paused" });
    host.receive({
      type: "inspectSnapshot",
      snapshot: { tickIndex: 42, nodes: [] },
    });
    expect(await first).toEqual({ tickIndex: 42, nodes: [] });
    expect(await repeated).toEqual({ tickIndex: 42, nodes: [] });
    expect((await command).output).toBe("Paused");
    const pending = host.inspectWorld();
    host.dispose();
    expect(await pending).toEqual({ tickIndex: 0, nodes: [] });
    expect(await host.inspectWorld()).toEqual({ tickIndex: 0, nodes: [] });
    expect(controls).toHaveLength(3);
  });

  it("rejects a failed inspection instead of reporting an empty world", async () => {
    const host = createPlayerConsoleHost({
      post: () => { throw new Error("inspect failed"); },
    });
    await expect(host.inspectWorld()).rejects.toThrow("inspect failed");
  });

  it("rejects an unanswered worker inspection and asks again next time", async () => {
    vi.useFakeTimers();
    try {
      const controls: unknown[] = [];
      const host = createPlayerConsoleHost({ post: (control) => controls.push(control), inspectTimeoutMs: 50 });
      const unanswered = host.inspectWorld();
      const rejected = expect(unanswered).rejects.toThrow(/did not answer/);
      await vi.advanceTimersByTimeAsync(50);
      await rejected;
      const next = host.inspectWorld();
      expect(controls).toEqual([{ type: "inspect" }, { type: "inspect" }]);
      host.receive({ type: "inspectSnapshot", snapshot: { tickIndex: 7, nodes: [] } });
      expect(await next).toEqual({ tickIndex: 7, nodes: [] });
    } finally { vi.useRealTimers(); }
  });

  it("keeps the worker's responses paired with the commands it was sent", async () => {
    const controls: unknown[] = [];
    const host = createPlayerConsoleHost({
      post: (control) => controls.push(control),
    });
    const first = host.execute("pause");
    const second = host.execute("step");
    expect(controls).toEqual([
      { type: "console", line: "pause" },
      { type: "console", line: "step" },
    ]);
    host.receive({ type: "consoleResult", success: true, output: "paused" });
    host.receive({ type: "consoleResult", success: true, output: "step" });
    expect(await first).toEqual({ success: true, output: "paused" });
    expect(await second).toEqual({ success: true, output: "step" });
  });

  it("settles pending commands when playback stops and prevents later execution", async () => {
    const post = vi.fn();
    const host = createPlayerConsoleHost({ post });
    const pending = host.execute("help");
    host.dispose();
    expect(await pending).toEqual({
      success: false,
      output: "Play session stopped",
    });
    expect((await host.execute("resume")).success).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
  });
});

import { describe, expect, it } from "vitest";
import {
  SessionDiagnosticAggregator,
} from "./diagnostics";
import {
  assetGuidFromSourceUrl,
  mapStackToAnchor,
  type AnchorEntry,
} from "./stack-map";
import { createInProcessRuntime } from "./driver";
import { encodeInputEvents } from "@haptic/input";

describe("diagnostics aggregator", () => {
  it("dedupes by code/asset/node, keeps the first message, and caps entries", () => {
    const agg = new SessionDiagnosticAggregator(2);
    agg.push({
      code: "a",
      message: "one",
      severity: "error",
      assetGuid: "g",
      nodeId: "n",
      frameId: 1,
    });
    agg.push({
      code: "a",
      message: "two",
      severity: "error",
      assetGuid: "g",
      nodeId: "n",
      frameId: 2,
    });
    agg.push({
      code: "b",
      message: "other",
      severity: "error",
      frameId: 3,
    });
    agg.push({
      code: "c",
      message: "dropped",
      severity: "error",
      frameId: 4,
    });
    expect(agg.entries()).toHaveLength(2);
    expect(agg.entries()[0]).toMatchObject({
      message: "one",
      count: 2,
      firstFrameId: 1,
      lastFrameId: 2,
    });
    expect(agg.droppedCount()).toBe(1);
  });

  it("keeps different errors from one Code asset apart, by line and column or by message, and counts true repeats", () => {
    // A Code asset's uncaught errors carry the asset and the body line, never a node.
    const agg = new SessionDiagnosticAggregator();
    const code = (message: string, frameId: number, at?: { bodyLine: number; bodyColumn: number }) =>
      agg.push({ code: "runtime.uncaught", message, severity: "error", assetGuid: "player-code", frameId, ...at });
    code("Cannot read properties of undefined (reading 'x')", 1, { bodyLine: 12, bodyColumn: 4 });
    code("enemy.die is not a function", 2, { bodyLine: 40, bodyColumn: 8 });
    code("Cannot read properties of undefined (reading 'x')", 3, { bodyLine: 12, bodyColumn: 4 });
    code("Index 9 is out of range", 4, { bodyLine: 40, bodyColumn: 20 });
    code("No line A", 5);
    code("No line B", 6);
    code("No line A", 7);
    expect(agg.entries().map(({ message, count, bodyLine }) => ({ message, count, bodyLine }))).toEqual([
      { message: "Cannot read properties of undefined (reading 'x')", count: 2, bodyLine: 12 },
      { message: "enemy.die is not a function", count: 1, bodyLine: 40 },
      { message: "Index 9 is out of range", count: 1, bodyLine: 40 },
      { message: "No line A", count: 2, bodyLine: undefined },
      { message: "No line B", count: 1, bodyLine: undefined },
    ]);
  });
});

describe("stack map helpers", () => {
  it("extracts asset guid and maps stacks", () => {
    expect(assetGuidFromSourceUrl("haptic:///abc.js")).toBe("abc");
    const tables = new Map<string, readonly AnchorEntry[]>([
      [
        "abc",
        [{ line: 1, column: 0, assetGuid: "abc", graphId: "g", nodeId: "n1" }],
      ],
    ]);
    const hit = mapStackToAnchor(
      "Error: x\n    at run (haptic:///abc.js:2:1)",
      tables,
    );
    expect(hit?.nodeId).toBe("n1");
  });
  it.each([
    "at run (haptic:///AnimGraph:asset:rule.js:8:2)",
    "run@haptic:///AnimGraph:asset:rule.js:8:2",
  ])("maps qualified script identities in browser stack frames: %s", (frame) => {
    const anchor = { line: 8, column: 1, assetGuid: "asset", graphId: "rule", nodeId: "loop" };
    expect(mapStackToAnchor(`InfiniteLoopError: Infinite loop detected\n${frame}`,
      new Map([["AnimGraph:asset:rule", [anchor]]]))).toEqual(anchor);
  });

});

describe("runtime driver extras", () => {
  it("pauses, runs frames with a clamped delta, and reports errors", () => {
    const runtime = createInProcessRuntime({ seed: 3, maxActors: 4 });
    runtime.start();
    runtime.pause();
    runtime.tick();
    runtime.frame(1 / 60);
    expect(runtime.getWorld().clock.tickIndex).toBe(0);
    runtime.resume();
    // The first frame after Resume spans the pause: it runs, but carries none of that time.
    runtime.frame(1);
    expect(runtime.getWorld().clock).toMatchObject({ tickIndex: 1, dt: 0 });
    // A long frame carries at most four fixed steps of time.
    runtime.frame(1);
    expect(runtime.getWorld().clock).toMatchObject({ tickIndex: 2, dt: 4 / 60 });
    runtime.pushInputBuffer(
      encodeInputEvents([
        { kind: "key", tick: 0, code: "KeyA", phase: "down" },
      ]),
    );
    runtime.registerAnchors("fix", [
      {
        line: 1,
        column: 0,
        assetGuid: "fix",
        graphId: "g",
        nodeId: "n",
      },
    ]);
    const err = new Error("boom");
    err.stack = "Error: boom\n    at x (haptic:///fix.js:1:1)";
    const diag = runtime.reportError(err);
    expect(diag?.nodeId).toBe("n");
    expect(runtime.executeConsoleCommand("dumplog").output).toContain("boom");
    runtime.stop();
  });
});

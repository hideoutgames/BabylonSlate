import { describe, expect, it } from "vitest";
import type { TracePayload } from "@haptic/debugger";
import {
  asTracePayload,
  collectTraceLogWindow,
  frameTickMs,
  filterTraceLogs,
  traceLoss,
} from "./trace-view";

const payload: TracePayload = {
  seed: 1,
  retention: { byteBudget: 1024, droppedFrames: 0, complete: true, stopReason: "requested" },
  frames: [
    {
      tickIndex: 1,
      deltaSeconds: 1 / 60,
      physicsSteps: 1,
      physicsAlpha: 1,
      timeDilation: 1,
      scriptMs: 1,
      physicsMs: 0.5,
      logs: [{ severity: "log", category: "game", message: "first" }],
      prints: [{ message: "print-a", key: "a" }],
    },
    {
      tickIndex: 2,
      deltaSeconds: 1 / 120,
      physicsSteps: 0,
      physicsAlpha: 1,
      timeDilation: 1,
      scriptMs: 2,
      physicsMs: 1,
      logs: [{ severity: "log", category: "game", message: "second" }],
      prints: [],
    },
  ],
};

describe("trace view helpers", () => {
  it("accepts a TracePayload-shaped document", () => {
    expect(asTracePayload(payload)?.seed).toBe(1);
    expect(asTracePayload({ name: "nope" })).toBeNull();
    // The host's paced frame interval, when it added one, is a positive number.
    expect(asTracePayload({ ...payload, frameIntervalMs: 1000 / 120 })?.frameIntervalMs).toBe(1000 / 120);
    for (const frameIntervalMs of [0, -1, "8"]) expect(asTracePayload({ ...payload, frameIntervalMs })).toBeNull();
  });

  it("requires valid retention metadata and each frame's delta, physics steps and time dilation", () => {
    const retention = {
      byteBudget: 1024,
      droppedFrames: 1,
      complete: false,
      stopReason: "oversized-frame",
    };
    expect(asTracePayload({ ...payload, retention })?.retention).toEqual(retention);
    expect(asTracePayload({ ...payload, retention: null })).toBeNull();
    expect(asTracePayload({ ...payload, retention: undefined })).toBeNull();
    expect(asTracePayload({ ...payload, frames: [{ ...payload.frames[0]!, timeDilation: undefined }] })).toBeNull();
    expect(asTracePayload({ ...payload, frames: [{ ...payload.frames[0]!, deltaSeconds: undefined }] })).toBeNull();
    expect(asTracePayload({ ...payload, frames: [{ ...payload.frames[0]!, physicsSteps: 0.5 }] })).toBeNull();
    expect(asTracePayload({ ...payload, frames: [{ ...payload.frames[0]!, physicsAlpha: undefined }] })).toBeNull();
    expect(asTracePayload({ ...payload, frames: [{ ...payload.frames[0]!, physicsAlpha: 1.5 }] })).toBeNull();
    for (const invalid of [
      { byteBudget: -1 },
      { droppedFrames: 0.5 },
      { complete: "false" },
      { stopReason: "unknown" },
      { complete: true },
    ]) {
      expect(asTracePayload({ ...payload, retention: { ...retention, ...invalid } })).toBeNull();
    }
  });

  it("filters logs and prints to a window ending at the scrubber", () => {
    expect(
      collectTraceLogWindow(payload, 0, 30).map((line) => line.text),
    ).toEqual(["first", "print-a"]);
    expect(
      collectTraceLogWindow(payload, 1, 1).map((line) => line.text),
    ).toEqual(["second"]);
    expect(
      collectTraceLogWindow(payload, 1, 30).map((line) => line.text),
    ).toEqual(["first", "print-a", "second"]);
  });

  it("sums script and physics for graph height", () => {
    expect(frameTickMs(payload.frames[1]!)).toBe(3);
  });

  it("retains log source metadata and filters severity, category and print keys", () => {
    const lines = collectTraceLogWindow(payload, 1);
    expect(lines[0]).toMatchObject({
      frameIndex: 0,
      tickIndex: 1,
      kind: "log",
      severity: "log",
      category: "game",
    });
    expect(
      filterTraceLogs(lines, "game", "all").map((line) => line.text),
    ).toEqual(["first", "second"]);
    expect(
      filterTraceLogs(lines, "print-a", "all").map((line) => line.key),
    ).toEqual(["a"]);
    // Words in another order find the same line.
    expect(filterTraceLogs(lines, "second game", "all").map((line) => line.text)).toEqual(["second"]);
    const mixed = [{ ...lines[0]!, severity: "error" }, { ...lines[0]!, severity: "warn" }, lines[0]!];
    expect(filterTraceLogs(mixed, "", "errors")).toEqual([mixed[0]]);
    expect(filterTraceLogs(mixed, "", "warnings")).toEqual([mixed[1]]);
  });

  it("says what a memory budget did not keep, and nothing for a whole trace", () => {
    const kept = (retention: object) => traceLoss({ ...payload, retention: { ...payload.retention, complete: false, ...retention } });
    expect(kept({ droppedFrames: 12 })).toBe("First 12 ticks not kept");
    expect(kept({ droppedFrames: 1 })).toBe("First 1 tick not kept");
    expect(kept({ droppedFrames: 0 })).toBe("Incomplete");
    expect(kept({ complete: true, droppedFrames: 0 })).toBeNull();
  });

  it("rejects malformed frame content instead of crashing a dock", () => {
    expect(asTracePayload({ ...payload, frames: [null] })).toBeNull();
    expect(
      asTracePayload({
        ...payload,
        frames: [{ ...payload.frames[0], logs: [null] }],
      }),
    ).toBeNull();
  });
});

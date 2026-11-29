import { describe, expect, it } from "vitest";
import { TraceRecorder, type TraceFrame } from "./trace-recorder";

function frame(tickIndex: number, snapshotText?: string): TraceFrame {
  return {
    tickIndex,
    deltaSeconds: 0.5,
    physicsSteps: 1,
    physicsAlpha: 1,
    timeDilation: 1,
    scriptMs: 0,
    physicsMs: 0,
    logs: [],
    prints: [],
    ...(snapshotText === undefined ? {} : { snapshotText }),
  };
}

describe("TraceRecorder", () => {
  it("captures seed, input, stats, logs and snapshots while recording", () => {
    const recorder = new TraceRecorder({ byteBudget: 64 * 1024 });
    recorder.start({ seed: 7 });
    recorder.recordFrame({
      tickIndex: 1,
      deltaSeconds: 1 / 30,
      physicsSteps: 2,
      physicsAlpha: 1,
      timeDilation: 1,
      scriptMs: 1.5,
      physicsMs: 0.5,
      logs: [{ severity: "log", category: "game", message: "tick" }],
      prints: [],
      snapshotText: "tick=1",
      inputEvents: [{ type: "key", code: "KeyW", down: true, tick: 1 }],
      bt: [
        {
          slotId: 0,
          status: "running",
          btNodeId: "wait",
          lastResults: { wait: "running" },
          blackboard: { alert: false },
          stack: [{ nodeId: "wait", childIndex: 0, opened: true }],
        },
      ],
    });
    const payload = recorder.stop();
    expect(payload).not.toBeNull();
    expect(payload!.seed).toBe(7);
    expect(payload).not.toHaveProperty("dt");
    expect(payload!.frames[0]).toMatchObject({ deltaSeconds: 1 / 30, physicsSteps: 2 });
    expect(payload!.frames).toHaveLength(1);
    expect(payload!.frames[0]?.snapshotText).toBe("tick=1");
    expect(payload!.frames[0]?.inputEvents?.[0]).toMatchObject({ code: "KeyW" });
    expect(payload!.frames[0]?.bt?.[0]).toMatchObject({
      btNodeId: "wait",
      blackboard: { alert: false },
    });
    expect(payload!.retention).toEqual({
      byteBudget: 64 * 1024, droppedFrames: 0, complete: true, stopReason: "requested",
    });
  });

  it("is a no-op when not recording", () => {
    const recorder = new TraceRecorder();
    recorder.recordFrame({
      tickIndex: 0,
      deltaSeconds: 0,
      physicsSteps: 0,
      physicsAlpha: 1,
      timeDilation: 1,
      scriptMs: 0,
      physicsMs: 0,
      logs: [],
      prints: [],
    });
    expect(recorder.stop()).toBeNull();
  });

  it("keeps the frames of a running recording when start is requested again", () => {
    const recorder = new TraceRecorder({ byteBudget: 64 * 1024 });
    expect(recorder.start({ seed: 1 })).toBe(true);
    recorder.recordFrame(frame(1));
    expect(recorder.start({ seed: 2 })).toBe(false);
    recorder.recordFrame(frame(2));
    const payload = recorder.stop();
    expect(payload).toMatchObject({ seed: 1 });
    expect(payload?.frames.map((entry) => entry.tickIndex)).toEqual([1, 2]);
  });

  it("retains a multi-megabyte recording with the default budget", () => {
    const recorder = new TraceRecorder();
    recorder.start({ seed: 7 });
    const snapshotText = "x".repeat(512 * 1024);
    for (let tick = 1; tick <= 16; tick++) {
      recorder.recordFrame(frame(tick, snapshotText));
    }
    const payload = recorder.stop()!;
    expect(payload.frames).toHaveLength(16);
    expect(payload.frames[0]?.tickIndex).toBe(1);
    expect(payload.frames.at(-1)?.snapshotText).toBe(snapshotText);
  });

  it.each([
    { byteBudget: 403, retained: [2, 3] },
    { byteBudget: 402, retained: [3] },
  ])(
    "evicts oldest frames at the $byteBudget-byte boundary and resets between recordings",
    ({ byteBudget, retained }) => {
      const recorder = new TraceRecorder({ byteBudget });
      // Terminal metadata reserves 134 bytes; two 134-byte frames plus their comma fit at 403.
      for (let recording = 0; recording < 2; recording++) {
        recorder.start({ seed: 7 });
        for (let tick = 1; tick <= 3; tick++) recorder.recordFrame(frame(tick));
        const payload = recorder.stop()!;
        expect(payload.frames.map((entry) => entry.tickIndex)).toEqual(retained);
        expect(payload.retention).toEqual({
          byteBudget, droppedFrames: 3 - retained.length, complete: false, stopReason: "requested",
        });
        expect(
          new TextEncoder().encode(JSON.stringify(payload)).byteLength,
        ).toBeLessThanOrEqual(byteBudget);
      }
    },
  );

  it("keeps evicting the oldest frames exactly across thousands of recorded frames", () => {
    // 134 metadata bytes plus two 137-byte four-digit frames and their comma.
    const byteBudget = 409;
    const recorder = new TraceRecorder({ byteBudget });
    recorder.start({ seed: 7 });
    for (let tick = 1; tick <= 5000; tick++) recorder.recordFrame(frame(tick));
    const payload = recorder.stop()!;
    expect(payload.frames.map((entry) => entry.tickIndex)).toEqual([4999, 5000]);
    expect(payload.retention).toEqual({ byteBudget, droppedFrames: 4998, complete: false, stopReason: "requested" });
    expect(new TextEncoder().encode(JSON.stringify(payload)).byteLength).toBeLessThanOrEqual(byteBudget);
  });

  it("accounts for UTF-8 snapshot bytes rather than JavaScript string length", () => {
    const recorder = new TraceRecorder({ byteBudget: 400 });
    recorder.start({ seed: 7 });
    recorder.recordFrame(frame(1, "\u{1F600}".repeat(20)));
    recorder.recordFrame(frame(2, "\u{1F600}".repeat(20)));
    expect(recorder.stop()?.frames.map((entry) => entry.tickIndex)).toEqual([2]);
  });

  // A snapshot is JSON text, so what the budget counts is its escaped size.
  it.each([
    ["quotes and backslashes", '{"name":"C:\\\\temp","quote":"\\""}'],
    ["control characters", "line\nbreak\ttab\r\u0008\u000c\u000b\u0000\u001f\u007f"],
    ["two- and three-byte characters", "é中\u2028\u2029"],
    ["surrogate pairs", "a\u{1F600}\u{10FFFF}b"],
    ["lone surrogates", "\ud800 \udc00 \ud83d\ud83d\ude00 \ude00\ud83d"],
  ])("accepts a frame exactly when its JSON size fits, with %s in the snapshot", (_name, snapshotText) => {
    const encoded = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
    // The smallest budget that accepts a frame: the reserved metadata is the same for every
    // frame at this many digits, so two frames' thresholds differ by their JSON sizes alone.
    const threshold = (entry: TraceFrame) => {
      for (let byteBudget = 200; byteBudget < 900; byteBudget++) {
        const recorder = new TraceRecorder({ byteBudget });
        recorder.start({ seed: 7 });
        recorder.recordFrame(entry);
        if (recorder.isRecording) return byteBudget;
      }
      throw new Error("No budget below 900 bytes accepts the frame.");
    };
    expect(threshold(frame(1, snapshotText)) - threshold(frame(1)))
      .toBe(encoded(frame(1, snapshotText)) - encoded(frame(1)));
  });

  it("stops before an oversized frame can evict complete frames or exceed the retained budget", () => {
    const recorder = new TraceRecorder({ byteBudget: 403 });
    recorder.start({ seed: 7 });
    for (let tick = 1; tick <= 3; tick++) recorder.recordFrame(frame(tick));
    recorder.recordFrame(frame(4, "x".repeat(1024)));
    expect(recorder.isRecording).toBe(false);
    recorder.recordFrame(frame(5));
    const payload = recorder.stop("session-ended")!;
    expect(payload.frames.map((entry) => entry.tickIndex)).toEqual([2, 3]);
    expect(payload.retention).toEqual({
      byteBudget: 403, droppedFrames: 2, complete: false, stopReason: "oversized-frame",
    });
    expect(new TextEncoder().encode(JSON.stringify(payload)).byteLength).toBeLessThanOrEqual(403);
    expect(recorder.stop()).toBeNull();

    recorder.start({ seed: 7 });
    recorder.recordFrame(frame(1));
    const restarted = recorder.stop()!;
    expect(restarted.frames.map((entry) => entry.tickIndex)).toEqual([1]);
    expect(restarted.retention).toEqual({
      byteBudget: 403, droppedFrames: 0, complete: true, stopReason: "requested",
    });
  });

  it("reports an oversized first frame without retaining a truncated frame", () => {
    const recorder = new TraceRecorder({ byteBudget: 270 });
    recorder.start({ seed: 7 });
    recorder.recordFrame(frame(1, "x".repeat(1024)));
    const payload = recorder.stop()!;
    expect(payload.frames).toEqual([]);
    expect(payload.retention).toEqual({
      byteBudget: 270, droppedFrames: 1, complete: false, stopReason: "oversized-frame",
    });
    expect(new TextEncoder().encode(JSON.stringify(payload)).byteLength).toBeLessThanOrEqual(270);
  });

  it("rejects a budget too small to report a complete recording outcome", () => {
    const recorder = new TraceRecorder({ byteBudget: 1 });
    expect(() => recorder.start({ seed: 7 })).toThrow(/metadata/);
    expect(recorder.isRecording).toBe(false);
    expect(recorder.stop()).toBeNull();
  });
});

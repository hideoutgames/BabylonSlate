import { describe, expect, it, vi } from "vitest";
import { MemoryStorageAdapter } from "@haptic/vfs";
import type { TracePayload } from "@haptic/debugger";
import { readTraceDocument } from "@haptic/assets";
import {
  finishPlaySessionWithTrace,
  recordedTraceFileName,
  spillRecordedTraceDocument,
} from "./play-trace-spill";
import type { PlaySessionResult } from "../services/play-session";

const payload: TracePayload = {
  seed: 11,
  retention: { byteBudget: 1024 * 1024, droppedFrames: 0, complete: true, stopReason: "requested" },
  frames: [
    {
      tickIndex: 1,
      deltaSeconds: 1 / 60,
      physicsSteps: 1,
      physicsAlpha: 1,
      timeDilation: 1,
      scriptMs: 1,
      physicsMs: 0.2,
      logs: [],
      prints: [],
      snapshotText: "tick=1",
    },
  ],
};

function baseResult(
  lastTrace: PlaySessionResult["lastTrace"],
): PlaySessionResult {
  return {
    diagnostics: [],
    droppedDiagnostics: 0,
    textureCountBefore: 0,
    released: Promise.resolve({
      textureCountAfter: 0,
      textureLeak: false,
      quarantined: false,
    }),
    runtimeMode: "in-process",
    lastTrace,
  };
}

describe("play trace spill", () => {
  it("names a derived session file from the stop timestamp", () => {
    expect(recordedTraceFileName(1_700_000_000_000)).toBe("session-1700000000000");
  });

  it("writes a .htrace under derived traces and returns a Trace document ref", async () => {
    const derived = new MemoryStorageAdapter("documents");
    await derived.openDocumentsProject("derived-traces");
    const spilled = await spillRecordedTraceDocument({
      derivedStorage: derived,
      projectGuid: "proj-1",
      payload,
      fileName: "session-1",
      documentGuid: "trace-guid",
    });
    expect(spilled.path).toBe("derived/proj-1/traces/session-1.htrace");
    expect(spilled.ref).toEqual({
      kind: "trace",
      path: spilled.path,
      label: "Session 1 Trace",
    });
    const loaded = await readTraceDocument(derived, spilled.path);
    expect(loaded?.payload.seed).toBe(11);
    expect(loaded?.guid).toBe("trace-guid");
  });

  it("runs snapshot stop before session stop so lastTrace is captured", async () => {
    const calls: string[] = [];
    const result = await finishPlaySessionWithTrace({
      executeConsoleCommand: async (line) => {
        calls.push(line);
      },
      stop: () => {
        calls.push("stop");
        return baseResult(payload);
      },
    });
    expect(calls).toEqual(["snapshot stop", "stop"]);
    expect(result.lastTrace?.seed).toBe(11);
  });

  it("stops after two seconds if the Worker never replies, and consumes a late rejection", async () => {
    vi.useFakeTimers();
    try {
      let reject!: (error: Error) => void;
      const reply = new Promise<void>((_resolve, fail) => { reject = fail; });
      const stop = vi.fn(() => baseResult(null));
      const result = finishPlaySessionWithTrace({ executeConsoleCommand: () => reply, stop });
      await vi.advanceTimersByTimeAsync(1_999);
      expect(stop).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect((await result).lastTrace).toBeNull();
      expect(stop).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
      reject(new Error("Worker terminated"));
      await Promise.resolve();
      expect(stop).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("clears the deadline when trace finalization succeeds promptly", async () => {
    vi.useFakeTimers();
    try {
      const stop = vi.fn(() => baseResult(payload));
      expect((await finishPlaySessionWithTrace({ executeConsoleCommand: async () => {}, stop })).lastTrace).toBe(payload);
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(stop).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("waits for diagnostic capture leases to detach before native Stop", async () => {
    let detached!: () => void;
    const releasing = new Promise<void>(resolve => { detached = resolve; });
    const stop = vi.fn(() => baseResult(null));
    const finishing = finishPlaySessionWithTrace({ executeConsoleCommand: async () => {},
      diagnostics: { dispose: () => releasing }, stop });
    await Promise.resolve(); await Promise.resolve();
    expect(stop).not.toHaveBeenCalled();
    detached(); await finishing;
    expect(stop).toHaveBeenCalledOnce();
  });

});

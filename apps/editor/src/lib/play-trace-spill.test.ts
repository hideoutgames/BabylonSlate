import { describe, expect, it, vi } from "vitest";
import { MemoryStorageAdapter } from "@haptic/vfs";
import type { TracePayload } from "@haptic/debugger";
import { readTraceDocument } from "@haptic/assets";
import {
  finishPlaySession,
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
  trace: TracePayload | null,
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
    viewReleased: Promise.resolve(true),
    runtimeMode: "in-process",
    lastTrace: Promise.resolve(trace),
  };
}

describe("play trace spill", () => {
  it("names a trace for when it ended, how long it runs and its ticks", () => {
    const frames = Array.from({ length: 90 }, () => payload.frames[0]!);
    expect(recordedTraceFileName(1_700_000_000_000, { frames })).toBe("trace-1700000000000-1500-90");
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
      label: "session-1",
    });
    const loaded = await readTraceDocument(derived, spilled.path);
    expect(loaded?.payload.seed).toBe(11);
    expect(loaded?.guid).toBe("trace-guid");
  });

  it("stops at once without asking the game anything, leaving no timer", async () => {
    vi.useFakeTimers();
    try {
      const stop = vi.fn(() => baseResult(null));
      const finishing = finishPlaySession({ stop });
      // One microtask for the (idle) diagnostics: no reply from the game is awaited.
      await Promise.resolve();
      expect(stop).toHaveBeenCalledOnce();
      await finishing;
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it("waits for diagnostic capture leases to detach before native Stop", async () => {
    let detached!: () => void;
    const releasing = new Promise<void>(resolve => { detached = resolve; });
    const stop = vi.fn(() => baseResult(null));
    const finishing = finishPlaySession({
      diagnostics: { dispose: () => releasing }, stop });
    await Promise.resolve(); await Promise.resolve();
    expect(stop).not.toHaveBeenCalled();
    detached(); await finishing;
    expect(stop).toHaveBeenCalledOnce();
  });

});

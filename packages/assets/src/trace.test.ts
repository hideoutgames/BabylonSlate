import { describe, expect, it } from "vitest";
import { MemoryStorageAdapter } from "@haptic/vfs";
import {
  decodeTraceDocument,
  encodeTraceDocument,
  isTracePath,
  listTraceDocuments,
  pruneTraceDocuments,
  readTraceDocument,
  TRACE_ASSET_TYPE,
  TRACE_FILE_EXTENSION,
  traceFileName,
  tracePath,
  tracesDir,
  writeTraceDocument,
} from "./trace";
import { readAssetDocumentHeader } from "./asset-document";

describe("trace documents", () => {
  it("round-trips a TracePayload through the .hasset container", async () => {
    const payload = {
      seed: 9,
      retention: { byteBudget: 1024, droppedFrames: 1, complete: false, stopReason: "oversized-frame" },
      frames: [
        {
          tickIndex: 1,
          deltaSeconds: 1 / 60,
          physicsSteps: 1,
          physicsAlpha: 1,
          scriptMs: 1.5,
          physicsMs: 0.4,
          logs: [{ severity: "log", category: "game", message: "tick" }],
          prints: [],
          snapshotText: "tick=1",
        },
      ],
    };
    const bytes = await encodeTraceDocument({
      name: "session",
      guid: "trace-1",
      payload,
    });
    expect(readAssetDocumentHeader(bytes).type).toBe(TRACE_ASSET_TYPE);
    const decoded = await decodeTraceDocument(bytes);
    expect(decoded.payload).toEqual(payload);
    expect(isTracePath("derived/session.htrace")).toBe(true);
    expect(isTracePath("assets/main.scene.hasset")).toBe(false);
  });

  it("writes and reads a derived-data .htrace", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("traces-root");
    const payload = {
      seed: 3,
      frames: [
        {
          tickIndex: 1,
          deltaSeconds: 1 / 60,
          physicsSteps: 1,
          physicsAlpha: 1,
          scriptMs: 2,
          physicsMs: 1,
          logs: [],
          prints: [],
          snapshotText: "tick=1",
        },
      ],
    };
    expect(tracesDir("proj-1")).toBe("derived/proj-1/traces");
    expect(tracePath("proj-1", "session-1")).toBe(
      `derived/proj-1/traces/session-1${TRACE_FILE_EXTENSION}`,
    );
    const path = await writeTraceDocument(storage, "proj-1", "session-1", {
      name: "session-1",
      guid: "trace-guid",
      payload,
    });
    expect(path).toBe(tracePath("proj-1", "session-1"));
    expect(await storage.exists(path)).toBe(true);
    const loaded = await readTraceDocument(storage, path);
    expect(loaded).not.toBeNull();
    expect(loaded?.guid).toBe("trace-guid");
    expect(loaded?.payload).toEqual(payload);
    await expect(readTraceDocument(storage, "missing.htrace")).resolves.toBeNull();
  });

  it("lists the project's recorded traces, newest first", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("traces-root");
    expect(await listTraceDocuments(storage, "project")).toEqual([]);
    const document = { name: "session", guid: "trace", payload: { seed: 1, frames: [] } };
    for (const recordedAt of [1000, 3000, 2000]) {
      await writeTraceDocument(storage, "project", traceFileName({ recordedAt, durationMs: recordedAt / 2 + 0.4, ticks: recordedAt / 100 }), document);
    }
    await storage.writeText(`${tracesDir("project")}/notes.txt`, "not a trace");
    const traces = await listTraceDocuments(storage, "project");
    // What a list shows comes from the name, so no trace is read for it.
    expect(traces.map(({ fileName, recordedAt, durationMs, ticks }) => ({ fileName, recordedAt, durationMs, ticks }))).toEqual([
      { fileName: "trace-3000-1500-30.htrace", recordedAt: 3000, durationMs: 1500, ticks: 30 },
      { fileName: "trace-2000-1000-20.htrace", recordedAt: 2000, durationMs: 1000, ticks: 20 },
      { fileName: "trace-1000-500-10.htrace", recordedAt: 1000, durationMs: 500, ticks: 10 },
    ]);
    expect(traces[0]!.path).toBe(tracePath("project", "trace-3000-1500-30"));
    expect((await readTraceDocument(storage, traces[0]!.path))?.guid).toBe("trace");
  });

  it("lists a trace with another name by the file's own time, without a length", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("traces-root");
    await writeTraceDocument(storage, "project", "boss-fight", { name: "boss-fight", guid: "trace", payload: { seed: 1, frames: [] } });
    const [trace] = await listTraceDocuments(storage, "project");
    expect(trace).toMatchObject({ fileName: "boss-fight.htrace", durationMs: null, ticks: null });
    expect(trace!.recordedAt).toBeGreaterThan(0);
  });

  it("keeps the newest traces and any in use, deleting the rest", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("traces-root");
    const document = { name: "session", guid: "trace", payload: { seed: 1, frames: [] } };
    const name = (recordedAt: number) => traceFileName({ recordedAt, durationMs: 500, ticks: 30 });
    for (const time of [1000, 2000, 3000, 4000, 5000]) await writeTraceDocument(storage, "project", name(time), document);
    const open = tracePath("project", name(1000));
    const removed = await pruneTraceDocuments(storage, "project", 2, new Set([open]));
    expect(removed).toEqual([tracePath("project", name(3000)), tracePath("project", name(2000))]);
    expect((await listTraceDocuments(storage, "project")).map((entry) => entry.recordedAt)).toEqual([5000, 4000, 1000]);
  });
});

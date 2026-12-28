import { describe, expect, it, vi } from "vitest";
import { buildRadianceHdrFixture } from "@haptic/test-kit/environment-fixtures";
import { readEnvironmentTextureInfo } from "./environment-texture";
import { createImportWorkerClient, IMPORT_WORKER_READY_MS, IMPORT_WORKER_LINGER_MS, type ImportWorkerHandle } from "./import-worker-client";
import { runImportWorkerRequest, type ImportWorkerReply, type ImportWorkerRequest } from "./import-worker-protocol";
import { buildMinimalGlbFixture, ONE_BY_ONE_PNG } from "./test-support/glb-fixtures";
import { importByExtension } from "./importers";

/** Stands in for a module Worker: messages are structured-cloned both ways, as across a real thread. */
class FakeWorker implements ImportWorkerHandle {
  onmessage: ImportWorkerHandle["onmessage"] = null;
  onerror: ImportWorkerHandle["onerror"] = null;
  onmessageerror: ImportWorkerHandle["onmessageerror"] = null;
  terminated = false;
  /** The files it was given, pings left out. */
  readonly requests: Exclude<ImportWorkerRequest, { type: "ping" }>[] = [];

  constructor(private readonly run: boolean) {}

  postMessage(message: unknown, transfer: Transferable[] | StructuredSerializeOptions = []): void {
    const request = structuredClone(message, Array.isArray(transfer) ? { transfer } : transfer) as ImportWorkerRequest;
    if (request.type !== "ping") this.requests.push(request);
    if (this.run) void runImportWorkerRequest(request, (reply) => this.reply(reply));
  }

  reply(reply: ImportWorkerReply): void {
    if (this.terminated) return;
    this.onmessage?.call(this as unknown as Worker, { data: structuredClone(reply) } as MessageEvent);
  }

  terminate(): void {
    this.terminated = true;
  }
}

function client(run = true) {
  const workers: FakeWorker[] = [];
  const { runImport, convertHdrEnvironment } = createImportWorkerClient(() => {
    const worker = new FakeWorker(run);
    workers.push(worker);
    return worker;
  });
  return { runImport, convertHdrEnvironment, workers };
}

const importOptions = (fileName: string) => ({ fileName, existingGuids: new Set<string>() });

describe("import worker client", () => {
  it("imports an HDR panorama on a worker with the same result as in-process", async () => {
    const { runImport, workers } = client();
    const source = buildRadianceHdrFixture({ width: 64, height: 32, color: () => [0, 1, 0] });
    const progress: number[] = [];
    const [result] = await runImport("Sky.hdr", source, { ...importOptions("Sky.hdr"), hdrFaceSize: 128, onProgress: (fraction) => progress.push(fraction) });
    const [local] = await importByExtension("Sky.hdr", source, { ...importOptions("Sky.hdr"), hdrFaceSize: 128 });

    expect(workers).toHaveLength(1);
    // The signal and progress callback stay behind; the Face Size crosses.
    expect(workers[0]!.requests[0]).toMatchObject({ type: "import", fileName: "Sky.hdr", options: { hdrFaceSize: 128 } });
    expect(workers[0]!.requests[0]).not.toHaveProperty("options.onProgress");
    expect({ ...result!, guid: "" }).toEqual({ ...local!, guid: "" });
    expect(progress.at(-1)).toBe(1);
    // The caller's bytes stay readable: a copy moved to the worker.
    expect(source.byteLength).toBeGreaterThan(0);
  });

  it("keeps several chunks that view one buffer intact across the worker", async () => {
    const { runImport } = client();
    const glb = buildMinimalGlbFixture();
    const results = await runImport("crate.glb", glb, importOptions("crate.glb"));
    const local = await importByExtension("crate.glb", glb, importOptions("crate.glb"));
    expect(results.map((result) => result.chunks.map((chunk) => [chunk.id, [...chunk.data]])))
      .toEqual(local.map((result) => result.chunks.map((chunk) => [chunk.id, [...chunk.data]])));
  });

  it("gives files imported one after another the same worker, and ends it once none follows", async () => {
    vi.useFakeTimers();
    try {
      const { runImport, workers } = client();
      const glb = buildMinimalGlbFixture();
      const names = ["a.glb", "b.glb", "c.glb"];
      for (const name of names) expect((await runImport(name, glb, importOptions(name)))[0]!.type).toBe("Model");
      expect(workers).toHaveLength(1);
      expect(workers[0]!.requests.map((request) => request.type === "import" && request.fileName)).toEqual(names);
      vi.advanceTimersByTime(IMPORT_WORKER_LINGER_MS - 1);
      expect(workers[0]!.terminated).toBe(false);
      vi.advanceTimersByTime(1);
      expect(workers[0]!.terminated).toBe(true);

      // Two at once never share one; the first to finish waits for the next file, and the other ends.
      await Promise.all(["d.glb", "e.glb"].map((name) => runImport(name, glb, importOptions(name))));
      expect(workers).toHaveLength(3);
      expect(workers.filter((worker) => worker.terminated)).toHaveLength(2);
      // One that fails while it waits takes no file.
      const waiting = workers.find((worker) => !worker.terminated)!;
      waiting.onerror?.call(waiting as unknown as Worker, { message: "crashed" } as ErrorEvent);
      expect(waiting.terminated).toBe(true);
      await runImport("f.glb", glb, importOptions("f.glb"));
      expect(workers).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts an import over on a new worker when the one that waited has ended without a word, and waits for a busy one", async () => {
    vi.useFakeTimers();
    try {
      const workers: FakeWorker[] = [];
      const { runImport } = createImportWorkerClient(() => {
        const worker = new FakeWorker(true);
        workers.push(worker);
        return worker;
      });
      const glb = buildMinimalGlbFixture();
      await runImport("a.glb", glb, importOptions("a.glb"));
      workers[0]!.terminated = true;
      const pending = runImport("b.glb", glb, importOptions("b.glb"));
      await vi.advanceTimersByTimeAsync(IMPORT_WORKER_READY_MS);
      expect((await pending)[0]!.name).toBe("b");
      expect(workers).toHaveLength(2);
      // One that answered may take as long as it needs over the file.
      workers[1]!.postMessage = function (this: FakeWorker, message: unknown) {
        if ((message as ImportWorkerRequest).type === "ping") return this.reply({ type: "ready" });
        setTimeout(() => void runImportWorkerRequest(structuredClone(message) as ImportWorkerRequest, (reply) => this.reply(reply)), 10 * IMPORT_WORKER_READY_MS);
      };
      const slow = runImport("c.glb", glb, importOptions("c.glb"));
      await vi.advanceTimersByTimeAsync(10 * IMPORT_WORKER_READY_MS);
      expect((await slow)[0]!.name).toBe("c");
      expect(workers).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hands over bytes the caller owns no more, also to a worker that waited, and copies the others", async () => {
    const { runImport, workers } = client();
    const kept = buildMinimalGlbFixture(), first = buildMinimalGlbFixture(), second = buildMinimalGlbFixture();
    const [a] = await runImport("a.glb", first, { ...importOptions("a.glb"), ownsBytes: true });
    const [b] = await runImport("b.glb", second, { ...importOptions("b.glb"), ownsBytes: true });
    await runImport("c.glb", kept, importOptions("c.glb"));
    expect(workers).toHaveLength(1);
    expect([first.byteLength, second.byteLength, kept.byteLength]).toEqual([0, 0, buildMinimalGlbFixture().byteLength]);
    // The Model's stored file is whole either way.
    for (const model of [a!, b!]) expect(model.chunks[0]!.data).toEqual(kept);
  });

  it("ends the worker after a large file at once, with all it parsed", async () => {
    const { runImport, workers } = client();
    await runImport("small.glb", buildMinimalGlbFixture(), importOptions("small.glb"));
    const image = new Uint8Array(8 * 1024 * 1024);
    image.set(ONE_BY_ONE_PNG);
    await runImport("large.glb", buildMinimalGlbFixture({ imageRgba: image }), importOptions("large.glb"));
    expect(workers.map((worker) => worker.terminated)).toEqual([true]);
  });

  it("terminates the worker and rejects as aborted when the import is cancelled", async () => {
    const { runImport, workers } = client(false);
    const controller = new AbortController();
    const pending = runImport("Sky.hdr", new Uint8Array([0x23, 0x3f]), { ...importOptions("Sky.hdr"), signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0]!.terminated).toBe(true);
  });

  it("reports a worker's import error and runs light importers without a worker", async () => {
    const { runImport, workers } = client();
    await expect(runImport("Sky.hdr", new Uint8Array([1, 2, 3]), importOptions("Sky.hdr"))).rejects.toThrow(/Radiance #\? signature/);
    expect(workers[0]!.terminated).toBe(true);

    const [texture] = await runImport("albedo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47]), importOptions("albedo.png"));
    expect(texture!.type).toBe("Texture");
    expect(workers).toHaveLength(1);
  });

  it("converts a kept panorama on a worker at the requested Face Size", async () => {
    const { convertHdrEnvironment, workers } = client();
    const source = buildRadianceHdrFixture({ width: 1024, height: 512, color: () => [1, 1, 1], runLength: true });
    const dds = await convertHdrEnvironment(source, { faceSize: 128 });
    expect(readEnvironmentTextureInfo(dds)).toMatchObject({ width: 128 });
    expect(workers[0]!.requests[0]).toMatchObject({ type: "convertHdr", faceSize: 128 });
  }, 30_000);
});

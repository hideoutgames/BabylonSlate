import { installMinimalProject } from "@haptic/assets/test-support/minimal-project";
import { PROJECT_FILE, SourceRevisionChangedError } from "@haptic/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readAssetDocumentHeader,
  sniffImageSize,
  textureEncodeChunkId,
  textureEncodeSize,
  type EncodeFn,
  type TextureEncodeSettings,
} from "@haptic/assets";
import { decodeHasset, encodeHasset } from "@haptic/assets/hasset";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { ProjectService } from "./project-service";
import { RESUME_PENDING_DELAY_MS } from "./project-texture-encoding";
import { pauseTextureEncodes, textureEncodeQueue } from "../testing/texture-encode-queue";

/** KTX2 identifier plus pixelWidth / pixelHeight. */
function ktx2Header(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(20, width, true);
  view.setUint32(24, height, true);
  return bytes;
}

/** PNG signature + IHDR size (enough for size sniffing). */
function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const failingEncode: EncodeFn = async () => {
  throw new Error("BasisEncoder.encode returned 0");
};

/** Stand-in encoder: a KTX2 header at the size the real encoders produce. */
const standInEncode: EncodeFn = async (source, settings) => {
  const size = sniffImageSize(source)!;
  const encoded = textureEncodeSize(size.width, size.height, settings);
  return { ktx2: ktx2Header(encoded.width, encoded.height), wallMs: 0 };
};

/** An encoder whose every encode waits for the test to finish it. */
function gatedEncode() {
  const calls: Array<{ settings: TextureEncodeSettings; finish: () => void }> = [];
  const encode: EncodeFn = (source, settings) =>
    new Promise((resolve) => {
      calls.push({ settings, finish: () => { void standInEncode(source, settings).then(resolve); } });
    });
  return { encode, calls };
}

/** A compressed 1x1 Texture whose encode predates alignment: committed 1x1, nothing recorded. */
async function writeLegacyOddTexture(storage: MemoryStorageAdapter, path: string, guid: string): Promise<void> {
  const chunkId = "ktx2:legacy";
  await storage.writeBinary(path, await encodeHasset({
    header: {
      dependencyMetadataVersion: 1, requiredDependencies: [],
      guid, type: "Texture", name: guid, engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null,
      payload: { usage: "albedo", compressionState: "compressed", ktx2ChunkId: chunkId, width: 1, height: 1 },
    },
    chunks: [
      { id: "pixels", kind: "pixels", mime: "image/png", data: pngHeader(1, 1) },
      { id: chunkId, kind: "ktx2", mime: "image/ktx2", data: ktx2Header(1, 1) },
    ],
  }));
}

async function openService(encode: EncodeFn, seed?: (storage: MemoryStorageAdapter) => Promise<void>) {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("EncodeState.hproject");
  await installMinimalProject(storage);
  await seed?.(storage);
  const service = new ProjectService(storage, { encode });
  await service.loadCurrentProject();
  return { storage, service };
}

type TextureWrite = { state: unknown; error: unknown; chunk: unknown };

/** Every write of a Texture file from now on, as the state, error and committed encode it persisted. */
function recordTextureWrites(storage: MemoryStorageAdapter, path?: string): TextureWrite[] {
  const writes: TextureWrite[] = [];
  const write = storage.writeBinary.bind(storage);
  vi.spyOn(storage, "writeBinary").mockImplementation(async (target, bytes) => {
    if (target.endsWith(".hasset") && (path === undefined || target === path)) {
      const payload = readAssetDocumentHeader(bytes).payload;
      if (payload.compressionState !== undefined) {
        writes.push({ state: payload.compressionState, error: payload.encodeError, chunk: payload.ktx2ChunkId });
      }
    }
    return write(target, bytes);
  });
  return writes;
}

/** Resolves once no admitted write (an encode's follow-up writes included) is still running. */
async function writesSettled(service: ProjectService): Promise<void> {
  await vi.waitFor(() => expect(textureEncodeQueue(service).depth).toBe(0));
  const lease = service.lockAuthoringWrites("Checking for unfinished writes");
  try {
    expect(await lease.ready).toBe(true);
  } finally {
    lease.release();
  }
}

describe("texture encode state writes", () => {
  it("records a failed encode with one write that carries the error", async () => {
    const { storage, service } = await openService(failingEncode);
    const writes = recordTextureWrites(storage);
    const [texture] = await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
    await vi.waitFor(() => expect(service.registry!.getByGuid(texture!.header.guid)!.header.payload.compressionState).toBe("encode_failed"));
    await writesSettled(service);

    const failures = writes.filter((write) => write.state === "encode_failed");
    expect(failures).toEqual([{ state: "encode_failed", error: "BasisEncoder.encode returned 0" }]);
    expect(service.registry!.getByGuid(texture!.header.guid)!.header.payload.encodeError).toBe("BasisEncoder.encode returned 0");
  });

  it("leaves a compressed Texture as it was when its background alignment re-encode fails", async () => {
    const path = "assets/odd.hasset";
    const { storage, service } = await openService(failingEncode, (seeded) => writeLegacyOddTexture(seeded, path, "odd"));
    const before = await storage.readBinary(path);
    const writes = recordTextureWrites(storage);

    expect(await service.reconcileTextureAlignment()).toBe(1);
    await writesSettled(service);

    // The pass writes nothing before its commit, so a failed pass has nothing to undo.
    expect(writes).toEqual([]);
    expect(await storage.readBinary(path)).toEqual(before);
    expect(service.registry!.getByGuid("odd")!.header.payload).toMatchObject({ compressionState: "compressed", ktx2ChunkId: "ktx2:legacy" });
    expect(service.registry!.getByGuid("odd")!.header.payload).not.toHaveProperty("encodeError");
    expect(service.sessionDiagnostics).toContain("Texture encode failed for odd (odd): BasisEncoder.encode returned 0");
  });

  it("lets a failure write that is already running finish before Close Project releases the folder", async () => {
    const { storage, service } = await openService(failingEncode);
    const write = storage.writeBinary.bind(storage);
    let resumeWrite!: () => void;
    const gate = new Promise<void>((resolve) => { resumeWrite = resolve; });
    let writeStarted!: () => void;
    const started = new Promise<void>((resolve) => { writeStarted = resolve; });
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      if (path.endsWith(".hasset") && readAssetDocumentHeader(bytes).payload.compressionState === "encode_failed") {
        writeStarted();
        await gate;
      }
      return write(path, bytes);
    });
    const release = vi.spyOn(storage, "releaseFolder");
    const [texture] = await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
    await started;

    const closing = service.closeProject();
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The next project reuses this storage, so a late write would land in its folder.
    expect(release).not.toHaveBeenCalled();
    resumeWrite();
    await closing;
    expect(release).toHaveBeenCalledTimes(1);

    await storage.openDocumentsProject("EncodeState.hproject");
    const saved = await decodeHasset(await storage.readBinary(texture!.path));
    expect(saved.header.payload).toMatchObject({ compressionState: "encode_failed", encodeError: "BasisEncoder.encode returned 0" });
  });

  it.each(["asset", "folder"] as const)("encodes the copy of one %s whose Texture was not encoded yet", async (kind) => {
    const { encode, calls } = gatedEncode();
    const { service } = await openService(encode);
    const registry = service.registry!;
    await registry.createFolder("project", "box");
    const [texture] = await registry.importFile("project", "box", "odd.png", pngHeader(1, 1));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    if (kind === "asset") await registry.duplicateAsset(texture!.header.guid, "project", "box");
    else await registry.duplicateFolder("project", "box");
    calls[0]!.finish();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1]!.finish();
    await writesSettled(service);
    expect(registry.list({ type: "Texture" }).map(({ header }) => header.payload.compressionState)).toEqual(["compressed", "compressed"]);
  });

  it("keeps an import whose thumbnail cannot be written, and encodes it", async () => {
    const { service } = await openService(standInEncode);
    vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => {} }));
    vi.stubGlobal("OffscreenCanvas", class { getContext = () => ({ drawImage: () => {} }); convertToBlob = async () => new Blob([new Uint8Array(4)]); });
    try {
      const derived = new MemoryStorageAdapter("opfs");
      await derived.openDocumentsProject("Derived");
      vi.spyOn(derived, "writeBinary").mockRejectedValue(new Error("The disk is full."));
      service.setDerivedStorage(derived);
      const [texture] = await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
      await writesSettled(service);
      expect(derived.writeBinary).toHaveBeenCalled();
      expect(service.registry!.getByGuid(texture!.header.guid)!.header.payload.compressionState).toBe("compressed");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("starts no further encode once a commit or a pull waits for the ones that run", async () => {
    vi.stubGlobal("Worker", class {});
    vi.stubGlobal("navigator", { hardwareConcurrency: 4 });
    const { encode, calls } = gatedEncode();
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("EncodeState.hproject");
    await installMinimalProject(storage);
    const service = new ProjectService(storage, { createWorkerEncode: () => Object.assign(encode, { dispose: () => {}, recycleCount: () => 0 }) });
    try {
      service.initialize();
      await service.loadCurrentProject();
      for (let index = 0; index < 4; index++) await service.registry!.importFile("project", "", `odd${index}.png`, pngHeader(1, 1));
      await vi.waitFor(() => expect(calls).toHaveLength(2));
      const exclusive = service.withExclusiveWrites("Read-only while pulling", async () => calls.length, undefined, { queueWrites: true });
      calls[0]!.finish();
      await vi.waitFor(() => expect(service.textureEncodingGuids.size).toBe(1));
      calls[1]!.finish();
      expect(await exclusive).toBe(2);
      await vi.waitFor(() => expect(calls).toHaveLength(4));
      for (const { finish } of calls) finish();
      await writesSettled(service);
      expect(service.registry!.list({ type: "Texture" }).map(({ header }) => header.payload.compressionState)).toEqual(new Array(4).fill("compressed"));
    } finally {
      service.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("commits an encode that ends after a Reload Project that could not read the project", async () => {
    const { encode, calls } = gatedEncode();
    const { storage, service } = await openService(encode);
    const [texture] = await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const manifest = await storage.readText(PROJECT_FILE);
    await storage.writeText(PROJECT_FILE, "{");
    await expect(service.loadCurrentProject()).rejects.toThrow();
    await storage.writeText(PROJECT_FILE, manifest);
    calls[0]!.finish();
    await writesSettled(service);
    expect(readAssetDocumentHeader(await storage.readBinary(texture!.path)).payload.compressionState).toBe("compressed");
  });

  it("reports no failed encode when one is saved while a rescan follows another", async () => {
    const { encode, calls } = gatedEncode();
    const { storage, service } = await openService(encode);
    const [texture] = await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const readdir = storage.readdir.bind(storage);
    vi.spyOn(storage, "readdir").mockImplementation((path) => new Promise((resolve) => setImmediate(() => resolve(readdir(path)))));
    let saved = false;
    // Two at a time, so one is always running.
    const rescan = async (): Promise<void> => { while (!saved) await service.remountRegistry(); };
    const rescans = Promise.all([rescan(), rescan()]);
    calls[0]!.finish();
    await vi.waitFor(() => expect(service.textureEncodingGuids.size).toBe(0));
    saved = true;
    await rescans;
    expect(service.registry!.getByGuid(texture!.header.guid)!.header.payload.compressionState).toBe("compressed");
    expect(service.sessionDiagnostics.filter((line) => /^Texture/.test(line))).toEqual([]);
  });

  it("encodes once when a retry repeats the request an encode already has", async () => {
    const { encode, calls } = gatedEncode();
    const { service } = await openService(encode);
    const [texture] = await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
    const guid = texture!.header.guid;
    await vi.waitFor(() => expect(calls).toHaveLength(1));

    expect(await service.retryTextureEncoding(guid)).toBe(true);
    expect(await service.retryTextureEncoding(guid, { force: true })).toBe(true);
    calls[0]!.finish();
    await vi.waitFor(() => expect(service.registry!.getByGuid(guid)!.header.payload.compressionState).toBe("compressed"));
    // The write admission the encode held is back, however many requests asked for it.
    await writesSettled(service);
    expect(calls).toHaveLength(1);
  });

  it("commits only the newest request when the settings change while an encode runs", async () => {
    const { encode, calls } = gatedEncode();
    const { storage, service } = await openService(encode);
    const writes = recordTextureWrites(storage);
    const [texture] = await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
    const guid = texture!.header.guid;
    await vi.waitFor(() => expect(calls).toHaveLength(1));

    // A Details edit changes the Usage while the first encode runs.
    expect(await service.retryTextureEncoding(guid, { force: true, payload: { usage: "particle" } })).toBe(true);
    calls[0]!.finish();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1]!.finish();
    await vi.waitFor(() => expect(service.registry!.getByGuid(guid)!.header.payload.compressionState).toBe("compressed"));
    await writesSettled(service);

    const newest = await textureEncodeChunkId(calls[1]!.settings, "particle");
    expect(writes.filter((write) => write.state === "compressed").map((write) => write.chunk)).toEqual([newest]);
    expect(service.registry!.getByGuid(guid)!.header.payload.ktx2ChunkId).toBe(newest);
  });

  it.each([
    ["an import that encodes", "import", standInEncode, ["pending", "compressed"]],
    ["an import whose encode fails", "import", failingEncode, ["pending", "encode_failed"]],
    ["a re-encode", "re-encode", standInEncode, ["pending", "compressed"]],
    ["a re-encode whose encode fails", "re-encode", failingEncode, ["pending", "encode_failed"]],
  ] as const)("writes the Texture file only for its pending mark and the outcome: %s", async (_name, kind, encode, expected) => {
    const path = "assets/odd.hasset";
    const seed = kind === "re-encode" ? (seeded: MemoryStorageAdapter) => writeLegacyOddTexture(seeded, path, "odd") : undefined;
    const { storage, service } = await openService(encode, seed);
    const writes = recordTextureWrites(storage);

    // An import's pending mark is its file's creation; a re-encode writes it when requested.
    if (kind === "import") await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
    else expect(await service.retryTextureEncoding("odd", { force: true })).toBe(true);
    await vi.waitFor(() => expect(writes.at(-1)?.state).toBe(expected[1]));
    await writesSettled(service);

    expect(writes.map((write) => write.state)).toEqual(expected);
    expect(service.textureEncodingGuids.size).toBe(0);
  });

  it("shows a running encode as encoding without writing it, and tells the editor when it starts and ends", async () => {
    const { encode, calls } = gatedEncode();
    const { storage, service } = await openService(encode);
    const writes = recordTextureWrites(storage);
    // Whether the Texture shows as encoding at each registry change, as the editor renders from it.
    const shown: boolean[] = [];
    service.onRegistryChange(() => { shown.push(service.textureEncodingGuids.size > 0); });
    const [texture] = await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
    const guid = texture!.header.guid;

    await vi.waitFor(() => expect(service.textureEncodingGuids.has(guid)).toBe(true));
    expect(shown).toContain(true);
    expect(writes.map((write) => write.state)).toEqual(["pending"]);
    expect(readAssetDocumentHeader(await storage.readBinary(texture!.path)).payload.compressionState).toBe("pending");

    calls[0]!.finish();
    await vi.waitFor(() => expect(service.registry!.getByGuid(guid)!.header.payload.compressionState).toBe("compressed"));
    await writesSettled(service);
    expect(service.textureEncodingGuids.size).toBe(0);
    expect(shown.at(-1)).toBe(false);
  });

  it("does not show a background alignment re-encode as encoding", async () => {
    const { encode, calls } = gatedEncode();
    const { service } = await openService(encode, (seeded) => writeLegacyOddTexture(seeded, "assets/odd.hasset", "odd"));
    expect(await service.reconcileTextureAlignment()).toBe(1);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(service.textureEncodingGuids.size).toBe(0);

    calls[0]!.finish();
    await vi.waitFor(() => expect(service.registry!.getByGuid("odd")!.header.payload.ktx2Width).toBe(4));
    await writesSettled(service);
  });

  it("keeps showing a Texture as encoding across the older encode a changed request replaced", async () => {
    const { encode, calls } = gatedEncode();
    const { service } = await openService(encode);
    const [texture] = await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
    const guid = texture!.header.guid;
    await vi.waitFor(() => expect(service.textureEncodingGuids.has(guid)).toBe(true));

    expect(await service.retryTextureEncoding(guid, { force: true, payload: { usage: "particle" } })).toBe(true);
    expect(service.textureEncodingGuids.has(guid)).toBe(true);
    calls[0]!.finish();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(service.textureEncodingGuids.has(guid)).toBe(true);

    calls[1]!.finish();
    await vi.waitFor(() => expect(service.textureEncodingGuids.has(guid)).toBe(false));
    await writesSettled(service);
    expect(service.registry!.getByGuid(guid)!.header.payload.compressionState).toBe("compressed");
  });

  it("stops showing encodes once the project closes", async () => {
    const { encode, calls } = gatedEncode();
    const { service } = await openService(encode);
    const [texture] = await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
    await vi.waitFor(() => expect(service.textureEncodingGuids.has(texture!.header.guid)).toBe(true));

    await service.closeProject();
    expect(service.textureEncodingGuids.size).toBe(0);
    calls[0]!.finish();
    await vi.waitFor(() => expect(textureEncodeQueue(service).depth).toBe(0));
    expect(service.textureEncodingGuids.size).toBe(0);
  });

  describe("an encode whose source is loading when a lock takes the project's writes", () => {
    /**
     * A Texture imported while encodes are paused; once they resume, its job
     * loads its source and waits there until the test lets the load finish.
     * `loads` counts every source load, so a held job retrying shows.
     */
    async function loadingEncode() {
      const encodes: string[] = [];
      const { storage, service } = await openService(async (source, settings, mime, signal) => {
        encodes.push("encode");
        return standInEncode(source, settings, mime, signal);
      });
      const queue = textureEncodeQueue(service);
      const enqueue = queue.enqueue.bind(queue);
      let loads = 0;
      let finishLoad!: () => void;
      const loading = new Promise<void>((resolve) => { finishLoad = resolve; });
      vi.spyOn(queue, "enqueue").mockImplementation((job) => enqueue({
        ...job,
        loadSource: async () => {
          loads += 1;
          if (loads === 1) await loading;
          return job.loadSource();
        },
      }));
      const resume = pauseTextureEncodes(service);
      const writes = recordTextureWrites(storage);
      const [texture] = await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
      resume();
      await vi.waitFor(() => expect(loads).toBe(1));
      return { service, guid: texture!.header.guid, writes, encodes, loads: () => loads, finishLoad };
    }

    /** While held: the load ran once, nothing encoded, nothing failed, and the job still waits. */
    async function expectHeld(fixture: Awaited<ReturnType<typeof loadingEncode>>) {
      fixture.finishLoad();
      // Long enough for a retry loop to show itself many times over.
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(fixture.loads()).toBe(1);
      expect(fixture.encodes).toEqual([]);
      expect(textureEncodeQueue(fixture.service).depth).toBe(1);
      expect(fixture.writes.filter((write) => write.state === "encode_failed")).toEqual([]);
    }

    /** After the lock: encoded once, never marked failed, no failure notice. */
    async function expectEncodedAfter(fixture: Awaited<ReturnType<typeof loadingEncode>>) {
      await vi.waitFor(() => expect(fixture.service.registry!.getByGuid(fixture.guid)!.header.payload.compressionState).toBe("compressed"));
      await writesSettled(fixture.service);
      expect(fixture.loads()).toBe(2);
      expect(fixture.encodes).toEqual(["encode"]);
      expect(fixture.writes.map((write) => write.state)).not.toContain("encode_failed");
      expect(fixture.service.registry!.getByGuid(fixture.guid)!.header.payload).not.toHaveProperty("encodeError");
      expect(fixture.service.sessionDiagnostics.filter((line) => line.startsWith("Texture encode failed"))).toEqual([]);
    }

    it("is held through a commit's lock, then encodes, with no failure", async () => {
      const fixture = await loadingEncode();
      await fixture.service.withExclusiveWrites("Read-only while committing", async () => {
        await expectHeld(fixture);
      }, undefined, { queueWrites: true });
      await expectEncodedAfter(fixture);
    });

    it("is held through Simulation's lock, then encodes, with no failure", async () => {
      const fixture = await loadingEncode();
      const lease = fixture.service.lockAuthoringWrites("Read-only during Simulation Play");
      expect(await lease.ready).toBe(true);
      try {
        await expectHeld(fixture);
      } finally {
        lease.release();
      }
      await expectEncodedAfter(fixture);
    });

    it("is dropped, not run, when the project closes while it is held", async () => {
      const fixture = await loadingEncode();
      const lease = fixture.service.lockAuthoringWrites("Read-only during Simulation Play");
      expect(await lease.ready).toBe(true);
      await expectHeld(fixture);
      // Simulation ends as the project closes: Close Project drops queued encodes at once, before the lock's end starts the held one again.
      lease.release();
      await fixture.service.closeProject();
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(fixture.loads()).toBe(1);
      expect(fixture.encodes).toEqual([]);
      expect(textureEncodeQueue(fixture.service).depth).toBe(0);
    });
  });
});

describe("Textures an earlier session left pending", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); });
  afterEach(() => { vi.useRealTimers(); });

  /** A Texture file as an import leaves it (`pending`), or as a failed encode does. */
  async function writeTexture(storage: MemoryStorageAdapter, guid: string, compressionState: "pending" | "encode_failed" = "pending"): Promise<void> {
    await storage.writeBinary(`assets/${guid}.hasset`, await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid, type: "Texture", name: guid, engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null,
        payload: { usage: "albedo", compressionState, width: 4, height: 4 },
      },
      chunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: pngHeader(4, 4) }],
    }));
  }
  const stateOf = (service: ProjectService, guid: string) => service.registry!.getByGuid(guid)!.header.payload.compressionState;
  /** Past the wait, and the work it starts. */
  const passDelay = () => vi.advanceTimersByTimeAsync(RESUME_PENDING_DELAY_MS + 100);

  it("encode by themselves a moment after the project opens, behind an import made meanwhile; a failed one does not", async () => {
    const { encode, calls } = gatedEncode();
    const { storage, service } = await openService(encode, async (seeded) => {
      await writeTexture(seeded, "first");
      await writeTexture(seeded, "second");
      await writeTexture(seeded, "failed", "encode_failed");
    });
    const writes = recordTextureWrites(storage);
    await vi.advanceTimersByTimeAsync(RESUME_PENDING_DELAY_MS - 100);
    expect(textureEncodeQueue(service).depth).toBe(0);
    await passDelay();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(textureEncodeQueue(service).depth).toBe(2);
    const [imported] = await service.registry!.importFile("project", "", "new.png", pngHeader(8, 8));

    calls[0]!.finish();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1]!.finish();
    await vi.waitFor(() => expect(stateOf(service, imported!.header.guid)).toBe("compressed"));
    expect(["first", "second"].map((guid) => stateOf(service, guid)).sort()).toEqual(["compressed", "pending"]);
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    calls[2]!.finish();
    await vi.waitFor(() => expect(["first", "second", "failed"].map((guid) => stateOf(service, guid))).toEqual(["compressed", "compressed", "encode_failed"]));
    // The import's own mark, then each encode's one commit.
    expect(writes.map((write) => write.state)).toEqual(["pending", "compressed", "compressed", "compressed"]);
  });

  it("are tried once: one that fails is marked failed and left to Retry Encoding, also by the next open", async () => {
    const encode = vi.fn(failingEncode);
    const { storage, service } = await openService(encode, (seeded) => writeTexture(seeded, "broken"));
    await passDelay();
    await vi.waitFor(() => expect(stateOf(service, "broken")).toBe("encode_failed"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(encode).toHaveBeenCalledTimes(1);

    await service.closeProject();
    await storage.openDocumentsProject("EncodeState.hproject");
    await service.loadCurrentProject();
    await passDelay();
    expect(encode).toHaveBeenCalledTimes(1);
    expect(await service.retryAllFailedTextureEncoding()).toBe(1);
    await vi.waitFor(() => expect(encode).toHaveBeenCalledTimes(2));
  });

  it("write nothing to a project that has none", async () => {
    const encode = vi.fn(standInEncode);
    const { storage, service } = await openService(encode, async (seeded) => {
      await writeLegacyOddTexture(seeded, "assets/odd.hasset", "odd");
      await writeTexture(seeded, "failed", "encode_failed");
    });
    const write = vi.spyOn(storage, "writeBinary"), writeText = vi.spyOn(storage, "writeText");
    await passDelay();
    await writesSettled(service);
    expect(encode).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("are left alone once the project closes, before the wait ends or while they encode, and hold nothing up", async () => {
    const { encode, calls } = gatedEncode();
    const { storage, service } = await openService(encode, async (seeded) => {
      await writeTexture(seeded, "first");
      await writeTexture(seeded, "second");
    });
    await service.closeProject();
    await passDelay();
    expect([calls.length, textureEncodeQueue(service).depth]).toEqual([0, 0]);

    await storage.openDocumentsProject("EncodeState.hproject");
    await service.loadCurrentProject();
    await passDelay();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const writes = recordTextureWrites(storage);
    await service.closeProject();
    calls[0]!.finish();
    await vi.waitFor(() => expect(textureEncodeQueue(service).depth).toBe(0));
    await passDelay();
    expect(calls).toHaveLength(1);
    expect(writes).toEqual([]);

    // The next open finds both still pending and finishes them.
    await storage.openDocumentsProject("EncodeState.hproject");
    await service.loadCurrentProject();
    await passDelay();
    for (const index of [1, 2]) {
      await vi.waitFor(() => expect(calls.length).toBeGreaterThan(index));
      calls[index]!.finish();
    }
    await vi.waitFor(() => expect(["first", "second"].map((guid) => stateOf(service, guid))).toEqual(["compressed", "compressed"]));
    await writesSettled(service);
  });

  it("wait while a lock holds the project's writes", async () => {
    const encode = vi.fn(standInEncode);
    const { service } = await openService(encode, (seeded) => writeTexture(seeded, "first"));
    const lease = service.lockAuthoringWrites("Simulating");
    await passDelay();
    expect(encode).not.toHaveBeenCalled();
    lease.release();
    await vi.waitFor(() => expect(stateOf(service, "first")).toBe("compressed"));
  });

  describe("under source control", () => {
    const withSourceControl = async (storage: MemoryStorageAdapter) => {
      const project = JSON.parse(await storage.readText(PROJECT_FILE)) as { settings: Record<string, unknown> };
      project.settings.sourceControl = { mode: "manual" };
      await storage.writeText(PROJECT_FILE, JSON.stringify(project));
    };

    it("encode too, while a compressed Texture the alignment pass would change stays as it is", async () => {
      const { storage, service } = await openService(standInEncode, async (seeded) => {
        await withSourceControl(seeded);
        await writeTexture(seeded, "shared");
        await writeLegacyOddTexture(seeded, "assets/odd.hasset", "odd");
      });
      const odd = await storage.readBinary("assets/odd.hasset");
      await passDelay();
      await vi.waitFor(() => expect(stateOf(service, "shared")).toBe("compressed"));
      await writesSettled(service);
      expect(await service.reconcileTextureAlignment()).toBe(0);
      expect(await storage.readBinary("assets/odd.hasset")).toEqual(odd);
    });

    it("write nothing to a project that has none", async () => {
      const encode = vi.fn(standInEncode);
      const { storage, service } = await openService(encode, async (seeded) => {
        await withSourceControl(seeded);
        await writeLegacyOddTexture(seeded, "assets/odd.hasset", "odd");
        await writeTexture(seeded, "failed", "encode_failed");
      });
      const changes = (["writeBinary", "writeText", "mkdir", "remove"] as const).map((name) => vi.spyOn(storage, name));
      await passDelay();
      await writesSettled(service);
      expect(encode).not.toHaveBeenCalled();
      for (const change of changes) expect(change).not.toHaveBeenCalled();
    });

    it("stay pending while someone else has them locked, also when the lock comes while they wait their turn", async () => {
      const { encode, calls } = gatedEncode();
      const locked = new Set(["assets/theirs.hasset"]);
      const { storage, service } = await openService(encode, async (seeded) => {
        await withSourceControl(seeded);
        for (const guid of ["free1", "free2", "theirs"]) await writeTexture(seeded, guid);
      });
      service.setAssetWriteRefusal((path) => (locked.has(path) ? "Locked by Ada." : null));
      const writes = recordTextureWrites(storage);
      await passDelay();
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      const [first, second] = service.textureEncodingGuids.has("free1") ? ["free1", "free2"] : ["free2", "free1"];
      locked.add(`assets/${second}.hasset`);
      calls[0]!.finish();
      await vi.waitFor(() => expect(textureEncodeQueue(service).depth).toBe(0));
      await writesSettled(service);
      expect(calls).toHaveLength(1);
      expect([first, second, "theirs"].map((guid) => stateOf(service, guid!))).toEqual(["compressed", "pending", "pending"]);
      expect(writes.map((write) => write.state)).toEqual(["compressed"]);
    });
  });
});

describe("a read of a Texture its background encode is writing", () => {
  const path = "assets/busy.hasset", guid = "busy", pixels = pngHeader(1, 1);

  /**
   * A Texture whose file is being written and stays so until `finish`. A read of a revision meanwhile fails, as browser
   * storage fails it from the write's start: the file changes under it, and the catalog follows only after the write.
   */
  async function busyTexture() {
    const { storage, service } = await openService(standInEncode, (seeded) => writeLegacyOddTexture(seeded, path, guid));
    await service.registry!.getAssetLocator(guid);
    service.assetLoadingService.trim({ force: true });
    const write = storage.writeBinary.bind(storage), read = storage.readBinaryRange.bind(storage);
    let finish!: () => void, writing = false, attempts = 0;
    const held = new Promise<void>((resolve) => { finish = resolve; });
    vi.spyOn(storage, "writeBinary").mockImplementation(async (target, ...rest) => {
      if (target !== path) return write(target, ...rest);
      writing = true;
      await held;
      const result = await write(target, ...rest);
      writing = false;
      return result;
    });
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (target, offset, length, revision, ...rest) => {
      if (target === path && writing && revision !== undefined) {
        attempts++;
        throw new SourceRevisionChangedError(`Source revision changed: ${path}`);
      }
      return read(target, offset, length, revision, ...rest);
    });
    const written = service.registry!.setCompressionState(guid, "pending");
    await vi.waitFor(() => expect(writing).toBe(true));
    return { service, finish, written, attempts: () => attempts };
  }

  it.each(["chunk", "document and chunks"] as const)("reads its %s once the write is done", async (kind) => {
    const { service, finish, written, attempts } = await busyTexture();
    const reading = kind === "chunk" ? service.readAssetChunk(path, "pixels")
      : service.loadDocumentWithChunks("texture", path, ["pixels"]).then(({ document, chunks }) => ({ ...document, pixels: chunks.get("pixels") }));
    reading.catch(() => {});
    await vi.waitFor(() => expect(attempts()).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 30));
    // No further attempt while the write runs: each would fail as the first did.
    expect(attempts()).toBe(1);
    finish();
    const value = await reading;
    if (kind === "chunk") expect(value).toEqual(pixels);
    // The version the write left, whole.
    else expect(value).toMatchObject({ compressionState: "pending", pixels });
    await written;
    service.dispose();
  });

  it("gives up with its message when the write does not end, and at once when its reader cancels", async () => {
    const { service, finish, written } = await busyTexture();
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const cancelled = service.readAssetChunk(path, "pixels", { signal: controller.signal });
      const stuck = service.readAssetChunk(path, "pixels");
      const outcomes = [expect(cancelled).rejects.toThrow(/abort/i), expect(stuck).rejects.toThrow("changed during 3 read attempts")] as const;
      await vi.advanceTimersByTimeAsync(100);
      controller.abort();
      await outcomes[0];
      await vi.advanceTimersByTimeAsync(60_000);
      await outcomes[1];
    } finally { vi.useRealTimers(); }
    finish();
    await written;
    service.dispose();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeWebLocks } from "@haptic/vfs/test-support/fake-web-locks";
import { createMemoryOpfsRoot, opfsProjectFolder } from "@haptic/vfs/test-support/memory-opfs";
import { applyScalabilityPatch, createEmptyProject, defaultScalabilitySettings, isProjectOpenElsewhere, MAIN_SCENE_FILE, PRIMITIVE_MESH_DIMENSIONS, PROJECT_FILE, qualityPresetPatch, SourceRevisionChangedError, type SerializedScene, type ProjectStorage } from "@haptic/core";
import { ElectronStorageAdapter, MemoryStorageAdapter, OpfsStorageAdapter, pickImportFiles, type ElectronProjectBridge } from "@haptic/vfs";
import { encodeAssetDocument, SPECULATIVE_CATALOG_READ_BYTES } from "@haptic/assets";
import { encodeHasset, decodeHasset } from "@haptic/assets/hasset";
import { engineContentStorage } from "@haptic/assets/test-support/engine-content-node";
import { createEmptyProjectFiles } from "@haptic/assets/test-support/project-files";
import { convertHdrEnvironmentOffMainThread } from "@haptic/assets/import-worker-client";
import { buildFloatDdsCubeFixture, buildRadianceHdrFixture } from "@haptic/test-kit/environment-fixtures";
import { createStepProgress, starterStepCount } from "../lib/create-project";
import { loadKenneyMannequinGlb } from "../lib/kenney-mannequin";
import { ProjectService } from "./project-service";
import { setEncodeQueuePauseReason } from "./encode-queue-pause";
import { textureEncodeQueue } from "../testing/texture-encode-queue";
import { DocumentService } from "./document-service";

beforeEach(() => {
  const root = createMemoryOpfsRoot();
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => root } });
});
afterEach(() => vi.unstubAllGlobals());

vi.mock("@haptic/vfs", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@haptic/vfs")>();
  return { ...mod, pickImportFiles: vi.fn(mod.pickImportFiles) };
});

vi.mock("@haptic/assets/import-worker-client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@haptic/assets/import-worker-client")>();
  return { ...mod, convertHdrEnvironmentOffMainThread: vi.fn(mod.convertHdrEnvironmentOffMainThread) };
});

vi.mock("../lib/kenney-mannequin", async (importOriginal) => {
  const mod =
    await importOriginal<typeof import("../lib/kenney-mannequin")>();
  return { ...mod, loadKenneyMannequinGlb: vi.fn(mod.loadKenneyMannequinGlb) };
});

function workerFactory() {
  const workers: Array<{
    encode: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }> = [];
  const create = vi.fn(() => {
    const encode = vi.fn(async () => ({ ktx2: new Uint8Array(), wallMs: 0 }));
    const dispose = vi.fn();
    const worker = Object.assign(encode, {
      dispose,
      recycleCount: () => 0,
    });
    workers.push({ encode, dispose });
    return worker;
  });
  return { create, workers };
}

describe("ProjectService lifecycle", () => {
  it.each([
    ["blank", false],
    ["2d", false],
    ["empty", false],
    ["blank", true],
  ] as const)("ticks a %s starter's progress (pixel art %s) once per step the count promises, ending at 100 only on the final step", async (kind, pixelArt) => {
    const service = new ProjectService(new MemoryStorageAdapter("documents"));
    const percents: number[] = [];
    const progress = createStepProgress(starterStepCount(kind), (percent) => percents.push(percent));
    // The editor's attach step comes first and its final step last.
    progress.advance();
    await service.createEmptyProject(`Counted ${kind}`, { kind, pixelArt }, progress);
    expect(percents.at(-1)).toBeLessThan(100);
    progress.advance();
    expect(percents.at(-1)).toBe(100);
    expect(percents[0]).toBe(0);
    expect(percents).toEqual([...percents].sort((a, b) => a - b));
    expect(new Set(percents).size).toBe(percents.length);
  });

  it("names a new project's Scene as its asset, so scene events report the name the Content Browser shows", async () => {
    for (const kind of ["blank", "2d", "empty"] as const) {
      const service = new ProjectService(new MemoryStorageAdapter("documents"));
      await service.createEmptyProject("Named", { kind });
      const { name } = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
      expect(name).toBe(service.registry!.getByPath(MAIN_SCENE_FILE)!.header.name);
      await service.closeProject();
    }
  });

  it("starts a Blank project's main scene empty on a black background, and a Basic 3D one with its starter content", async () => {
    const blankStorage = new MemoryStorageAdapter("documents");
    const blank = new ProjectService(blankStorage);
    await blank.createEmptyProject("Blank Scene", { kind: "blank" });
    const empty = await blank.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    expect(empty.viewportMode).toBe("3d");
    expect(empty.actors).toEqual([]);
    expect(empty.settings).toMatchObject({ environmentSource: "skybox", environmentColor: [0, 0, 0], defaultCameraActorId: null });
    blank.dispose();
    // Opening it again adds no Class: a project needs a Scene, never a Class.
    const reopened = new ProjectService(blankStorage);
    const { document } = await reopened.loadCurrentProject();
    expect(reopened.registry!.list().filter((asset) => asset.rootId === "project").map((asset) => `${asset.header.type}:${asset.path}`))
      .toEqual([`Scene:${MAIN_SCENE_FILE}`]);
    expect(document.graphs).toEqual([]);
    await reopened.closeProject();

    const basic = new ProjectService(new MemoryStorageAdapter("documents"));
    await basic.createEmptyProject("Basic Scene", { kind: "empty" });
    const starter = await basic.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    expect(starter.actors.length).toBeGreaterThan(0);
    expect(starter.settings.environmentSource).toBe("skybox");
    expect(starter.settings.defaultCameraActorId).not.toBeNull();
    // Something to stand on: a floor whose top is at the Mannequin's feet, solid for physics.
    const floor = starter.actors.find((actor) => actor.name === "Floor")!;
    expect(floor.components[0]!.properties).toMatchObject({ meshKind: "box", collisionMode: "simple" });
    expect(floor.transform.position[1] + (floor.transform.scale[1] * PRIMITIVE_MESH_DIMENSIONS.size) / 2).toBeCloseTo(0, 6);
    await basic.closeProject();
  });

  it("stores a project under a folder name Windows can hold and keeps the typed name", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    const { document } = await service.createEmptyProject("Con: Air?", { kind: "blank" });
    expect(document.metadata.name).toBe("Con: Air?");
    await service.closeProject();
    await service.createEmptyProject("CON", { kind: "blank" });
    await service.closeProject();
    expect((await storage.listProjects()).map((project) => project.name).sort()).toEqual(["CON_", "Con_Air"]);
    service.dispose();
  });

  it("blocks every exposed project writer while keeping authoring reads and derived storage available", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    const project = await service.createEmptyProject("Protected", { kind: "2d" });
    const scene = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    const before = await storage.readBinary(MAIN_SCENE_FILE);
    const registry = service.registry!;
    const publicStorage = service.storagePort;
    const blobs = registry.blobsFor("project");
    const derived = new MemoryStorageAdapter("opfs");
    await derived.openDocumentsProject("Diagnostics");
    service.setDerivedStorage(derived);
    const lease = service.lockAuthoringWrites("Read-only during Simulation Play");
    expect(await lease.ready).toBe(true);
    try {
      await expect(service.saveDocument("scene", MAIN_SCENE_FILE, { ...scene, name: "Blocked" })).rejects.toThrow(/Read-only/);
      await expect(service.saveProject(project.document, project.layouts)).rejects.toThrow(/Read-only/);
      await expect(registry.createFolder("project", "Blocked")).rejects.toThrow(/Read-only/);
      await expect(registry.storageFor("project").writeText("assets/direct.txt", "Blocked")).rejects.toThrow(/Read-only/);
      await expect(blobs.writeBlob("blocked", new Uint8Array([1]))).rejects.toThrow(/Read-only/);
      await expect(publicStorage.remove(MAIN_SCENE_FILE)).rejects.toThrow(/Read-only/);
      await expect(service.extensions.create("Blocked")).rejects.toThrow(/Read-only/);
      expect((await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene).name).toBe(scene.name);
      expect(await publicStorage.readBinary(MAIN_SCENE_FILE)).toEqual(before);
      await derived.writeText("profile.json", "diagnostic");
      expect(await derived.readText("profile.json")).toBe("diagnostic");
      expect(await storage.exists("assets/Blocked")).toBe(false);
      expect(await storage.exists("assets/.blobs/blocked")).toBe(false);
    } finally { lease.release(); }
    await service.saveDocument("scene", MAIN_SCENE_FILE, { ...scene, name: "After" });
    expect((await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene).name).toBe("After");
    await service.closeProject();
  });

  it("waits for a complete already-admitted multi-document save and refuses new saves while draining", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    const project = await service.createEmptyProject("SaveLane", { kind: "2d" });
    const scene = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    let proceed!: () => void;
    let wroteScene!: () => void;
    const firstWrite = new Promise<void>(resolve => { wroteScene = resolve; });
    const paused = new Promise<void>(resolve => { proceed = resolve; });
    const saving = service.withBaselineSave(async writer => {
      await writer.saveDocument("scene", MAIN_SCENE_FILE, { ...scene, name: "Saved baseline" });
      wroteScene();
      await paused;
      await writer.saveProject({ ...project.document, metadata: { ...project.document.metadata, version: "2.0" } }, project.layouts);
    });
    await firstWrite;
    const lease = service.lockAuthoringWrites("Session is preparing");
    let ready = false;
    void lease.ready.then(acquired => { ready = acquired; });
    await expect(service.saveDocument("scene", MAIN_SCENE_FILE, scene)).rejects.toThrow(/preparing/);
    // A rename (with its Class reference rewrites) is refused while draining too,
    // rather than writing until the lock lands mid-rename.
    await expect(service.renameAsset(service.guidForPath(MAIN_SCENE_FILE)!, "Renamed")).rejects.toThrow(/preparing/);
    expect(await storage.exists(MAIN_SCENE_FILE)).toBe(true);
    expect(ready).toBe(false);
    proceed();
    await saving;
    expect(await lease.ready).toBe(true);
    expect(JSON.parse(await storage.readText(PROJECT_FILE)).metadata.version).toBe("2.0");
    expect((await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene).name).toBe("Saved baseline");
    lease.release();
    await service.closeProject();
  });

  it("runs work as the project's only writer: after admitted saves finish, refusing every other writer, writing through its own storage", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    await service.createEmptyProject("Alone", { kind: "2d" });
    const scene = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    await storage.writeText("assets/.blobs/loose", "x");
    let proceed!: () => void;
    let wroteScene!: () => void;
    const firstWrite = new Promise<void>(resolve => { wroteScene = resolve; });
    const paused = new Promise<void>(resolve => { proceed = resolve; });
    const saving = service.withBaselineSave(async writer => {
      await writer.saveDocument("scene", MAIN_SCENE_FILE, { ...scene, name: "Saved first" });
      wroteScene();
      await paused;
    });
    await firstWrite;
    const steps: string[] = [];
    let kept: ProjectStorage | null = null;
    const alone = service.withExclusiveWrites("Removing unused files", async (own) => {
      steps.push("work");
      kept = own;
      await expect(service.saveDocument("scene", MAIN_SCENE_FILE, scene)).rejects.toThrow(/Removing unused files/);
      await expect(service.storagePort.remove("assets/.blobs/loose")).rejects.toThrow(/Removing unused files/);
      await own.remove("assets/.blobs/loose");
      return "done";
    });
    // A save admitted before it ends first; new writers are refused meanwhile.
    await expect(service.saveDocument("scene", MAIN_SCENE_FILE, scene)).rejects.toThrow(/Removing unused files/);
    expect(steps).toEqual([]);
    proceed();
    await saving;
    expect(await alone).toBe("done");
    expect(await storage.exists("assets/.blobs/loose")).toBe(false);
    expect((await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene).name).toBe("Saved first");
    // Its storage writes nothing once it ended, and writers are admitted again.
    await expect(kept!.writeText("assets/.blobs/late", "x")).rejects.toThrow();
    expect(await storage.exists("assets/.blobs/late")).toBe(false);
    await service.saveDocument("scene", MAIN_SCENE_FILE, { ...scene, name: "After" });
    await service.closeProject();
  });

  it("refuses to run as the only writer while another operation holds project writes, and stops waiting when aborted", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    await service.createEmptyProject("Held", { kind: "2d" });
    const scene = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    const work = vi.fn(async () => "ran");

    const simulation = service.lockAuthoringWrites("Read-only during Simulation Play");
    await expect(service.withExclusiveWrites("Removing unused files", work)).rejects.toThrow(/Simulation/);
    simulation.release();
    expect(work).not.toHaveBeenCalled();

    // Waiting for an admitted save: an abort ends the wait, runs nothing and admits writers again.
    let proceed!: () => void;
    const paused = new Promise<void>(resolve => { proceed = resolve; });
    let started!: () => void;
    const saveStarted = new Promise<void>(resolve => { started = resolve; });
    const saving = service.withBaselineSave(async () => {
      started();
      await paused;
    });
    await saveStarted;
    const controller = new AbortController();
    const waiting = service.withExclusiveWrites("Removing unused files", work, controller.signal);
    controller.abort();
    await expect(waiting).rejects.toThrow();
    expect(work).not.toHaveBeenCalled();
    proceed();
    await saving;
    await service.saveDocument("scene", MAIN_SCENE_FILE, { ...scene, name: "After" });
    await service.closeProject();
  });

  it("waits for a Face Size conversion to write its Texture before running as the only writer", async () => {
    // The conversion writes the cube's blob, then the header naming it: removing unused files in between
    // could take a blob the conversion found already stored, and the header would name a missing file.
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    await service.createEmptyProject("Sky", { kind: "2d" });
    const [sky] = await service.registry!.importFile("project", "", "Sky.hdr", buildRadianceHdrFixture({ width: 64, height: 32, color: () => [1, 1, 1] }), { hdrFaceSize: 128 });
    const guid = sky!.header.guid;
    const converting = () => {
      let started!: () => void;
      let finish!: () => void;
      const running = new Promise<void>((resolve) => { started = resolve; });
      const release = new Promise<void>((resolve) => { finish = resolve; });
      const convert = async () => {
        started();
        await release;
        return buildFloatDdsCubeFixture({ size: 4, halfFloat: true });
      };
      return { running, finish, convert };
    };
    const steps: string[] = [];
    const alone = () => service.withExclusiveWrites("Removing unused files", async () => { steps.push("work"); });

    // Texture Details' Face Size, through the project service.
    const details = converting();
    vi.mocked(convertHdrEnvironmentOffMainThread).mockImplementationOnce(details.convert);
    const reconverted = service.reconvertHdrEnvironment(guid, 512);
    await details.running;
    const first = alone();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(steps).toEqual([]);
    details.finish();
    expect(await reconverted).toBe(true);
    await first;
    expect(steps).toEqual(["work"]);

    // The same through the registry editor tools are handed.
    const tools = converting();
    const viaRegistry = service.registry!.reconvertHdrEnvironment(guid, 256, tools.convert);
    await tools.running;
    const second = alone();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(steps).toEqual(["work"]);
    tools.finish();
    expect(await viaRegistry).toBe(true);
    await second;
    expect(steps).toEqual(["work", "work"]);
    expect(service.registry!.getByGuid(guid)!.header.payload).toMatchObject({ hdrFaceSize: 256 });
    await service.closeProject();
  });

  it("drains an active texture encode through its final chunk commit before admitting a session baseline", async () => {
    const storage = new MemoryStorageAdapter("documents");
    let finishEncode!: (result: { ktx2: Uint8Array; wallMs: number }) => void;
    const service = new ProjectService(storage, { encode: () => new Promise(resolve => { finishEncode = resolve; }) });
    await service.createEmptyProject("EncodeDrain", { kind: "2d" });
    await storage.writeBinary("assets/test.hasset", await encodeHasset({
      header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid: "encode-drain", type: "Texture", name: "Test", engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null, payload: { usage: "albedo", compressionState: "encode_failed" } },
      chunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: new Uint8Array([1, 2, 3]) }],
    }));
    await service.registry!.reindexPath("assets/test.hasset");
    textureEncodeQueue(service).enqueue({ assetGuid: "encode-drain", loadSource: () => Promise.resolve(new Uint8Array([1])), settings: { format: "uastc", quality: 2, maxDimension: 2048, generateMipmaps: true } });
    await vi.waitFor(() => expect(finishEncode).toBeTypeOf("function"));
    const lease = service.lockAuthoringWrites("Read-only baseline");
    let ready = false;
    void lease.ready.then(acquired => { ready = acquired; });
    await Promise.resolve();
    expect(ready).toBe(false);
    finishEncode({ ktx2: new Uint8Array([9, 8, 7]), wallMs: 1 });
    expect(await lease.ready).toBe(true);
    const saved = await decodeHasset(await storage.readBinary("assets/test.hasset"));
    expect(saved.header.payload.compressionState).toBe("compressed");
    expect([...saved.chunks.values()].some(bytes => bytes.length === 3 && bytes[0] === 9)).toBe(true);
    lease.release();
    await service.closeProject();
  });

  it("lets a texture commit already writing finish before Close Project releases the folder", async () => {
    const storage = new MemoryStorageAdapter("documents");
    let finishEncode!: (result: { ktx2: Uint8Array; wallMs: number }) => void;
    const service = new ProjectService(storage, { encode: () => new Promise(resolve => { finishEncode = resolve; }) });
    await service.createEmptyProject("EncodeClose", { kind: "2d" });
    await storage.writeBinary("assets/test.hasset", await encodeHasset({
      header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid: "encode-close", type: "Texture", name: "Test", engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null, payload: { usage: "albedo", compressionState: "encode_failed" } },
      chunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: new Uint8Array([1, 2, 3]) }],
    }));
    await service.registry!.reindexPath("assets/test.hasset");
    const write = storage.writeBinary.bind(storage);
    let resumeCommit!: () => void;
    const commitPaused = new Promise<void>(resolve => { resumeCommit = resolve; });
    let commitStarted!: () => void;
    const started = new Promise<void>(resolve => { commitStarted = resolve; });
    // Pause the write that carries the encoded KTX2 (9, 8, 7), not the encoding-state write.
    const carriesKtx2 = (bytes: Uint8Array) => bytes.some((value, index) => value === 9 && bytes[index + 1] === 8 && bytes[index + 2] === 7);
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      if (path.startsWith("assets/test") && carriesKtx2(bytes)) { commitStarted(); await commitPaused; }
      return write(path, bytes);
    });
    const release = vi.spyOn(storage, "releaseFolder");
    textureEncodeQueue(service).enqueue({ assetGuid: "encode-close", loadSource: () => Promise.resolve(new Uint8Array([1])), settings: { format: "uastc", quality: 2, maxDimension: 2048, generateMipmaps: true } });
    await vi.waitFor(() => expect(finishEncode).toBeTypeOf("function"));
    finishEncode({ ktx2: new Uint8Array([9, 8, 7]), wallMs: 1 });
    await started;
    const closing = service.closeProject();
    await new Promise(resolve => setTimeout(resolve, 0));
    // The next project would reuse this storage, so the folder stays bound until the commit lands.
    expect(release).not.toHaveBeenCalled();
    resumeCommit();
    await closing;
    expect(release).toHaveBeenCalled();
    await storage.openDocumentsProject("EncodeClose");
    const saved = await decodeHasset(await storage.readBinary("assets/test.hasset"));
    expect(saved.header.payload.compressionState).toBe("compressed");
  });

  it("writes nothing for a texture encode that finishes after Close Project has begun", async () => {
    const storage = new MemoryStorageAdapter("documents");
    let finishEncode!: (result: { ktx2: Uint8Array; wallMs: number }) => void;
    const service = new ProjectService(storage, { encode: () => new Promise(resolve => { finishEncode = resolve; }) });
    await service.createEmptyProject("EncodeLate", { kind: "2d" });
    await storage.writeBinary("assets/test.hasset", await encodeHasset({
      header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid: "encode-late", type: "Texture", name: "Test", engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null, payload: { usage: "albedo", compressionState: "encode_failed" } },
      chunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: new Uint8Array([1, 2, 3]) }],
    }));
    await service.registry!.reindexPath("assets/test.hasset");
    textureEncodeQueue(service).enqueue({ assetGuid: "encode-late", loadSource: () => Promise.resolve(new Uint8Array([1])), settings: { format: "uastc", quality: 2, maxDimension: 2048, generateMipmaps: true } });
    await vi.waitFor(() => expect(finishEncode).toBeTypeOf("function"));
    await vi.waitFor(() => expect(service.textureEncodingGuids.has("encode-late")).toBe(true));
    const release = storage.releaseFolder.bind(storage);
    let resumeRelease!: () => void;
    const releasePaused = new Promise<void>(resolve => { resumeRelease = resolve; });
    let releaseStarted!: () => void;
    const releasing = new Promise<void>(resolve => { releaseStarted = resolve; });
    vi.spyOn(storage, "releaseFolder").mockImplementation(async () => {
      releaseStarted();
      await releasePaused;
      return release();
    });
    const writes = vi.spyOn(storage, "writeBinary");
    const closing = service.closeProject();
    await releasing;
    // The encode lands while the folder is being released and the old registry is still set.
    finishEncode({ ktx2: new Uint8Array([9, 8, 7]), wallMs: 1 });
    // The queue counts a job until its completion handler has finished.
    await vi.waitFor(() => expect(textureEncodeQueue(service).depth).toBe(0));
    resumeRelease();
    await closing;
    expect(writes).not.toHaveBeenCalled();
  });

  it.each(["chunk", "document"] as const)("retries a complete %s read after a concurrent save without retaining the failed snapshot", async (kind) => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("ConcurrentRead");
    const service = new ProjectService(storage);
    await service.loadCurrentProject();
    const path = "assets/Racing.scene.hasset";
    const bytes = (name: string) => encodeAssetDocument({ type: "Scene", name, guid: "racing", version: 1, payload: { name, actors: [] } });
    await storage.writeBinary(path, await bytes("Before"));
    await service.registry!.reindexPath(path);
    const after = await bytes("After saving");
    const read = storage.readBinaryRange.bind(storage);
    let saved = false;
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (assetPath, offset, length, revision) => {
      if (assetPath === path && revision !== undefined && !saved) {
        saved = true;
        await storage.writeBinary(path, after);
      }
      return read(assetPath, offset, length, revision);
    });
    const value = kind === "chunk"
      ? JSON.parse(new TextDecoder().decode((await service.readAssetChunk(path, "document"))!))
      : await service.loadDocument("scene", path);
    expect(saved).toBe(true);
    expect(value).toMatchObject({ name: "After saving", actors: [] });
    service.assetLoadingService.trim({ force: true });
    expect(service.assetLoadingService.snapshot()).toMatchObject({ sourceBytes: 0, decodedBytes: 0, temporaryBytes: 0, entries: [] });
    service.dispose();
  });

  it.each(["chunk", "document"] as const)("reserves the current revision before a growing %s payload is read", async (kind) => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("GrowingRead");
    const service = new ProjectService(storage);
    await service.loadCurrentProject();
    const path = "assets/Growing.scene.hasset";
    const before = { name: "Before", actors: [] };
    const after = { name: "After saving", actors: [], notes: "x".repeat(8192) };
    const bytes = (payload: Record<string, unknown>) => encodeAssetDocument({ type: "Scene", name: "Growing", guid: "growing", version: 1, payload });
    await storage.writeBinary(path, await bytes(before));
    const registry = service.registry!;
    await registry.reindexPath(path);
    const replacement = await bytes(after);
    const estimate = registry.chunkByteLength.bind(registry);
    let saved = false;
    vi.spyOn(registry, "chunkByteLength").mockImplementation(async (...args) => {
      const length = await estimate(...args);
      if (args[0] === "growing" && !saved) {
        saved = true;
        await storage.writeBinary(path, replacement);
      }
      return length;
    });
    const reservations: Array<{ bytes: number; reserved: number }> = [];
    const read = storage.readBinaryRange.bind(storage);
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (assetPath, offset, length, revision) => {
      if (assetPath === path && offset > 12 && length > 0) {
        reservations.push({ bytes: length, reserved: service.assetLoadingService.snapshot().reservedSourceBytes });
      }
      return read(assetPath, offset, length, revision);
    });
    const value = kind === "chunk"
      ? JSON.parse(new TextDecoder().decode((await service.readAssetChunk(path, "document"))!))
      : await service.loadDocument("scene", path);
    expect(value).toMatchObject({ name: after.name, actors: [] });
    expect(saved).toBe(true);
    // A load starts from the revision the registry indexes, so a write that no reindex announced is caught by the
    // read's own storage check and read once more at the current revision. Each read is reserved before it starts.
    expect(reservations.length).toBeGreaterThanOrEqual(1);
    expect(reservations.length).toBeLessThanOrEqual(2);
    for (const reservation of reservations) expect(reservation.reserved).toBeGreaterThanOrEqual(reservation.bytes);
    service.assetLoadingService.trim({ force: true });
    expect(service.assetLoadingService.snapshot()).toMatchObject({ sourceBytes: 0, decodedBytes: 0, temporaryBytes: 0, entries: [] });
    service.dispose();
  });

  it.each(["changing", "cancelled", "corrupt", "project changed"] as const)("bounds ordinary source-read retries for %s failures", async (mode) => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("FailedRead");
    const service = new ProjectService(storage);
    await service.loadCurrentProject();
    const path = "assets/Racing.scene.hasset";
    await storage.writeBinary(path, await encodeAssetDocument({ type: "Scene", name: "Racing", guid: "racing", version: 1, payload: { actors: [] } }));
    await service.registry!.reindexPath(path);
    const read = storage.readBinaryRange.bind(storage);
    const controller = new AbortController();
    let attempted = 0;
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (assetPath, offset, length, revision) => {
      if (assetPath === path && revision !== undefined) {
        attempted++;
        if (mode === "cancelled") controller.abort();
        if (mode === "project changed") service.dispose();
        if (mode === "corrupt") throw new Error("Corrupt chunk data");
        throw new SourceRevisionChangedError("Concurrent save");
      }
      return read(assetPath, offset, length, revision);
    });
    await expect(service.readAssetChunk(path, "document", { signal: controller.signal })).rejects.toThrow(
      mode === "changing" ? "3 read attempts" : mode === "corrupt" ? "Corrupt chunk data" : /abort|project changed/i,
    );
    expect(attempted).toBe(mode === "changing" ? 3 : 1);
    service.dispose();
  });

  it.each(["catalog", "payload"] as const)("aborts a chunk read's pending %s transport when its consumer cancels", async (phase) => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("CancelledTransport");
    const service = new ProjectService(storage);
    await service.loadCurrentProject();
    const path = "assets/Pending.scene.hasset";
    await storage.writeBinary(path, await encodeAssetDocument({ type: "Scene", name: "Pending", guid: "pending", version: 1, payload: { actors: [] } }));
    await service.registry!.reindexPath(path);
    const port: ProjectStorage = storage;
    const read = port.readBinaryRange.bind(port);
    // Project scaffolding leaves its Scene read cached until the retention trim.
    service.assetLoadingService.trim({ force: true });
    let transportSignal: AbortSignal | undefined;
    vi.spyOn(port, "readBinaryRange").mockImplementation(async (...args) => {
      const [assetPath, offset, , , options] = args;
      if (assetPath === path && (phase === "catalog" ? offset === 0 : offset > 12)) {
        transportSignal = options?.signal;
        if (!transportSignal) throw new Error("Pending transport has no cancellation signal");
        const signal = transportSignal;
        signal.throwIfAborted();
        return new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
      }
      return read(...args);
    });
    const controller = new AbortController();
    const reading = service.readAssetChunk(path, "document", { signal: controller.signal });
    const rejected = expect(reading).rejects.toThrow(/abort|cancel/i);
    await vi.waitFor(() => expect(transportSignal).toBeDefined());
    controller.abort();
    await rejected;
    expect(transportSignal!.aborted).toBe(true);
    await vi.waitFor(() => expect(service.assetLoadingService.snapshot()).toMatchObject({ sourceBytes: 0, decodedBytes: 0, temporaryBytes: 0 }));
    service.dispose();
  });

  it("opens an idle project without reading inline Scene bodies or unrelated source chunks", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("IdleCatalog");
    const service = new ProjectService(storage);
    await service.loadCurrentProject();
    await storage.writeBinary("assets/unused.scene.hasset", await encodeAssetDocument({
      type: "Scene", name: "Unused", guid: "unused-scene", version: 1,
      payload: { name: "Unused", actors: [], notes: "x".repeat(256 * 1024) },
    }, { extraChunks: [{ id: "unused-source", kind: "source", mime: "application/octet-stream", data: new Uint8Array(1024 * 1024) }] }));
    const fullReads = vi.spyOn(storage, "readBinary");
    const rangeReads = vi.spyOn(storage, "readBinaryRange");
    await service.loadCurrentProject();
    expect(service.registry!.getByGuid("unused-scene")?.header.name).toBe("Unused");
    expect(fullReads.mock.calls.filter(([path]) => path.endsWith(".hasset") || path.includes(".blobs/"))).toEqual([]);
    expect(rangeReads.mock.calls.filter(([path]) => path.includes(".blobs/"))).toEqual([]);
    // Its catalog read at most: never the 256 KiB Scene body behind the header.
    const sceneBytes = rangeReads.mock.calls
      .filter(([path]) => path === "assets/unused.scene.hasset")
      .reduce((sum, [, , length]) => sum + length, 0);
    expect(sceneBytes).toBeGreaterThan(0);
    expect(sceneBytes).toBeLessThanOrEqual(SPECULATIVE_CATALOG_READ_BYTES);
    expect(service.assetLoadingService.snapshot()).toMatchObject({ sourceBytes: 0, decodedBytes: 0, entries: [] });
    service.dispose();
  });

  it("shares source ownership with open asset editors and frees cached sources when their final tab closes", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("ScopedEditors");
    const project = new ProjectService(storage);
    await project.loadCurrentProject();
    const action = project.registry!.list().find((asset) => asset.header.type === "InputAction")!;
    const documents = new DocumentService();
    const id = await documents.openDocument(project, { kind: "input-action", path: action.path, label: action.header.name });
    const working = documents.getDocument(id)!;
    const changed = { ...(working.content as Record<string, unknown>), name: "Unsaved Name" };
    documents.updateAssetDocument(id, changed);
    expect(project.assetLoadingService.snapshot().entries.some((entry) => entry.owners.includes(`Asset Editor: ${id}`))).toBe(true);
    const other = project.createAssetLoadScope("Preview");
    const persisted = await project.loadDocument("input-action", action.path, { scope: other });
    expect(persisted).not.toMatchObject({ name: "Unsaved Name" });
    documents.closeDocument(id);
    project.assetLoadingService.trim({ force: true });
    expect(project.assetLoadingService.snapshot().entries.some((entry) => entry.owners.includes("Preview"))).toBe(true);
    other.dispose();
    project.assetLoadingService.trim({ force: true });
    expect(project.assetLoadingService.snapshot()).toMatchObject({ sourceBytes: 0, decodedBytes: 0, entries: [] });
    expect(working.content).toMatchObject({ name: "Unsaved Name" });
    project.dispose();
  });

  it("initializes and disposes provider resources idempotently", () => {
    const factory = workerFactory();
    const service = new ProjectService(new MemoryStorageAdapter("documents"), {
      createWorkerEncode: factory.create,
    });

    expect(factory.create).not.toHaveBeenCalled();
    service.initialize();
    service.initialize();
    expect(factory.create).toHaveBeenCalledTimes(1);

    service.dispose();
    service.dispose();
    expect(factory.workers[0]?.dispose).toHaveBeenCalledTimes(1);
  });

  it("keeps provider resources alive when a project closes", async () => {
    const factory = workerFactory();
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage, {
      createWorkerEncode: factory.create,
    });
    service.initialize();
    await storage.openDocumentsProject("CloseLifecycle");

    await service.closeProject();

    expect(factory.workers[0]?.dispose).not.toHaveBeenCalled();
    service.dispose();
    expect(factory.workers[0]?.dispose).toHaveBeenCalledTimes(1);
  });

  it("keeps the registry generation rising across a remount, a close and a reopen", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Generation");
    const service = new ProjectService(storage);
    await service.loadCurrentProject();
    const opened = service.registryGeneration;

    // A remount scans the same files into a new registry.
    await service.remountRegistry();
    const remounted = service.registryGeneration;
    expect(remounted).toBeGreaterThan(opened);

    await service.closeProject();
    const closed = service.registryGeneration;
    expect(closed).toBeGreaterThan(remounted);

    await storage.openDocumentsProject("Generation");
    await service.loadCurrentProject();
    expect(service.registryGeneration).toBeGreaterThan(closed);
  });

  it("supports a Strict Mode-style initialize/dispose/remount sequence", () => {
    const factory = workerFactory();
    const service = new ProjectService(new MemoryStorageAdapter("documents"), {
      createWorkerEncode: factory.create,
    });
    const pause = vi.spyOn(textureEncodeQueue(service), "pause");

    service.initialize();
    service.dispose();
    setEncodeQueuePauseReason("strict-mode-test", true);
    expect(pause).not.toHaveBeenCalled();

    service.initialize();
    expect(factory.create).toHaveBeenCalledTimes(2);
    expect(pause).toHaveBeenCalledTimes(1);
    service.dispose();
    expect(
      factory.workers.map(({ dispose }) => dispose.mock.calls.length),
    ).toEqual([1, 1]);
    setEncodeQueuePauseReason("strict-mode-test", false);
  });
});

describe("project round-trip", () => {
  it("H13: saves and reloads replacement and explicitly empty asset bindings", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("InputRoundTrip");
    const service = new ProjectService(storage);
    const { document, layouts } = await service.loadCurrentProject();
    const asset = service.registry!.list().find((entry) => entry.header.type === "InputAction" && entry.header.name === "Jump")!;
    expect(asset).toBeDefined();
    const payload = await service.loadDocument("input-action", asset.path);
    for (const bindings of [
      [{ id: "primary", device: "key", code: "KeyF" }, { id: "alternate", device: "key", code: "KeyH" }],
      [],
    ]) {
      await service.saveDocument("input-action", asset.path, { ...payload, bindings });
      await service.saveProject(document, layouts);
      const reloaded = new ProjectService(storage);
      await reloaded.loadCurrentProject();
      const restored = await reloaded.loadDocument("input-action", asset.path);
      expect(restored).toMatchObject({ bindings });
    }
  });
  it("creates and saves a new project", async () => {
    localStorage.clear();
    const storage = new OpfsStorageAdapter();
    const service = new ProjectService(storage);
    await storage.openDocumentsProject("RoundTrip.hproject");

    const { document, layouts } = await service.loadCurrentProject();
    expect(document.metadata.name).toBeTruthy();
    expect(layouts.tabOrder).toEqual([]);

    await service.saveProject(document, layouts);

    const exists = await storage.exists(PROJECT_FILE);
    expect(exists).toBe(true);
  });

  it("leaves project.json untouched, updatedAt included, when a save changes nothing", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    const { document, layouts } = await service.createEmptyProject("Unchanged", { kind: "2d" });
    await service.saveProject(document, layouts);
    const before = await storage.readText(PROJECT_FILE);
    const writes = vi.spyOn(storage, "writeText");
    await service.saveProject(document, layouts);
    expect(writes.mock.calls.map(([path]) => path)).not.toContain(PROJECT_FILE);
    expect(await storage.readText(PROJECT_FILE)).toBe(before);
    // A real change is written with a new stamp.
    await service.saveProject({ ...document, metadata: { ...document.metadata, version: "2.0" } }, layouts);
    expect(JSON.parse(await storage.readText(PROJECT_FILE)).metadata.version).toBe("2.0");
  });

  it("stores a packaged Scalability level by its name, which a project reads back as the level is tuned then", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    const { document, layouts } = await service.createEmptyProject("Packaged", { kind: "2d" });
    const { water } = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("high")).quality;
    const exportScalability = { quality: { water } };
    await service.saveProject({ ...document, settings: { ...document.settings, exportScalability } }, layouts);
    const stored = JSON.parse(await storage.readText(PROJECT_FILE)).settings.exportScalability;
    expect(stored).toEqual({ quality: { water: { profile: "high", preset: "high" } } });
    expect((await service.loadCurrentProject()).document.settings.exportScalability).toEqual(exportScalability);
  });

  describe("Clone", () => {
    const REPOSITORY = "https://github.com/team/game.git";
    const manifest = (sourceControl?: object) => JSON.stringify({
      ...createEmptyProject("Cloned"),
      guid: "cloned-guid",
      kind: "project",
      ...(sourceControl ? { settings: { ...createEmptyProject("Cloned").settings, sourceControl } } : {}),
    }, null, 2);

    it("clones into a new folder and switches the project to Integrated with the repository and branch", async () => {
      const storage = new MemoryStorageAdapter("documents");
      const service = new ProjectService(storage);
      const handle = await service.cloneProject({
        name: "Cloned Game",
        repositoryUrl: REPOSITORY,
        branch: "develop",
        clone: async (folder) => { await folder.writeText(PROJECT_FILE, manifest()); },
      });
      expect(storage.getCurrentFolder()).toBeNull();
      await storage.openKnownFolder(handle);
      expect(JSON.parse(await storage.readText(PROJECT_FILE)).settings.sourceControl).toMatchObject({ mode: "integrated", repositoryUrl: REPOSITORY, branch: "develop" });
      expect(await storage.exists(".haptic-creating")).toBe(false);
    });

    it("never writes sign-in details typed into the address to project.json", async () => {
      const storage = new MemoryStorageAdapter("documents");
      const service = new ProjectService(storage);
      const signIn = ["someone", ["fake", "token"].join("-")].join(":");
      const handle = await service.cloneProject({
        name: "Signed",
        repositoryUrl: `https://${signIn}@github.com/team/game.git`,
        branch: "main",
        clone: async (folder) => { await folder.writeText(PROJECT_FILE, manifest()); },
      });
      await storage.openKnownFolder(handle);
      const text = await storage.readText(PROJECT_FILE);
      expect(JSON.parse(text).settings.sourceControl.repositoryUrl).toBe(REPOSITORY);
      expect(text).not.toContain(signIn);
    });

    it("saves a project.json that holds sign-in details in its repository address without them", async () => {
      const storage = new MemoryStorageAdapter("documents");
      const service = new ProjectService(storage);
      const signIn = ["someone", ["fake", "token"].join("-")].join(":");
      const handle = await service.cloneProject({
        name: "Committed",
        repositoryUrl: REPOSITORY,
        branch: "main",
        // A teammate committed the address with their token in it.
        clone: async (folder) => {
          await folder.writeText(PROJECT_FILE, manifest({ mode: "integrated", repositoryUrl: `https://${signIn}@github.com/team/game.git`, branch: "main" }));
        },
      });
      const { document, layouts } = await service.openListedProject(handle);
      expect(document.settings.sourceControl.repositoryUrl).toBe(REPOSITORY);
      await service.saveProject(document, layouts);
      expect(await storage.readText(PROJECT_FILE)).not.toContain(signIn);
    });

    it("leaves a project.json that already names the repository as it is, whichever branch was cloned", async () => {
      const storage = new MemoryStorageAdapter("documents");
      const service = new ProjectService(storage);
      const text = manifest({ mode: "integrated", repositoryUrl: "git@github.com:team/game.git", branch: "main", lockOnEdit: "ask", releaseLocksAfterPush: true });
      // The branch in project.json is the team's default; the clone's own branch is its working copy's, so cloning another writes nothing.
      for (const branch of ["main", "art"]) {
        const handle = await service.cloneProject({ name: `Same ${branch}`, repositoryUrl: REPOSITORY, branch, clone: async (folder) => { await folder.writeText(PROJECT_FILE, text); } });
        await storage.openKnownFolder(handle);
        expect(await storage.readText(PROJECT_FILE)).toBe(text);
        await storage.releaseFolder();
      }
    });

    it("refuses a branch without project.json and removes the folder", async () => {
      const storage = new MemoryStorageAdapter("documents");
      const service = new ProjectService(storage);
      await expect(service.cloneProject({
        name: "Empty",
        repositoryUrl: REPOSITORY,
        branch: "main",
        clone: async (folder) => { await folder.writeText("README.md", "Not a game"); },
      })).rejects.toThrow("main has no Haptic project: project.json is missing.");
      expect((await storage.listProjects()).map((project) => project.name)).not.toContain("Empty");
    });

    it("removes the folder of a clone cancelled after its files arrived, and keeps it unlisted", async () => {
      const storage = new MemoryStorageAdapter("documents");
      const service = new ProjectService(storage);
      const controller = new AbortController();
      const error = await service.cloneProject({
        name: "Cancelled",
        repositoryUrl: REPOSITORY,
        branch: "main",
        signal: controller.signal,
        clone: async (folder) => {
          await folder.writeText(PROJECT_FILE, manifest());
          // Cancel is pressed while the clone finishes.
          controller.abort();
        },
      }).then(() => null, (reason: unknown) => reason);
      expect(error).toMatchObject({ kind: "cancelled" });
      expect((await storage.listProjects()).map((project) => project.name)).not.toContain("Cancelled");
    });

    it("refuses a name another project has", async () => {
      const storage = new MemoryStorageAdapter("documents");
      const service = new ProjectService(storage);
      await service.createEmptyProject("Taken", { kind: "2d" });
      await service.closeProject();
      const clone = vi.fn(async () => {});
      await expect(service.cloneProject({ name: "Taken", repositoryUrl: REPOSITORY, branch: "main", clone })).rejects.toThrow("A project with this name already exists.");
      expect(clone).not.toHaveBeenCalled();
    });
  });

  it("creates a project folder without a .hproject suffix", async () => {
    localStorage.clear();
    const storage = new OpfsStorageAdapter();
    const service = new ProjectService(storage);
    await service.createEmptyProject("MyGame");
    expect(storage.getCurrentFolder()?.name).toBe("MyGame");
  });

  it("refuses to create over an existing project folder", async () => {
    localStorage.clear();
    const storage = new OpfsStorageAdapter();
    const service = new ProjectService(storage);
    await service.createEmptyProject("Taken");
    await expect(service.createEmptyProject("Taken")).rejects.toThrow(
      "Name already exists.",
    );
  });

  it("refuses template creation over an existing chosen project and preserves its audio", async () => {
    const storage = new MemoryStorageAdapter("external");
    await storage.pickProjectFolder();
    await storage.writeText(PROJECT_FILE, '{"guid":"original"}');
    await storage.writeBinary("assets/song.wav", new Uint8Array([1, 2, 3]));
    const service = new ProjectService(storage);
    await expect(service.createFromTemplate({
      name: "Replacement",
      pickFolder: true,
      templateFiles: [{ path: PROJECT_FILE, data: new TextEncoder().encode('{"guid":"template"}') }],
    })).rejects.toThrow(/already exists/i);
    expect(await storage.readText(PROJECT_FILE)).toBe('{"guid":"original"}');
    expect(await storage.readBinary("assets/song.wav")).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("does not scaffold a new project when reconnect selects an empty folder", async () => {
    const storage = new MemoryStorageAdapter("external");
    const service = new ProjectService(Object.assign(storage, {
      reconnectFolder: () => storage.pickProjectFolder(),
    }));
    await expect(service.reconnect()).rejects.toThrow(/project/i);
    expect(await storage.readdir("")).toEqual([]);
  });

  describe("Choose Folder… for a missing project folder", () => {
    /** An open project whose storage's picker offers a folder holding `manifest(openGuid)` (null: no project.json). */
    async function openWithPick(manifest: (guid: string) => string | null) {
      const candidate = new MemoryStorageAdapter("external");
      const bound = vi.fn();
      // The picker is part of the storage the service is given: it wraps it as it is.
      const storage = Object.assign(new MemoryStorageAdapter("external"), {
        reconnectFolder: async (validate?: (picked: ProjectStorage) => Promise<void>) => {
          await validate?.(candidate);
          bound();
          return storage.getCurrentFolder()!;
        },
      });
      const service = new ProjectService(storage);
      await service.createEmptyProject("Game", { kind: "2d" });
      const guid = (JSON.parse(await storage.readText(PROJECT_FILE)) as { guid: string }).guid;
      await candidate.pickProjectFolder("Moved");
      const text = manifest(guid);
      if (text !== null) await candidate.writeText(PROJECT_FILE, text);
      return { service, bound, guid };
    }

    it("offers it only where storage can pick a folder", async () => {
      expect(new ProjectService(new MemoryStorageAdapter("external")).canChooseProjectFolder).toBe(false);
      expect((await openWithPick(() => null)).service.canChooseProjectFolder).toBe(true);
    });

    it("takes a folder holding this project, and keeps the open project as it is", async () => {
      const { service, bound, guid } = await openWithPick((open) => JSON.stringify({ guid: open, kind: "project" }));
      await service.chooseProjectFolder();
      expect(bound).toHaveBeenCalledTimes(1);
      expect(service.guid).toBe(guid);
    });

    it("refuses a different project's folder and a folder with no project, binding neither", async () => {
      const other = await openWithPick(() => JSON.stringify({ guid: "another-project", kind: "project" }));
      await expect(other.service.chooseProjectFolder()).rejects.toThrow('That folder holds a different project. Choose the folder of "Game".');
      expect(other.bound).not.toHaveBeenCalled();
      const empty = await openWithPick(() => null);
      await expect(empty.service.chooseProjectFolder()).rejects.toThrow('That folder holds no Haptic project. Choose the folder of "Game".');
      const array = await openWithPick(() => "[]");
      await expect(array.service.chooseProjectFolder()).rejects.toThrow("That folder holds no Haptic project.");
      expect(empty.bound).not.toHaveBeenCalled();
      expect(array.bound).not.toHaveBeenCalled();
    });
  });

  it("rejects an array manifest during reconnect", async () => {
    const storage = new MemoryStorageAdapter("external");
    await storage.pickProjectFolder();
    await storage.writeText(PROJECT_FILE, "[]");
    const service = new ProjectService(Object.assign(storage, {
      reconnectFolder: async () => storage.getCurrentFolder()!,
    }));
    await expect(service.reconnect()).rejects.toThrow("Invalid project manifest");
    expect(await storage.readText(PROJECT_FILE)).toBe("[]");
  });

  it("rewrites metadata.name without renaming the folder", async () => {
    localStorage.clear();
    const storage = new OpfsStorageAdapter();
    const service = new ProjectService(storage);
    const handle = await storage.openDocumentsProject("RenameMe.hproject");
    await service.loadCurrentProject();
    await service.closeProject();

    await service.updateListedProject(handle, { name: "Pretty Name" });
    const reopened = await service.openListedProject(handle);
    expect(reopened.document.metadata.name).toBe("Pretty Name");
    expect(storage.getCurrentFolder()?.name).toBe("RenameMe.hproject");
  });

  it("persists the selected project badge through creation and reopening, its picture as a cover file", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    const created = await service.createEmptyProject("Badge Game", {
      kind: "2d",
      appearance: { icon: "rocket", color: "lilac", image: "data:image/png;base64,AAAA" },
    });
    expect(created.document.metadata.appearance).toEqual({
      icon: "rocket", color: "lilac", coverFile: "cover.png", image: "data:image/png;base64,AAAA",
    });
    // project.json names the file and holds no picture data.
    expect(JSON.parse(await storage.readText(PROJECT_FILE)).metadata.appearance).toEqual({ icon: "rocket", color: "lilac", coverFile: "cover.png" });
    expect(Array.from(await storage.readBinary("cover.png"))).toEqual([0, 0, 0]);
    await service.saveProject(created.document, created.layouts);
    expect(await storage.readText(PROJECT_FILE)).not.toContain("base64");
    const handle = storage.getCurrentFolder()!;
    await service.closeProject();
    const reopened = await service.openListedProject(handle);
    expect(reopened.document.metadata.appearance).toEqual({
      icon: "rocket", color: "lilac", coverFile: "cover.png", image: "data:image/png;base64,AAAA",
    });
    await service.closeProject();
    // A Homepage card that could not load the picture still names its file: editing it keeps the picture.
    expect(await service.updateListedProject(handle, { name: "Badge Game", appearance: { icon: "rocket", color: "coral", coverFile: "cover.png" } }))
      .toEqual({ icon: "rocket", color: "coral", coverFile: "cover.png" });
    expect((await service.openListedProject(handle)).document.metadata.appearance).toEqual({
      icon: "rocket", color: "coral", coverFile: "cover.png", image: "data:image/png;base64,AAAA",
    });
    await service.closeProject();
    // Choosing no picture removes the cover file.
    expect(await service.updateListedProject(handle, { name: "Badge Game", appearance: { icon: "rocket", color: "lilac" } }))
      .toEqual({ icon: "rocket", color: "lilac" });
    await service.openListedProject(handle);
    expect(await storage.exists("cover.png")).toBe(false);
  });

  it("edits project identity without changing the folder or its assets", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    await service.createEmptyProject("Original", { kind: "2d" });
    await storage.writeBinary("assets/keep.bin", new Uint8Array([3, 1, 4]));
    const handle = storage.getCurrentFolder()!;
    await service.closeProject();

    await service.updateListedProject(handle, {
      name: "  New Name  ",
      appearance: { icon: "mountain", color: "coral" },
    });

    expect(storage.getCurrentFolder()).toBeNull();
    const reopened = await service.openListedProject(handle);
    expect(reopened.document.metadata.name).toBe("New Name");
    expect(reopened.document.metadata.appearance).toEqual({ icon: "mountain", color: "coral" });
    expect(storage.getCurrentFolder()?.name).toBe("Original");
    expect(await storage.readBinary("assets/keep.bin")).toEqual(new Uint8Array([3, 1, 4]));
    await service.closeProject();
    await service.updateListedProject(handle, { name: "Renamed Again" });
    expect((await service.openListedProject(handle)).document.metadata.appearance)
      .toEqual({ icon: "mountain", color: "coral" });
  });

  it("uses the selected badge for a template while preserving template settings and assets", async () => {
    const source = new ProjectService(new MemoryStorageAdapter("documents"));
    await source.createEmptyProject("Template", { kind: "2d" });
    const files = await source.readTree();
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);

    const created = await service.createFromTemplate({
      name: "From Template",
      templateFiles: files,
      appearance: { icon: "gamepad", color: "mint" },
    });

    expect(created.document.metadata.name).toBe("From Template");
    expect(created.document.metadata.appearance).toEqual({ icon: "gamepad", color: "mint" });
    expect(created.document.settings.twoD).toEqual(
      (await source.loadCurrentProject()).document.settings.twoD,
    );
    const asset = files.find((file) => file.path.endsWith(".hasset"))!;
    expect(await storage.readBinary(asset.path)).toEqual(asset.data);
  });

  it("refuses a template whose manifest has no metadata, even when a badge is selected", async () => {
    const legacy = createEmptyProject("Legacy");
    const service = new ProjectService(new MemoryStorageAdapter("documents"));
    await expect(service.createFromTemplate({
      name: "New Project",
      appearance: { icon: "box", color: "mint" },
      templateFiles: [{
        path: PROJECT_FILE,
        data: new TextEncoder().encode(JSON.stringify({
          name: "Legacy", guid: "old", kind: "project", version: 1,
          settings: legacy.settings, scenes: [], graphs: [],
        })),
      }],
    })).rejects.toThrow("Invalid project manifest: project.json is missing metadata, settings, scenes or graphs.");
  });

  it("refuses to edit the identity of a listed project whose manifest has no metadata", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const handle = await storage.openDocumentsProject("Legacy");
    const manifest = JSON.stringify({ name: "Legacy", guid: "old", kind: "project", version: 1 });
    await storage.writeText(PROJECT_FILE, manifest);
    await storage.releaseFolder();
    const service = new ProjectService(storage);

    await expect(service.updateListedProject(handle, { name: "Renamed" }))
      .rejects.toThrow("Invalid project manifest: project.json is missing metadata, settings, scenes or graphs.");
    expect(storage.getCurrentFolder()).toBeNull();
    await storage.openKnownFolder(handle);
    expect(await storage.readText(PROJECT_FILE)).toBe(manifest);
  });

  it("removes the registered folder when project scaffolding fails", async () => {
    localStorage.clear();
    const storage = new OpfsStorageAdapter();
    const service = new ProjectService(storage);
    vi.mocked(loadKenneyMannequinGlb).mockRejectedValueOnce(
      new Error("Invalid bundled Mannequin GLB"),
    );
    await expect(service.createEmptyProject("Broken")).rejects.toThrow(
      "Invalid bundled Mannequin GLB",
    );
    expect(await service.listProjects()).toEqual([]);
    expect(storage.getCurrentFolder()).toBeNull();
    await service.createEmptyProject("Broken");
    expect(storage.getCurrentFolder()?.name).toBe("Broken");
  });

  it.each(["blank", "empty", "2d"] as const)("writes each file of a new %s project once, its project.json last, and indexes it as stored", async (kind) => {
    const storage = new MemoryStorageAdapter("documents");
    const written: string[] = [];
    let reads = 0;
    const write = storage.writeBinary.bind(storage), readRange = storage.readBinaryRange.bind(storage);
    vi.spyOn(storage, "writeBinary").mockImplementation((path, ...args) => { written.push(path); return write(path, ...args); });
    vi.spyOn(storage, "readBinaryRange").mockImplementation((...args) => { reads += 1; return readRange(...args); });
    const service = new ProjectService(storage);
    await service.createEmptyProject("Once", { kind });
    expect(written.filter((path) => path.endsWith(".hasset")).length).toBeGreaterThan(0);
    // The creation marker comes first.
    expect(written.slice(1)).toEqual([...new Set(written.slice(1))]);
    expect(written.at(-1)).toBe(PROJECT_FILE);
    expect(reads).toBe(0);
    // The index names each stored file, so a read needs no other look at its header.
    for (const { path, header, locator, mtime } of service.registry!.list().filter((asset) => asset.rootId === "project")) {
      expect(locator?.storageRevision).toBe((await readRange(path, 0, 0)).revision);
      expect(mtime).toBe((await storage.stat(path)).mtime);
      expect(await service.registry!.getAssetLocator(header.guid)).toBe(locator);
    }
    const reopened = await new ProjectService(storage).loadCurrentProject();
    expect(reopened.document.metadata.name).toBe("Once");
  });

  it("removes a project whose files could not all be stored, and creates it again under the same name", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const write = storage.writeBinary.bind(storage);
    const full = vi.spyOn(storage, "writeBinary").mockImplementation((path, ...args) =>
      path === MAIN_SCENE_FILE ? Promise.reject(new Error("The disk is full.")) : write(path, ...args));
    const service = new ProjectService(storage);
    await expect(service.createEmptyProject("Full", { kind: "blank" })).rejects.toThrow("The disk is full.");
    expect(await storage.listProjects()).toEqual([]);
    full.mockRestore();
    await service.createEmptyProject("Full", { kind: "blank" });
    expect(await storage.exists(MAIN_SCENE_FILE)).toBe(true);
    // Everything goes to the disk again.
    await service.storagePort.writeText("notes.txt", "kept");
    expect(await storage.readText("notes.txt")).toBe("kept");
  });

  it("leaves a picked folder as it was when its new project cannot be stored, and can try again with project.json last", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const written: string[] = [];
    const write = storage.writeBinary.bind(storage);
    let full = true;
    vi.spyOn(storage, "writeBinary").mockImplementation((path, ...args) => {
      written.push(path);
      return full && path === MAIN_SCENE_FILE ? Promise.reject(new Error("The disk is full.")) : write(path, ...args);
    });
    const service = new ProjectService(storage);
    await expect(service.createEmptyProject("Picked", { kind: "blank", pickFolder: true })).rejects.toThrow("The disk is full.");
    expect(written).not.toContain(PROJECT_FILE);
    expect(await storage.readdir("")).toEqual([]);
    full = false;
    const { created } = await service.createEmptyProject("Picked", { kind: "blank", pickFolder: true });
    expect(created).toBe(true);
    expect(await storage.exists(MAIN_SCENE_FILE)).toBe(true);
    // No creation marker tells this folder, so one cut short by a killed app must not look like a project.
    expect(written.at(-1)).toBe(PROJECT_FILE);
  });

  it("indexes a new project from its files where a write does not answer the time it left", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const write = storage.writeBinary.bind(storage);
    vi.spyOn(storage, "writeBinary").mockImplementation(async (...args) => ({ revision: (await write(...args)).revision }));
    const service = new ProjectService(storage);
    await service.createEmptyProject("Timeless", { kind: "2d" });
    const assets = service.registry!.list().filter((asset) => asset.rootId === "project");
    expect(assets.length).toBeGreaterThan(1);
    for (const { path, mtime, locator } of assets) {
      expect(mtime).toBe((await storage.stat(path)).mtime);
      expect(locator?.storageRevision).toBe((await storage.readBinaryRange(path, 0, 0)).revision);
    }
  });

  it.each([true, false])("allows retrying an interrupted app-owned project (deleteProject supported: %s)", async (supportsDeleteProject) => {
    const storage = new MemoryStorageAdapter("documents");
    if (!supportsDeleteProject) Object.defineProperty(storage, "deleteProject", { value: undefined });
    await storage.openDocumentsProject("Interrupted");
    await storage.writeText(".haptic-creating", "Project creation in progress\n");
    // Stopped before it wrote its project.json.
    await storage.mkdir("assets", true);
    await storage.writeText("assets/PreviousTemplate.txt", "interrupted template content");
    await storage.releaseFolder();
    const service = new ProjectService(storage);
    const result = await service.createEmptyProject("Interrupted", { kind: "blank" });
    expect(result.document.metadata.name).toBe("Interrupted");
    expect(await storage.exists(".haptic-creating")).toBe(false);
    expect(await storage.exists("assets/PreviousTemplate.txt")).toBe(false);
    expect((await service.listProjects()).map((project) => project.name)).toEqual(["Interrupted"]);
    await expect(service.createEmptyProject("Interrupted")).rejects.toThrow(/already exists/);
  });

  it("keeps a project whose folder holds a leftover creation marker beside its project.json, and removes only the marker", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Kept");
    await storage.writeText(".haptic-creating", "Project creation in progress\n");
    await storage.writeText(PROJECT_FILE, JSON.stringify(createEmptyProject("Kept")));
    await storage.mkdir("assets", true);
    await storage.writeText("assets/Work.txt", "the user's work");
    await storage.releaseFolder();
    const service = new ProjectService(storage);
    // Create, a template, Import and Clone under the same name each leave the project as it is.
    await expect(service.createEmptyProject("Kept", { kind: "blank" })).rejects.toThrow("Name already exists.");
    await expect(service.createFromTemplate({ name: "Kept", templateFiles: [] })).rejects.toThrow("A project already exists in this folder.");
    await expect(service.cloneProject({ name: "Kept", repositoryUrl: "https://example.test/kept.git", branch: "main", clone: async () => {} }))
      .rejects.toThrow("A project with this name already exists.");
    await storage.openDocumentsProject("Kept");
    expect(await storage.readText("assets/Work.txt")).toBe("the user's work");
    expect(await storage.exists(PROJECT_FILE)).toBe(true);
    expect(await storage.exists(".haptic-creating")).toBe(false);
  });

  it("reports a listed project whose files are gone as missing, without scaffolding a new one under its name", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    await service.createEmptyProject("Gone", { kind: "blank" });
    const handle = storage.getCurrentFolder()!;
    await service.closeProject();
    // Its files are deleted outside the editor; the list still names it.
    await storage.openKnownFolder(handle);
    for (const entry of await storage.readdir(".")) await storage.remove(entry.name);
    await storage.releaseFolder();
    await expect(service.openListedProject(handle)).rejects.toThrow('The files of "Gone" are missing: its folder is gone or holds no project.json.');
    expect(storage.getCurrentFolder()).toBeNull();
    await storage.openKnownFolder(handle);
    expect(await storage.readdir(".")).toEqual([]);
    await storage.releaseFolder();
    // A folder that holds other files is the same: missing, not "choose an empty folder".
    await storage.openKnownFolder(handle);
    await storage.writeText("notes.txt", "x");
    await storage.releaseFolder();
    await expect(service.openListedProject(handle)).rejects.toThrow('The files of "Gone" are missing');
  });

  it("reports a listed project whose folder is gone as missing on desktop, where only the text of main's refusal arrives", async () => {
    const storage = new ElectronStorageAdapter({
      openKnownFolder: async () => {
        throw new Error("Error invoking remote method 'project:openKnown': StorageNotFoundError: The project folder /p/Gone is missing: it was deleted or moved outside Haptic.");
      },
    } satisfies Partial<ElectronProjectBridge> as unknown as ElectronProjectBridge);
    await expect(new ProjectService(storage).openListedProject({ id: "node:/p/Gone", name: "Gone", tier: "external" }))
      .rejects.toThrow('The files of "Gone" are missing: its folder is gone or holds no project.json.');
  });

  it("refuses to create a named project over a pre-existing folder's files", async () => {
    localStorage.clear();
    const storage = new OpfsStorageAdapter();
    const service = new ProjectService(storage);
    await storage.openDocumentsProject("Kept");
    await storage.writeText("notes.txt", "x");
    await storage.releaseFolder();
    await expect(service.createEmptyProject("Kept")).rejects.toThrow(/already contains files/);
    expect((await storage.listProjects()).map((p) => p.name)).toContain("Kept");
    await storage.openDocumentsProject("Kept");
    expect(await storage.readText("notes.txt")).toBe("x");
    expect(await storage.exists(PROJECT_FILE)).toBe(false);
  });

  it("opens, without creating anything, a picked folder that already holds a project", async () => {
    const storage = new MemoryStorageAdapter("external");
    const service = new ProjectService(storage);
    const first = await service.createEmptyProject("Picked", { pickFolder: true, kind: "2d" });
    expect(first.created).toBe(true);
    await service.closeProject();
    // The same folder again: a Remote New Project must not publish what it opened.
    const again = await service.createEmptyProject("Another", { pickFolder: true, kind: "2d" });
    expect(again.created).toBe(false);
    expect(again.document.metadata.name).toBe("Picked");
  });

  it("never scaffolds over a folder that has content but no project.json", async () => {
    const storage = new MemoryStorageAdapter("external");
    await storage.pickProjectFolder();
    await storage.writeBinary(MAIN_SCENE_FILE, new Uint8Array([7, 7, 7]));
    const service = new ProjectService(storage);
    const template = [{ path: PROJECT_FILE, data: new TextEncoder().encode('{"guid":"template"}') }];
    await expect(service.loadCurrentProject()).rejects.toThrow(/already contains files/);
    await expect(service.createEmptyProject("Picked", { pickFolder: true })).rejects.toThrow(/already contains files/);
    await expect(service.createFromTemplate({ name: "Picked", pickFolder: true, templateFiles: template }))
      .rejects.toThrow(/already contains files/);
    expect(await storage.readBinary(MAIN_SCENE_FILE)).toEqual(new Uint8Array([7, 7, 7]));
    expect(await storage.exists(PROJECT_FILE)).toBe(false);
  });

  it("propagates an unreadable project.json instead of scaffolding over the project", async () => {
    localStorage.clear();
    const storage = new OpfsStorageAdapter();
    await new ProjectService(storage).createEmptyProject("Unreadable", { kind: "blank" });
    const scene = await storage.readBinary(MAIN_SCENE_FILE);
    const manifest = await storage.readText(PROJECT_FILE);
    const root = await navigator.storage.getDirectory();
    const directory = await opfsProjectFolder(root, storage.getCurrentFolder()!.id);
    const getFileHandle = directory.getFileHandle.bind(directory);
    const failure = new DOMException("Handle state changed", "InvalidStateError");
    const spy = vi.spyOn(directory, "getFileHandle").mockImplementation(async (name, options) => {
      if (name === PROJECT_FILE && !options?.create) throw failure;
      return getFileHandle(name, options);
    });
    await expect(new ProjectService(storage).loadCurrentProject()).rejects.toThrow("Handle state changed");
    spy.mockRestore();
    expect(await storage.readBinary(MAIN_SCENE_FILE)).toEqual(scene);
    expect(await storage.readText(PROJECT_FILE)).toBe(manifest);
  });

  it("does not delete another operation's folder when the current folder changed mid-scaffold", async () => {
    localStorage.clear();
    const storage = new OpfsStorageAdapter();
    const service = new ProjectService(storage);
    let reject!: (e: Error) => void;
    vi.mocked(loadKenneyMannequinGlb).mockImplementationOnce(
      () => new Promise((_, r) => { reject = r; }),
    );
    const pending = service.createEmptyProject("First");
    await vi.waitFor(() => expect(reject).toBeDefined());
    await storage.openDocumentsProject("Second");
    await storage.writeText("keep.txt", "y");
    reject(new Error("boom"));
    await expect(pending).rejects.toThrow("boom");
    const names = (await storage.listProjects()).map((p) => p.name);
    expect(names).toContain("Second");
    // Cleanup is skipped rather than silently deleting the orphan it created.
    expect(names).toContain("First");
    expect(storage.getCurrentFolder()?.name).toBe("Second");
    expect(await storage.exists("keep.txt")).toBe(true);
  });

  it("surfaces the original error when cleanup itself fails", async () => {
    localStorage.clear();
    const storage = new OpfsStorageAdapter();
    const service = new ProjectService(storage);
    vi.mocked(loadKenneyMannequinGlb).mockRejectedValueOnce(
      new Error("Invalid bundled Mannequin GLB"),
    );
    vi.spyOn(storage, "deleteProject").mockRejectedValueOnce(
      new Error("cleanup failed"),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await expect(service.createEmptyProject("Warned")).rejects.toThrow(
        "Invalid bundled Mannequin GLB",
      );
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toContain("Warned");
    } finally {
      warn.mockRestore();
      vi.mocked(storage.deleteProject).mockRestore();
    }
  });

  it("leaves a user-picked folder in place when scaffolding fails", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    vi.mocked(loadKenneyMannequinGlb).mockRejectedValueOnce(
      new Error("Invalid bundled Mannequin GLB"),
    );
    await expect(
      service.createEmptyProject("Picked", { pickFolder: true }),
    ).rejects.toThrow("Invalid bundled Mannequin GLB");
    expect((await storage.listProjects()).length).toBe(1);
  });

  it("removes the registered folder when template scaffolding fails", async () => {
    localStorage.clear();
    const storage = new OpfsStorageAdapter();
    const service = new ProjectService(storage);
    await expect(
      service.createFromTemplate({
        name: "Tmpl",
        templateFiles: [
          { path: PROJECT_FILE, data: new TextEncoder().encode("not json") },
        ],
      }),
    ).rejects.toThrow();
    expect(await storage.listProjects()).toEqual([]);
  });

  it("deleteListedProject removes OPFS files so the same name is empty", async () => {
    localStorage.clear();
    const storage = new MemoryStorageAdapter("opfs");
    const service = new ProjectService(storage);
    await service.createEmptyProject("Gone");
    const handle = storage.getCurrentFolder()!;
    expect(await storage.exists("project.json")).toBe(true);
    await service.deleteListedProject(handle);
    expect(await storage.listProjects()).toEqual([]);
    await storage.openKnownFolder(handle);
    expect(await storage.exists("project.json")).toBe(false);
  });
});

/** Each ProjectService over its own OpfsStorageAdapter stands for a browser tab. */
describe("project open in another tab", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("navigator", { storage: navigator.storage, locks: createFakeWebLocks() });
  });

  it("refuses to open or delete a project another tab has open, and opens it once that tab closes it", async () => {
    const first = new ProjectService(new OpfsStorageAdapter());
    await first.createEmptyProject("Shared");
    const handle = (await first.listProjects())[0]!;

    const second = new ProjectService(new OpfsStorageAdapter());
    await expect(second.openListedProject(handle)).rejects.toSatisfy(isProjectOpenElsewhere);
    await expect(second.deleteListedProject(handle)).rejects.toSatisfy(isProjectOpenElsewhere);
    expect(second.guid).toBeNull();
    expect(first.guid).not.toBeNull();

    await first.closeProject();
    expect((await second.openListedProject(handle)).document.metadata.name).toBe("Shared");
    await second.closeProject();
    expect((await first.openListedProject(handle)).document.metadata.name).toBe("Shared");
  });

  it("gives the project up when its project.json cannot be read, so another tab can open it", async () => {
    const seed = new ProjectService(new OpfsStorageAdapter());
    await seed.createEmptyProject("Broken");
    const handle = (await seed.listProjects())[0]!;
    await seed.storagePort.writeText("project.json", "{ this is not json");
    await seed.closeProject();

    const failed = new OpfsStorageAdapter();
    await expect(new ProjectService(failed).openListedProject(handle)).rejects.toThrow();
    expect(failed.getCurrentFolder()).toBeNull();
    const other = new OpfsStorageAdapter();
    await other.openKnownFolder(handle);
    expect(other.getCurrentFolder()?.id).toBe(handle.id);
  });

  it("imports under the next free name when another tab has the project of that name open", async () => {
    const source = new ProjectService(new MemoryStorageAdapter("documents"));
    await source.createEmptyProject("Imported", { kind: "2d" });
    const files = (await source.readTree()).map((file) => ({ name: file.path, bytes: file.data }));
    vi.mocked(pickImportFiles).mockResolvedValueOnce(files);

    const first = new ProjectService(new OpfsStorageAdapter());
    await first.createEmptyProject("Imported", { kind: "2d" });

    const storage = new OpfsStorageAdapter();
    const imported = await new ProjectService(storage).openProject("folder");
    expect(storage.getCurrentFolder()?.name).toBe("Imported 2");
    expect(imported?.document.metadata.name).toBe("Imported 2");
    expect((await storage.listProjects()).map((project) => project.name).sort()).toEqual(["Imported", "Imported 2"]);
  });
});

describe("texture encode diagnostics", () => {
  it("records an Output Log line with asset name, guid, and exact error", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage, {
      encode: async () => {
        throw new Error("BasisEncoder.encode returned 0");
      },
    });
    // 2D Empty has no Kenney albedo Texture, so this test does not race scaffold encodes.
    await service.createEmptyProject("EncodeDiag", { kind: "2d" });
    const bytes = await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "tex-guid-1",
        type: "Texture",
        name: "Albedo",
        engineVersion: "0.0.0",
        version: 1,
        mode: "thin",
        dependencies: [],
        parentClass: null,
        payload: { compressionState: "encode_failed", usage: "albedo" },
      },
      chunks: [
        {
          id: "pixels",
          kind: "pixels",
          mime: "image/png",
          data: new Uint8Array([1, 2, 3]),
        },
      ],
    });
    await storage.writeBinary("assets/albedo.hasset", bytes);
    await service.loadCurrentProject();
    const lines: string[] = [];
    service.onDiagnostic((line) => lines.push(line));

    textureEncodeQueue(service).enqueue({
      assetGuid: "tex-guid-1",
      loadSource: () => Promise.resolve(new Uint8Array([1, 2, 3])),
      mime: "image/png",
      settings: {
        format: "uastc",
        quality: 2,
        maxDimension: 2048,
        generateMipmaps: true,
      },
    });

    await vi.waitFor(() => {
      expect(lines.some((line) => line.includes("tex-guid-1"))).toBe(true);
    });
    expect(lines[0]).toBe(
      "Texture encode failed for Albedo (tex-guid-1): BasisEncoder.encode returned 0",
    );
    expect(service.sessionDiagnostics).toEqual(lines);
  });
});

describe("built-in starter Default Font", () => {
  const ONEST = "c0ffee00-0002-4000-8000-000000000101";
  const ARK_PIXEL_12_PROPORTIONAL = "c0ffee00-0002-4000-8000-000000000102";

  it("makes built-in Ark Pixel 12px Proportional a Pixel Art Optimized project's Default Font without importing Fonts", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    service.setEnginePluginStorage(await engineContentStorage());
    const project = await service.createEmptyProject("PixelFonts", { kind: "2d", pixelArt: true, renderWidth: 640, renderHeight: 360 });
    expect(project.document.settings.fonts.defaultFontGuid).toBe(ARK_PIXEL_12_PROPORTIONAL);
    const stored = JSON.parse(await storage.readText(PROJECT_FILE)) as { settings: { fonts: { defaultFontGuid: string } } };
    expect(stored.settings.fonts.defaultFontGuid).toBe(ARK_PIXEL_12_PROPORTIONAL);
    // The Default Font resolves to the built-in pixel Font; the project owns no Font of its own.
    const font = service.registry!.getByGuid(ARK_PIXEL_12_PROPORTIONAL)!;
    expect(font.rootId).not.toBe("project");
    expect((font.header.payload as { pixelSize?: number }).pixelSize).toBe(12);
    expect(service.registry!.list({ type: "Font" }).filter((asset) => asset.rootId === "project")).toEqual([]);
    expect(await storage.exists("assets/Fonts")).toBe(false);
    // The starter scene frames the 640 x 360 design resolution at one design pixel per texel.
    const scene = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    // Native Resolution Scene Layers stays off unless Create Project asks for it.
    expect(project.document.settings.render).toMatchObject({ width: 640, height: 360, upscaling: "pixelated", nativeResolutionSceneLayers: false });
    expect(scene.settings.cameraBounds2D).toEqual({ width: 640, height: 360 });
    expect(scene.actors.flatMap((actor) => actor.components).find((component) => component.classId === "CameraComponent")?.properties.orthographicSize).toBe(180);
  });

  it("stores Create Project's Native Resolution Scene Layers with a Pixel Art Optimized project's settings", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    service.setEnginePluginStorage(await engineContentStorage());
    await service.createEmptyProject("SharpUi", { kind: "2d", pixelArt: true, nativeResolutionSceneLayers: true, renderWidth: 320, renderHeight: 180 });
    const stored = JSON.parse(await storage.readText(PROJECT_FILE)) as { settings: { render: Record<string, unknown> } };
    expect(stored.settings.render).toMatchObject({
      customResolution: true, width: 320, height: 180, upscaling: "pixelated", nativeResolutionSceneLayers: true,
    });
  });

  it.each([
    ["blank", { enabled: true, height: 240 }], ["empty", { enabled: true, height: 240 }],
    // Basic 2D draws sprites and tiles: it is not offered the mode, and takes none (nor does Feature Test, which
    // authors its own rendering and is created by its own gate).
    ["2d", { enabled: false }],
  ] as const)("stores Create Project's Pixel Art Rendering with a %s project's settings", async (kind, expected) => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    service.setEnginePluginStorage(await engineContentStorage());
    await service.createEmptyProject(`Drawn ${kind}`, { kind, pixelArtRendering: true });
    const stored = JSON.parse(await storage.readText(PROJECT_FILE)) as { settings: { render: { pixelArt?: Record<string, unknown>; upscaling?: string } } };
    expect(stored.settings.render.pixelArt ?? { enabled: false }).toMatchObject(expected);
    expect(stored.settings.render.upscaling ?? "smooth").toBe("smooth");
  });

  it("draws a Pixel Art Optimized project created with Pixel Art Rendering at its design size, a design pixel a game pixel", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    service.setEnginePluginStorage(await engineContentStorage());
    await service.createEmptyProject("Both", { kind: "empty", pixelArt: true, pixelArtRendering: true, renderWidth: 640, renderHeight: 360 });
    const stored = JSON.parse(await storage.readText(PROJECT_FILE)) as { settings: { render: Record<string, unknown> } };
    expect(stored.settings.render).toMatchObject({ width: 640, height: 360, upscaling: "pixelated", pixelArt: { enabled: true, height: 360 } });
  });

  it.each(["blank", "empty", "2d"] as const)("makes built-in Onest a %s project's Default Font", async (kind) => {
    const service = new ProjectService(new MemoryStorageAdapter("documents"));
    service.setEnginePluginStorage(await engineContentStorage());
    const project = await service.createEmptyProject(`Plain ${kind}`, { kind });
    expect(project.document.settings.fonts.defaultFontGuid).toBe(ONEST);
    expect(service.registry!.getByGuid(ONEST)?.header.name).toBe("Onest");
    expect(service.registry!.list({ type: "Font" }).filter((asset) => asset.rootId === "project")).toEqual([]);
  });

  it("leaves a template project's own Default Font as the template has it", async () => {
    const service = new ProjectService(new MemoryStorageAdapter("documents"));
    service.setEnginePluginStorage(await engineContentStorage());
    const loaded = await service.createFromTemplate({ name: "FromTemplate", templateFiles: createEmptyProjectFiles({ guid: "template", name: "Template" }) });
    expect(loaded.document.settings.fonts.defaultFontGuid).toBeNull();
  });
});

import { describe, expect, it, vi } from "vitest";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { encodeGlbJsonBin, normalizeModelPayload, splitGlbJsonBin, storedModelSource } from "@haptic/assets";
import { boxMesh, sceneGlb } from "@haptic/assets/test-support/collision-glb";
import { installMinimalProject } from "@haptic/assets/test-support/minimal-project";
import { ProjectService } from "./project-service";

const ROCK = "assets/Props/Rock.glb";
const rock = (half = 1) => sceneGlb([{ name: "Rock", mesh: boxMesh([half, half, half]), material: 0 }], { materials: [{ name: "Stone" }] });

/** Let the storage clock move on, so the next write gets another mtime. */
const nextMillisecond = () => new Promise((resolve) => setTimeout(resolve, 5));

/** A project that this device has open, and what it keeps of it for later sessions. */
async function opened(files: Record<string, Uint8Array> = {}) {
  const storage = new MemoryStorageAdapter("documents"), derived = new MemoryStorageAdapter("opfs");
  await storage.openDocumentsProject("Files.hproject");
  await derived.openDocumentsProject("derived");
  await installMinimalProject(storage);
  await storage.mkdir("assets/Props", true);
  const save = async (path: string, bytes: Uint8Array) => {
    await nextMillisecond();
    await storage.writeBinary(path, bytes);
  };
  for (const [path, bytes] of Object.entries(files)) await save(path, bytes);
  const open = async () => {
    const service = new ProjectService(storage);
    await service.loadCurrentProject();
    service.setDerivedStorage(derived);
    const log: string[] = [];
    service.onDiagnostic((line) => { log.push(line); });
    /** What the editor does when it comes to the front. */
    const comeBack = async () => {
      await service.remountRegistry();
      return service.followModelFiles({});
    };
    const models = () => service.registry!.list({ type: "Model" }).map((asset) => asset.header.name).sort();
    await service.followModelFiles({});
    return { service, comeBack, models, log };
  };
  return { storage, save, open };
}

describe("model files that other apps save into the project", () => {
  it("imports one that was not there before, and updates its Model with every later version", async () => {
    const { save, open } = await opened();
    const { service, comeBack, models, log } = await open();
    await save(ROCK, rock());
    const { created } = await comeBack();
    expect(created.map(({ path }) => path).sort()).toEqual(["assets/Props/Rock.hasset", "assets/Props/Rock_Stone.hasset"]);

    const size = () => service.registry!.list({ type: "Model" })[0]!.header.chunks.find(({ id }) => id === "source")!.sha256;
    const before = size();
    expect(await comeBack()).toEqual({ created: [], updated: [] });
    await save(ROCK, rock(3));
    const { updated } = await comeBack();
    expect(updated.map(({ path }) => path)).toEqual(["assets/Props/Rock.hasset"]);
    expect(size()).not.toBe(before);
    expect(models()).toEqual(["Rock"]);
    expect(log).toEqual(["assets/Props/Rock.glb was imported as Rock.", "Rock was updated from assets/Props/Rock.glb."]);
  });

  it("says what a file holds that its Model goes without, followed or picked", async () => {
    const { save, open } = await opened();
    const { service, comeBack, log } = await open();
    const { json, bin } = splitGlbJsonBin(rock())!;
    const bytes = encodeGlbJsonBin({ ...json, cameras: [{ type: "perspective", perspective: { yfov: 1, znear: 0.1 } }] }, bin);
    await save(ROCK, bytes);
    await comeBack();
    expect(log).toEqual(["assets/Props/Rock.glb was imported as Rock.", expect.stringMatching(/^assets\/Props\/Rock\.glb: .*1 camera/)]);
    const notices: string[] = [];
    await service.registry!.importFile("project", "", "Boulder.glb", bytes, { onNotice: ({ message, quiet }) => notices.push(`${quiet} ${message}`) });
    expect(notices).toEqual([expect.stringMatching(/^true .*1 camera/)]);
  });

  it("takes over what was saved while the project was closed", async () => {
    const { save, open } = await opened();
    await open();
    await save(ROCK, rock());
    expect((await open()).models()).toEqual(["Rock"]);
    await save(ROCK, rock(2));
    expect((await open()).log).toEqual(["Rock was updated from assets/Props/Rock.glb."]);
  });

  it("leaves files alone that were there when this device first opened the project, until they are saved again", async () => {
    const { save, open } = await opened({ [ROCK]: rock(), "assets/Tree.glb": rock(2) });
    const { comeBack, models } = await open();
    await comeBack();
    expect(models()).toEqual([]);
    await save(ROCK, rock());
    await comeBack();
    expect(models()).toEqual(["Rock"]);
  });

  it("does not bring back a Model that somebody deleted, until its file is saved again", async () => {
    const { save, open } = await opened();
    const { service, comeBack, models } = await open();
    await save(ROCK, rock());
    await comeBack();
    await service.registry!.deleteAsset(service.registry!.list({ type: "Model" })[0]!.header.guid);
    await comeBack();
    expect(models()).toEqual([]);
    const later = await open();
    expect(later.models()).toEqual([]);
    await save(ROCK, rock(2));
    await later.comeBack();
    expect(later.models()).toEqual(["Rock"]);
  });

  it("reports a file it cannot read once, and one that is still being written not at all", async () => {
    const { save, open } = await opened();
    const { comeBack, models, log } = await open();
    const whole = rock();
    await save(ROCK, whole.subarray(0, whole.byteLength - 8));
    // All there, but no JSON in it.
    const broken = rock();
    broken.fill(0x20, 20, 40);
    await save("assets/Broken.glb", broken);
    await comeBack();
    await comeBack();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(/^assets\/Broken\.glb could not be imported: ./);
    await save(ROCK, whole);
    await comeBack();
    expect(models()).toContain("Rock");
  });

  it("waits for the next scan while the project takes no writes", async () => {
    const { save, open } = await opened({ "assets/Old.glb": rock() });
    const { service, comeBack, models } = await open();
    await save(ROCK, rock());
    await service.remountRegistry();
    const registry = (service as unknown as { assetRegistry: { followModelFile: () => Promise<never> } }).assetRegistry;
    const { ProjectWritesLockedError } = await import("./project-write-admission");
    const refused = vi.spyOn(registry, "followModelFile").mockRejectedValue(new ProjectWritesLockedError("Simulation is running."));
    expect(await service.followModelFiles({})).toEqual({ created: [], updated: [] });
    refused.mockRestore();
    await comeBack();
    // The file that was always there is still known, and only the new one comes in.
    expect(models()).toEqual(["Rock"]);
  });

  it("keeps the link to its file when the Model is saved in its editor", async () => {
    const { save, open } = await opened();
    const { service, comeBack } = await open();
    await save(ROCK, rock());
    const model = (await comeBack()).created.find(({ header }) => header.type === "Model")!;
    const document = normalizeModelPayload(await service.loadDocument("model", model.path));
    await service.saveDocument("model", model.path, { ...document, importScale: 7 });
    const saved = service.registry!.getByGuid(model.header.guid)!;
    expect(saved.header.payload.importScale).toBe(7);
    expect(storedModelSource(saved.header)).toEqual(storedModelSource(model.header));
    expect(await service.loadDocument("model", model.path)).not.toHaveProperty("sourceFile");
    await save(ROCK, rock(4));
    expect((await comeBack()).updated.map(({ header }) => header.payload.importScale)).toEqual([7]);
  });
});

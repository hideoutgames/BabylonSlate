import { describe, expect, it, vi } from "vitest";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { projectContentRoot } from "./content-root";
import { decodeHasset } from "./hasset";
import { IMPORTED_COLLISION_CHUNK_ID, importedModelCollision } from "./imported-collision";
import { isWholeGlb, matchModelSources, modelFileMayDiffer, storedModelSource } from "./model-source-file";
import { normalizeModelPayload, withModelImportScale } from "./model-payload";
import { AssetRegistry } from "./registry";
import type { AssetRegistryOptions, IndexedAsset } from "./registry-types";
import { boxMesh, sceneGlb, type FixtureNode } from "./test-support/collision-glb";
import { pngFixture } from "./test-support/png-fixture";

const PROP = "assets/Props/Rock.glb";

/** A 2×2 picture in one color, as a sheet of another app. */
const sheet = (shade: number) => pngFixture({ width: 2, height: 2, colorType: 6, bitDepth: 8, rows: [0, 1].map(() => new Array<number>(8).fill(shade)) });
const dataUri = (bytes: Uint8Array) => `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;

interface Prop {
  half?: number;
  /** Shades of its sheets by name; each has a Material of that name. */
  sheets?: Record<string, number>;
  alphaMode?: string;
  swings?: boolean;
  nodes?: FixtureNode[];
  extra?: Record<string, unknown>;
}

/** What another app saves: a box for each sheet. */
function prop({ half = 0.5, sheets = { Grass: 40 }, alphaMode = "OPAQUE", swings = false, nodes = [], extra = {} }: Prop = {}): Uint8Array {
  const names = Object.keys(sheets);
  return sceneGlb([
    ...names.map((name, material) => ({ name, material, mesh: boxMesh([half, half, half]), ...(swings ? { swing: [0, 1, 0] as [number, number, number] } : {}) })),
    ...nodes,
  ], {
    samplers: [{ magFilter: 9728, minFilter: 9728 }],
    images: names.map((name) => ({ name, uri: dataUri(sheet(sheets[name]!)) })),
    textures: names.map((_, source) => ({ source, sampler: 0 })),
    materials: names.map((name, index) => ({ name, alphaMode, pbrMetallicRoughness: { baseColorTexture: { index } } })),
    ...extra,
  });
}

async function project(options: AssetRegistryOptions = {}) {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("follow.hproject");
  await storage.mkdir("assets/Props", true);
  const mount = async () => {
    const registry = new AssetRegistry(storage, options);
    await registry.mountRoot(projectContentRoot());
    return registry;
  };
  /** Saves a file as another app does, scans the folder and takes over what it holds, as the editor does when it comes to the front. */
  const save = async (path: string, bytes: Uint8Array) => {
    await storage.writeBinary(path, bytes);
    const registry = await mount();
    const { file, model } = matchModelSources(registry.modelSourceFiles(), registry.list(), registry.listRoots()).find((match) => match.file.path === path)!;
    const notices: string[] = [];
    return { registry, followed: await registry.followModelFile(file, model?.header.guid ?? null, bytes, { onNotice: ({ message }) => notices.push(message) }), model, notices };
  };
  const chunksOf = async (asset: IndexedAsset) => (await decodeHasset(await storage.readBinary(asset.path), async (sha256) => storage.readBinary(`assets/.blobs/${sha256}`))).chunks;
  const document = async (asset: IndexedAsset) => JSON.parse(new TextDecoder().decode((await chunksOf(asset)).get("document")!)) as Record<string, unknown>;
  return { storage, mount, save, document, chunksOf };
}

const named = (registry: AssetRegistry) => Object.fromEntries(registry.list().map((asset) => [`${asset.header.type} ${asset.header.name}`, asset]));
const guids = (registry: AssetRegistry) => Object.fromEntries(Object.entries(named(registry)).map(([name, asset]) => [name, asset.header.guid]));
const pixels = (asset: IndexedAsset) => asset.header.chunks.find((chunk) => chunk.id === "pixels")!.sha256;

describe("a model file among the assets", () => {
  it("is imported where it lies, once", async () => {
    const { storage, save } = await project();
    const first = await save(PROP, prop());
    expect(first.model).toBeNull();
    expect(first.followed!.model.path).toBe("assets/Props/Rock.hasset");
    expect(Object.keys(named(first.registry)).sort()).toEqual(["Material Rock_Grass", "Model Rock", "Texture Rock_Grass"]);
    expect(storedModelSource(first.followed!.model.header)).toMatchObject({ path: "Props/Rock.glb", size: prop().byteLength });

    const writes = vi.spyOn(storage, "writeBinary");
    const again = await save(PROP, prop());
    expect(again.model!.header.guid).toBe(first.followed!.model.header.guid);
    expect(again.followed).toBeNull();
    expect(writes.mock.calls.map(([path]) => path)).toEqual([PROP]);
  });

  it("updates its Model and what came with it in place when it changes", async () => {
    const { save, mount, document } = await project();
    const { registry: before } = await save(PROP, prop());
    const colliders = async (model: IndexedAsset) => JSON.stringify(normalizeModelPayload(await document(model)).simpleColliders);
    const old = await colliders(named(before)["Model Rock"]!);
    const { registry, followed } = await save(PROP, prop({ half: 2, sheets: { Grass: 90, Stone: 10 } }));

    // The same assets, so everything that uses them goes on doing so, and one Texture and Material for the new sheet.
    expect(guids(registry)).toMatchObject(guids(before));
    expect(followed!.updated.map(({ header }) => header.type)).toEqual(["Texture", "Model"]);
    expect(followed!.created.map(({ header }) => header.type).sort()).toEqual(["Material", "Texture"]);
    expect(pixels(named(registry)["Texture Rock_Grass"]!)).not.toBe(pixels(named(before)["Texture Rock_Grass"]!));
    const slots = normalizeModelPayload(followed!.model.header.payload).materialSlots;
    expect(slots.map(({ name, materialGuid }) => [name, registry.getByGuid(materialGuid!)!.header.name])).toEqual([["Grass", "Rock_Grass"], ["Stone", "Rock_Stone"]]);
    expect(await colliders(followed!.model)).not.toBe(old);
    // It holds after a remount too.
    expect(guids(await mount())).toEqual(guids(registry));
  });

  it("keeps what people set on the Model and its Textures", async () => {
    const { save, storage, document } = await project();
    const { registry, followed } = await save(PROP, prop());
    const [model, texture] = [followed!.model, named(registry)["Texture Rock_Grass"]!];
    const other = (await registry.importFile("project", "", "Moss.glb", prop({ sheets: { Moss: 7 } }))).find(({ header }) => header.type === "Material")!;
    const stored = normalizeModelPayload(await document(model));
    const collision = [{ ...stored.simpleColliders[0]!, id: "mine", name: "Mine" }];
    await rewriteDocument(storage, registry, model, { ...stored, importScale: 20, autoLod: false, simpleColliders: collision, materialSlots: [{ ...stored.materialSlots[0]!, materialGuid: other.header.guid }] });
    await rewriteHeader(storage, texture, { ...texture.header.payload, usage: "ui" });

    const { registry: after, followed: newer } = await save(PROP, prop({ half: 3, sheets: { Grass: 90 } }));
    const payload = normalizeModelPayload(await document(newer!.model));
    expect(payload).toMatchObject({ importScale: 20, autoLod: false, simpleColliders: [{ id: "mine", name: "Mine" }], materialSlots: [{ name: "Grass", materialGuid: other.header.guid }] });
    expect(after.getByGuid(texture.header.guid)!.header.payload.usage).toBe("ui");
    expect(pixels(after.getByGuid(texture.header.guid)!)).not.toBe(pixels(texture));

    // Collision that somebody edited stays theirs with every later version, too.
    const { followed: third } = await save(PROP, prop({ half: 4 }));
    expect(normalizeModelPayload(await document(third!.model)).simpleColliders).toMatchObject([{ id: "mine" }]);
  });

  it("goes on taking the file's collision once the Model has another Import Scale, at that scale", async () => {
    const { save, storage, document } = await project();
    const { registry, followed } = await save(PROP, prop());
    const model = followed!.model, stored = normalizeModelPayload(await document(model));
    await rewriteDocument(storage, registry, model, withModelImportScale(stored, 37));
    const { followed: newer, registry: after } = await save(PROP, prop({ half: 2 }));
    const payload = normalizeModelPayload(await document(newer!.model));
    expect(payload.importScale).toBe(37);
    const reach = (colliders: typeof payload.simpleColliders) => Math.max(...colliders.flatMap(({ points = [] }) => points.map(({ x }) => x)));
    expect(reach(payload.simpleColliders)).toBeCloseTo(2 * 37, 6);

    // Edited and scaled, it stays as somebody made it.
    const mine = { ...payload, simpleColliders: [{ ...payload.simpleColliders[0]!, name: "Mine" }] };
    await rewriteDocument(storage, after, newer!.model, withModelImportScale(mine, 74));
    const { followed: third } = await save(PROP, prop({ half: 3 }));
    const kept = normalizeModelPayload(await document(third!.model)).simpleColliders;
    expect(kept).toMatchObject([{ name: "Mine" }]);
    expect(reach(kept)).toBeCloseTo(2 * 74, 6);
  });

  it.each([
    ["the hull of its mesh", () => []],
    ["the file's own", (half: number) => [{ name: "UCX_Rock", mesh: boxMesh([half, 9, 9]) }, { name: "UBX_Rock", mesh: boxMesh([0.1, 0.1, 0.1]) }]],
  ] as const)("says when edited collision stays, and follows the file again once it is regenerated: %s", async (_name, own) => {
    const { save, storage, document, chunksOf } = await project();
    const version = (half: number, shade = 40) => prop({ half, sheets: { Grass: shade }, nodes: [...own(half)] });
    const reach = async (model: IndexedAsset) => Math.max(...normalizeModelPayload(await document(model)).simpleColliders.flatMap(({ points = [] }) => points.map(({ x }) => x)));
    const first = await save(PROP, version(1)), model = first.followed!.model, stored = normalizeModelPayload(await document(model));
    const count = stored.simpleColliders.length;
    expect(first.notices).toEqual([]);
    await rewriteDocument(storage, first.registry, model, withModelImportScale({ ...stored, simpleColliders: [{ ...stored.simpleColliders[0]!, name: "Mine" }] }, 37));

    const second = await save(PROP, version(2));
    expect(second.notices).toEqual(['The collision of Model "Rock" was edited and stays as it is. To take the file\'s, open the Model and choose Regenerate under Colliders.']);
    expect(await reach(second.followed!.model)).toBeCloseTo(37, 6);
    // A version with the collision that it was told of brings nothing new to say.
    const repainted = await save(PROP, version(2, 90));
    expect(repainted.notices).toEqual([]);
    expect(await reach(repainted.followed!.model)).toBeCloseTo(37, 6);

    const edited = normalizeModelPayload(await document(repainted.followed!.model)), chunks = await chunksOf(repainted.followed!.model);
    const { fileCollision, simpleColliders } = importedModelCollision(edited, chunks.get("source")!, chunks.get(IMPORTED_COLLISION_CHUNK_ID) ?? null);
    expect([simpleColliders.length, fileCollision]).toEqual([count, stored.fileCollision]);
    await rewriteDocument(storage, repainted.registry, repainted.followed!.model, { ...edited, simpleColliders });
    expect(await reach(repainted.followed!.model)).toBeCloseTo(2 * 37, 6);
    const third = await save(PROP, version(3));
    expect(third.notices).toEqual([]);
    expect(await reach(third.followed!.model)).toBeCloseTo(3 * 37, 6);

    // A later version without shapes of its own leaves none of them behind.
    const last = (await save(PROP, prop({ half: 4 }))).followed!.model;
    expect((await chunksOf(last)).has(IMPORTED_COLLISION_CHUNK_ID)).toBe(false);
    expect(await reach(last)).toBeCloseTo(4 * 37, 6);
  });

  it("takes a Material's newer version only while nobody has edited it", async () => {
    const { save, storage, document } = await project();
    const { registry } = await save(PROP, prop({ sheets: { Grass: 40, Stone: 10 } }));
    const [grass, stone] = [named(registry)["Material Rock_Grass"]!, named(registry)["Material Rock_Stone"]!];
    await rewriteDocument(storage, registry, stone, { ...await document(stone), roughnessOfMine: 0.3 });

    const { registry: after } = await save(PROP, prop({ sheets: { Grass: 40, Stone: 10 }, alphaMode: "BLEND" }));
    expect(JSON.stringify(await document(after.getByGuid(grass.header.guid)!)).toLowerCase()).toContain("blend");
    expect(await document(after.getByGuid(stone.header.guid)!)).toMatchObject({ roughnessOfMine: 0.3 });
    expect(JSON.stringify(await document(after.getByGuid(stone.header.guid)!)).toLowerCase()).not.toContain("\"blend\"");
  });

  it("replaces a Model of that name that was imported by hand before", async () => {
    const { save, storage, mount } = await project();
    const registry = await mount();
    await registry.importFile("project", "Props", "Rock.glb", prop());
    const { registry: after, followed, model } = await save(PROP, prop({ half: 2, sheets: { Grass: 90 } }));
    expect(model).not.toBeNull();
    expect(guids(after)).toEqual(guids(registry));
    expect(followed!.updated.map(({ header }) => header.type)).toEqual(["Texture", "Model"]);
    expect(await storage.exists(PROP)).toBe(true);
  });

  it("finds its Model after somebody renamed or moved it, or their folder", async () => {
    const { save, storage } = await project();
    const { registry, followed } = await save(PROP, prop());
    const { guid } = followed!.model.header;
    await registry.renameAsset(guid, "Boulder");
    await registry.createFolder("project", "Other");
    await registry.moveAsset(guid, "project", "Other/Boulder.hasset");
    expect((await save(PROP, prop({ half: 2 }))).followed!.model.header).toMatchObject({ guid, name: "Boulder" });

    // Back beside its file, and the folder with both gets another name.
    const back = (await save(PROP, prop({ half: 2 }))).registry;
    await back.moveAsset(guid, "project", "Props/Boulder.hasset");
    await back.moveFolder("project", "Props", "", "Rocks");
    expect(await storage.exists("assets/Rocks/Rock.glb")).toBe(true);
    const moved = await save("assets/Rocks/Rock.glb", prop({ half: 2 }));
    expect(moved.model!.header.guid).toBe(guid);
    expect(storedModelSource(moved.registry.getByGuid(guid)!.header)!.path).toBe("Rocks/Rock.glb");
  });

  it("belongs to the original and not to a copy of its Model", async () => {
    const { save } = await project();
    const { registry, followed } = await save(PROP, prop());
    const copy = await registry.duplicateAsset(followed!.model.header.guid, "project", "Props");
    expect(storedModelSource(copy.header)).toBeNull();
    const { followed: newer, registry: after } = await save(PROP, prop({ half: 2 }));
    expect(newer!.model.header.guid).toBe(followed!.model.header.guid);
    expect(after.getByGuid(copy.header.guid)!.header.chunks).toEqual(copy.header.chunks);
  });

  it("changes nothing while a file it would write is locked", async () => {
    const locked = new Set<string>();
    const { save, storage } = await project({ writeRefusal: (path) => (locked.has(path) ? "Locked by Kari." : null) });
    const { registry } = await save(PROP, prop());
    locked.add(named(registry)["Texture Rock_Grass"]!.path);
    const files = async () => Object.fromEntries(await Promise.all(registry.list().map(async ({ path }) => [path, Buffer.from(await storage.readBinary(path)).toString("base64")])));
    const before = await files();
    await expect(save(PROP, prop({ half: 2, sheets: { Grass: 90, Stone: 10 } }))).rejects.toThrow("Locked by Kari.");
    expect(await files()).toEqual(before);
    expect((await storage.readdir("assets/Props")).filter(({ name }) => name.endsWith(".hasset"))).toHaveLength(3);
    // The same pixels leave the locked Texture alone.
    expect((await save(PROP, prop({ half: 2 }))).followed).not.toBeNull();
  });

  it("removes what it made when a later write fails, and starts over with the next try", async () => {
    const { save, storage } = await project();
    const { registry } = await save(PROP, prop());
    const model = named(registry)["Model Rock"]!;
    const writeBinary = storage.writeBinary.bind(storage);
    const spy = vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes, options) => {
      if (path === model.path) throw new Error("The disk is full.");
      return writeBinary(path, bytes, options);
    });
    const newer = prop({ sheets: { Grass: 40, Stone: 10 } });
    await expect(save(PROP, newer)).rejects.toThrow("The disk is full.");
    expect((await storage.readdir("assets/Props")).filter(({ name }) => name.endsWith(".hasset"))).toHaveLength(3);
    spy.mockRestore();
    expect((await save(PROP, newer)).followed!.created).toHaveLength(2);
  });

  it("keeps an edit of the Model, a Material or an Animation that is saved while the newer version is written", async () => {
    const { save, storage, document } = await project();
    const { registry } = await save(PROP, prop({ swings: true }));
    const [model, material, texture, animation] = ["Model Rock", "Material Rock_Grass", "Texture Rock_Grass"].map((name) => named(registry)[name]!)
      .concat(registry.list({ type: "Animation" }));
    const writeBinary = storage.writeBinary.bind(storage);
    let edited = false;
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes, options) => {
      if (path === texture!.path && !edited) {
        edited = true;
        await rewriteDocument(storage, registry, model!, { ...await document(model!), importScale: 20 });
        await rewriteDocument(storage, registry, material!, { ...await document(material!), roughnessOfMine: 0.3 });
        await rewriteDocument(storage, registry, animation!, { ...await document(animation!), durationMs: 250 });
      }
      return writeBinary(path, bytes, options);
    });
    const { registry: after } = await save(PROP, prop({ swings: true, half: 2, sheets: { Grass: 90 }, alphaMode: "BLEND" }));
    expect(edited).toBe(true);
    expect(await document(after.getByGuid(model!.header.guid)!)).toMatchObject({ importScale: 20 });
    expect(await document(after.getByGuid(material!.header.guid)!)).toMatchObject({ roughnessOfMine: 0.3 });
    expect(await document(after.getByGuid(animation!.header.guid)!)).toMatchObject({ durationMs: 250 });
  });

  it("keeps an Animation's own Duration, and its Skeleton with the sockets somebody put on it", async () => {
    const rig = (reach: number, seconds: number): Uint8Array => new TextEncoder().encode(JSON.stringify({
      asset: { version: "2.0" },
      nodes: [{ name: "Hips", children: [1] }, { name: "Spine", translation: [0, reach, 0] }, { name: "Body", mesh: 0, skin: 0 }],
      meshes: [{ primitives: [] }],
      skins: [{ joints: [0, 1] }],
      animations: ["Walk", "Run"].map((name) => ({ name, channels: [{ target: { node: 0, path: "rotation" }, sampler: 0 }], samplers: [{ input: 0 }] })),
      accessors: [{ max: [seconds] }],
    }));
    const { encodeGlbJsonBin } = await import("./importers/glb-parse");
    const glb = (reach: number, seconds: number) => encodeGlbJsonBin(JSON.parse(new TextDecoder().decode(rig(reach, seconds))) as Record<string, unknown>, new Uint8Array(4));
    const { save, storage, document } = await project();
    const { registry } = await save(PROP, glb(0.5, 1));
    const [walk, run, skeleton] = [named(registry)["Animation Rock_Walk"]!, named(registry)["Animation Rock_Run"]!, named(registry)["Skeleton Rock_Skeleton"]!];
    await rewriteDocument(storage, registry, walk, { ...await document(walk), durationMs: 250 });
    const sockets = [{ name: "Hand", bone: "Spine", position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }];
    await rewriteHeader(storage, skeleton, { ...skeleton.header.payload, sockets });

    const { registry: after } = await save(PROP, glb(0.8, 2));
    expect(guids(after)).toEqual(guids(registry));
    expect(await document(after.getByGuid(walk.header.guid)!)).toMatchObject({ durationMs: 250, clipDurationMs: 2000 });
    expect(await document(after.getByGuid(run.header.guid)!)).toMatchObject({ durationMs: 2000, clipDurationMs: 2000 });
    const bones = after.getByGuid(skeleton.header.guid)!.header.payload as { bones: Array<{ position: number[] }>; sockets: unknown[] };
    expect(bones.bones[1]!.position[1]).toBeCloseTo(0.8);
    expect(bones.sockets).toMatchObject([{ name: "Hand", bone: "Spine" }]);

    // One that another Model moves by as well stays as it is: this rig gets its own.
    await after.importFile("project", "", "Friend.glb", glb(0.8, 2));
    const { registry: last } = await save(PROP, glb(1.4, 2));
    expect(last.getByGuid(skeleton.header.guid)!.header.payload.bones).toEqual(bones.bones);
    expect(last.list({ type: "Skeleton" })).toHaveLength(2);
  });
});

describe("model files and their Models", () => {
  const file = (path: string, size = 10, mtime: number | null = 100) => ({ rootId: "project", path, size, mtime });
  const model = (path: string, name: string, source?: string, mtime = 100) => ({
    rootId: "project", path, mtime,
    header: { guid: path, type: "Model", name, payload: source ? { sourceFile: { path: source, size: 10, sha256: "a", parts: {} } } : {} },
  }) as unknown as IndexedAsset;
  const match = (files: string[], models: IndexedAsset[]) =>
    matchModelSources(files.map((path) => file(path)), models, [projectContentRoot()]).map((entry) => entry.model?.path ?? null);

  it("prefers the path a Model names to a name beside the file, and gives a Model one file at most", () => {
    const own = model("assets/B/Hero.hasset", "Hero", "A/Rock.glb"), namesake = model("assets/A/Rock.hasset", "rock");
    expect(match(["assets/A/Rock.glb", "assets/B/Rock.glb"], [namesake, own])).toEqual([own.path, null]);
    // Its file is gone, and one of that name lies beside it.
    expect(match(["assets/B/Rock.glb"], [namesake, own])).toEqual([own.path]);
    expect(match(["assets/A/Rock.glb"], [namesake])).toEqual([namesake.path]);
    expect(match(["assets/A/Stone.glb"], [namesake, own])).toEqual([null]);
  });

  it("reads a file again only when its size or time says that it may be another version", () => {
    const follower = model("assets/A/Rock.hasset", "Rock", "A/Rock.glb", 100);
    expect(modelFileMayDiffer(file("assets/A/Rock.glb", 10, 99), follower)).toBe(false);
    expect(modelFileMayDiffer(file("assets/A/Rock.glb", 10, 101), follower)).toBe(true);
    expect(modelFileMayDiffer(file("assets/A/Rock.glb", 11, 99), follower)).toBe(true);
    expect(modelFileMayDiffer(file("assets/A/Rock.glb", 10, null), follower)).toBe(true);
  });

  it("knows a file that another app has not finished writing", () => {
    const whole = prop();
    expect(isWholeGlb(whole)).toBe(true);
    expect(isWholeGlb(whole.subarray(0, whole.byteLength - 1))).toBe(false);
    expect(isWholeGlb(new Uint8Array(4))).toBe(false);
  });
});

/** Saves an asset's document as its editor does. */
async function rewriteDocument(storage: MemoryStorageAdapter, registry: AssetRegistry, asset: IndexedAsset, payload: object): Promise<void> {
  await rewrite(storage, asset, (header, chunks) => {
    chunks.set("document", { ...chunks.get("document")!, data: new TextEncoder().encode(JSON.stringify(payload)) });
    return header;
  });
  await registry.reindexPath(asset.path);
}

async function rewriteHeader(storage: MemoryStorageAdapter, asset: IndexedAsset, payload: Record<string, unknown>): Promise<void> {
  await rewrite(storage, asset, (header) => ({ ...header, payload }));
}

type StoredChunks = Map<string, { id: string; kind: string; mime: string; data: Uint8Array }>;

async function rewrite(storage: MemoryStorageAdapter, asset: IndexedAsset, change: (header: IndexedAsset["header"], chunks: StoredChunks) => IndexedAsset["header"]): Promise<void> {
  const { encodeHasset } = await import("./hasset");
  const { createVfsBlobStore } = await import("./blob-store");
  const blobs = createVfsBlobStore(storage);
  const { header, chunks } = await decodeHasset(await storage.readBinary(asset.path), (sha256) => blobs.readBlob(sha256));
  const table: StoredChunks = new Map(header.chunks.map(({ id, kind, mime }) => [id, { id, kind, mime, data: chunks.get(id)! }]));
  const { chunks: _entries, ...rest } = change(header, table);
  void _entries;
  await storage.writeBinary(asset.path, await encodeHasset({ header: rest, chunks: [...table.values()], writeBlob: (sha256, data) => blobs.writeBlob(sha256, data) }));
}

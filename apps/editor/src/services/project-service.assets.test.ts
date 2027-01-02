import { installMinimalProject } from "@haptic/assets/test-support/minimal-project";
import { describe, expect, it, vi } from "vitest";
import {
  createDefaultScene,
  createActor,
  createMeshComponent,
  documentId,
  MAIN_CLASS_FILE,
  MAIN_SCENE_FILE,
  PROJECT_FILE,
  SCENE_SCHEMA_VERSION,
  TIMELINE_CLIPS_META,
  createTimelineClip,
  createDefaultSceneLayer,
  createDefaultTimelineClipAsset,
  defaultScalabilitySettings,
  normalizeRenderTargetPayload,
  parseFoliageProperties,
  serializeFoliageProperties,
  type SerializedGraph,
  type SerializedScene,
  StorageNotFoundError,
  StorageWriteConflictError,
} from "@haptic/core";
import {
  decodeAssetDocument,
  encodeAssetDocument,
  normalizeAnimationPayload,
  normalizeAudioChannelPayload,
  normalizeAudioMixerPayload,
  normalizeSkeletonPayload,
  readAssetDocumentHeader,
  clearDeletedAssetRefs,
  createDefaultTilesetPayload,
  DEFAULT_TEXTURE_ENCODE_SETTINGS,
  sha256Hex,
  sniffImageSize,
  textureEncodeSize,
  writeTraceDocument,
  applyOwnAssetWrite,
  classifyExternalChanges,
  snapshotIndexedMtimes,
  readEnvironmentTextureInfo,
  createImportLinks,
  type EncodeFn,
  type OwnAssetWrite,
  AssetRegistry,
} from "@haptic/assets";
import { decodeHasset, encodeHasset } from "@haptic/assets/hasset";
import { collectExportReachability, collectHeaderReachability, requiredGameAssets, type GameManifest } from "@haptic/exporter";
import { assetsFromIndexed } from "./export-game";
import { exportProjectGameArtifact } from "./export-game-artifact";
import { buildFloatDdsCubeFixture, buildRadianceHdrFixture } from "@haptic/test-kit/environment-fixtures";
import {
  AREA_EMISSION_CHUNK_KIND,
  AREA_EMISSION_EDGE,
  areaEmissionChunkId,
  AssetFormatVersionError,
  AUDIO_REVERB_CHUNK_ID,
  decodeAreaEmission,
  decodePackedAudioAsset,
  decodePackedModelAsset,
  encodeAreaEmission,
  IMPORTED_COLLISION_CHUNK_ID,
} from "@haptic/assets";
import { boxMesh, sceneGlb } from "@haptic/assets/test-support/collision-glb";
import { NAVMESH_CHUNK_ID } from "@haptic/navigation";
import { parseAnimGraphDocument, singlePlayerOf } from "@haptic/anim-graph";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { audioRoutingRows } from "../lib/audio-routing-tree";
import { caseInsensitiveStorage } from "@haptic/vfs/test-support/case-insensitive-storage";
import { createProjectAsset } from "../lib/create-project-asset";
import { ProjectService } from "./project-service";
import { CodeSourceChangedError } from "./code-source-conflict";
import { DocumentService } from "./document-service";
import { createDefaultLogicGraphSerialized } from "./graph-validation";
import { MANNEQUIN_CLASS_FILE } from "../lib/scaffold-empty-3d";
import { classIdFromClassAsset } from "../lib/class-asset-lookup";
import { syncSceneActorsFromPrefabs } from "../lib/prefab-instance-sync";
import { beginPlay, callFn, chain, exec, fnGraph, fnMember, link, node } from "../testing/class-model-kit";
import { runProjectScene } from "../testing/run-project-scene";
import { createDefaultMaterialDocument } from "@haptic/shader-graph";
import { collectAudioReverbFlushScenes, createAudioReverbBakeController } from "../lib/audio-reverb-bake";
import { loadExportDocuments } from "./export-game-inputs";
import { buildAssetReferenceGraph } from "../lib/asset-reference-graph";
import { assetDependenciesIncludingOpenDocuments } from "../lib/asset-header-dependencies";
import { pauseTextureEncodes, textureEncodeQueue } from "../testing/texture-encode-queue";

const DEFAULT_3D_CLASS_FILE = `assets/${MANNEQUIN_CLASS_FILE}`;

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

/** Stand-in encoder: a KTX2 header at the size the real encoders produce. */
const standInEncode: EncodeFn = async (source, settings) => {
  const size = sniffImageSize(source)!;
  const encoded = textureEncodeSize(size.width, size.height, settings);
  return { ktx2: ktx2Header(encoded.width, encoded.height), wallMs: 0 };
};

/** The id a 1x1 source's encode commits under (maxDimension 1, uastc, quality 2, mips). */
const KTX2_KEY_MAX_1 = "ktx2:30d6ee4fb9bf2d2e";

/** A compressed 1x1 Texture whose encode predates alignment: committed 1x1, nothing recorded. */
async function writeLegacyOddTexture(storage: MemoryStorageAdapter, path: string, guid: string): Promise<void> {
  await storage.writeBinary(path, await encodeHasset({
    header: {
      dependencyMetadataVersion: 1, requiredDependencies: [],
      guid, type: "Texture", name: guid, engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null,
      payload: { usage: "albedo", compressionState: "compressed", ktx2ChunkId: KTX2_KEY_MAX_1, compressionQuality: 2, width: 1, height: 1 },
    },
    chunks: [
      { id: "pixels", kind: "pixels", mime: "image/png", data: pngHeader(1, 1) },
      { id: KTX2_KEY_MAX_1, kind: "ktx2", mime: "image/ktx2", data: ktx2Header(1, 1) },
    ],
  }));
}

/** Sets the source control mode to Manual in project.json, as a shared checkout has it. */
async function enableSourceControlOnDisk(storage: MemoryStorageAdapter): Promise<void> {
  const project = JSON.parse(await storage.readText(PROJECT_FILE)) as { settings: Record<string, unknown> };
  project.settings.sourceControl = { ...(project.settings.sourceControl as object | undefined), mode: "manual" };
  await storage.writeText(PROJECT_FILE, JSON.stringify(project));
}

/** Let the storage clock move on, so the next write gets another mtime. */
const nextMillisecond = () => new Promise((resolve) => setTimeout(resolve, 5));

async function scaffolded(authentic = false) {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Assets.hproject");
  if (!authentic) await installMinimalProject(storage);
  const service = new ProjectService(storage);
  const loaded = await service.loadCurrentProject();
  return { storage, service, loaded };
}

describe("project documents as .hasset", () => {
  it("saves a document with one lookup and one write", async () => {
    const { service, storage } = await scaffolded();
    const calls: string[] = [];
    for (const name of ["exists", "stat", "mkdir", "readdir", "readBinary", "readBinaryRange", "writeBinary", "remove"] as const) {
      const call = (storage[name] as (...args: unknown[]) => Promise<unknown>).bind(storage);
      vi.spyOn(storage, name).mockImplementation(((path: string, ...args: unknown[]) => { calls.push(`${name} ${path}`); return call(path, ...args); }) as never);
    }
    const path = "assets/Fresh/Speed.floatcurve.hasset";
    const curve = (value: number) => ({ keys: [{ time: 0, value }] });
    await service.saveDocument("float-curve", path, curve(1));
    expect(calls).toEqual([`exists ${path}`, `writeBinary ${path}`]);
    // A save over a file reads its header, checks the chunk it replaces, and takes its time, which says whether something
    // else changed it.
    calls.length = 0;
    await service.saveDocument("float-curve", path, curve(2));
    expect(calls).toEqual([`readBinaryRange ${path}`, `readBinaryRange ${path}`, `stat ${path}`, `writeBinary ${path}`]);
    expect(service.registry!.getByPath(path)?.mtime).toBe((await storage.stat(path)).mtime);
  });

  // Android reports any file it cannot open as not found.
  it.each([["indexed", true], ["unindexed", false]])("never overwrites an %s file that storage has but says it cannot find", async (_, indexed) => {
    const { service, storage } = await scaffolded();
    const path = "assets/Speed.floatcurve.hasset";
    if (indexed) await service.saveDocument("float-curve", path, { keys: [{ time: 0, value: 1 }] });
    else await storage.writeBinary(path, new Uint8Array([1, 2, 3]));
    const before = await storage.readBinary(path);
    const refuse = (name: "readBinary" | "readBinaryRange") => vi.spyOn(storage, name).mockImplementation((file: string) => Promise.reject(new StorageNotFoundError(file)));
    const refusals = [refuse("readBinary"), refuse("readBinaryRange")];
    await expect(service.saveDocument("float-curve", path, { keys: [{ time: 0, value: 2 }] })).rejects.toThrow("could not be read, so it was not overwritten");
    for (const refusal of refusals) refusal.mockRestore();
    expect(await storage.readBinary(path)).toEqual(before);
  });

  it("refuses a save whose first read of the file fails, which would lose the Class's parent", async () => {
    const { service, storage } = await scaffolded();
    const path = "assets/Hero.class.hasset";
    await service.saveDocument("graph", path, { nodes: [], edges: [] }, { parentClass: "Character" });
    const before = await storage.readBinary(path);
    // In use until the save has tried the header and then the whole file.
    let busy = true;
    const range = storage.readBinaryRange.bind(storage), whole = storage.readBinary.bind(storage);
    vi.spyOn(storage, "readBinaryRange").mockImplementation((...args) => busy ? Promise.reject(new Error("The file is in use.")) : range(...args));
    vi.spyOn(storage, "readBinary").mockImplementation((...args) => {
      if (!busy) return whole(...args);
      busy = false;
      return Promise.reject(new Error("The file is in use."));
    });
    const edited = { nodes: [{ id: "begin", type: "event.beginPlay", position: { x: 0, y: 0 }, data: {} }], edges: [] };
    await expect(service.saveDocument("graph", path, edited)).rejects.toThrow("could not be read, so it was not overwritten");
    expect(await storage.readBinary(path)).toEqual(before);
    await service.saveDocument("graph", path, edited);
    expect(service.registry!.getByPath(path)?.header.parentClass).toBe("Character");
  });

  it("leaves a file that another program made at a new document's path after the save looked for one", async () => {
    const { service, storage } = await scaffolded();
    const path = "assets/Speed.floatcurve.hasset";
    const theirs = new Uint8Array([1, 2, 3]);
    const exists = storage.exists.bind(storage);
    vi.spyOn(storage, "exists").mockImplementationOnce(async (asked) => {
      const found = await exists(asked);
      await storage.writeBinary(path, theirs);
      return found;
    });
    await expect(service.saveDocument("float-curve", path, { keys: [{ time: 0, value: 1 }] })).rejects.toThrow(StorageWriteConflictError);
    expect(await storage.readBinary(path)).toEqual(theirs);
  });

  it.each(["rename", "move"])("restores saved Scene and Class tabs by GUID after a %s", async (operation) => {
    const { service, storage, loaded } = await scaffolded();
    const documents = new DocumentService();
    const sceneId = await documents.openDocument(service, { kind: "scene", path: MAIN_SCENE_FILE, label: "Main" }, { panel: "viewport" });
    const classId = await documents.openDocument(service, { kind: "graph", path: MAIN_CLASS_FILE, label: "Main" }, { panel: "graph" });
    documents.setPanelPlacement(classId, "graph", { referencePanelId: "graph", direction: "right", width: 300 });
    await service.saveProject(loaded.document, documents.buildLayouts());
    const sceneGuid = service.guidForPath(MAIN_SCENE_FILE)!;
    const classGuid = service.guidForPath(MAIN_CLASS_FILE)!;
    const scene = operation === "rename"
      ? await service.registry!.renameAsset(sceneGuid, "Arena")
      : await service.registry!.moveAsset(sceneGuid, "project", "Levels/main.scene.hasset");
    const graph = operation === "rename"
      ? await service.renameAsset(classGuid, "Hero")
      : await service.registry!.moveAsset(classGuid, "project", "Classes/main.class.hasset");
    const fresh = new ProjectService(storage);
    const restored = await fresh.loadCurrentProject();
    const reopened = new DocumentService();
    await reopened.initializeFromProject(fresh, restored.document, restored.layouts);
    const newSceneId = documentId({ kind: "scene", path: scene.path });
    const newClassId = documentId({ kind: "graph", path: graph.path });
    expect(reopened.getDocument(newSceneId)?.layout).toEqual({ panel: "viewport" });
    expect(reopened.getDocument(newClassId)?.layout).toEqual({ panel: "graph" });
    expect(reopened.getPanelPlacements(newClassId).graph).toEqual({ referencePanelId: "graph", direction: "right", width: 300 });
    expect(reopened.getDocument(sceneId)).toBeUndefined();
    expect(reopened.getDocument(classId)).toBeUndefined();
  });

  it("drops a saved tab whose file was deleted while retaining tabs whose assets exist", async () => {
    const { service, loaded } = await scaffolded();
    const documents = new DocumentService();
    const sceneId = documentId({ kind: "scene", path: "assets/Removed.scene.hasset" });
    const graphId = documentId({ kind: "graph", path: MAIN_CLASS_FILE });
    await documents.initializeFromProject(service, loaded.document, { documents: {}, tabOrder: [sceneId, graphId] });
    expect(documents.getDocument(sceneId)).toBeUndefined();
    // Restored tabs stay cold until activated; the retained one must still load.
    expect(documents.getState().tabOrder).toContain(graphId);
    await documents.openDocument(service, { kind: "graph", path: MAIN_CLASS_FILE, label: "Main" });
    expect(documents.getDocument(graphId)?.content).toMatchObject({ nodes: [], edges: [] });
  });

  it("renames a Class without detaching scene instances, child Classes, or project settings", async () => {
    const { service, storage, loaded } = await scaffolded();
    const sourcePath = "assets/Hero.class.hasset";
    const childPath = "assets/Child.class.hasset";
    await service.saveDocument("graph", sourcePath, { nodes: [], edges: [], components: [createMeshComponent("body", "sphere")] }, { parentClass: "Actor" });
    await service.saveDocument("graph", childPath, { nodes: [], edges: [], properties: { "default:classId": "Hero", label: "Hero" } }, { parentClass: "Hero" });
    await service.saveDocument("scene", MAIN_SCENE_FILE, { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] });
    await service.saveProject({ ...loaded.document, settings: { ...loaded.document.settings, gameInstanceClass: "Hero" } }, loaded.layouts);
    const sourceGuid = service.guidForPath(sourcePath)!;
    const renamed = await service.renameAsset(sourceGuid, "Champion");
    const fresh = new ProjectService(storage);
    const reopened = await fresh.loadCurrentProject();
    expect(renamed.path).toBe("assets/Champion.class.hasset");
    expect(fresh.guidForPath(renamed.path)).toBe(sourceGuid);
    expect((await fresh.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene).actors[0]).toMatchObject({ id: "hero", name: "Hero", classId: "Champion" });
    expect(readAssetDocumentHeader(await storage.readBinary(childPath)).parentClass).toBe("Champion");
    expect(await fresh.loadDocument("graph", childPath)).toMatchObject({ properties: { "default:classId": "Champion", label: "Hero" } });
    expect(reopened.document.settings.gameInstanceClass).toBe("Champion");
  });

  it("renames a Class in a referrer as its file is now, reading each unaffected document once", async () => {
    const { service, storage } = await scaffolded();
    const graph = (label: string, id: string) => ({ nodes: [], edges: [], properties: { "default:classId": id, label } });
    for (const [name, id] of [["Hero", "Actor"], ["Child", "Hero"], ["Other", "Actor"]]) {
      await service.saveDocument("graph", `assets/${name}.class.hasset`, graph(name!, id!), { parentClass: "Actor" });
    }
    // Loaded, so the source cache holds the older version; then another program edits the file.
    const child = "assets/Child.class.hasset";
    await service.loadDocument("graph", child);
    const stored = await decodeAssetDocument(await storage.readBinary(child));
    await storage.writeBinary(child, await encodeAssetDocument({ ...stored, payload: graph("Edited outside", "Hero") }, { parentClass: "Actor" }));
    const reads = vi.spyOn(storage, "readBinaryRange");

    await service.renameAsset(service.guidForPath("assets/Hero.class.hasset")!, "Champion");

    expect(await service.loadDocument("graph", child)).toMatchObject({ properties: { "default:classId": "Champion", label: "Edited outside" } });
    expect(reads.mock.calls.filter(([path]) => path === "assets/Other.class.hasset")).toHaveLength(1);
  });

  it("follows a Code asset's .ts for its literal references: dependencies, the export closure, and an edit outside the editor", async () => {
    const { service, storage } = await scaffolded();
    const source = (extra = "") => "export default class Door extends Actor {\n" +
      "  override beginPlay() { Engine.Assets.loadAsset<Texture>(\"assets/Rock.texture.hasset#rock\"); }\n" +
      `  open() { Engine.GlobalEvents.call("assets/Opened.globalevent.hasset#opened", {});${extra} }\n}\n`;
    await service.saveDocument("code", "assets/Door.code.hasset", { source: source() });
    // The source lives only in the .ts; the asset's header lists what it names.
    expect(await storage.readText("assets/Door.ts")).toBe(source());
    const door = () => service.registry!.getByPath("assets/Door.code.hasset")!;
    expect(door().header.dependencies).toEqual(expect.arrayContaining(["rock", "opened"]));
    expect(door().header.requiredDependencies).toContain("rock");
    expect(door().header.requiredDependencies).not.toContain("opened");
    const closure = () => {
      const assets = [
        ...assetsFromIndexed(service.registry!.list().filter((asset) => asset.path === "assets/Door.code.hasset")),
        { guid: "scene", name: "Scene", type: "Scene", rootId: "project", parentClass: null, dependencies: [door().header.guid] },
        ...["rock", "sand"].map((guid) => ({ guid, name: guid, type: "Texture", rootId: "project", parentClass: null, dependencies: [] })),
        { guid: "opened", name: "Opened", type: "GlobalEvent", rootId: "project", parentClass: null, dependencies: [] },
      ];
      const result = collectHeaderReachability({ startupSceneGuid: "scene", assets, pluginEnabledGuids: new Set(), parentOf: () => "Actor" });
      return result.ok ? result.value.guids : [];
    };
    expect(closure()).toEqual([door().header.guid, "opened", "rock", "scene"].sort());
    // An external editor adds a reference and drops the Global Event: the rescan of the asset follows the file.
    await storage.writeText("assets/Door.ts", source().replace(
      `Engine.GlobalEvents.call("assets/Opened.globalevent.hasset#opened", {});`,
      `Engine.Assets.loadAsset<Texture>("assets/Sand.texture.hasset#sand");`,
    ));
    await service.registry!.reindexPath("assets/Door.code.hasset");
    expect(door().header.dependencies).toEqual(expect.arrayContaining(["rock", "sand"]));
    expect(door().header.dependencies).not.toContain("opened");
    expect(closure()).toEqual([door().header.guid, "rock", "sand", "scene"].sort());
    // A full rescan reads it the same way.
    const fresh = new ProjectService(storage);
    await fresh.loadCurrentProject();
    expect(fresh.registry!.getByPath("assets/Door.code.hasset")!.header.dependencies).toEqual(expect.arrayContaining(["rock", "sand"]));
    // An outside edit just before a rename, with no rescan between: the renamed asset's dependencies are the file's.
    await storage.writeText("assets/Door.ts", source());
    await service.renameAsset(door().header.guid, "Gate");
    const gate = service.registry!.getByPath("assets/Gate.code.hasset")!;
    expect(gate.header.dependencies).toEqual(expect.arrayContaining(["rock", "opened"]));
    expect(gate.header.dependencies).not.toContain("sand");
    const renamedClosure = collectHeaderReachability({
      startupSceneGuid: "scene",
      assets: [
        ...assetsFromIndexed([gate]),
        { guid: "scene", name: "Scene", type: "Scene", rootId: "project", parentClass: null, dependencies: [gate.header.guid] },
        ...["rock", "sand"].map((guid) => ({ guid, name: guid, type: "Texture", rootId: "project", parentClass: null, dependencies: [] })),
        { guid: "opened", name: "Opened", type: "GlobalEvent", rootId: "project", parentClass: null, dependencies: [] },
      ],
      pluginEnabledGuids: new Set(),
      parentOf: () => "Actor",
    });
    expect(renamedClosure.ok && renamedClosure.value.guids).toEqual([gate.header.guid, "opened", "rock", "scene"].sort());
  });

  it("ships the interfaces a Code asset implements and the classes it names: what its save recorded, and what its .ts gained since", async () => {
    const { service, storage, loaded } = await scaffolded();
    // This computer trusts the project, so an export may hold its Code.
    await service.extensions.refresh(undefined, true);
    const add = async (type: "Code" | "Class" | "ScriptInterface", name: string) =>
      (await createProjectAsset({ registry: service.registry!, pending: false, rootId: "project", folderRelative: "", type, name, ...(type !== "ScriptInterface" ? { parentClass: "Actor" } : {}) })).header.guid;
    const interactable = await add("ScriptInterface", "Interactable");
    const minion = await add("Code", "Minion");
    const flower = await add("Class", "Flower");
    const spawner = await add("Code", "Spawner");
    const source = (body: string) => `export default class Spawner extends Actor implements Interactable {\n  override async beginPlay() { ${body} }\n}\n`;
    const path = "assets/Spawner.code.hasset";
    await service.saveDocument("code", path, {
      source: source(`Engine.Assets.loadAsset<Texture>("assets/Rock.texture.hasset#rock"); await Engine.Actor.spawnActor(Minion); await Engine.Actor.spawnActor(Flower);`),
    });
    // Show References and the Delete dialog list it for each class and interface it names.
    for (const named of [minion, flower, interactable]) expect(service.registry!.showReferences(named).inbound).toContain(spawner);
    // The file lists what the class names; its literal references are the .ts's, indexed beside them.
    const stored = readAssetDocumentHeader(await storage.readBinary(path));
    expect([...stored.dependencies].sort()).toEqual([interactable, minion, flower].sort());
    expect([...stored.requiredDependencies].sort()).toEqual([minion, flower].sort());
    expect([...service.registry!.getByPath(path)!.header.dependencies].sort()).toEqual([interactable, minion, flower, "rock"].sort());

    const scene = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    await service.saveDocument("scene", MAIN_SCENE_FILE, { ...scene, actors: [...scene.actors, createActor("spawner", "Spawner", { classId: "Spawner" })] });
    await service.saveDocument("code", path, { source: source("await Engine.Actor.spawnActor(Minion);") });
    const shipped = async () => {
      const exported = await exportProjectGameArtifact(service, loaded.document, {
        platform: "web", scalability: defaultScalabilitySettings(), startupSceneGuid: service.guidForPath(MAIN_SCENE_FILE),
        playerFiles: new Map([["index.html", new TextEncoder().encode("<html></html>")], ["player.js", new TextEncoder().encode("")]]),
      });
      if (!exported.ok) throw new Error(exported.error);
      return exported.value.manifest.assets;
    };
    expect((await shipped()).map((entry) => entry.guid)).toEqual(expect.arrayContaining([spawner, minion]));

    // A class made after the save, which the .ts names since an edit outside the editor: Spawn Actor needs it loaded.
    const scout = await add("Code", "Scout");
    await storage.writeText("assets/Spawner.ts", source("await Engine.Actor.spawnActor(Scout);"));
    await service.registry!.reindexPath(path);
    const later = await shipped();
    expect(later.map((entry) => entry.guid)).toContain(scout);
    expect(later.find((entry) => entry.guid === spawner)!.requiredDependencies).toContain(scout);
  }, 120_000);

  it("keeps the revision its own save wrote, so an IDE's save just after it is never overwritten by the next save", async () => {
    const { service, storage } = await scaffolded();
    const path = "assets/Door.code.hasset";
    await service.saveDocument("code", path, { source: "export default class Door extends Actor {}\n" });
    await service.loadDocument("code", path, { forTab: true });
    // The IDE saves the moment the editor's write lands, before anything could read the file again.
    const write = storage.writeBinary.bind(storage);
    let raced = false;
    vi.spyOn(storage, "writeBinary").mockImplementation(async (target, bytes, options) => {
      const written = await write(target, bytes, options);
      if (target === "assets/Door.ts" && !raced) {
        raced = true;
        await write(target, new TextEncoder().encode("export default class Door extends Actor {} // theirs\n"));
      }
      return written;
    });
    await service.saveDocument("code", path, { source: "export default class Door extends Actor {} // mine\n" });
    expect(raced).toBe(true);
    await expect(service.saveDocument("code", path, { source: "export default class Door extends Actor {} // mine again\n" }))
      .rejects.toBeInstanceOf(CodeSourceChangedError);
    expect(await storage.readText("assets/Door.ts")).toBe("export default class Door extends Actor {} // theirs\n");
    expect(await service.saveDocumentUnlessSourceChanged("code", path, { source: "export default class Door extends Actor {} // mine again\n" })).toBe(false);
  });

  it.each(["saved", "opened"])("renames a Class in a Code file edited outside after the editor %s it, and still refuses a save of the older text", async (known) => {
    const { service, storage } = await scaffolded();
    const path = "assets/Door.code.hasset";
    const hero = await createProjectAsset({ registry: service.registry!, rootId: "project", folderRelative: "", type: "Class", name: "Hero", parentClass: "Actor" });
    await service.saveDocument("code", path, { source: "export default class Door extends Hero {}\n" });
    const editor = known === "saved" ? service : new ProjectService(storage);
    if (editor !== service) {
      await editor.loadCurrentProject();
      await editor.loadDocument("code", path, { forTab: true });
    }
    await storage.writeText("assets/Door.ts", "export default class Door extends Hero {} // theirs\n");

    await editor.renameAsset(hero.header.guid, "Champion");

    expect(await storage.readText("assets/Door.ts")).toBe("export default class Door extends Champion {} // theirs\n");
    expect(editor.registry!.getByPath(path)!.header.parentClass).toBe("Champion");
    expect(await editor.saveDocumentUnlessSourceChanged("code", path, { source: "export default class Door extends Champion {}\n" })).toBe(false);
    expect(await storage.readText("assets/Door.ts")).toBe("export default class Door extends Champion {} // theirs\n");
  });

  it.each(["rename", "delete"])("refuses a Class %s when a Code file it rewrites changes outside meanwhile, and keeps that edit", async (operation) => {
    const { service, storage } = await scaffolded();
    const create = (name: string) => createProjectAsset({ registry: service.registry!, rootId: "project", folderRelative: "", type: "Class", name, parentClass: "Actor" });
    const [hero, kept] = [await create("Hero"), await create("Kept")];
    await service.saveDocument("code", "assets/Door.code.hasset", { source: "export default class Door extends Hero {}\n" });
    const theirs = "export default class Door extends Hero {} // theirs\n";
    // The rewrite has read every referrer by now, and written none.
    const beforeWrite = () => storage.writeText("assets/Door.ts", theirs).then(() => {});
    await expect(operation === "rename"
      ? service.renameAsset(hero.header.guid, "Champion", { beforeWrite })
      : service.replaceClassReferencesBeforeDelete([{ guid: hero.header.guid, classId: "Hero", replacement: { guid: kept.header.guid, classId: "Kept" } }], new Set([hero.header.guid]), undefined, { beforeWrite }),
    ).rejects.toBeInstanceOf(CodeSourceChangedError);
    expect(await storage.readText("assets/Door.ts")).toBe(theirs);
    expect(service.registry!.getByGuid(hero.header.guid)!.path).toBe(hero.path);
  });

  describe.each(["rename", "delete"])("a Class %s refused after it rewrote one Code file", (operation) => {
    /** Two Code files extend Hero; the second to be rewritten changes outside, so the operation is refused after the first. */
    async function refusedAfterOne(prepare?: (storage: MemoryStorageAdapter, first: string) => Promise<void>) {
      const { service, storage } = await scaffolded();
      const create = (name: string) => createProjectAsset({ registry: service.registry!, rootId: "project", folderRelative: "", type: "Class", name, parentClass: "Actor" });
      const [hero, kept] = [await create("Hero"), await create("Kept")];
      const text = (name: string, note = "") => `export default class ${name} extends Hero {}${note}\n`;
      await service.saveDocument("code", "assets/Door.code.hasset", { source: text("Door") });
      await service.saveDocument("code", "assets/Gate.code.hasset", { source: text("Gate") });
      const [first, second] = service.registry!.list().filter((asset) => asset.header.type === "Code").map((asset) => asset.path);
      const [firstName, secondName] = [first!, second!].map((path) => (path.includes("Door") ? "Door" : "Gate"));
      const [firstSource, secondSource] = [`assets/${firstName}.ts`, `assets/${secondName}.ts`];
      await prepare?.(storage, firstName!);
      const before = [await storage.readBinary(firstSource), await storage.readBinary(first!)];
      const theirs = text(secondName!, " // theirs");
      const beforeWrite = () => storage.writeText(secondSource, theirs).then(() => {});
      const error = await (operation === "rename"
        ? service.renameAsset(hero.header.guid, "Champion", { beforeWrite })
        : service.replaceClassReferencesBeforeDelete([{ guid: hero.header.guid, classId: "Hero", replacement: { guid: kept.header.guid, classId: "Kept" } }], new Set([hero.header.guid]), undefined, { beforeWrite })
      ).then(() => null, (reason: unknown) => reason as Error);
      expect(await storage.readText(secondSource)).toBe(theirs);
      expect(service.registry!.getByGuid(hero.header.guid)!.path).toBe(hero.path);
      return { service, storage, error, before, first: first!, firstSource, older: text(firstName!, " // mine") };
    }

    it("puts the first file back, and its tab saves as before", async () => {
      const { service, storage, error, before, first, firstSource, older } = await refusedAfterOne();
      expect(error).toBeInstanceOf(CodeSourceChangedError);
      expect([await storage.readBinary(firstSource), await storage.readBinary(first)]).toEqual(before);
      expect(await service.saveDocumentUnlessSourceChanged("code", first, { source: older })).toBe(true);
    });

    it("puts an outside edit of the first file back byte for byte, and still refuses its tab's save", async () => {
      const { service, storage, error, before, first, firstSource, older } = await refusedAfterOne((files, name) =>
        files.writeBinary(`assets/${name}.ts`, new TextEncoder().encode(`\uFEFFexport default class ${name} extends Hero {} // theirs\n`)).then(() => {}));
      expect(error).toBeInstanceOf(CodeSourceChangedError);
      expect([await storage.readBinary(firstSource), await storage.readBinary(first)]).toEqual(before);
      expect(await service.saveDocumentUnlessSourceChanged("code", first, { source: older })).toBe(false);
    });

    it("leaves the first file alone and names it when another app saved it meanwhile", async () => {
      const { storage, error, firstSource } = await refusedAfterOne(async (files, name) => {
        const write = files.writeBinary.bind(files);
        let raced = false;
        vi.spyOn(files, "writeBinary").mockImplementation(async (path, bytes, options) => {
          const written = await write(path, bytes, options);
          if (path === `assets/${name}.ts` && !raced) {
            raced = true;
            await write(path, new TextEncoder().encode("// saved meanwhile\n"));
          }
          return written;
        });
      });
      expect(error?.message).toContain(`could not be restored: ${firstSource}.`);
      expect(error?.cause).toBeInstanceOf(CodeSourceChangedError);
      expect(await storage.readText(firstSource)).toBe("// saved meanwhile\n");
    });
  });

  it.each(["rename", "delete"])("puts a Code file back when its asset file cannot be written during a Class %s, and its tab saves as before", async (operation) => {
    const { service, storage } = await scaffolded();
    const create = (name: string) => createProjectAsset({ registry: service.registry!, rootId: "project", folderRelative: "", type: "Class", name, parentClass: "Actor" });
    const [hero, kept] = [await create("Hero"), await create("Kept")];
    const path = "assets/Door.code.hasset";
    const source = "export default class Door extends Hero {}\n";
    await service.saveDocument("code", path, { source });
    const write = storage.writeBinary.bind(storage);
    let fail = true;
    vi.spyOn(storage, "writeBinary").mockImplementation(async (target, bytes, options) => {
      if (target === path && fail) { fail = false; throw new Error("Disk full"); }
      return write(target, bytes, options);
    });
    await expect(operation === "rename"
      ? service.renameAsset(hero.header.guid, "Champion")
      : service.replaceClassReferencesBeforeDelete([{ guid: hero.header.guid, classId: "Hero", replacement: { guid: kept.header.guid, classId: "Kept" } }], new Set([hero.header.guid])),
    ).rejects.toThrow("Disk full");
    expect(fail).toBe(false);
    expect(await storage.readText("assets/Door.ts")).toBe(source);
    expect(await service.saveDocumentUnlessSourceChanged("code", path, { source: `${source}// mine\n` })).toBe(true);
  });

  it.each(["rename", "move", "folder move"])("saves an open Code document after a %s of its asset, and still refuses over an outside edit", async (operation) => {
    const { service, storage } = await scaffolded();
    const source = (n: number) => `export default class Door extends Actor {\n  knock(): number { return ${n}; }\n}\n`;
    await service.registry!.createFolder("project", "Doors");
    const created = await createProjectAsset({ registry: service.registry!, rootId: "project", folderRelative: "Doors", type: "Code", name: "Door", parentClass: "Actor" });
    await service.loadDocument("code", created.path, { forTab: true });
    expect(await service.saveDocumentUnlessSourceChanged("code", created.path, { source: source(1) })).toBe(true);
    const guid = created.header.guid;
    if (operation === "rename") await service.renameAsset(guid, "Gate");
    else if (operation === "move") await service.registry!.moveAsset(guid, "project", "Gate.code.hasset");
    else await service.registry!.moveFolder("project", "Doors", "", "Gates");
    const path = service.registry!.getByGuid(guid)!.path;
    expect(path).not.toBe(created.path);
    // The tab's next save: the moved `.ts` is the editor's own, not an outside edit.
    expect(await service.saveDocumentUnlessSourceChanged("code", path, { source: source(2) })).toBe(true);
    expect(await storage.readText(path.replace(/\.code\.hasset$/, ".ts"))).toBe(source(2));

    // An outside edit the tab never read, then a move: the moved file still holds it, and the save still refuses.
    await storage.writeText(path.replace(/\.code\.hasset$/, ".ts"), source(7));
    await service.registry!.moveAsset(guid, "project", "Hatch.code.hasset");
    const renamed = service.registry!.getByGuid(guid)!.path;
    expect(await service.saveDocumentUnlessSourceChanged("code", renamed, { source: source(3) })).toBe(false);
    expect(await storage.readText(renamed.replace(/\.code\.hasset$/, ".ts"))).toBe(source(7));
  });

  it.each([
    ["opened while unsaved, then saved by Save All with its new assets", false],
    ["edited and saved while unsaved, then its new asset written", true],
  ])("saves every later edit of a new Code asset %s", async (_case, editedWhilePending) => {
    const { service, storage } = await scaffolded();
    // As New Asset makes it: held in memory until Save All writes the new assets.
    const created = await createProjectAsset({ registry: service.registry!, pending: true, rootId: "project", folderRelative: "", type: "Code", name: "Door", parentClass: "Actor" });
    const path = created.path;
    await service.loadDocument("code", path, { forTab: true });
    const source = (n: number) => `export default class Door extends Actor {\n  knock(): number { return ${n}; }\n}\n`;
    if (editedWhilePending) expect(await service.saveDocumentUnlessSourceChanged("code", path, { source: source(0) })).toBe(true);
    await service.saveUnsavedAssets();
    expect(service.unsavedAssetPaths).toEqual([]);
    // Each later save writes the editor's text: nothing outside the editor changed the file.
    for (const n of [1, 2]) {
      expect(await service.saveDocumentUnlessSourceChanged("code", path, { source: source(n) })).toBe(true);
      expect(await storage.readText("assets/Door.ts")).toBe(source(n));
    }
    // An edit outside the editor is still kept from being overwritten.
    await storage.writeText("assets/Door.ts", "export default class Door extends Actor {} // theirs\n");
    expect(await service.saveDocumentUnlessSourceChanged("code", path, { source: source(3) })).toBe(false);
    expect(await storage.readText("assets/Door.ts")).toBe("export default class Door extends Actor {} // theirs\n");
  });

  it.each([
    ["deleted", (registry: AssetRegistry, guid: string) => registry.deleteAsset(guid), []],
    ["moved", (registry: AssetRegistry, guid: string) => registry.moveAsset(guid, "project", "Props/Rock.hasset"), ["assets/Props/Rock.hasset"]],
  ])("brings no file back for a new asset %s while Save All writes it", async (_case, change, files) => {
    const { service, storage } = await scaffolded();
    const rock = await createProjectAsset({ registry: service.registry!, pending: true, rootId: "project", folderRelative: "", type: "Material", name: "Rock" });
    const write = storage.writeBinary.bind(storage);
    let writing!: () => void;
    let land!: () => void;
    const started = new Promise<void>((resolve) => { writing = resolve; });
    const disk = new Promise<void>((resolve) => { land = resolve; });
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, data, options) => {
      if (path === rock.path) { writing(); await disk; }
      return write(path, data, options);
    });
    const saving = service.saveUnsavedAssets();
    await started;
    const changed = change(service.registry!, rock.header.guid);
    // Time for a change that does not wait for the write to finish before it.
    await Promise.race([changed, new Promise((resolve) => setTimeout(resolve, 10))]);
    land();
    await Promise.all([saving, changed]);
    await service.saveUnsavedAssets();

    const reopened = new ProjectService(storage);
    await reopened.loadCurrentProject();
    expect(reopened.registry!.list().filter((asset) => asset.header.guid === rock.header.guid).map((asset) => asset.path)).toEqual(files);
    expect(await storage.exists(rock.path)).toBe(false);
  });

  it("keeps the values other windows read of closed Audio Channels, Audio Mixers, sounds and Render Targets in their headers when they are saved", async () => {
    const { service, storage } = await scaffolded();
    const create = async (type: "AudioChannel" | "AudioMixer" | "SoundAttenuation" | "RenderTarget", name: string) =>
      (await createProjectAsset({ registry: service.registry!, rootId: "project", folderRelative: "", type, name })) as { path: string; header: { guid: string } };
    const [master, music, mixer, near, screen] = [
      await create("AudioChannel", "Master"), await create("AudioChannel", "Music"), await create("AudioMixer", "Mixer"),
      await create("SoundAttenuation", "Near"), await create("RenderTarget", "Screen"),
    ];
    const reverb = [{ kind: "environmentReverb", enabled: true }, { kind: "muffleThroughWalls", enabled: false }];
    await service.saveDocument("audio-channel", music.path, { parentChannelGuid: master.header.guid, effects: reverb });
    await service.saveDocument("audio-mixer", mixer.path, { globalVolume: 1, channels: [{ channelGuid: music.header.guid, volume: 0.5 }] });
    await service.saveDocument("audio", "assets/Theme.hasset", { audioChannelGuid: music.header.guid, soundAttenuationGuid: near.header.guid, clips: [] });
    await service.saveDocument("render-target", screen.path, { mode: "DepthPass", width: 320, height: 200 });

    // A later session, none of them open: the Audio Channel's Routing window and the Render Target Texture's Preview.
    const reopened = new ProjectService(storage);
    await reopened.loadCurrentProject();
    const entries = reopened.registry!.list();
    const header = (guid: string) => reopened.registry!.getByGuid(guid)!.header.payload;
    expect(audioRoutingRows(entries, { guid: master.header.guid, payload: normalizeAudioChannelPayload({}) }, normalizeAudioMixerPayload(header(mixer.header.guid)))
      .map((row) => [row.depth, row.name, row.detail])).toEqual([
      [0, "Master", "Volume 1"], [1, "Music", "Volume 0.5, Environment Reverb"], [2, "Theme", "Near"],
    ]);
    expect(normalizeRenderTargetPayload(header(screen.header.guid))).toEqual({ mode: "DepthPass", width: 320, height: 200 });
  });

  it("leaves a Code child's code alone when its Code Parent's asset is renamed, and keeps a deleted Parent", async () => {
    const { service, storage } = await scaffolded();
    const code = (source: string) => ({ source });
    await service.saveDocument("code", "assets/Door.code.hasset", code("export default class Door extends Actor {}\n"));
    await service.saveDocument("code", "assets/Sliding.code.hasset", code("export default class Sliding\n  extends Door {}\n"));
    expect(readAssetDocumentHeader(await storage.readBinary("assets/Sliding.code.hasset")).parentClass).toBe("Door");
    // The child names the parent's class, which the renamed file still declares: only its header's parent id follows.
    await service.renameAsset(service.guidForPath("assets/Door.code.hasset")!, "Gate");
    const fresh = new ProjectService(storage);
    await fresh.loadCurrentProject();
    expect(readAssetDocumentHeader(await storage.readBinary("assets/Sliding.code.hasset")).parentClass).toBe("Gate");
    expect((await fresh.loadDocument("code", "assets/Sliding.code.hasset") as { source: string }).source).toBe("export default class Sliding\n  extends Door {}\n");
    // Saving it again stamps the parent its code names, resolved by class name to the renamed file.
    await fresh.saveDocument("code", "assets/Sliding.code.hasset", code("export default class Sliding\n  extends Door {}\n// saved\n"));
    expect(readAssetDocumentHeader(await storage.readBinary("assets/Sliding.code.hasset")).parentClass).toBe("Gate");
    // Deleting the Parent leaves the child naming it, so it stops with a Parent error instead of running as an Object.
    const gate = fresh.guidForPath("assets/Gate.code.hasset")!;
    await fresh.registry!.deleteAsset(gate);
    await fresh.clearDeletedAssetReferences(new Set([gate]), { deletedClassNames: new Set(["Gate"]) });
    expect(readAssetDocumentHeader(await storage.readBinary("assets/Sliding.code.hasset")).parentClass).toBe("Gate");
  });

  it("renames a Class to an engine Class's name with a numbered file and class id, keeping the typed name for its tab and its saves", async () => {
    const { service } = await scaffolded();
    const guid = service.guidForPath(MAIN_CLASS_FILE)!;
    const renamed = await service.renameAsset(guid, "Actor");
    expect([renamed.path, renamed.header.name, classIdFromClassAsset(renamed)]).toEqual(["assets/Actor_2.class.hasset", "Actor", "Actor_2"]);
    const documents = new DocumentService();
    const id = await documents.openDocument(service, { kind: "graph", path: renamed.path, label: "Actor_2" });
    expect(documents.getDocument(id)?.ref.label).toBe("Actor");
    await service.saveDocument("graph", renamed.path, documents.getDocument(id)!.content as SerializedGraph);
    expect(service.registry!.getByGuid(guid)?.header.name).toBe("Actor");
  });

  it("keeps an asset's display name through every save, though its file is named by the file-name rule", async () => {
    const { service, storage } = await scaffolded();
    await service.registry!.createAsset("project", "Levels/Hero_Ship.scene.hasset", {
      type: "Scene", name: "Hero Ship", guid: "hero-ship", version: 1, dependencies: [], payload: createDefaultScene() as unknown as Record<string, unknown>, chunks: [],
    });
    const path = "assets/Levels/Hero_Ship.scene.hasset";
    await service.saveDocument("scene", path, await service.loadDocument("scene", path) as SerializedScene);
    await service.writeSceneNavmeshChunk(path, new Uint8Array([1, 2, 3]), createDefaultScene() as unknown as Record<string, unknown>);
    expect(readAssetDocumentHeader(await storage.readBinary(path)).name).toBe("Hero Ship");
    const documents = new DocumentService();
    const id = await documents.openDocument(service, { kind: "scene", path, label: "Hero_Ship" });
    expect(documents.getDocument(id)?.ref.label).toBe("Hero Ship");
  });

  it("names a duplicate after its shown name, not its file stem: the minimal project's Main Scene in main.scene.hasset", async () => {
    const { service } = await scaffolded();
    const registry = service.registry!;
    const main = registry.getByPath(MAIN_SCENE_FILE)!;
    const copy = await registry.duplicateAsset(main.header.guid, "project", "");
    // The copy's file stem derives from the copy's display name (`Main 2`), whatever the source's file is called.
    expect([main.header.name, copy.path, copy.header.name]).toEqual(["Main", "assets/Main_2.scene.hasset", "Main 2"]);
  });

  it("points a duplicated Class's reference to itself at the copy, as a folder copy does", async () => {
    const { service } = await scaffolded();
    const registry = service.registry!;
    const path = "assets/Enemies/Spawner.class.hasset";
    await service.saveDocument("graph", path, { nodes: [], edges: [] }, { parentClass: "Actor" });
    const self = service.guidForPath(path)!;
    await service.saveDocument("graph", path, { nodes: [], edges: [], members: [
      { kind: "variable", name: "Next Wave", typeId: "asset", typeClassId: "Class", defaultValue: self },
    ] } as unknown as SerializedGraph, { parentClass: "Actor" });
    const copy = await registry.duplicateAsset(self, "project", "Enemies");
    const copied = await service.loadDocument("graph", copy.path) as { members: Array<{ defaultValue: unknown }> };
    expect(copied.members[0]!.defaultValue).toBe(copy.header.guid);
    expect([copy.path, copy.header.name]).toEqual(["assets/Enemies/Spawner_2.class.hasset", "Spawner 2"]);
    const original = await service.loadDocument("graph", path) as { members: Array<{ defaultValue: unknown }> };
    expect(original.members[0]!.defaultValue).toBe(self);
  });

  it.each([false, true])("restores the Class path if a dependent scene write fails (persistent: %s)", async (persistent) => {
    const { service, storage } = await scaffolded();
    const sourcePath = "assets/Hero.class.hasset";
    await service.saveDocument("graph", sourcePath, { nodes: [], edges: [] }, { parentClass: "Actor" });
    await service.saveDocument("scene", MAIN_SCENE_FILE, { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] });
    const sourceGuid = service.guidForPath(sourcePath)!;
    const sceneBytes = await storage.readBinary(MAIN_SCENE_FILE);
    const write = storage.writeBinary.bind(storage);
    let fail = true;
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      if (path === MAIN_SCENE_FILE && (fail || persistent)) { fail = false; throw new Error("Disk full"); }
      return write(path, bytes);
    });
    await expect(service.renameAsset(sourceGuid, "Champion")).rejects.toThrow(persistent ? /could not be restored/ : "Disk full");
    expect(await storage.exists(sourcePath)).toBe(true);
    expect(await storage.exists("assets/Champion.class.hasset")).toBe(false);
    expect(await storage.readBinary(MAIN_SCENE_FILE)).toEqual(sceneBytes);
    expect(service.registry!.getByGuid(sourceGuid)?.path).toBe(sourcePath);
  });

  it("puts a Class back under its old name when a case-only rename fails on a disk that ignores letter case", async () => {
    const disk = new MemoryStorageAdapter("documents");
    await disk.openDocumentsProject("CaseRename.hproject");
    await installMinimalProject(disk);
    const storage = caseInsensitiveStorage(disk);
    const service = new ProjectService(storage);
    await service.loadCurrentProject();
    const sourcePath = "assets/enemy.class.hasset";
    await service.saveDocument("graph", sourcePath, { nodes: [], edges: [] }, { parentClass: "Actor" });
    await service.saveDocument("scene", MAIN_SCENE_FILE, { ...createDefaultScene(), actors: [createActor("enemy", "Enemy", { classId: "enemy" })] });
    const sourceGuid = service.guidForPath(sourcePath)!;
    const classBytes = await storage.readBinary(sourcePath);
    const write = disk.writeBinary.bind(disk);
    let fail = true;
    vi.spyOn(disk, "writeBinary").mockImplementation(async (path, bytes) => {
      if (path === MAIN_SCENE_FILE && fail) { fail = false; throw new Error("Disk full"); }
      return write(path, bytes);
    });
    await expect(service.renameAsset(sourceGuid, "Enemy")).rejects.toThrow("Disk full");
    expect((await disk.readdir("assets")).map((entry) => entry.name).filter((name) => /enemy/i.test(name))).toEqual(["enemy.class.hasset"]);
    expect(await storage.readBinary(sourcePath)).toEqual(classBytes);
    expect(service.registry!.getByGuid(sourceGuid)?.path).toBe(sourcePath);
  });

  it("puts a Code asset's source back with it when a dependent scene write fails during a rename", async () => {
    const { service, storage } = await scaffolded();
    const source = "export default class Door extends Actor {}\n";
    await service.saveDocument("code", "assets/Door.code.hasset", { source });
    await service.saveDocument("scene", MAIN_SCENE_FILE, { ...createDefaultScene(), actors: [createActor("door", "Door", { classId: "Door" })] });
    const guid = service.guidForPath("assets/Door.code.hasset")!;
    const write = storage.writeBinary.bind(storage);
    let fail = true;
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      if (path === MAIN_SCENE_FILE && fail) { fail = false; throw new Error("Disk full"); }
      return write(path, bytes);
    });
    await expect(service.renameAsset(guid, "Gate")).rejects.toThrow("Disk full");
    expect((await storage.readdir("assets")).map((entry) => entry.name).filter((name) => /Door|Gate/.test(name)).sort()).toEqual(["Door.code.hasset", "Door.ts"]);
    expect(await storage.readText("assets/Door.ts")).toBe(source);
    expect((await service.loadDocument("code", "assets/Door.code.hasset") as { source: string }).source).toBe(source);
  });

  it.each(["read", "decode"])("rejects a Class %s failure instead of opening an empty graph", async (failure) => {
    const { service, storage } = await scaffolded();
    const path = "assets/Unreadable.class.hasset";
    await service.saveDocument("graph", path, { nodes: [], edges: [], properties: { label: "Keep me" } });
    if (failure === "decode") await storage.writeBinary(path, new Uint8Array([1, 2, 3]));
    const bytes = await storage.readBinary(path);
    const read = storage.readBinaryRange.bind(storage);
    const readSpy = vi.spyOn(storage, "readBinaryRange").mockImplementation(async (...args) => {
      if (failure === "read" && args[0] === path) throw new Error("Storage temporarily unavailable");
      return read(...args);
    });
    const documents = new DocumentService();
    await expect(documents.openDocument(service, { kind: "graph", path, label: "Unreadable" })).rejects.toThrow();
    expect(documents.getDocument(documentId({ kind: "graph", path }))).toBeUndefined();
    readSpy.mockRestore();
    expect(await storage.readBinary(path)).toEqual(bytes);
  });

  it.each([true, false])("refuses to save over an asset it cannot read (indexed=%s)", async (indexed) => {
    const { service, storage } = await scaffolded();
    const path = "assets/Corrupt.class.hasset";
    // An indexed file keeps its GUID but not its chunks; an unindexed one has neither.
    if (indexed) await service.saveDocument("graph", path, { nodes: [], edges: [] });
    const corrupt = new Uint8Array([1, 2, 3]);
    await storage.writeBinary(path, corrupt);
    await expect(service.saveDocument("graph", path, { nodes: [], edges: [] })).rejects.toThrow(/could not be read/);
    expect(await storage.readBinary(path)).toEqual(corrupt);
  });

  it.each([false, true])("persists one Class replacement across all usages (None=%s)", async (none) => {
    const { service, storage } = await scaffolded();
    const sourcePath = "assets/Hero.class.hasset";
    const replacementPath = "assets/NPC.class.hasset";
    const childPath = "assets/Child.class.hasset";
    await service.saveDocument("graph", sourcePath, { nodes: [], edges: [] }, { parentClass: "Actor" });
    await service.saveDocument("graph", replacementPath, { nodes: [], edges: [] }, { parentClass: "Actor" });
    await service.saveDocument("graph", childPath, { nodes: [], edges: [], properties: { "default:classId": "Hero" } }, { parentClass: "Hero" });
    const sourceGuid = service.guidForPath(sourcePath)!;
    const replacementGuid = service.guidForPath(replacementPath)!;
    await service.saveDocument("scene", MAIN_SCENE_FILE, { ...createDefaultScene(), actors: [
      createActor("one", "Hero", { classId: "Hero" }), createActor("two", "Second", { classId: "Hero" }),
    ] });
    await service.replaceClassReferencesBeforeDelete([
      { guid: sourceGuid, classId: "Hero", replacement: none ? null : { guid: replacementGuid, classId: "NPC" } },
    ], new Set([sourceGuid]));
    await service.registry!.deleteAsset(sourceGuid);
    const reloaded = new ProjectService(storage);
    await reloaded.loadCurrentProject();
    const scene = await reloaded.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    expect(scene.actors.map((actor) => [actor.id, actor.name, actor.classId])).toEqual([
      ["one", "Hero", none ? "Actor" : "NPC"], ["two", "Second", none ? "Actor" : "NPC"],
    ]);
    expect(readAssetDocumentHeader(await storage.readBinary(MAIN_SCENE_FILE)).dependencies).toEqual(none ? [] : [replacementGuid]);
    expect(readAssetDocumentHeader(await storage.readBinary(childPath)).parentClass).toBe(none ? "Actor" : "NPC");
    expect(reloaded.guidForPath(sourcePath)).toBeNull();
  });

  it("gives a child the nearest parent left when several Classes above it are deleted, and leaves a Code child its own", async () => {
    const { service } = await scaffolded();
    const save = async (name: string, parentClass: string, content: Partial<SerializedGraph> = {}) => {
      await service.saveDocument("graph", `assets/${name}.class.hasset`, { nodes: [], edges: [], ...content }, { parentClass });
      return { guid: service.guidForPath(`assets/${name}.class.hasset`)!, classId: name };
    };
    const door = await save("Door", "Actor", { components: [createMeshComponent("panel", "box")] }), gate = await save("Gate", "Actor");
    const mid = await save("Mid", "Door"), bridge = await save("Bridge", "Gate"), hatch = await save("Hatch", "Actor");
    await save("Leaf", "Mid");
    await save("Drawbridge", "Bridge");
    const code = (name: string, parent: string) =>
      service.saveDocument("code", `assets/${name}.code.hasset`, { source: `export default class ${name} extends ${parent} {}\n` });
    await code("Lid", "Actor");
    await code("Trapdoor", "Lid");
    const lid = { guid: service.guidForPath("assets/Lid.code.hasset")!, classId: "Lid" };
    const none = [door, mid, bridge, lid].map((entry) => ({ ...entry, replacement: null }));
    await service.replaceClassReferencesBeforeDelete([...none, { ...gate, replacement: hatch }], new Set([door, mid, bridge, lid, gate].map((entry) => entry.guid)));

    const parentOf = (file: string) => service.registry!.getByPath(`assets/${file}.hasset`)!.header.parentClass;
    // Leaf: past Mid and Door. Drawbridge: past Bridge, to what replaces Gate. Trapdoor's code still extends Lid.
    expect(["Leaf.class", "Drawbridge.class", "Trapdoor.code"].map(parentOf)).toEqual(["Actor", "Hatch", "Lid"]);
    // Leaf's copies had Door's components from its lineage, so it keeps a list of its own, empty; Drawbridge never had any.
    const componentsOf = async (name: string) => (await service.loadDocument("graph", `assets/${name}.class.hasset`) as SerializedGraph).components;
    expect([await componentsOf("Leaf"), await componentsOf("Drawbridge")]).toEqual([[], undefined]);
  });

  it.each(["rename", "replacement", "None"] as const)("follows a Class's %s in the values its variables, Structures, Save Games and nodes hold", async (operation) => {
    const { service, storage } = await scaffolded();
    const paths = { spawner: "assets/Spawner.class.hasset", child: "assets/Boss_Spawner.class.hasset", save: "assets/Progress.savegame.hasset", wave: "assets/Wave.hasset" };
    for (const name of ["Goblin", "Orc"]) await service.saveDocument("graph", `assets/${name}.class.hasset`, { nodes: [], edges: [] }, { parentClass: "Actor" });
    await service.saveDocument("structure", paths.wave, { kind: "structure", fields: [{ id: "f-boss", name: "Boss", typeId: "class", typeClassId: "Actor" }] });
    const variable = (id: string, name: string, type: object) => ({ id, kind: "variable", name, ...type });
    const documents = (id: string) => ({
      spawner: { nodes: [
        { id: "select", type: "select.class", position: { x: 0, y: 0 }, data: { "default:true": id } },
        { id: "child-of", type: "object.classIsChildOf", position: { x: 0, y: 0 }, data: { "default:testClass": id } },
        { id: "make", type: "literal.makeClass", position: { x: 0, y: 0 }, data: { "default:in": id } },
      ], edges: [], members: [
        variable("m-enemy", "Enemy", { typeId: "class", typeClassId: "Actor", defaultValue: id }),
        variable("m-info", "Info", { typeId: "struct", typeClassId: service.guidForPath(paths.wave), defaultValue: { "f-boss": id } }),
        variable("m-note", "Note", { typeId: "string", defaultValue: "Goblin" }),
      ] },
      child: { nodes: [], edges: [], classDefaults: { "m-enemy": id, "m-note": "Goblin" } },
      save: { id: "progress", schemaVersion: 1, fields: [{ id: "boss", name: "Boss", type: "class", defaultValue: id || null }] },
      placed: { "m-enemy": id, "m-info": { "f-boss": id }, "m-note": "Goblin" },
    });
    const before = documents("Goblin");
    await service.saveDocument("graph", paths.spawner, before.spawner as unknown as SerializedGraph, { parentClass: "Actor" });
    await service.saveDocument("graph", paths.child, before.child as unknown as SerializedGraph, { parentClass: "Spawner" });
    await service.saveDocument("save-game", paths.save, before.save);
    await service.saveDocument("scene", MAIN_SCENE_FILE, { ...createDefaultScene(), actors: [{ ...createActor("one", "Goblin", { classId: "Boss_Spawner" }), variables: before.placed }] });

    const guid = service.guidForPath("assets/Goblin.class.hasset")!;
    if (operation === "rename") await service.renameAsset(guid, "Ogre");
    else await service.replaceClassReferencesBeforeDelete([
      { guid, classId: "Goblin", replacement: operation === "None" ? null : { guid: service.guidForPath("assets/Orc.class.hasset")!, classId: "Orc" } },
    ], new Set([guid]));

    const after = documents(operation === "rename" ? "Ogre" : operation === "None" ? "" : "Orc");
    const reloaded = new ProjectService(storage);
    await reloaded.loadCurrentProject();
    expect(await reloaded.loadDocument("graph", paths.spawner)).toMatchObject(after.spawner);
    expect(await reloaded.loadDocument("graph", paths.child)).toMatchObject(after.child);
    expect(await reloaded.loadDocument("save-game", paths.save)).toMatchObject(after.save);
    expect((await reloaded.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene).actors[0]).toMatchObject({ name: "Goblin", variables: after.placed });
  });

  it.each(["imported", "copied with their folder"] as const)("follows a Class in the values that assets %s with it hold, not the project's Class of its name", async (how) => {
    const pack = await scaffolded();
    const variable = (id: string, name: string, type: object) => ({ id, kind: "variable", name, ...type });
    const save = async (kind: "graph" | "structure" | "scene", file: string, content: object, parentClass?: string) => {
      await pack.service.saveDocument(kind, `assets/Pack/${file}`, content as SerializedGraph, parentClass ? { parentClass } : undefined);
      return pack.service.guidForPath(`assets/Pack/${file}`)!;
    };
    await save("graph", "Goblin.class.hasset", { nodes: [], edges: [] }, "Actor");
    const wave = await save("structure", "Wave.hasset", { kind: "structure", fields: [{ id: "f-boss", name: "Boss", typeId: "class", typeClassId: "Actor" }] });
    await save("graph", "Spawner.class.hasset", {
      nodes: [{ id: "child-of", type: "object.classIsChildOf", position: { x: 0, y: 0 }, data: { "default:testClass": "Goblin" } }], edges: [], members: [
        variable("m-enemy", "Enemy", { typeId: "class", typeClassId: "Actor", defaultValue: "Goblin" }),
        variable("m-info", "Info", { typeId: "struct", typeClassId: wave, defaultValue: { "f-boss": "Goblin" } }),
        variable("m-note", "Note", { typeId: "string", defaultValue: "Goblin" }),
      ],
    }, "Actor");
    await save("graph", "Boss_Spawner.class.hasset", { nodes: [], edges: [], classDefaults: { "m-enemy": "Goblin", "m-note": "Goblin" } }, "Spawner");
    await save("scene", "Yard.scene.hasset", { ...createDefaultScene(), actors: [
      { ...createActor("one", "One", { classId: "Boss_Spawner" }), variables: { "m-enemy": "Goblin", "m-info": { "f-boss": "Goblin" }, "m-note": "Goblin" } },
    ] });

    let project = pack;
    if (how === "imported") {
      // Another project, with a Goblin and a Spawner of its own; its Spawner declares nothing.
      project = await scaffolded();
      for (const name of ["Goblin", "Spawner"]) await project.service.saveDocument("graph", `assets/${name}.class.hasset`, { nodes: [], edges: [] }, { parentClass: "Actor" });
      const paths = pack.service.registry!.list().map((asset) => asset.path).filter((path) => path.startsWith("assets/Pack/"));
      const links = createImportLinks(paths);
      await project.service.registry!.createFolder("project", "New");
      for (const path of paths) await project.service.registry!.importFile("project", "New", path.slice("assets/Pack/".length), await pack.storage.readBinary(path), { links });
      await project.service.registry!.linkImportedAssets(links);
    } else expect(await project.service.registry!.copyFolder("project", "Pack", "")).toBe("Pack_2");

    const folder = how === "imported" ? "assets/New/" : "assets/Pack_2/";
    const load = async <T,>(type: string, name: string) => {
      const asset = project.service.registry!.list().find((entry) => entry.path.startsWith(folder) && entry.header.type === type && entry.path.slice(folder.length).startsWith(name))!;
      return { header: asset.header, content: (await project.service.registry!.readAssetDocument(asset.header.guid)).payload as T };
    };
    const spawner = await load<{ nodes: Array<{ data: object }>; members: Array<{ id: string; defaultValue: unknown }> }>("Class", "Spawner");
    const [enemy, info, note] = spawner.content.members.map((member) => member.id) as [string, string, string];
    const boss = (await load<{ fields: Array<{ id: string }> }>("Structure", "Wave")).content.fields[0]!.id;
    expect(spawner.content.members.map((member) => member.defaultValue)).toEqual(["Goblin_2", { [boss]: "Goblin_2" }, "Goblin"]);
    expect(spawner.content.nodes[0]!.data).toMatchObject({ "default:testClass": "Goblin_2" });
    const child = await load<{ classDefaults: object }>("Class", "Boss_Spawner");
    expect(child.header.parentClass).toBe("Spawner_2");
    expect(child.content.classDefaults).toEqual({ [enemy]: "Goblin_2", [note]: "Goblin" });
    expect((await load<SerializedScene>("Scene", "Yard")).content.actors[0]!.variables).toEqual({ [enemy]: "Goblin_2", [info]: { [boss]: "Goblin_2" }, [note]: "Goblin" });
  });

  it("rejects descendant replacements before changing any saved reference", async () => {
    const { service, storage } = await scaffolded();
    const sourcePath = "assets/Hero.class.hasset";
    const childPath = "assets/Child.class.hasset";
    await service.saveDocument("graph", sourcePath, { nodes: [], edges: [] }, { parentClass: "Actor" });
    await service.saveDocument("graph", childPath, { nodes: [], edges: [] }, { parentClass: "Hero" });
    const sourceGuid = service.guidForPath(sourcePath)!;
    const before = await storage.readBinary(childPath);
    await expect(service.replaceClassReferencesBeforeDelete([
      { guid: sourceGuid, classId: "Hero", replacement: { guid: service.guidForPath(childPath)!, classId: "Child" } },
    ], new Set([sourceGuid]))).rejects.toThrow(/incompatible/);
    expect(await storage.readBinary(childPath)).toEqual(before);
    expect(service.guidForPath(sourcePath)).toBe(sourceGuid);
  });

  it("stops Class replacement when a referrer cannot be read, preserving its bytes and the source", async () => {
    const { service, storage } = await scaffolded();
    const sourcePath = "assets/Hero.class.hasset";
    const childPath = "assets/Child.class.hasset";
    await service.saveDocument("graph", sourcePath, { nodes: [], edges: [] }, { parentClass: "Actor" });
    await service.saveDocument("graph", childPath, { nodes: [], edges: [] }, { parentClass: "Hero" });
    const sourceGuid = service.guidForPath(sourcePath)!;
    const sourceBytes = await storage.readBinary(sourcePath);
    const damaged = new Uint8Array([1, 2, 3]);
    await storage.writeBinary(childPath, damaged);
    await expect(service.replaceClassReferencesBeforeDelete([
      { guid: sourceGuid, classId: "Hero", replacement: null },
    ], new Set([sourceGuid]))).rejects.toThrow();
    expect(await storage.readBinary(childPath)).toEqual(damaged);
    expect(await storage.readBinary(sourcePath)).toEqual(sourceBytes);
    expect(service.guidForPath(sourcePath)).toBe(sourceGuid);
  });

  it("refuses a Class replacement before changing any file when its check refuses a referrer", async () => {
    const { service, storage } = await scaffolded();
    const sourcePath = "assets/Hero.class.hasset";
    const childPath = "assets/Child.class.hasset";
    await service.saveDocument("graph", sourcePath, { nodes: [], edges: [] }, { parentClass: "Actor" });
    await service.saveDocument("graph", childPath, { nodes: [], edges: [] }, { parentClass: "Hero" });
    const sourceGuid = service.guidForPath(sourcePath)!;
    const before = await storage.readBinary(childPath);
    const checked: string[][] = [];
    await expect(service.replaceClassReferencesBeforeDelete([
      { guid: sourceGuid, classId: "Hero", replacement: null },
    ], new Set([sourceGuid]), undefined, {
      beforeWrite: (paths) => {
        checked.push(paths);
        throw new Error(`${paths[0]}: Locked by Bob`);
      },
    })).rejects.toThrow("Locked by Bob");
    expect(checked).toEqual([[childPath]]);
    expect(await storage.readBinary(childPath)).toEqual(before);
    expect(service.registry!.getByPath(childPath)?.header.parentClass).toBe("Hero");
  });

  it("restores the referrers already rewritten when a later Class replacement write fails", async () => {
    const { service, storage } = await scaffolded();
    const sourcePath = "assets/Hero.class.hasset";
    await service.saveDocument("graph", sourcePath, { nodes: [], edges: [] }, { parentClass: "Actor" });
    await service.saveDocument("graph", "assets/A.class.hasset", { nodes: [], edges: [] }, { parentClass: "Hero" });
    await service.saveDocument("graph", "assets/B.class.hasset", { nodes: [], edges: [] }, { parentClass: "Hero" });
    const sourceGuid = service.guidForPath(sourcePath)!;
    const before = new Map(await Promise.all(["assets/A.class.hasset", "assets/B.class.hasset"].map(async (path) => [path, await storage.readBinary(path)] as const)));
    const write = storage.writeBinary.bind(storage);
    let writes = 0;
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      // The first referrer saves; the second fails, and the restores go through.
      if (before.has(path) && ++writes === 2) throw new Error("Disk full");
      return write(path, bytes);
    });
    await expect(service.replaceClassReferencesBeforeDelete([
      { guid: sourceGuid, classId: "Hero", replacement: null },
    ], new Set([sourceGuid]))).rejects.toThrow("Disk full");
    for (const [path, bytes] of before) expect(await storage.readBinary(path)).toEqual(bytes);
    expect(service.registry!.getByPath("assets/A.class.hasset")?.header.parentClass).toBe("Hero");
  });

  it("refuses to save unnamed or duplicate material parameters and keeps the saved asset intact", async () => {
    const { storage, service } = await scaffolded();
    const path = "assets/Named.material.hasset";
    const doc = createDefaultMaterialDocument();
    await service.saveDocument("material", path, doc as unknown as Record<string, unknown>);
    const saved = await storage.readBinary(path);
    doc.nodes.push({ id: "parameter", type: "param.float", position: { x: 0, y: 0 }, properties: { name: " " } });
    await expect(service.saveDocument("material", path, doc as unknown as Record<string, unknown>)).rejects.toThrow(/name/i);
    expect(await storage.readBinary(path)).toEqual(saved);
    doc.nodes.at(-1)!.properties.name = "Tint";
    doc.nodes.push({ id: "copy", type: "param.color", position: { x: 0, y: 0 }, properties: { name: "Tint" } });
    await expect(service.saveDocument("material", path, doc as unknown as Record<string, unknown>)).rejects.toThrow(/unique|already/i);
    expect(await storage.readBinary(path)).toEqual(saved);
  });
  it("H17: indexes saved scene and class assignments by asset identity, including after reload and bake", async () => {
    const { storage, service } = await scaffolded();
    const classPath = "assets/My Hero.class.hasset";
    const matPath = "assets/Assigned.material.hasset";
    const replacementPath = "assets/Replacement.material.hasset";
    await service.saveDocument("material", matPath, {});
    await service.saveDocument("material", replacementPath, {});
    const materialGuid = service.guidForPath(matPath)!;
    const replacementGuid = service.guidForPath(replacementPath)!;
    const mesh = createMeshComponent("mesh", "sphere");
    mesh.properties.materialGuid = materialGuid;
    await service.saveDocument("graph", classPath, {
      nodes: [],
      edges: [],
      components: [mesh],
    });
    const classGuid = service.guidForPath(classPath)!;
    const scene = {
      ...createDefaultScene(),
      actors: [
        createActor("instance", "Different Display Name", {
          classId: "My_Hero",
          components: [mesh],
        }),
      ],
    };
    await service.saveDocument("scene", MAIN_SCENE_FILE, scene);
    const sceneGuid = service.guidForPath(MAIN_SCENE_FILE)!;
    expect(
      readAssetDocumentHeader(await storage.readBinary(MAIN_SCENE_FILE))
        .dependencies,
    ).toEqual([classGuid, materialGuid].sort());
    expect(service.registry!.showReferences(classGuid).inbound).toContain(
      sceneGuid,
    );
    expect(
      service.registry!.showReferences(materialGuid).inbound.sort(),
    ).toEqual([sceneGuid, classGuid].sort());

    const reloaded = new ProjectService(storage);
    await reloaded.loadCurrentProject();
    expect(reloaded.registry!.showReferences(classGuid).inbound).toContain(
      sceneGuid,
    );
    expect(
      reloaded.registry!.showReferences(materialGuid).inbound.sort(),
    ).toEqual([sceneGuid, classGuid].sort());
    const replacement = {
      ...scene,
      actors: scene.actors.map((actor) => ({
        ...actor,
        components: [
          {
            ...mesh,
            properties: { ...mesh.properties, materialGuid: replacementGuid },
          },
        ],
      })),
    };
    await reloaded.saveDocument("scene", MAIN_SCENE_FILE, replacement);
    expect(reloaded.registry!.showReferences(materialGuid).inbound).toEqual([
      classGuid,
    ]);
    expect(reloaded.registry!.showReferences(replacementGuid).inbound).toEqual([
      sceneGuid,
    ]);
    await reloaded.writeSceneNavmeshChunk(
      MAIN_SCENE_FILE,
      new Uint8Array([1]),
      replacement as unknown as Record<string, unknown>,
    );
    await reloaded.writeSceneAudioReverbChunk(
      MAIN_SCENE_FILE,
      new Uint8Array([2]),
      replacement as unknown as Record<string, unknown>,
    );
    expect(
      readAssetDocumentHeader(await storage.readBinary(MAIN_SCENE_FILE))
        .dependencies,
    ).toEqual([classGuid, replacementGuid].sort());
    expect(reloaded.registry!.showReferences(replacementGuid).inbound).toEqual([
      sceneGuid,
    ]);
  });

  it("H17: ignores identity and text fields that happen to equal an asset guid", async () => {
    const { storage, service } = await scaffolded();
    await service.saveDocument(
      "material",
      "assets/Unassigned.material.hasset",
      {},
    );
    const guid = service.guidForPath("assets/Unassigned.material.hasset")!;
    const scene = {
      ...createDefaultScene(),
      actors: [
        createActor(guid, guid, {
          parentId: guid,
          components: [
            {
              id: guid,
              classId: "MeshComponent",
              parentId: null,
              sourceId: guid,
              properties: { label: guid, materialGuid: null, assetGuid: "" },
            },
          ],
        }),
      ],
    };
    await service.saveDocument("scene", MAIN_SCENE_FILE, scene);
    expect(
      readAssetDocumentHeader(await storage.readBinary(MAIN_SCENE_FILE))
        .dependencies,
    ).toEqual([]);
    expect(service.registry!.showReferences(guid).inbound).toEqual([]);
  });

  it("scaffolds scene and graph assets under assets/", async () => {
    const { storage, loaded } = await scaffolded(true);
    expect(loaded.document.scenes).toEqual([MAIN_SCENE_FILE]);
    expect(await storage.exists(MAIN_SCENE_FILE)).toBe(true);
    expect(await storage.exists(DEFAULT_3D_CLASS_FILE)).toBe(true);
    expect(await storage.exists(MAIN_CLASS_FILE)).toBe(false);
    expect(loaded.document.graphs).toEqual([DEFAULT_3D_CLASS_FILE]);
    expect(await storage.exists("assets/.blobs")).toBe(true);
    expect(await storage.exists(PROJECT_FILE)).toBe(true);
    const sceneGuid = readAssetDocumentHeader(
      await storage.readBinary(MAIN_SCENE_FILE),
    ).guid;
    expect(loaded.document.settings.startupSceneGuid).toBe(sceneGuid);
  });

  it("keeps startupSceneGuid after the default scene file is renamed", async () => {
    const { storage, loaded } = await scaffolded();
    const guid = loaded.document.settings.startupSceneGuid;
    expect(guid).toBeTruthy();
    const stored = JSON.parse(await storage.readText(PROJECT_FILE)) as {
      settings: { startupSceneGuid: string | null };
    };
    expect(stored.settings.startupSceneGuid).toBe(guid);
  });

  it("writes headers the registry can read without decoding payloads", async () => {
    const { storage } = await scaffolded();
    const header = readAssetDocumentHeader(
      await storage.readBinary(MAIN_SCENE_FILE),
    );
    expect(header.type).toBe("Scene");
    expect(header.version).toBe(1);
    expect(header.guid).toBeTruthy();
    expect(header.chunks[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("round-trips scene and graph content through the codec", async () => {
    const { storage, service } = await scaffolded();
    const scene = (await service.loadDocument(
      "scene",
      MAIN_SCENE_FILE,
    )) as SerializedScene;
    const graph = (await service.loadDocument("graph", MAIN_CLASS_FILE)) as {
      name?: string;
      components?: unknown[];
    };
    expect(scene.actors.find((actor) => actor.id === "actor-1")?.name).toBe(
      "Actor",
    );
    expect(graph.components?.length).toBeGreaterThan(0);
    const classHeader = readAssetDocumentHeader(
      await storage.readBinary(MAIN_CLASS_FILE),
    );
    expect(classHeader.type).toBe("Class");
    expect(classHeader.parentClass).toBe("Actor");
    expect(classHeader.name).toBe("Main");
  });

  it("keeps an asset guid stable across saves", async () => {
    const { storage, service } = await scaffolded();
    const before = readAssetDocumentHeader(
      await storage.readBinary(MAIN_SCENE_FILE),
    ).guid;

    const scene = (await service.loadDocument(
      "scene",
      MAIN_SCENE_FILE,
    )) as SerializedScene;
    await service.saveDocument("scene", MAIN_SCENE_FILE, {
      ...scene,
      name: "Renamed",
    });

    const after = readAssetDocumentHeader(
      await storage.readBinary(MAIN_SCENE_FILE),
    ).guid;
    expect(after).toBe(before);
    expect(
      (
        (await service.loadDocument(
          "scene",
          MAIN_SCENE_FILE,
        )) as SerializedScene
      ).name,
    ).toBe("Renamed");
  });

  it("does not rebuild a search index on project open", async () => {
    const { service } = await scaffolded();
    expect(service.searchIndex).toBeTruthy();
    expect(service.searchIndex!.size).toBe(0);
    expect(service.searchIndex!.query("mannequin")).toEqual([]);
  });

  it("finds the default Mannequin actor after an explicit search rebuild", async () => {
    const { service } = await scaffolded(true);
    await service.searchIndex!.rebuild(service.registry!);
    const hits = service.searchIndex!.query("mannequin");
    expect(
      hits.some((hit) => hit.kind === "actor" && hit.label === "Mannequin"),
    ).toBe(true);
  });

  // Both full-project rebuilds yield between assets and perform real codec work.
  it("does not update search hits on save until the next rebuild", async () => {
    const { service } = await scaffolded();
    await service.searchIndex!.rebuild(service.registry!);
    const scene = (await service.loadDocument(
      "scene",
      MAIN_SCENE_FILE,
    )) as SerializedScene;
    await service.saveDocument("scene", MAIN_SCENE_FILE, {
      ...scene,
      actors: scene.actors.map((actor) =>
        actor.id === "actor-1" ? { ...actor, name: "RenamedHero" } : actor,
      ),
    });
    expect(
      service
        .searchIndex!.query("actor")
        .some((hit) => hit.kind === "actor" && hit.label === "Actor"),
    ).toBe(true);
    expect(
      service
        .searchIndex!.query("renamedhero")
        .some((hit) => hit.kind === "actor"),
    ).toBe(false);

    await service.searchIndex!.rebuild(service.registry!);
    expect(
      service
        .searchIndex!.query("actor")
        .some((hit) => hit.kind === "actor" && hit.label === "Actor"),
    ).toBe(false);
    expect(
      service
        .searchIndex!.query("renamedhero")
        .some((hit) => hit.kind === "actor"),
    ).toBe(true);
  }, 20_000);

  it("scaffolds Kenney Mannequin as a hierarchy rig with idle Anim Graph", async () => {
    const { storage, service } = await scaffolded(true);
    const scene = (await service.loadDocument(
      "scene",
      MAIN_SCENE_FILE,
    )) as SerializedScene;
    const actor = scene.actors.find((entry) => entry.id === "actor-1");
    expect(actor?.name).toBe("Mannequin");
    expect(actor?.classId).toBe("Mannequin");
    const mesh = actor?.components.find(
      (component) => component.classId === "MeshComponent",
    );
    const animGraph = actor?.components.find(
      (component) => component.classId === "AnimationGraphComponent",
    );
    expect(mesh?.properties.assetGuid).toEqual(expect.any(String));
    expect(animGraph?.properties.graphGuid).toEqual(expect.any(String));

    const registry = service.registry;
    expect(registry).toBeTruthy();
    const model = registry!
      .list()
      .find((asset) => asset.header.type === "Model");
    const skeleton = registry!
      .list()
      .find((asset) => asset.header.type === "Skeleton");
    const animations = registry!
      .list()
      .filter((asset) => asset.header.type === "Animation");
    const material = registry!.list().find((asset) => asset.header.type === "Material")!;
    const materialDoc = await decodeAssetDocument(await storage.readBinary(material.path));
    expect(materialDoc.payload.shadingModel).toBe("pbr");
    expect(model?.header.payload.materialSlots).toEqual([
      expect.objectContaining({ index: 0, materialGuid: material.header.guid }),
    ]);
    expect(model?.header.name).toBe("mannequin");
    expect(mesh?.properties.assetGuid).toBe(model?.header.guid);
    expect(normalizeSkeletonPayload(skeleton?.header.payload).kind).toBe(
      "hierarchy",
    );
    expect(animations).toHaveLength(27);
    const idle = animations.find(
      (asset) =>
        normalizeAnimationPayload(
          asset.header.payload,
        ).clipName.toLowerCase() === "idle",
    );
    expect(idle).toBeTruthy();

    expect(await storage.exists("assets/Mannequin.class.hasset")).toBe(true);
    expect(await storage.exists("assets/main.class.hasset")).toBe(false);
    expect(
      await storage.exists("assets/Mannequin/Mannequin.anim3d.hasset"),
    ).toBe(true);
    const classHeader = readAssetDocumentHeader(
      await storage.readBinary("assets/Mannequin.class.hasset"),
    );
    expect(classHeader.type).toBe("Class");
    expect(classHeader.parentClass).toBe("Actor");
    expect(classHeader.name).toBe("Mannequin");

    const graphDoc = await decodeAssetDocument(
      await storage.readBinary("assets/Mannequin/Mannequin.anim3d.hasset"),
    );
    expect(graphDoc.type).toBe("AnimationGraph3D");
    // The entry state plays the Idle Animation through its one player.
    const graph = parseAnimGraphDocument(graphDoc.payload)!;
    const machine = graph.stateMachine;
    const entry = machine.states.find((state) => state.id === machine.entryStateId)!;
    expect(singlePlayerOf(entry.stateGraph)?.data.assetGuid).toBe(idle!.header.guid);
    expect(animGraph?.properties.graphGuid).toBe(graphDoc.guid);
  });

  it("scaffolds Basic 2D with the Kenney robot as a Sprite on its Class, placed in front of the camera, and plays it", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    const { document } = await service.createEmptyProject("TwoDStarter", { kind: "2d" });
    const registry = service.registry!;
    const project = registry.list({ rootId: "project" });
    expect(project.some((asset) => asset.header.type === "Model")).toBe(false);
    const texture = registry.getByPath("assets/Robot/RobotIdle.hasset")!;
    const sprite = registry.getByPath("assets/Robot/Robot.sprite.hasset")!;
    expect(texture.header).toMatchObject({ type: "Texture", name: "RobotIdle", payload: { usage: "pixelArt", width: 96, height: 128 } });
    expect(sprite.header).toMatchObject({ type: "Sprite", name: "Robot" });
    expect(await service.loadDocument("sprite", sprite.path)).toMatchObject({ textureGuid: texture.header.guid, pixelsPerUnit: 1 });

    // The starter Class (Robot, an Actor) shows the robot through an authored Sprite component, not the 3D box. Only the Scene is called main.
    const classPath = "assets/Robot.class.hasset";
    expect(project.filter((asset) => asset.header.name === "main").map((asset) => asset.header.type)).toEqual(["Scene"]);
    const graph = await service.loadDocument("graph", classPath) as SerializedGraph;
    expect(registry.getByPath(classPath)?.header.parentClass).toBe("Actor");
    expect(graph.components?.map((component) => [component.classId, component.properties.assetGuid])).toEqual([
      ["SpriteComponent", sprite.header.guid],
    ]);
    expect(document.graphs).toEqual([classPath]);

    // The scene places that Class in the 2D camera's view, below the Camera's model at its centre, in sync with the Class.
    const scene = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    expect(scene.viewportMode).toBe("2d");
    const robot = scene.actors.find((actor) => actor.classId === "Robot")!;
    expect(robot.transform.position).toEqual([0, -100, 0]);
    expect(robot.components.map((component) => [component.classId, component.properties.assetGuid])).toEqual([
      ["SpriteComponent", sprite.header.guid],
    ]);
    expect(scene.actors.map((actor) => actor.name)).toEqual(["Robot", "Camera"]);
    expect(syncSceneActorsFromPrefabs(scene, { Robot: graph.components! })).toBe(scene);

    for (const asset of project) {
      for (const dependency of new Set([...asset.header.dependencies, ...registry.requiredDependenciesFor(asset.header.guid)])) {
        const target = registry.getByGuid(dependency);
        expect(target, `${asset.path} → ${dependency}`).toBeDefined();
        expect(target?.placeholder, `${asset.path} → ${dependency}`).toBeFalsy();
      }
    }
    const run = await runProjectScene({ project: service, document, scenePath: MAIN_SCENE_FILE, ticks: 2 });
    expect(run.problems).toEqual([]);
    await service.closeProject();
  });

  it("reads a chunk from storage whose revisions are weak with one catalog read before it and one check after", async () => {
    const storage = new MemoryStorageAdapter("documents");
    // Like browser storage: a revision is metadata, so a catalog snapshot means reading and hashing the header.
    Object.defineProperty(storage, "hasStrongSourceRevisions", { value: false });
    await storage.openDocumentsProject("Assets.hproject");
    await installMinimalProject(storage);
    const service = new ProjectService(storage);
    await service.loadCurrentProject();
    const path = "assets/Ui.hasset";
    const source = new Uint8Array([10, 11, 12, 13]);
    await storage.writeBinary(path, await encodeHasset({
      header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid: "font-guid", type: "Font", name: "Ui", engineVersion: "0.0.0",
        version: 1, mode: "thin", dependencies: [], parentClass: null, payload: { family: "Ui" } },
      chunks: [{ id: "source", kind: "font", mime: "font/woff2", data: source }],
    }));
    await service.registry!.reindexPath(path);
    const read = storage.readBinaryRange.bind(storage);
    const headerReads: number[] = [];
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (file, offset, ...rest) => {
      if (file === path && offset === 0) headerReads.push(offset);
      return read(file, offset, ...rest);
    });
    const exists = vi.spyOn(storage, "exists");
    expect(await service.readAssetChunk(path, "source")).toEqual(source);
    expect(headerReads).toHaveLength(2);
    expect(exists).not.toHaveBeenCalledWith(path);
  });

  it("opens an imported Font (header payload, no document chunk) and keeps source bytes on save", async () => {
    const { storage, service } = await scaffolded();
    const source = new Uint8Array([10, 11, 12, 13]);
    const path = "assets/Ui.hasset";
    await storage.writeBinary(
      path,
      await encodeHasset({
        header: {
          dependencyMetadataVersion: 1, requiredDependencies: [],
          guid: "font-guid",
          type: "Font",
          name: "Ui",
          engineVersion: "0.0.0",
          version: 1,
          mode: "thin",
          dependencies: [],
          parentClass: null,
          payload: { family: "Ui", weight: 400, style: "normal" },
        },
        chunks: [
          { id: "source", kind: "font", mime: "font/woff2", data: source },
        ],
      }),
    );

    const payload = (await service.loadDocument("font", path)) as Record<
      string,
      unknown
    >;
    expect(payload.family).toBe("Ui");
    expect(await service.readAssetChunk(path, "source")).toEqual(source);

    await service.saveDocument("font", path, {
      ...payload,
      family: "Ui Display",
    });
    const saved = await decodeHasset(await storage.readBinary(path));
    expect(saved.chunks.get("source")).toEqual(source);
    // The whole payload stays in the header, where an MSDF attach merges.
    expect(saved.header.payload).toMatchObject({ family: "Ui Display", weight: 400, style: "normal" });
    expect(saved.header.chunks.some((chunk) => chunk.id === "document")).toBe(false);
    const reloaded = (await service.loadDocument("font", path)) as Record<
      string,
      unknown
    >;
    expect(reloaded.family).toBe("Ui Display");
  });

  it("saves Texture settings onto the header without dropping pixel chunks", async () => {
    const { storage, service } = await scaffolded();
    const pixels = new Uint8Array([9, 8, 7, 6]);
    const path = "assets/hero.hasset";
    await storage.writeBinary(
      path,
      await encodeHasset({
        header: {
          dependencyMetadataVersion: 1, requiredDependencies: [],
          guid: "tex-guid",
          type: "Texture",
          name: "hero",
          engineVersion: "0.0.0",
          version: 1,
          mode: "thin",
          dependencies: [],
          parentClass: null,
          payload: { usage: "albedo", compressionState: "compressed" },
        },
        chunks: [
          { id: "pixels", kind: "image", mime: "image/png", data: pixels },
        ],
      }),
    );

    const payload = (await service.loadDocument(
      "texture",
      path,
    )) as Record<string, unknown>;
    expect(payload.usage).toBe("albedo");
    await service.saveDocument("texture", path, {
      ...payload,
      usage: "pixelArt",
    });

    const saved = await decodeHasset(await storage.readBinary(path));
    expect(saved.header.type).toBe("Texture");
    expect(saved.header.payload.usage).toBe("pixelArt");
    expect(saved.chunks.get("pixels")).toEqual(pixels);
    expect(saved.header.chunks.some((chunk) => chunk.id === "document")).toBe(
      false,
    );
  });

  it("keeps an encode committed while the Texture was open when saving it", async () => {
    const { storage, service } = await scaffolded();
    const path = "assets/spark.hasset";
    await storage.writeBinary(
      path,
      await encodeHasset({
        header: {
          dependencyMetadataVersion: 1, requiredDependencies: [],
          guid: "tex-spark",
          type: "Texture",
          name: "spark",
          engineVersion: "0.0.0",
          version: 1,
          mode: "thin",
          dependencies: [],
          parentClass: null,
          payload: { usage: "albedo", compressionState: "encode_failed", encodeError: "Basis failed" },
        },
        chunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: new Uint8Array([9]) }],
      }),
    );
    const registry = service.registry!;
    expect(await registry.reindexPath(path)).not.toBeNull();
    const opened = (await service.loadDocument("texture", path)) as Record<string, unknown>;
    const ktx2 = ktx2Header(4, 4);
    await registry.commitCompressedTexture({
      assetGuid: "tex-spark",
      ktx2,
      wallMs: 5,
      settings: { ...DEFAULT_TEXTURE_ENCODE_SETTINGS, blockAlign: 4 },
    });
    const committed = registry.getByGuid("tex-spark")!.header.payload.ktx2ChunkId as string;

    await service.saveDocument("texture", path, { ...opened, usage: "particle" });

    const saved = await decodeHasset(await storage.readBinary(path));
    expect(saved.header.payload).toMatchObject({
      usage: "particle",
      compressionState: "compressed",
      ktx2ChunkId: committed,
      encodeWallMs: 5,
      // What the alignment pass reads instead of the chunk.
      ktx2Width: 4,
      ktx2Height: 4,
      ktx2BlockAlign: 4,
      ktx2Sha256: await sha256Hex(ktx2),
    });
    expect(saved.header.payload).not.toHaveProperty("encodeError");
    expect(saved.chunks.get(committed)).toEqual(ktx2);
  });

  it("keeps a cube converted again at a new Face Size while the Texture was open when saving it", async () => {
    const { storage, service } = await scaffolded();
    const registry = service.registry!;
    const [sky] = await registry.importFile("project", "", "Sky.hdr", buildRadianceHdrFixture({ width: 64, height: 32, color: () => [1, 1, 1] }), { hdrFaceSize: 128 });
    const opened = (await service.loadDocument("texture", sky!.path)) as Record<string, unknown>;
    await registry.reconvertHdrEnvironment(sky!.header.guid, 512, async () => buildFloatDdsCubeFixture({ size: 4, halfFloat: true }));

    // The tab still holds the 16 × 16 cube it opened with.
    await service.saveDocument("texture", sky!.path, { ...opened });

    const saved = await decodeHasset(await storage.readBinary(sky!.path));
    expect(saved.header.payload).toMatchObject({ hdrFaceSize: 512, width: 4, height: 4, mipLevels: 3 });
    expect(readEnvironmentTextureInfo(saved.chunks.get("source")!)).toMatchObject({ width: 4 });
  });

  it("keeps a Tileset's texture at its own size, even when picked mid-encode, and pads it again once no atlas uses it", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Atlas.hproject");
    await installMinimalProject(storage);
    const service = new ProjectService(storage, {
      // Stand-in encoder: a KTX2 header at the size the real encoders produce.
      encode: async (source, settings) => {
        const size = sniffImageSize(source)!;
        const encoded = textureEncodeSize(size.width, size.height, settings);
        return { ktx2: ktx2Header(encoded.width, encoded.height), wallMs: 0 };
      },
    });
    await service.loadCurrentProject();
    const registry = service.registry!;
    const encoded = () => {
      const payload = registry.getByGuid(texture!.header.guid)!.header.payload;
      return [payload.compressionState, payload.ktx2Width, payload.ktx2Height, payload.ktx2BlockAlign];
    };

    const resumeEncodes = pauseTextureEncodes(service);
    const [texture] = await registry.importFile("project", "", "odd.png", pngHeader(1, 1));
    const tilesetPath = "assets/Ground.tileset.hasset";
    await service.saveDocument("tileset", tilesetPath, { ...createDefaultTilesetPayload(), textureGuid: texture!.header.guid });
    expect(readAssetDocumentHeader(await storage.readBinary(tilesetPath)).payload.atlasTextures).toEqual([texture!.header.guid]);
    // The import encode was queued padded, before the Tileset used the texture.
    resumeEncodes();
    await vi.waitFor(() => expect(encoded()).toEqual(["compressed", 1, 1, undefined]));

    await registry.deleteAsset(service.guidForPath(tilesetPath)!);
    await vi.waitFor(() => expect(encoded()).toEqual(["compressed", 4, 4, 4]));
  });

  it("keeps the Particle encode of an unsaved Texture Details Usage through a remount, then saves it", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Unsaved.hproject");
    await installMinimalProject(storage);
    const service = new ProjectService(storage, {
      encode: async (source, settings) => {
        const size = sniffImageSize(source)!;
        const encoded = textureEncodeSize(size.width, size.height, settings);
        return { ktx2: ktx2Header(encoded.width, encoded.height), wallMs: 0 };
      },
    });
    await service.loadCurrentProject();
    const [texture] = await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
    const guid = texture!.header.guid;
    // The editor's guard: an open Texture tab's payload, once Details changes it.
    const tabPayloads = new Map<string, Record<string, unknown>>();
    service.setOpenTexturePayload((id) => tabPayloads.get(id));
    const payload = () => service.registry!.getByGuid(guid)!.header.payload;
    const encoded = () => [payload().compressionState, payload().ktx2Width, payload().ktx2Height, payload().ktx2BlockAlign];
    await service.saveDocument("tileset", "assets/Ground.tileset.hasset", { ...createDefaultTilesetPayload(), textureGuid: guid });
    await vi.waitFor(() => expect(encoded()).toEqual(["compressed", 1, 1, undefined]));
    const opened = (await service.loadDocument("texture", texture!.path)) as Record<string, unknown>;

    // Details sets Usage to Particle without saving: Particle pads even an atlas.
    tabPayloads.set(guid, { usage: "particle" });
    await service.retryTextureEncoding(guid, { force: true, payload: { usage: "particle" } });
    await vi.waitFor(() => expect(encoded()).toEqual(["compressed", 4, 4, 4]));
    const particleChunkId = payload().ktx2ChunkId;

    // Remounting metadata must preserve the unsaved encode without processing it.
    await vi.waitFor(() => expect(service.textureAlignmentState.pending).toBe(0));
    const alignment = service.textureAlignmentState;
    await service.remountRegistry();
    expect(service.textureAlignmentState).toEqual(alignment);
    expect(encoded()).toEqual(["compressed", 4, 4, 4]);
    expect(payload().ktx2ChunkId).toBe(particleChunkId);

    await service.saveDocument("texture", texture!.path, { ...opened, usage: "particle" });
    const saved = await decodeHasset(await storage.readBinary(texture!.path));
    expect(saved.header.payload).toMatchObject({ usage: "particle", ktx2ChunkId: particleChunkId, ktx2BlockAlign: 4 });
  });

  it("leaves an old odd Texture unread on project open and encodes it on explicit Retry", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Solo.hproject");
    await installMinimalProject(storage);
    await writeLegacyOddTexture(storage, "assets/odd.hasset", "odd");
    const encode = vi.fn(standInEncode);
    const service = new ProjectService(storage, { encode });

    await service.loadCurrentProject();
    expect(encode).not.toHaveBeenCalled();
    expect(service.registry!.getByGuid("odd")!.header.payload).not.toHaveProperty("ktx2Width");
    expect(service.registry!.payloadLoader.snapshot().recentRequests.filter(request => request.path === "assets/odd.hasset")).toEqual([]);
    expect(await service.retryTextureEncoding("odd", { force: true })).toBe(true);
    await vi.waitFor(() =>
      expect(service.registry!.getByGuid("odd")!.header.payload).toMatchObject({
        compressionState: "compressed",
        ktx2ChunkId: KTX2_KEY_MAX_1,
        ktx2Width: 4,
        ktx2Height: 4,
      }),
    );
  });

  it("requires explicit Retry for old odd Textures before and after source control is turned off", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("SharedOdd.hproject");
    await installMinimalProject(storage);
    await enableSourceControlOnDisk(storage);
    await writeLegacyOddTexture(storage, "assets/retried.hasset", "retried");
    await writeLegacyOddTexture(storage, "assets/waiting.hasset", "waiting");
    const encode = vi.fn(standInEncode);
    const service = new ProjectService(storage, { encode });
    const payload = (guid: string) => service.registry!.getByGuid(guid)!.header.payload;

    await service.loadCurrentProject();
    // Explicit maintenance respects shared files, including after a catalog remount.
    expect(await service.reconcileTextureAlignment()).toBe(0);
    await service.remountRegistry();
    expect(await service.reconcileTextureAlignment()).toBe(0);
    expect(textureEncodeQueue(service).depth).toBe(0);
    expect(encode).not.toHaveBeenCalled();
    // So Texture Details offers Retry Encoding for both.
    expect(await service.textureAlignmentStale("retried")).toBe(true);
    expect(await service.textureAlignmentStale("waiting")).toBe(true);

    // Retry Encoding, and every Details change that re-encodes, makes this call.
    expect(await service.retryTextureEncoding("retried", { force: true, payload: { usage: "albedo" } })).toBe(true);
    await vi.waitFor(() => expect(payload("retried")).toMatchObject({ compressionState: "compressed", ktx2Width: 4, ktx2Height: 4 }));
    expect(payload("waiting")).toMatchObject({ compressionState: "compressed", ktx2ChunkId: KTX2_KEY_MAX_1 });
    expect(payload("waiting")).not.toHaveProperty("ktx2Width");
    expect(await service.textureAlignmentStale("retried")).toBe(false);

    // Changing permissions starts no reads or jobs; the other Texture still needs Retry.
    await vi.waitFor(() => expect(service.textureAlignmentState.pending).toBe(0));
    const alignment = service.textureAlignmentState;
    const reads = storage.getReadMetrics();
    service.setSourceControlEnabled(false);
    expect(service.textureAlignmentState).toEqual(alignment);
    expect(storage.getReadMetrics()).toEqual(reads);
    expect(payload("waiting")).not.toHaveProperty("ktx2Width");
    expect(encode).toHaveBeenCalledTimes(1);
    expect(await service.retryTextureEncoding("waiting", { force: true })).toBe(true);
    await vi.waitFor(() => expect(payload("waiting")).toMatchObject({ compressionState: "compressed", ktx2Width: 4, ktx2Height: 4 }));
    expect(encode).toHaveBeenCalledTimes(2);
    expect(await service.textureAlignmentStale("waiting")).toBe(false);
  });

  it("with source control on, keeps a Tileset's texture at its own size only when this session padded it or created its file", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Shared.hproject");
    await installMinimalProject(storage);
    await enableSourceControlOnDisk(storage);
    // Padded by an earlier session: a teammate may be changing it.
    const legacyPath = "assets/legacy-padded.hasset";
    await storage.writeBinary(legacyPath, await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "legacy-padded", type: "Texture", name: "legacy-padded", engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null,
        payload: {
          usage: "albedo", compressionState: "compressed", ktx2ChunkId: KTX2_KEY_MAX_1, width: 1, height: 1,
          ktx2Width: 4, ktx2Height: 4, ktx2BlockAlign: 4, ktx2Sha256: await sha256Hex(ktx2Header(4, 4)),
        },
      },
      chunks: [
        { id: "pixels", kind: "pixels", mime: "image/png", data: pngHeader(1, 1) },
        { id: KTX2_KEY_MAX_1, kind: "ktx2", mime: "image/ktx2", data: ktx2Header(4, 4) },
      ],
    }));
    const service = new ProjectService(storage, { encode: standInEncode });
    await service.loadCurrentProject();
    const registry = service.registry!;
    const [texture] = await registry.importFile("project", "", "odd.png", pngHeader(1, 1));
    const encoded = (guid: string) => {
      const payload = registry.getByGuid(guid)!.header.payload;
      return [payload.compressionState, payload.ktx2Width, payload.ktx2Height, payload.ktx2BlockAlign];
    };
    await vi.waitFor(() => expect(encoded(texture!.header.guid)).toEqual(["compressed", 4, 4, 4]));
    // New files carrying the earlier session's padded encode: a Duplicate and a .hasset import.
    const copy = await registry.duplicateAsset("legacy-padded", "project");
    const [imported] = await registry.importFile("project", "incoming", "incoming.hasset", await storage.readBinary(legacyPath));
    expect(imported!.header.guid).not.toBe("legacy-padded");
    for (const created of [copy, imported!]) expect(encoded(created.header.guid)).toEqual(["compressed", 4, 4, 4]);

    await service.saveDocument("tileset", "assets/Old.tileset.hasset", { ...createDefaultTilesetPayload(), textureGuid: "legacy-padded" });
    await service.saveDocument("tileset", "assets/New.tileset.hasset", { ...createDefaultTilesetPayload(), textureGuid: texture!.header.guid });
    await service.saveDocument("tileset", "assets/Copy.tileset.hasset", { ...createDefaultTilesetPayload(), textureGuid: copy.header.guid });
    await service.saveDocument("tileset", "assets/Imported.tileset.hasset", { ...createDefaultTilesetPayload(), textureGuid: imported!.header.guid });
    // The import's padding was this session's own write, and so were the new files, so it is undone...
    await vi.waitFor(() => {
      for (const guid of [texture!.header.guid, copy.header.guid, imported!.header.guid]) {
        expect(encoded(guid)).toEqual(["compressed", 1, 1, undefined]);
      }
    });
    // ...while the earlier session's padded atlas waits for the user's own edit.
    expect(await service.reconcileTextureAlignment(["legacy-padded"])).toBe(0);
    expect(encoded("legacy-padded")).toEqual(["compressed", 4, 4, 4]);
  });

  it("with source control on, leaves an encode a git revert restored alone, though this session re-encoded the Texture before", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Reverted.hproject");
    await installMinimalProject(storage);
    const path = "assets/odd.hasset";
    await writeLegacyOddTexture(storage, path, "odd");
    const committedInGit = await storage.readBinary(path);
    const encode = vi.fn(standInEncode);
    const service = new ProjectService(storage, { encode });
    const payload = () => service.registry!.getByGuid("odd")!.header.payload;

    // Explicit maintenance with source control off re-encodes it on the grid.
    await service.loadCurrentProject();
    await service.reconcileTextureAlignment(["odd"]);
    await vi.waitFor(() => expect(payload()).toMatchObject({ compressionState: "compressed", ktx2Width: 4, ktx2Height: 4 }));
    // Project Settings turns source control on, and a git client restores the committed file.
    service.setSourceControlEnabled(true);
    await nextMillisecond();
    await storage.writeBinary(path, committedInGit);

    // Returning to the app remounts metadata; a requested pass still respects the revert.
    const resumeEncodes = pauseTextureEncodes(service);
    await service.remountRegistry();
    expect(await service.reconcileTextureAlignment()).toBe(0);
    expect(textureEncodeQueue(service).depth).toBe(0);
    resumeEncodes();
    expect(encode).toHaveBeenCalledTimes(1);
    expect(payload()).toMatchObject({ compressionState: "compressed", ktx2ChunkId: KTX2_KEY_MAX_1 });
    expect(payload()).not.toHaveProperty("ktx2Width");
  });

  it("with source control on, writes nothing from this session's queued re-encode once a git revert restored the file, even without a rescan", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("RevertedQueued.hproject");
    await installMinimalProject(storage);
    const path = "assets/odd.hasset";
    await writeLegacyOddTexture(storage, path, "odd");
    const committedInGit = await storage.readBinary(path);
    const encode = vi.fn(standInEncode);
    const service = new ProjectService(storage, { encode });

    // Explicit maintenance with source control off pads it on the grid.
    await service.loadCurrentProject();
    await service.reconcileTextureAlignment(["odd"]);
    await vi.waitFor(() => expect(service.registry!.getByGuid("odd")!.header.payload).toMatchObject({ ktx2Width: 4, ktx2BlockAlign: 4 }));
    service.setSourceControlEnabled(true);
    // A Tileset picks it while the queue is paused: the padding is this
    // session's own, so a re-encode at its own size is queued.
    const resumeEncodes = pauseTextureEncodes(service);
    await service.saveDocument("tileset", "assets/Ground.tileset.hasset", { ...createDefaultTilesetPayload(), textureGuid: "odd" });
    await vi.waitFor(() => expect(textureEncodeQueue(service).depth).toBe(1));
    // A git client restores the committed file; the window only lost focus, so nothing rescans.
    await nextMillisecond();
    await storage.writeBinary(path, committedInGit);

    resumeEncodes();
    await vi.waitFor(() => expect(textureEncodeQueue(service).depth).toBe(0));
    expect(encode).toHaveBeenCalledTimes(2);
    expect(await storage.readBinary(path)).toEqual(committedInGit);
  });

  it("rechecks a Texture a Tileset picks while an unsaved Details Usage re-encodes it", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("InFlight.hproject");
    await installMinimalProject(storage);
    const service = new ProjectService(storage, { encode: standInEncode });
    await service.loadCurrentProject();
    const tabPayloads = new Map<string, Record<string, unknown>>();
    service.setOpenTexturePayload((id) => tabPayloads.get(id));
    const registry = service.registry!;
    const [texture] = await registry.importFile("project", "", "odd.png", pngHeader(1, 1));
    const guid = texture!.header.guid;
    const encoded = () => {
      const payload = registry.getByGuid(guid)!.header.payload;
      return [payload.compressionState, payload.ktx2Width, payload.ktx2Height, payload.ktx2BlockAlign];
    };
    await vi.waitFor(() => expect(encoded()).toEqual(["compressed", 4, 4, 4]));

    // Texture Details sets Usage to Normal without saving; its encode is queued padded.
    const resumeEncodes = pauseTextureEncodes(service);
    tabPayloads.set(guid, { usage: "normal" });
    await service.retryTextureEncoding(guid, { force: true, payload: { usage: "normal" } });
    // A Tileset picks the texture while that encode waits: the pass leaves a pending encode alone.
    const runs = service.textureAlignmentState.runs;
    await service.saveDocument("tileset", "assets/Ground.tileset.hasset", { ...createDefaultTilesetPayload(), textureGuid: guid });
    await vi.waitFor(() => {
      expect(service.textureAlignmentState.runs).toBeGreaterThan(runs);
      expect(service.textureAlignmentState.pending).toBe(0);
    });
    expect(encoded()[0]).toBe("pending");
    resumeEncodes();

    await vi.waitFor(() => expect(encoded()).toEqual(["compressed", 1, 1, undefined]));
  });

  it("does not report its own alignment re-encodes as external changes on a foreground rescan", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Rescan.hproject");
    await installMinimalProject(storage);
    const paths = Array.from({ length: 8 }, (_, index) => `assets/odd-${index}.hasset`);
    for (const [index, path] of paths.entries()) await writeLegacyOddTexture(storage, path, `odd-${index}`);
    // Open with source control on, then request maintenance explicitly below.
    await enableSourceControlOnDisk(storage);
    const service = new ProjectService(storage, { encode: standInEncode });
    await service.loadCurrentProject();
    // The editor's mtime snapshot at open, kept current with the editor's own writes.
    const snapshot = snapshotIndexedMtimes(service.registry!.list());
    const atOpen = { ...snapshot };
    service.onOwnAssetWrite((write) => applyOwnAssetWrite(snapshot, write));
    // A teammate's change to one Texture lands before the pass rewrites it.
    await nextMillisecond();
    await storage.writeBinary(paths[0]!, await storage.readBinary(paths[0]!));
    await nextMillisecond();

    service.setSourceControlEnabled(false);
    await service.reconcileTextureAlignment();
    await vi.waitFor(() => {
      expect(textureEncodeQueue(service).depth).toBe(0);
      for (const path of paths) expect(service.registry!.getByPath(path)!.header.payload.ktx2Width).toBe(4);
    });
    for (const path of paths) expect((await storage.stat(path)).mtime).not.toBe(atOpen[path]);

    // What returning to the app does (`runForegroundRescan`).
    await service.remountRegistry();
    const changes = classifyExternalChanges({
      previousAssets: snapshot,
      nextAssets: snapshotIndexedMtimes(service.registry!.list()),
      previousProjectJsonMtime: null,
      nextProjectJsonMtime: null,
      openDocs: [],
    });
    expect(changes.changedPaths).toEqual([paths[0]]);
    expect(changes.kind).toBe("none");
  });

  it("stops the pass's re-encodes once source control is turned on, leaving nothing for the next open to re-encode", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("TurnedOn.hproject");
    await installMinimalProject(storage);
    const paths = ["assets/odd-a.hasset", "assets/odd-b.hasset"];
    for (const [index, path] of paths.entries()) await writeLegacyOddTexture(storage, path, `odd-${index}`);
    let releaseFirst!: () => void;
    const firstEncode = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const encode = vi.fn<EncodeFn>(async (source, settings) => {
      if (encode.mock.calls.length === 1) {
        await firstEncode;
        throw new Error("The encode worker stopped.");
      }
      return standInEncode(source, settings);
    });
    const service = new ProjectService(storage, { encode });
    const onDisk = async (path: string) => (await decodeHasset(await storage.readBinary(path))).header.payload;

    // Source control is off: explicit maintenance queues both re-encodes.
    await service.loadCurrentProject();
    await service.reconcileTextureAlignment();
    await vi.waitFor(() => expect(encode).toHaveBeenCalledTimes(1));
    expect(service.textureAlignmentState.requeued.sort()).toEqual(["odd-0", "odd-1"]);
    // Project Settings turns source control on while the first re-encode runs.
    service.setSourceControlEnabled(true);
    releaseFirst();
    await vi.waitFor(() => expect(textureEncodeQueue(service).depth).toBe(0));
    // The running one's failure is not written, and the waiting one never starts.
    expect(encode).toHaveBeenCalledTimes(1);
    for (const path of paths) {
      const payload = await onDisk(path);
      expect(payload).toMatchObject({ compressionState: "compressed", ktx2ChunkId: KTX2_KEY_MAX_1 });
      expect(payload).not.toHaveProperty("encodeError");
      expect(payload).not.toHaveProperty("ktx2Width");
    }

    // The next session opens with the setting saved: nothing waits on disk for it to re-encode.
    await enableSourceControlOnDisk(storage);
    const next = new ProjectService(storage, { encode });
    await next.loadCurrentProject();
    expect(await next.reconcileTextureAlignment()).toBe(0);
    expect(textureEncodeQueue(next).depth).toBe(0);
    expect(encode).toHaveBeenCalledTimes(1);
  });

  it("tells Texture Details when turning source control on leaves the pass's re-encoding and waiting Textures stale", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("TurnedOnDetails.hproject");
    await installMinimalProject(storage);
    for (const guid of ["odd-0", "odd-1"]) await writeLegacyOddTexture(storage, `assets/${guid}.hasset`, guid);
    let releaseFirst!: () => void;
    const firstEncode = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const encode = vi.fn<EncodeFn>(async (source, settings) => {
      if (encode.mock.calls.length === 1) await firstEncode;
      return standInEncode(source, settings);
    });
    const service = new ProjectService(storage, { encode });
    // What an open Texture Details shows: rechecked on every registry change, the latest check winning.
    const offered: Record<string, boolean> = {};
    let generation = 0;
    service.onRegistryChange(() => {
      const current = ++generation;
      for (const guid of ["odd-0", "odd-1"]) {
        void service.textureAlignmentStale(guid).then((stale) => {
          if (current === generation) offered[guid] = stale;
        });
      }
    });

    // Explicit maintenance queues both re-encodes, so no Retry Encoding while they run.
    await service.loadCurrentProject();
    await service.reconcileTextureAlignment();
    await vi.waitFor(() => expect(encode).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(offered).toEqual({ "odd-0": false, "odd-1": false }));
    // Project Settings turns source control on while the first encodes; the page is then hidden.
    service.setSourceControlEnabled(true);
    const resumeEncodes = pauseTextureEncodes(service);
    releaseFirst();
    // The first one's commit is refused.
    await vi.waitFor(() => expect(offered["odd-0"]).toBe(true));
    expect(offered["odd-1"]).toBe(false);
    // The waiting one is dropped once the page shows again.
    resumeEncodes();
    await vi.waitFor(() => expect(offered["odd-1"]).toBe(true));
    expect(encode).toHaveBeenCalledTimes(1);
  });

  it("refreshes a remount that captured the pending state before the encoder committed to the previous registry", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("EncodingRemount.hproject");
    await installMinimalProject(storage);
    let releaseEncode!: () => void;
    const encoding = new Promise<void>((resolve) => { releaseEncode = resolve; });
    const encode = vi.fn<EncodeFn>(async (source, settings) => {
      await encoding;
      return standInEncode(source, settings);
    });
    const service = new ProjectService(storage, { encode });
    await service.loadCurrentProject();
    const previous = service.registry!;
    const [imported] = await previous.importFile("project", "", "remount.png", pngHeader(1, 1));
    const guid = imported!.header.guid;
    const path = imported!.path;
    await vi.waitFor(() => expect(service.textureEncodingGuids.has(guid)).toBe(true));
    expect(previous.getByGuid(guid)?.header.payload.compressionState).toBe("pending");

    let capturedHeader!: () => void;
    const captured = new Promise<void>((resolve) => { capturedHeader = resolve; });
    let releaseScan!: () => void;
    const scanning = new Promise<void>((resolve) => { releaseScan = resolve; });
    const read = storage.readBinaryRange.bind(storage);
    let held = false;
    const readSpy = vi.spyOn(storage, "readBinaryRange").mockImplementation(async (...args) => {
      const result = await read(...args);
      // The scan's read that completes the header (one bounded read, or the second of two).
      if (args[0] === path && args[1] + args[2] > 12 && !held) {
        held = true;
        capturedHeader();
        await scanning;
      }
      return result;
    });
    let savedEncode!: () => void;
    const saved = new Promise<void>((resolve) => { savedEncode = resolve; });
    const unsubscribe = service.onOwnAssetWrite((write) => {
      if (write.path === path && previous.getByGuid(guid)?.header.payload.compressionState === "compressed") savedEncode();
    });
    const remount = service.remountRegistry();
    try {
      await captured;
      releaseEncode();
      await saved;
      expect(service.registry).toBe(previous);
      expect(readAssetDocumentHeader(await storage.readBinary(path)).payload.compressionState).toBe("compressed");
      releaseScan();
      await remount;
      await vi.waitFor(() => expect(textureEncodeQueue(service).depth).toBe(0));
      expect(service.registry).not.toBe(previous);
      const current = service.registry!.getByGuid(guid)!;
      expect(current.header.payload).toMatchObject({ compressionState: "compressed", ktx2Width: 4, ktx2Height: 4 });
      expect(current.header.chunks.some((chunk) => chunk.id === current.header.payload.ktx2ChunkId)).toBe(true);
      expect(encode).toHaveBeenCalledTimes(1);
      expect(service.sessionDiagnostics).toEqual([]);
    } finally {
      releaseEncode();
      releaseScan();
      await remount;
      readSpy.mockRestore();
      unsubscribe();
      service.dispose();
    }
  });

  it("encodes each Texture once however often the registry remounts while its encode waits or runs", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Backlog.hproject");
    await installMinimalProject(storage);
    const paths = ["assets/odd-a.hasset", "assets/odd-b.hasset"];
    for (const [index, path] of paths.entries()) await writeLegacyOddTexture(storage, path, `odd-${index}`);
    let releaseFirst!: () => void;
    const firstEncode = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const encode = vi.fn<EncodeFn>(async (source, settings) => {
      if (encode.mock.calls.length === 1) await firstEncode;
      return standInEncode(source, settings);
    });
    const service = new ProjectService(storage, { encode });
    const payload = (path: string) => service.registry!.getByPath(path)!.header.payload;
    const settled = () => vi.waitFor(() => expect(service.textureAlignmentState.pending).toBe(0));

    // The page is hidden: requested alignment re-encodes and an import wait in the queue.
    const resumeEncodes = pauseTextureEncodes(service);
    await service.loadCurrentProject();
    await service.reconcileTextureAlignment();
    await settled();
    expect(service.textureAlignmentState.requeued.sort()).toEqual(["odd-0", "odd-1"]);
    // Its re-encode waits: Texture Details offers no Retry Encoding meanwhile.
    expect(await service.textureAlignmentStale("odd-0")).toBe(false);
    const [imported] = await service.registry!.importFile("project", "", "odd.png", pngHeader(1, 1));
    // Content Browser changes and returning to the app remount the registry.
    await service.remountRegistry();
    await service.remountRegistry();
    await settled();
    expect(textureEncodeQueue(service).depth).toBe(3);

    // A re-encode runs first, still `compressed` on disk, and a remount lands while it runs.
    resumeEncodes();
    await vi.waitFor(() => expect(encode).toHaveBeenCalledTimes(1));
    await service.remountRegistry();
    await settled();
    expect(textureEncodeQueue(service).depth).toBe(3);
    releaseFirst();

    await vi.waitFor(() => {
      expect(textureEncodeQueue(service).depth).toBe(0);
      for (const path of [...paths, imported!.path]) {
        expect(payload(path)).toMatchObject({ compressionState: "compressed", ktx2Width: 4, ktx2Height: 4 });
      }
    });
    expect(encode).toHaveBeenCalledTimes(3);
  });

  it("saves Model slots into its document and header summary without replacing the source GLB", async () => {
    const { storage, service } = await scaffolded();
    const source = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 1, 2, 3, 4]);
    const path = "assets/hero.hasset";
    await storage.writeBinary(
      path,
      await encodeHasset({
        header: {
          dependencyMetadataVersion: 1, requiredDependencies: [],
          guid: "model-guid",
          type: "Model",
          name: "hero",
          engineVersion: "0.0.0",
          version: 1,
          mode: "thin",
          dependencies: ["mat-old"],
          parentClass: null,
          payload: {
            importScale: 3,
            materialSlots: [
              { index: 0, name: "Hero Mat", materialGuid: "mat-old" },
            ],
          },
        },
        chunks: [
          {
            id: "source",
            kind: "geometry",
            mime: "model/gltf-binary",
            data: source,
          },
        ],
      }),
    );

    const payload = (await service.loadDocument("model", path)) as Record<
      string,
      unknown
    >;
    await service.saveDocument("model", path, {
      ...payload,
      materialSlots: [{ index: 0, name: "Hero Mat", materialGuid: "mat-new" }],
    });

    const saved = await decodeHasset(await storage.readBinary(path));
    expect(saved.header.type).toBe("Model");
    expect(saved.header.payload.importScale).toBe(3);
    expect(saved.header.payload.materialSlots).toEqual([
      { index: 0, name: "Hero Mat", materialGuid: "mat-new" },
    ]);
    expect(saved.header.dependencies).toEqual(["mat-new"]);
    expect(saved.chunks.get("source")).toEqual(source);
    // The full payload moves into the document chunk; the header keeps a summary without collision shapes.
    expect(saved.header.payload).not.toHaveProperty("simpleColliders");
    expect(saved.header.payload.simpleColliderCount).toBe(0);
    expect(JSON.parse(new TextDecoder().decode(saved.chunks.get("document")))).toMatchObject({
      importScale: 3, materialSlots: [{ index: 0, name: "Hero Mat", materialGuid: "mat-new" }],
    });
  });

  it("exports a Model with the colliders it has now, and no copy of those its file came with", async () => {
    const { service } = await scaffolded();
    const marked = "UBX_Only_In_The_Copy";
    const file = sceneGlb([{ name: "Rock", mesh: boxMesh([1, 1, 1]) }, { name: marked, mesh: boxMesh([1, 2, 3]) }]);
    const model = (await service.registry!.importFile("project", "", "Rock.glb", file)).find(({ header }) => header.type === "Model")!;
    const copy = await service.readAssetChunk(model.path, IMPORTED_COLLISION_CHUNK_ID);
    expect(new TextDecoder().decode(copy!)).toContain(marked);

    const loaded = (await service.loadDocument("model", model.path)) as { simpleColliders: object[] };
    await service.saveDocument("model", model.path, { ...loaded, simpleColliders: loaded.simpleColliders.map((collider) => ({ ...collider, name: "Mine" })) });
    // The editor keeps the copy past a save; a game has the edited collider alone.
    expect(await service.readAssetChunk(model.path, IMPORTED_COLLISION_CHUNK_ID)).toEqual(copy);
    const packed = decodePackedModelAsset((await loadExportDocuments(exportLoaders(service, model.path))).bytesByGuid(model.header.guid)!)!;
    expect(packed.payload.simpleColliders).toMatchObject([{ kind: "box", name: "Mine" }]);
    // The name of the node stays in the mesh; the shape that was made of it is nowhere.
    expect(JSON.stringify(packed.payload)).not.toContain(marked);
    expect(packed.source.byteLength).toBe((await service.readAssetChunk(model.path, "source"))!.byteLength);
  });

  it("saves an Animation's root motion track into its document, names its bone in the header, and exports the track", async () => {
    const { service } = await scaffolded();
    const registry = service.registry!;
    // As import writes it: no root motion yet.
    const created = await registry.createAsset("project", "Death_A.hasset", {
      type: "Animation", name: "Death_A", guid: "death", version: 1, dependencies: [], chunks: [],
      payload: { ...normalizeAnimationPayload({ clipName: "Death_A", modelGuid: "rig", durationMs: 1200, clipDurationMs: 1200 }) },
    });
    // 37 samples of a 1.2 s fall back along Z.
    const samples = Array.from({ length: 37 }, (_, index) => index);
    const rootMotion = {
      bone: "hips",
      track: { durationMs: 1200, stepMs: 1000 / 30, x: samples.map(() => 0), z: samples.map((index) => (index === 0 ? 0 : -index / 80)), yaw: samples.map(() => 0) },
    };
    const loaded = (await service.loadDocument("animation", created.path)) as Record<string, unknown>;
    await service.saveDocument("animation", created.path, { ...loaded, rootMotion });

    const header = registry.getByGuid("death")!.header.payload;
    expect(header).not.toHaveProperty("rootMotion");
    expect(header.rootMotionBone).toBe("hips");
    expect(normalizeAnimationPayload(await service.loadDocument("animation", created.path)).rootMotion).toEqual(rootMotion);
    const exported = await loadExportDocuments(exportLoaders(service, created.path));
    const packed = normalizeAnimationPayload(JSON.parse(new TextDecoder().decode(exported.bytesByGuid("death")!)));
    expect(packed.rootMotion).toEqual(rootMotion);
  });

  it("reports a copied asset file hidden because its guid duplicates another asset, once", async () => {
    const { storage, service } = await scaffolded();
    // Listed after the original (folders list by name on every storage), so the original keeps the id.
    await storage.mkdir("assets/old", true);
    await storage.writeBinary("assets/old/main.scene.hasset", await storage.readBinary(MAIN_SCENE_FILE));
    await service.remountRegistry();
    await service.remountRegistry();
    expect(service.sessionDiagnostics.filter((line) => line.includes("assets/old/main.scene.hasset"))).toEqual([
      `assets/old/main.scene.hasset is hidden: it has the same asset id as ${MAIN_SCENE_FILE}. Remove the copy or import it again to give it its own id.`,
    ]);
  });

  it("tracks an asset set only by a Timeline key: Show References, the delete warning and the export closure", async () => {
    const { service } = await scaffolded();
    const registry = service.registry!;
    const keys = { scene: "scene-key", layer: "layer-key", clipAsset: "clip-asset-key", event: "event-key" };
    for (const guid of Object.values(keys)) {
      await registry.createAsset("project", `${guid}.material.hasset`, { type: "Material", name: guid, guid, version: 1, dependencies: [], chunks: [], payload: {} });
    }
    const track = (guid: string) => ({
      id: "skin", target: { kind: "component" as const, componentId: "mesh", property: "materialGuid" }, valueType: "asset" as const,
      keys: [{ id: "k1", Time: 1, Value: guid, Interpolation: "constant" as const, ArriveTangent: 0, LeaveTangent: 0 }],
    });
    const eventTracks = [{
      id: "events", name: "On Swap", inputs: [{ name: "Skin", typeId: "asset", typeClassId: "Material", direction: "in" as const }],
      keys: [{ id: "e1", time: 1, values: { Skin: keys.event } }],
    }];
    const clip = (guid: string, events = false) => ({
      ...createTimelineClip("swap", "Swap"), objects: [{ id: "door", actorId: "door", tracks: [track(guid)] }], eventTracks: events ? eventTracks : [],
    });
    await service.saveDocument("scene-layer", "assets/Hud.scenelayer.hasset", { ...createDefaultSceneLayer(), timelineClips: [clip(keys.layer)] });
    await service.saveDocument("timeline-clip-3d", "assets/Swing.timelineclip3d.hasset", {
      ...createDefaultTimelineClipAsset("story"), proxies: [{ id: "door", name: "Door", represents: "actor", classId: "engine:Actor", tracks: [track(keys.clipAsset)] }],
    });
    const layerGuid = service.guidForPath("assets/Hud.scenelayer.hasset")!;
    const clipAssetGuid = service.guidForPath("assets/Swing.timelineclip3d.hasset")!;
    const scene = (await service.loadDocument("scene", MAIN_SCENE_FILE)) as SerializedScene;
    await service.saveDocument("scene", MAIN_SCENE_FILE, {
      ...scene, settings: { ...scene.settings, sceneLayers: [{ assetGuid: layerGuid, enabled: true }] }, timelineClips: [clip(keys.scene, true)],
    });
    const sceneGuid = service.guidForPath(MAIN_SCENE_FILE)!;
    const owners = { [keys.scene]: sceneGuid, [keys.event]: sceneGuid, [keys.layer]: layerGuid, [keys.clipAsset]: clipAssetGuid };
    const assets = registry.list();

    // Show References.
    for (const [key, owner] of Object.entries(owners)) {
      expect(buildAssetReferenceGraph(key, assets, []).edges.map(({ source, target }) => [source, target]), key).toContainEqual([owner, key]);
    }
    // The delete warning lists the assets whose dependencies include the deleted one.
    const dependencies = assetDependenciesIncludingOpenDocuments(assets, []);
    for (const [key, owner] of Object.entries(owners)) expect(dependencies.get(owner), key).toContain(key);
    // The exported game ships each; the clip asset is reached as a Create Timeline Clip node reaches it.
    const exported = collectExportReachability({
      startupSceneGuid: sceneGuid, pluginEnabledGuids: new Set(), parentOf: () => "Actor",
      assets: assetsFromIndexed(assets).map((entry) => entry.guid === sceneGuid ? { ...entry, dependencies: [...entry.dependencies, clipAssetGuid] } : entry),
      sceneByGuid: () => null, graphByGuid: () => null,
    });
    expect(exported.ok && exported.value.guids).toEqual(expect.arrayContaining(Object.values(keys)));
  });

  it("ships, loads and lists in Play what only a Behaviour Tree's Blackboard values name, also after a rename", async () => {
    const { service } = await scaffolded();
    const save = async (kind: "graph" | "structure" | "float-curve" | "blackboard" | "behaviour-tree", file: string, content: object, parentClass?: string) => {
      await service.saveDocument(kind, `assets/${file}`, content as SerializedGraph, parentClass ? { parentClass } : undefined);
      return service.guidForPath(`assets/${file}`)!;
    };
    const named: Record<string, string> = {};
    for (const name of ["SetByTask", "SetByService", "ComparedTo", "InStructure", "KeyDefault"]) named[name] = await save("graph", `${name}.class.hasset`, { nodes: [], edges: [] }, "Actor");
    const patrol = await save("graph", "Patrol.class.hasset", { nodes: [], edges: [] }, "Actor");
    named.Curve = await save("float-curve", "Curve.floatcurve.hasset", { keys: [] });
    const wave = await save("structure", "Wave.structure.hasset", { kind: "structure", fields: [{ id: "f-boss", name: "Boss", typeId: "class", typeClassId: "Actor" }] });
    const prey = { kind: "classRef", classId: "Actor" };
    const blackboardGuid = await save("blackboard", "Board.blackboard.hasset", { name: "Board", keys: [
      { name: "Prey", type: prey }, { name: "First", type: prey, defaultValue: "KeyDefault" }, { name: "Wave", type: { kind: "structRef", guid: wave } },
      { name: "Ease", type: { kind: "assetRef", assetType: "FloatCurve" } }, { name: "Mode", type: { kind: "string" } },
    ] });
    const set = (id: string, key: string, value: unknown, extra: object = {}) =>
      ({ id, kind: "task", classId: "bt.task.setBlackboard", children: [], decorators: [], services: [], properties: { key, value }, ...extra });
    const treeGuid = await save("behaviour-tree", "Hunt.bt.hasset", { name: "Hunt", rootId: "root", blackboardGuid, nodes: [
      { id: "root", kind: "sequence", classId: "bt.composite.sequence", children: ["prey", "wave", "ease", "mode"], decorators: [], services: [], properties: {} },
      set("prey", "Prey", "SetByTask", {
        decorators: [{ id: "d", classId: "bt.decorator.compareBlackboardValue", abortMode: "none", properties: { key: "Prey", op: "neq", value: "ComparedTo" } }],
        services: [{ id: "s", classId: "bt.service.setBlackboard", intervalMs: 100, randomDeviationMs: 0, properties: { key: "Prey", value: "SetByService" } }],
      }),
      set("wave", "Wave", { "f-boss": "InStructure" }), set("ease", "Ease", named.Curve), set("mode", "Mode", "Patrol"),
    ] });
    const brain = { id: "brain", classId: "BehaviourTreeComponent", properties: { treeGuid }, parentId: null, transform: createActor("t", "T").transform };
    await service.saveDocument("scene", MAIN_SCENE_FILE, { ...createDefaultScene(), actors: [createActor("guard", "Guard", { components: [brain] })] });

    const missing = () => {
      const assets = assetsFromIndexed(service.registry!.list());
      const startupSceneGuid = service.guidForPath(MAIN_SCENE_FILE)!;
      const input = { startupSceneGuid, assets, pluginEnabledGuids: new Set<string>(), parentOf: () => "Actor" };
      const ships = collectExportReachability({ ...input, sceneByGuid: () => null, graphByGuid: () => null }), listed = collectHeaderReachability(input);
      if (!ships.ok || !listed.ok) throw new Error("The Startup Scene is missing.");
      const loads = requiredGameAssets({ assets } as unknown as GameManifest, [startupSceneGuid]);
      const not = (held: { has(guid: string): boolean }) => Object.keys(named).filter((name) => !held.has(named[name]!));
      return { ships: not(new Set(ships.value.guids)), listed: not(new Set(listed.value.guids)), loads: not(loads) };
    };
    expect(missing()).toEqual({ ships: [], listed: [], loads: [] });
    await service.renameAsset(named.SetByTask!, "Ogre");
    expect(await service.loadDocument("behaviour-tree", "assets/Hunt.bt.hasset")).toMatchObject({ nodes: [{}, { properties: { value: "Ogre" } }, {}, {}, {}] });
    expect(missing()).toEqual({ ships: [], listed: [], loads: [] });
    // A text that is a Class's name is no reference to it.
    expect(service.registry!.showReferences(patrol).inbound).toEqual([]);
  });

  it("plays a Class that calls a Scene Layer's script and casts to a Timeline and a Scene, without loading that Scene", async () => {
    const { service, loaded } = await scaffolded();
    const save = async (kind: "scene" | "scene-layer" | "timeline", file: string, content: object) => {
      await service.saveDocument(kind, `assets/${file}`, content as SerializedScene);
      return service.guidForPath(`assets/${file}`)!;
    };
    const print = (id: string, text: string) => node(id, "debug.printString", { "default:inString": text });
    const show = fnMember("fn-show", "Show Score"), shown = print("shown", "Score shown"), body = fnGraph(show, [shown]);
    body.edges.push(...chain(body.input, shown, body.output));
    const hud = await save("scene-layer", "Hud.scenelayer.hasset", { ...createDefaultSceneLayer(), name: "Hud", script: {
      nodes: [], edges: [], members: [show], functionGraphs: { [show.id]: { nodes: body.nodes, edges: body.edges } },
    } });
    const story = await save("timeline", "Story.timeline.hasset", {});
    const yard = await save("scene", "Yard.scene.hasset", { ...createDefaultScene(), name: "Yard" });

    const begin = beginPlay(), create = node("create", "scene-layer.create", { "default:asset": hud }), call = callFn("call", show, `SceneLayer:${hud}`, { implicitSelf: false });
    const timeline = node("timeline", "timeline.fromAsset", { "default:timelineAsset": story }), scene = node("scene", "gameInstance.getSceneReference");
    const toStory = node("to-story", "casting.cast", { "default:class": `Timeline:${story}` }), toYard = node("to-yard", "casting.cast", { "default:class": `Scene:${yard}` });
    const isStory = print("is-story", "Is Story"), notYard = print("not-yard", "Is not Yard");
    await service.saveDocument("graph", "assets/Guard.class.hasset", {
      nodes: [begin, create, call, timeline, scene, toStory, toYard, isStory, notYard],
      edges: [
        ...chain(begin, create, call, toStory), link(create, "Layer", call, "target"), link(timeline, "Timeline", toStory, "object"),
        exec(toStory, isStory, "success"), exec(isStory, toYard), link(scene, "Scene", toYard, "object"), exec(toYard, notYard, "failed"),
      ],
    }, { parentClass: "Actor" });
    await service.saveDocument("scene", MAIN_SCENE_FILE, { ...createDefaultScene(), actors: [createActor("guard", "Guard", { classId: "Guard" })] });

    const run = await runProjectScene({ project: service, document: loaded.document, scenePath: MAIN_SCENE_FILE, ticks: 5 });
    expect(run.problems).toEqual([]);
    expect(run.logs).toEqual(["Score shown", "Is Story", "Is not Yard"]);
    // Packaging refuses an asset whose required Class it cannot name (`unresolvedRequiredClasses`).
    const assets = assetsFromIndexed(service.registry!.list());
    expect(assets.filter((asset) => asset.unresolvedRequiredClasses)).toEqual([]);
    const loads = requiredGameAssets({ assets } as unknown as GameManifest, [service.guidForPath(MAIN_SCENE_FILE)!]);
    expect([loads.has(hud), loads.has(story), loads.has(yard)]).toEqual([true, true, false]);
  });

  it("opens a project holding unreadable asset files, reports each by path and reason, and leaves them as they are", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Assets.hproject");
    await installMinimalProject(storage);
    const pointer = "version https://git-lfs.github.com/spec/v1\noid sha256:4d7a\nsize 12345\n";
    await storage.writeBinary("assets/Broken.material.hasset", new TextEncoder().encode(pointer));
    // The only scene, emptied by a crash, and not in the manifest's list: opening must not scaffold a new scene over it.
    await storage.writeBinary(MAIN_SCENE_FILE, new Uint8Array());
    const manifest = JSON.parse(await storage.readText("project.json")) as Record<string, unknown>;
    await storage.writeText("project.json", JSON.stringify({ ...manifest, scenes: [] }));
    const service = new ProjectService(storage);

    const loaded = await service.loadCurrentProject();
    await service.saveUnsavedAssets();
    await service.saveProject(loaded.document, new DocumentService().buildLayouts());
    await service.remountRegistry();

    expect(service.registry!.getByPath(MAIN_CLASS_FILE)).toBeDefined();
    expect(service.registry!.getByPath("assets/Broken.material.hasset")).toBeUndefined();
    // Each once, though the catalog was scanned again.
    expect(service.sessionDiagnostics.filter((line) => line.includes("cannot be read")).sort()).toEqual([
      "assets/Broken.material.hasset is hidden: it cannot be read (this file is a Git LFS pointer; fetch LFS files). Fix or replace the file; the editor leaves it as it is.",
      `${MAIN_SCENE_FILE} is hidden: it cannot be read (the file is empty). Fix or replace the file; the editor leaves it as it is.`,
    ]);
    expect(await storage.readText("assets/Broken.material.hasset")).toBe(pointer);
    expect((await storage.readBinary(MAIN_SCENE_FILE)).byteLength).toBe(0);
  });

  it("writes a Scene navmesh extra chunk without regenerating at Play", async () => {
    const { service } = await scaffolded();
    const scene = (await service.loadDocument(
      "scene",
      MAIN_SCENE_FILE,
    )) as SerializedScene;
    const bake = new Uint8Array([11, 22, 33, 44]);
    await service.writeSceneNavmeshChunk(
      MAIN_SCENE_FILE,
      bake,
      scene as unknown as Record<string, unknown>,
    );
    expect(
      await service.readAssetChunk(MAIN_SCENE_FILE, NAVMESH_CHUNK_ID),
    ).toEqual(bake);
    const again = new Uint8Array([99]);
    await service.writeSceneNavmeshChunk(
      MAIN_SCENE_FILE,
      again,
      scene as unknown as Record<string, unknown>,
    );
    expect(
      await service.readAssetChunk(MAIN_SCENE_FILE, NAVMESH_CHUNK_ID),
    ).toEqual(again);
  });

  it("reports its own reverb and navmesh bakes of a Scene with the file's indexed mtimes before and after", async () => {
    const { storage, service } = await scaffolded();
    const scene = { ...createDefaultScene(), actors: [createActor("wall", "Wall", {
      components: [createMeshComponent("wall-mesh", "box")],
    })] };
    await service.saveDocument("scene", MAIN_SCENE_FILE, scene);
    // The open document, as the bake receives it.
    const payload = await service.loadDocument("scene", MAIN_SCENE_FILE) as unknown as Record<string, unknown>;
    const writes: OwnAssetWrite[] = [];
    service.onOwnAssetWrite((write) => writes.push(write));
    const indexedMtime = () => service.registry!.getByPath(MAIN_SCENE_FILE)!.mtime;

    const beforeReverb = indexedMtime();
    await nextMillisecond();
    await service.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, new Uint8Array([7]), payload);
    const afterReverb = indexedMtime();
    expect(await service.readAssetChunk(MAIN_SCENE_FILE, AUDIO_REVERB_CHUNK_ID)).toEqual(new Uint8Array([7]));
    expect(afterReverb).not.toBe(beforeReverb);
    expect((await storage.stat(MAIN_SCENE_FILE)).mtime).toBe(afterReverb);

    await nextMillisecond();
    await service.writeSceneNavmeshChunk(MAIN_SCENE_FILE, new Uint8Array([4, 5]), payload);
    const afterNavmesh = indexedMtime();
    expect(afterNavmesh).not.toBe(afterReverb);
    expect((await storage.stat(MAIN_SCENE_FILE)).mtime).toBe(afterNavmesh);

    expect(writes).toEqual([
      { path: MAIN_SCENE_FILE, previousMtime: beforeReverb, mtime: afterReverb },
      { path: MAIN_SCENE_FILE, previousMtime: afterReverb, mtime: afterNavmesh },
    ]);

    // A bake that leaves the file as it is writes nothing and reports nothing.
    await service.writeSceneNavmeshChunk(MAIN_SCENE_FILE, new Uint8Array([4, 5]), payload);
    expect(writes).toHaveLength(2);
    expect(indexedMtime()).toBe(afterNavmesh);
  });

  it("offers no Reload From Disk for its own bakes of an open clean Scene, yet still for a change outside the editor before a bake", async () => {
    const { storage, service } = await scaffolded();
    const scene = { ...createDefaultScene(), actors: [createActor("wall", "Wall", {
      components: [createMeshComponent("wall-mesh", "box")],
    })] };
    await service.saveDocument("scene", MAIN_SCENE_FILE, scene);
    const payload = await service.loadDocument("scene", MAIN_SCENE_FILE) as unknown as Record<string, unknown>;
    // The editor's snapshot after that save, kept current with its own writes, as `useExternalChanges` keeps it.
    const snapshot = { assets: snapshotIndexedMtimes(service.registry!.list()) };
    service.onOwnAssetWrite((write) => applyOwnAssetWrite(snapshot.assets, write));
    const openDocs = [{ path: MAIN_SCENE_FILE, dirty: false }];
    /** What returning to the app does (`runForegroundRescan`): remount, classify, take the scan as the snapshot. */
    const rescan = async () => {
      await service.remountRegistry();
      const nextAssets = snapshotIndexedMtimes(service.registry!.list());
      const result = classifyExternalChanges({
        previousAssets: snapshot.assets,
        nextAssets,
        previousProjectJsonMtime: null,
        nextProjectJsonMtime: null,
        openDocs,
      });
      snapshot.assets = nextAssets;
      return result;
    };

    await nextMillisecond();
    await service.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, new Uint8Array([7]), payload);
    await nextMillisecond();
    await service.writeSceneNavmeshChunk(MAIN_SCENE_FILE, new Uint8Array([4, 5]), payload);
    expect(await rescan()).toEqual({ kind: "none", changedPaths: [], dirtyChangedPaths: [], cleanChangedPaths: [] });

    // Another app rewrites the Scene; no rescan runs before the next bake rewrites it again.
    await nextMillisecond();
    await storage.writeBinary(MAIN_SCENE_FILE, await storage.readBinary(MAIN_SCENE_FILE));
    await nextMillisecond();
    await service.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, new Uint8Array([8]), payload);
    expect(await service.readAssetChunk(MAIN_SCENE_FILE, AUDIO_REVERB_CHUNK_ID)).toEqual(new Uint8Array([8]));
    expect(await rescan()).toEqual({
      kind: "reload-clean", changedPaths: [MAIN_SCENE_FILE], dirtyChangedPaths: [], cleanChangedPaths: [MAIN_SCENE_FILE],
    });
  });

  it("keeps the header's Timeline Clip index when a navmesh is baked", async () => {
    const { service } = await scaffolded();
    const scene = (await service.loadDocument("scene", MAIN_SCENE_FILE)) as SerializedScene;
    const withClip = { ...scene, timelineClips: [{ ...createTimelineClip("intro", "Intro"), timelineAsset: "story" }] };
    await service.saveDocument("scene", MAIN_SCENE_FILE, withClip);
    await service.writeSceneNavmeshChunk(MAIN_SCENE_FILE, new Uint8Array([1]), withClip as unknown as Record<string, unknown>);
    await service.registry!.reindexPath(MAIN_SCENE_FILE);
    expect(service.registry!.getByPath(MAIN_SCENE_FILE)!.header.payload[TIMELINE_CLIPS_META]).toEqual([
      expect.objectContaining({ id: "intro", name: "Intro", timelineAsset: "story" }),
    ]);
  });

  it("keeps a Scene navmesh extra chunk when saveDocument rewrites the JSON body", async () => {
    const { service } = await scaffolded();
    const scene = (await service.loadDocument(
      "scene",
      MAIN_SCENE_FILE,
    )) as SerializedScene;
    const bake = new Uint8Array(70 * 1024).fill(7);
    await service.writeSceneNavmeshChunk(
      MAIN_SCENE_FILE,
      bake,
      scene as unknown as Record<string, unknown>,
    );
    await service.saveDocument("scene", MAIN_SCENE_FILE, {
      ...scene,
      name: "AfterSave",
    });
    expect(
      await service.readAssetChunk(MAIN_SCENE_FILE, NAVMESH_CHUNK_ID),
    ).toEqual(bake);
    expect(
      (
        (await service.loadDocument(
          "scene",
          MAIN_SCENE_FILE,
        )) as SerializedScene
      ).name,
    ).toBe("AfterSave");
  });

  it("stages reverb for dirty geometry until that Scene is saved", async () => {
    const { storage, service } = await scaffolded();
    const savedScene = { ...createDefaultScene(), actors: [createActor("wall", "Wall", {
      components: [createMeshComponent("wall-mesh", "box")],
    })] };
    await service.saveDocument("scene", MAIN_SCENE_FILE, savedScene);
    const savedBytes = await storage.readBinary(MAIN_SCENE_FILE);
    const dirtyScene = structuredClone(savedScene);
    dirtyScene.name = "Unsaved rename";
    dirtyScene.actors[0]!.transform.position[0] = 50;
    const reverb = new Uint8Array([9, 8, 7]);
    await service.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, reverb, dirtyScene as unknown as Record<string, unknown>);
    // Closing/discarding this tab can leave no authored or derived disk changes.
    expect(await storage.readBinary(MAIN_SCENE_FILE)).toEqual(savedBytes);
    await service.saveDocument("scene", MAIN_SCENE_FILE, dirtyScene);
    const decoded = await decodeHasset(await storage.readBinary(MAIN_SCENE_FILE));
    expect(decoded.chunks.get(AUDIO_REVERB_CHUNK_ID)).toEqual(reverb);
    expect((await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene).actors[0]!.transform.position[0]).toBe(50);
  });

  it("serializes reverb with Save and preserves the latest saved Scene and its other chunks", async () => {
    const { storage, service } = await scaffolded();
    const scene = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    await service.writeSceneNavmeshChunk(MAIN_SCENE_FILE, new Uint8Array([4, 5]), scene as unknown as Record<string, unknown>);
    let finishWrite!: () => void;
    let startedWrite!: () => void;
    const started = new Promise<void>((resolve) => { startedWrite = resolve; });
    const gate = new Promise<void>((resolve) => { finishWrite = resolve; });
    const write = storage.writeBinary.bind(storage);
    const writes = vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      if (path === MAIN_SCENE_FILE && writes.mock.calls.length === 1) {
        startedWrite();
        await gate;
      }
      return write(path, bytes);
    });
    const save = service.saveDocument("scene", MAIN_SCENE_FILE, { ...scene, name: "Explicitly saved" });
    await started;
    const bake = service.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, new Uint8Array([7, 8]), {
      ...scene, name: "Still unsaved",
    });
    finishWrite();
    await Promise.all([save, bake]);
    writes.mockRestore();
    const bytes = await storage.readBinary(MAIN_SCENE_FILE);
    expect((await decodeAssetDocument(bytes)).payload.name).toBe("Explicitly saved");
    const decoded = await decodeHasset(bytes);
    expect(decoded.chunks.get(NAVMESH_CHUNK_ID)).toEqual(new Uint8Array([4, 5]));
    expect(decoded.chunks.get(AUDIO_REVERB_CHUNK_ID)).toEqual(new Uint8Array([7, 8]));
  });

  it("drops an older reverb chunk when a saved edit outpaces the matching bake", async () => {
    const { service } = await scaffolded();
    const scene = { ...createDefaultScene(), actors: [createActor("wall", "Wall", {
      components: [createMeshComponent("wall-mesh", "box")],
    })] };
    await service.saveDocument("scene", MAIN_SCENE_FILE, scene);
    await service.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, new Uint8Array([7]), scene as unknown as Record<string, unknown>);
    const lateEdit = structuredClone(scene);
    lateEdit.actors[0]!.transform.position[0] = 12;
    await service.saveDocument("scene", MAIN_SCENE_FILE, lateEdit);
    expect(await service.readAssetChunk(MAIN_SCENE_FILE, AUDIO_REVERB_CHUNK_ID)).toBeNull();
  });

  it("bakes the persisted Scene for export after staging unsaved geometry", async () => {
    const { storage, service } = await scaffolded();
    const scene = { ...createDefaultScene(), actors: [createActor("wall", "Wall", {
      components: [createMeshComponent("wall-mesh", "box")],
    })] };
    await service.saveDocument("scene", MAIN_SCENE_FILE, scene);
    let baked = 0;
    const controller = createAudioReverbBakeController({
      bake: async () => new Uint8Array([++baked]),
      write: (entry) => service.writeSceneAudioReverbChunk(entry.path, entry.bytes, entry.payload),
    });
    const dirty = structuredClone(scene);
    dirty.actors[0]!.transform.position[0] = 50;
    await controller.flush(MAIN_SCENE_FILE, dirty as unknown as Record<string, unknown>);
    const persisted = await collectAudioReverbFlushScenes({
      paths: [MAIN_SCENE_FILE], load: (path) => service.loadDocument("scene", path),
    });
    await controller.flushAll(persisted.scenes);
    const saved = await decodeAssetDocument(await storage.readBinary(MAIN_SCENE_FILE));
    expect((saved.payload as unknown as SerializedScene).actors[0]!.transform.position[0]).toBe(0);
    expect(await service.readAssetChunk(MAIN_SCENE_FILE, AUDIO_REVERB_CHUNK_ID)).toEqual(new Uint8Array([2]));
    controller.dispose();
  });

  it("keeps an opened Scene's in-memory reverb for its geometry without writing the file, and writes it with the Scene's next Save", async () => {
    const { service, storage } = await scaffolded();
    const scene = { ...createDefaultScene(), actors: [createActor("wall", "Wall", {
      components: [createMeshComponent("wall-mesh", "box")],
    })] };
    await service.saveDocument("scene", MAIN_SCENE_FILE, scene);
    const before = await storage.readBinary(MAIN_SCENE_FILE);
    const guid = service.guidForPath(MAIN_SCENE_FILE)!;
    // Baked for the Scene as its tab opened it.
    const opened = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    service.stageSceneAudioReverb(MAIN_SCENE_FILE, new Uint8Array([5]), opened as unknown as Record<string, unknown>);
    expect(await storage.readBinary(MAIN_SCENE_FILE)).toEqual(before);
    expect(await service.readAssetChunk(MAIN_SCENE_FILE, AUDIO_REVERB_CHUNK_ID)).toBeNull();
    // Play asks with the payload storage holds; another geometry has none.
    const stored = (await decodeAssetDocument(await storage.readBinary(MAIN_SCENE_FILE))).payload as Record<string, unknown>;
    expect(service.stagedSceneAudioReverb(guid, stored)).toEqual(new Uint8Array([5]));
    const moved = structuredClone(scene);
    moved.actors[0]!.transform.position[0] = 40;
    expect(service.stagedSceneAudioReverb(guid, moved as unknown as Record<string, unknown>)).toBeNull();
    await service.saveDocument("scene", MAIN_SCENE_FILE, structuredClone(opened));
    expect(await service.readAssetChunk(MAIN_SCENE_FILE, AUDIO_REVERB_CHUNK_ID)).toEqual(new Uint8Array([5]));
  });

  it("saves the reverb baked for the saved geometry when export bakes the older saved Scene before Save writes it", async () => {
    const { service } = await scaffolded();
    const scene = { ...createDefaultScene(), actors: [createActor("wall", "Wall", {
      components: [createMeshComponent("wall-mesh", "box")],
    })] };
    await service.saveDocument("scene", MAIN_SCENE_FILE, scene);
    const bakes: Array<(bytes: Uint8Array) => void> = [];
    // Wired as AudioReverbBakeProvider wires Save's and export's flushes.
    const controller = createAudioReverbBakeController({
      bake: () => new Promise((resolve) => { bakes.push(resolve); }),
      write: async () => { throw new Error("bakes write through withWrite"); },
      withWrite: (work) => service.withSceneWrite((writer) =>
        work((entry) => writer.writeSceneAudioReverbChunk(entry.path, entry.bytes, entry.payload))),
    });
    const edited = structuredClone(scene);
    edited.actors[0]!.transform.position[0] = 50;
    // Save flushes the edited Scene it is about to write.
    const saveFlush = controller.flush(MAIN_SCENE_FILE, edited as unknown as Record<string, unknown>,
      (entry) => service.writeSceneAudioReverbChunk(entry.path, entry.bytes, entry.payload));
    await vi.waitFor(() => expect(bakes).toHaveLength(1));
    // Export flushes the Scene still saved on disk; its bake waits for Save's.
    const persisted = await collectAudioReverbFlushScenes({
      paths: [MAIN_SCENE_FILE], load: (path) => service.loadDocument("scene", path),
    });
    const exportFlush = controller.flushAll(persisted.scenes);
    bakes[0]!(new Uint8Array([1]));
    await saveFlush;
    await vi.waitFor(() => expect(bakes).toHaveLength(2));
    bakes[1]!(new Uint8Array([2]));
    expect((await exportFlush).size).toBe(0);
    // Export's write for the older geometry lands before Save writes the edit.
    expect(await service.readAssetChunk(MAIN_SCENE_FILE, AUDIO_REVERB_CHUNK_ID)).toEqual(new Uint8Array([2]));
    await service.saveDocument("scene", MAIN_SCENE_FILE, edited);
    expect(await service.readAssetChunk(MAIN_SCENE_FILE, AUDIO_REVERB_CHUNK_ID)).toEqual(new Uint8Array([1]));
    controller.dispose();
  });

  it("packs a Scene's JSON, navmesh and reverb from one saved version when a Save lands between export's reads", async () => {
    const { service } = await scaffolded();
    const scene = { ...createDefaultScene(), actors: [createActor("wall", "Wall", {
      components: [createMeshComponent("wall-mesh", "box")],
    })] };
    await service.saveDocument("scene", MAIN_SCENE_FILE, scene);
    await service.writeSceneNavmeshChunk(MAIN_SCENE_FILE, new Uint8Array([10]), scene as unknown as Record<string, unknown>);
    await service.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, new Uint8Array([1]), scene as unknown as Record<string, unknown>);
    const edited = structuredClone(scene);
    edited.actors[0]!.transform.position[0] = 50;
    const registry = service.registry!;
    // Snapshot loads read every chunk against the locator they resolved once.
    const readLocatedChunk = registry.readLocatedChunk.bind(registry);
    let saved = false;
    vi.spyOn(registry, "readLocatedChunk").mockImplementation(async (guid, chunkId, ...rest) => {
      if (!saved && (chunkId === NAVMESH_CHUNK_ID || chunkId === AUDIO_REVERB_CHUNK_ID)) {
        saved = true;
        // Save writes the edited geometry with its reverb and navmesh once
        // export has read the Scene JSON, before it reads the derived chunks.
        await service.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, new Uint8Array([2]), edited as unknown as Record<string, unknown>);
        await service.writeSceneNavmeshChunk(MAIN_SCENE_FILE, new Uint8Array([20]), edited as unknown as Record<string, unknown>);
      }
      return readLocatedChunk(guid, chunkId, ...rest);
    });
    const loaded = await loadExportDocuments({
      assets: registry.list().filter((asset) => asset.header.type === "Scene"),
      loadDocument: (_kind, path) => service.loadDocument("scene", path),
      loadDocumentWithChunks: (_kind, path, chunkIds) => service.loadDocumentWithChunks("scene", path, chunkIds),
      readAssetChunk: (path, chunkId) => service.readAssetChunk(path, chunkId),
    });
    expect(saved).toBe(true);
    const guid = service.guidForPath(MAIN_SCENE_FILE)!;
    expect({
      position: loaded.sceneByGuid(guid)!.actors[0]!.transform.position[0],
      navmesh: loaded.navmeshByGuid(guid),
      reverb: loaded.audioReverbByGuid(guid),
    }).toEqual({ position: 50, navmesh: new Uint8Array([20]), reverb: new Uint8Array([2]) });
  });

  /** Export's loaders for the asset at `path`, wired as `exportGameArtifact` wires them. */
  const exportLoaders = (service: ProjectService, path: string) => ({
    // The listing export starts from, before any Save lands.
    assets: service.registry!.list().filter((asset) => asset.path === path),
    loadDocument: (kind: string, path: string) =>
      service.loadDocument(kind as Parameters<ProjectService["loadDocument"]>[0], path),
    loadDocumentWithChunks: (kind: string, path: string, chunks: Parameters<ProjectService["loadDocumentWithChunks"]>[2]) =>
      service.loadDocumentWithChunks(kind as Parameters<ProjectService["loadDocumentWithChunks"]>[0], path, chunks),
    readAssetChunk: (path: string, chunkId: string) => service.readAssetChunk(path, chunkId),
  });

  /** Lands `save` once, just before the first read of a chunk `matches` selects. */
  function saveBeforeChunkRead(service: ProjectService, matches: (chunkId: string) => boolean, save: () => Promise<void>) {
    const registry = service.registry!;
    let saved = false;
    // Single chunk reads resolve their own locator; snapshot loads read against one.
    for (const method of ["readChunk", "readLocatedChunk"] as const) {
      const read = registry[method].bind(registry) as (...args: unknown[]) => Promise<Uint8Array>;
      vi.spyOn(registry, method).mockImplementation((async (guid: string, chunkId: string, ...rest: unknown[]) => {
        if (!saved && matches(chunkId)) {
          saved = true;
          await save();
        }
        return read(guid, chunkId, ...rest);
      }) as never);
    }
    return () => saved;
  }

  it("packs an Audio's settings and clips from one saved version when a Save lands between export's reads", async () => {
    const { storage, service } = await scaffolded();
    const path = "assets/Jump.hasset";
    await storage.writeBinary(path, await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "jump", type: "Audio", name: "Jump", engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null,
        payload: { volume: 0.25, clips: [{ chunkId: "source", name: "Old", weight: 1 }] },
      },
      chunks: [{ id: "source", kind: "audio", mime: "audio/wav", data: new Uint8Array([1, 1]) }],
    }));
    expect(await service.registry!.reindexPath(path)).not.toBeNull();
    // Replacing the clip saves its bytes and settings together.
    const saved = saveBeforeChunkRead(service, (chunkId) => chunkId === "source", () =>
      service.writeAudioClipChunk(path, "source", new Uint8Array([2, 2]), "audio/wav",
        { volume: 0.75, clips: [{ chunkId: "source", name: "New", weight: 1 }] }));
    const loaded = await loadExportDocuments(exportLoaders(service, path));
    expect(saved()).toBe(true);
    const packed = decodePackedAudioAsset(loaded.bytesByGuid("jump")!)!;
    expect({ volume: packed.payload.volume, clip: packed.payload.clips[0]!.name, sources: packed.sources })
      .toEqual({ volume: 0.75, clip: "New", sources: [new Uint8Array([2, 2])] });
  });

  it("packs a Texture's variant, settings and area emission from one saved version when a Save lands between export's reads", async () => {
    const { storage, service } = await scaffolded();
    const path = "assets/Lamp.hasset";
    const version = async (edge: number, ktx2ChunkId: string, emission: number) => {
      const pixels = pngHeader(edge, edge);
      const sourceHash = await sha256Hex(pixels);
      return encodeHasset({
        header: {
          dependencyMetadataVersion: 1, requiredDependencies: [],
          guid: "lamp", type: "Texture", name: "Lamp", engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null,
          payload: { usage: "albedo", compressionState: "compressed", ktx2ChunkId, width: edge, height: edge },
        },
        chunks: [
          { id: "pixels", kind: "pixels", mime: "image/png", data: pixels },
          { id: ktx2ChunkId, kind: "ktx2", mime: "image/ktx2", data: ktx2Header(edge, edge) },
          { id: areaEmissionChunkId(sourceHash), kind: AREA_EMISSION_CHUNK_KIND, mime: "application/x-haptic-area-emission",
            data: await encodeAreaEmission(new Uint8Array(AREA_EMISSION_EDGE ** 2 * 4).fill(emission), sourceHash) },
        ],
      });
    };
    await storage.writeBinary(path, await version(4, "ktx2:four", 10));
    expect(await service.registry!.reindexPath(path)).not.toBeNull();
    // A re-import replaces the source, its encode and its prepared emission.
    const reimported = await version(8, "ktx2:eight", 20);
    const saved = saveBeforeChunkRead(service, (chunkId) => chunkId !== "document", async () => {
      await storage.writeBinary(path, reimported);
      await service.registry!.reindexPath(path);
    });
    const loaded = await loadExportDocuments(exportLoaders(service, path));
    expect(saved()).toBe(true);
    const emission = await decodeAreaEmission(loaded.areaEmissionBytesByGuid("lamp")!);
    expect({
      payload: loaded.payloadByGuid("lamp"),
      bytes: loaded.bytesByGuid("lamp"),
      emission: emission.rgba[0],
    }).toEqual({
      payload: expect.objectContaining({ ktx2ChunkId: "ktx2:eight", width: 8, height: 8 }),
      bytes: ktx2Header(8, 8),
      emission: 20,
    });
  });

  it.each([
    ["writes are locked", "Read-only during Simulation Play"],
    ["the write fails", "disk full"],
  ] as const)("fails export only on a Scene whose changed reverb could not be saved because %s", async (cause, reason) => {
    const { storage, service } = await scaffolded();
    const scene = createDefaultScene();
    const unchanged = "assets/Unchanged.scene.hasset";
    await service.saveDocument("scene", MAIN_SCENE_FILE, scene);
    await service.saveDocument("scene", unchanged, scene);
    // Main holds an earlier result; Unchanged already holds the one the bake produces.
    await service.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, new Uint8Array([1]), scene as unknown as Record<string, unknown>);
    await service.writeSceneAudioReverbChunk(unchanged, new Uint8Array([2]), scene as unknown as Record<string, unknown>);
    // Wired as AudioReverbBakeProvider wires export's flush.
    const controller = createAudioReverbBakeController({
      bake: async () => new Uint8Array([2]),
      write: async () => { throw new Error("export flushes through withWrite"); },
      withWrite: (work) => service.withSceneWrite((writer) =>
        work((entry) => writer.writeSceneAudioReverbChunk(entry.path, entry.bytes, entry.payload))),
    });
    if (cause === "writes are locked") service.lockAuthoringWrites(reason);
    else vi.spyOn(storage, "writeBinary").mockRejectedValue(new Error(reason));
    const collected = await collectAudioReverbFlushScenes({
      paths: [MAIN_SCENE_FILE, unchanged], load: (path) => service.loadDocument("scene", path),
    });
    const unsaved = await controller.flushAll(collected.scenes);
    const loaded = await loadExportDocuments({
      assets: service.registry!.list().filter((asset) => asset.header.type === "Scene"),
      loadDocument: (_kind, path) => service.loadDocument("scene", path),
      loadDocumentWithChunks: (_kind, path, chunkIds) => service.loadDocumentWithChunks("scene", path, chunkIds),
      readAssetChunk: (path, chunkId) => service.readAssetChunk(path, chunkId),
      audioReverbBakeFailures: unsaved,
    });
    expect(() => loaded.audioReverbByGuid(service.guidForPath(MAIN_SCENE_FILE)!)).toThrow(reason);
    expect(loaded.audioReverbByGuid(service.guidForPath(unchanged)!)).toEqual(new Uint8Array([2]));
    controller.dispose();
  });

  it.each(["bakes it itself", "joins a background bake of it"] as const)(
    "packs the reverb of the Scene export flushed when a geometry edit starts a background bake while export %s",
    async (start) => {
      const { service } = await scaffolded();
      await service.saveDocument("scene", MAIN_SCENE_FILE, { ...createDefaultScene(), actors: [createActor("wall", "Wall", {
        components: [createMeshComponent("wall-mesh", "box")],
      })] });
      const scene = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
      // The saved chunk is an earlier result for this geometry.
      await service.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, new Uint8Array([1]), scene as unknown as Record<string, unknown>);
      const bakes: Array<(bytes: Uint8Array) => void> = [];
      // Wired as AudioReverbBakeProvider wires background and export bakes.
      const controller = createAudioReverbBakeController({
        debounceMs: 0,
        bake: () => new Promise((resolve) => { bakes.push(resolve); }),
        write: async () => { throw new Error("bakes write through withWrite"); },
        withWrite: (work) => service.withSceneWrite((writer) =>
          work((entry) => writer.writeSceneAudioReverbChunk(entry.path, entry.bytes, entry.payload))),
      });
      const debounced = () => new Promise((resolve) => setTimeout(resolve, 0));
      if (start === "joins a background bake of it") {
        controller.schedule(MAIN_SCENE_FILE, structuredClone(scene) as unknown as Record<string, unknown>);
        await debounced();
      }
      const collected = await collectAudioReverbFlushScenes({
        paths: [MAIN_SCENE_FILE], load: (path) => service.loadDocument("scene", path),
      });
      const flushed = controller.flushAll(collected.scenes);
      await vi.waitFor(() => expect(bakes).toHaveLength(1));
      // The user moves the wall in the open tab while export's bake runs.
      const edited = structuredClone(scene);
      edited.actors[0]!.transform.position[0] = 30;
      controller.schedule(MAIN_SCENE_FILE, edited as unknown as Record<string, unknown>);
      await debounced();
      bakes[0]!(new Uint8Array([2]));
      expect((await flushed).size).toBe(0);
      const loaded = await loadExportDocuments({
        assets: service.registry!.list().filter((asset) => asset.header.type === "Scene"),
        loadDocument: (_kind, path) => service.loadDocument("scene", path),
        loadDocumentWithChunks: (_kind, path, chunkIds) => service.loadDocumentWithChunks("scene", path, chunkIds),
        readAssetChunk: (path, chunkId) => service.readAssetChunk(path, chunkId),
        audioReverbBakeFailures: new Map(await flushed),
      });
      expect(loaded.audioReverbByGuid(service.guidForPath(MAIN_SCENE_FILE)!)).toEqual(new Uint8Array([2]));
      // The edit's bake still runs once export's flush has settled.
      await vi.waitFor(() => expect(bakes).toHaveLength(2));
      controller.dispose();
    },
  );

  it.each([
    ["stored in an unsupported format", AssetFormatVersionError],
    ["that is corrupt", Error],
  ] as const)("reports a Scene %s to export instead of baking it", async (state, failure) => {
    const { storage, service } = await scaffolded();
    const scene = createDefaultScene();
    await service.saveDocument("scene", MAIN_SCENE_FILE, scene);
    const unreadable = "assets/Unreadable.scene.hasset";
    await storage.writeBinary(unreadable, state === "that is corrupt" ? new Uint8Array([1, 2, 3]) : await encodeAssetDocument({
      guid: "00000000-0000-4000-8000-0000000000aa", type: "Scene", name: "Unreadable",
      version: SCENE_SCHEMA_VERSION - 1, payload: scene as unknown as Record<string, unknown>,
    }));
    // Export fails on the unreadable Scene only if the game reaches it (loadExportDocuments).
    const collected = await collectAudioReverbFlushScenes({
      paths: [unreadable, MAIN_SCENE_FILE], load: (path) => service.loadDocument("scene", path),
    });
    expect(collected.scenes.map((entry) => entry.path)).toEqual([MAIN_SCENE_FILE]);
    expect([...collected.unreadable.keys()]).toEqual([unreadable]);
    expect(collected.unreadable.get(unreadable)).toBeInstanceOf(failure);
  });

  it.each([false, true])("reconciles reverb when manual nav bake saves changed geometry (staged=%s)", async (staged) => {
    const { service } = await scaffolded();
    const scene = { ...createDefaultScene(), actors: [createActor("wall", "Wall", {
      components: [createMeshComponent("wall-mesh", "box")],
    })] };
    await service.saveDocument("scene", MAIN_SCENE_FILE, scene);
    let baked = 0;
    const controller = createAudioReverbBakeController({
      bake: async () => new Uint8Array([++baked]),
      write: (entry) => service.writeSceneAudioReverbChunk(entry.path, entry.bytes, entry.payload),
    });
    await controller.flush(MAIN_SCENE_FILE, scene as unknown as Record<string, unknown>);
    const next = structuredClone(scene);
    next.actors[0]!.transform.position[0] = 20;
    if (staged) await controller.flush(MAIN_SCENE_FILE, next as unknown as Record<string, unknown>);
    await service.writeSceneNavmeshChunk(MAIN_SCENE_FILE, new Uint8Array([9]), next as unknown as Record<string, unknown>);
    expect(await service.readAssetChunk(MAIN_SCENE_FILE, AUDIO_REVERB_CHUNK_ID)).toEqual(staged ? new Uint8Array([2]) : null);
    // Export either joins its completed bake or bakes the now-saved geometry.
    await controller.flushAll((await collectAudioReverbFlushScenes({
      paths: [MAIN_SCENE_FILE], load: (path) => service.loadDocument("scene", path),
    })).scenes);
    expect(await service.readAssetChunk(MAIN_SCENE_FILE, AUDIO_REVERB_CHUNK_ID)).toEqual(new Uint8Array([2]));
    expect(await service.readAssetChunk(MAIN_SCENE_FILE, NAVMESH_CHUNK_ID)).toEqual(new Uint8Array([9]));
    controller.dispose();
  });

  it.each(["save", "navmesh", "reverb"] as const)("follows a queued rename before a %s write without recreating the old file", async (kind) => {
    const { storage, service } = await scaffolded();
    const path = "assets/Queued.scene.hasset";
    const scene = createDefaultScene();
    await service.saveDocument("scene", path, scene);
    const guid = service.guidForPath(path)!;
    const rename = service.registry!.renameAsset(guid, "Renamed");
    const payload = scene as unknown as Record<string, unknown>;
    const write = kind === "save" ? service.saveDocument("scene", path, scene)
      : kind === "navmesh" ? service.writeSceneNavmeshChunk(path, new Uint8Array([5]), payload)
        : service.writeSceneAudioReverbChunk(path, new Uint8Array([7]), payload);
    const [renamed] = await Promise.all([rename, write]);
    expect(await storage.exists(path)).toBe(false);
    expect(service.registry!.getByGuid(guid)?.path).toBe(renamed.path);
    expect((await decodeAssetDocument(await storage.readBinary(renamed.path))).guid).toBe(guid);
    if (kind !== "save") expect(await service.readAssetChunk(renamed.path, kind === "navmesh" ? NAVMESH_CHUNK_ID : AUDIO_REVERB_CHUNK_ID)).not.toBeNull();
  });

  it("does not recreate an asset deleted ahead of a queued Save", async () => {
    const { storage, service } = await scaffolded();
    const path = "assets/Deleted.scene.hasset";
    const scene = createDefaultScene();
    await service.saveDocument("scene", path, scene);
    const deletion = service.registry!.deleteAsset(service.guidForPath(path)!);
    const save = service.saveDocument("scene", path, scene);
    await expect(save).rejects.toThrow(/closed or deleted/);
    await deletion;
    expect(await storage.exists(path)).toBe(false);
  });

  it.each(["rename", "delete"] as const)("creates a fresh GUID when a path is reused after %s", async (operation) => {
    const { service } = await scaffolded();
    const path = "assets/Reusable.class.hasset";
    await service.saveDocument("graph", path, { nodes: [], edges: [] });
    await service.loadDocument("graph", path); // Populate the pre-registry path cache.
    const previousGuid = service.guidForPath(path)!;
    const moved = operation === "rename" ? await service.registry!.renameAsset(previousGuid, "Moved") : null;
    if (operation === "delete") await service.registry!.deleteAsset(previousGuid);
    expect(service.guidForPath(path)).toBeNull();
    await service.saveDocument("graph", path, { nodes: [], edges: [] });
    const newGuid = service.guidForPath(path);
    expect(newGuid).not.toBeNull();
    expect(newGuid).not.toBe(previousGuid);
    if (moved) expect(service.registry!.getByGuid(previousGuid)?.path).toBe(moved.path);
    else expect(service.registry!.getByGuid(previousGuid)).toBeUndefined();
  });

  it("uses reindexed on-disk identity instead of a previously loaded path GUID", async () => {
    const { service, storage } = await scaffolded();
    const path = "assets/Replaced.class.hasset";
    await service.saveDocument("graph", path, { nodes: [], edges: [] });
    await service.loadDocument("graph", path);
    const replacement = await decodeAssetDocument(await storage.readBinary(path));
    replacement.guid = "replaced-guid";
    await storage.writeBinary(path, await encodeAssetDocument(replacement));
    await service.registry!.reindexPath(path);
    expect(service.guidForPath(path)).toBe("replaced-guid");
    await service.saveDocument("graph", path, { nodes: [], edges: [], properties: { edited: true } });
    expect((await decodeAssetDocument(await storage.readBinary(path))).guid).toBe("replaced-guid");
  });

  it("writes a Scene audioReverb extra chunk and keeps navmesh", async () => {
    const { service } = await scaffolded();
    const scene = (await service.loadDocument(
      "scene",
      MAIN_SCENE_FILE,
    )) as SerializedScene;
    await service.writeSceneNavmeshChunk(
      MAIN_SCENE_FILE,
      new Uint8Array([1, 2]),
      scene as unknown as Record<string, unknown>,
    );
    const field = new Uint8Array([9, 8, 7]);
    await service.writeSceneAudioReverbChunk(
      MAIN_SCENE_FILE,
      field,
      scene as unknown as Record<string, unknown>,
    );
    expect(
      await service.readAssetChunk(MAIN_SCENE_FILE, AUDIO_REVERB_CHUNK_ID),
    ).toEqual(field);
    expect(
      await service.readAssetChunk(MAIN_SCENE_FILE, NAVMESH_CHUNK_ID),
    ).toEqual(new Uint8Array([1, 2]));
  });

  it("indexes FunctionLibrary function members on the Class header", async () => {
    const { storage, service } = await scaffolded();
    const path = "assets/MathLib.class.hasset";
    await storage.writeBinary(
      path,
      await encodeAssetDocument(
        {
          type: "Class",
          name: "MathLib",
          guid: "math-lib-guid",
          version: 1,
          payload: { nodes: [], edges: [], members: [] },
        },
        { parentClass: "FunctionLibrary" },
      ),
    );
    await service.remountRegistry();
    await service.saveDocument("graph", path, {
      nodes: [],
      edges: [],
      members: [
        {
          id: "fn-1",
          kind: "function",
          name: "Add",
          pins: [
            { name: "exec", typeId: "exec", direction: "in" },
            { name: "a", typeId: "float", direction: "in" },
            { name: "then", typeId: "exec", direction: "out" },
          ],
        },
        { id: "var-1", kind: "variable", name: "X", typeId: "float" },
      ],
    });
    const header = readAssetDocumentHeader(await storage.readBinary(path));
    expect(header.payload.functions).toEqual([
      {
        id: "fn-1",
        name: "Add",
        pins: [
          { name: "exec", typeId: "exec", direction: "in" },
          { name: "a", typeId: "float", direction: "in" },
          { name: "then", typeId: "exec", direction: "out" },
        ],
      },
    ]);
    expect(header.payload.variables).toEqual([
      { id: "var-1", name: "X", typeId: "float" },
    ]);
    expect(header.payload.events).toEqual([]);
  });

  it("indexes Actor Class members including typeClassId on the header", async () => {
    const { storage, service } = await scaffolded();
    await service.saveDocument("graph", MAIN_CLASS_FILE, {
      nodes: [],
      edges: [],
      members: [
        {
          id: "fn-1",
          kind: "function",
          name: "Jump",
          pins: [
            {
              name: "pawn",
              typeId: "object",
              direction: "in",
              typeClassId: "Pawn",
            },
          ],
        },
        {
          id: "var-1",
          kind: "variable",
          name: "Target",
          typeId: "object",
          typeClassId: "Hero",
        },
        {
          id: "ev-1",
          kind: "event",
          name: "On Hit",
          pins: [
            {
              name: "other",
              typeId: "object",
              direction: "out",
              typeClassId: "Actor",
            },
          ],
        },
      ],
    });
    const header = readAssetDocumentHeader(
      await storage.readBinary(MAIN_CLASS_FILE),
    );
    expect(header.payload.functions).toEqual([
      {
        id: "fn-1",
        name: "Jump",
        pins: [
          {
            name: "pawn",
            typeId: "object",
            direction: "in",
            typeClassId: "Pawn",
          },
        ],
      },
    ]);
    expect(header.payload.variables).toEqual([
      {
        id: "var-1",
        name: "Target",
        typeId: "object",
        typeClassId: "Hero",
      },
    ]);
    expect(header.payload.events).toEqual([
      {
        id: "ev-1",
        name: "On Hit",
        pins: [
          {
            name: "other",
            typeId: "object",
            direction: "out",
            typeClassId: "Actor",
          },
        ],
      },
    ]);
  });

  /** An imported Audio asset with one `source` clip, indexed by the registry. */
  async function audioAsset(service: ProjectService, storage: MemoryStorageAdapter, path: string, source: Uint8Array) {
    await storage.writeBinary(
      path,
      await encodeHasset({
        header: {
          dependencyMetadataVersion: 1, requiredDependencies: [],
          guid: "audio-guid",
          type: "Audio",
          name: "Jump",
          engineVersion: "0.0.0",
          version: 1,
          mode: "thin",
          dependencies: [],
          parentClass: null,
          payload: {},
        },
        chunks: [
          { id: "source", kind: "audio", mime: "audio/wav", data: source },
        ],
      }),
    );
    await service.remountRegistry();
  }

  it("writes extra Audio clip chunks and refuses to delete source", async () => {
    const { storage, service } = await scaffolded();
    const path = "assets/Jump.hasset";
    const source = new Uint8Array([1, 2, 3, 4]);
    await audioAsset(service, storage, path, source);
    const extra = new Uint8Array([9, 8, 7]);
    await service.writeAudioClipChunk(path, "source:2", extra, "audio/ogg", {
      clips: [
        { chunkId: "source", weight: 1 },
        { chunkId: "source:2", weight: 1 },
      ],
    });
    expect(await service.readAssetChunk(path, "source")).toEqual(source);
    expect(await service.readAssetChunk(path, "source:2")).toEqual(extra);
    await service.removeAudioClipChunk(path, "source", {
      clips: [{ chunkId: "source", weight: 1 }],
    });
    expect(await service.readAssetChunk(path, "source")).toEqual(source);
    await service.removeAudioClipChunk(path, "source:2", {
      clips: [{ chunkId: "source", weight: 1 }],
    });
    expect(await service.readAssetChunk(path, "source:2")).toBeNull();
    expect(await service.readAssetChunk(path, "source")).toEqual(source);
  });

  it("follows a queued rename before an Audio clip write without recreating the old file", async () => {
    const { storage, service } = await scaffolded();
    const path = "assets/Jump.hasset";
    await audioAsset(service, storage, path, new Uint8Array([1, 2]));
    const rename = service.registry!.renameAsset("audio-guid", "Leap");
    const write = service.writeAudioClipChunk(path, "source:2", new Uint8Array([9]), "audio/ogg", {
      clips: [{ chunkId: "source", weight: 1 }, { chunkId: "source:2", weight: 1 }],
    });
    const [renamed] = await Promise.all([rename, write]);
    expect(await storage.exists(path)).toBe(false);
    expect(await service.readAssetChunk(renamed.path, "source:2")).toEqual(new Uint8Array([9]));
  });

  it("rewrites remaining sprites to None after a referenced texture is deleted", async () => {
    const { storage, service } = await scaffolded();
    const texPath = "assets/wall.hasset";
    const spritePath = "assets/hero.sprite.hasset";
    await storage.writeBinary(
      texPath,
      await encodeAssetDocument({
        type: "Texture",
        name: "wall",
        guid: "tex-1",
        version: 1,
        payload: { usage: "albedo" },
      }),
    );
    await storage.writeBinary(
      spritePath,
      await encodeAssetDocument(
        {
          type: "Sprite",
          name: "hero",
          guid: "sprite-1",
          version: 1,
          payload: {
            textureGuid: "tex-1",
            pixelsPerUnit: 100,
            frames: [],
            clips: [],
          },
        },
        { dependencies: ["tex-1"] },
      ),
    );
    await service.remountRegistry();
    await service.registry!.deleteAsset("tex-1");
    const dangling = (await service.loadDocument("sprite", spritePath)) as {
      textureGuid: string | null;
    };
    expect(dangling.textureGuid).toBe("tex-1");

    let releaseProgress!: () => void;
    const progressPause = new Promise<void>((resolve) => { releaseProgress = resolve; });
    const progress = vi.fn(() => progressPause);
    const repair = service.clearDeletedAssetReferences(new Set(["tex-1"]), {
      onProgress: progress,
    });
    await vi.waitFor(() => expect(progress).toHaveBeenCalled());
    expect((await service.loadDocument("sprite", spritePath) as { textureGuid: string | null }).textureGuid).toBe("tex-1");
    releaseProgress();
    await repair;
    expect(progress).toHaveBeenCalledWith(spritePath);

    const cleared = (await service.loadDocument("sprite", spritePath)) as {
      textureGuid: string | null;
    };
    expect(cleared.textureGuid).toBeNull();
    expect(
      readAssetDocumentHeader(await storage.readBinary(spritePath))
        .dependencies,
    ).toEqual([]);
  });

  it("reports a referrer it could not rewrite and still repairs the others", async () => {
    const { storage, service } = await scaffolded();
    await storage.writeBinary("assets/wall.hasset", await encodeAssetDocument({
      type: "Texture", name: "wall", guid: "tex-1", version: 1, payload: { usage: "albedo" },
    }));
    const sprite = (name: string) => encodeAssetDocument(
      { type: "Sprite", name, guid: `${name}-1`, version: 1, payload: { textureGuid: "tex-1", pixelsPerUnit: 100, frames: [], clips: [] } },
      { dependencies: ["tex-1"] },
    );
    await storage.writeBinary("assets/stuck.sprite.hasset", await sprite("stuck"));
    await storage.writeBinary("assets/hero.sprite.hasset", await sprite("hero"));
    await service.remountRegistry();
    await service.registry!.deleteAsset("tex-1");
    const write = storage.writeBinary.bind(storage);
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      if (path.startsWith("assets/stuck")) throw new Error("Disk full");
      return write(path, bytes);
    });

    const failed = await service.clearDeletedAssetReferences(new Set(["tex-1"]));
    expect(failed.map((entry) => [entry.path, String(entry.error)])).toEqual([
      ["assets/stuck.sprite.hasset", "Error: Disk full"],
    ]);
    expect((await service.loadDocument("sprite", "assets/hero.sprite.hasset") as { textureGuid: string | null }).textureGuid).toBeNull();
    expect((await service.loadDocument("sprite", "assets/stuck.sprite.hasset") as { textureGuid: string | null }).textureGuid).toBe("tex-1");
  });

  it("leaves a referrer its refusal names unwritten and reports it, repairing the others", async () => {
    const { storage, service } = await scaffolded();
    await storage.writeBinary("assets/wall.hasset", await encodeAssetDocument({
      type: "Texture", name: "wall", guid: "tex-1", version: 1, payload: { usage: "albedo" },
    }));
    for (const name of ["locked", "hero"]) {
      await storage.writeBinary(`assets/${name}.sprite.hasset`, await encodeAssetDocument(
        { type: "Sprite", name, guid: `${name}-1`, version: 1, payload: { textureGuid: "tex-1", pixelsPerUnit: 100, frames: [], clips: [] } },
        { dependencies: ["tex-1"] },
      ));
    }
    await service.remountRegistry();
    await service.registry!.deleteAsset("tex-1");
    const lockedBytes = await storage.readBinary("assets/locked.sprite.hasset");

    const failed = await service.clearDeletedAssetReferences(new Set(["tex-1"]), {
      refuse: (path) => (path === "assets/locked.sprite.hasset" ? "Locked by Bob." : null),
    });
    expect(failed.map((entry) => [entry.path, String(entry.error)])).toEqual([
      ["assets/locked.sprite.hasset", "Error: Locked by Bob."],
    ]);
    expect(await storage.readBinary("assets/locked.sprite.hasset")).toEqual(lockedBytes);
    expect((await service.loadDocument("sprite", "assets/hero.sprite.hasset") as { textureGuid: string | null }).textureGuid).toBeNull();
  });

  it("removes a deleted Model's painted Foliage and keeps the other Models of the same stroke", async () => {
    const { storage, service } = await scaffolded();
    for (const name of ["oak", "rock"]) {
      await storage.writeBinary(`assets/${name}.hasset`, await encodeAssetDocument({ type: "Model", name, guid: `${name}-1`, version: 1, payload: {} }));
    }
    await service.remountRegistry();
    const batch = (modelGuid: string, xs: number[]) => ({
      modelGuid, materialGuid: null, cullDistance: 100, fadeRange: 10, shadowDistance: 50,
      transforms: new Float32Array(xs.flatMap((x) => [x, 0, 0, 0, 0, 0, 1, 1, 1, 1])),
    });
    const scene = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    await service.saveDocument("scene", MAIN_SCENE_FILE, { ...scene, actors: [...scene.actors, createActor("stroke", "Forest Stroke", { components: [{
      id: "plants", classId: "FoliageComponent",
      properties: { ...serializeFoliageProperties({ groupId: "forest", batches: [batch("rock-1", [7]), batch("oak-1", [1, 2])] }) },
    }] })] });

    await service.registry!.deleteAsset("rock-1");
    expect(await service.clearDeletedAssetReferences(new Set(["rock-1"]))).toEqual([]);

    const repaired = await service.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    const foliage = parseFoliageProperties(repaired.actors.find((actor) => actor.id === "stroke")!.components[0]!.properties);
    expect(foliage.batches.map((entry) => [entry.modelGuid, entry.transforms[0], entry.transforms[10]])).toEqual([["oak-1", 1, 2]]);
    // The repaired instances are stored as the Scene's chunk again, not inline in its JSON.
    expect(readAssetDocumentHeader(await storage.readBinary(MAIN_SCENE_FILE)).chunks.map((chunk) => chunk.id)).toContain("foliage:stroke/plants");
  });

  it("retries every failed Texture encode but those it is told to skip", async () => {
    const { storage, service } = await scaffolded();
    for (const name of ["locked", "free"]) {
      await storage.writeBinary(`assets/${name}.hasset`, await encodeHasset({
        header: {
          dependencyMetadataVersion: 1, requiredDependencies: [], guid: `tex-${name}`, type: "Texture", name,
          engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null,
          payload: { usage: "albedo", compressionState: "encode_failed", encodeError: "Basis failed" },
        },
        chunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: new Uint8Array([9]) }],
      }));
    }
    await service.remountRegistry();
    const retry = vi.spyOn(AssetRegistry.prototype, "retryTextureEncoding").mockResolvedValue(true);
    try {
      expect(await service.retryAllFailedTextureEncoding((path) => path === "assets/locked.hasset")).toBe(1);
      expect(retry.mock.calls.map(([guid]) => guid)).toEqual(["tex-free"]);
    } finally { retry.mockRestore(); }
  });

  it("repairs referrers one at a time in catalog order while reading their documents ahead, and skips one it cannot read", async () => {
    const { storage, service } = await scaffolded();
    await storage.writeBinary("assets/wall.hasset", await encodeAssetDocument({
      type: "Texture", name: "wall", guid: "tex-1", version: 1, payload: { usage: "albedo" },
    }));
    const names = ["a", "b", "c", "d", "e", "f", "g"];
    for (const name of names) {
      await storage.writeBinary(`assets/${name}.sprite.hasset`, await encodeAssetDocument(
        { type: "Sprite", name, guid: `${name}-1`, version: 1, payload: { textureGuid: "tex-1", pixelsPerUnit: 100, frames: [], clips: [] } },
        { dependencies: ["tex-1"] },
      ));
    }
    await service.remountRegistry();
    await service.registry!.deleteAsset("tex-1");
    const catalog = service.registry!.list().map((asset) => asset.path).filter((path) => path.endsWith(".sprite.hasset"));
    expect(catalog).toHaveLength(names.length);
    // A file that became unreadable after it was catalogued is skipped, as it always was.
    const unreadable = catalog[2]!;
    const garbage = new Uint8Array([1, 2, 3]);
    await storage.writeBinary(unreadable, garbage);
    // The first referrer answers last, so a repair that saved in completion order would not follow the catalog.
    const read = storage.readBinaryRange.bind(storage);
    let inFlight = 0;
    let peak = 0;
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (path, ...rest) => {
      const sprite = path.endsWith(".sprite.hasset");
      if (sprite) peak = Math.max(peak, ++inFlight);
      try {
        if (sprite) await new Promise((resolve) => setTimeout(resolve, path === catalog[0] ? 40 : 2));
        return await read(path, ...rest);
      } finally { if (sprite) inFlight--; }
    });
    const write = storage.writeBinary.bind(storage);
    const saved: string[] = [];
    vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      if (path.endsWith(".sprite.hasset")) saved.push(path);
      return write(path, bytes);
    });

    const failed = await service.clearDeletedAssetReferences(new Set(["tex-1"]));

    expect(failed).toEqual([]);
    expect(saved).toEqual(catalog.filter((path) => path !== unreadable));
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
    for (const path of catalog) {
      if (path === unreadable) expect(await storage.readBinary(path)).toEqual(garbage);
      else expect((await service.loadDocument("sprite", path) as { textureGuid: string | null }).textureGuid).toBeNull();
    }
  });

  it("reads a document again before giving up on it when the read that ran ahead failed", async () => {
    const { storage, service } = await scaffolded();
    await storage.writeBinary("assets/wall.hasset", await encodeAssetDocument({
      type: "Texture", name: "wall", guid: "tex-1", version: 1, payload: { usage: "albedo" },
    }));
    const names = ["a", "b", "c"];
    const paths = names.map((name) => `assets/${name}.sprite.hasset`);
    for (const [index, path] of paths.entries()) {
      await storage.writeBinary(path, await encodeAssetDocument(
        { type: "Sprite", name: names[index]!, guid: `${names[index]}-1`, version: 1, payload: { textureGuid: "tex-1", pixelsPerUnit: 100, frames: [], clips: [] } },
        { dependencies: ["tex-1"] },
      ));
    }
    await service.remountRegistry();
    await service.registry!.deleteAsset("tex-1");
    // The first read of "b" fails, as one does when a plugin root is unmounted for a moment while it is in flight.
    const read = storage.readBinaryRange.bind(storage);
    let failedOnce = false;
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (path, ...rest) => {
      if (path === paths[1] && !failedOnce) { failedOnce = true; throw new Error("Content root is remounting"); }
      return read(path, ...rest);
    });

    const failed = await service.clearDeletedAssetReferences(new Set(["tex-1"]));

    expect(failedOnce).toBe(true);
    expect(failed).toEqual([]);
    for (const path of paths) {
      expect((await service.loadDocument("sprite", path) as { textureGuid: string | null }).textureGuid).toBeNull();
    }
  });

  it("repairs a reference stored in a field the header dependency metadata does not describe", async () => {
    const { storage, service } = await scaffolded();
    await storage.writeBinary("assets/wall.hasset", await encodeAssetDocument({
      type: "Texture", name: "wall", guid: "tex-1", version: 1, payload: { usage: "albedo" },
    }));
    // The dependency scan reads typed fields only, so this reference leaves the header's
    // dependency list empty. Delete repair must still find it by walking the document.
    await storage.writeBinary("assets/hero.sprite.hasset", await encodeAssetDocument({
      type: "Sprite", name: "hero", guid: "sprite-1", version: 1,
      payload: { pixelsPerUnit: 100, frames: [], clips: [], notes: { favourite: "tex-1" } },
    }));
    await service.remountRegistry();
    expect(service.registry!.getByGuid("sprite-1")!.header.dependencies).toEqual([]);
    await service.registry!.deleteAsset("tex-1");

    await service.clearDeletedAssetReferences(new Set(["tex-1"]));

    expect((await service.loadDocument("sprite", "assets/hero.sprite.hasset") as { notes: { favourite: string | null } }).notes.favourite).toBeNull();
  });

  it("resets a Class parentClass to Object when the parent Class is deleted", async () => {
    const { storage, service } = await scaffolded();
    const parentPath = "assets/Hero.class.hasset";
    const childPath = "assets/Sidekick.class.hasset";
    const graph = createDefaultLogicGraphSerialized();
    await storage.writeBinary(
      parentPath,
      await encodeAssetDocument(
        {
          type: "Class",
          name: "Hero",
          guid: "hero-1",
          version: 1,
          payload: graph as unknown as Record<string, unknown>,
        },
        { parentClass: "Actor" },
      ),
    );
    await storage.writeBinary(
      childPath,
      await encodeAssetDocument(
        {
          type: "Class",
          name: "Sidekick",
          guid: "side-1",
          version: 1,
          payload: graph as unknown as Record<string, unknown>,
        },
        { parentClass: "Hero" },
      ),
    );
    await service.remountRegistry();
    await service.registry!.deleteAsset("hero-1");
    await service.clearDeletedAssetReferences(new Set(["hero-1"]), {
      deletedClassNames: new Set(["Hero"]),
    });
    expect(
      readAssetDocumentHeader(await storage.readBinary(childPath)).parentClass,
    ).toBe("Object");
  });

  it("clears a dirty open referrer in memory and on disk without dropping dirty", async () => {
    const { storage, service } = await scaffolded();
    const texPath = "assets/wall.hasset";
    const spritePath = "assets/hero.sprite.hasset";
    await storage.writeBinary(
      texPath,
      await encodeAssetDocument({
        type: "Texture",
        name: "wall",
        guid: "tex-1",
        version: 1,
        payload: { usage: "albedo" },
      }),
    );
    await storage.writeBinary(
      spritePath,
      await encodeAssetDocument(
        {
          type: "Sprite",
          name: "hero",
          guid: "sprite-1",
          version: 1,
          payload: {
            textureGuid: "tex-1",
            pixelsPerUnit: 100,
            frames: [{ name: "idle" }],
            clips: [],
          },
        },
        { dependencies: ["tex-1"] },
      ),
    );
    await service.remountRegistry();
    const docs = new DocumentService();
    docs.ensureContentBrowserTab();
    await docs.openDocument(service, {
      kind: "sprite",
      path: spritePath,
      label: "hero",
    });
    const spriteId = documentId({ kind: "sprite", path: spritePath });
    docs.updateAssetDocument(spriteId, {
      textureGuid: "tex-1",
      pixelsPerUnit: 50,
      frames: [{ name: "idle" }],
      clips: [],
    });
    expect(docs.getDocument(spriteId)?.dirty).toBe(true);

    await service.registry!.deleteAsset("tex-1");
    await service.clearDeletedAssetReferences(new Set(["tex-1"]));
    const disk = (await service.loadDocument("sprite", spritePath)) as {
      textureGuid: string | null;
    };
    expect(disk.textureGuid).toBeNull();

    docs.applyFileRewrite(spriteId, (content) => clearDeletedAssetRefs(content, new Set(["tex-1"])).value);
    const open = docs.getDocument(spriteId);
    expect(open?.dirty).toBe(true);
    expect(
      (open?.content as { textureGuid: string | null }).textureGuid,
    ).toBeNull();
    expect((open?.content as { pixelsPerUnit: number }).pixelsPerUnit).toBe(50);
  });

  it("loads a Trace document from derived storage and refuses to save it", async () => {
    const { service } = await scaffolded();
    const derived = new MemoryStorageAdapter("documents");
    await derived.openDocumentsProject("derived-traces");
    service.setDerivedStorage(derived);
    const guid = service.guid;
    expect(guid).toBeTruthy();
    const path = await writeTraceDocument(derived, guid!, "session-1", {
      name: "session-1",
      guid: "trace-guid",
      payload: { seed: 8, frames: [] },
    });
    const loaded = (await service.loadDocument("trace", path)) as {
      seed: number;
      frames: unknown[];
    };
    expect(loaded.seed).toBe(8);
    expect(loaded.frames).toEqual([]);
    await expect(service.saveDocument("trace", path, loaded)).rejects.toThrow(
      /read-only/i,
    );
  });
});

describe("Clean Unused Project Storage", () => {
  /** Blob-sized bytes, distinct per seed. */
  const large = (seed: number) => new Uint8Array(70 * 1024).map((_, index) => (index * 3 + seed) % 256);
  /** Two minutes on: every file written so far is past the grace window. */
  const later = () => Date.now() + 120_000;

  /** A scaffolded project whose storage runs `onStagedListing` when a sweep lists the blob folder. */
  async function withBlobs() {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Blobs.hproject");
    await installMinimalProject(storage);
    const hooks = { onStagedListing: async () => {}, onRemove: async (path: string): Promise<void> => void path };
    const watched = new Proxy(storage, {
      get(target, key) {
        const value = Reflect.get(target, key, target) as unknown;
        if (key === "remove") {
          return async (path: string) => {
            await hooks.onRemove(path);
            return target.remove(path);
          };
        }
        if (key === "listStagedWrites") {
          return async (path: string) => {
            await hooks.onStagedListing();
            return target.listStagedWrites(path);
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const service = new ProjectService(watched);
    const loaded = await service.loadCurrentProject();
    const used = await sha256Hex(large(1));
    const bytes = await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "blob-user", type: "Texture", name: "Used", engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], payload: {},
      },
      chunks: [{ id: "pixels", kind: "pixels", mime: "application/octet-stream", data: large(1) }],
      blobThreshold: 64 * 1024,
      writeBlob: async (hash, data) => {
        await storage.mkdir("assets/.blobs", true);
        await storage.writeBinary(`assets/.blobs/${hash}`, data);
      },
    });
    await storage.writeBinary("assets/Used.texture.hasset", bytes);
    const orphan = await sha256Hex(large(2));
    await storage.writeBinary(`assets/.blobs/${orphan}`, large(2));
    const blobs = async () => (await storage.readdir("assets/.blobs")).map((entry) => entry.name).sort();
    return { storage, service, hooks, used, orphan, blobs, loaded };
  }

  it("removes a blob no asset names once it is past the grace window, and keeps the ones assets use", async () => {
    const { service, used, orphan, blobs } = await withBlobs();
    expect(await service.reclaimUnusedBlobs()).toEqual({ status: "reclaimed", files: 0, bytes: 0, stopped: false });
    expect(await blobs()).toContain(orphan);
    expect(await service.reclaimUnusedBlobs({ now: later })).toEqual({ status: "reclaimed", files: 1, bytes: 70 * 1024, stopped: false });
    expect(await blobs()).toEqual([used]);
  });

  it.each([
    ["Source Control is on", (storage: MemoryStorageAdapter) => enableSourceControlOnDisk(storage)],
    ["the folder is a Git working copy", (storage: MemoryStorageAdapter) => storage.mkdir(".git", true)],
  ])("never runs while %s", async (_when, setUp) => {
    const { storage, service, used, orphan, blobs } = await withBlobs();
    await setUp(storage);
    expect(await service.reclaimUnusedBlobs({ now: later })).toEqual({ status: "source-control" });
    expect(await service.reclaimUnusedBlobs({ now: later, automatic: true })).toEqual({ status: "source-control" });
    expect(await blobs()).toEqual([orphan, used].sort());
  });

  it("removes nothing while an asset header cannot be read", async () => {
    const { storage, service, used, orphan, blobs } = await withBlobs();
    await storage.writeBinary("assets/Torn.texture.hasset", new Uint8Array([0x48, 0x41, 0x53]));
    expect(await service.reclaimUnusedBlobs({ now: later })).toEqual({ status: "incomplete", unreadable: ["assets/Torn.texture.hasset"] });
    expect(await blobs()).toEqual([orphan, used].sort());
  });

  it("stops an automatic run when a project write lands after it read what assets use, and the next run finishes", async () => {
    const { service, hooks, used, orphan, blobs } = await withBlobs();
    let listings = 0;
    // The second listing is the sweep's own, after the headers were read: a save lands there.
    hooks.onStagedListing = async () => {
      if (++listings === 2) await service.storagePort.writeText("notes.txt", "saved meanwhile");
    };
    expect(await service.reclaimUnusedBlobs({ now: later, automatic: true })).toEqual({ status: "reclaimed", files: 0, bytes: 0, stopped: true });
    expect(await blobs()).toEqual([orphan, used].sort());
    hooks.onStagedListing = async () => {};
    expect(await service.reclaimUnusedBlobs({ now: later, automatic: true })).toMatchObject({ status: "reclaimed", files: 1, stopped: false });
    expect(await blobs()).toEqual([used]);
  });

  it.each([
    ["an automatic run", true],
    ["the manual run", false],
  ])("lets an auto-save and a Save All made while %s removes files wait and succeed, deleting nothing on the set read before them", async (_run, automatic) => {
    const { storage, service, hooks, used, blobs, loaded } = await withBlobs();
    for (let seed = 3; seed < 13; seed++) await storage.writeBinary(`assets/.blobs/${await sha256Hex(large(seed))}`, large(seed));
    const removed: string[] = [];
    let saves: Promise<unknown> | null = null;
    let settledDuringUnit = false;
    let removedAtSave = 0;
    hooks.onRemove = async (path) => {
      if (removed.length === 0) {
        // Mid-unit: Auto-Save and Save All both go through the project's write admission, as `runSaveAll` does.
        const autoSave = service.saveProject(loaded.document, loaded.layouts);
        const saveAll = service.withBaselineSave((writer) => writer.saveProject(loaded.document, loaded.layouts));
        saves = Promise.all([autoSave, saveAll]);
        void saves.then(() => { settledDuringUnit = true; }, () => { settledDuringUnit = true; });
        await new Promise((resolve) => setTimeout(resolve, 20));
        // They wait for the unit rather than fail.
        expect(settledDuringUnit).toBe(false);
        removedAtSave = 1;
      }
      removed.push(path);
    };
    const result = await service.reclaimUnusedBlobs({ now: later, automatic });
    await expect(saves).resolves.toBeDefined();
    expect(removedAtSave).toBe(1);
    if (automatic) {
      // The unit that was running finishes (4 files); nothing more is removed on the set read before the saves.
      expect(result).toEqual({ status: "reclaimed", files: 4, bytes: 4 * 70 * 1024, stopped: true });
      expect(await blobs()).toHaveLength(1 + 11 - 4);
    } else {
      // The manual run reads the set again after the saves, then removes the rest.
      expect(result).toEqual({ status: "reclaimed", files: 11, bytes: 11 * 70 * 1024, stopped: false });
      expect(await blobs()).toEqual([used]);
    }
  });

  it("removes nothing and waits for no one while project writes are held", async () => {
    const { service, used, orphan, blobs } = await withBlobs();
    const lease = service.lockAuthoringWrites("Simulating");
    try {
      expect(await service.reclaimUnusedBlobs({ now: later, automatic: true })).toEqual({ status: "reclaimed", files: 0, bytes: 0, stopped: true });
    } finally {
      lease.release();
    }
    expect(await blobs()).toEqual([orphan, used].sort());
  });
});

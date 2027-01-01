import { readFileSync } from "node:fs";
import v8 from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createActor, createDocumentRef, createEmptyProject, documentId, normalizeSceneLayer, SCENE_SCHEMA_VERSION, SourceRevisionChangedError, type TrustGatedNode } from "@haptic/core";
import { createDefaultBehaviourTree, createDefaultBlackboard, type BehaviourTreeDocument } from "@haptic/behaviour-tree";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { createInProcessRuntime } from "@haptic/runtime";
import type { CommandMessage, ControlMessage, ScriptBundleEntry } from "@haptic/bridge";
import { isBlockingError, type Diagnostic } from "@haptic/scripting";
import {
  AssetFormatVersionError,
  AssetRegistry,
  collectAssetDependencyMetadata,
  buildBoxGlbFixture,
  createDefaultMigrationRegistry,
  createRegistryAssetLoadingService,
  extractAnimationRootMotion,
  FONT_FACETYPE_CHUNK_ID,
  MATERIAL_PAYLOAD_VERSION,
  normalizeAnimationPayload,
  projectContentRoot,
  readAssetCatalog,
  type AnimationRootMotion,
  type AssetLoadingBudgets,
  type ChunkInput,
  type RegistryLoadedAsset,
} from "@haptic/assets";
import { encodeHasset } from "@haptic/assets/hasset";
import { meshoptBoxGlb } from "@haptic/assets/test-support/meshopt-gltf";
import { acquirePlayAssetSources, acquirePlayStartupSources, createMergedPlaySourceControls, emptyPlaySourceControls, mergePreparedPlaySources, playDocumentOverrides, requiredProjectAssets, type PlayAssetSourceHost } from "./play-asset-sources";
import type { TrustGateFinding } from "./trust-gate";
import type { AnimClipCatalogEntry } from "@haptic/anim-graph";
import { playAnimClipCatalog } from "../lib/anim-clip-catalog";
import { loadCodeTools } from "../lib/code-tools";
import { DocumentService, type OpenDocument } from "./document-service";
import { createPlayContentService } from "./play-content-service";
import type { ProjectService } from "./project-service";
import { PlayAssetPreparationError, PlayRequiredAssetError, PlayContentError, PlayScriptCompileError, playRequiredAssetErrorOf } from "./play-asset-problems";

/** The PlayRequiredAssetError a preparation failed with, as the preparation error's cause. */
const requiredAssetFailure = (preparing: Promise<unknown>) => preparing.then(
  () => { throw new Error("Expected the preparation to fail"); },
  (error: unknown) => {
    expect(error).toBeInstanceOf(PlayAssetPreparationError);
    return playRequiredAssetErrorOf(error);
  });

// Counts the passes over Scene Layer documents; the real normalization still runs.
vi.mock("@haptic/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/core")>();
  return { ...actual, normalizeSceneLayer: vi.fn(actual.normalizeSceneLayer) };
});

const formats = createDefaultMigrationRegistry();
/** Fixture header version: the type's current format, or 1 for unversioned types. */
const currentFormat = (type: string) => formats.currentVersion(type) || 1;

async function formatFixture(versions: { scene: number; material: number }) {
  const storage = new MemoryStorageAdapter();
  await storage.pickProjectFolder();
  await storage.mkdir("assets");
  await storage.writeBinary("assets/scene.hasset", await encodeHasset({ header: {
    guid: "scene", name: "Scene", type: "Scene", version: versions.scene, engineVersion: "0.0.0", mode: "thin",
    payload: { name: "Scene", actors: [] }, dependencies: ["material"], requiredDependencies: ["material"], dependencyMetadataVersion: 1,
  }, chunks: [] }));
  await storage.writeBinary("assets/material.hasset", await encodeHasset({ header: {
    guid: "material", name: "Material", type: "Material", version: versions.material, engineVersion: "0.0.0", mode: "thin",
    payload: { name: "Material", nodes: [], edges: [] }, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1,
  }, chunks: [] }));
  const registry = new AssetRegistry(storage);
  await registry.mountRoot(projectContentRoot());
  const loading = createRegistryAssetLoadingService(registry, { projectId: "formats" });
  const host = { registry, project: createEmptyProject("Formats"), createScope: (owner: string) => loading.createScope(owner),
    compile: vi.fn(async () => ({ bundles: [], diagnostics: [] })) };
  return { registry, loading, host };
}

describe("Play asset formats", () => {
  const options = { consumer: "Play Scene", signal: new AbortController().signal };

  it.each([
    ["an older-format Scene", { scene: SCENE_SCHEMA_VERSION - 1, material: MATERIAL_PAYLOAD_VERSION }, "scene", [],
      `Play needs Scene "Scene" (assets/scene.hasset), which is saved in a format Play cannot read: Asset type "Scene" version ${SCENE_SCHEMA_VERSION - 1} uses an unsupported old format. This engine reads version ${SCENE_SCHEMA_VERSION}; older files are not upgraded.`],
    ["an older-format Material the Scene requires", { scene: SCENE_SCHEMA_VERSION, material: MATERIAL_PAYLOAD_VERSION - 1 }, "material",
      [{ guid: "scene", name: "Scene", type: "Scene", path: "assets/scene.hasset" }],
      `Scene "Scene" uses Material "Material" (assets/material.hasset), which is saved in a format Play cannot read: Asset type "Material" version ${MATERIAL_PAYLOAD_VERSION - 1} uses an unsupported old format. This engine reads version ${MATERIAL_PAYLOAD_VERSION}; older files are not upgraded.`],
    ["a newer-format Scene", { scene: SCENE_SCHEMA_VERSION + 1, material: MATERIAL_PAYLOAD_VERSION }, "scene", [],
      `Play needs Scene "Scene" (assets/scene.hasset), which is saved in a format Play cannot read: Asset type "Scene" version ${SCENE_SCHEMA_VERSION + 1} was made with a newer engine version (current ${SCENE_SCHEMA_VERSION}).`],
  ])("refuses to prepare %s before compiling or loading anything", async (_case, versions, guid, referrers, message) => {
    const { host, loading } = await formatFixture(versions);
    const preparing = acquirePlayAssetSources(host, ["scene"], options);
    await expect(preparing).rejects.toThrow(message);
    expect(await requiredAssetFailure(preparing)).toMatchObject({ code: "play.unsupported_asset_format", guid, referrers, cause: expect.any(AssetFormatVersionError) });
    expect(host.compile).not.toHaveBeenCalled();
    expect(loading.snapshot().entries).toEqual([]);
    loading.dispose();
  });

  it("prepares current formats and an open working document whose file predates them", async () => {
    const current = await formatFixture({ scene: SCENE_SCHEMA_VERSION, material: MATERIAL_PAYLOAD_VERSION });
    const prepared = await acquirePlayAssetSources(current.host, ["scene"], options);
    expect(prepared.game.scenes.get("scene")?.name).toBe("Scene");
    prepared.release();
    current.loading.dispose();
    // The editor migrated the open Scene when it loaded; Play reads that working copy.
    const old = await formatFixture({ scene: SCENE_SCHEMA_VERSION - 1, material: MATERIAL_PAYLOAD_VERSION });
    const ref = createDocumentRef("scene", "assets/scene.hasset");
    const open: OpenDocument = { id: documentId(ref), ref, content: { name: "Migrated", actors: [] }, dirty: false, layout: null };
    const working = await acquirePlayAssetSources({ ...old.host, documentOverrides: playDocumentOverrides(old.registry, [open]) }, ["scene"], options);
    expect(working.game.scenes.get("scene")?.name).toBe("Migrated");
    working.release();
    old.loading.dispose();
  });
});

async function sceneSaveDuringCompilationFixture() {
  const storage = new MemoryStorageAdapter();
  await storage.pickProjectFolder();
  await storage.mkdir("assets");
  const writeScene = async (name: string, reverb: number) => storage.writeBinary("assets/scene.hasset", await encodeHasset({
    header: {
      guid: "scene", name, type: "Scene", version: SCENE_SCHEMA_VERSION, engineVersion: "0.0.0", mode: "thin", payload: { name, actors: [] },
      dependencies: ["script"], requiredDependencies: ["script"], dependencyMetadataVersion: 1,
    }, chunks: [{ id: "audioReverb", kind: "audio-reverb", mime: "application/octet-stream", data: new Uint8Array([reverb]) }],
  }));
  await writeScene("Original", 1);
  await storage.writeBinary("assets/script.hasset", await encodeHasset({
    header: {
      guid: "script", name: "Script", type: "Class", version: 1, engineVersion: "0.0.0", mode: "thin", payload: { nodes: [], edges: [] },
      dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, requiredVariableNames: [],
    }, chunks: [],
  }));
  const registry = new AssetRegistry(storage);
  await registry.mountRoot(projectContentRoot());
  const loading = createRegistryAssetLoadingService(registry, { projectId: "background-save" });
  const scopes: Array<ReturnType<typeof loading.createScope>> = [];
  const host = {
    registry, project: createEmptyProject("Background Save"),
    createScope: (owner: string) => {
      const scope = loading.createScope(owner);
      vi.spyOn(scope, "dispose");
      scopes.push(scope);
      return scope;
    },
    compile: vi.fn(async () => ({ bundles: [], diagnostics: [] })),
  };
  // An editor save writes the file, then indexes it.
  const saveScene = async (name: string, reverb: number) => { await writeScene(name, reverb); await registry.reindexPath("assets/scene.hasset"); };
  return { storage, registry, loading, scopes, host, saveScene };
}

describe("what the loading cache keeps after a Play", () => {
  /** V8's collector, for a reachability check (`--expose-gc` set at run time). */
  function collector(): () => void {
    v8.setFlagsFromString("--expose-gc");
    return runInNewContext("gc") as () => void;
  }

  it("keeps the prepared content, never the acquisition that made it (its options, signal and abort reason)", async () => {
    const gc = collector();
    const current = await formatFixture({ scene: SCENE_SCHEMA_VERSION, material: MATERIAL_PAYLOAD_VERSION });
    // A Play's acquisition: its options and signal are the session's, aborted with a reason as Play stops.
    const acquire = async () => {
      const controller = new AbortController();
      const options = { consumer: "Play Scene", signal: controller.signal };
      const prepared = await acquirePlayAssetSources(current.host, ["scene"], options);
      prepared.release();
      controller.abort(new Error("Play stopped"));
      return { options: new WeakRef(options), signal: new WeakRef(controller.signal) };
    };
    const refs = await acquire();
    // The released entries stay cached for the next Play.
    expect(current.loading.snapshot().entries.length).toBeGreaterThan(0);
    for (let pass = 0; pass < 3; pass += 1) {
      gc();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect([refs.options.deref(), refs.signal.deref()]).toEqual([undefined, undefined]);
    current.loading.dispose();
  });
});

describe("Play source ownership", () => {
  it("prepares a Scene that requires an extension's gameplay asset, whose values its game library carries", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    await storage.writeBinary("assets/scene.hasset", await encodeHasset({ header: {
      guid: "scene", name: "Scene", type: "Scene", version: SCENE_SCHEMA_VERSION, engineVersion: "0.0.0", mode: "thin",
      payload: { name: "Scene", actors: [] }, dependencies: ["line"], requiredDependencies: ["line"], dependencyMetadataVersion: 1,
    }, chunks: [] }));
    await storage.writeBinary("assets/line.hasset", await encodeHasset({ header: {
      guid: "line", name: "Hello", type: "extension.talk.line", version: currentFormat("extension.talk.line"), engineVersion: "0.0.0", mode: "thin",
      payload: { text: "Hi" }, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1,
    }, chunks: [] }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "extension-asset" });
    const host = { registry, project: createEmptyProject("Extension asset"), createScope: (owner: string) => loading.createScope(owner),
      compile: vi.fn(async () => ({ bundles: [], diagnostics: [] })) };
    const prepared = await acquirePlayAssetSources(host, ["scene"], { consumer: "Play Scene", signal: new AbortController().signal });
    expect(prepared.required).toEqual(new Set(["scene", "line"]));
    prepared.release();
    loading.dispose();
  });

  it("reuses a closure's packed content when a Data Tree's entry is renamed, unless the closure holds a value naming it", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const write = async (guid: string, type: string, version: number, payload: Record<string, unknown>, path = `assets/${guid}.hasset`) => storage.writeBinary(path, await encodeHasset({
      header: { guid, name: guid, type, version, engineVersion: "0.0.0", mode: "thin", payload, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, requiredVariableNames: [] }, chunks: [] }));
    const tree = (sword: string) => ({ kind: "dataTree", defaultDefinitionGuid: null, entries: [
      { id: "e", parentId: null, name: sword, values: {} }, { id: "other", parentId: null, name: "Axe", values: {} }] });
    const hero = (weapon?: unknown) => ({ name: "Scene", actors: [{ id: "a", name: "Hero", classId: "Hero", components: [], ...(weapon ? { variables: { weapon } } : {}) }] });
    await write("plain", "Scene", SCENE_SCHEMA_VERSION, hero());
    await write("holder", "Scene", SCENE_SCHEMA_VERSION, hero({ Tree: "items", Entry: "Sword", EntryId: "e" }));
    await write("items", "DataTree", 1, tree("Sword"));
    await write("hero", "Class", 1, { variables: [{ id: "weapon", name: "Weapon", typeId: "struct", typeClassId: "engine:DataTreeEntry" }] }, "assets/Hero.class.hasset");
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "entries" });
    const host = { registry, project: createEmptyProject("Entries"), createScope: (owner: string) => loading.createScope(owner), compile: vi.fn(async () => ({ bundles: [], diagnostics: [] })) };
    const ref = createDocumentRef("data-tree", "assets/items.hasset");
    /** The packed content entries the cache holds for `scene` once it was prepared with the open tree. */
    const packed = async (scene: string, content: Record<string, unknown>) => {
      const open: OpenDocument = { id: documentId(ref), ref, content, dirty: true, layout: null };
      const prepared = await acquirePlayAssetSources({ ...host, documentOverrides: playDocumentOverrides(registry, [open]) }, [scene], { consumer: "Entries", signal: new AbortController().signal });
      const weapon = (prepared.game.scenes.get(scene)!.actors[0] as { variables?: Record<string, unknown> }).variables?.weapon;
      prepared.release();
      return [loading.snapshot().entries.filter((entry) => entry.assetId === scene && JSON.stringify(entry).includes("play-content:")).length, weapon];
    };
    const renamedAxe = { ...tree("Sword"), entries: tree("Sword").entries.map((entry) => entry.id === "other" ? { ...entry, name: "Hatchet" } : entry) };
    expect([await packed("plain", tree("Sword")), await packed("plain", tree("Blade"))]).toEqual([[1, undefined], [1, undefined]]);
    expect(await packed("holder", tree("Sword"))).toEqual([1, { Tree: "items", Entry: "Sword" }]);
    // Another entry's rename changes nothing this closure was handed.
    expect(await packed("holder", renamedAxe)).toEqual([1, { Tree: "items", Entry: "Sword" }]);
    expect(await packed("holder", tree("Blade"))).toEqual([2, { Tree: "items", Entry: "Blade" }]);
    loading.dispose();
  });

  it("uses fixed unsaved scene dependencies without writing or reusing another working document's packed content", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const scenePath = "assets/scene.hasset";
    const scenePayload = (name: string, font: string) => ({ name, actors: [{
      id: "label", name: "Label", classId: "Actor", components: [
        { id: "text", classId: "Text3DComponent", properties: { fontAssetGuid: font } },
        { id: "mesh", classId: "MeshComponent", properties: { meshKind: "box", materialGuid: "material" } },
      ],
    }] });
    const savedBytes = await encodeHasset({ header: {
      guid: "scene", name: "Scene", type: "Scene", version: SCENE_SCHEMA_VERSION, engineVersion: "0.0.0", mode: "thin",
      payload: scenePayload("Saved", "saved-font"), dependencies: ["saved-font"], requiredDependencies: ["saved-font"], dependencyMetadataVersion: 1,
    }, chunks: [] });
    await storage.writeBinary(scenePath, savedBytes);
    await storage.writeBinary("assets/material.hasset", await encodeHasset({ header: {
      guid: "material", name: "Material", type: "Material", version: MATERIAL_PAYLOAD_VERSION, engineVersion: "0.0.0", mode: "thin",
      payload: { name: "Saved material", nodes: [], edges: [] }, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1,
    }, chunks: [] }));
    for (const guid of ["saved-font", "live-font", "unrelated-font"]) await storage.writeBinary(`assets/${guid}.hasset`, await encodeHasset({
      header: { guid, name: guid, type: "Font", version: 1, engineVersion: "0.0.0", mode: "thin", payload: { family: guid },
        dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1 },
      chunks: [{ id: FONT_FACETYPE_CHUNK_ID, kind: "font", mime: "application/json", data: new Uint8Array([123, 125]) }],
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "working-scene" });
    const ref = createDocumentRef("scene", scenePath);
    const document: OpenDocument = { id: documentId(ref), ref, content: scenePayload("First draft", "live-font"), dirty: true, layout: null };
    const materialRef = createDocumentRef("material", "assets/material.hasset");
    const material: OpenDocument = { id: documentId(materialRef), ref: materialRef, content: { name: "First material", nodes: [], edges: [] }, dirty: true, layout: null };
    const firstOverrides = playDocumentOverrides(registry, [document, material]);
    const compile = vi.fn(async () => ({ bundles: [], diagnostics: [] }));
    const host = { registry, project: createEmptyProject("Working scene"), createScope: (owner: string) => loading.createScope(owner), compile,
      documentOverrides: firstOverrides };
    const options = { consumer: "Working Scene", signal: new AbortController().signal };
    const first = await acquirePlayAssetSources(host, ["scene"], options);
    expect(first.required).toEqual(new Set(["scene", "live-font", "material"]));
    expect(first.game.scenes.get("scene")?.name).toBe("First draft");
    expect(first.content.materialDocuments.get("material")?.name).toBe("First material");
    expect(first.game.fontFacetypeBytes.size).toBe(1);
    expect(loading.snapshot().entries.some(entry => ["saved-font", "unrelated-font"].includes(entry.assetId))).toBe(false);
    const nextOverrides = playDocumentOverrides(registry, [
      { ...document, content: scenePayload("Second draft", "live-font") },
      { ...material, content: { name: "Second material", nodes: [], edges: [] } },
    ]);
    const second = await acquirePlayAssetSources({ ...host, documentOverrides: nextOverrides }, ["scene"], options);
    const demand = await acquirePlayAssetSources(host, ["scene"], options);
    expect(second.game.scenes.get("scene")?.name).toBe("Second draft");
    expect(second.content.materialDocuments.get("material")?.name).toBe("Second material");
    expect(demand.game.scenes.get("scene")?.name).toBe("First draft");
    expect(demand.content.materialDocuments.get("material")?.name).toBe("First material");
    expect(demand.game.fontFamilies).toEqual(first.game.fontFamilies);
    expect(compile).toHaveBeenCalledTimes(2);
    expect(await storage.readBinary(scenePath)).toEqual(savedBytes);
    first.release(); second.release(); demand.release();
    loading.trim({ force: true });
    expect(loading.snapshot()).toMatchObject({ sourceBytes: 0, decodedBytes: 0, entries: [] });
    loading.dispose();
  });

  it("plays a Scene whose file holds no reverb with the reverb the editor baked in memory for its geometry, and a stored one over it", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const writeScene = (chunks: Parameters<typeof encodeHasset>[0]["chunks"]) => encodeHasset({
      header: {
        guid: "scene", name: "Scene", type: "Scene", version: SCENE_SCHEMA_VERSION, engineVersion: "0.0.0", mode: "thin",
        payload: { name: "Scene", actors: [] }, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1,
      }, chunks,
    }).then((bytes) => storage.writeBinary("assets/scene.hasset", bytes));
    await writeScene([]);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "staged-reverb" });
    const staged: Array<[string, unknown]> = [];
    const host: PlayAssetSourceHost = {
      registry, project: createEmptyProject("Staged Reverb"), createScope: (owner) => loading.createScope(owner),
      compile: async () => ({ bundles: [], diagnostics: [] }),
      stagedSceneReverb: (guid, payload) => { staged.push([guid, payload.name]); return new Uint8Array([7]); },
    };
    const options = { consumer: "Play Scene", signal: new AbortController().signal };
    const unbaked = await acquirePlayAssetSources(host, ["scene"], options);
    expect(unbaked.game.audioReverbBytes.get("scene")).toEqual(new Uint8Array([7]));
    // Asked with the Scene's stored payload, whose geometry the in-memory bake is keyed on.
    expect(staged).toEqual([["scene", "Scene"]]);
    unbaked.release();
    await writeScene([{ id: "audioReverb", kind: "audio-reverb", mime: "application/octet-stream", data: new Uint8Array([3]) }]);
    await registry.reindexPath("assets/scene.hasset");
    const saved = await acquirePlayAssetSources(host, ["scene"], options);
    expect(saved.game.audioReverbBytes.get("scene")).toEqual(new Uint8Array([3]));
    saved.release();
    loading.dispose();
  });

  it("retries a scene snapshot when a background reverb save completes during compilation", async () => {
    const fixture = await sceneSaveDuringCompilationFixture();
    fixture.host.compile.mockImplementationOnce(async () => {
      await fixture.saveScene("Fresh scene", 2);
      return { bundles: [], diagnostics: [] };
    });
    const prepared = await acquirePlayAssetSources(fixture.host, ["scene"], { consumer: "Play Scene", signal: new AbortController().signal });
    expect(fixture.host.compile).toHaveBeenCalledTimes(2);
    expect(fixture.scopes).toHaveLength(2);
    expect(fixture.scopes[0]!.dispose).toHaveBeenCalledTimes(1);
    expect(prepared.game.scenes.get("scene")?.name).toBe("Fresh scene");
    expect(prepared.game.audioReverbBytes.get("scene")).toEqual(new Uint8Array([2]));
    fixture.loading.trim({ force: true });
    const current = await fixture.registry.getAssetLocator("scene");
    expect(fixture.loading.snapshot().entries.filter(entry => entry.assetId === "scene").every(entry => entry.revision === current.revision)).toBe(true);
    prepared.release();
    fixture.loading.trim({ force: true });
    expect(fixture.loading.snapshot()).toMatchObject({ sourceBytes: 0, decodedBytes: 0, temporaryBytes: 0, entries: [] });
    fixture.loading.dispose();
  });

  it("schedules every source read of an acquisition at the priority it was asked for", async () => {
    const fixture = await sceneSaveDuringCompilationFixture();
    const priorities: unknown[] = [];
    const createScope = fixture.host.createScope;
    fixture.host.createScope = (owner: string) => {
      const scope = createScope(owner);
      const acquire = scope.acquire.bind(scope) as (...args: unknown[]) => unknown;
      vi.spyOn(scope, "acquire").mockImplementation(((...args: unknown[]) => {
        priorities.push((args[2] as { priority?: string } | undefined)?.priority);
        return acquire(...args);
      }) as never);
      return scope;
    };
    const prepared = await acquirePlayAssetSources(fixture.host, ["scene"], { consumer: "Preload", signal: new AbortController().signal, priority: "background" });
    expect(priorities.length).toBeGreaterThan(3);
    expect(new Set(priorities)).toEqual(new Set(["background"]));
    prepared.release();
    fixture.loading.dispose();
  });

  describe("while a background encode writes a Texture the Scene uses", () => {
    async function textureScene() {
      const storage = new MemoryStorageAdapter(), path = "assets/bricks.hasset";
      await storage.pickProjectFolder();
      await storage.mkdir("assets");
      const header = { engineVersion: "0.0.0", mode: "thin" as const, dependencyMetadataVersion: 1 };
      await storage.writeBinary("assets/scene.hasset", await encodeHasset({ header: {
        ...header, guid: "scene", name: "Scene", type: "Scene", version: SCENE_SCHEMA_VERSION, payload: { name: "Scene", actors: [] }, dependencies: ["bricks"], requiredDependencies: ["bricks"],
      }, chunks: [] }));
      await storage.writeBinary(path, await encodeHasset({ header: {
        ...header, guid: "bricks", name: "Bricks", type: "Texture", version: currentFormat("Texture"), payload: { usage: "albedo", compressionState: "pending" }, dependencies: [], requiredDependencies: [],
      }, chunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: new Uint8Array([1]) }] }));
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());
      const loading = createRegistryAssetLoadingService(registry, { projectId: "busy" });
      const host = { registry, project: createEmptyProject("Busy"), createScope: (owner: string) => loading.createScope(owner), compile: async () => ({ bundles: [], diagnostics: [] }) };
      const acquire = (signal = new AbortController().signal) => acquirePlayAssetSources(host, ["scene"], { consumer: "Play Scene", signal });
      return { storage, registry, loading, path, acquire };
    }

    /** The Texture's file reads as changed from its write's start until `finish` lets the write land. */
    async function busyTextureFixture() {
      const { storage, registry, loading, path, acquire } = await textureScene();
      const write = storage.writeBinary.bind(storage), read = storage.readBinaryRange.bind(storage);
      let finish!: () => void, writing = false, attempts = 0;
      const held = new Promise<void>((resolve) => { finish = resolve; });
      vi.spyOn(storage, "writeBinary").mockImplementation(async (...args) => {
        writing = true;
        await held;
        writing = false;
        return write(...args);
      });
      vi.spyOn(storage, "readBinaryRange").mockImplementation(async (...args) => {
        if (args[0] !== path || !writing) return read(...args);
        attempts++;
        throw new SourceRevisionChangedError(`Source revision changed: ${path}`);
      });
      const written = registry.setCompressionState("bricks", "encode_failed");
      await vi.waitFor(() => expect(writing).toBe(true));
      return { acquire, finish, written, loading, attempts: () => attempts };
    }

    it("prepares with a Texture whose rename has taken the old file away already", async () => {
      const { storage, registry, loading, acquire } = await textureScene();
      const remove = storage.remove.bind(storage);
      let finish!: () => void, removed = false;
      const held = new Promise<void>((resolve) => { finish = resolve; });
      vi.spyOn(storage, "remove").mockImplementation(async (...args) => { await remove(...args); removed = true; await held; });
      const renamed = registry.renameAsset("bricks", "Stones");
      await vi.waitFor(() => expect(removed).toBe(true));
      const preparing = acquire();
      preparing.catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 30));
      finish();
      await renamed;
      (await preparing).release();
      loading.dispose();
    });

    it("prepares once the write is done, instead of using up its attempts meanwhile", async () => {
      const { acquire, finish, written, loading, attempts } = await busyTextureFixture();
      const preparing = acquire();
      preparing.catch(() => {});
      await vi.waitFor(() => expect(attempts()).toBeGreaterThan(0));
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(attempts()).toBe(1);
      finish();
      const prepared = await preparing;
      expect(prepared.game.scenes.get("scene")?.name).toBe("Scene");
      prepared.release();
      await written;
      loading.dispose();
    });

    it("gives up with its message when the write does not end, and at once when Play is stopped", async () => {
      const { acquire, finish, written, loading } = await busyTextureFixture();
      vi.useFakeTimers();
      try {
        const controller = new AbortController();
        const outcomes = [expect(acquire(controller.signal)).rejects.toThrow(/abort/i), expect(acquire()).rejects.toThrow("could not stabilize after 3 attempts")] as const;
        await vi.advanceTimersByTimeAsync(100);
        controller.abort();
        await outcomes[0];
        await vi.advanceTimersByTimeAsync(60_000);
        await outcomes[1];
      } finally { vi.useRealTimers(); }
      finish();
      await written;
      loading.dispose();
    });
  });

  it.each(["continuous save", "cancelled save", "decode failure"] as const)("bounds retries for %s and releases every failed scope", async (mode) => {
    const fixture = await sceneSaveDuringCompilationFixture();
    const controller = new AbortController();
    let writes = 0;
    fixture.host.compile.mockImplementation(async () => {
      if (mode === "decode failure") throw new SyntaxError("Invalid graph encoding");
      await fixture.saveScene(`Saved ${++writes}`, writes + 1);
      if (mode === "cancelled save") controller.abort();
      return { bundles: [], diagnostics: [] };
    });
    const request = acquirePlayAssetSources(fixture.host, ["scene"], { consumer: "Play Scene", signal: controller.signal });
    await expect(request).rejects.toThrow(mode === "continuous save" ? "could not stabilize after 3 attempts"
      : mode === "decode failure" ? "Invalid graph encoding" : /abort/i);
    expect(fixture.host.compile).toHaveBeenCalledTimes(mode === "continuous save" ? 3 : 1);
    expect(fixture.scopes.every(scope => vi.mocked(scope.dispose).mock.calls.length === 1)).toBe(true);
    await vi.waitFor(() => expect(fixture.loading.snapshot().temporaryBytes).toBe(0));
    fixture.loading.trim({ force: true });
    expect(fixture.loading.snapshot()).toMatchObject({ sourceBytes: 0, decodedBytes: 0, temporaryBytes: 0, entries: [] });
    fixture.loading.dispose();
  });

  it("reloads console Classes by catalog GUID after path-labelled compiled sources are released", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const path = "assets/LoadLeft.class.hasset";
    const guid = "command-owner-guid";
    const command = { name: "stream_left_load", description: "Load left", category: "game", parameters: [] };
    await storage.writeBinary(path, await encodeHasset({
      header: { guid, name: "LoadLeft.class", type: "Class", parentClass: "DebugCommand", version: 1, engineVersion: "0.0.0", mode: "thin",
        payload: { nodes: [], edges: [] }, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, requiredVariableNames: [], consoleCommand: command },
      chunks: [],
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "console-reload" });
    const compilerOutput: ScriptBundleEntry = {
      assetGuid: path, classId: "LoadLeft", parentClassId: "DebugCommand", command,
      source: 'export async function onCommandRun(ctx) { await Promise.resolve(); ctx.reportCommand(true, "loaded"); }',
      entryPoints: [{ name: "onCommandRun", event: "onCommandRun", isAsync: true }],
      anchors: [{ assetGuid: path, line: 1, column: 1, graphId: "graph", nodeId: "run" }],
    };
    const compile = vi.fn(async () => ({ bundles: [compilerOutput], diagnostics: [] }));
    const host = { registry, project: createEmptyProject("Commands"), createScope: (owner: string) => loading.createScope(owner), compile };
    const messages: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      classAssetGuids: { LoadLeft: guid }, consoleCommands: [{ ...command, classId: "LoadLeft", assetGuid: guid }],
      onCommand: message => messages.push(message),
    });
    try {
      for (let invocation = 0; invocation < 2; invocation++) {
        const completed = runtime.executeConsoleCommandAsync("stream_left_load");
        const request = messages.filter(message => message.type === "assetPreload").at(-1);
        if (!request || request.type !== "assetPreload") throw new Error("Expected a cold console acquisition");
        expect(request.assetGuids).toEqual([guid]);
        const prepared = await acquirePlayAssetSources(host, request.assetGuids, { consumer: request.ownerId, signal: new AbortController().signal });
        try {
          expect(prepared.game.scripts[0]).toMatchObject({ assetGuid: guid, source: compilerOutput.source, anchors: compilerOutput.anchors });
          expect(compilerOutput.assetGuid).toBe(path);
          await runtime.replaceScriptSources(prepared.game.scripts);
          runtime.setAssetLoadStates([{ guid, state: "ready" }]);
          runtime.notifyAssetPreloadResult({ preloadId: request.preloadId, success: true });
          expect(await completed).toEqual({ success: true, output: "loaded" });
          expect(messages.at(-1)).toEqual({ type: "assetPreloadRelease", preloadId: request.preloadId });
        } finally { prepared.release(); }
        await runtime.replaceScriptSources([]);
        runtime.setAssetLoadStates([{ guid, state: "unloaded" }]);
        loading.trim({ force: true });
      }
      expect(compile).toHaveBeenCalledTimes(2);
    } finally { runtime.stop(); loading.dispose(); }
  });

  it("shares compatible scoped compilation across scenes and evicts its code after the final owner", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    for (const id of ["scene-a", "scene-b", "script"]) await storage.writeBinary(`assets/${id}.hasset`, await encodeHasset({
      header: {
        guid: id, name: id, type: id === "script" ? "Class" : "Scene", version: id === "script" ? 1 : SCENE_SCHEMA_VERSION, engineVersion: "0.0.0", mode: "thin",
        dependencies: id === "script" ? [] : ["script"], requiredDependencies: id === "script" ? [] : ["script"], dependencyMetadataVersion: 1, requiredVariableNames: [],
        payload: id === "script" ? { nodes: [], edges: [], members: [] } : { actors: [] },
      }, chunks: [],
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "scripts" });
    const source = "export function start() {}";
    const compile = vi.fn(async () => {
      await Promise.resolve();
      return { bundles: [{ assetGuid: "script", classId: "Shared", source, anchors: [], entryPoints: [] }], diagnostics: [] };
    });
    const host = { registry, project: createEmptyProject("Scripts"), createScope: (owner: string) => loading.createScope(owner), compile };
    const [first, second] = await Promise.all(["scene-a", "scene-b"].map(guid => acquirePlayAssetSources(host, [guid], {
      consumer: guid, signal: new AbortController().signal,
    })));
    expect(compile).toHaveBeenCalledTimes(1);
    expect(second.game.scripts).toBe(first.game.scripts);
    expect(loading.snapshot().entries.find(entry => entry.representation.startsWith("play-scripts:"))?.decodedBytes).toBeGreaterThan(source.length * 2);
    const bundles = second.game.scripts;
    expect(mergePreparedPlaySources([first, second])?.controls.filter(control => control.type === "loadScripts")).toHaveLength(1);
    first.release();
    loading.trim({ force: true });
    expect(first.game.scripts).toEqual([]);
    expect(first.controls).toEqual([]);
    expect(second.game.scripts).toHaveLength(1);
    second.release();
    const warmed = await acquirePlayAssetSources(host, ["scene-a"], { consumer: "Warmed", signal: new AbortController().signal });
    expect(compile).toHaveBeenCalledTimes(1);
    warmed.release();
    loading.trim({ force: true });
    expect(bundles).toEqual([]);
    expect(loading.snapshot().decodedBytes).toBe(0);
    const cold = await acquirePlayAssetSources(host, ["scene-a"], { consumer: "Cold again", signal: new AbortController().signal });
    expect(compile).toHaveBeenCalledTimes(2);
    cold.release(); loading.dispose();
  });

  describe("Play's startup sources", () => {
    async function startupFixture(diagnostics: Array<{ path: string; message: string; nodeId?: string }> = []) {
      const storage = new MemoryStorageAdapter();
      await storage.pickProjectFolder();
      await storage.mkdir("assets");
      for (const id of ["scene", "script", "system"]) await storage.writeBinary(`assets/${id}.hasset`, await encodeHasset({
        header: {
          guid: id, name: id, type: id === "scene" ? "Scene" : "Class", version: id === "scene" ? SCENE_SCHEMA_VERSION : 1, engineVersion: "0.0.0", mode: "thin",
          dependencies: id === "scene" ? ["script"] : [], requiredDependencies: id === "scene" ? ["script"] : [], dependencyMetadataVersion: 1, requiredVariableNames: [],
          payload: id === "scene" ? { actors: [] } : { nodes: [], edges: [], members: [] },
        }, chunks: [],
      }));
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());
      const loading = createRegistryAssetLoadingService(registry, { projectId: "startup" });
      // A compile of every Class of the closure, as Play's compile makes one; diagnostics name their asset by path.
      const compile = vi.fn(async (required: ReadonlySet<string>) => ({
        bundles: ["script", "system"].filter((guid) => required.has(guid))
          .map((guid) => ({ assetGuid: guid, classId: guid, source: `${guid}();`, anchors: [], entryPoints: [] })),
        diagnostics: diagnostics.filter(({ path }) => required.has(path.slice("assets/".length, -".hasset".length)))
          .map(({ path, message, nodeId }) => ({ severity: "error" as const, code: "graph.invalid", message, assetGuid: path, graphId: path, ...(nodeId ? { nodeId } : {}) })),
      }));
      const host = { registry, project: createEmptyProject("Startup"), createScope: (owner: string) => loading.createScope(owner), compile };
      return { loading, host, compile, storage };
    }
    const options = { consumer: "Play Scene", signal: new AbortController().signal };

    it("compiles the project systems' scripts once, for the Scene's set and the session's own", async () => {
      const { loading, host, compile } = await startupFixture();
      const { prepared, persistent } = await acquirePlayStartupSources(host, "scene", ["system"], options);
      expect(compile).toHaveBeenCalledOnce();
      expect([...compile.mock.calls[0]![0]].sort()).toEqual(["scene", "script", "system"]);
      expect(prepared.game.scripts.map((script) => script.classId).sort()).toEqual(["script", "system"]);
      expect(persistent?.required).toEqual(new Set(["system"]));
      expect(persistent?.game.scripts.map((script) => script.classId)).toEqual(["system"]);
      // Leaving the startup Scene releases its set; the session keeps its project systems' scripts.
      prepared.release();
      loading.trim({ force: true });
      expect(persistent?.game.scripts.map((script) => script.source)).toEqual(["system();"]);
      persistent?.release();
      loading.dispose();
    });

    it("prepares a project system's and a Scene's compile errors alike, as diagnostics for Compile Errors", async () => {
      // A Game Instance or subsystem that does not compile reaches Compile Errors and Play Anyway as a Scene's Class does.
      const system = await startupFixture([{ path: "assets/system.hasset", message: "System is broken", nodeId: "call" }]);
      const started = await acquirePlayStartupSources(system.host, "scene", ["system"], options);
      expect(started.prepared.diagnostics).toEqual([expect.objectContaining({ assetGuid: "assets/system.hasset", nodeId: "call", message: "System is broken" })]);
      expect(started.persistent?.game.scripts.map((script) => script.classId)).toEqual(["system"]);
      expect(system.compile).toHaveBeenCalledOnce();
      started.prepared.release(); started.persistent?.release();
      system.loading.dispose();
      const scene = await startupFixture([{ path: "assets/script.hasset", message: "Script is broken" }]);
      const { prepared, persistent } = await acquirePlayStartupSources(scene.host, "scene", ["system"], options);
      expect(prepared.diagnostics.map((entry) => entry.message)).toEqual(["Script is broken"]);
      expect(persistent?.diagnostics).toEqual([]);
      expect(scene.compile).toHaveBeenCalledOnce();
      prepared.release(); persistent?.release();
      scene.loading.dispose();
    });

    it("fails an on-demand acquisition whose closure does not compile with every error at its node, naming what was asked for", async () => {
      const { host, loading } = await startupFixture([
        { path: "assets/script.hasset", message: "script no longer has the function Trigger Appear. Choose another function or delete the node", nodeId: "call-appear" },
        { path: "assets/script.hasset", message: "script no longer has the variable Speed. Choose another variable or delete the node.", nodeId: "get-speed" },
      ]);
      const failure = await acquirePlayAssetSources(host, ["scene"], { consumer: "rt-1", signal: new AbortController().signal })
        .catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(PlayAssetPreparationError);
      // Each error carries its cause only; its advice stays with the node it opens.
      const reason = 'Class "script" does not compile. script no longer has the function Trigger Appear. 1 more compile error.';
      expect(failure).toMatchObject({
        message: `Asset preparation for rt-1 failed: ${reason}`,
        assets: 'Scene "scene"',
        reason,
        diagnostics: [
          { code: "graph.invalid", assetGuid: "assets/script.hasset", graphId: "assets/script.hasset", nodeId: "call-appear",
            message: 'Class "script" does not compile. script no longer has the function Trigger Appear.' },
          { code: "graph.invalid", assetGuid: "assets/script.hasset", graphId: "assets/script.hasset", nodeId: "get-speed",
            message: 'Class "script" does not compile. script no longer has the variable Speed.' },
        ],
      });
      loading.trim({ force: true });
      expect(loading.snapshot().entries).toEqual([]);
      loading.dispose();
    });

    it("compiles the session's set itself when a project system was saved after the Scene's set read it", async () => {
      const { loading, host, compile, storage } = await startupFixture();
      // Saved outside the registry while the Scene's set compiles: the session's set reads it at its new revision.
      compile.mockImplementationOnce(async (required: ReadonlySet<string>) => {
        await storage.writeBinary("assets/system.hasset", await encodeHasset({ header: {
          guid: "system", name: "system", type: "Class", version: 1, engineVersion: "0.0.0", mode: "thin", dependencies: [], requiredDependencies: [],
          dependencyMetadataVersion: 1, requiredVariableNames: [], payload: { nodes: [], edges: [], members: [], saved: true },
        }, chunks: [] }));
        return { bundles: [...required].filter((guid) => guid !== "scene")
          .map((guid) => ({ assetGuid: guid, classId: guid, source: `${guid}(stale);`, anchors: [], entryPoints: [] })), diagnostics: [] };
      });
      const { prepared, persistent } = await acquirePlayStartupSources(host, "scene", ["system"], options);
      expect(compile).toHaveBeenCalledTimes(2);
      expect([...compile.mock.calls[1]![0]]).toEqual(["system"]);
      expect(persistent?.game.scripts.map((script) => script.source)).toEqual(["system();"]);
      prepared.release(); persistent?.release();
      loading.dispose();
    });
  });

  it("keeps compiled scripts across header changes outside the compile catalog and Scene edits that leave its script alone", async () => {
    const fixture = await sceneSaveDuringCompilationFixture();
    const writeTexture = async (quality: number) => {
      await fixture.storage.writeBinary("assets/texture.hasset", await encodeHasset({ header: {
        guid: "texture", name: "Texture", type: "Texture", version: currentFormat("Texture"), engineVersion: "0.0.0", mode: "thin",
        payload: { width: 4, height: 4, compressionQuality: quality }, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1,
      }, chunks: [] }));
      await fixture.registry.reindexPath("assets/texture.hasset");
    };
    await writeTexture(1);
    const options = { consumer: "Play Scene", signal: new AbortController().signal };
    const first = await acquirePlayAssetSources(fixture.host, ["scene"], options);
    expect(fixture.host.compile).toHaveBeenCalledTimes(1);
    const generation = fixture.registry.generation;
    // A background encode commits to an unrelated Texture, and the open Scene gains an actor.
    await writeTexture(2);
    expect(fixture.registry.generation).not.toBe(generation);
    const ref = createDocumentRef("scene", "assets/scene.hasset");
    const edited: OpenDocument = { id: documentId(ref), ref, content: { name: "Original", actors: [createActor("added", "Added", { classId: "script" })] }, dirty: true, layout: null };
    const second = await acquirePlayAssetSources({ ...fixture.host, documentOverrides: playDocumentOverrides(fixture.registry, [edited]) }, ["scene"], options);
    expect(second.game.scenes.get("scene")?.actors.map((actor) => actor.id)).toEqual(["added"]);
    expect(fixture.host.compile).toHaveBeenCalledTimes(1);
    // A SceneScript is compile input.
    const scripted: OpenDocument = { ...edited, content: { ...(edited.content as object), script: { nodes: [], edges: [] } } };
    const third = await acquirePlayAssetSources({ ...fixture.host, documentOverrides: playDocumentOverrides(fixture.registry, [scripted]) }, ["scene"], options);
    expect(fixture.host.compile).toHaveBeenCalledTimes(2);
    first.release(); second.release(); third.release();
    fixture.loading.dispose();
  });

  it("compiles again when a clip the Animation Graph checks read changes, though no graph did", async () => {
    const fixture = await sceneSaveDuringCompilationFixture();
    const play = async (frames: number) => {
      await fixture.storage.writeBinary("assets/walk.hasset", await encodeHasset({ header: {
        guid: "walk", name: "Walk", type: "SpriteAnimation", version: currentFormat("SpriteAnimation"), engineVersion: "0.0.0", mode: "thin",
        payload: { frames: Array.from({ length: frames }, () => ({ spriteGuid: "s", durationMs: 100 })), durationMs: frames * 100 },
        dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1,
      }, chunks: [] }));
      await fixture.registry.reindexPath("assets/walk.hasset");
      (await acquirePlayAssetSources(fixture.host, ["scene"], { consumer: "Play Scene", signal: new AbortController().signal })).release();
      return fixture.host.compile.mock.calls.length;
    };
    expect(await play(1)).toBe(1);
    expect(await play(1)).toBe(1);
    expect(await play(2)).toBe(2);
    fixture.loading.dispose();
  });

  it("compiles again when the project's default Save Game changes, and not for another Save Game", async () => {
    const fixture = await sceneSaveDuringCompilationFixture();
    const writeSaveGame = async (guid: string, field: string) => {
      const path = `assets/${guid}.hasset`;
      await fixture.storage.writeBinary(path, await encodeHasset({ header: {
        guid, name: guid, type: "SaveGame", version: currentFormat("SaveGame"), engineVersion: "0.0.0", mode: "thin",
        payload: { id: guid, schemaVersion: 1, fields: [{ id: "field", name: field, type: "int", default: 0 }] },
        dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1,
      }, chunks: [] }));
      await fixture.registry.reindexPath(path);
    };
    await writeSaveGame("main-save", "Coins");
    await writeSaveGame("other-save", "Coins");
    const play = async (definitionGuid: string, open: OpenDocument[] = []) => {
      const project = createEmptyProject("Saves");
      project.settings.saveGame.definitionGuid = definitionGuid;
      const prepared = await acquirePlayAssetSources(
        { ...fixture.host, project, documentOverrides: playDocumentOverrides(fixture.registry, open) },
        ["scene"], { consumer: "Play Scene", signal: new AbortController().signal });
      prepared.release();
      return fixture.host.compile.mock.calls.length;
    };
    expect(await play("main-save")).toBe(1);
    await writeSaveGame("other-save", "Gems");
    expect(await play("main-save")).toBe(1);
    await writeSaveGame("main-save", "Gems");
    expect(await play("main-save")).toBe(2);
    const ref = createDocumentRef("save-game", "assets/main-save.hasset");
    const unsaved: OpenDocument = { id: documentId(ref), ref, dirty: true, layout: null,
      content: { id: "main-save", schemaVersion: 1, fields: [] } };
    expect(await play("main-save", [unsaved])).toBe(3);
    expect(await play("other-save", [unsaved])).toBe(4);
    fixture.loading.dispose();
  });

  it("reads a Texture's source pixels once its Usage is one that stays uncompressed, whatever encode it keeps", async () => {
    const fixture = await sceneSaveDuringCompilationFixture();
    const options = { consumer: "Play Scene", signal: new AbortController().signal };
    const pixels = new Uint8Array([1, 2, 3]), encoded = new Uint8Array([9, 8]);
    const read: Record<string, unknown> = {};
    for (const usage of ["albedo", "colorGrading", "pixelArt", "ui"]) {
      await fixture.storage.writeBinary("assets/texture.hasset", await encodeHasset({ header: {
        guid: "texture", name: "Texture", type: "Texture", version: currentFormat("Texture"), engineVersion: "0.0.0", mode: "thin",
        payload: { width: 4, height: 4, usage, ktx2ChunkId: "ktx2:albedo" }, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1,
      }, chunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: pixels }, { id: "ktx2:albedo", kind: "ktx2", mime: "image/ktx2", data: encoded }] }));
      await fixture.registry.reindexPath("assets/texture.hasset");
      const acquired = await acquirePlayAssetSources(fixture.host, ["texture"], options);
      read[usage] = [...acquired.game.textureBytes.get("texture")!];
      acquired.release();
    }
    expect(read).toEqual({ albedo: [9, 8], colorGrading: [1, 2, 3], pixelArt: [1, 2, 3], ui: [1, 2, 3] });
    fixture.loading.dispose();
  });

  it("checks the closure's documents at every acquisition, outside the compile's cache, and stops on a content error", async () => {
    const fixture = await sceneSaveDuringCompilationFixture();
    const options = { consumer: "Play Scene", signal: new AbortController().signal };
    const warning = { severity: "warning" as const, code: "enum.missing_member", message: "Scene › Side: …", assetGuid: "assets/scene.hasset", graphId: "scene:assets/scene.hasset" };
    const checkContent = vi.fn(async (documents: readonly { guid: string; payload: Record<string, unknown> }[]): Promise<readonly Diagnostic[]> =>
      (documents.find((document) => document.guid === "scene")?.payload.actors as unknown[]).length > 0 ? [warning] : []);
    const host = { ...fixture.host, checkContent };
    const first = await acquirePlayAssetSources(host, ["scene"], options);
    expect(first.diagnostics).toEqual([]);
    expect(checkContent.mock.calls[0]![0].map((document) => document.guid).sort()).toEqual(["scene", "script"]);
    // The open Scene gains an actor: its script, and so its compile, are unchanged, yet its content is checked again.
    const ref = createDocumentRef("scene", "assets/scene.hasset");
    const edited: OpenDocument = { id: documentId(ref), ref, content: { name: "Original", actors: [createActor("added", "Added", { classId: "script" })] }, dirty: true, layout: null };
    const overrides = playDocumentOverrides(fixture.registry, [edited]);
    const second = await acquirePlayAssetSources({ ...host, documentOverrides: overrides }, ["scene"], options);
    expect(fixture.host.compile).toHaveBeenCalledTimes(1);
    expect(second.diagnostics).toEqual([warning]);
    expect(second.contentDiagnostics).toEqual([warning]);
    // A content error stops an acquisition that takes no compile errors, as one would, worded as what it is.
    const collision = 'Intro: "On Finished" is the name of a built-in Timeline Clip event.';
    checkContent.mockResolvedValue([{ ...warning, severity: "error", code: "timeline.event_name_collision", message: collision }]);
    const failed = acquirePlayAssetSources({ ...host, documentOverrides: overrides }, ["scene"], options);
    await expect(failed).rejects.toMatchObject({ cause: expect.any(PlayContentError),
      reason: `Scene "Original": ${collision}`,
      diagnostics: [expect.objectContaining({ code: "timeline.event_name_collision", message: `Scene "Original": ${collision}` })] });
    await expect(failed).rejects.not.toThrow(/compile/);
    // With a compile error too, each keeps its own wording.
    fixture.host.compile.mockResolvedValueOnce({ bundles: [], diagnostics: [{ severity: "error", code: "type.mismatch", message: "Bad wire.", assetGuid: "assets/script.hasset", graphId: "graph:assets/script.hasset" }] } as never);
    const scripted: OpenDocument = { ...edited, content: { ...(edited.content as object), script: { nodes: [], edges: [] } } };
    await expect(acquirePlayAssetSources({ ...host, documentOverrides: playDocumentOverrides(fixture.registry, [scripted]) }, ["scene"], options)).rejects.toMatchObject({
      cause: expect.any(PlayScriptCompileError),
      diagnostics: [expect.objectContaining({ message: 'Class "Script" does not compile. Bad wire.' }), expect.objectContaining({ message: `Scene "Original": ${collision}` })] });
    first.release(); second.release();
    fixture.loading.dispose();
  });

  it("hands the compile the closure's stored documents, so it does not read its closed Classes again", async () => {
    const fixture = await sceneSaveDuringCompilationFixture();
    const prepared = await acquirePlayAssetSources(fixture.host, ["scene"], { consumer: "Play Scene", signal: new AbortController().signal });
    const [, stored] = fixture.host.compile.mock.calls[0] as unknown as [ReadonlySet<string>, ReadonlyMap<string, { type: string; payload: unknown }>];
    expect(stored.get("script")).toMatchObject({ type: "Class", version: 1, payload: { nodes: [], edges: [] } });
    expect(stored.get("scene")).toMatchObject({ type: "Scene", payload: { name: "Original", actors: [] } });
    prepared.release();
    fixture.loading.dispose();
  });

  it("prepares a Class while other compiles take every place of the asset loader, with a default Save Game to compile against", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const documents = [
      { guid: "script", type: "Class", version: 1, payload: { nodes: [{ id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} }], edges: [], members: [] }, parentClass: "Actor" },
      { guid: "save", type: "SaveGame", version: currentFormat("SaveGame"), payload: { id: "save", schemaVersion: 1, fields: [{ id: "coins", name: "Coins", type: "int", default: 0 }] } },
    ];
    for (const { guid, ...header } of documents) await storage.writeBinary(`assets/${guid}${header.type === "Class" ? ".class" : ""}.hasset`, await encodeHasset({ header: {
      guid, name: guid, engineVersion: "0.0.0", mode: "thin", dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, requiredVariableNames: [], ...header,
    }, chunks: [] }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    // One place, which this compile takes: anything it still read through the loader would wait for itself.
    const loading = createRegistryAssetLoadingService(registry, { projectId: "one-place", budgets: { concurrency: 1 } });
    const project = createEmptyProject("One Place");
    project.settings.saveGame.definitionGuid = "save";
    const playContent = createPlayContentService({
      documents: new DocumentService(),
      project: { guid: "project", plugins: [], registry,
        // As the project service reads a closed document: through the shared loader.
        loadDocument: async (_kind: string, path: string) => {
          const scope = loading.createScope(`Document Read: ${path}`);
          const read = await scope.acquire<RegistryLoadedAsset>(registry.getByPath(path)!.header.guid, undefined, { dependencies: "none" });
          scope.dispose();
          return structuredClone(read.document.payload);
        },
        documentContentFromStored: (_kind: string, stored: { payload: unknown }) => structuredClone(stored.payload),
        guidForPath: (path: string) => registry.getByPath(path)?.header.guid ?? null } as unknown as ProjectService,
      readAssetChunk: async () => null, projectDocument: () => project, onGameScriptsCompiled: () => {},
    });
    const preparing = acquirePlayAssetSources({ registry, project, createScope: (owner) => loading.createScope(owner),
      compile: (required, storedDocuments) => playContent.compileGameScripts(required, [], project, { storedDocuments }) },
    ["script"], { consumer: "Spawn Actor", signal: new AbortController().signal });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 2_000); });
    const prepared = await Promise.race([preparing, waited]);
    clearTimeout(timer);
    expect(prepared?.game.scripts?.map((script) => script.classId)).toEqual(["script"]);
    prepared?.release();
    loading.dispose();
    await preparing.catch(() => undefined);
  });

  it("keeps a Simulation's instrumented scripts and Play's scripts apart in the shared compile cache", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    for (const id of ["scene-a", "script"]) await storage.writeBinary(`assets/${id}.hasset`, await encodeHasset({
      header: {
        guid: id, name: id, type: id === "script" ? "Class" : "Scene", version: id === "script" ? 1 : SCENE_SCHEMA_VERSION, engineVersion: "0.0.0", mode: "thin",
        dependencies: id === "script" ? [] : ["script"], requiredDependencies: id === "script" ? [] : ["script"], dependencyMetadataVersion: 1, requiredVariableNames: [],
        payload: id === "script" ? { nodes: [], edges: [], members: [] } : { actors: [] },
      }, chunks: [],
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "variants" });
    const compiled = (source: string) => vi.fn(async () => ({ bundles: [{ assetGuid: "script", classId: "Shared", source, anchors: [], entryPoints: [] }], diagnostics: [] }));
    const play = { registry, project: createEmptyProject("Variants"), createScope: (owner: string) => loading.createScope(owner), compile: compiled("play();") };
    const simulation = { ...play, traceExecution: true, compile: compiled("simulate(__dbg);") };
    const acquire = async (host: typeof play, consumer: string) => {
      const prepared = await acquirePlayAssetSources(host, ["scene-a"], { consumer, signal: new AbortController().signal });
      const scripts = prepared.game.scripts.map(script => script.source);
      prepared.release();
      return scripts;
    };
    // Each session's scripts stay cached after it ends, as the asset loader keeps them warm until trimmed.
    expect(await acquire(simulation, "Simulation")).toEqual(["simulate(__dbg);"]);
    expect(await acquire(play, "Play")).toEqual(["play();"]);
    expect(await acquire(simulation, "Simulation again")).toEqual(["simulate(__dbg);"]);
    expect(await acquire(play, "Play again")).toEqual(["play();"]);
    expect(simulation.compile).toHaveBeenCalledTimes(1);
    expect(play.compile).toHaveBeenCalledTimes(1);
    loading.dispose();
  });

  it("starts genuine subsystem leaves, the selected Game Instance and every Class named only by a string using only class headers", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    for (const [name, guid, parent] of [
      ["Session", "session", "GameInstance"], ["SystemBase", "base", "GameSubsystem"],
      ["System", "system", "SystemBase"], ["Weather", "weather", "SceneSubsystem"],
      ["Debug", "debug", "DebugCommand"], ["UnusedPrefab", "unused", "Actor"],
      // A tag, an [fx] name or a class: entry names these Classes, which no dependency lists: each starts, a parent too.
      ["ItemTag", "item", "RichText2DDecorator"], ["RareItemTag", "rare", "ItemTag"], ["Tilt", "tilt", "RichText2DLetterEffect"],
      ["Rise", "rise", "RichText2DAppearMode"], ["Snap", "snap", "CustomEasingCurve"], ["HardSnap", "hard", "Snap"],
    ]) await storage.writeBinary(`assets/${name}.class.hasset`, await encodeHasset({
      header: { guid: guid!, name: name!, type: "Class", parentClass: parent, engineVersion: "0.0.0", version: 1, mode: "thin",
        dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, requiredVariableNames: [], payload: {} },
      chunks: [{ id: "document", kind: "document", mime: "application/json", data: new Uint8Array(4000) }],
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const before = storage.getReadMetrics();
    const project = createEmptyProject("Systems");
    project.settings.gameInstanceClass = "Session";
    expect(requiredProjectAssets(registry, project).sort())
      .toEqual(["hard", "item", "rare", "rise", "session", "snap", "system", "tilt", "weather"]);
    expect(storage.getReadMetrics()).toEqual(before);
  });

  it("starts the enabled Scene Layer post-processing passes' Materials and the Textures their parameters name", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const project = createEmptyProject("Layers");
    project.settings.sceneLayerPostProcessStack = [
      { id: "glow-pass", materialGuid: "glow", enabled: true, parameters: { Mask: { kind: "texture", textureAssetGuid: "mask" } } },
      { id: "off-pass", materialGuid: "off", enabled: false },
    ];
    expect(requiredProjectAssets(registry, project).sort()).toEqual(["glow", "mask"]);
  });

  it("prepares the project LUT for a Scene that turns Color Grading on over it while the project has it off, and for no other", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const write = async (guid: string, type: string, payload: Record<string, unknown>, chunks: ChunkInput[] = []) => {
      const { dependencies, requiredDependencies } = collectAssetDependencyMetadata(type, payload);
      return storage.writeBinary(`assets/${guid}.hasset`, await encodeHasset({
        header: { guid, name: guid, type, version: currentFormat(type), engineVersion: "0.0.0", mode: "thin", payload,
          dependencies, requiredDependencies, dependencyMetadataVersion: 1, requiredVariableNames: [] },
        chunks,
      }));
    };
    await write("lut", "Texture", { width: 4, height: 4, usage: "colorGrading" }, [{ id: "pixels", kind: "pixels", mime: "image/png", data: new Uint8Array([1]) }]);
    await write("graded", "Scene", { actors: [], settings: { effectsOverrides: { colorGrading: { enabled: true } } } });
    await write("plain", "Scene", { actors: [] });
    for (const [name, grading] of [["gone-off", { enabled: false, lutTextureGuid: "gone" }], ["gone-unset", { lutTextureGuid: "gone" }]] as const) await write(name, "Scene", { actors: [], settings: { effectsOverrides: { colorGrading: grading } } });
    // Each names the project's LUT and shows none.
    await write("off", "Scene", { actors: [], settings: { effectsOverrides: { colorGrading: { enabled: false, lutTextureGuid: "lut" } } } });
    await write("unset", "Scene", { actors: [], settings: { effectsOverrides: { colorGrading: { lutTextureGuid: "lut" } } } });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "lut" });
    const project = createEmptyProject("LUT");
    project.settings.render.effects!.colorGrading = { enabled: false, lutTextureGuid: "lut" };
    const host = { registry, project, createScope: (owner: string) => loading.createScope(owner), compile: async () => ({ bundles: [], diagnostics: [] }) };
    expect(requiredProjectAssets(registry, project)).toEqual([]);
    const textures = async (guid: string) => {
      const prepared = await acquirePlayAssetSources(host, [guid], { consumer: guid, signal: new AbortController().signal });
      const loaded = [...prepared.game.textureBytes.keys()];
      prepared.release();
      return loaded;
    };
    expect(await textures("graded")).toEqual(["lut"]);
    expect(await textures("plain")).toEqual([]);
    expect([await textures("off"), await textures("unset")]).toEqual([[], []]);
    // With the project's switch on, the Scene without one of its own shows it.
    project.settings.render.effects!.colorGrading.enabled = true;
    expect(await textures("unset")).toEqual(["lut"]);
    // So does every Scene that leaves it to the project, and none that has it off: it is no root of every session.
    expect([await textures("plain"), await textures("off"), requiredProjectAssets(registry, project)]).toEqual([["lut"], [], []]);
    // A project LUT that is gone stops only what shows it.
    project.settings.render.effects!.colorGrading = { enabled: false, lutTextureGuid: "gone" };
    expect([await textures("plain"), await textures("gone-off"), await textures("gone-unset")]).toEqual([[], [], []]);
    await expect(textures("graded")).rejects.toThrow("Project Settings > LUT Texture names an asset that does not exist: gone.");
    loading.dispose();
  });

  it("cancels stalled catalog preparation before acquiring an ownership scope", async () => {
    const registry = new AssetRegistry(new MemoryStorageAdapter());
    vi.spyOn(registry, "getAssetLocator").mockImplementation(() => new Promise(() => undefined));
    const createScope = vi.fn(() => { throw new Error("Catalog preparation should precede ownership"); });
    const controller = new AbortController();
    const loading = acquirePlayAssetSources({
      registry, project: createEmptyProject("Play"), createScope,
      compile: async () => ({ bundles: [], diagnostics: [] }),
    }, ["scene"], { consumer: "Scene", signal: controller.signal });
    controller.abort();
    await expect(loading).rejects.toMatchObject({ name: "AbortError" });
    expect(createScope).not.toHaveBeenCalled();
  });

  it("prepares only a cold command's requested font representation, including the project default", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    await storage.writeBinary("assets/font.hasset", await encodeHasset({
      header: {
        guid: "font", name: "Font", type: "Font", version: 1, engineVersion: "0.0.0", mode: "thin",
        payload: { family: "Test", representations: { facetype: true, source: true } },
        dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1,
      }, chunks: [
        { id: FONT_FACETYPE_CHUNK_ID, kind: "font", mime: "application/json", data: new Uint8Array([123, 125]) },
        { id: "source", kind: "font", mime: "font/ttf", data: new Uint8Array(1000) },
      ],
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "play" });
    const project = createEmptyProject("Play");
    project.settings.fonts.defaultFontGuid = "font";
    const host = { registry, project, createScope: (owner: string) => loading.createScope(owner), compile: async () => ({ bundles: [], diagnostics: [] }) };
    const before = storage.getReadMetrics().actualBytesRead;
    const first = await acquirePlayAssetSources(host, ["font"], {
      consumer: "3D label", signal: new AbortController().signal, fontModes: new Map([["font", new Set(["facetype" as const])]]),
    });
    expect(first.game.fontFacetypeBytes.has("font")).toBe(true);
    expect(first.game.fontBytes.size).toBe(0);
    expect(storage.getReadMetrics().actualBytesRead - before).toBe(2);
    const second = await acquirePlayAssetSources(host, [], {
      consumer: "Default bitmap label", signal: new AbortController().signal, fontModes: new Map([["", new Set(["bitmap" as const])]]),
    });
    expect(second.game.fontBytes.has("font")).toBe(true);
    expect(second.game.fontFacetypeBytes.size).toBe(0);
    expect(second.content).not.toBe(first.content);
    expect(storage.getReadMetrics().actualBytesRead - before).toBe(1002);
    const third = await acquirePlayAssetSources(host, ["font"], {
      consumer: "Second bitmap label", signal: new AbortController().signal, fontModes: new Map([["font", new Set(["bitmap" as const])]]),
    });
    const bitmap = second.sources.fonts?.[0]?.bytes;
    expect(ArrayBuffer.isView(bitmap)).toBe(true);
    if (!bitmap || !ArrayBuffer.isView(bitmap)) throw new Error("Expected a scoped font source view");
    expect(bitmap.buffer).toBe(second.game.fontBytes.get("font")?.buffer);
    expect(third.game.fontBytes.get("font")?.buffer).toBe(bitmap.buffer);
    first.release(); second.release();
    loading.trim({ force: true });
    expect(second.sources.fonts).toEqual([]);
    expect(second.game.fontBytes.size).toBe(0);
    expect(third.sources.fonts?.[0]?.bytes.byteLength).toBe(1000);
    expect(third.game.fontBytes.get("font")?.byteLength).toBe(1000);
    third.release();
    loading.trim({ force: true });
    expect(third.sources.fonts).toEqual([]);
    expect(loading.snapshot()).toMatchObject({ sourceBytes: 0, decodedBytes: 0, entries: [] });
    loading.dispose();
  });

  it("publishes the project's Text 2D font stacks, with fallbacks and the default Font, from every acquisition", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    for (const [guid, family, fallbackGuids] of [["display", "Display", ["body"]], ["body", "Body", []]] as const) {
      await storage.writeBinary(`assets/${guid}.hasset`, await encodeHasset({
        header: {
          guid, name: `${family} Font`, type: "Font", version: 1, engineVersion: "0.0.0", mode: "thin",
          payload: { family, fallbackGuids: [...fallbackGuids], representations: { source: true } },
          dependencies: [...fallbackGuids], requiredDependencies: [...fallbackGuids], dependencyMetadataVersion: 1,
        }, chunks: [{ id: "source", kind: "font", mime: "font/ttf", data: new Uint8Array(100) }],
      }));
    }
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "play" });
    const project = createEmptyProject("Play");
    project.settings.fonts.defaultFontGuid = "body";
    project.settings.fonts.globalFallback = "serif";
    const host = { registry, project, createScope: (owner: string) => loading.createScope(owner), compile: async () => ({ bundles: [], diagnostics: [] }) };
    const signal = new AbortController().signal;
    // The canvas draws the first loaded family of a stack, at that family's own width.
    const widths: Record<string, number> = { Body: 50, Display: 90, serif: 30 };
    const faces = new Set<string>();
    onTestFinished(() => { vi.unstubAllGlobals(); });
    vi.stubGlobal("FontFace", class { family: string; constructor(family: string) { this.family = family; } async load() { faces.add(this.family); return this; } });
    vi.stubGlobal("document", { fonts: { add: () => undefined, delete: (face: { family: string }) => faces.delete(face.family) },
      createElement: () => ({ width: 1, height: 1, getContext: () => ({
        font: "",
        measureText(this: { font: string }) {
          const families = this.font.slice(this.font.indexOf("px") + 2).split(",").map((family) => family.trim().replaceAll('"', ""));
          return { width: widths[families.find((family) => family === "serif" || faces.has(family))!]!, fontBoundingBoxAscent: 80, fontBoundingBoxDescent: 20 };
        },
      }) }) });
    const measured = (source: Awaited<ReturnType<typeof acquirePlayAssetSources>>) => {
      const control = source.controls.find((entry) => entry.type === "loadText2DLayoutFonts");
      return control?.type === "loadText2DLayoutFonts" ? Object.entries(control.fonts!.table.glyphs).map(([stack, variants]) => [stack, variants.map((glyphs) => glyphs.H![0])]) : undefined;
    };
    const display = await acquirePlayAssetSources(host, [], {
      consumer: "Display label", signal, fontModes: new Map([["display", new Set(["bitmap" as const])]]),
    });
    const defaultLabel = await acquirePlayAssetSources(host, [], {
      consumer: "Default label", signal, fontModes: new Map([["", new Set(["bitmap" as const])]]),
    });
    expect(display.sources.assets?.fontCssStackByGuid?.get("display")).toBe('"Display", "Body", serif');
    // Engine source unions keep the last acquisition's default stack, so each one names the default Font.
    expect(display.sources.assets?.fontCssStack).toBe('"Body", serif');
    expect(defaultLabel.sources.assets?.fontCssStack).toBe('"Body", serif');
    // Scene Layer text lays out from each Font's own face: a load measures its own Fonts, and none it did not load.
    expect(measured(display)).toEqual([['"Body", serif', [50, 50, 50, 50]], ['"Display", "Body", serif', [90, 90, 90, 90]]]);
    expect(measured(defaultLabel)).toEqual([['"Body", serif', [50, 50, 50, 50]]]);
    display.release(); defaultLabel.release();
    loading.dispose();
  });

  it("refreshes bounded catalog dependencies before preparing a scene changed outside the registry", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const writeScene = async (required: string[]) => storage.writeBinary("assets/scene.hasset", await encodeHasset({
      header: {
        guid: "scene", name: "Scene", type: "Scene", version: SCENE_SCHEMA_VERSION, engineVersion: "0.0.0", mode: "thin", payload: { actors: [] },
        dependencies: required, requiredDependencies: required, dependencyMetadataVersion: 1,
      }, chunks: [],
    }));
    const model = buildBoxGlbFixture();
    await writeScene(["retired-dependency"]);
    await storage.writeBinary("assets/model.hasset", await encodeHasset({
      header: {
        guid: "model", name: "Model", type: "Model", version: 1, engineVersion: "0.0.0", mode: "thin", payload: {},
        dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1,
      }, chunks: [{ id: "source", kind: "model", mime: "model/gltf-binary", data: model }],
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await writeScene(["model"]); // Watcher notification has not arrived yet.
    const loading = createRegistryAssetLoadingService(registry, { projectId: "play" });
    const prepared = await acquirePlayAssetSources({
      registry, project: createEmptyProject("Play"), createScope: owner => loading.createScope(owner),
      compile: async () => ({ bundles: [], diagnostics: [] }),
    }, ["scene"], { consumer: "Scene", signal: new AbortController().signal });
    expect(prepared.required).toEqual(new Set(["scene", "model"]));
    expect(prepared.game.modelBytes.get("model")).toEqual(model);
    expect(registry.accountedPayloadBytes).toBe(model.byteLength);
    expect(storage.getReadMetrics().fullReads).toBe(0);
    prepared.release();
    loading.dispose();
  });

  it("selects active font/audio representations and shares model decoding across different scene instances", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const write = async (guid: string, type: string, payload: Record<string, unknown>, chunks: ChunkInput[], required: string[] = []) => {
      await storage.writeBinary(`assets/${guid}.hasset`, await encodeHasset({
        header: {
          guid, name: guid, type, version: currentFormat(type), engineVersion: "0.0.0", mode: "thin", payload,
          dependencies: required, requiredDependencies: required, dependencyMetadataVersion: 1, requiredVariableNames: [],
        }, chunks,
      }));
    };
    const document = new TextEncoder().encode(JSON.stringify({ name: "Scene", actors: [{
      id: "text", name: "Label", components: [{ id: "label", classId: "Text3DComponent", properties: { fontAssetGuid: "font" } }],
    }, {
      id: "rock", name: "Rock", components: [{ id: "mesh", classId: "MeshComponent", properties: { assetGuid: "model", collisionMode: "complex" } }],
    }] }));
    for (const id of ["scene-a", "scene-b"]) await write(id, "Scene", {}, [
      { id: "document", kind: "document", mime: "application/json", data: document },
      { id: "navmesh", kind: "navmesh", mime: "application/octet-stream", data: new Uint8Array([1, 2, 3]) },
      { id: "audioReverb", kind: "audio-reverb", mime: "application/octet-stream", data: new Uint8Array([4, 5]) },
    ], ["model", "audio", "font"]);
    const model = buildBoxGlbFixture();
    await write("model", "Model", {}, [{ id: "source", kind: "model", mime: "model/gltf-binary", data: model }]);
    await write("audio", "Audio", { clips: [
      { chunkId: "source", name: "One", weight: 1 }, { chunkId: "second", name: "Two", weight: 1 },
    ] }, [
      { id: "source", kind: "audio", mime: "audio/wav", data: new Uint8Array([1, 2]) },
      { id: "second", kind: "audio", mime: "audio/wav", data: new Uint8Array([3, 4, 5]) },
      { id: "unused", kind: "audio", mime: "audio/wav", data: new Uint8Array(1000) },
    ]);
    await write("font", "Font", { family: "Test", representations: { facetype: true, source: true } }, [
      { id: FONT_FACETYPE_CHUNK_ID, kind: "font", mime: "application/json", data: new Uint8Array([123, 125]) },
      { id: "source", kind: "font", mime: "font/ttf", data: new Uint8Array(1000) },
    ]);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "play" });
    const host = {
      registry, project: createEmptyProject("Play"), createScope: (owner: string) => loading.createScope(owner),
      compile: async () => ({ bundles: [], diagnostics: [] }),
    };
    const before = storage.getReadMetrics().actualBytesRead;
    const first = await acquirePlayAssetSources(host, ["scene-a"], { consumer: "Scene A", signal: new AbortController().signal });
    expect(storage.getReadMetrics().actualBytesRead - before).toBe(document.byteLength + model.byteLength + 12);
    expect(first.audioChunks.get("audio")?.get("second")).toEqual(new Uint8Array([3, 4, 5]));
    expect(first.game.fontBytes.size).toBe(0);
    expect(first.game.fontFacetypeBytes.has("font")).toBe(true);
    expect(first.content.complexMeshes.get("model")?.positions).toHaveLength(8 * 3);
    // The runtime fallback reuses the up-front result instead of cooking again.
    expect(await first.cookComplexCollision("model")).toBe(first.content.complexMeshes.get("model"));
    const second = await acquirePlayAssetSources(host, ["scene-b"], { consumer: "Scene B", signal: new AbortController().signal });
    expect(second.content.complexMeshes.get("model")).toBe(first.content.complexMeshes.get("model"));
    expect(storage.getReadMetrics().actualBytesRead - before).toBe(document.byteLength * 2 + model.byteLength + 17);
    const merged = mergePreparedPlaySources([first, second])!;
    expect(merged.game.scenes.size).toBe(2);
    expect(merged.content.complexMeshes.get("model")).toBe(second.content.complexMeshes.get("model"));
    expect(merged.controls.some((control) => control.type === "loadModels")).toBe(true);
    first.release();
    loading.trim({ force: true });
    expect(first.content.complexMeshes.size).toBe(0);
    expect(first.content.navmeshByScene.size).toBe(0);
    expect(first.content.audioReverbByScene.size).toBe(0);
    expect(first.content.navmeshBytes).toBeNull();
    expect(first.content.audioReverbBytes).toBeNull();
    expect(first.sources.audioLibrary?.audio.size).toBe(0);
    expect(second.content.complexMeshes.get("model")?.positions).toHaveLength(8 * 3);
    expect(second.content.navmeshBytes).toEqual(new Uint8Array([1, 2, 3]));
    expect(second.content.audioReverbBytes).toEqual(new Uint8Array([4, 5]));
    expect(second.sources.audioLibrary?.audio.has("audio")).toBe(true);
    second.release();
    loading.trim({ force: true });
    expect(second.content.complexMeshes.size).toBe(0);
    expect(second.content.navmeshByScene.size).toBe(0);
    expect(second.content.audioReverbByScene.size).toBe(0);
    expect(loading.snapshot()).toMatchObject({ sourceBytes: 0, decodedBytes: 0, temporaryBytes: 0, entries: [] });
    expect(emptyPlaySourceControls()).toContainEqual({ type: "loadModels", models: [], complexMeshes: [] });
    loading.dispose();
  });

  it("gives Play the closure's root motion tracks scaled by their Model's import scale, reading an Animation outside it only when loaded on demand", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    await storage.writeBinary("assets/model.hasset", await encodeHasset({
      header: {
        guid: "model", name: "model", type: "Model", version: currentFormat("Model"), engineVersion: "0.0.0", mode: "thin",
        payload: { importScale: 2 }, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, requiredVariableNames: [],
      },
      chunks: [{ id: "source", kind: "model", mime: "model/gltf-binary", data: buildBoxGlbFixture() }],
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    // Death_A's hips as the editor samples them, and hand-made tracks. `slide` and `wave` are outside the Play closure,
    // as an Animation only a slot plays is; `wave` has no root motion.
    const fall = extractAnimationRootMotion(new Uint8Array(readFileSync(new URL(
      "../../../../engine-content/kaykit-assets/Adventurers/Rig_Medium_General.glb", import.meta.url))), "Death_A", "hips")!;
    const motions = new Map<string, AnimationRootMotion | undefined>([
      ["fall", fall],
      ["dodge", { bone: "pelvis", track: { durationMs: 100, stepMs: 50, x: [0, 0.5, 1], z: [0, 0.25, 0.5], yaw: [0, 10, 20] } }],
      ["turn", { bone: "root", track: { durationMs: 50, stepMs: 50, x: [0, -1], z: [0, 3], yaw: [0, 90] } }],
      ["slide", { bone: "hips", track: { durationMs: 50, stepMs: 50, x: [0, 0.5], z: [0, -1], yaw: [0, 0] } }],
      ["wave", undefined],
    ]);
    for (const [guid, rootMotion] of motions) {
      await registry.createAsset("project", `${guid}.hasset`, {
        type: "Animation", name: guid, guid, version: currentFormat("Animation"), dependencies: ["model"], chunks: [],
        payload: { ...normalizeAnimationPayload({ clipName: guid, modelGuid: "model", durationMs: 100, ...(rootMotion ? { rootMotion } : {}) }) },
      });
    }
    // `fall` retargeted onto a Model of another Import Scale, which its travel follows.
    await registry.createAsset("project", "big.hasset", {
      type: "Model", name: "big", guid: "big", version: currentFormat("Model"), dependencies: [], payload: { importScale: 5 },
      chunks: [{ id: "source", kind: "model", mime: "model/gltf-binary", data: buildBoxGlbFixture() }],
    });
    await registry.createAsset("project", "bigFall.hasset", {
      type: "Animation", name: "bigFall", guid: "bigFall", version: currentFormat("Animation"), dependencies: ["big", "fall"], chunks: [],
      payload: { ...normalizeAnimationPayload({ clipName: "fall", modelGuid: "big", sourceAnimationGuid: "fall", durationMs: 100, rootMotion: fall }) },
    });
    // Each Animation's document chunk read, by its position in the file.
    const documentReads = new Map<string, number>();
    const documentAt = new Map(await Promise.all([...motions.keys()].map(async (guid) => {
      const { header, locator } = await readAssetCatalog(storage, `assets/${guid}.hasset`);
      const entry = header.chunks.find((chunk) => chunk.id === "document")!;
      return [`${locator.path}@${locator.payloadOffset + (entry.locator as { inline: { offset: number } }).inline.offset}`, guid] as const;
    })));
    const read = storage.readBinaryRange.bind(storage);
    vi.spyOn(storage, "readBinaryRange").mockImplementation((path, offset, ...rest) => {
      const guid = documentAt.get(`${path}@${offset}`);
      if (guid) documentReads.set(guid, (documentReads.get(guid) ?? 0) + 1);
      return read(path, offset, ...rest);
    });
    const loading = createRegistryAssetLoadingService(registry, { projectId: "root-motion" });
    const host = {
      registry, project: createEmptyProject("Root Motion"), createScope: (owner: string) => loading.createScope(owner),
      compile: async () => ({ bundles: [], diagnostics: [] }),
    };
    const signal = new AbortController().signal;
    const prepared = await acquirePlayAssetSources(host, ["model", "fall", "dodge", "turn", "bigFall"], { consumer: "Play", signal });
    const catalog = new Map(playAnimClipCatalog(registry.list(), prepared.content.animClipCatalog)
      .map((entry) => [entry.guid, entry.rootMotion]));

    // Play start reads the closure's documents once each, and none outside it.
    expect(Object.fromEntries(documentReads)).toEqual({ fall: 1, dodge: 1, turn: 1 });
    const doubled = ({ bone, track }: AnimationRootMotion) => ({
      bone, track: { ...track, x: track.x.map((value) => value * 2), z: track.z.map((value) => value * 2) },
    });
    expect(catalog.get("dodge")).toEqual({ bone: "pelvis", track: { durationMs: 100, stepMs: 50, x: [0, 1, 2], z: [0, 0.5, 1], yaw: [0, 10, 20] } });
    expect(catalog.get("turn")).toEqual({ bone: "root", track: { durationMs: 50, stepMs: 50, x: [0, -2], z: [0, 6], yaw: [0, 90] } });
    expect(catalog.get("fall")).toEqual(doubled(fall));
    expect(catalog.get("bigFall")!.track!.z.at(-1)).toBeCloseTo(fall.track.z.at(-1)! * 5, 5);
    // Outside the closure: listed, with no track until a slot loads it on demand.
    expect(catalog.has("slide")).toBe(true);
    expect(catalog.get("slide")).toBeUndefined();
    expect(catalog.has("wave")).toBe(true);
    expect(catalog.get("wave")).toBeUndefined();
    // The on-demand load reads its document once and brings its scaled track.
    const loaded = await acquirePlayAssetSources(host, ["slide"], { consumer: "Play Slot Animation", signal });
    expect(loaded.content.animClipCatalog.find((entry) => entry.guid === "slide")?.rootMotion)
      .toEqual({ bone: "hips", track: { durationMs: 50, stepMs: 50, x: [0, 1], z: [0, -2], yaw: [0, 0] } });
    // A clip never played (`wave`) is never read.
    expect(Object.fromEntries(documentReads)).toEqual({ fall: 1, dodge: 1, turn: 1, slide: 1 });
    loaded.release();
    prepared.release();
    loading.dispose();
  });

  it("loads an Animation a slot plays on demand after a streamed Scene, with its clip bound and its root motion track", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    await storage.writeBinary("assets/model.hasset", await encodeHasset({
      header: {
        guid: "model", name: "model", type: "Model", version: currentFormat("Model"), engineVersion: "0.0.0", mode: "thin",
        payload: { importScale: 2 }, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, requiredVariableNames: [],
      },
      chunks: [{ id: "source", kind: "model", mime: "model/gltf-binary", data: buildBoxGlbFixture() }],
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const rootMotion = { bone: "hips", track: { durationMs: 50, stepMs: 50, x: [0, 0.5], z: [0, -1], yaw: [0, 0] } };
    await registry.createAsset("project", "throw.hasset", {
      type: "Animation", name: "Throw", guid: "throw", version: currentFormat("Animation"), dependencies: [], chunks: [],
      payload: { ...normalizeAnimationPayload({ clipName: "Throw", modelGuid: "model", durationMs: 50, rootMotion }) },
    });
    // The Scene's script names the Animation only on Play Slot Animation's pin, as the Feature Test's Knight plays Throw.
    await registry.createAsset("project", "room.hasset", {
      type: "Scene", name: "Room", guid: "room", version: currentFormat("Scene"), dependencies: [], chunks: [], payload: { name: "Room", actors: [] },
    });
    await registry.createAsset("project", "scene.hasset", {
      type: "Scene", name: "Scene", guid: "scene", version: currentFormat("Scene"), dependencies: [], chunks: [],
      payload: { name: "Scene", actors: [], script: { nodes: [
        { id: "play", type: "anim.actor.playSlotAnimation", data: { "default:animation": "throw", "default:slotName": "UpperBody" } },
      ], edges: [], members: [] } },
    });
    const documentReads = new Map<string, number>();
    const throwDocument = await (async () => {
      const { header, locator } = await readAssetCatalog(storage, "assets/throw.hasset");
      const entry = header.chunks.find((chunk) => chunk.id === "document")!;
      return `${locator.path}@${locator.payloadOffset + (entry.locator as { inline: { offset: number } }).inline.offset}`;
    })();
    const read = storage.readBinaryRange.bind(storage);
    vi.spyOn(storage, "readBinaryRange").mockImplementation((path, offset, ...rest) => {
      if (`${path}@${offset}` === throwDocument) documentReads.set("throw", (documentReads.get("throw") ?? 0) + 1);
      return read(path, offset, ...rest);
    });
    const loading = createRegistryAssetLoadingService(registry, { projectId: "slot-clip" });
    const host = {
      registry, project: createEmptyProject("Slot Clip"), createScope: (owner: string) => loading.createScope(owner),
      compile: async () => ({ bundles: [], diagnostics: [] }),
    };
    const signal = new AbortController().signal;
    // Play's startup: the Scene's closure (the Soft clip stays out) and the session catalog, which reads no document.
    const startup = await acquirePlayAssetSources(host, ["scene"], { consumer: "Play", signal });
    expect(startup.required.has("throw")).toBe(false);
    playAnimClipCatalog(registry.list(), startup.content.animClipCatalog);
    expect(documentReads.size).toBe(0);
    // A streamed Scene joins, then Play Slot Animation loads its clip on demand (the runtime's `prepareAssets`).
    const room = await acquirePlayAssetSources(host, ["room"], { consumer: "Stream", signal });
    const clip = await acquirePlayAssetSources(host, ["throw"], { consumer: "Play Slot Animation", signal });
    const content = mergePreparedPlaySources([startup, room, clip])!.controls.find((control) => control.type === "loadSceneContent");

    // The source union the runtime then takes holds the clip with its track, in the Model's units (import scale 2).
    expect(content?.type === "loadSceneContent" ? (content.animClipCatalog as readonly AnimClipCatalogEntry[] | undefined)?.find((entry) => entry.guid === "throw")?.rootMotion : null).toEqual(
      { bone: "hips", track: { durationMs: 50, stepMs: 50, x: [0, 1], z: [0, -2], yaw: [0, 0] } });
    // The renderer binds the Model's Throw group to the Animation a slot names.
    expect(clip.sources.assets?.modelClipAnimationGuids?.get("model")?.get("Throw")).toBe("throw");
    expect(clip.game.modelBytes.has("model")).toBe(true);
    // Once, by the on-demand load.
    expect(Object.fromEntries(documentReads)).toEqual({ throw: 1 });
    for (const set of [startup, room, clip]) set.release();
    loading.dispose();
  });

  it("cooks no collision for a Model without Complex Collision until the runtime asks for it", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const scene = new TextEncoder().encode(JSON.stringify({ name: "Scene", actors: [{
      id: "crate", name: "Crate", components: [{ id: "mesh", classId: "MeshComponent", properties: { assetGuid: "model", collisionMode: "simple" } }],
    }] }));
    await storage.writeBinary("assets/scene.hasset", await encodeHasset({
      header: { guid: "scene", name: "scene", type: "Scene", version: SCENE_SCHEMA_VERSION, engineVersion: "0.0.0", mode: "thin", payload: {},
        dependencies: ["model"], requiredDependencies: ["model"], dependencyMetadataVersion: 1 },
      chunks: [{ id: "document", kind: "document", mime: "application/json", data: scene }],
    }));
    await storage.writeBinary("assets/model.hasset", await encodeHasset({
      header: { guid: "model", name: "model", type: "Model", version: 1, engineVersion: "0.0.0", mode: "thin", payload: {},
        dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1 },
      chunks: [{ id: "source", kind: "model", mime: "model/gltf-binary", data: buildBoxGlbFixture() }],
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "play" });
    const prepared = await acquirePlayAssetSources({
      registry, project: createEmptyProject("Play"), createScope: owner => loading.createScope(owner),
      compile: async () => ({ bundles: [], diagnostics: [] }),
    }, ["scene"], { consumer: "Scene", signal: new AbortController().signal });
    expect(prepared.content.complexMeshes.size).toBe(0);
    const loadModels = prepared.controls.find((control) => control.type === "loadModels");
    expect(loadModels?.type === "loadModels" ? loadModels.complexMeshes ?? [] : null).toEqual([]);
    const cooked = await prepared.cookComplexCollision("model");
    expect(cooked?.positions).toHaveLength(8 * 3);
    expect(await prepared.cookComplexCollision("model")).toBe(cooked);
    expect(await prepared.cookComplexCollision("not-prepared")).toBeNull();
    prepared.release();
    expect(await prepared.cookComplexCollision("model")).toBeNull();
    loading.dispose();
  });

  it("cooks Complex Collision for a meshopt-compressed Model, waiting for the decoder itself", async () => {
    // Nothing in this file loads the meshopt decoder: a cook that did not wait would report no mesh.
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const scene = new TextEncoder().encode(JSON.stringify({ name: "Scene", actors: [{
      id: "crate", name: "Crate", components: [{ id: "mesh", classId: "MeshComponent", properties: { assetGuid: "model", collisionMode: "complex" } }],
    }] }));
    await storage.writeBinary("assets/scene.hasset", await encodeHasset({
      header: { guid: "scene", name: "scene", type: "Scene", version: SCENE_SCHEMA_VERSION, engineVersion: "0.0.0", mode: "thin", payload: {},
        dependencies: ["model"], requiredDependencies: ["model"], dependencyMetadataVersion: 1 },
      chunks: [{ id: "document", kind: "document", mime: "application/json", data: scene }],
    }));
    await storage.writeBinary("assets/model.hasset", await encodeHasset({
      header: { guid: "model", name: "model", type: "Model", version: 1, engineVersion: "0.0.0", mode: "thin", payload: {},
        dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1 },
      chunks: [{ id: "source", kind: "model", mime: "model/gltf-binary", data: await meshoptBoxGlb("required") }],
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "play" });
    const prepared = await acquirePlayAssetSources({
      registry, project: createEmptyProject("Play"), createScope: owner => loading.createScope(owner),
      compile: async () => ({ bundles: [], diagnostics: [] }),
    }, ["scene"], { consumer: "Scene", signal: new AbortController().signal });
    const mesh = prepared.content.complexMeshes.get("model");
    expect(Array.from(mesh?.positions ?? []).map(Math.abs)).toEqual(new Array(24).fill(50));
    expect(mesh?.indices).toHaveLength(36);
    prepared.release();
    loading.dispose();
  });

  it("lets Play Sound accept Audio from every merged acquisition, not only the first", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const write = async (guid: string, type: string, payload: Record<string, unknown>, chunks: ChunkInput[], required: string[] = []) =>
      storage.writeBinary(`assets/${guid}.hasset`, await encodeHasset({
        header: { guid, name: guid, type, version: currentFormat(type), engineVersion: "0.0.0", mode: "thin", payload,
          dependencies: required, requiredDependencies: required, dependencyMetadataVersion: 1, requiredVariableNames: [] },
        chunks,
      }));
    await write("system", "Class", { nodes: [], edges: [] }, []);
    await write("scene", "Scene", { actors: [] }, [], ["audio"]);
    await write("audio", "Audio", { clips: [{ chunkId: "source", name: "One", weight: 1 }] },
      [{ id: "source", kind: "audio", mime: "audio/wav", data: new Uint8Array([1, 2]) }]);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "play" });
    const host = { registry, project: createEmptyProject("Play"), createScope: (owner: string) => loading.createScope(owner),
      compile: async () => ({ bundles: [], diagnostics: [] }) };
    // Play acquires project systems before the Scene, so the first set has no Audio.
    const systems = await acquirePlayAssetSources(host, ["system"], { consumer: "Systems", signal: new AbortController().signal });
    const scene = await acquirePlayAssetSources(host, ["scene"], { consumer: "Scene", signal: new AbortController().signal });
    const content = mergePreparedPlaySources([systems, scene])!.controls.find((control) => control.type === "loadSceneContent");
    expect(content?.type === "loadSceneContent" ? content.audioAssetGuids : null).toEqual(["audio"]);
    expect(systems.game.manifest.assets.map((entry) => entry.guid)).toEqual(["system"]);
    systems.release(); scene.release(); loading.dispose();
  });

  it("gives the game the Global Parameter Collections of every merged acquisition, not only the first", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const write = async (guid: string, type: string, payload: Record<string, unknown>, required: string[] = []) =>
      storage.writeBinary(`assets/${guid}.hasset`, await encodeHasset({
        header: { guid, name: guid, type, version: currentFormat(type), engineVersion: "0.0.0", mode: "thin", payload,
          dependencies: required, requiredDependencies: required, dependencyMetadataVersion: 1, requiredVariableNames: [] },
        chunks: [],
      }));
    for (const guid of ["wind", "tide"]) await write(guid, "GlobalParameterCollection",
      { parameters: [{ id: "strength", name: "Strength", type: "float", defaultValue: [2] }] });
    await write("first", "Scene", { actors: [] }, ["wind"]);
    await write("second", "Scene", { actors: [] }, ["tide"]);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "play" });
    const host = { registry, project: createEmptyProject("Play"), createScope: (owner: string) => loading.createScope(owner),
      compile: async () => ({ bundles: [], diagnostics: [] }) };
    const acquire = (guid: string) => acquirePlayAssetSources(host, [guid], { consumer: guid, signal: new AbortController().signal });
    const collections = (controls: readonly ControlMessage[]) => controls.flatMap((control) =>
      control.type === "loadSceneContent" ? Object.keys(control.globalParameterCatalog ?? {}) : []);
    const live = [await acquire("first")];
    const controls = createMergedPlaySourceControls(() => live);
    expect(collections(controls())).toEqual(["wind"]);
    // The Scene the game changes to joins the live sets, then the first one leaves them.
    live.push(await acquire("second"));
    expect(collections(controls())).toEqual(["wind", "tide"]);
    expect(collections(mergePreparedPlaySources(live)!.controls)).toEqual(["wind", "tide"]);
    expect(Object.keys(live[0]!.content.globalParameterCatalog)).toEqual(["wind"]);
    live.shift()!.release();
    expect(collections(controls())).toEqual(["tide"]);
    live[0]!.release();
    loading.dispose();
  });

  it("merges overlapping acquisitions once per GUID and rebuilds controls only when the live sets change", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const write = async (guid: string, type: string, payload: Record<string, unknown>, chunks: ChunkInput[], required: string[] = []) =>
      storage.writeBinary(`assets/${guid}.hasset`, await encodeHasset({
        header: { guid, name: guid, type, version: currentFormat(type), engineVersion: "0.0.0", mode: "thin", payload,
          dependencies: required, requiredDependencies: required, dependencyMetadataVersion: 1, requiredVariableNames: [] },
        chunks,
      }));
    await write("system", "Class", { nodes: [], edges: [] }, []);
    await write("scene", "Scene", { actors: [] }, [], ["audio"]);
    await write("audio", "Audio", { clips: [{ chunkId: "source", name: "One", weight: 1 }] },
      [{ id: "source", kind: "audio", mime: "audio/wav", data: new Uint8Array([1, 2]) }]);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "play" });
    const host = { registry, project: createEmptyProject("Play"), createScope: (owner: string) => loading.createScope(owner),
      compile: async () => ({ bundles: [], diagnostics: [] }) };
    const acquire = (guids: string[]) => acquirePlayAssetSources(host, guids, { consumer: guids.join(), signal: new AbortController().signal });
    const sets = [await acquire(["system"]), await acquire(["scene"]), await acquire(["audio", "system"])];
    const guidsOf = (set: (typeof sets)[number]) => set.game.manifest.assets.map((entry) => entry.guid);
    const merged = mergePreparedPlaySources(sets)!;
    // Each GUID appears once, at the position of its first appearance across the sets.
    expect(merged.game.manifest.assets.map((entry) => entry.guid)).toEqual([...new Set(sets.flatMap(guidsOf))]);
    expect(merged.game.manifest.assets.map((entry) => entry.guid)).toEqual(expect.arrayContaining(["system", "scene", "audio"]));

    const live = new Set(sets);
    const controls = createMergedPlaySourceControls(() => live);
    const first = controls();
    expect(controls()).toBe(first);
    live.delete(sets[2]);
    const afterRelease = controls();
    expect(afterRelease).not.toBe(first);
    expect(controls()).toBe(afterRelease);
    // Appending a subset set back onto the union reuses the existing controls reference in O(delta).
    live.add(sets[2]);
    expect(controls()).toBe(afterRelease);
    // A sound the Scene already holds, ending: the union it added nothing to stays as it is.
    live.delete(sets[2]);
    expect(controls()).toBe(afterRelease);
    // Once the sets it repeated go, what it alone still holds is merged from it.
    live.add(sets[2]);
    controls();
    live.delete(sets[1]);
    const audioOf = (messages: ReturnType<typeof controls>) => messages.flatMap((message) => message.type === "loadSceneContent" ? message.assetGuids : []);
    expect(audioOf(controls())).toContain("audio");
    expect(audioOf(controls())).not.toContain("scene");
    live.clear();
    expect(controls()).toEqual(emptyPlaySourceControls());
    for (const set of sets) set.release();
    loading.dispose();
  });
});

/** A Scene requiring a Class, a Model with one source chunk and a Material whose payload is its document chunk. */
async function preparedSetFixture(options: { budgets?: Partial<AssetLoadingBudgets>; extraModels?: Record<string, Uint8Array> } = {}) {
  const storage = new MemoryStorageAdapter();
  await storage.pickProjectFolder();
  await storage.mkdir("assets");
  const write = async (guid: string, type: string, payload: Record<string, unknown>, chunks: ChunkInput[], required: string[] = []) =>
    storage.writeBinary(`assets/${guid}.hasset`, await encodeHasset({
      header: { guid, name: guid, type, version: currentFormat(type), engineVersion: "0.0.0", mode: "thin", payload,
        dependencies: required, requiredDependencies: required, dependencyMetadataVersion: 1, requiredVariableNames: [] },
      chunks,
    }));
  const model = buildBoxGlbFixture();
  const extraModels = Object.entries(options.extraModels ?? {});
  await write("scene", "Scene", { name: "Scene", actors: [] }, [], ["script", "model", "material", ...extraModels.map(([guid]) => guid)]);
  await write("script", "Class", { nodes: [], edges: [] }, []);
  for (const [guid, data] of [["model", model] as const, ...extraModels]) {
    await write(guid, "Model", {}, [{ id: "source", kind: "model", mime: "model/gltf-binary", data }]);
  }
  const writeMaterial = (name: string) => write("material", "Material", {}, [{
    id: "document", kind: "document", mime: "application/json", data: new TextEncoder().encode(JSON.stringify({ name, nodes: [], edges: [] })),
  }]);
  await writeMaterial("Stone");
  const registry = new AssetRegistry(storage);
  await registry.mountRoot(projectContentRoot());
  // No retention window: whatever is not kept is gone at the next trim.
  const loading = createRegistryAssetLoadingService(registry, { projectId: "prepared", budgets: { retentionMs: 0, ...options.budgets } });
  const compile = vi.fn(async () => ({
    bundles: [{ assetGuid: "script", classId: "Script", source: "export function start() {}", anchors: [], entryPoints: [] }], diagnostics: [],
  }));
  /** One Play session's host over the project's loader, as editor Play builds it. */
  const session = (): PlayAssetSourceHost => ({
    registry, project: createEmptyProject("Prepared"), compile, verifiedRevisions: new Map(),
    createScope: (owner) => loading.createScope(owner, { keep: true }),
  });
  /** Payload chunks read since `from` (a payload loader request id), by path. */
  const payloadReadsSince = (from: number) => registry.payloadLoader.snapshot().recentRequests
    .filter((request) => request.id > from).map((request) => request.path);
  return { storage, registry, loading, model, session, writeMaterial, payloadReadsSince };
}

describe("Play prepared sets", () => {
  const options = (consumer: string) => ({ consumer, signal: new AbortController().signal });

  it("serves a slot from what its session prepared without reading storage, and reads an asset saved since", async () => {
    const fixture = await preparedSetFixture();
    const host = fixture.session();
    const startup = await acquirePlayAssetSources(host, ["scene"], options("Play Scene"));
    const before = fixture.storage.getReadMetrics();
    const slot = await acquirePlayAssetSources(host, ["script", "model", "material"], options("Spawn Actor"));
    expect(fixture.storage.getReadMetrics()).toEqual(before);
    expect(slot.game.modelBytes.get("model")).toEqual(fixture.model);
    expect(slot.content.materialDocuments.get("material")?.name).toBe("Stone");
    expect(slot.game.scripts.map((script) => script.classId)).toEqual(["Script"]);
    const reads = [startup, slot].map((set) => set.coverage.current());
    // An editor save during the session indexes a new revision: the next slot reads that asset, and only that one.
    await fixture.writeMaterial("Granite");
    await fixture.registry.reindexPath("assets/material.hasset");
    const requests = fixture.registry.payloadLoader.snapshot().requests;
    const later = await acquirePlayAssetSources(host, ["model", "material"], options("Scene Layer"));
    // What was read before no longer stands in for a load now, which finds the new one.
    expect([reads, startup.coverage.current(), slot.coverage.current(), later.coverage.current()]).toEqual([[true, true], false, false, true]);
    expect(later.content.materialDocuments.get("material")?.name).toBe("Granite");
    expect(fixture.payloadReadsSince(requests)).toEqual(["assets/material.hasset"]);
    // Non-script closures skip host.compile and reuse the cached installed Blob reference for unchanged Model bytes.
    const compileSpy = vi.spyOn(host, "compile");
    compileSpy.mockClear();
    const modelOnly = await acquirePlayAssetSources(host, ["model"], options("Static Prop"));
    expect(compileSpy).not.toHaveBeenCalled();
    expect(modelOnly.sources.assets?.modelSources?.get("model")).toBe(startup.sources.assets?.modelSources?.get("model"));
    startup.release(); slot.release(); later.release(); modelOnly.release();
    fixture.loading.dispose();
  });

  it("prepares a closure whose source files together exceed the temporary budget each of them fits", async () => {
    // Three 40 KiB Models against a 64 KiB temporary budget: each read fits, their sum does not. Packing the
    // content reads no source, so it must not be charged for all of it.
    const source = (fill: number) => new Uint8Array(40 * 1024).fill(fill);
    const fixture = await preparedSetFixture({
      budgets: { temporaryBytes: 64 * 1024 }, extraModels: { rock: source(1), tree: source(2), wall: source(3) },
    });
    const prepared = await acquirePlayAssetSources(fixture.session(), ["scene"], options("Play Scene"));
    expect([...prepared.game.modelBytes.keys()].sort()).toEqual(["model", "rock", "tree", "wall"]);
    expect(prepared.game.modelBytes.get("wall")).toEqual(source(3));
    expect(prepared.content.materialDocuments.get("material")?.name).toBe("Stone");
    prepared.release();
    fixture.loading.dispose();
  });

  it("keeps a stopped session's sources, so the next Play reads only the asset that changed, at its new revision", async () => {
    const fixture = await preparedSetFixture();
    const first = await acquirePlayAssetSources(fixture.session(), ["scene"], options("Play Scene"));
    expect(first.content.materialDocuments.get("material")?.name).toBe("Stone");
    first.release();
    // Stop, then longer than the retention window passes.
    fixture.loading.trim();
    // Changed outside the editor, before any rescan: the next session still checks each catalog against storage.
    await fixture.writeMaterial("Granite");
    const requests = fixture.registry.payloadLoader.snapshot().requests;
    const second = await acquirePlayAssetSources(fixture.session(), ["scene"], options("Play Scene"));
    expect(second.content.materialDocuments.get("material")?.name).toBe("Granite");
    expect(second.game.modelBytes.get("model")).toEqual(fixture.model);
    expect(fixture.payloadReadsSince(requests)).toEqual(["assets/material.hasset"]);
    second.release();
    fixture.loading.trim({ force: true });
    expect(fixture.loading.snapshot()).toMatchObject({ sourceBytes: 0, decodedBytes: 0, entries: [] });
    fixture.loading.dispose();
  });
});

describe("Play source reads overlap without changing order", () => {
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const FONT_COUNT = 6;
  const facetype = (index: number) => new TextEncoder().encode(`{"font":${index}}`);

  /** A Scene whose 3D labels use `FONT_COUNT` fonts; each font has one distinct facetype chunk. */
  async function fontFleet() {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const fonts = Array.from({ length: FONT_COUNT }, (_, index) => `font-${index}`);
    await storage.writeBinary("assets/scene.hasset", await encodeHasset({ header: {
      guid: "scene", name: "Scene", type: "Scene", version: SCENE_SCHEMA_VERSION, engineVersion: "0.0.0", mode: "thin",
      payload: { name: "Scene", actors: [{ id: "labels", name: "Labels", classId: "Actor",
        components: fonts.map((font) => ({ id: font, classId: "Text3DComponent", properties: { fontAssetGuid: font } })) }] },
      dependencies: fonts, requiredDependencies: fonts, dependencyMetadataVersion: 1,
    }, chunks: [] }));
    for (const [index, guid] of fonts.entries()) await storage.writeBinary(`assets/${guid}.hasset`, await encodeHasset({
      header: { guid, name: guid, type: "Font", version: 1, engineVersion: "0.0.0", mode: "thin", payload: { family: guid },
        dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1 },
      chunks: [{ id: FONT_FACETYPE_CHUNK_ID, kind: "font", mime: "application/json", data: facetype(index) }],
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "fleet" });
    const host = { registry, project: createEmptyProject("Fleet"), createScope: (owner: string) => loading.createScope(owner),
      compile: async () => ({ bundles: [], diagnostics: [] }) };
    /** Delay each font's chunk read and report how many reads were in flight together. */
    const delayChunkReads = (delayOf: (guid: string) => number, fail?: (guid: string) => boolean) => {
      const read = registry.readLocatedChunk.bind(registry);
      const state = { inFlight: 0, peak: 0 };
      vi.spyOn(registry, "readLocatedChunk").mockImplementation(async (guid, chunkId, ...rest) => {
        if (chunkId !== FONT_FACETYPE_CHUNK_ID) return read(guid, chunkId, ...rest);
        state.peak = Math.max(state.peak, ++state.inFlight);
        try {
          await sleep(delayOf(guid));
          if (fail?.(guid)) throw new Error(`cannot read ${guid}`);
          return await read(guid, chunkId, ...rest);
        } finally { state.inFlight--; }
      });
      return state;
    };
    return { registry, loading, host, delayChunkReads };
  }

  it("reads several assets' chunks at once, within the loader cap, yet fills the game in required order", async () => {
    const { loading, host, delayChunkReads } = await fontFleet();
    // font-5 is first in required order and the slowest to read, so completions arrive in reverse.
    const reads = delayChunkReads((guid) => 5 + Number(guid.slice(5)) * 3);
    const prepared = await acquirePlayAssetSources(host, ["scene"], { consumer: "Labels", signal: new AbortController().signal });
    // The stack pops the last (sorted) dependency first.
    const requiredOrder = ["scene", "font-5", "font-4", "font-3", "font-2", "font-1", "font-0"];
    expect([...prepared.required]).toEqual(requiredOrder);
    expect([...prepared.game.fontFacetypeBytes.keys()]).toEqual(requiredOrder.slice(1));
    for (const [guid, bytes] of prepared.game.fontFacetypeBytes) expect(bytes).toEqual(facetype(Number(guid.slice(5))));
    expect(reads.peak).toBeGreaterThan(1);
    expect(reads.peak).toBeLessThanOrEqual(4);
    prepared.release();
    loading.dispose();
  });

  it("moves a load's progress with each document it reads and then with each asset's chunks, to the end", async () => {
    const { loading, host } = await fontFleet();
    const reported: Array<{ completed: number; total: number }> = [];
    const prepared = await acquirePlayAssetSources(host, ["scene"], { consumer: "Labels", signal: new AbortController().signal, onProgress: (progress) => reported.push(progress) });
    // The Scene and its six Fonts: a document and its chunks each.
    expect(reported).toEqual(Array.from({ length: 14 }, (_, index) => ({ completed: index + 1, total: 14 })));
    prepared.release();
    loading.dispose();
  });

  it("reports the failure first in required order, not the one that happened first, and releases every read", async () => {
    const { loading, host, delayChunkReads } = await fontFleet();
    // font-1 fails at once; font-5 (earlier in required order) fails later.
    delayChunkReads((guid) => guid === "font-5" ? 40 : 1, (guid) => guid === "font-5" || guid === "font-1");
    const request = acquirePlayAssetSources(host, ["scene"], { consumer: "Labels", signal: new AbortController().signal });
    await expect(request).rejects.toThrow("cannot read font-5");
    await vi.waitFor(() => expect(loading.snapshot().temporaryBytes).toBe(0));
    loading.trim({ force: true });
    expect(loading.snapshot()).toMatchObject({ sourceBytes: 0, decodedBytes: 0, temporaryBytes: 0, entries: [] });
    loading.dispose();
  });

  /**
   * A Scene requiring 24 Materials. Catalog locator reads made while the closure is walked (before the
   * host creates its ownership scope) are counted; each takes `delayOf(guid)` and may fail.
   */
  async function materialFleet(delayOf: (guid: string) => number, failOn?: (guid: string) => boolean) {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const materials = Array.from({ length: 24 }, (_, index) => `material-${String(index).padStart(2, "0")}`);
    await storage.writeBinary("assets/scene.hasset", await encodeHasset({ header: {
      guid: "scene", name: "Scene", type: "Scene", version: SCENE_SCHEMA_VERSION, engineVersion: "0.0.0", mode: "thin",
      payload: { name: "Scene", actors: [] }, dependencies: materials, requiredDependencies: materials, dependencyMetadataVersion: 1,
    }, chunks: [] }));
    for (const guid of materials) await storage.writeBinary(`assets/${guid}.hasset`, await encodeHasset({ header: {
      guid, name: guid, type: "Material", version: MATERIAL_PAYLOAD_VERSION, engineVersion: "0.0.0", mode: "thin",
      payload: { name: guid, nodes: [], edges: [] }, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1,
    }, chunks: [] }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "materials" });
    const walk = { reads: [] as string[], inFlight: 0, peak: 0, over: false };
    const locate = registry.getAssetLocator.bind(registry);
    vi.spyOn(registry, "getAssetLocator").mockImplementation(async (guid, ...rest) => {
      const counted = !walk.over;
      if (counted) { walk.reads.push(guid); walk.peak = Math.max(walk.peak, ++walk.inFlight); }
      try {
        await sleep(delayOf(guid));
        if (failOn?.(guid)) throw new Error(`cannot locate ${guid}`);
        return await locate(guid, ...rest);
      } finally { if (counted) walk.inFlight--; }
    });
    const host = { registry, project: createEmptyProject("Materials"),
      createScope: (owner: string) => { walk.over = true; return loading.createScope(owner); },
      compile: async () => ({ bundles: [], diagnostics: [] }) };
    return { materials, loading, host, walk };
  }

  it("resolves catalog locators concurrently during the walk but never more than its bound, and still validates in order", async () => {
    const { materials, loading, host, walk } = await materialFleet(() => 3);
    const prepared = await acquirePlayAssetSources(host, ["scene"], { consumer: "Scene", signal: new AbortController().signal });
    expect([...prepared.required]).toEqual(["scene", ...[...materials].reverse()]);
    expect(walk.reads).toHaveLength(25);
    // Only the walk is counted: a one-at-a-time walk would peak at 1.
    expect(walk.peak).toBeGreaterThan(1);
    expect(walk.peak).toBeLessThanOrEqual(8);
    prepared.release();
    loading.dispose();
  });

  it("starts no further catalog read once the walk has failed", async () => {
    // material-23 is the first asset the walk visits after the Scene; it fails while the others are still being read.
    const { loading, host, walk } = await materialFleet((guid) => guid === "scene" ? 1 : guid === "material-23" ? 5 : 40,
      (guid) => guid === "material-23");
    await expect(acquirePlayAssetSources(host, ["scene"], { consumer: "Scene", signal: new AbortController().signal }))
      .rejects.toThrow("cannot locate material-23");
    const atFailure = walk.reads.length;
    // The Scene, one full batch of eight and, at most, the one read that took the failed read's slot in the
    // turn the failure propagated; the other 15 Materials were still queued.
    expect(atFailure).toBeLessThanOrEqual(10);
    await sleep(120);
    expect(walk.reads).toHaveLength(atFailure);
    loading.dispose();
  });
});

type FixtureAsset = { guid: string; name: string; type: string; path: string; payload: Record<string, unknown>; requires?: string[]; requiresClasses?: string[]; parentClass?: string; chunked?: boolean };

/** A project whose catalogs name the given required dependencies; `chunked` stores the payload in its document chunk. */
async function missingAssetFixture(assets: readonly FixtureAsset[]) {
  const storage = new MemoryStorageAdapter();
  await storage.pickProjectFolder();
  await storage.mkdir("assets");
  for (const asset of assets) {
    const requires = asset.requires ?? [];
    await storage.writeBinary(asset.path, await encodeHasset({ header: {
      guid: asset.guid, name: asset.name, type: asset.type, version: currentFormat(asset.type), engineVersion: "0.0.0", mode: "thin",
      payload: asset.chunked ? {} : asset.payload, dependencies: requires, requiredDependencies: requires, dependencyMetadataVersion: 1,
      ...(asset.requiresClasses ? { classReferences: asset.requiresClasses, requiredClassReferences: asset.requiresClasses } : {}),
      ...(asset.type === "Class" ? { parentClass: asset.parentClass ?? "Actor", requiredVariableNames: [] } : {}),
    }, chunks: asset.chunked ? [{ id: "document", kind: "document", mime: "application/json", data: new TextEncoder().encode(JSON.stringify(asset.payload)) }] : [] }));
  }
  const registry = new AssetRegistry(storage);
  await registry.mountRoot(projectContentRoot());
  const loading = createRegistryAssetLoadingService(registry, { projectId: "missing" });
  const compile = vi.fn(async () => ({ bundles: [], diagnostics: [] }));
  const host = { registry, project: createEmptyProject("Missing"), createScope: (owner: string) => loading.createScope(owner), compile };
  return { storage, registry, loading, host };
}

const richText = (actorId: string, actorName: string, text: string) => ({
  id: actorId, name: actorName, classId: "Actor", components: [{ id: "rich", classId: "2DRichTextComponent", properties: { text } }],
});
const MAIN = { guid: "main", name: "Main", type: "Scene", path: "assets/Main.hasset" };
const HUD = { guid: "hud", name: "HUD", type: "SceneLayer", path: "assets/HUD.hasset" };

describe("Play missing required assets", () => {
  const options = { consumer: "Play Scene", signal: new AbortController().signal };

  it.each([
    {
      where: "a Scene Layer's 2D Rich Text image",
      assets: [
        { ...MAIN, payload: { name: "Main", actors: [] }, requires: ["hud"] },
        { ...HUD, payload: { name: "HUD", actors: [richText("dialogue", "Dialogue", "Hi [img=MISSING_ID size=14] there")] }, requires: ["MISSING_ID"], chunked: true },
      ],
      referrers: [MAIN, HUD],
      location: { actorId: "dialogue", actorName: "Dialogue", componentId: "rich", componentClassId: "2DRichTextComponent", property: "text" },
      message: "2D Rich Text on \"Dialogue\" in Scene Layer \"HUD\" uses an asset that does not exist: MISSING_ID (Text).",
      diagnostic: { assetGuid: "hud", graphId: "scene-layer:assets/HUD.hasset", actorId: "dialogue", componentId: "rich" },
    },
    {
      where: "a Scene's 2D Rich Text image",
      assets: [{ ...MAIN, payload: { name: "Main", actors: [richText("sign", "Sign", "[img=MISSING_ID]")] }, requires: ["MISSING_ID"] }],
      referrers: [MAIN],
      location: { actorId: "sign", actorName: "Sign", componentId: "rich", componentClassId: "2DRichTextComponent", property: "text" },
      message: "2D Rich Text on \"Sign\" in Scene \"Main\" uses an asset that does not exist: MISSING_ID (Text).",
      diagnostic: { assetGuid: "main", graphId: "scene:assets/Main.hasset", actorId: "sign", componentId: "rich" },
    },
    {
      where: "a Class prefab's 2D Rich Text image",
      assets: [
        { ...MAIN, payload: { name: "Main", actors: [] }, requires: ["hero"] },
        { guid: "hero", name: "Hero", type: "Class", path: "assets/Hero.class.hasset", requires: ["MISSING_ID"],
          payload: { nodes: [], edges: [], components: [{ id: "label", classId: "2DRichTextComponent", properties: { text: "[b][img=MISSING_ID][/b]" } }] } },
      ],
      referrers: [MAIN, { guid: "hero", name: "Hero", type: "Class", path: "assets/Hero.class.hasset" }],
      location: { componentId: "label", componentClassId: "2DRichTextComponent", property: "text" },
      message: "2D Rich Text in Class \"Hero\" uses an asset that does not exist: MISSING_ID (Text).",
      diagnostic: { assetGuid: "hero", graphId: "graph:assets/Hero.class.hasset", componentId: "label" },
    },
    {
      where: "a component property that names the asset as its whole value",
      assets: [{ ...MAIN, requires: ["MISSING_ID"], payload: { name: "Main", actors: [{ id: "wall", name: "Wall", classId: "Actor",
        components: [{ id: "mesh", classId: "MeshComponent", properties: { meshKind: "box", materialGuid: "MISSING_ID" } }] }] } }],
      referrers: [MAIN],
      location: { actorId: "wall", actorName: "Wall", componentId: "mesh", componentClassId: "MeshComponent", property: "materialGuid" },
      message: "Mesh on \"Wall\" in Scene \"Main\" uses an asset that does not exist: MISSING_ID (Material).",
      diagnostic: { assetGuid: "main", graphId: "scene:assets/Main.hasset", actorId: "wall", componentId: "mesh" },
    },
  ])("fails Play preparation naming what uses a missing asset and where: $where", async ({ assets, referrers, location, message, diagnostic }) => {
    const { host, loading } = await missingAssetFixture(assets);
    const preparing = acquirePlayAssetSources(host, ["main"], options);
    await expect(preparing).rejects.toThrow(message);
    expect(await requiredAssetFailure(preparing)).toMatchObject({
      code: "play.missing_asset", guid: "MISSING_ID", referrers, location,
      problems: [{ code: "play.missing_asset", guid: "MISSING_ID", referrers, location,
        diagnostic: { severity: "error", code: "play.missing_asset", message, nodeId: undefined, ...diagnostic } }],
    });
    expect(host.compile).not.toHaveBeenCalled();
    expect(loading.snapshot().entries).toEqual([]);
    loading.dispose();
  });

  it.each([["closed", false], ["open", true]])("names what uses a Class that does not exist, and the extension that has it, with the documents %s", async (_state, open) => {
    const assets: FixtureAsset[] = [
      { ...MAIN, requires: ["tutor"], requiresClasses: ["Vanished"], payload: { name: "Main", actors: [
        { id: "vase", name: "Vanished", classId: "Actor", components: [] }, { id: "gone", name: "Goblin", classId: "Vanished", components: [] },
      ] } },
      { guid: "tutor", name: "TutorLayer", type: "Class", path: "assets/TutorLayer.class.hasset", requiresClasses: ["DialoguePlayer", "Vanished"],
        payload: { nodes: [{ id: "make", type: "object.create", position: { x: 0, y: 0 }, data: { "default:class": "DialoguePlayer" } }], edges: [] } },
    ];
    const { registry, host, loading } = await missingAssetFixture(assets);
    const documents = assets.map((asset) => {
      const ref = createDocumentRef(asset.type === "Scene" ? "scene" : "graph", asset.path);
      // An open Scene names what its working copy uses; its Hero reaches TutorLayer as the saved dependency does.
      const actors = asset.type === "Scene" ? [...asset.payload.actors as object[], { id: "hero", name: "Hero", classId: "TutorLayer", components: [] }] : undefined;
      return { id: documentId(ref), ref, content: { ...asset.payload, ...(actors ? { actors } : {}) } as never, dirty: false, layout: null };
    });
    const preparing = acquirePlayAssetSources({
      ...host, documentOverrides: playDocumentOverrides(registry, open ? documents : []),
      offExtensionWith: (ref) => ref === "DialoguePlayer" ? { name: "Dialogue", on: false } : null,
    }, ["main"], options);
    const failure = await requiredAssetFailure(preparing);
    expect(failure!.problems).toMatchObject([
      { code: "play.missing_asset", guid: "Vanished", location: { actorId: "gone", actorName: "Goblin" },
        message: "\"Goblin\" in Scene \"Main\" uses a Class that does not exist: Vanished.",
        diagnostic: { assetGuid: "main", actorId: "gone" } },
      { code: "play.missing_asset", guid: "DialoguePlayer", location: { nodeId: "make" },
        message: "Class \"TutorLayer\" uses a Class that does not exist: DialoguePlayer. It belongs to the extension \"Dialogue\", which is off. Turn it on in Project Settings > Project Extensions.",
        diagnostic: { assetGuid: "tutor", nodeId: "make" } },
    ]);
    expect(failure!.problems).toHaveLength(2);
    loading.dispose();
  });

  it("asks for distinct names when a Class a Scene uses is several assets", async () => {
    const goblin = { name: "Goblin", type: "Class", payload: { nodes: [], edges: [] } };
    const { host, loading } = await missingAssetFixture([
      { ...MAIN, requiresClasses: ["Goblin"], payload: { name: "Main", actors: [{ id: "gone", name: "Enemy", classId: "Goblin", components: [] }] } },
      { ...goblin, guid: "goblin-a", path: "assets/a/Goblin.class.hasset" }, { ...goblin, guid: "goblin-b", path: "assets/b/Goblin.class.hasset" },
    ]);
    await expect(acquirePlayAssetSources(host, ["main"], options))
      .rejects.toThrow("\"Enemy\" in Scene \"Main\" uses a Class that several assets are: Goblin. Give them distinct names.");
    loading.dispose();
  });

  it("names the Project Setting when a Play root does not exist", async () => {
    const { host, loading } = await missingAssetFixture([]);
    host.project.settings.startupSceneGuid = "MISSING_SCENE";
    const preparing = acquirePlayAssetSources(host, ["MISSING_SCENE"], options);
    const message = "Project Settings > Startup Scene names an asset that does not exist: MISSING_SCENE.";
    await expect(preparing).rejects.toThrow(message);
    expect(await requiredAssetFailure(preparing)).toMatchObject({
      code: "play.missing_asset", guid: "MISSING_SCENE", referrers: [], location: null,
      problems: [{ diagnostic: { severity: "error", code: "play.missing_asset", message, assetGuid: "", graphId: "Project Settings" } }],
    });
    loading.dispose();
  });

  it.each(["2DTextComponent", "2DDropdownComponent"])("names the Default Font setting, not the Scene, when a %s without a Font needs one that does not exist", async (classId) => {
    const label = { id: "title", name: "Title", classId: "Actor", components: [{ id: "label", classId, properties: { text: "Hi", fontAssetGuid: null } }] };
    const { host, loading } = await missingAssetFixture([{ ...MAIN, payload: { name: "Main", actors: [label] } }]);
    host.project.settings.fonts.defaultFontGuid = "MISSING_FONT";
    const preparing = acquirePlayAssetSources(host, ["main"], options);
    const message = "Project Settings > Default Font names an asset that does not exist: MISSING_FONT.";
    await expect(preparing).rejects.toThrow(message);
    expect(await requiredAssetFailure(preparing)).toMatchObject({
      guid: "MISSING_FONT", referrers: [MAIN], location: null, problems: [{ diagnostic: { message, graphId: "Project Settings" } }],
    });
    loading.dispose();
  });

  it("starts a Game Instance Class the settings name only when it exists, and reports one that does not", async () => {
    const { registry, host, loading } = await missingAssetFixture([]);
    host.project.settings.gameInstanceClass = "Vanished";
    expect(requiredProjectAssets(registry, host.project)).toEqual(["Vanished"]);
    await expect(acquirePlayAssetSources(host, requiredProjectAssets(registry, host.project), options))
      .rejects.toThrow("Project Settings > Game Instance names a Class that does not exist: Vanished.");
    host.project.settings.gameInstanceClass = "GameInstance";
    expect(requiredProjectAssets(registry, host.project)).toEqual([]);
    loading.dispose();
  });

  it("reports every missing asset of the walk in one failure", async () => {
    const { host, loading } = await missingAssetFixture([
      { ...MAIN, payload: { name: "Main", actors: [richText("sign", "Sign", "[img=FIRST]"), { id: "wall", name: "Wall", classId: "Actor",
        components: [{ id: "mesh", classId: "MeshComponent", properties: { materialGuid: "SECOND" } }] }] }, requires: ["FIRST", "SECOND"] },
    ]);
    const failure = await requiredAssetFailure(acquirePlayAssetSources(host, ["main"], options));
    expect(failure).toMatchObject({ code: "play.missing_asset", guid: "SECOND" });
    expect(failure!.problems.map((problem) => problem.message)).toEqual([
      "Mesh on \"Wall\" in Scene \"Main\" uses an asset that does not exist: SECOND (Material).",
      "2D Rich Text on \"Sign\" in Scene \"Main\" uses an asset that does not exist: FIRST (Text).",
    ]);
    loading.dispose();
  });

  it("reports a required asset whose stored document cannot be read as unreadable, naming what uses it", async () => {
    const { storage, host, loading } = await missingAssetFixture([
      { ...MAIN, requires: ["broken"], payload: { name: "Main", actors: [{ id: "wall", name: "Wall", classId: "Actor",
        components: [{ id: "mesh", classId: "MeshComponent", properties: { materialGuid: "broken" } }] }] } },
      { guid: "broken", name: "Broken", type: "Material", path: "assets/Broken.hasset", payload: { name: "Broken", nodes: [], edges: [] }, chunked: true },
    ]);
    // The document chunk is cut short after the catalog was indexed.
    const bytes = await storage.readBinary("assets/Broken.hasset");
    const at = new TextDecoder().decode(bytes).lastIndexOf("{\"name\":\"Broken\"");
    bytes.set(new TextEncoder().encode("#"), at);
    await storage.writeBinary("assets/Broken.hasset", bytes);
    const failure = await requiredAssetFailure(acquirePlayAssetSources(host, ["main"], options));
    expect(failure).toBeInstanceOf(PlayRequiredAssetError);
    expect(failure).toMatchObject({ code: "play.unreadable_asset", guid: "broken", referrers: [MAIN],
      location: { actorId: "wall", componentId: "mesh", property: "materialGuid" } });
    expect((failure as Error).message).toMatch(/^Mesh on "Wall" in Scene "Main" \(Material\) uses Material "Broken" \(assets\/Broken\.hasset\), which could not be read: ./);
    loading.dispose();
  });

  it("searches the open working document, not the stored one, for the reference", async () => {
    const { registry, host, loading } = await missingAssetFixture([
      { ...MAIN, payload: { name: "Main", actors: [] }, requires: ["hud"] },
      { ...HUD, payload: { name: "HUD", actors: [richText("stored", "Stored", "[img=MISSING_ID]")] }, requires: ["MISSING_ID"], chunked: true },
    ]);
    const ref = createDocumentRef("scene-layer", HUD.path);
    const open: OpenDocument = { id: documentId(ref), ref, dirty: true, layout: null,
      content: { name: "HUD", actors: [richText("stored", "Stored", "Hello"), richText("edited", "Edited", "[img=MISSING_ID size=8]")] } };
    const preparing = acquirePlayAssetSources({ ...host, documentOverrides: playDocumentOverrides(registry, [open]) }, ["main"], options);
    await expect(preparing).rejects.toThrow("2D Rich Text on \"Edited\" in Scene Layer \"HUD\" uses an asset that does not exist: MISSING_ID (Text).");
    expect(await requiredAssetFailure(preparing)).toMatchObject({ location: { actorId: "edited", componentId: "rich", property: "text" } });
    loading.dispose();
  });
});

describe("Play Behaviour Trees", () => {
  /** A Scene whose NPC runs `tree` with the Blackboard given on its component, and Blackboards `board-a` and `board-b`. */
  async function treeFixture(tree: BehaviourTreeDocument, componentBlackboard: string | null) {
    const documents: Array<{ guid: string; type: string; payload: unknown }> = [
      { guid: "scene", type: "Scene", payload: { name: "Scene", actors: [createActor("npc", "Npc", { components: [
        { id: "bt", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree", blackboardGuid: componentBlackboard } }] })] } },
      { guid: "tree", type: "BehaviourTree", payload: tree },
      { guid: "board-a", type: "Blackboard", payload: createDefaultBlackboard("A") },
      { guid: "board-b", type: "Blackboard", payload: createDefaultBlackboard("B") },
    ];
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    for (const { guid, type, payload } of documents) {
      const stored = payload as Record<string, unknown>;
      await storage.writeBinary(`assets/${guid}.hasset`, await encodeHasset({ header: {
        guid, name: guid, type, version: type === "Scene" ? SCENE_SCHEMA_VERSION : currentFormat(type), engineVersion: "0.0.0", mode: "thin",
        payload: stored, ...collectAssetDependencyMetadata(type, stored), dependencyMetadataVersion: 1,
      }, chunks: [] }));
    }
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "trees" });
    return { registry, loading };
  }

  it.each([
    ["over the tree's own", "board-a"],
    ["for a tree without one", null],
  ])("loads the Blackboard set on the component %s", async (_case, treeBlackboard) => {
    const { registry, loading } = await treeFixture({ ...createDefaultBehaviourTree("tree"), blackboardGuid: treeBlackboard }, "board-b");
    const host: PlayAssetSourceHost = { registry, project: createEmptyProject("Trees"), createScope: (owner) => loading.createScope(owner),
      compile: async () => ({ bundles: [], diagnostics: [] }) };
    const prepared = await acquirePlayAssetSources(host, ["scene"], { consumer: "Play Scene", signal: new AbortController().signal });
    const loaded = prepared.controls.flatMap((control) => control.type === "loadBehaviourTrees" ? control.blackboards ?? [] : []);
    expect(loaded.map((entry) => entry.guid)).toContain("board-b");
    prepared.release();
    loading.dispose();
  });

  it.each([
    ["clears the errors of a tree fixed since the last one", true],
    ["blocks on an error made since the last one", false],
  ])("checks the trees at each Play, which %s, without compiling scripts again", async (_case, brokenFirst) => {
    const fixed = createDefaultBehaviourTree("tree");
    const broken: BehaviourTreeDocument = { ...fixed, nodes: fixed.nodes.filter((node) => node.id !== "task")
      .map((node) => node.id === "sequence" ? { ...node, children: [] } : node) };
    const { registry, loading } = await treeFixture(brokenFirst ? broken : fixed, null);
    const project = createEmptyProject("Trees");
    const playContent = createPlayContentService({
      documents: new DocumentService(),
      project: { guid: "project", plugins: [], registry,
        loadDocument: async (_kind: string, path: string) => structuredClone(registry.getByPath(path)!.header.payload),
        documentContentFromStored: (_kind: string, stored: { payload: unknown }) => structuredClone(stored.payload),
        guidForPath: (path: string) => registry.getByPath(path)?.header.guid ?? null } as unknown as ProjectService,
      readAssetChunk: async () => null, projectDocument: () => project, onGameScriptsCompiled: () => {},
    });
    const compile = vi.fn(playContent.compileGameScripts);
    // One press of Play with the tree open and edited to `tree`, or as saved.
    const play = async (tree?: BehaviourTreeDocument) => {
      const ref = createDocumentRef("behaviour-tree", "assets/tree.hasset");
      const open = tree ? [{ id: documentId(ref), ref, content: structuredClone(tree) as unknown as Record<string, unknown>, dirty: true, layout: null }] : [];
      const host: PlayAssetSourceHost = { registry, project, documentOverrides: playDocumentOverrides(registry, open),
        createScope: (owner) => loading.createScope(owner, { keep: true }),
        compile: (required, storedDocuments) => compile(required, open, project, { storedDocuments }),
        checkContent: playContent.checkPlayContent };
      const { prepared } = await acquirePlayStartupSources(host, "scene", [], { consumer: "Play Scene", signal: new AbortController().signal });
      prepared.release();
      return prepared.diagnostics.filter(isBlockingError).map((entry) => [entry.severity, entry.code, entry.assetGuid, entry.graphId]);
    };
    const problem = ["error", "bt.composite_empty", "assets/tree.hasset", "behaviour-tree:assets/tree.hasset"];
    expect(await play()).toEqual(brokenFirst ? [problem] : []);
    expect(await play(brokenFirst ? fixed : broken)).toEqual(brokenFirst ? [] : [problem]);
    expect(compile).toHaveBeenCalledTimes(1);
    loading.dispose();
  });
});

describe("Play Scene Layer documents", () => {
  it("normalizes a Scene Layer once as Play reads it, and creating its instances normalizes nothing", async () => {
    const { host, loading } = await missingAssetFixture([
      { ...MAIN, payload: { name: "Main", actors: [], settings: { sceneLayers: [{ assetGuid: "hud", zOrder: 0 }] } }, requires: ["hud"] },
      // As stored: a plain Actor class and a world-only component, which a Scene Layer never runs.
      { ...HUD, payload: { name: "HUD", actors: [{ id: "banner", name: "Banner", classId: "Actor", components: [
        { id: "save", classId: "SaveGameComponent", properties: {} },
        { id: "label", classId: "2DTextComponent", properties: { text: "Hi" } },
      ] }] } },
    ]);
    vi.mocked(normalizeSceneLayer).mockClear();
    const prepared = await acquirePlayAssetSources(host, ["main"], { consumer: "Play Scene", signal: new AbortController().signal });
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: prepared.game.scenes.get("main"),
      playSceneGuid: "main", sceneLayerLibrary: Object.fromEntries(prepared.game.sceneLayers) });
    try {
      expect(normalizeSceneLayer).toHaveBeenCalledTimes(1);
      runtime.realizePlayWorld();
      const scripted = runtime.createSceneLayer("hud", 1);
      const banner = runtime.getWorld().findActor(`${scripted?.guid}:banner`);
      expect(banner?.classId).toBe("SceneLayerActor");
      expect(banner?.components.map((component) => component.classId)).toEqual(["2DTextComponent"]);
      expect(runtime.getWorld().getSceneLayers()).toHaveLength(2);
      expect(normalizeSceneLayer).toHaveBeenCalledTimes(1);
    } finally { runtime.stop(); prepared.release(); loading.dispose(); }
  });

  it("plays closed Scenes and Scene Layers with their Class and Prefab instances as the templates are now", async () => {
    const row = (id: string, classId: string, properties: Record<string, unknown>, parentId: string | null = null) => ({ id, classId, properties, parentId });
    const panel = row("panel", "2DPanelComponent", { marginLeft: 0.1, marginRight: 0.1 });
    const label = row("label", "2DTextComponent", { text: "HP" }, "panel");
    const box = row("box", "MeshComponent", { meshKind: "box" });
    // Each instance as saved before its template changed: the Bar had no label, the Crate a box, the Rock nothing.
    const baked = (actorId: string, source: ReturnType<typeof row>, properties = source.properties) =>
      ({ id: `${actorId}-${source.classId}-1`, classId: source.classId, sourceId: source.id, properties, parentId: null });
    const ROCK = { guid: "rock", name: "Rock", type: "Prefab", path: "assets/Rock.prefab.hasset" };
    const { host, registry, storage, loading } = await missingAssetFixture([
      { ...MAIN, payload: { name: "Main", actors: [
        { id: "crate-1", name: "Crate", classId: "Crate", components: [baked("crate-1", box)] },
        { id: "rock-1", name: "Rock", classId: "Actor", prefabGuid: "rock", components: [] },
      ], settings: { sceneLayers: [{ assetGuid: "hud", zOrder: 0 }] } }, requires: ["hud", "crate"] },
      { ...HUD, payload: { name: "HUD", actors: [{ id: "bar-1", name: "Bar", classId: "Health_Bar", components: [
        { ...baked("bar-1", panel, { marginLeft: 0.3, marginRight: 0.3 }), overrideKeys: ["marginLeft"] },
      ] },
      // Built by hand: unmarked copies of the Class rows, which Play adopts rather than doubling.
      { id: "bar-2", name: "Copied Bar", classId: "Health_Bar", components: [structuredClone(panel), structuredClone(label)] }] }, requires: ["bar"] },
      { guid: "bar", name: "Health Bar", type: "Class", path: "assets/Health Bar.class.hasset", parentClass: "SceneLayerActor",
        payload: { nodes: [], edges: [], components: [panel, label] } },
      { guid: "crate", name: "Crate", type: "Class", path: "assets/Crate.class.hasset", payload: { nodes: [], edges: [], components: [{ ...box, properties: { meshKind: "sphere" } }] } },
      { ...ROCK, payload: { components: [box] } },
    ]);
    const acquire = async (documentOverrides?: PlayAssetSourceHost["documentOverrides"]) => {
      const prepared = await acquirePlayAssetSources({ ...host, documentOverrides }, ["main"], { consumer: "Play Scene", signal: new AbortController().signal });
      const rows = (actors: ReadonlyArray<{ components: ReadonlyArray<{ sourceId?: string; properties: Record<string, unknown> }> }>) =>
        actors.map((actor) => actor.components.map((component) => [component.sourceId, component.properties]));
      const result = { layer: rows(prepared.game.sceneLayers.get("hud")!.actors), scene: rows(prepared.game.scenes.get("main")!.actors) };
      prepared.release();
      return result;
    };

    expect(await acquire()).toEqual({
      // The instance's own left margin stays.
      layer: [
        [["panel", { marginLeft: 0.3, marginRight: 0.1 }], ["label", { text: "HP" }]],
        [["panel", { marginLeft: 0.1, marginRight: 0.1 }], ["label", { text: "HP" }]],
      ],
      scene: [[["box", { meshKind: "sphere" }]], [["box", { meshKind: "box" }]]],
    });

    // An open Class tab's unsaved components win over its file, as for any working document.
    const ref = createDocumentRef("graph", "assets/Health Bar.class.hasset");
    const open: OpenDocument = { id: documentId(ref), ref, content: { nodes: [], edges: [], components: [panel] }, dirty: true, layout: null };
    expect((await acquire(playDocumentOverrides(registry, [open]))).layer).toEqual([
      [["panel", { marginLeft: 0.3, marginRight: 0.1 }]],
      // A copied row whose template row is gone stays an instance addition.
      [["panel", { marginLeft: 0.1, marginRight: 0.1 }], [undefined, { text: "HP" }]],
    ]);

    // A saved Prefab outside the closure still reaches the next preparation of the same Scene.
    await storage.writeBinary(ROCK.path, await encodeHasset({ header: {
      guid: "rock", name: "Rock", type: "Prefab", version: currentFormat("Prefab"), engineVersion: "0.0.0", mode: "thin",
      payload: { components: [box, row("lid", "MeshComponent", { meshKind: "cylinder" })] }, dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1,
    }, chunks: [] }));
    await registry.reindexPath(ROCK.path);
    expect((await acquire()).scene[1]!.map(([sourceId]) => sourceId)).toEqual(["box", "lid"]);
    loading.dispose();
  });
});

describe("Play with an emptied Class lineage", () => {
  it("plays an instance without the rows its only Class with components removed, keeping the instance's own", async () => {
    const panel = { id: "panel", classId: "2DPanelComponent", properties: {}, parentId: null };
    const own = { id: "own", classId: "2DTextComponent", properties: { text: "Mine" }, parentId: null };
    const { host, loading } = await missingAssetFixture([
      { ...MAIN, payload: { name: "Main", actors: [], settings: { sceneLayers: [{ assetGuid: "hud", zOrder: 0 }] } }, requires: ["hud"] },
      { ...HUD, payload: { name: "HUD", actors: [{ id: "card", name: "Card", classId: "Card", components: [{ ...panel, id: "card-panel", sourceId: "panel" }, own] }] }, requires: ["card"] },
      // Card authored nothing; Card Base removed its last component and was saved.
      { guid: "card", name: "Card", type: "Class", path: "assets/Card.class.hasset", parentClass: "Card_Base", payload: { nodes: [], edges: [] }, requires: ["card_base"] },
      { guid: "card_base", name: "Card Base", type: "Class", path: "assets/Card Base.class.hasset", parentClass: "SceneLayerActor", payload: { nodes: [], edges: [], components: [] } },
    ]);
    const prepared = await acquirePlayAssetSources(host, ["main"], { consumer: "Play Scene", signal: new AbortController().signal });
    try {
      expect(prepared.game.sceneLayers.get("hud")!.actors[0]!.components.map((component) => component.id)).toEqual(["own"]);
    } finally { prepared.release(); loading.dispose(); }
  });
});

describe("Play through nested Scene Layer Actors", () => {
  it("prepares the Classes a list item Class's Switcher creates, and a deep subclass's instance with every Class's overrides", async () => {
    const row = (id: string, classId: string, properties: Record<string, unknown>) => ({ id, classId, properties, parentId: null });
    const panel = row("panel", "2DPanelComponent", { marginLeft: 0.1, marginRight: 0.1 });
    const classAsset = (classId: string, parentClass: string, payload: Record<string, unknown>) =>
      ({ guid: classId.toLowerCase(), name: classId, type: "Class", path: `assets/${classId}.class.hasset`, parentClass, payload: { nodes: [], edges: [], ...payload } });
    // Main lists the HUD; the HUD holds a Menu; the Menu's list makes Rows; each Row switches to a Card.
    // Card → Card_Mid (owns the panel's left margin) → Card_Base. Nothing else names Row, Card or their parents.
    const assets: FixtureAsset[] = [
      { ...MAIN, payload: { name: "Main", actors: [], settings: { sceneLayers: [{ assetGuid: "hud", zOrder: 0 }] } } },
      { ...HUD, payload: { name: "HUD", actors: [
        { id: "menu", name: "Menu", classId: "Menu", components: [] },
        // Saved before the Card Classes changed: its panel still has the old margins.
        { id: "card", name: "Card", classId: "Card", parentId: "menu", components: [{ id: "card-panel", classId: "2DPanelComponent", sourceId: "panel", properties: { marginLeft: 0, marginRight: 0 }, parentId: null }] },
      ] } },
      classAsset("Menu", "SceneLayerActor", { components: [row("list", "2DVirtualizedListComponent", { itemClassId: "Row", itemCount: 4 })] }),
      classAsset("Row", "SceneLayerActorSwitcher", { actorDefaults: { properties: { sceneLayerActors: [{ classId: "Card", defaults: {} }] } } }),
      classAsset("Card", "Card_Mid", {}),
      classAsset("Card_Mid", "Card_Base", { components: [{ ...panel, properties: { marginLeft: 0.3, marginRight: 0.9 }, overrideKeys: ["marginLeft"] }] }),
      classAsset("Card_Base", "SceneLayerActor", { components: [panel] }),
    ];
    const classes = assets.filter((asset) => asset.type === "Class").map((asset) => ({ guid: asset.guid, classId: asset.name, parentClassId: asset.parentClass }));
    const { host, loading } = await missingAssetFixture(assets.map((asset) => ({ ...asset,
      requires: collectAssetDependencyMetadata(asset.type, asset.payload, { classes, parentClass: asset.parentClass }).requiredDependencies })));
    const prepared = await acquirePlayAssetSources(host, ["main"], { consumer: "Play Scene", signal: new AbortController().signal });
    try {
      expect(prepared.game.manifest.assets.map((asset) => asset.guid).sort()).toEqual(["card", "card_base", "card_mid", "hud", "main", "menu", "row"]);
      expect(prepared.game.sceneLayers.get("hud")!.actors[1]!.components.map((component) => [component.sourceId, component.properties]))
        .toEqual([["panel", { marginLeft: 0.3, marginRight: 0.1 }]]);
    } finally { prepared.release(); loading.dispose(); }
  });
});

/** One trust-gated node of each kind, as the compiler records it. */
const TRUST_GATED_NODES: TrustGatedNode[] = [
  { nodeId: "js", kind: "executeScript", title: "Execute Script" },
  { nodeId: "url", kind: "openUrl", title: "Open URL" },
  { nodeId: "ext", kind: "extension", title: "Start Discord Rich Presence" },
  // A Code asset's class, as the Code compiler records it.
  { nodeId: "source", kind: "code", title: "Code" },
];

describe.each(TRUST_GATED_NODES)("Workspace Trust for $title", (gated) => {
  /** Two Scenes, each requiring its own Class; `Danger`'s compiled script carries the trust-gated node. */
  async function trustFixture() {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    const scenes = { "scene-safe": "safe", "scene-danger": "danger" } as const;
    for (const [scene, script] of Object.entries(scenes)) {
      await storage.writeBinary(`assets/${scene}.hasset`, await encodeHasset({ header: {
        guid: scene, name: scene, type: "Scene", version: SCENE_SCHEMA_VERSION, engineVersion: "0.0.0", mode: "thin",
        dependencies: [script], requiredDependencies: [script], dependencyMetadataVersion: 1, requiredVariableNames: [], payload: { actors: [] },
      }, chunks: [] }));
      await storage.writeBinary(`assets/${script}.hasset`, await encodeHasset({ header: {
        guid: script, name: script === "danger" ? "Danger" : "Safe", type: "Class", version: 1, engineVersion: "0.0.0", mode: "thin",
        dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, requiredVariableNames: [], payload: { nodes: [], edges: [], members: [] },
      }, chunks: [] }));
    }
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const loading = createRegistryAssetLoadingService(registry, { projectId: "trust" });
    const compile = vi.fn(async (required: ReadonlySet<string>) => ({
      bundles: [...required].filter((guid) => guid === "safe" || guid === "danger").map((guid): ScriptBundleEntry => ({
        assetGuid: guid, classId: guid, source: "export function start() {}", anchors: [], entryPoints: [],
        ...(guid === "danger" ? { trustGatedNodes: [gated] } : {}),
      })),
      diagnostics: [],
    }));
    const host = (assertTrustGatedNodesAllowed?: PlayAssetSourceHost["assertTrustGatedNodesAllowed"]): PlayAssetSourceHost => ({
      registry, project: createEmptyProject("Trust"), createScope: (owner: string) => loading.createScope(owner), compile,
      ...(assertTrustGatedNodesAllowed ? { assertTrustGatedNodesAllowed } : {}),
    });
    return { host, loading };
  }
  const acquire = (host: PlayAssetSourceHost, guid: string) =>
    acquirePlayAssetSources(host, [guid], { consumer: guid, signal: new AbortController().signal });

  it("refuses every acquisition whose scripts carry the node, startup and later slots alike, and nothing else", async () => {
    const { host, loading } = await trustFixture();
    const asked: TrustGateFinding[][] = [];
    const untrusted = host((findings) => {
      asked.push([...findings]);
      throw new Error("not trusted");
    });
    const safe = await acquire(untrusted, "scene-safe");
    expect(safe.game.scripts.map((script) => script.classId)).toEqual(["safe"]);
    expect(asked).toEqual([]);
    // A slot of the running session that brings the node in (a streamed Scene, a spawn) is refused too.
    await expect(acquire(untrusted, "scene-danger")).rejects.toThrow("not trusted");
    expect(asked).toEqual([[{ kind: gated.kind, title: gated.title, assets: ["Danger"] }]]);
    safe.release();
    loading.dispose();
  });

  it("refuses the node when the host makes no trust decision, and runs it once trusted", async () => {
    const { host, loading } = await trustFixture();
    await expect(acquire(host(), "scene-danger")).rejects.toThrow(
      `This project is not trusted on this computer, so the ${gated.kind === "extension" ? "Extension node " : ""}${gated.title} in Danger cannot run.`);
    const trusted = await acquire(host(() => {}), "scene-danger");
    expect(trusted.game.scripts[0]?.trustGatedNodes).toEqual([gated]);
    trusted.release();
    loading.dispose();
  });
});

describe("a Code asset no tab has open", () => {
  /** A Scene requiring a Code asset made as New Asset makes it: `Door.code.hasset` and `Door.ts`. */
  async function codeFixture() {
    const storage = new MemoryStorageAdapter();
    await storage.pickProjectFolder();
    await storage.mkdir("assets");
    await storage.writeBinary("assets/scene.hasset", await encodeHasset({ header: {
      guid: "scene", name: "scene", type: "Scene", version: SCENE_SCHEMA_VERSION, engineVersion: "0.0.0", mode: "thin",
      dependencies: ["door"], requiredDependencies: ["door"], dependencyMetadataVersion: 1, requiredVariableNames: [], payload: { actors: [] },
    }, chunks: [] }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const document = { source: "export default class Door extends Actor {}\n" };
    await registry.createAsset("project", "Door.code.hasset", {
      guid: "door", type: "Code", name: "Door", version: currentFormat("Code"), dependencies: [], parentClass: "Actor", payload: {},
      chunks: [{ id: "document", kind: "document", mime: "application/json", data: new TextEncoder().encode(JSON.stringify(document)) }],
    });
    const loading = createRegistryAssetLoadingService(registry, { projectId: "code" });
    const compile = vi.fn(async () => ({ bundles: [], diagnostics: [] }));
    const host: PlayAssetSourceHost = { registry, project: createEmptyProject("Code"), createScope: (owner: string) => loading.createScope(owner), compile };
    const acquire = async () => {
      const prepared = await acquirePlayAssetSources(host, ["scene"], { consumer: "scene", signal: new AbortController().signal });
      prepared.release();
    };
    const storedDoor = (call: number) => (compile.mock.calls[call] as unknown as [ReadonlySet<string>, ReadonlyMap<string, { payload: Record<string, unknown> }>])[1].get("door")!.payload;
    return { storage, compile, acquire, storedDoor, loading };
  }

  it("compiles from its .ts file, and again when only the .ts changed on disk", async () => {
    const { storage, compile, acquire, storedDoor, loading } = await codeFixture();
    await acquire();
    expect(storedDoor(0)).toEqual({ source: "export default class Door extends Actor {}\n" });

    // An external editor's save: the `.code.hasset` and its revision are unchanged.
    await storage.writeText("assets/Door.ts", "export default class Door extends Actor {\n  beginPlay() {}\n}\n");
    await acquire();
    expect(compile).toHaveBeenCalledTimes(2);
    expect(storedDoor(1).source).toBe("export default class Door extends Actor {\n  beginPlay() {}\n}\n");
    loading.dispose();
  });

  it("hands the compile a missing source as such, which the Code compiler reports", async () => {
    const { storage, acquire, storedDoor, loading } = await codeFixture();
    await storage.remove("assets/Door.ts");
    await acquire();
    expect(storedDoor(0)).toMatchObject({ source: "", sourceMissing: true });
    loading.dispose();
  });

  it("needs the assets a graph Class sets in its Code parent's variables, also while the parent's tab is open", async () => {
    const source = "export default class HeroLogic extends Actor {\n  hitSound: Audio | null = null;\n}\n";
    const { registry, loading } = await missingAssetFixture([
      { guid: "logic", name: "HeroLogic", type: "Code", path: "assets/HeroLogic.code.hasset",
        payload: { codeClassName: "HeroLogic", variables: [{ id: "code:hitSound", name: "Hit Sound", typeId: "asset", typeClassId: "Audio" }] } },
      { guid: "hero", name: "Hero", type: "Class", path: "assets/Hero.class.hasset", parentClass: "HeroLogic",
        payload: { nodes: [], edges: [], components: [], classDefaults: { "code:hitSound": "hit", "code:stepSound": "step" } } },
      { guid: "hit", name: "Hit", type: "Audio", path: "assets/Hit.hasset", payload: {} },
      { guid: "step", name: "Step", type: "Audio", path: "assets/Step.hasset", payload: {} },
    ]);
    const open = (kind: "code" | "graph", path: string, content: unknown): OpenDocument => {
      const ref = createDocumentRef(kind, path);
      return { id: documentId(ref), ref, content, dirty: true, layout: null } as OpenDocument;
    };
    const hero = open("graph", "assets/Hero.class.hasset", registry.getByGuid("hero")!.header.payload);
    const needs = (documents: OpenDocument[]) =>
      playDocumentOverrides(registry, documents).get("hero")!.metadata.requiredDependencies.filter((guid) => guid === "hit" || guid === "step");
    expect(needs([hero])).toEqual(["hit"]);
    const logic = (text: string) => open("code", "assets/HeroLogic.code.hasset", { source: text });
    await loadCodeTools();
    expect(needs([logic(source), hero])).toEqual(["hit"]);
    // A variable typed into the open source, not saved yet.
    expect(needs([logic(source.replace("}\n", "  stepSound: Audio | null = null;\n}\n")), hero])).toEqual(["hit", "step"]);
    // Source that does not parse leaves the saved header standing.
    expect(needs([logic("export default class {{"), hero])).toEqual(["hit"]);
    loading.dispose();
  });
});

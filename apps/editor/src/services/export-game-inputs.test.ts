import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, SCENE_SCHEMA_VERSION } from "@haptic/core";
import { createDefaultParticleGraphDocument } from "@haptic/particle-graph";
import type { IndexedAsset } from "@haptic/assets";
import { loadFixtureExportDocuments } from "../testing/export-document-fixtures";
import { buildFloatDdsCubeFixture } from "@haptic/test-kit/environment-fixtures";
import { importEnvironmentTexture, AREA_EMISSION_EDGE, areaEmissionChunkId, encodeAreaEmission } from "@haptic/assets";
import { assetHeaderDependencies } from "../lib/asset-header-dependencies";

function textureAsset(): IndexedAsset {
  return {
    rootId: "project",
    path: "assets/Hero.texture.hasset",
    header: {
      dependencyMetadataVersion: 1, requiredDependencies: [],
      guid: "tex-1",
      type: "Texture",
      name: "Hero",
      engineVersion: "0.0.0",
      version: 1,
      mode: "thin",
      dependencies: [],
      payload: {},
      chunks: [
        {
          id: "pixels",
          kind: "pixels",
          mime: "image/png",
          sha256: "aa",
          byteLength: 1, locator: { inline: { offset: 0, length: 1 } },
        },
        {
          id: "ktx2:hash",
          kind: "ktx2",
          mime: "image/ktx2",
          sha256: "bb",
          byteLength: 1, locator: { inline: { offset: 1, length: 1 } },
        },
      ],
    },
  };
}

describe("loadExportDocuments", () => {
  it("packs definition fields and owned tree entries as player-readable JSON", async () => {
    const documents = new Map<string, unknown>([
      ["definition", { kind: "dataDefinition", fields: [{ id: "damage", name: "Damage", typeId: "float", defaultValue: 10 }] }],
      ["tree", { kind: "dataTree", defaultDefinitionGuid: "definition", entries: [
        { id: "weapons", parentId: null, name: "Weapons", values: {} },
        { id: "sword", parentId: "weapons", name: "Sword", values: { Damage: 10 }, schema: [{ id: "damage", name: "Damage", typeId: "float" }] },
      ] }],
    ]);
    const assets = ["DataDefinition", "DataTree"].map((type, index): IndexedAsset => ({
      ...textureAsset(), path: index === 0 ? "definition" : "tree",
      header: { ...textureAsset().header, guid: index === 0 ? "definition" : "tree", type, payload: {}, chunks: [] },
    }));
    const loaded = await loadFixtureExportDocuments({ assets, loadDocument: async (kind, path) => {
      expect(kind).toBe(path === "definition" ? "data-definition" : "data-tree");
      return documents.get(path);
    }, readAssetChunk: async () => null });
    expect(JSON.parse(new TextDecoder().decode(loaded.bytesByGuid("definition")!)))
      .toMatchObject({ kind: "dataDefinition", fields: [{ id: "damage", name: "Damage", defaultValue: 10 }] });
    expect(JSON.parse(new TextDecoder().decode(loaded.bytesByGuid("tree")!)))
      .toMatchObject({ kind: "dataTree", defaultDefinitionGuid: "definition", entries: [{ id: "weapons", parentId: null }, { id: "sword", parentId: "weapons", name: "Sword", values: { Damage: 10 } }] });
    expect(loaded.payloadByGuid("definition")).toBe(documents.get("definition"));
  });
  it.each(["RenderTarget", "RenderTargetTexture"])("retains %s document bytes and dependency payloads for export", async (type) => {
    const document = type === "RenderTarget" ? { size: 512, mode: "depth" } : { renderTargetGuid: "target", attachment: "depth" };
    const asset: IndexedAsset = { ...textureAsset(), path: `assets/capture.${type}.hasset`, header: {
      ...textureAsset().header, guid: "capture", type, payload: {}, chunks: [
        { id: "document", kind: "document", mime: "application/json", sha256: "aa", byteLength: 1, locator: { inline: { offset: 0, length: 1 } } },
      ],
    } };
    const loaded = await loadFixtureExportDocuments({ assets: [asset], loadDocument: async (_kind, path) => path === asset.path ? document : null,
      readAssetChunk: async () => null });
    expect(loaded.payloadByGuid("capture")).toEqual(document);
    expect(JSON.parse(new TextDecoder().decode(loaded.bytesByGuid("capture")!))).toEqual(document);
  });
  it("reports a document that failed to load when the export asks for its bytes", async () => {
    const asset: IndexedAsset = { ...textureAsset(), path: "assets/Hero.class.hasset", header: {
      ...textureAsset().header, guid: "hero", type: "Class", payload: {}, chunks: [],
    } };
    const loaded = await loadFixtureExportDocuments({ assets: [asset], loadDocument: async () => { throw new Error("Storage unavailable"); },
      readAssetChunk: async () => null });
    expect(() => loaded.bytesByGuid("hero")).toThrow("Storage unavailable");
    expect(loaded.graphByGuid("hero")).toBeNull();
    expect(loaded.bytesByGuid("unrelated")).toBeNull();
  });
  it("keeps processed emission separate from a Texture's visual representation and rejects corrupt data on reachability", async () => {
    const asset = textureAsset();
    const sourceHash = "a".repeat(64);
    asset.header.chunks[0]!.sha256 = sourceHash;
    const id = areaEmissionChunkId(sourceHash);
    asset.header.chunks.push({ id, kind: "area-emission", mime: "application/x-haptic-area-emission", sha256: "b".repeat(64), byteLength: 1, locator: { inline: { offset: 0, length: 1 } } });
    const prepared = await encodeAreaEmission(new Uint8Array(AREA_EMISSION_EDGE ** 2 * 4).fill(190), sourceHash);
    const load = () => loadFixtureExportDocuments({ assets: [asset], loadDocument: async () => null, readAssetChunk: async (_path, chunk) => chunk === id ? prepared : new Uint8Array([7]) });
    const loaded = await load();
    expect(loaded.bytesByGuid("tex-1")).toEqual(new Uint8Array([7]));
    expect(loaded.areaEmissionBytesByGuid("tex-1")).toBe(prepared);
    prepared[prepared.length - 1] = 0;
    const corrupt = await load();
    expect(() => corrupt.areaEmissionBytesByGuid("tex-1")).toThrow("Corrupt");
    expect(corrupt.areaEmissionBytesByGuid("unrelated")).toBeNull();
  });
  it("exports retained HDR cube bytes and dimensional metadata without transcoding", async () => {
    const source = buildFloatDdsCubeFixture();
    const [imported] = await importEnvironmentTexture(source, { fileName: "Studio.dds", existingGuids: new Set() });
    const asset = textureAsset();
    asset.header.guid = imported!.guid;
    asset.header.payload = imported!.payload;
    asset.header.chunks = [{ ...asset.header.chunks[0]!, id: "source", kind: "source", mime: "image/vnd-ms.dds" }, asset.header.chunks[1]!];
    const loaded = await loadFixtureExportDocuments({ assets: [asset], loadDocument: async () => null, transcoderAvailable: true,
      readAssetChunk: async (_path, id) => id === "source" ? source : new Uint8Array([9]) });
    expect(loaded.bytesByGuid(imported!.guid)).toEqual(source);
    expect(loaded.payloadByGuid(imported!.guid)).toMatchObject({ dimension: "cube", container: "dds", encoding: "linearFloat32", width: 2, mipLevels: 2 });
    const scene = createDefaultScene();
    scene.settings.environmentSource = "texture";
    scene.settings.environmentTextureGuid = imported!.guid;
    const payload = scene as unknown as Record<string, unknown>;
    const dependencies = assetHeaderDependencies("Scene", payload);
    expect(dependencies).toContain(imported!.guid);
    scene.settings.environmentTextureGuid = null;
    expect(assetHeaderDependencies("Scene", payload)).not.toContain(imported!.guid);
  });
  it("exposes authored Texture payload size for overlay 2DTexture layout", async () => {
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          ...textureAsset(),
          header: {
            ...textureAsset().header,
            payload: { width: 1024, height: 512 },
          },
        },
      ],
      loadDocument: async () => null,
      readAssetChunk: async () => new Uint8Array([1]),
      transcoderAvailable: false,
    });
    expect(loaded.payloadByGuid("tex-1")).toMatchObject({
      width: 1024,
      height: 512,
    });
  });

  it("serializes scenes as JSON and packs the KTX2 texture chunk", async () => {
    const scene = createDefaultScene();
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/main.scene.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "scene-1",
            type: "Scene",
            name: "Main",
            engineVersion: "0.0.0",
            version: SCENE_SCHEMA_VERSION,
            mode: "thin",
            dependencies: [],
            payload: {},
            chunks: [],
          },
        },
        textureAsset(),
      ],
      loadDocument: async (kind) => {
        expect(kind).toBe("scene");
        return scene;
      },
      readAssetChunk: async (_path, chunkId) => {
        if (chunkId === "ktx2:hash") return new Uint8Array([9, 9]);
        if (chunkId === "pixels") return new Uint8Array([1]);
        return null;
      },
    });
    expect(loaded.sceneByGuid("scene-1")?.name).toBe(scene.name);
    expect(loaded.bytesByGuid("tex-1")).toEqual(new Uint8Array([9, 9]));
    expect(JSON.parse(new TextDecoder().decode(loaded.bytesByGuid("scene-1")!)).name).toBe(
      scene.name,
    );
  });

  it("packs Scenes and Scene Layers with their Class and Prefab instances synced to the saved templates", async () => {
    const row = (id: string, classId: string, properties: Record<string, unknown>, parentId: string | null = null) => ({ id, classId, properties, parentId });
    const panel = row("panel", "2DPanelComponent", { marginLeft: 0.1 });
    const label = row("label", "2DTextComponent", { text: "HP" }, "panel");
    const box = row("box", "MeshComponent", { meshKind: "box" });
    const asset = (guid: string, type: string, path: string, extra: Partial<IndexedAsset["header"]> = {}): IndexedAsset => ({
      rootId: "project", path,
      header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid, type, name: guid, engineVersion: "0.0.0",
        version: type === "Scene" ? SCENE_SCHEMA_VERSION : 1, mode: "thin", dependencies: [], payload: {}, chunks: [], ...extra },
    });
    // Saved before the Class gained its label and the Prefab its box.
    const documents = new Map<string, unknown>([
      ["assets/Hud.scenelayer.hasset", { ...createDefaultSceneLayer(), actors: [{ id: "bar", name: "Bar", classId: "Health_Bar", components: [
        { id: "bar-2DPanelComponent-1", classId: "2DPanelComponent", sourceId: "panel", properties: { marginLeft: 0.3 }, overrideKeys: ["marginLeft"], parentId: null },
      ] },
      // Generated outside the editor: unmarked copies of the Class rows, adopted rather than doubled.
      { id: "copy", name: "Copied Bar", classId: "Health_Bar", components: [{ ...panel, properties: { marginLeft: 0.4 } }, structuredClone(label)] }] }],
      ["assets/Main.scene.hasset", { ...createDefaultScene(), actors: [{ id: "rock", name: "Rock", classId: "Actor", prefabGuid: "rock", components: [],
        transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }] }],
      ["assets/Health Bar.class.hasset", { nodes: [], edges: [], components: [panel, label] }],
    ]);
    const loaded = await loadFixtureExportDocuments({
      assets: [
        asset("hud", "SceneLayer", "assets/Hud.scenelayer.hasset"),
        asset("main", "Scene", "assets/Main.scene.hasset"),
        asset("bar", "Class", "assets/Health Bar.class.hasset", { parentClass: "SceneLayerActor" }),
        asset("rock", "Prefab", "assets/Rock.prefab.hasset", { payload: { components: [box] } }),
      ],
      loadDocument: async (_kind, path) => structuredClone(documents.get(path)),
      readAssetChunk: async () => null,
    });
    const packed = (guid: string) => JSON.parse(new TextDecoder().decode(loaded.bytesByGuid(guid)!)) as
      { actors: Array<{ components: Array<{ id: string; sourceId?: string; overrideKeys?: string[]; properties: Record<string, unknown> }> }> };
    expect(packed("hud").actors[0]!.components.map((component) => [component.sourceId, component.properties]))
      .toEqual([["panel", { marginLeft: 0.3 }], ["label", { text: "HP" }]]);
    expect(packed("hud").actors[1]!.components.map((component) => [component.id, component.sourceId, component.properties, component.overrideKeys]))
      .toEqual([["panel", "panel", { marginLeft: 0.4 }, ["marginLeft"]], ["label", "label", { text: "HP" }, undefined]]);
    expect(packed("main").actors[0]!.components.map((component) => component.sourceId)).toEqual(["box"]);
    expect(loaded.sceneByGuid("main")?.actors[0]!.components).toHaveLength(1);
    expect([...loaded.instancesSyncedGuids].sort()).toEqual(["hud", "main"]);
  });

  it("packs an instance of a deep subclass with every Class's own overrides over the saved root", async () => {
    const panel = { id: "panel", classId: "2DPanelComponent", properties: { marginLeft: 0.1, marginRight: 0.2 }, parentId: null };
    const asset = (guid: string, type: string, path: string, extra: Partial<IndexedAsset["header"]> = {}): IndexedAsset => ({
      rootId: "project", path,
      header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid, type, name: guid, engineVersion: "0.0.0",
        version: 1, mode: "thin", dependencies: [], payload: {}, chunks: [], ...extra },
    });
    // Health Bar → Bar Mid (owns the left margin) → Bar Base; the instance was saved with stale values.
    const documents = new Map<string, unknown>([
      ["assets/Hud.scenelayer.hasset", { ...createDefaultSceneLayer(), actors: [{ id: "bar", name: "Bar", classId: "Health_Bar", components: [
        { id: "bar-panel", classId: "2DPanelComponent", sourceId: "panel", properties: { marginLeft: 0, marginRight: 0 }, parentId: null },
      ] }] }],
      ["assets/Health Bar.class.hasset", { nodes: [], edges: [] }],
      ["assets/Bar Mid.class.hasset", { nodes: [], edges: [], components: [{ ...panel, properties: { marginLeft: 0.5, marginRight: 0.9 }, overrideKeys: ["marginLeft"] }] }],
      ["assets/Bar Base.class.hasset", { nodes: [], edges: [], components: [panel] }],
    ]);
    const loaded = await loadFixtureExportDocuments({
      assets: [
        asset("hud", "SceneLayer", "assets/Hud.scenelayer.hasset"),
        asset("bar", "Class", "assets/Health Bar.class.hasset", { parentClass: "Bar_Mid" }),
        asset("mid", "Class", "assets/Bar Mid.class.hasset", { parentClass: "Bar_Base" }),
        asset("base", "Class", "assets/Bar Base.class.hasset", { parentClass: "SceneLayerActor" }),
      ],
      loadDocument: async (_kind, path) => structuredClone(documents.get(path)),
      readAssetChunk: async () => null,
    });
    const packed = JSON.parse(new TextDecoder().decode(loaded.bytesByGuid("hud")!)) as
      { actors: Array<{ components: Array<{ sourceId?: string; properties: Record<string, unknown> }> }> };
    expect(packed.actors[0]!.components.map((component) => [component.sourceId, component.properties]))
      .toEqual([["panel", { marginLeft: 0.5, marginRight: 0.2 }]]);
  });

  it("packs an instance without the rows its only Class with components removed, keeping the instance's own", async () => {
    const asset = (guid: string, type: string, path: string, extra: Partial<IndexedAsset["header"]> = {}): IndexedAsset => ({
      rootId: "project", path,
      header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid, type, name: guid, engineVersion: "0.0.0",
        version: 1, mode: "thin", dependencies: [], payload: {}, chunks: [], ...extra },
    });
    const documents = new Map<string, unknown>([
      ["assets/Hud.scenelayer.hasset", { ...createDefaultSceneLayer(), actors: [{ id: "bar", name: "Bar", classId: "Health_Bar", components: [
        { id: "bar-panel", classId: "2DPanelComponent", sourceId: "panel", properties: {}, parentId: null },
        { id: "own", classId: "2DTextComponent", properties: { text: "Mine" }, parentId: null },
      ] }] }],
      ["assets/Health Bar.class.hasset", { nodes: [], edges: [] }],
      ["assets/Bar Base.class.hasset", { nodes: [], edges: [], components: [] }],
    ]);
    const loaded = await loadFixtureExportDocuments({
      assets: [
        asset("hud", "SceneLayer", "assets/Hud.scenelayer.hasset"),
        asset("bar", "Class", "assets/Health Bar.class.hasset", { parentClass: "Bar_Base" }),
        asset("base", "Class", "assets/Bar Base.class.hasset", { parentClass: "SceneLayerActor" }),
      ],
      loadDocument: async (_kind, path) => structuredClone(documents.get(path)),
      readAssetChunk: async () => null,
    });
    const packed = JSON.parse(new TextDecoder().decode(loaded.bytesByGuid("hud")!)) as { actors: Array<{ components: Array<{ id: string }> }> };
    expect(packed.actors[0]!.components.map((component) => component.id)).toEqual(["own"]);
  });

  it("packs PNG pixels when the player transcoder is unavailable", async () => {
    const loaded = await loadFixtureExportDocuments({
      assets: [textureAsset()],
      loadDocument: async () => null,
      readAssetChunk: async (_path, chunkId) => {
        if (chunkId === "ktx2:hash") return new Uint8Array([9, 9]);
        if (chunkId === "pixels") return new Uint8Array([1]);
        return null;
      },
      transcoderAvailable: false,
    });
    expect(loaded.bytesByGuid("tex-1")).toEqual(new Uint8Array([1]));
  });

  it("packs the authored ktx2 hash, not the first ktx2 chunk", async () => {
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/Hero.texture.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "tex-1",
            type: "Texture",
            name: "Hero",
            engineVersion: "0.0.0",
            version: 1,
            mode: "thin",
            dependencies: [],
            payload: { ktx2ChunkId: "ktx2:authored" },
            chunks: [
              {
                id: "pixels",
                kind: "pixels",
                mime: "image/png",
                sha256: "aa",
                byteLength: 1, locator: { inline: { offset: 0, length: 1 } },
              },
              {
                id: "ktx2:stale",
                kind: "ktx2",
                mime: "image/ktx2",
                sha256: "old",
                byteLength: 1, locator: { inline: { offset: 1, length: 1 } },
              },
              {
                id: "ktx2:authored",
                kind: "ktx2",
                mime: "image/ktx2",
                sha256: "new",
                byteLength: 1, locator: { inline: { offset: 2, length: 1 } },
              },
            ],
          },
        },
      ],
      loadDocument: async () => null,
      readAssetChunk: async (_path, chunkId) => {
        if (chunkId === "ktx2:authored") return new Uint8Array([7, 7]);
        if (chunkId === "ktx2:stale") return new Uint8Array([3, 3]);
        if (chunkId === "pixels") return new Uint8Array([1]);
        return null;
      },
    });
    expect(loaded.bytesByGuid("tex-1")).toEqual(new Uint8Array([7, 7]));
  });

  it("packs source pixels instead of a misaligned Particle KTX2 or a KTX2 on an uncompressed Usage", async () => {
    const ktx2 = (width: number, height: number) => {
      const bytes = new Uint8Array(32);
      bytes.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
      new DataView(bytes.buffer).setUint32(20, width, true);
      new DataView(bytes.buffer).setUint32(24, height, true);
      return bytes;
    };
    const exported = async (usage: string, width: number, height: number) => {
      const encoded = ktx2(width, height);
      const loaded = await loadFixtureExportDocuments({
        assets: [
          {
            rootId: "project",
            path: "assets/Spark.texture.hasset",
            header: {
              dependencyMetadataVersion: 1, requiredDependencies: [],
              guid: "tex-1",
              type: "Texture",
              name: "Spark",
              engineVersion: "0.0.0",
              version: 1,
              mode: "thin",
              dependencies: [],
              payload: { usage, ktx2ChunkId: "ktx2:committed" },
              chunks: [
                { id: "pixels", kind: "pixels", mime: "image/png", sha256: "aa", byteLength: 1, locator: { inline: { offset: 0, length: 1 } } },
                { id: "ktx2:committed", kind: "ktx2", mime: "image/ktx2", sha256: "bb", byteLength: 1, locator: { inline: { offset: 1, length: 1 } } },
              ],
            },
          },
        ],
        loadDocument: async () => null,
        readAssetChunk: async (_path, chunkId) =>
          chunkId === "ktx2:committed" ? encoded : chunkId === "pixels" ? new Uint8Array([1]) : null,
      });
      return loaded.bytesByGuid("tex-1") === encoded ? "ktx2" : Array.from(loaded.bytesByGuid("tex-1") ?? []);
    };
    // A retained 1x1 encode from before the Usage became Particle.
    expect(await exported("particle", 1, 1)).toEqual([1]);
    expect(await exported("particle", 1000, 750)).toEqual([1]);
    expect(await exported("particle", 4, 4)).toBe("ktx2");
    expect(await exported("particle", 1000, 752)).toBe("ktx2");
    // Other compressible Usages keep packing their KTX2 unchanged.
    expect(await exported("albedo", 1, 1)).toBe("ktx2");
    // Uncompressed Usages keep exact pixels even when an earlier encode is retained.
    expect(await exported("pixelArt", 4, 4)).toEqual([1]);
    expect(await exported("ui", 4, 4)).toEqual([1]);
  });

  it("exposes sprite document payloads for the export closure", async () => {
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/Hero.sprite.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "sprite-1",
            type: "Sprite",
            name: "Hero",
            engineVersion: "0.0.0",
            version: 1,
            mode: "thin",
            dependencies: [],
            payload: {},
            chunks: [],
          },
        },
      ],
      loadDocument: async () => ({ textureGuid: "tex-atlas" }),
      readAssetChunk: async () => null,
    });
    expect(loaded.payloadByGuid("sprite-1")).toEqual({ textureGuid: "tex-atlas" });
  });

  it("reads the Scene navmesh extra chunk for packed Play", async () => {
    const scene = createDefaultScene();
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/main.scene.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "scene-1",
            type: "Scene",
            name: "Main",
            engineVersion: "0.0.0",
            version: SCENE_SCHEMA_VERSION,
            mode: "thin",
            dependencies: [],
            payload: {},
            chunks: [
              {
                id: "navmesh",
                kind: "bytes",
                mime: "application/octet-stream",
                sha256: "cc",
                byteLength: 3, locator: { inline: { offset: 0, length: 3 } },
              },
            ],
          },
        },
      ],
      loadDocument: async () => scene,
      readAssetChunk: async (_path, chunkId) =>
        chunkId === "navmesh" ? new Uint8Array([1, 2, 3]) : null,
    });
    expect(loaded.navmeshByGuid("scene-1")).toEqual(new Uint8Array([1, 2, 3]));
    // A Dynamic NavMesh ignores the bake its Scene still holds, so no game ships it.
    scene.actors.push(createActor("nav", "NavMesh", { components: [{ id: "nav-c", classId: "NavMeshComponent", properties: { type: "dynamic" } }] }));
    expect(loaded.navmeshByGuid("scene-1")).toBeNull();
  });

  it("reads the Scene audioReverb extra chunk for packed Play", async () => {
    const scene = createDefaultScene();
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/main.scene.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "scene-1",
            type: "Scene",
            name: "Main",
            engineVersion: "0.0.0",
            version: SCENE_SCHEMA_VERSION,
            mode: "thin",
            dependencies: [],
            payload: {},
            chunks: [
              {
                id: "audioReverb",
                kind: "bytes",
                mime: "application/octet-stream",
                sha256: "ee",
                byteLength: 2, locator: { inline: { offset: 0, length: 2 } },
              },
            ],
          },
        },
      ],
      loadDocument: async () => scene,
      readAssetChunk: async (_path, chunkId) =>
        chunkId === "audioReverb" ? new Uint8Array([9, 8]) : null,
    });
    expect(loaded.audioReverbByGuid("scene-1")).toEqual(new Uint8Array([9, 8]));
  });

  it("loads Font documents into payloads without replacing source bytes", async () => {
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/Display.font.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "font-1",
            type: "Font",
            name: "Custom Font",
            engineVersion: "0.0.0",
            version: 1,
            mode: "thin",
            dependencies: [],
            payload: {},
            chunks: [
              {
                id: "source",
                kind: "bytes",
                mime: "font/ttf",
                sha256: "dd",
                byteLength: 3, locator: { inline: { offset: 0, length: 3 } },
              },
            ],
          },
        },
      ],
      loadDocument: async (kind) => {
        expect(kind).toBe("font");
        return { family: "Display" };
      },
      readAssetChunk: async (_path, chunkId) =>
        chunkId === "source" ? new Uint8Array([7, 8, 9]) : null,
    });
    expect(loaded.payloadByGuid("font-1")).toEqual({ family: "Display" });
    expect(loaded.bytesByGuid("font-1")).toEqual(new Uint8Array([7, 8, 9]));
  });

  it("packs Audio source with payload so the player can route gain", async () => {
    const { decodePackedAudioAsset } = await import("@haptic/assets");
    const kinds: string[] = [];
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/Jump.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "jump",
            type: "Audio",
            name: "Jump",
            engineVersion: "0.0.0",
            version: 1,
            mode: "thin",
            dependencies: [],
            payload: { volume: 0.5, audioChannelGuid: "sfx" },
            chunks: [
              {
                id: "source",
                kind: "audio",
                mime: "audio/wav",
                sha256: "aa",
                byteLength: 4, locator: { inline: { offset: 0, length: 4 } },
              },
            ],
          },
        },
      ],
      loadDocument: async (kind) => {
        kinds.push(kind);
        return { volume: 0.5, audioChannelGuid: "sfx", soundAttenuationGuid: null };
      },
      readAssetChunk: async (_path, chunkId) =>
        chunkId === "source" ? new Uint8Array([1, 2, 3, 4]) : null,
    });
    expect(kinds).toEqual(["audio"]);
    const packed = loaded.bytesByGuid("jump");
    expect(packed).toBeTruthy();
    expect(decodePackedAudioAsset(packed!)).toEqual({
      payload: {
        volume: 0.5,
        audioChannelGuid: "sfx",
        soundAttenuationGuid: null,
        clips: [{ chunkId: "source", name: "", weight: 1 }],
        pitch: 1,
        pitchRandom: false,
        pitchMin: 1,
        pitchMax: 1,
        loop: false,
        playbackMode: "decoded",
      },
      source: new Uint8Array([1, 2, 3, 4]),
      sources: [new Uint8Array([1, 2, 3, 4])],
    });
  });

  it("packs every Audio clip blob, not only the default source chunk", async () => {
    const { decodePackedAudioAsset } = await import("@haptic/assets");
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/Jump.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "jump",
            type: "Audio",
            name: "Jump",
            engineVersion: "0.0.0",
            version: 1,
            mode: "thin",
            dependencies: [],
            payload: {
              clips: [
                { chunkId: "source", name: "a", weight: 1 },
                { chunkId: "source:2", name: "b", weight: 1 },
              ],
            },
            chunks: [
              {
                id: "source",
                kind: "audio",
                mime: "audio/wav",
                sha256: "aa",
                byteLength: 3, locator: { inline: { offset: 0, length: 3 } },
              },
              {
                id: "source:2",
                kind: "audio",
                mime: "audio/wav",
                sha256: "bb",
                byteLength: 2, locator: { inline: { offset: 0, length: 2 } },
              },
            ],
          },
        },
      ],
      loadDocument: async () => ({
        clips: [
          { chunkId: "source", name: "a", weight: 1 },
          { chunkId: "source:2", name: "b", weight: 1 },
        ],
      }),
      readAssetChunk: async (_path, chunkId) =>
        chunkId === "source"
          ? new Uint8Array([1, 2, 3])
          : chunkId === "source:2"
            ? new Uint8Array([9, 8])
            : null,
    });
    const packed = loaded.bytesByGuid("jump");
    expect(decodePackedAudioAsset(packed!)?.sources).toEqual([
      new Uint8Array([1, 2, 3]),
      new Uint8Array([9, 8]),
    ]);
  });

  it("serializes Animation payloads as JSON for packed Play", async () => {
    const payload = {
      clipName: "Idle",
      modelGuid: "hero-model",
      skeletonGuid: "hero-skel",
      durationMs: 1800,
    };
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/Hero_Idle.animation.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "hero-idle-anim",
            type: "Animation",
            name: "Hero_Idle",
            engineVersion: "0.0.0",
            version: 1,
            mode: "thin",
            dependencies: ["hero-model", "hero-skel"],
            payload,
            chunks: [],
          },
        },
      ],
      loadDocument: async (kind) => {
        expect(kind).toBe("animation");
        return payload;
      },
      readAssetChunk: async () => null,
    });
    expect(loaded.payloadByGuid("hero-idle-anim")).toEqual(payload);
    expect(JSON.parse(new TextDecoder().decode(loaded.bytesByGuid("hero-idle-anim")!))).toEqual(
      payload,
    );
  });

  it("packs Particle Graph documents as JSON for packed Play", async () => {
    const document = { ...createDefaultParticleGraphDocument("Embers"), materialGuid: "sparks-mat" };
    const loadedKinds: string[] = [];
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/Embers.particlegraph.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "embers",
            type: "ParticleGraph",
            name: "Embers",
            engineVersion: "0.0.0",
            version: 1,
            mode: "thin",
            dependencies: ["sparks-mat"],
            payload: {},
            chunks: [],
          },
        },
      ],
      loadDocument: async (kind) => {
        loadedKinds.push(kind);
        return document;
      },
      readAssetChunk: async () => null,
    });
    expect(loadedKinds).toEqual(["particle-graph"]);
    expect(JSON.parse(new TextDecoder().decode(loaded.bytesByGuid("embers")!))).toEqual(document);
  });

  it("exposes Font facetype-glyphs chunks separately from Font source bytes", async () => {
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/Display.font.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "font-1",
            type: "Font",
            name: "Display",
            engineVersion: "0.0.0",
            version: 1,
            mode: "thin",
            dependencies: [],
            payload: { family: "Display" },
            chunks: [
              {
                id: "source",
                kind: "font",
                mime: "font/woff2",
                sha256: "aa",
                byteLength: 2, locator: { inline: { offset: 0, length: 2 } },
              },
              {
                id: "facetype-glyphs",
                kind: "font-facetype",
                mime: "application/json",
                sha256: "bb",
                byteLength: 3, locator: { inline: { offset: 2, length: 3 } },
              },
            ],
          },
        },
      ],
      loadDocument: async () => ({ family: "Display" }),
      readAssetChunk: async (_path, chunkId) => {
        if (chunkId === "source") return new Uint8Array([1, 2]);
        if (chunkId === "facetype-glyphs") return new Uint8Array([9, 8, 7]);
        return null;
      },
    });
    expect(loaded.bytesByGuid("font-1")).toEqual(new Uint8Array([1, 2]));
    expect(loaded.fontFacetypeBytesByGuid("font-1")).toEqual(new Uint8Array([9, 8, 7]));
  });

  it("exposes Font MSDF JSON and atlas PNG chunks separately from Font source bytes", async () => {
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/Display.font.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "font-1",
            type: "Font",
            name: "Display",
            engineVersion: "0.0.0",
            version: 1,
            mode: "thin",
            dependencies: [],
            payload: { family: "Display" },
            chunks: [
              {
                id: "source",
                kind: "font",
                mime: "font/woff2",
                sha256: "aa",
                byteLength: 2, locator: { inline: { offset: 0, length: 2 } },
              },
              {
                id: "msdf-atlas",
                kind: "font-msdf",
                mime: "application/json",
                sha256: "cc",
                byteLength: 1, locator: { inline: { offset: 2, length: 1 } },
              },
              {
                id: "msdf-atlas-png",
                kind: "font-msdf-png",
                mime: "image/png",
                sha256: "dd",
                byteLength: 1, locator: { inline: { offset: 3, length: 1 } },
              },
            ],
          },
        },
      ],
      loadDocument: async () => ({ family: "Display" }),
      readAssetChunk: async (_path, chunkId) => {
        if (chunkId === "source") return new Uint8Array([1, 2]);
        if (chunkId === "msdf-atlas") return new Uint8Array([9]);
        if (chunkId === "msdf-atlas-png") return new Uint8Array([8]);
        return null;
      },
    });
    expect(loaded.fontMsdfJsonByGuid("font-1")).toEqual(new Uint8Array([9]));
    expect(loaded.fontMsdfPngByGuid("font-1")).toEqual(new Uint8Array([8]));
  });

  it("packs Model payload with GLB source so importScale survives export", async () => {
    const { decodePackedModelAsset } = await import("@haptic/assets");
    const kinds: string[] = [];
    const glb = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 9, 8]);
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/Hero.model.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "hero-model",
            type: "Model",
            name: "Hero",
            engineVersion: "0.0.0",
            version: 1,
            mode: "thin",
            dependencies: [],
            payload: { importScale: 1 },
            chunks: [
              {
                id: "source",
                kind: "geometry",
                mime: "model/gltf-binary",
                sha256: "aa",
                byteLength: 6, locator: { inline: { offset: 0, length: 6 } },
              },
            ],
          },
        },
      ],
      loadDocument: async (kind) => {
        kinds.push(kind);
        return {
          importScale: 4,
          materialSlots: [{ index: 0, name: "Body", materialGuid: "mat-1" }],
          skeletonGuid: "skel-1",
        };
      },
      readAssetChunk: async (_path, chunkId) =>
        chunkId === "source" ? glb : null,
    });
    expect(kinds).toEqual(["model"]);
    const packed = loaded.bytesByGuid("hero-model");
    expect(packed).toBeTruthy();
    expect(decodePackedModelAsset(packed!)).toEqual({
      payload: {
        importScale: 4,
        materialSlots: [{ index: 0, name: "Body", materialGuid: "mat-1" }],
        skeletonGuid: "skel-1",
        simpleColliders: [],
        occluder: null,
        autoLod: true,
      },
      source: glb,
    });
    expect(loaded.payloadByGuid("hero-model")).toMatchObject({ importScale: 4 });
  });

  it("packs a Model with its Skeleton's sockets, reading the Skeleton once", async () => {
    const { decodePackedModelAsset } = await import("@haptic/assets");
    const kinds: string[] = [];
    const glb = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 9, 8]);
    const header = (guid: string, type: string, path: string) => ({
      rootId: "project",
      path,
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [], guid, type, name: guid, engineVersion: "0.0.0", version: 1,
        mode: "thin" as const, dependencies: [], payload: {},
        chunks: type === "Model"
          ? [{ id: "source", kind: "geometry", mime: "model/gltf-binary", sha256: "aa", byteLength: 6, locator: { inline: { offset: 0, length: 6 } } }]
          : [],
      },
    });
    const grip = { name: "Grip", bone: "hand", position: [0, 0.1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
    const loaded = await loadFixtureExportDocuments({
      assets: [
        header("hero", "Model", "assets/Hero.model.hasset"),
        header("rogue", "Model", "assets/Rogue.model.hasset"),
        header("rig", "Skeleton", "assets/Rig.skeleton.hasset"),
      ],
      loadDocument: async (kind) => {
        kinds.push(kind);
        return kind === "skeleton" ? { kind: "skin", bones: [{ name: "hand" }], sockets: [grip] } : { skeletonGuid: "rig" };
      },
      readAssetChunk: async (_path, chunkId) => (chunkId === "source" ? glb : null),
    });
    for (const guid of ["hero", "rogue"]) {
      expect(decodePackedModelAsset(loaded.bytesByGuid(guid)!)!.payload.sockets).toEqual([grip]);
    }
    expect(kinds.filter((kind) => kind === "skeleton")).toHaveLength(2);
  });

  it("serializes SceneLayer documents as JSON payloads", async () => {
    const layer = createDefaultSceneLayer();
    layer.name = "HUD";
    const kinds: string[] = [];
    const loaded = await loadFixtureExportDocuments({
      assets: [
        {
          rootId: "project",
          path: "assets/Hud.scenelayer.hasset",
          header: {
            dependencyMetadataVersion: 1, requiredDependencies: [],
            guid: "hud",
            type: "SceneLayer",
            name: "HUD",
            engineVersion: "0.0.0",
            version: 1,
            mode: "thin",
            dependencies: [],
            payload: {},
            chunks: [],
          },
        },
      ],
      loadDocument: async (kind) => {
        kinds.push(kind);
        return layer;
      },
      readAssetChunk: async () => null,
    });
    expect(kinds).toEqual(["scene-layer"]);
    expect(loaded.payloadByGuid("hud")).toMatchObject({ name: "HUD" });
    expect(
      JSON.parse(new TextDecoder().decode(loaded.bytesByGuid("hud")!)).name,
    ).toBe("HUD");
  });
});

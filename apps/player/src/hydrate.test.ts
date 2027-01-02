import { describe, expect, it, vi } from "vitest";
import {
  createDefaultWaterDefinition,
  createActor,
  createDefaultScene,
  createMeshComponent,
  DEFAULT_RENDER_PROJECT_SETTINGS,
  normalizeRenderSettings,
} from "@haptic/core";
import { createDefaultAnimGraph, createStateGraph, parseAnimGraphDocument, singlePlayerOf } from "@haptic/anim-graph";
import {
  createDefaultMaterialDocument,
  createDefaultMaterialFunctionDocument,
} from "@haptic/shader-graph";
import {
  createDefaultBehaviourTree,
  createDefaultBlackboard,
} from "@haptic/behaviour-tree";
import {
  PARTICLE_GRAPH_LIMITS,
  createDefaultParticleGraphDocument,
} from "@haptic/particle-graph";
import {
  createDefaultParticleEmitterPayload,
  createDefaultParticleSystemPayload,
  createDefaultSpriteAnimationPayload,
  normalizeAudioPayload,
} from "@haptic/assets";
import {
  COMPLEX_COLLISION_EXPORT_TYPE,
  decodeComplexCollisionMesh,
  exportGame as buildExport,
  type ExportGameOptions,
  navmeshExportGuid,
  packedBootControls,
  packedContentFromGame,
  packedPlayControls,
  packedSourceControls,
} from "@haptic/exporter";
import { resolveAudioPlayback } from "@haptic/assets";
import { AudioService, FakeAudioPlaybackBackend } from "@haptic/render";
import { RuntimeDataCatalog } from "@haptic/runtime";
import { loadGameAudioClipBytes, loadGameFromFiles } from "./artifact";

// Hydration fixtures explicitly prepare their offered content. Required-edge
// loading, missing dependencies, and deferred reads are covered by artifact tests.
const exportGame = (options: ExportGameOptions) => buildExport({ ...options, assets: options.assets.map(asset => ({ ...asset, startupRequired: true, requiredDependencies: [] })) });
const encoder = new TextEncoder();

function pngIhdr(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0, 0, 0, 13], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

describe("packedContentFromGame", () => {
  it("hydrates independent Data Definitions and owned hierarchical entries", async () => {
    const payloads = [
      { guid: "quality", type: "Enum", payload: { members: [{ name: "Rare", value: 1 }] } },
      { guid: "stats", type: "DataDefinition", payload: { kind: "dataDefinition", fields: [
        { id: "power", name: "Power", typeId: "int" }, { id: "quality", name: "Quality", typeId: "enum", typeClassId: "quality" },
      ] } },
      { guid: "tree", type: "DataTree", payload: { kind: "dataTree", defaultDefinitionGuid: "stats", entries: [
        { id: "items", parentId: null, name: "Items", definitionGuid: null, values: {} },
        { id: "high", parentId: "items", name: "High", definitionGuid: "stats", values: { Power: 42, Quality: "Rare" } },
        { id: "low", parentId: "high", name: "Low", values: { Power: 7, Quality: "Rare" } },
      ] } },
    ];
    const exported = await exportGame({
      platform: "web",
      bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [],
      assets: payloads.map(({ guid, type, payload }) => ({ guid, type, sceneGuid: "scene", bytes: encoder.encode(JSON.stringify(payload)) })),
    });
    if (!exported.ok) throw new Error(exported.error);
    const game = await loadGameFromFiles(exported.value.files);
    const content = packedContentFromGame(game);
    const data = new RuntimeDataCatalog(content.dataAssets);
    expect(content.dataAssets?.map((entry) => entry.type)).toEqual(expect.arrayContaining(["DataDefinition", "DataTree", "Enum"]));
    expect(data.getChildren("tree")).toEqual(["Items"]);
    expect(data.getDescendants("tree")).toEqual(["Items", "Items/High", "Items/High/Low"]);
    expect(data.readEntry("tree", "Items/High", "stats")).toEqual({ Power: 42, Quality: "Rare" });
    expect(data.readEntry("tree", "Items/High/Low", "stats")).toEqual({ Power: 7, Quality: "Rare" });
    expect(data.getParent("tree", "Items/High/Low")).toBe("Items/High");
    expect(data.hasEntry("tree", "Items")).toBe(true);
    expect(data.canReadEntry("tree", "Items")).toBe(false);
    expect(data.readEntry("tree", "Items/High/Low", "other-definition")).toBeNull();
    expect(data.readEntry("tree", "low")).toBeNull();
    expect(data.readEntry("tree", "Low")).toBeNull();
  });

  it("packages curve assets as sorted curves the runtime can read and sends them with the source content", async () => {
    const payload = { curve: { Keys: [
      { Time: 2, Value: 50, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 },
      { Time: 0, Value: 100, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 },
    ], Before: "constant", After: "constant" } };
    const exported = await exportGame({
      platform: "web",
      bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [],
      assets: [{ guid: "falloff", type: "FloatCurve", sceneGuid: "scene", bytes: encoder.encode(JSON.stringify(payload)) }],
    });
    if (!exported.ok) throw new Error(exported.error);
    const game = await loadGameFromFiles(exported.value.files);
    const content = packedContentFromGame(game);
    expect(content.curveAssets).toHaveLength(1);
    expect(content.curveAssets[0]).toMatchObject({ guid: "falloff", type: "FloatCurve" });
    expect(content.curveAssets[0]!.payload.curve.Keys.map((key) => key.Time)).toEqual([0, 2]);
    const load = packedSourceControls(game, content).find((control) => control.type === "loadSceneContent");
    expect(load && "curveAssets" in load ? load.curveAssets : undefined).toEqual(content.curveAssets);
  });

  it("does not decode binary asset payloads as JSON during hydration", async () => {
    const binaryTypes = ["Texture", "Model", "Font", "Audio", "Navmesh", "AudioReverb"];
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [] });
    if (!exported.ok) throw new Error(exported.error);
    const game = await loadGameFromFiles(exported.value.files);
    for (const type of binaryTypes) {
      game.manifest.assets!.push({ guid: type, type, encoding: "bytes" });
      game.payloads.set(type, new Uint8Array([0xff, 0xfe, 0xfd]));
    }
    // Packed audio metadata was already extracted from its binary envelope.
    game.audioPayloads.set("Audio", normalizeAudioPayload({}));
    const binary = new Set(game.payloads.values());
    const decode = vi.spyOn(TextDecoder.prototype, "decode");
    try {
      packedContentFromGame(game);
      expect(decode.mock.calls.some(([bytes]) => binary.has(bytes as Uint8Array))).toBe(false);
    } finally { decode.mockRestore(); }
  });
  it("hydrates live render target assets without treating them as uploaded images", async () => {
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [],
      assets: [
        { guid: "scene", type: "Scene", sceneGuid: "scene", bytes: encoder.encode(JSON.stringify(createDefaultScene())) },
        { guid: "depth", type: "RenderTarget", sceneGuid: "scene", bytes: encoder.encode(JSON.stringify({ mode: "DepthPass", width: 128, height: 64 })) },
        { guid: "image", type: "RenderTargetTexture", sceneGuid: "scene", bytes: encoder.encode(JSON.stringify({ renderTargetGuid: "depth" })) },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const game = await loadGameFromFiles(packed.value.files);
    const content = packedContentFromGame(game);
    expect(content.renderTargets.get("depth")).toEqual({ mode: "DepthPass", width: 128, height: 64 });
    expect(content.renderTargetTextures.get("image")).toEqual({ renderTargetGuid: "depth" });
    expect(game.textureBytes.has("image")).toBe(false);
  });

  it("hydrates sprite, tilemap, and navmesh payloads from the packed game", async () => {
    const scene = {
      ...createDefaultScene(),
      name: "Arena",
    };
    const sprite = {
      textureGuid: "tex-1",
      pixelsPerUnit: 100,
      frames: [
        {
          name: "idle",
          u: 0,
          v: 0,
          uSize: 1,
          vSize: 1,
          durationMs: 100,
          pivot: { x: 0.5, y: 0.5 },
        },
      ],
      clips: [{ name: "Idle", frames: ["idle"] }],
    };
    const tilemap = {
      tilesets: [{ guid: "tileset-1", firstGid: 1, tileCount: 1 }],
      tileWidth: 16,
      tileHeight: 16,
      chunkSize: 32,
      layers: [],
    };
    const tileset = {
      textureGuid: "tex-1",
      atlasWidth: 16,
      atlasHeight: 16,
      tileWidth: 16,
      tileHeight: 16,
      margin: 0,
      spacing: 0,
      tiles: [],
    };
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      pixelsPerUnit: 50,
      sortingLayers: ["Default", "Props", "Characters"],
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(scene)),
        },
        {
          guid: "sprite-1",
          type: "Sprite",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(sprite)),
        },
        {
          guid: "tex-walk",
          type: "Texture",
          sceneGuid: "scene-1",
          bytes: pngIhdr(200, 100),
        },
        {
          guid: "walk-anim",
          type: "SpriteAnimation",
          sceneGuid: "scene-1",
          bytes: encoder.encode(
            JSON.stringify({
              ...createDefaultSpriteAnimationPayload(),
              frames: [
                {
                  textureGuid: "tex-walk",
                  durationMs: 100,
                  pivot: { x: 0.5, y: 0.5 },
                  collision: [{ kind: "box" as const, x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" as const }],
                },
              ],
            }),
          ),
        },
        {
          guid: "water-1", type: "Water", sceneGuid: "scene-1", bytes: encoder.encode(JSON.stringify({ ...createDefaultWaterDefinition(), waveHeight: 1.2 })),
        },
        {
          guid: "tilemap-1",
          type: "Tilemap",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(tilemap)),
        },
        {
          guid: "tileset-1",
          type: "Tileset",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(tileset)),
        },
        {
          guid: navmeshExportGuid("scene-1"),
          type: "NavMesh",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([4, 5, 6]),
        },
        {
          guid: "anim-1",
          type: "AnimationGraph3D",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(createDefaultAnimGraph("Hero"))),
        },
        {
          guid: "bt-1",
          type: "BehaviourTree",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(createDefaultBehaviourTree("AI"))),
        },
        {
          guid: "bb-1",
          type: "Blackboard",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(createDefaultBlackboard("Keys"))),
        },
        {
          guid: navmeshExportGuid("scene-2"),
          type: "NavMesh",
          sceneGuid: "scene-2",
          bytes: new Uint8Array([7, 8]),
        },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const game = await loadGameFromFiles(packed.value.files);
    const content = packedContentFromGame(game);
    expect(content.spritePayloads.get("sprite-1")?.textureGuid).toBe("tex-1");
    expect(content.spriteAnimationPayloads.get("walk-anim")?.frames[0]).toMatchObject({
      textureGuid: "tex-walk",
      width: 200,
      height: 100,
    });
    expect(content.tilemapPayloads.get("tilemap-1")?.tilesets[0]?.guid).toBe("tileset-1");
    expect(content.tilesetPayloads.get("tileset-1")?.textureGuid).toBe("tex-1");
    expect(content.navmeshBytes).toEqual(new Uint8Array([4, 5, 6]));
    expect(content.navmeshByScene.get("scene-2")).toEqual(new Uint8Array([7, 8]));
    expect(content.animGraphs.some((entry) => entry.guid === "anim-1")).toBe(true);
    expect(content.behaviourTrees.some((entry) => entry.guid === "bt-1")).toBe(true);
    expect(content.blackboards.some((entry) => entry.guid === "bb-1")).toBe(true);
    expect(content.pixelsPerUnit).toBe(50);
    expect(content.sortingLayers).toEqual(["Default", "Props", "Characters"]);
    expect(content.pixelPerfect).toBe(false);
    expect(content.nearestTextures).toBe(false);
    expect(content).not.toHaveProperty("userInterfaces");
    expect(content.waterPayloads.get("water-1")).toMatchObject({ waveHeight: 1.2 });
    const controls = packedPlayControls(content);
    expect(controls.find((entry) => entry.type === "loadWater")).toMatchObject({ waters: [{ guid: "water-1", document: { waveHeight: 1.2 } }] });
    expect(controls.some((entry) => entry.type === "loadSprites")).toBe(true);
    expect(controls.some((entry) => entry.type === "loadTilemaps")).toBe(true);
    // The startup mesh travels once, in `load.sceneNavmeshBytes`: the control names no second copy.
    expect(content.navmeshByScene.get("scene-1")).toBe(content.navmeshBytes);
    expect(controls.filter((entry) => entry.type === "loadNavMesh")).toEqual([{ type: "loadNavMesh" }]);
    expect(controls.some((entry) => entry.type === "loadAnimGraphs")).toBe(true);
    expect(controls.some((entry) => entry.type === "loadBehaviourTrees")).toBe(true);
  });

  it("ships pre-baked triangle meshes only for Models used with Use Complex Collision", async () => {
    const { buildBoxGlbFixture, encodePackedModelAsset } = await import(
      "@haptic/assets"
    );
    const packedModel = encodePackedModelAsset(
      {
        importScale: 2,
        materialSlots: [],
        skeletonGuid: null,
        simpleColliders: [],
      },
      buildBoxGlbFixture(1),
    );
    const scene = createDefaultScene();
    scene.actors.push(createActor("hero", "Hero", { components: [{
      id: "mesh", classId: "MeshComponent", properties: { assetGuid: "hero-model", collisionMode: "simple" },
    }] }));
    // A Class spawned only at runtime; its prefab Mesh uses Complex Collision.
    const rockComponents = [{ id: "mesh", classId: "MeshComponent", properties: { assetGuid: "rock-model", collisionMode: "complex" } }];
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [{ assetGuid: "rock-class", classId: "Rock", source: "", anchors: [], entryPoints: [], components: rockComponents }],
      assets: [
        { guid: "scene-1", type: "Scene", sceneGuid: "scene-1", bytes: encoder.encode(JSON.stringify(scene)) },
        { guid: "rock-class", type: "Class", sceneGuid: "scene-1", bytes: encoder.encode(JSON.stringify({ components: rockComponents })) },
        { guid: "hero-model", type: "Model", sceneGuid: "scene-1", name: "Hero", bytes: packedModel },
        { guid: "rock-model", type: "Model", sceneGuid: "scene-1", name: "Rock", bytes: packedModel },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    // Baked at export into a sidecar equal to the runtime cook; the simple-collision Model gets none.
    const { cookComplexCollisionMesh, decodePackedModelAsset } = await import("@haptic/assets");
    const sidecars = packed.value.manifest.assets.filter((entry) => entry.type === COMPLEX_COLLISION_EXPORT_TYPE);
    expect(sidecars.map((entry) => entry.ownerGuid)).toEqual(["rock-model"]);
    const model = decodePackedModelAsset(packedModel)!;
    const runtimeCook = cookComplexCollisionMesh(model.source, model.payload)!;
    const baked = decodeComplexCollisionMesh(packed.value.files.get(sidecars[0]!.path!)!);
    expect(baked.positions).toEqual(runtimeCook.positions);
    expect(baked.indices).toEqual(runtimeCook.indices);
    expect(baked.indices.constructor).toBe(runtimeCook.indices.constructor);
    const game = await loadGameFromFiles(packed.value.files);
    const content = packedContentFromGame(game);
    expect(content.modelPayloads.get("hero-model")?.importScale).toBe(2);
    expect([...content.complexMeshes.keys()]).toEqual(["rock-model"]);
    expect(content.complexMeshes.get("rock-model")?.positions).toEqual(runtimeCook.positions);
    const loadModels = packedPlayControls(content).find((entry) => entry.type === "loadModels");
    expect(loadModels?.type === "loadModels" ? loadModels.complexMeshes : undefined).toEqual([{
      guid: "rock-model", positions: expect.any(Float32Array), indices: expect.any(Uint16Array),
    }]);
    // A script switching the simple Model to Complex Collision is served on demand.
    expect((await game.cookComplexCollision?.("hero-model"))?.positions).toHaveLength(8 * 3);
    expect(await game.cookComplexCollision?.("unloaded-model")).toBeNull();
    // The cooked mesh outlives the Model's trimmed source bytes.
    const cooked = game.complexMeshes?.get("rock-model");
    expect(cooked).toBeDefined();
    game.modelBytes.delete("rock-model");
    expect(await game.cookComplexCollision?.("rock-model")).toBe(cooked);
  });

  it("ships the triangles of a Model that is ground for a Dynamic NavMesh, and reads them only when it asks", async () => {
    const { buildBoxGlbFixture, cookComplexCollisionMesh, encodePackedModelAsset } = await import("@haptic/assets");
    const payload = { importScale: 2, materialSlots: [], skeletonGuid: null, simpleColliders: [], autoLod: true }, glb = buildBoxGlbFixture(1);
    const scene = createDefaultScene();
    scene.actors.push(
      createActor("nav", "NavMesh", { components: [{ id: "n", classId: "NavMeshComponent", properties: { type: "dynamic" } }] }),
      createActor("rock", "Rock", { components: [{ id: "mesh", classId: "MeshComponent", properties: { assetGuid: "rock-model" } }] }));
    const packed = await exportGame({
      platform: "web", bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [],
      assets: [
        { guid: "scene-1", type: "Scene", sceneGuid: "scene-1", bytes: encoder.encode(JSON.stringify(scene)) },
        { guid: "rock-model", type: "Model", sceneGuid: "scene-1", name: "Rock", bytes: encodePackedModelAsset(payload, glb) },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const game = await loadGameFromFiles(packed.value.files);
    // Physics has no use for them, so they are not loaded with the Scene.
    expect(packedContentFromGame(game).complexMeshes.size).toBe(0);
    // The Model's own bytes are not parsed again.
    game.modelBytes.delete("rock-model");
    expect((await game.cookComplexCollision?.("rock-model"))?.positions).toEqual(cookComplexCollisionMesh(glb, payload)!.positions);
  });

  it("resolves packed Animation Graph clips from Animation assets and maps clip guids", async () => {
    const graph = createDefaultAnimGraph("Hero");
    graph.stateMachine.states[0]!.stateGraph = createStateGraph("3d", { assetGuid: "hero-idle-anim", durationMs: 1000 });
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(createDefaultScene())),
        },
        {
          guid: "hero-idle-anim",
          type: "Animation",
          sceneGuid: "scene-1",
          bytes: encoder.encode(
            JSON.stringify({
              clipName: "Idle",
              modelGuid: "hero-model",
              skeletonGuid: "hero-skel",
              durationMs: 1800,
            }),
          ),
        },
        {
          guid: "anim-1",
          type: "AnimationGraph3D",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(graph)),
        },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const content = packedContentFromGame(await loadGameFromFiles(packed.value.files));
    const loaded = parseAnimGraphDocument(content.animGraphs.find((entry) => entry.guid === "anim-1")?.document);
    expect(singlePlayerOf(loaded!.stateMachine.states[0]!.stateGraph)?.data).toMatchObject({
      assetGuid: "hero-idle-anim",
      clipName: "Idle",
      durationMs: 1800,
    });
    expect(content.modelClipAnimationGuids.get("hero-model")?.get("Idle")).toBe(
      "hero-idle-anim",
    );
  });

  it("includes BT Play Animation clips in the packed worker clip catalog", async () => {
    const tree = createDefaultBehaviourTree("Guard");
    const task = tree.nodes.find((node) => node.kind === "task");
    expect(task).toBeTruthy();
    task!.classId = "bt.task.playAnimation";
    task!.properties = {
      clipKind: "sprite",
      clipAssetGuid: "idle-1",
    };
    const animation = createDefaultSpriteAnimationPayload();
    animation.frames[0]!.durationMs = 200;
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: encoder.encode(
            JSON.stringify({
              ...createDefaultScene(),
              actors: [
                createActor("guard", "Guard", {
                  components: [
                    {
                      id: "bt-1",
                      classId: "BehaviourTreeComponent",
                      properties: { treeGuid: "tree-1" },
                    },
                  ],
                }),
              ],
            }),
          ),
        },
        {
          guid: "tree-1",
          type: "BehaviourTree",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(tree)),
        },
        {
          guid: "idle-1",
          type: "SpriteAnimation",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(animation)),
        },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const content = packedContentFromGame(await loadGameFromFiles(packed.value.files));
    expect(content.spriteAnimationPayloads.has("idle-1")).toBe(true);
    expect(content.animClipCatalog).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          guid: "idle-1",
          type: "SpriteAnimation",
          durationMs: expect.any(Number),
        }),
      ]),
    );
    expect(content.animClipCatalog.find((entry) => entry.guid === "idle-1")?.durationMs).toBeGreaterThan(0);
  });

  it("hydrates Material and Material Function documents from the packed game", async () => {
    const surface = createDefaultMaterialDocument("Rock");
    const postProcess = createDefaultMaterialDocument("Bloom", "postProcess");
    const fn = createDefaultMaterialFunctionDocument("Tint");
    const mesh = createMeshComponent("mesh-1", "box");
    mesh.properties.materialGuid = "mat-rock";
    const scene = {
      ...createDefaultScene(),
      name: "Arena",
      settings: {
        ...createDefaultScene().settings,
        postProcessStack: [{ id: "bloom", materialGuid: "mat-bloom", enabled: true }],
      },
      actors: [
        createActor("hero", "Hero", {
          components: [mesh],
        }),
      ],
    };
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(scene)),
        },
        {
          guid: "mat-rock",
          type: "Material",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(surface)),
        },
        {
          guid: "mat-bloom",
          type: "Material",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(postProcess)),
        },
        {
          guid: "fn-tint",
          type: "MaterialFunction",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(fn)),
        },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const game = await loadGameFromFiles(packed.value.files);
    const content = packedContentFromGame(game);
    expect(content.materialDocuments.get("mat-rock")?.name).toBe("Rock");
    expect(content.materialDocuments.get("mat-bloom")?.domain).toBe("postProcess");
    expect(content.materialFunctions.get("fn-tint")?.name).toBe("Tint");
    expect(content.postProcessStack.map((entry) => entry.materialGuid)).toEqual([
      "mat-bloom",
    ]);
  });

  it("hydrates packed Basic emitter, Particle Graph and Particle System payloads", async () => {
    const emitter = createDefaultParticleEmitterPayload();
    emitter.emitter.capacity = 64;
    emitter.render.materialGuid = "mat-1";
    const graph = { ...createDefaultParticleGraphDocument("Embers"), materialGuid: "mat-2" };
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(createDefaultScene())),
        },
        {
          guid: "em-1",
          type: "ParticleEmitter",
          sceneGuid: "scene-1",
          // A P17 look field left in an unreleased document.
          bytes: encoder.encode(
            JSON.stringify({ ...emitter, textureGuid: "tex-1" }),
          ),
        },
        {
          guid: "pg-1",
          type: "ParticleGraph",
          sceneGuid: "scene-1",
          // Out-of-range settings from a hand-edited document.
          bytes: encoder.encode(
            JSON.stringify({ ...graph, settings: { ...graph.settings, capacity: 99999 } }),
          ),
        },
        {
          guid: "sys-1",
          type: "ParticleSystem",
          sceneGuid: "scene-1",
          bytes: encoder.encode(
            JSON.stringify({
              ...createDefaultParticleSystemPayload(),
              emitterGuids: ["em-1", "pg-1"],
            }),
          ),
        },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    expect(
      packed.value.manifest.assets.find((entry) => entry.guid === "pg-1")?.encoding,
    ).toBe("json");
    const game = await loadGameFromFiles(packed.value.files);
    const content = packedContentFromGame(game);
    const hydrated = content.particleLibrary.emitters.get("em-1");
    if (hydrated?.kind !== "basic") throw new Error("Expected a Basic emitter");
    expect(hydrated.payload.emitter.capacity).toBe(64);
    expect(hydrated.payload.render.materialGuid).toBe("mat-1");
    expect(hydrated.payload).not.toHaveProperty("textureGuid");
    // The exported player reads graphs through the same normalizer as editor Play.
    const hydratedGraph = content.particleLibrary.emitters.get("pg-1");
    if (hydratedGraph?.kind !== "graph") throw new Error("Expected a Particle Graph");
    expect(hydratedGraph.document.materialGuid).toBe("mat-2");
    expect(hydratedGraph.document.settings.capacity).toBe(PARTICLE_GRAPH_LIMITS.capacity.max);
    expect(hydratedGraph.document.nodes.map((node) => node.id)).toEqual(
      graph.nodes.map((node) => node.id),
    );
    expect(content.particleLibrary.systems.get("sys-1")?.emitterGuids).toEqual([
      "em-1",
      "pg-1",
    ]);
  });

  it("hydrates authored Texture pixel sizes from the packed manifest", async () => {
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(createDefaultScene())),
        },
        {
          guid: "tex-1",
          type: "Texture",
          sceneGuid: "scene-1",
          bytes: pngIhdr(512, 256),
          width: 1024,
          height: 512,
        },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    expect(
      packed.value.manifest.assets.find((entry) => entry.guid === "tex-1"),
    ).toMatchObject({ width: 1024, height: 512 });
    const game = await loadGameFromFiles(packed.value.files);
    const content = packedContentFromGame(game);
    expect(content.texturePixelSizes.get("tex-1")).toEqual({
      width: 1024,
      height: 512,
    });
  });

  it("hydrates Audio mixer, channel, attenuation with its Custom falloff curve, and packed source", async () => {
    const { encodePackedAudioAsset } = await import("@haptic/assets");
    // Half volume at Inner Radius down to a quarter at Max Radius.
    const fade = {
      Keys: [
        { Time: 0, Value: 0.5, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 },
        { Time: 1, Value: 0.25, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 },
      ],
      Before: "constant",
      After: "constant",
    };
    const packedAudio = encodePackedAudioAsset(
      { volume: 0.5, audioChannelGuid: "sfx", soundAttenuationGuid: "near" },
      new Uint8Array([1, 2, 3, 4]),
    );
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      audioMixerGuid: "mixer-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(createDefaultScene())),
        },
        {
          guid: "mixer-1",
          type: "AudioMixer",
          sceneGuid: "scene-1",
          bytes: encoder.encode(
            JSON.stringify({
              globalVolume: 1,
              channels: [{ channelGuid: "sfx", volume: 1 }],
            }),
          ),
        },
        {
          guid: "sfx",
          type: "AudioChannel",
          sceneGuid: "scene-1",
          bytes: encoder.encode(
            JSON.stringify({
              parentChannelGuid: null,
              effects: [{ kind: "environmentReverb", enabled: false }],
            }),
          ),
        },
        {
          guid: "near",
          type: "SoundAttenuation",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify({ innerRadius: 2, maxRadius: 20, falloff: "custom", falloffCurveGuid: "fade" })),
        },
        {
          guid: "fade",
          type: "FloatCurve",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify({ curve: fade })),
        },
        {
          guid: "jump",
          type: "Audio",
          sceneGuid: "scene-1",
          bytes: packedAudio,
        },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const game = await loadGameFromFiles(packed.value.files);
    expect(game.manifest.audioMixerGuid).toBe("mixer-1");
    expect(game.audioBytes.size).toBe(0);
    expect(await loadGameAudioClipBytes(game, "jump", "source")).toEqual(
      new Uint8Array([1, 2, 3, 4]),
    );
    expect(game.audioBytes.get("jump")).toEqual(new Uint8Array([1, 2, 3, 4]));
    const content = packedContentFromGame(game);
    expect(content.audioLibrary.mixerGuid).toBe("mixer-1");
    expect(content.audioLibrary.audio.get("jump")?.volume).toBe(0.5);
    expect(content.audioLibrary.channels.has("sfx")).toBe(true);
    expect(content.audioLibrary.attenuations.get("near")).toMatchObject({ innerRadius: 2, customCurve: fade });
    // The audio service plays the packaged curve: halfway between the radii, 0.5 - 0.25 × 0.5.
    const backend = new FakeAudioPlaybackBackend();
    const diagnostics: string[] = [];
    const service = new AudioService({ backend, onDiagnostic: (entry) => diagnostics.push(entry.code) });
    try {
      service.setLibrary(content.audioLibrary);
      service.setSourceBytes("jump", new Uint8Array([1]));
      await service.unlockAsync();
      service.syncListener({ x: 0, y: 0, z: 0 });
      service.handleCommand({ type: "playSound", assetGuid: "jump", volume: 1, frameId: 1, voiceId: "v", location: { x: 11, y: 0, z: 0 } });
      await service.flush();
      expect(backend.attenuations.get("v")).toBeCloseTo(0.375, 9);
      expect(diagnostics).toEqual([]);
    } finally { service.dispose(); }
    expect(
      resolveAudioPlayback({
        audio: content.audioLibrary.audio.get("jump")!,
        playCallVolume: 0.5,
        mixer: content.audioLibrary.mixers.get("mixer-1") ?? null,
        channels: content.audioLibrary.channels,
      }).gain,
    ).toBe(0.25);
  });

  it("hydrates every packed Audio clip onto guid:chunk keys", async () => {
    const { audioClipCacheKey, encodePackedAudioAsset } = await import(
      "@haptic/assets"
    );
    const packedAudio = encodePackedAudioAsset(
      {
        clips: [
          { chunkId: "source", name: "a", weight: 1 },
          { chunkId: "source:2", name: "b", weight: 1 },
        ],
      },
      [new Uint8Array([1, 2, 3]), new Uint8Array([9, 8])],
    );
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(createDefaultScene())),
        },
        {
          guid: "jump",
          type: "Audio",
          sceneGuid: "scene-1",
          bytes: packedAudio,
        },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const game = await loadGameFromFiles(packed.value.files);
    expect(game.audioBytes.size).toBe(0);
    expect(await loadGameAudioClipBytes(game, "jump", "source")).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(await loadGameAudioClipBytes(game, "jump", "source:2")).toEqual(
      new Uint8Array([9, 8]),
    );
    expect(game.audioBytes.get("jump")).toEqual(new Uint8Array([1, 2, 3]));
    expect(game.audioBytes.get(audioClipCacheKey("jump", "source"))).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(game.audioBytes.get(audioClipCacheKey("jump", "source:2"))).toEqual(
      new Uint8Array([9, 8]),
    );
    expect(packedContentFromGame(game).audioLibrary.audio.get("jump")?.clips).toEqual(
      [
        { chunkId: "source", name: "a", weight: 1 },
        { chunkId: "source:2", name: "b", weight: 1 },
      ],
    );
  });

  it("hydrates a packed audioReverb sidecar for the startup scene", async () => {
    const { audioReverbExportGuid } = await import("@haptic/exporter");
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(createDefaultScene())),
        },
        {
          guid: audioReverbExportGuid("scene-1"),
          type: "AudioReverb",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([4, 5, 6]),
        },
        {
          guid: audioReverbExportGuid("scene-2"),
          type: "AudioReverb",
          sceneGuid: "scene-2",
          bytes: new Uint8Array([7, 8]),
        },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const game = await loadGameFromFiles(packed.value.files);
    expect(game.audioReverbBytes.get("scene-1")).toEqual(new Uint8Array([4, 5, 6]));
    const content = packedContentFromGame(game);
    expect(content.audioReverbBytes).toEqual(new Uint8Array([4, 5, 6]));
    expect(content.audioReverbByScene.get("scene-2")).toEqual(new Uint8Array([7, 8]));
  });

  it("hydrates packed binary HPLD landscape sidecars without base64", async () => {
    const { encodeLandscapeChunk, landscapeChunkId, parseLandscapeProperties } = await import("@haptic/core");
    const { LANDSCAPE_EXPORT_TYPE, landscapeExportGuid, componentChunkKey } = await import("@haptic/exporter");
    const terrain = parseLandscapeProperties({
      width: 32,
      depth: 32,
      subdivisions: 4,
      heights: Float32Array.from({ length: 25 }, (_, i) => (i === 12 ? 7.5 : 0)),
    });
    const chunkId = landscapeChunkId("terrain-1");
    const chunkBytes = encodeLandscapeChunk(terrain);
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(createDefaultScene())),
        },
        {
          guid: landscapeExportGuid("scene-1", chunkId),
          ownerGuid: "scene-1",
          type: LANDSCAPE_EXPORT_TYPE,
          sceneGuid: "scene-1",
          bytes: chunkBytes,
        },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const game = await loadGameFromFiles(packed.value.files);
    const key = componentChunkKey("scene-1", chunkId);
    expect(game.componentChunks.get(key)).toEqual(chunkBytes);
    const content = packedContentFromGame(game);
    expect(content.componentChunks.get(key)).toEqual(chunkBytes);
  });

  it("hydrates packed binary HPFG foliage sidecars owned by their Scene and keeps them with that Scene", async () => {
    const { encodeFoliageChunk, foliageChunkId } = await import("@haptic/core");
    const { FOLIAGE_EXPORT_TYPE, foliageExportGuid, componentChunkKey, gameSourceSubset } = await import("@haptic/exporter");
    const chunkId = foliageChunkId("plants-1");
    const chunkBytes = encodeFoliageChunk([{ transforms: new Float32Array([1, 0, 2, 0, 0, 0, 1, 1, 1, 1]) }]);
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        { guid: "scene-1", type: "Scene", sceneGuid: "scene-1", bytes: encoder.encode(JSON.stringify(createDefaultScene())) },
        { guid: "scene-2", type: "Scene", sceneGuid: "scene-2", bytes: encoder.encode(JSON.stringify(createDefaultScene())) },
        { guid: foliageExportGuid("scene-1", chunkId), ownerGuid: "scene-1", type: FOLIAGE_EXPORT_TYPE, sceneGuid: "scene-1", bytes: chunkBytes },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const entry = packed.value.manifest.assets.find((asset) => asset.type === FOLIAGE_EXPORT_TYPE);
    expect(entry).toMatchObject({ guid: `foliage:scene-1:${chunkId}`, ownerGuid: "scene-1" });
    const game = await loadGameFromFiles(packed.value.files);
    const key = componentChunkKey("scene-1", chunkId);
    expect(game.componentChunks.get(key)).toEqual(chunkBytes);
    expect(packedContentFromGame(game).componentChunks.get(key)).toEqual(chunkBytes);
    expect(gameSourceSubset(game, new Set(["scene-1"])).componentChunks?.get(key)).toEqual(chunkBytes);
    expect(gameSourceSubset(game, new Set(["scene-2"])).componentChunks?.has(key)).toBe(false);
  });

  it("loads lifecycle classes without spawning unplaced actors", async () => {
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [
        {
          assetGuid: "host",
          classId: "HudHost",
          source: "export function onBeginPlay() {}\n",
          anchors: [],
          entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
        },
        {
          assetGuid: "gi",
          classId: "GameInstance",
          source: "export function onBeginPlay() {}\n",
          anchors: [],
          entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
        },
      ],
      assets: [
        { guid: "host", type: "Class", sceneGuid: "scene-1", startupRequired: true, bytes: encoder.encode("{}") },
        { guid: "gi", type: "Class", sceneGuid: "scene-1", startupRequired: true, bytes: encoder.encode("{}") },
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: encoder.encode(JSON.stringify(createDefaultScene())),
        },
      ],
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const game = await loadGameFromFiles(packed.value.files);
    const content = packedContentFromGame(game);
    const boot = packedBootControls(content, game.scripts);
    expect(boot.map((entry) => entry.type)).toEqual(["loadScripts", "play"]);
    const scripts = boot.find((entry) => entry.type === "loadScripts");
    expect(
      scripts?.type === "loadScripts"
        ? scripts.scripts.map((script) => script.classId)
        : undefined,
    ).toEqual(["HudHost", "GameInstance"]);
    expect(scripts?.type === "loadScripts" ? scripts.spawn : undefined).toEqual([]);
  });
});

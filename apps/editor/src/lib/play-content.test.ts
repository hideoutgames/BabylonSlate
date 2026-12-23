import { describe, expect, it } from "vitest";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import {
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  sceneLayerToEditorScene,
} from "@haptic/core";
import {
  buildBoxGlbFixture,
  cookComplexCollisionMeshes,
  createDefaultSpriteAnimationPayload,
  createDefaultSpritePayload,
  createDefaultTilemapPayload,
  createDefaultTilesetPayload,
  normalizeTilemapPayload,
  setTile,
} from "@haptic/assets";
import {
  collectPlayScriptDocuments,
  collectAnimGraphCompileDocuments,
  playLoadTilemapsControl,
  playSpritePayloadsFromGuids,
  playLoadSpritesControl,
  playLoadModelsControl,
  spriteAssetGuidsFromScene,
  skyboxFaceGuidsFromScene,
  environmentTextureGuidsFromScenes,
  postProcessTextureGuidsFromScenes,
  materialInstanceTextureGuidsFromScenes,
  tilemapAssetGuidsFromScene,
  tilesetGuidsFromTilemaps,
  textureGuidsFromPlayPayloads,
  modelAssetGuidsFromScene,
  modelGuidsForPlayRetarget,
  modelSlotMaterialGuidsFromPayloads,
  materialAssetGuidsFromScene,
  postProcessMaterialGuidsFromScene,
  materialGuidsFromScenes,
  playMaterialGuidsFromSources,
  playSceneByGuid,
  materialClosureFromGuids,
  overlayTextureGuidsFromScene,
} from "./play-content";
import { sceneViewportFonts } from "./scene-viewport-assets";

describe("collectPlayScriptDocuments", () => {
  it("keeps Class graphs and drops editor-only assets", () => {
    const graph = {
      nodes: [],
      edges: [],
    };
    const documents = collectPlayScriptDocuments(
      [
        { path: "assets/Hero.class.hasset", content: graph },
        { path: "assets/Tools.euo.hasset", content: graph },
      ],
      {
        "assets/Hero.class.hasset": { type: "Class", parentClass: "Actor" },
        "assets/Tools.euo.hasset": {
          type: "Class",
          parentClass: "EditorUtilityObject",
        },
      },
      (id) =>
        id === "EditorUtilityObject" ? "Object" : id === "Actor" ? "Object" : null,
    );
    expect(documents.map((entry) => entry.path)).toEqual([
      "assets/Hero.class.hasset",
    ]);
    expect(documents[0]?.parentClassId).toBe("Actor");
  });
});

describe("collectAnimGraphCompileDocuments", () => {
  it("maps Play AnimationGraph entries onto compile documents", () => {
    const graph = createDefaultAnimGraph("Loco");
    expect(
      collectAnimGraphCompileDocuments(
        [{ guid: "graph-guid", document: graph }],
        (guid) =>
          guid === "graph-guid" ? "assets/Loco.anim3d.hasset" : null,
      ),
    ).toEqual([
      {
        guid: "graph-guid",
        path: "assets/Loco.anim3d.hasset",
        document: graph,
      },
    ]);
  });
});

describe("scene-referenced Play content", () => {
  it("collects SpriteComponent assetGuid values from a closed scene", () => {
    const scene = createDefaultScene();
    scene.actors.push(
      createActor("hero", "Hero", {
        components: [
          {
            id: "sprite",
            classId: "SpriteComponent",
            properties: { assetGuid: "hero-sprite" },
          },
        ],
      }),
    );
    expect(spriteAssetGuidsFromScene(scene)).toEqual(["hero-sprite"]);
  });

  it("collects TilemapComponent assetGuid values from a closed scene", () => {
    const scene = createDefaultScene();
    scene.actors.push(
      createActor("map", "Map", {
        components: [
          {
            id: "tiles",
            classId: "TilemapComponent",
            properties: { assetGuid: "overworld" },
          },
        ],
      }),
    );
    expect(tilemapAssetGuidsFromScene(scene)).toEqual(["overworld"]);
  });

  it("parses each Sprite and sizes it from its Texture, skipping missing documents", () => {
    const documents: Record<string, unknown> = {
      hero: { textureGuid: "hero-tex", pixelsPerUnit: 32, pivot: { x: 0.5, y: 1 } },
      ghost: { textureGuid: "unsized-tex" },
    };
    const map = playSpritePayloadsFromGuids(
      ["hero", "ghost", "missing"],
      (guid) => documents[guid] ?? null,
      (textureGuid) => (textureGuid === "hero-tex" ? { width: 64, height: 48 } : null),
    );
    expect([...map.keys()]).toEqual(["hero", "ghost"]);
    expect(map.get("hero")).toEqual({
      textureGuid: "hero-tex",
      pixelsPerUnit: 32,
      pivot: { x: 0.5, y: 1 },
      collision: [{ kind: "box" as const, x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" as const }],
      width: 64,
      height: 48,
    });
    expect(map.get("ghost")?.width).toBeUndefined();
  });

  it("builds a worker loadSprites control from sprite and Sprite Animation payloads", () => {
    const sprite = createDefaultSpritePayload();
    const animation = createDefaultSpriteAnimationPayload();
    expect(
      playLoadSpritesControl(
        new Map([["hero-sprite", sprite]]),
        new Map([["walk-anim", animation]]),
        16,
      ),
    ).toEqual({
      type: "loadSprites",
      sprites: [{ guid: "hero-sprite", document: sprite }],
      spriteAnimations: [{ guid: "walk-anim", document: animation }],
      pixelsPerUnit: 16,
    });
    expect(playLoadSpritesControl(new Map(), new Map())).toBeNull();
  });

  it("builds a worker loadModels control from Model payloads and cooked meshes", () => {
    const payload = {
      materialSlots: [],
      skeletonGuid: null,
      importScale: 1,
      simpleColliders: [],
      autoLod: true,
    };
    const cooked = cookComplexCollisionMeshes(
      new Map([["hero-model", buildBoxGlbFixture(1)]]),
      new Map([["hero-model", payload]]),
    );
    expect(
      playLoadModelsControl(new Map([["hero-model", payload]]), cooked),
    ).toMatchObject({
      type: "loadModels",
      models: [{ guid: "hero-model", document: payload }],
      complexMeshes: [{ guid: "hero-model", positions: expect.any(Float32Array), indices: expect.any(Uint16Array) }],
    });
    expect(playLoadModelsControl(new Map())).toBeNull();
  });

  it("collects tileset guids from loaded tilemaps", () => {
    const tilemap = {
      ...createDefaultTilemapPayload(),
      tilesets: [{ guid: "overworld-set", firstGid: 1, tileCount: 4 }],
    };
    expect(tilesetGuidsFromTilemaps(new Map([["overworld", tilemap]]))).toEqual([
      "overworld-set",
    ]);
  });

  it("collects every tileset guid listed on a tilemap", () => {
    const tilemap = normalizeTilemapPayload({
      tilesets: [
        { guid: "ground", firstGid: 1, tileCount: 4 },
        { guid: "deco", firstGid: 5, tileCount: 2 },
      ],
    });
    expect(tilesetGuidsFromTilemaps(new Map([["overworld", tilemap]]))).toEqual([
      "ground",
      "deco",
    ]);
  });

  it("builds a worker loadTilemaps control whose Tilemap chunks cross run-length encoded", () => {
    const tilemap = setTile(createDefaultTilemapPayload(), "layer-1", 2, 0, 5);
    const tileset = createDefaultTilesetPayload();
    const control = playLoadTilemapsControl(
      new Map([["overworld", tilemap]]),
      new Map([["overworld-set", tileset]]),
      16,
    );
    expect(control).toMatchObject({
      type: "loadTilemaps",
      tilesets: [{ guid: "overworld-set", document: tileset }],
      pixelsPerUnit: 16,
    });
    const sent = control!.tilemaps[0]!.document as { layers: Array<{ chunks: Array<Record<string, unknown>> }> };
    expect(sent.layers[0]!.chunks).toEqual([{ cx: 0, cy: 0, runs: [2, 0, 1, 5, 1021, 0] }]);
    // The worker normalizes it back to the same cells.
    expect(normalizeTilemapPayload(sent)).toEqual(tilemap);
    expect(playLoadTilemapsControl(new Map(), new Map())).toBeNull();
  });

  it("collects texture guids from sprite and tileset payloads", () => {
    const sprite = { ...createDefaultSpritePayload(), textureGuid: "tex-sprite" };
    const tileset = {
      ...createDefaultTilesetPayload(),
      textureGuid: "tex-atlas",
    };
    expect(
      textureGuidsFromPlayPayloads(
        new Map([["hero-sprite", sprite]]),
        new Map([["overworld-set", tileset]]),
      ),
    ).toEqual(["tex-sprite", "tex-atlas"]);
  });

  it("collects texture guids from Sprite Animation frames", () => {
    const animation = createDefaultSpriteAnimationPayload();
    animation.frames[0]!.textureGuid = "tex-walk";
    animation.frames.push({
      ...animation.frames[0]!,
      textureGuid: "tex-walk-2",
    });
    expect(
      textureGuidsFromPlayPayloads(
        new Map(),
        new Map(),
        new Map([["walk-anim", animation]]),
      ),
    ).toEqual(["tex-walk", "tex-walk-2"]);
  });

  it("skips missing texture guids and de-duplicates", () => {
    const sprite = { ...createDefaultSpritePayload(), textureGuid: "shared" };
    const tileset = { ...createDefaultTilesetPayload(), textureGuid: "shared" };
    expect(
      textureGuidsFromPlayPayloads(
        new Map([["hero-sprite", sprite]]),
        new Map([["overworld-set", tileset]]),
      ),
    ).toEqual(["shared"]);
    expect(
      textureGuidsFromPlayPayloads(new Map(), new Map()),
    ).toEqual([]);
  });

  it("collects MeshComponent assetGuid values as model assets", () => {
    const scene = createDefaultScene();
    scene.actors.push(
      createActor("tree", "Tree", {
        components: [
          {
            id: "mesh",
            classId: "MeshComponent",
            properties: { meshKind: "box", assetGuid: "tree-glb" },
          },
        ],
      }),
    );
    expect(modelAssetGuidsFromScene(scene)).toEqual(["tree-glb"]);
  });

  it("adds source Model guids needed to Play retargeted Animation rows", () => {
    expect(
      modelGuidsForPlayRetarget(
        ["hero-model"],
        [
          {
            guid: "native",
            payload: {
              clipName: "Idle",
              modelGuid: "hero-model",
              skeletonGuid: "hero-skel",
            },
          },
          {
            guid: "src",
            payload: {
              clipName: "Idle",
              modelGuid: "mixamo-model",
              skeletonGuid: "mixamo-skel",
            },
          },
          {
            guid: "retargeted",
            payload: {
              clipName: "Idle",
              modelGuid: "hero-model",
              skeletonGuid: "hero-skel",
              sourceAnimationGuid: "src",
            },
          },
        ],
      ).sort(),
    ).toEqual(["hero-model", "mixamo-model"]);
  });

  it("collects Model slot material guids for Play compile", () => {
    const payloads = new Map([
      [
        "hero",
        {
          skeletonGuid: null,
          importScale: 1,
          simpleColliders: [],
          autoLod: true,
          materialSlots: [
            { index: 0, name: "Hero Mat", materialGuid: "mat-hero" },
            { index: 1, name: "Eyes", materialGuid: null },
          ],
        },
      ],
      [
        "rock",
        {
          skeletonGuid: null,
          importScale: 1,
          simpleColliders: [],
          autoLod: true,
          materialSlots: [{ index: 0, name: "Rock", materialGuid: "mat-rock" }],
        },
      ],
    ]);
    expect(modelSlotMaterialGuidsFromPayloads(payloads)).toEqual([
      "mat-hero",
      "mat-rock",
    ]);
  });

  it("collects override skybox face texture guids and skips engine defaults", () => {
    const scene = createDefaultScene();
    expect(skyboxFaceGuidsFromScene(scene)).toEqual([]);
    const skybox = scene.actors.find((actor) => actor.id === "actor-skybox");
    expect(skybox).toBeDefined();
    skybox!.components[0]!.properties.faces = {
      px: "tex-right",
      py: null,
      pz: "tex-front",
      nx: null,
      ny: null,
      nz: null,
    };
    expect(skyboxFaceGuidsFromScene(scene)).toEqual(["tex-right", "tex-front"]);
  });
  it("collects distinct environment cubes from the active and destination scene library", () => {
    const active = createDefaultScene();
    active.settings.environmentSource = "texture";
    active.settings.environmentTextureGuid = "active-cube";
    const destination = createDefaultScene();
    destination.settings.environmentSource = "texture";
    destination.settings.environmentTextureGuid = "destination-cube";
    // A cube kept while the scene lights from its Skybox is not loaded.
    const skyLit = createDefaultScene();
    skyLit.settings.environmentTextureGuid = "kept-cube";
    expect(environmentTextureGuidsFromScenes([active, null, destination, active, skyLit])).toEqual(["active-cube", "destination-cube"]);
  });

  it("collects Mesh and Dynamic Runtime Mesh materialGuid values as surface materials", () => {
    const scene = createDefaultScene();
    scene.actors.push(
      createActor("rock", "Rock", {
        components: [
          {
            id: "mesh",
            classId: "MeshComponent",
            properties: { meshKind: "box", materialGuid: "mat-rock" },
          },
          {
            id: "runtime-mesh",
            classId: "DynamicRuntimeMeshComponent",
            properties: { materialGuid: "mat-runtime" },
          },
        ],
      }),
    );
    expect(materialAssetGuidsFromScene(scene)).toEqual(["mat-rock", "mat-runtime"]);
  });

  it("collects landscape materials and every Model and material in mixed foliage strokes", () => {
    const scene = createDefaultScene();
    scene.actors = [createActor("environment", "Environment", { components: [
      { id: "land", classId: "LandscapeComponent", properties: { materialGuid: "terrain" } },
      { id: "plants", classId: "FoliageComponent", properties: { batches: [
        { modelGuid: "oak", materialGuid: "leaves", transforms: [{}] },
        { modelGuid: "pine", materialGuid: "leaves", transforms: [{}] },
      ] } },
    ] })];
    expect(modelAssetGuidsFromScene(scene)).toEqual(["oak", "pine"]);
    expect(materialAssetGuidsFromScene(scene)).toEqual(["terrain", "leaves"]);
  });

  it("loads Text Materials referenced by plain and rich SceneLayer labels", () => {
    const scene = createDefaultScene();
    scene.actors = [createActor("labels", "Labels", { components: [
      { id: "plain", classId: "2DTextComponent", properties: { materialGuid: "plain-fill" } },
      { id: "rich", classId: "2DRichTextComponent", properties: { materialGuid: "rich-fill" } },
    ] })];
    expect(materialAssetGuidsFromScene(scene)).toEqual(["plain-fill", "rich-fill"]);
  });

  it("collects post-process stack guids in authored order, including disabled entries", () => {
    const scene = createDefaultScene();
    scene.settings.postProcessStack = [
      { materialGuid: "pp-a", enabled: true },
      { materialGuid: "pp-b", enabled: false },
    ];
    expect(postProcessMaterialGuidsFromScene(scene)).toEqual(["pp-a", "pp-b"]);
  });

  it("closes over surface materials, stack materials, functions, and textures", () => {
    const scene = createDefaultScene();
    scene.actors[0]!.components.push({
      id: "mesh",
      classId: "MeshComponent",
      properties: { meshKind: "box", materialGuid: "mat-rock" },
    });
    scene.settings.postProcessStack = [{ materialGuid: "pp-blur", enabled: true }];
    const docs: Record<string, unknown> = {
      "mat-rock": {
        domain: "surface",
        nodes: [
          {
            id: "tex",
            type: "param.texture",
            properties: { textureGuid: "tex-albedo" },
          },
          {
            id: "call",
            type: "function.call",
            properties: { functionGuid: "fn-tint" },
          },
        ],
        edges: [],
      },
      "pp-blur": {
        domain: "postProcess",
        nodes: [],
        edges: [],
      },
      "fn-tint": {
        nodes: [
          {
            id: "nested",
            type: "function.call",
            properties: { functionGuid: "fn-inner" },
          },
        ],
        edges: [],
      },
      "fn-inner": {
        nodes: [
          {
            id: "tex",
            type: "param.texture",
            properties: { textureGuid: "tex-lut" },
          },
        ],
        edges: [],
      },
    };
    const guids = [
      ...materialAssetGuidsFromScene(scene),
      ...postProcessMaterialGuidsFromScene(scene),
    ];
    expect(materialClosureFromGuids(guids, (guid) => docs[guid] ?? null)).toMatchObject({
      materials: ["mat-rock", "pp-blur"],
      functions: ["fn-tint", "fn-inner"],
      textures: ["tex-albedo", "tex-lut"],
    });
  });

  it("follows Material Instance parents to the root Material and reports unloaded references", () => {
    const docs: Record<string, unknown> = {
      "inst-red": { kind: "materialInstance", parentGuid: "inst-base", overrides: { Albedo: { kind: "texture", textureAssetGuid: "tex-red" } } },
      "inst-base": { kind: "materialInstance", parentGuid: "mat-root", overrides: {} },
      "mat-root": { nodes: [{ id: "call", type: "function.call", properties: { functionGuid: "fn-missing" } }], edges: [] },
    };
    const closure = materialClosureFromGuids(["inst-red"], (guid) => docs[guid] ?? null);
    expect(closure).toMatchObject({ materials: ["mat-root"], instances: ["inst-red", "inst-base"], textures: ["tex-red"] });
    // Callers load referenced guids that had no content yet, then retry.
    expect(closure.referenced).toContain("fn-missing");
  });

  it("unions material guids across Play library scenes", () => {
    const startup = createDefaultScene();
    startup.settings.postProcessStack = [{ materialGuid: "pp-a", enabled: true }];
    const level2 = createDefaultScene();
    level2.settings.postProcessStack = [{ materialGuid: "pp-b", enabled: true }];
    expect(materialGuidsFromScenes([startup, level2])).toEqual(["pp-a", "pp-b"]);
    expect(playMaterialGuidsFromSources([startup, level2], ["extra"])).toEqual([
      "pp-a",
      "pp-b",
      "extra",
    ]);
  });



  it("resolves an activeScene guid from the Play library", () => {
    const startup = createDefaultScene();
    const level2 = createDefaultScene();
    level2.name = "Level 2";
    expect(
      playSceneByGuid("scene-2", [{ guid: "scene-2", scene: level2 }], {
        guid: "scene-1",
        scene: startup,
      }),
    ).toBe(level2);
  });

  it("reloads the boot Scene from the Play library after the boot document is released", () => {
    const reloaded = createDefaultScene();
    expect(playSceneByGuid("scene-1", [{ guid: "scene-1", scene: reloaded }], { guid: "scene-1" })).toBe(reloaded);
  });
});

describe("SceneLayer Play collection", () => {
  it("collects overlay 2DTexture and 2DMaterial guids from converted layer scenes", () => {
    const layer = createDefaultSceneLayer();
    layer.actors.push(
      createActor("banner", "Banner", {
        classId: "SceneLayerActor",
        components: [
          {
            id: "tex",
            classId: "2DTextureComponent",
            properties: { textureGuid: "tex-banner" },
          },
          {
            id: "mat",
            classId: "2DMaterialComponent",
            properties: { materialGuid: "mat-unlit" },
          },
          { id: "stick", classId: "2DJoystickComponent", properties: { backgroundMaterialGuid: "mat-background", joystickMaterialGuid: "mat-joystick" } },
          { id: "button", classId: "2DButtonComponent", properties: { normalMaterialGuid: "mat-normal", pressedMaterialGuid: "mat-pressed" } },
          {
            id: "sprite",
            classId: "SpriteComponent",
            properties: { assetGuid: "sprite-hud" },
          },
          {
            id: "rich",
            classId: "2DRichTextComponent",
            properties: {
              text: "[img=tex-inline size=14]Hi",
              fontAssetGuid: "font-hud",
            },
          },
        ],
      }),
    );
    const scenes = [sceneLayerToEditorScene(layer)];
    expect(overlayTextureGuidsFromScene(scenes[0])).toEqual([
      "tex-banner",
      "tex-inline",
    ]);
    expect(sceneViewportFonts(scenes[0]!)).toEqual([["font-hud", "bitmap"]]);
    expect(materialAssetGuidsFromScene(scenes[0])).toEqual(["mat-background", "mat-joystick", "mat-unlit", "mat-normal", "mat-pressed"]);
    expect(spriteAssetGuidsFromScene(scenes[0])).toEqual(["sprite-hud"]);
  });
});

it("includes textures from disabled and duplicate post-process entry overrides in Play preparation", () => {
  const scene = createDefaultScene();
  scene.settings.postProcessStack = [
    { id: 'first', materialGuid: 'gain', enabled: false, parameters: {
      Mask: { kind: 'texture', textureAssetGuid: 'mask' }, Gain: { kind: 'float', value: 0.5 },
    } },
    { id: 'second', materialGuid: 'gain', enabled: true, parameters: {
      Mask: { kind: 'texture', textureAssetGuid: 'mask' }, Cleared: { kind: 'texture', textureAssetGuid: null },
    } },
  ];
  expect(postProcessTextureGuidsFromScenes([null, scene, scene])).toEqual(['mask']);
});

it("loads the Texture of a Sprite made from one for the editor's views", () => {
  const scene = createDefaultScene();
  scene.actors = [createActor("robot", "Robot", { components: [
    { id: "body", classId: "SpriteComponent", properties: { assetGuid: "texture-sprite:robot-texture" } },
    { id: "hat", classId: "SpriteComponent", properties: { assetGuid: "hat-sprite" } },
  ] })];
  expect(overlayTextureGuidsFromScene(scene)).toEqual(["robot-texture"]);
});

it("prepares retained surface textures only for the current component assignment", () => {
  const scene = createDefaultScene();
  scene.actors = [createActor("actor", "Actor", { components: [
    { id: "current", classId: "MeshComponent", properties: { materialGuid: "surface" }, materialInstance: {
      materialGuid: "surface", parameters: { Image: { kind: "texture", textureAssetGuid: "instance-texture" }, Empty: { kind: "texture", textureAssetGuid: null } },
    } },
    { id: "stale", classId: "MeshComponent", properties: { materialGuid: "other" }, materialInstance: {
      materialGuid: "surface", parameters: { Image: { kind: "texture", textureAssetGuid: "stale-texture" } },
    } },
  ] })];
  expect(materialInstanceTextureGuidsFromScenes([null, scene, scene])).toEqual(["instance-texture"]);
});

it("loads a Decal's Material, and the Textures of its own Material values, for Play and the editor's views", () => {
  const scene = createDefaultScene();
  scene.actors = [createActor("mark", "Mark", { components: [
    { id: "decal", classId: "DecalComponent", properties: { materialGuid: "decal-material" }, materialInstance: {
      materialGuid: "decal-material", parameters: { Albedo: { kind: "texture", textureAssetGuid: "decal-texture" } },
    } },
  ] })];
  // The Scene viewport and Prefab Preview load the Materials these name (and their Textures) before the decals draw.
  expect(materialGuidsFromScenes([scene])).toEqual(["decal-material"]);
  expect(materialInstanceTextureGuidsFromScenes([scene])).toEqual(["decal-texture"]);
});

describe("SceneLayer control dependencies", () => {
  it("loads assigned control visuals for Play", () => {
    const scene = { ...createDefaultScene(), actors: [createActor("switch", "Switcher", { components: [{ id: "slider", classId: "2DSliderComponent", properties: { trackMaterialGuid: "track-material", thumbTextureGuid: "thumb-texture" } }] })] };
    expect(overlayTextureGuidsFromScene(scene)).toEqual(["thumb-texture"]);
    expect(materialGuidsFromScenes([scene])).toEqual(["track-material"]);
  });
});

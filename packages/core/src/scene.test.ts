import { normalizeSceneLayerCanvasDesign } from "./scene-layer-canvas";
import { describe, expect, it } from "vitest";
import { createDefaultScene } from "./project";
import {
  actorCameraComponent,
  actorSubtree,
  createActor,
  createDefaultSceneSettings,
  createMeshComponent,
  findActor,
  folderSubtree,
  isSceneLayerAnchorActor,
  nextFolderId,
  normalizeScene,
  sceneDefaultCameraActor,
  sceneEnvironmentTextureGuid,
  sceneLayerCameraFrame,
  normalizeTransform,
  wouldCreateComponentCycle,
  wouldCreateCycle,
  wouldCreateFolderCycle,
  type SerializedScene,
} from "./scene";
import { normalizeSceneLayer } from "./scene-layer";

function foldersScene(): SerializedScene {
  return {
    ...createDefaultScene(),
    folders: [
      { id: "root-folder", name: "Root Folder", parentFolderId: null },
      { id: "child-folder", name: "Child Folder", parentFolderId: "root-folder" },
      { id: "other-folder", name: "Other Folder", parentFolderId: null },
    ],
    actors: [
      { ...createActor("inside", "Inside"), folderId: "child-folder" },
      createActor("outside", "Outside"),
    ],
  };
}

function nestedScene(): SerializedScene {
  return {
    ...createDefaultScene(),
    actors: [
      createActor("root", "Root"),
      createActor("child", "Child", { parentId: "root" }),
      createActor("grandchild", "Grandchild", { parentId: "child" }),
      createActor("other", "Other"),
    ],
  };
}

describe("scene schema", () => {
  it("creates a default scene with an empty actor and a possessing camera", () => {
    const scene = createDefaultScene();
    expect(scene.viewportMode).toBe("3d");
    expect(scene.settings.physicsWorld).toBe("3d");
    expect(scene.settings.showNavmesh).toBe(false);
    expect(scene.actors.map((actor) => actor.name)).toEqual([
      "Actor",
      "Skybox",
      "Directional Light",
      "Camera",
    ]);
    expect(scene.actors[0]?.components).toEqual([]);
    expect(scene.actors[3]?.components[0]?.classId).toBe("CameraComponent");
  });

  it("normalizes a partial payload into a valid scene", () => {
    const scene = normalizeScene({
      name: "Partial",
      viewportMode: "2d",
      actors: [{ id: "a" }],
    });
    expect(scene.viewportMode).toBe("2d");
    expect(scene.actors[0]).toMatchObject({
      id: "a",
      classId: "Actor",
      parentId: null,
      visible: true,
      locked: false,
    });
    // 1 m tiles and a 16:9 Layer Camera, in centimetres.
    expect(scene.settings.grid.tileSize).toBe(100);
    expect(scene.settings.grid.snapTranslate).toBe(100);
    expect(scene.settings.grid.tileSubdivisions).toBe(4);
    expect(scene.settings.grid.showGrid).toBe(true);
    expect(scene.settings.cameraBounds2D).toEqual({ width: 1600, height: 900 });
    expect(scene.settings.gravity).toEqual([0, -981, 0]);
    expect(scene.settings.showNavmesh).toBe(false);
    expect(scene.settings.sceneLayers).toEqual([]);
  });

  it("normalizes world-scene SceneLayer spawn entries on settings", () => {
    const scene = normalizeScene({
      settings: {
        sceneLayers: [
          { assetGuid: "hud", zOrder: 4.2, enabled: true },
          { assetGuid: "" },
        ],
      },
    });
    expect(scene.settings.sceneLayers).toEqual([
      { assetGuid: "hud", zOrder: 4, enabled: true },
    ]);
  });

  it("coerces malformed actors and components so Details can open old projects", () => {
    const scene = normalizeScene({
      actors: [
        {
          name: 12,
          visible: "no",
          locked: 1,
          components: "not-an-array",
        },
        {
          id: "keep",
          classId: "Pawn",
          visible: false,
          locked: true,
          components: [
            { properties: null },
            {
              id: "mesh",
              classId: "MeshComponent",
              properties: { meshKind: "box" },
              parentId: "missing",
            },
          ],
        },
      ],
    });
    expect(scene.actors[0]).toMatchObject({
      id: "actor-0",
      name: "Actor 1",
      classId: "Actor",
      visible: true,
      locked: false,
      components: [],
    });
    expect(scene.actors[1]).toMatchObject({
      id: "keep",
      classId: "Pawn",
      visible: false,
      locked: true,
    });
    expect(scene.actors[1]?.components[0]).toMatchObject({
      id: "component-0",
      classId: "MeshComponent",
      properties: {},
      parentId: null,
    });
    expect(scene.actors[1]?.components[1]).toMatchObject({
      id: "mesh",
      properties: { meshKind: "box" },
      parentId: "missing",
    });
  });

  it("keeps prefab instance sourceId and overrideKeys on components", () => {
    const scene = normalizeScene({
      actors: [
        {
          id: "hero",
          components: [
            {
              id: "hero-mesh",
              classId: "MeshComponent",
              properties: { meshKind: "sphere" },
              sourceId: "prefab-mesh",
              overrideKeys: ["meshKind", "transform"],
            },
          ],
        },
      ],
    });
    expect(scene.actors[0]?.components[0]).toMatchObject({
      sourceId: "prefab-mesh",
      overrideKeys: ["meshKind", "transform"],
    });
  });

  it("drops empty prefab instance linkage fields", () => {
    const scene = normalizeScene({
      actors: [
        {
          id: "hero",
          components: [
            {
              id: "hero-mesh",
              classId: "MeshComponent",
              properties: {},
              sourceId: "  ",
              overrideKeys: ["", 2],
            },
          ],
        },
      ],
    });
    expect(scene.actors[0]?.components[0]?.sourceId).toBeUndefined();
    expect(scene.actors[0]?.components[0]?.overrideKeys).toBeUndefined();
  });

  it("rejects a document with duplicate actor ids instead of repairing it", () => {
    expect(() => normalizeScene({
      name: "Level",
      actors: [
        { id: "root", name: "Root" },
        { id: "child", name: "Child", parentId: "root" },
        { id: "root", name: "Impostor" },
      ],
    })).toThrow('"Level" contains duplicate actor id "root" (actors "Root" and "Impostor")');
    expect(() => normalizeSceneLayer({
      name: "HUD",
      actors: [{ id: "button", name: "Play" }, { id: "button", name: "Quit" }],
    })).toThrow('"HUD" contains duplicate actor id "button"');
  });

  it("gives an actor without an id one that no other actor in the document uses", () => {
    const scene = normalizeScene({
      actors: [{ id: "actor-1" }, { name: "Unnamed" }, { id: "actor-1-2" }],
    });
    expect(scene.actors.map((actor) => actor.id)).toEqual(["actor-1", "actor-1-3", "actor-1-2"]);
  });

  it("normalizes a scene without folders to an empty folder list", () => {
    const scene = normalizeScene({ actors: [{ id: "a" }] });
    expect(scene.folders).toEqual([]);
    expect(scene.actors[0]!.folderId).toBeNull();
  });

  it("keeps authored folders and drops malformed rows", () => {
    const scene = normalizeScene({
      folders: [
        { id: "f1", name: "Lighting" },
        { id: "f2", name: "Spots", parentFolderId: "f1" },
        { id: "", name: "Nameless" },
        "junk",
      ],
      actors: [{ id: "a", folderId: "f2" }],
    });
    expect(scene.folders).toEqual([
      { id: "f1", name: "Lighting", parentFolderId: null },
      { id: "f2", name: "Spots", parentFolderId: "f1" },
    ]);
    expect(scene.actors[0]!.folderId).toBe("f2");
  });

  it("clears folder references that no longer exist", () => {
    const scene = normalizeScene({
      folders: [{ id: "f1", name: "Lighting", parentFolderId: "gone" }],
      actors: [{ id: "a", folderId: "missing" }],
    });
    expect(scene.folders[0]!.parentFolderId).toBeNull();
    expect(scene.actors[0]!.folderId).toBeNull();
  });

  it("breaks a folder parent cycle rather than hiding the folders", () => {
    const scene = normalizeScene({
      folders: [
        { id: "f1", name: "One", parentFolderId: "f2" },
        { id: "f2", name: "Two", parentFolderId: "f1" },
      ],
    });
    const roots = scene.folders.filter((folder) => folder.parentFolderId === null);
    expect(roots.length).toBeGreaterThan(0);
  });

  it("gives duplicated folder ids a unique id", () => {
    const scene = normalizeScene({
      folders: [
        { id: "f1", name: "One" },
        { id: "f1", name: "Two" },
      ],
    });
    expect(new Set(scene.folders.map((folder) => folder.id)).size).toBe(2);
  });

  it("never gives a duplicated folder the id a later folder owns, so that folder keeps its actors", () => {
    const scene = normalizeScene({
      folders: [
        { id: "a", name: "A" },
        { id: "a", name: "B" },
        { id: "a-2", name: "C" },
      ],
      actors: [{ id: "x", folderId: "a-2" }],
    });
    expect(new Set(scene.folders.map((folder) => folder.id)).size).toBe(3);
    const home = scene.folders.find((folder) => folder.id === scene.actors[0]!.folderId);
    expect(home?.name).toBe("C");
  });

  it("keeps the grid visible unless showGrid is explicitly false", () => {
    expect(normalizeScene({}).settings.grid.showGrid).toBe(true);
    expect(
      normalizeScene({ settings: { grid: { showGrid: false } } }).settings.grid
        .showGrid,
    ).toBe(false);
    expect(
      normalizeScene({ settings: { grid: { showGrid: "no" } } }).settings.grid
        .showGrid,
    ).toBe(true);
  });

  it("keeps no editor Joystick choice in scene settings: it is an Engine Setting", () => {
    expect(createDefaultScene().settings).not.toHaveProperty("editorJoystickEnabled");
    expect(normalizeScene({ settings: { editorJoystickEnabled: false } }).settings).not.toHaveProperty("editorJoystickEnabled");
  });

  it("keeps the navmesh overlay off unless showNavmesh is explicitly true", () => {
    expect(normalizeScene({}).settings.showNavmesh).toBe(false);
    expect(
      normalizeScene({ settings: { showNavmesh: true } }).settings.showNavmesh,
    ).toBe(true);
    expect(
      normalizeScene({ settings: { showNavmesh: "yes" } }).settings.showNavmesh,
    ).toBe(false);
    expect(
      normalizeScene({ settings: { showNavmesh: false } }).settings.showNavmesh,
    ).toBe(false);
  });

  it("fills additive lighting settings when keys are missing", () => {
    const settings = normalizeScene({}).settings;
    expect(settings.fogMode).toBe("linear");
    expect(settings.fogDensity).toBe(0.0001);
    expect(settings.fogColor).toEqual([0.5, 0.5, 0.5]);
    expect(settings.fogStart).toBe(0);
    expect(settings.fogEnd).toBe(10000);
    expect(settings.environmentTextureGuid).toBeNull();
    expect(settings.environmentSource).toBe("none");
    expect(settings.defaultCameraActorId).toBeNull();
    expect(settings.cameraLocation2D).toEqual([0, 0]);
  });

  it("keeps a chosen environment source and its kept texture, and rejects unknown sources", () => {
    const skybox = normalizeScene({ settings: { environmentSource: "skybox", environmentTextureGuid: "env-1" } }).settings;
    expect(skybox.environmentSource).toBe("skybox");
    expect(skybox.environmentTextureGuid).toBe("env-1");
    expect(sceneEnvironmentTextureGuid(skybox)).toBeNull();
    const unknown = normalizeScene({ settings: { environmentSource: "probe", environmentTextureGuid: "env-1" } }).settings;
    expect(unknown.environmentSource).toBe("texture");
    expect(sceneEnvironmentTextureGuid(unknown)).toBe("env-1");
  });

  it("lights new 3D scenes from their Skybox and leaves 2D scenes unlit", () => {
    expect(createDefaultScene("3d").settings.environmentSource).toBe("skybox");
    expect(createDefaultScene("2d").settings.environmentSource).toBe("none");
  });

  it("keeps authored fog, IBL, the Default Camera actor and the Layer Camera location", () => {
    const settings = normalizeScene({
      settings: {
        fogEnabled: true,
        fogColor: [0.1, 0.2, 0.3],
        fogStart: 4,
        fogEnd: 40,
        environmentTextureGuid: "env-1",
        defaultCameraActorId: "cam-actor",
        cameraLocation2D: [3, -4.5],
      },
    }).settings;
    expect(settings.fogEnabled).toBe(true);
    expect(settings.fogMode).toBe("linear");
    expect(settings.fogColor).toEqual([0.1, 0.2, 0.3]);
    expect(settings.fogStart).toBe(4);
    expect(settings.fogEnd).toBe(40);
    expect(settings.environmentTextureGuid).toBe("env-1");
    // Scenes saved before Environment Source keep lighting from their texture.
    expect(settings.environmentSource).toBe("texture");
    expect(settings.defaultCameraActorId).toBe("cam-actor");
    expect(settings.cameraLocation2D).toEqual([3, -4.5]);
  });

  it.each(["exponential", "exponentialSquared"])(
    "preserves authored %s fog and inactive linear distances through save/load",
    (fogMode) => {
      const authored = normalizeScene({
        settings: {
          fogEnabled: true,
          fogMode,
          fogDensity: 0.025,
          fogStart: 12,
          fogEnd: 450,
        },
      });
      const restored = normalizeScene(JSON.parse(JSON.stringify(authored)));
      expect(restored.settings).toMatchObject({
        fogEnabled: true,
        fogMode,
        fogDensity: 0.025,
        fogStart: 12,
        fogEnd: 450,
      });
    },
  );

  it.each([
    {
      input: { fogMode: "unknown", fogDensity: Number.NaN, fogStart: Infinity, fogEnd: Number.NaN },
      expected: { fogMode: "linear", fogDensity: 0.0001, fogStart: 0, fogEnd: 10000 },
    },
    {
      input: { fogDensity: -0.5, fogStart: 2000, fogEnd: 1000 },
      expected: { fogDensity: 0, fogStart: 2000, fogEnd: 2001 },
    },
    {
      input: { fogDensity: Infinity, fogStart: 15000, fogEnd: 15000 },
      expected: { fogDensity: 0.0001, fogStart: 15000, fogEnd: 15001 },
    },
    {
      input: { fogStart: Number.MAX_VALUE, fogEnd: Number.MAX_VALUE },
      expected: { fogStart: 0, fogEnd: 10000 },
    },
    {
      input: { fogDensity: 0, fogStart: -20, fogEnd: 1_000_000 },
      expected: { fogDensity: 0, fogStart: -20, fogEnd: 1_000_000 },
    },
  ])("keeps loaded fog values finite and its linear interval valid: $input", ({ input, expected }) => {
    const settings = normalizeScene({ settings: input }).settings;
    expect(settings).toMatchObject(expected);
    expect(settings.fogEnd).toBeGreaterThan(settings.fogStart);
  });

  it("drops a non-string Default Camera and a non-finite Layer Camera location axis", () => {
    const settings = normalizeScene({
      settings: {
        defaultCameraActorId: 12,
        cameraLocation2D: [Number.NaN, 7],
      },
    }).settings;
    expect(settings.defaultCameraActorId).toBeNull();
    expect(settings.cameraLocation2D).toEqual([0, 7]);
  });

  it("draws the orange outline on the Layer Camera unless a world Scene starts on a Default Camera actor", () => {
    const camera = createActor("rig", "Rig", { components: [{ id: "lens", classId: "CameraComponent", properties: {} }] });
    const settings = { ...createDefaultSceneSettings(), cameraBounds2D: { width: 20, height: 10 }, cameraLocation2D: [4, -1] as [number, number] };
    expect(sceneLayerCameraFrame({ actors: [camera], settings })).toEqual({ width: 20, height: 10, center: [4, -1] });
    expect(sceneLayerCameraFrame({ actors: [camera], settings: { ...settings, defaultCameraActorId: "rig" } })).toBeNull();
    // A Default Camera without a Camera component starts Play on the Layer Camera, so the outline stays.
    const prop = createActor("prop", "Prop", { components: [] });
    expect(sceneLayerCameraFrame({ actors: [prop], settings: { ...settings, defaultCameraActorId: "prop" } })).not.toBeNull();
    // A Scene Layer's canvas always shows: its own size from the project, moved by Camera Location.
    expect(sceneLayerCameraFrame({ actors: [camera], settings: { ...settings, defaultCameraActorId: "rig" }, overlayEditor: true }))
      .toEqual({ width: 1920, height: 1080, center: [4, -1] });
  });

  it("draws a pixel-matched Layer Camera's outline as the design area at the whole ratio its bounds pick", () => {
    const settings = { ...createDefaultSceneSettings(), cameraBounds2D: { width: 20, height: 10 }, cameraLocation2D: [4, -1] as [number, number] };
    const context = { resolution: { width: 640, height: 360 } };
    // 20 x 10 fitted to 16:9 is 20 x 11.25 units: nearest three texels per design pixel, so 19.2 x 10.8.
    expect(sceneLayerCameraFrame({ actors: [], settings }, { context, pixelsPerUnit: 100, pixelMatched: true }))
      .toEqual({ width: expect.closeTo(19.2, 9), height: expect.closeTo(10.8, 9), center: [4, -1] });
    expect(sceneLayerCameraFrame({ actors: [], settings: { ...settings, cameraBounds2D: { width: 3.2, height: 1.8 } } }, { context, pixelsPerUnit: 100, pixelMatched: true }))
      .toEqual({ width: 3.2, height: 1.8, center: [4, -1] });
    expect(sceneLayerCameraFrame({ actors: [], settings }, { context, pixelsPerUnit: 100 })).toEqual({ width: 20, height: 10, center: [4, -1] });
  });

  it("outlines a Scene Layer's canvas in design pixels from the project's design resolution, its Root and its content", () => {
    const context = { resolution: { width: 640, height: 360 } };
    const layer = (layerCanvas: Record<string, unknown>) => ({
      actors: [], overlayEditor: true,
      settings: { ...createDefaultSceneSettings(), cameraLocation2D: [1, 0] as [number, number], layerCanvas: normalizeSceneLayerCanvasDesign(layerCanvas) },
    });
    expect(sceneLayerCameraFrame(layer({}), { context })).toEqual({ width: 640, height: 360, center: [1, 0] });
    // The project's Pixels Per Unit converts world units only: a layer's canvas stays its pixels.
    expect(sceneLayerCameraFrame(layer({}), { context, pixelsPerUnit: 16, pixelMatched: true })).toEqual({ width: 640, height: 360, center: [1, 0] });
    expect(sceneLayerCameraFrame(layer({ sizeMode: "custom", customSizePx: { width: 200, height: 100 }, rootAnchor: "topLeft" }), { context }))
      .toEqual({ width: 200, height: 100, center: [101, -50] });
    expect(sceneLayerCameraFrame(layer({ sizeMode: "desired" }), { context })).toBeNull();
    expect(sceneLayerCameraFrame(layer({ sizeMode: "desired" }), { context, contentBounds: { minX: 0, minY: 0, maxX: 2, maxY: 2 } }))
      .toEqual({ width: 2, height: 2, center: [2, 1] });
  });

  it("resolves the Default Camera only to a placed actor with a Camera component", () => {
    const camera = createActor("rig", "Rig", { components: [
      { id: "mesh", classId: "MeshComponent", properties: {} },
      { id: "lens", classId: "CameraComponent", properties: {} },
    ] });
    const prop = createActor("prop", "Prop", { components: [{ id: "mesh", classId: "MeshComponent", properties: {} }] });
    const scene = (id: string | null) => ({ actors: [camera, prop], settings: { ...createDefaultSceneSettings(), defaultCameraActorId: id } });
    expect(sceneDefaultCameraActor(scene("rig"))).toBe(camera);
    expect(actorCameraComponent(camera)?.id).toBe("lens");
    expect(sceneDefaultCameraActor(scene("prop"))).toBeNull();
    expect(sceneDefaultCameraActor(scene("gone"))).toBeNull();
    expect(sceneDefaultCameraActor(scene(null))).toBeNull();
  });

  it("rejects non-positive 2D camera bounds and fractional subdivisions", () => {
    const scene = normalizeScene({
      settings: {
        grid: { tileSubdivisions: 3.7 },
        cameraBounds2D: { width: 0, height: 12 },
      },
    });
    expect(scene.settings.grid.tileSubdivisions).toBe(4);
    expect(scene.settings.cameraBounds2D).toEqual({ width: 1600, height: 12 });
  });

  it("normalizes an empty payload to a 3d scene with no actors", () => {
    const scene = normalizeScene(undefined);
    expect(scene).toMatchObject({ viewportMode: "3d", actors: [] });
    expect(scene.settings.physicsWorld).toBe("3d");
  });

  it("defaults physicsWorld from viewportMode when omitted", () => {
    const scene = normalizeScene({ viewportMode: "2d", settings: {} });
    expect(scene.settings.physicsWorld).toBe("2d");
  });

  it("normalizes malformed transforms to identity", () => {
    expect(normalizeTransform({ position: "nope" })).toEqual({
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
    });
  });

  it("finds actors by id", () => {
    const scene = nestedScene();
    expect(findActor(scene, "child")?.name).toBe("Child");
  });

  it("collects a subtree regardless of actor ordering", () => {
    const scene = nestedScene();
    scene.actors.reverse();
    expect(actorSubtree(scene, "root").map((actor) => actor.id).sort()).toEqual(
      ["child", "grandchild", "root"],
    );
  });

  it("detects reparent cycles", () => {
    const scene = nestedScene();
    expect(wouldCreateCycle(scene, "root", "grandchild")).toBe(true);
    expect(wouldCreateCycle(scene, "root", "other")).toBe(false);
    expect(wouldCreateCycle(scene, "root", null)).toBe(false);
    // A loop above the new parent that skips the moved actor still ends the walk.
    scene.actors.push(
      createActor("loop-a", "Loop A", { parentId: "loop-b" }),
      createActor("loop-b", "Loop B", { parentId: "loop-a" }),
    );
    expect(wouldCreateCycle(scene, "other", "loop-a")).toBe(true);
  });

  it("collects a folder subtree so deletes can promote its contents", () => {
    const scene = foldersScene();
    expect(folderSubtree(scene, "root-folder").map((folder) => folder.id)).toEqual([
      "root-folder",
      "child-folder",
    ]);
  });

  it("rejects folder moves that would create a cycle", () => {
    const scene = foldersScene();
    expect(wouldCreateFolderCycle(scene, "root-folder", "child-folder")).toBe(true);
    expect(wouldCreateFolderCycle(scene, "root-folder", null)).toBe(false);
    expect(wouldCreateFolderCycle(scene, "child-folder", null)).toBe(false);
  });

  it("allocates a folder id that no folder is using", () => {
    const scene = foldersScene();
    expect(nextFolderId(scene)).toBe("folder-1");
    expect(
      nextFolderId({
        ...scene,
        folders: [
          ...scene.folders,
          { id: "folder-1", name: "Taken", parentFolderId: null },
        ],
      }),
    ).toBe("folder-2");
  });

  it("detects component reparent cycles", () => {
    const components = [
      createMeshComponent("root"),
      { ...createMeshComponent("child"), parentId: "root" },
      { ...createMeshComponent("leaf"), parentId: "child" },
    ];
    expect(wouldCreateComponentCycle(components, "root", "leaf")).toBe(true);
    expect(wouldCreateComponentCycle(components, "leaf", "root")).toBe(false);
    expect(wouldCreateComponentCycle(components, "child", null)).toBe(false);
  });

  it("normalizes missing component transforms to identity and keeps authored ones", () => {
    const scene = normalizeScene({
      actors: [
        {
          id: "a",
          components: [
            { id: "mesh", classId: "MeshComponent", properties: { meshKind: "box" } },
            {
              id: "offset",
              classId: "MeshComponent",
              properties: { meshKind: "sphere" },
              transform: { position: [1, 2, 3] },
            },
          ],
        },
      ],
    });
    expect(scene.actors[0]?.components[0]?.transform).toEqual({
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
    });
    expect(scene.actors[0]?.components[1]?.transform).toEqual({
      position: [1, 2, 3],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
    });
  });
});

describe("isSceneLayerAnchorActor", () => {
  const anchor = { classId: "2DAnchorComponent" };
  const panel = { classId: "2DPanelComponent" };
  it.each([
    { label: "no components", components: [], expected: false },
    { label: "only destroyed anchors", components: [{ ...anchor, destroyed: true }], expected: false },
    { label: "one live anchor", components: [{ ...anchor, destroyed: false }], expected: true },
    { label: "serialized anchors (no destroyed field)", components: [anchor, anchor], expected: true },
    { label: "a live anchor beside a destroyed panel", components: [{ ...panel, destroyed: true }, anchor], expected: true },
    { label: "a live anchor before a live panel", components: [anchor, panel], expected: false },
    { label: "a live panel before a live anchor", components: [panel, anchor], expected: false },
  ])("is $expected for $label", ({ components, expected }) => {
    expect(isSceneLayerAnchorActor({ components })).toBe(expected);
  });
});

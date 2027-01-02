import { afterEach, describe, expect, it, vi } from "vitest";
import { applyScalabilityPatch, createActor, createDefaultScene, createEmptyProject, createText2DComponent, createTimelineClip, defaultExportPreset, defaultScalabilitySettings, qualityPresetPatch, resolveRenderSettings, type ProjectSettings, type SerializedActor } from "@haptic/core";
import { packBakedNavMesh } from "@haptic/navigation/chunk";
import { collectAssetDependencyMetadata, createDefaultPluginSettings, type IndexedAsset } from "@haptic/assets";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import { createDefaultBehaviourTree, createDefaultBlackboard } from "@haptic/behaviour-tree";
import { noteMaterialProgramFailure } from "@haptic/render/material-failures";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { MISSING_STARTUP_SCENE_MESSAGE, parseGameManifest } from "@haptic/exporter";
import { exportProjectGameArtifact } from "./export-game-artifact";
import type { ProjectService } from "./project-service";

function indexedAsset(
  guid: string,
  type: IndexedAsset["header"]["type"],
  name: string,
  path: string,
  extra: Partial<IndexedAsset["header"]> = {},
): IndexedAsset {
  return {
    path,
    rootId: "project",
    header: {
      dependencyMetadataVersion: 1,
      requiredDependencies: [],
      guid,
      type,
      name,
      engineVersion: "0.0.0",
      version: 1,
      mode: "thin",
      dependencies: [],
      payload: {},
      chunks: [],
      ...extra,
    },
  };
}

/** The Asset Registry of `assets` as an export reads it, and as Play's compile check does: one project root. */
function registryOf(assets: readonly IndexedAsset[]) {
  return {
    generation: 0,
    list: () => assets,
    getByGuid: (guid: string) => assets.find((entry) => entry.header.guid === guid),
    getByPath: (path: string) => assets.find((entry) => entry.path === path),
    listRoots: () => [{ id: "project" }],
    folderTree: () => ({ name: "assets", path: "assets", children: [], assets: [] }),
  };
}

describe("exportProjectGameArtifact Scalability", () => {
  const device = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("low"));
  const own = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("ultra"));

  /** The Scalability the game's manifest starts it with. */
  async function startsWith(exportScalability: ProjectSettings["exportScalability"], previewBuild = false) {
    const project = createEmptyProject("Quality");
    project.settings.startupSceneGuid = "scene";
    project.settings.exportScalability = exportScalability;
    const scene = createDefaultScene("3d");
    const assets = [indexedAsset("scene", "Scene", "Start", "assets/Start.scene.hasset")];
    const projectService = {
      guid: "project-guid", plugins: [],
      registry: registryOf(assets),
      extensions: { gameLibraries: async () => [], assertTrustGatedNodesAllowed: () => {} },
      listExportAssets: async () => assets,
      loadDocument: async () => scene,
      loadDocumentWithChunks: async () => ({ document: scene, header: assets[0]!.header, chunks: new Map() }),
      readAssetChunk: async () => null,
    } as unknown as ProjectService;
    const result = await exportProjectGameArtifact(projectService, project, {
      platform: "web", scalability: device, previewBuild,
      playerFiles: new Map([["index.html", new TextEncoder().encode("<html></html>")], ["player.js", new TextEncoder().encode("")]]),
    });
    if (!result.ok) throw new Error(result.error);
    const { quality, shadows } = result.value.manifest.render;
    return { quality, shadows };
  }

  it.each([["a package", false], ["a Preview Build", true]])("starts %s with the groups the project sets, and this device's others", async (_name, previewBuild) => {
    const deviceStart = { quality: device.quality, shadows: device.shadows };
    expect(await startsWith(null, previewBuild)).toMatchObject(deviceStart);
    expect(await startsWith({ quality: { water: own.quality.water } }, previewBuild)).toMatchObject({ ...deviceStart, quality: { ...device.quality, water: own.quality.water } });
    expect(await startsWith(own, previewBuild)).toMatchObject({ quality: own.quality, shadows: own.shadows });
  });
});

describe("a project's settings in a package and a Preview Build", () => {
  /** The 20 game settings compared here, which `PlayOverlay` takes as they are, by their names in the package's manifest. */
  const gameSettings = (settings: ProjectSettings) => ({
    playFrameCap: settings.playFrameCap, garbageCollectionIntervalSeconds: settings.garbageCollectionIntervalSeconds,
    physicsRate: settings.physics.physicsRate, maxPhysicsStepsPerFrame: settings.physics.maxPhysicsStepsPerFrame, collisionPresets: settings.physics.collisionPresets,
    touchMinTargetPx: settings.touchMinTargetPx, pixelsPerUnit: settings.twoD.pixelsPerUnit, sortingLayers: settings.twoD.sortingLayers,
    pixelPerfect: settings.twoD.pixelPerfect, nearestTextures: settings.twoD.nearestTextures,
    occlusionEnabled: settings.audio.occlusionEnabled, reverbWetScale: settings.audio.reverbWetScale, reverbDecayScale: settings.audio.reverbDecayScale, reverbDampingScale: settings.audio.reverbDampingScale,
    colorPalettes: settings.colorPalettes, focusNavigation: settings.focusNavigation, sceneLayerPostProcessStack: settings.sceneLayerPostProcessStack,
    globalFallback: settings.fonts.globalFallback,
    ...(settings.infiniteLoopDetection === undefined ? {} : { infiniteLoopDetection: settings.infiniteLoopDetection, loopCount: settings.loopCount }),
  });

  it.each([["a package", false], ["a Preview Build", true]])("for the frame cap, physics, 2D, audio, touch, palettes, fonts, focus, loop detection and rendering reach %s with the values Play takes, each but the Scene Layers' Post Process stack other than its default", async (_name, previewBuild) => {
    const project = createEmptyProject("Settings"), { settings } = project, before = structuredClone(gameSettings(settings)), plain = structuredClone(settings.render);
    settings.startupSceneGuid = "scene";
    settings.exportPresets = [{ ...defaultExportPreset(), bundleDebugger: true }];
    settings.playFrameCap = 30;
    settings.garbageCollectionIntervalSeconds = 7;
    Object.assign(settings.physics, { physicsRate: 120, maxPhysicsStepsPerFrame: 6, collisionPresets: [...settings.physics.collisionPresets, { id: "ghost", name: "Ghost", layer: 2, mask: 0, overlapMask: 1 }] });
    settings.touchMinTargetPx = 60;
    Object.assign(settings.twoD, { pixelsPerUnit: 16, sortingLayers: ["Background", "Default", "Front"], pixelPerfect: true, nearestTextures: true });
    Object.assign(settings.audio, { occlusionEnabled: false, reverbWetScale: 0.5, reverbDecayScale: 0.25, reverbDampingScale: 0.75 });
    settings.colorPalettes = [{ id: "ui", name: "UI", swatches: [{ id: "red", name: "Red", color: [1, 0, 0, 1] }] }];
    settings.focusNavigation = { ...settings.focusNavigation, enabled: !settings.focusNavigation.enabled, repeatDelay: 0.9, wrap: !settings.focusNavigation.wrap };
    settings.fonts.globalFallback = "serif";
    settings.infiniteLoopDetection = false;
    settings.loopCount = 1234;
    settings.render = {
      ...plain, mode: "cel", customResolution: !plain.customResolution, width: 800, height: 450, blackBars: !plain.blackBars, upscaling: "pixelated",
      nativeResolutionSceneLayers: !plain.nativeResolutionSceneLayers, largeWorldRendering: !plain.largeWorldRendering, occlusionCulling: !plain.occlusionCulling,
      environmentLighting: { ...plain.environmentLighting!, intensity: 0.3 }, effects: { ...plain.effects!, contrast: 1.7 }, antiAliasing: { method: "fxaa" },
    };
    const scene = createDefaultScene("3d"), assets = [indexedAsset("scene", "Scene", "Start", "assets/Start.scene.hasset")];
    const result = await exportProjectGameArtifact({
      guid: "project-guid", plugins: [], registry: registryOf(assets), extensions: { gameLibraries: async () => [], assertTrustGatedNodesAllowed: () => {} },
      listExportAssets: async () => assets, loadDocument: async () => scene, loadDocumentWithChunks: async () => ({ document: scene, header: assets[0]!.header, chunks: new Map() }), readAssetChunk: async () => null,
    } as unknown as ProjectService, project, {
      platform: "web", scalability: defaultScalabilitySettings(), previewBuild,
      playerFiles: new Map([["index.html", new TextEncoder().encode("<html></html>")], ["player.js", new TextEncoder().encode("")]]),
    });
    if (!result.ok) throw new Error(result.error);
    const manifest = parseGameManifest(new TextDecoder().decode(result.value.files.get("game.json")!));
    expect(manifest).toMatchObject(gameSettings(settings));
    // `useRenderSettings` gives Play the same.
    expect(manifest.render).toEqual(resolveRenderSettings(settings.render, defaultScalabilitySettings()));
    for (const name of ["mode", "customResolution", "width", "height", "blackBars", "upscaling", "nativeResolutionSceneLayers", "largeWorldRendering", "occlusionCulling", "environmentLighting", "effects", "antiAliasing"] as const) expect([name, manifest.render[name]]).not.toEqual([name, plain[name]]);
    for (const [name, value] of Object.entries(gameSettings(settings))) if (name !== "sceneLayerPostProcessStack") expect([name, value]).not.toEqual([name, before[name as keyof typeof before]]);
  });
});

describe("exportProjectGameArtifact reachability-first loading", () => {
  it("skips loading unreached binary assets and unreached scenes while discovering JSON references", async () => {
    const project = createEmptyProject("Reachability Test");
    project.settings.startupSceneGuid = "scene-start";
    project.scenes = ["assets/Start.scene.hasset", "assets/Unused.scene.hasset"];

    const startScene = createDefaultScene("3d");
    // Reference a Texture directly in scene JSON (omitted from header.dependencies) to verify Phase 1 discovers it.
    startScene.actors = [
      {
        id: "actor-1",
        name: "Prop",
        classId: "Actor",
        parentId: null,
        folderId: null,
        visible: true,
        locked: false,
        transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        components: [
          {
            id: "comp-1",
            classId: "SpriteComponent",
            name: "Sprite",
            properties: { textureGuid: "tex-used" },
          },
        ],
      },
    ];

    const assets: IndexedAsset[] = [
      indexedAsset("scene-start", "Scene", "Start", "assets/Start.scene.hasset"),
      indexedAsset("scene-unused", "Scene", "Unused", "assets/Unused.scene.hasset"),
      indexedAsset("tex-used", "Texture", "UsedTex", "assets/UsedTex.texture.hasset", {
        payload: { width: 4, height: 4, usage: "albedo" },
        chunks: [{ id: "pixels", kind: "pixels", mime: "image/png", byteLength: 4, sha256: "a".repeat(64), locator: { inline: { offset: 0, length: 4 } } }],
      }),
      indexedAsset("tex-unused", "Texture", "UnusedTex", "assets/UnusedTex.texture.hasset", {
        payload: { width: 4096, height: 4096, usage: "albedo" },
        chunks: [{ id: "pixels", kind: "pixels", mime: "image/png", byteLength: 1024, sha256: "b".repeat(64), locator: { inline: { offset: 0, length: 1024 } } }],
      }),
      indexedAsset("model-unused", "Model", "UnusedModel", "assets/UnusedModel.model.hasset", {
        chunks: [{ id: "source", kind: "glb", mime: "model/gltf-binary", byteLength: 2048, sha256: "c".repeat(64), locator: { inline: { offset: 0, length: 2048 } } }],
      }),
    ];

    const loadDocument = vi.fn(async (_kind: string, path: string) => {
      if (path === "assets/Start.scene.hasset") return startScene;
      throw new Error(`Unexpected loadDocument for ${path}`);
    });
    const loadDocumentWithChunks = vi.fn(async (_kind: string, path: string) => {
      if (path === "assets/Start.scene.hasset") {
        return {
          document: startScene,
          header: assets[0]!.header,
          chunks: new Map<string, Uint8Array>(),
        };
      }
      if (path === "assets/UsedTex.texture.hasset") {
        return {
          document: assets[2]!.header.payload,
          header: assets[2]!.header,
          chunks: new Map<string, Uint8Array>([["pixels", new Uint8Array([1, 2, 3, 4])]]),
        };
      }
      throw new Error(`Unexpected loadDocumentWithChunks for ${path}`);
    });
    const readAssetChunk = vi.fn(async () => null);

    const projectService = {
      guid: "project-guid",
      plugins: [],
      registry: registryOf(assets),
      extensions: {
        gameLibraries: async () => [],
        assertTrustGatedNodesAllowed: () => {},
        offExtensionWith: () => null,
      },
      listExportAssets: async () => assets,
      loadDocument,
      loadDocumentWithChunks,
      readAssetChunk,
    } as unknown as ProjectService;

    // The packaging device's Scalability, which the game starts with.
    const scalability = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("low"));
    const result = await exportProjectGameArtifact(projectService, project, {
      platform: "web",
      scalability,
      playerFiles: new Map([
        ["index.html", new TextEncoder().encode("<html></html>")],
        ["player.js", new TextEncoder().encode("console.log('ok');")],
      ]),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.value.manifest.render).toMatchObject({ ...project.settings.render, quality: scalability.quality, shadows: scalability.shadows });
    expect(result.value.manifest.assets.map((entry) => entry.guid).sort()).toEqual([
      "scene-start",
      "tex-used",
    ]);
    // Unreached assets (Unused scene, UnusedTex, UnusedModel) were never touched.
    const touchedPaths = [
      ...loadDocument.mock.calls.map((call) => call[1]),
      ...loadDocumentWithChunks.mock.calls.map((call) => call[1]),
    ];
    expect(touchedPaths).not.toContain("assets/Unused.scene.hasset");
    expect(touchedPaths).not.toContain("assets/UnusedTex.texture.hasset");
    expect(touchedPaths).not.toContain("assets/UnusedModel.model.hasset");
  });
});

describe("exportProjectGameArtifact content checks", () => {
  const team = { kind: "enum", members: [{ id: "m-red", name: "Red", value: 0 }] };
  const dependenciesOf = (type: string, payload: object) => {
    const { dependencies, requiredDependencies } = collectAssetDependencyMetadata(type, payload as Record<string, unknown>);
    return { dependencies, requiredDependencies };
  };
  /** Exports a startup Scene whose Intro clip has the given event tracks, beside the Team Enum and the documents `others`. */
  async function exportScene(eventTracks: unknown[], { navmesh = null, actors, defaultFontGuid, fetchPlayer = false, material, others = [], headers = [] }: {
    navmesh?: Uint8Array | null; actors?: SerializedActor[]; defaultFontGuid?: string; fetchPlayer?: boolean; material?: unknown;
    others?: Array<{ guid: string; type: string; name: string; payload: object }>;
    headers?: IndexedAsset[];
  } = {}) {
    const project = createEmptyProject("Content Checks");
    project.settings.startupSceneGuid = "scene";
    if (defaultFontGuid !== undefined) project.settings.fonts.defaultFontGuid = defaultFontGuid;
    project.scenes = ["assets/Arena.scene.hasset"];
    const scene = { ...createDefaultScene("3d"), ...(actors ? { actors } : {}), timelineClips: [{ ...createTimelineClip("intro", "Intro"), eventTracks }] };
    const assets = [
      indexedAsset("scene", "Scene", "Arena", "assets/Arena.scene.hasset", dependenciesOf("Scene", scene)),
      indexedAsset("team", "Enum", "Team", "assets/Team.enum.hasset", { payload: team }),
      ...(material ? [indexedAsset("rock", "Material", "Rock", "assets/Rock.material.hasset")] : []),
      ...others.map(({ guid, type, name, payload }) => indexedAsset(guid, type, name, `assets/${name}.hasset`, dependenciesOf(type, payload))),
      ...headers,
    ];
    if (material) assets[0]!.header.dependencies = ["rock"];
    const read = async (_kind: string, path: string) => path === "assets/Team.enum.hasset" ? team
      : path === "assets/Rock.material.hasset" ? material
      : others.find(({ name }) => path === `assets/${name}.hasset`)?.payload ?? scene;
    const projectService = {
      guid: "project-guid", plugins: [],
      registry: registryOf(assets),
      extensions: { gameLibraries: async () => [], assertTrustGatedNodesAllowed: () => {}, offExtensionWith: () => null },
      listExportAssets: async () => assets,
      loadDocument: read,
      loadDocumentWithChunks: async (kind: string, path: string) => ({ document: await read(kind, path), header: assets[0]!.header, chunks: new Map(navmesh ? [["navmesh", navmesh]] : []) }),
      readAssetChunk: async () => null,
    } as unknown as ProjectService;
    return exportProjectGameArtifact(projectService, project, {
      platform: "web", scalability: defaultScalabilitySettings(),
      ...(fetchPlayer ? {} : { playerFiles: new Map([["index.html", new TextEncoder().encode("<html></html>")], ["player.js", new TextEncoder().encode("")]]) }),
    });
  }

  afterEach(() => vi.unstubAllGlobals());

  it("fails and names a player file that does not download, instead of leaving it out of the game", async () => {
    let broken = "";
    vi.stubGlobal("fetch", async (input: unknown) => {
      const url = String(input);
      if (url.endsWith("player-files.json")) return new Response(JSON.stringify(["index.html", "player.js", "havok/HavokPhysics.wasm"]));
      return broken && url.endsWith(broken) ? new Response("nope", { status: 500 }) : new Response("<html></html>");
    });
    const complete = await exportScene([], { fetchPlayer: true });
    if (!complete.ok) throw new Error(complete.error);
    expect([...complete.value.files.keys()]).toEqual(expect.arrayContaining(["player.js", "havok/HavokPhysics.wasm"]));
    broken = "havok/HavokPhysics.wasm";
    expect(await exportScene([], { fetchPlayer: true })).toEqual({ ok: false, error: expect.stringContaining(broken) });
  });

  it("reports a dangling Enum value of a document the game includes with the export's warnings", async () => {
    const result = await exportScene([{ id: "e", name: "On Signal", inputs: [{ name: "To", typeId: "enum", typeClassId: "team", direction: "in" }],
      keys: [{ id: "k", time: 0, values: { To: "m-gone" } }] }]);
    if (!result.ok) throw new Error(result.error);
    expect(result.value.warnings).toContain(
      "Arena › Intro › On Signal › To: Team no longer has the member this value was for, so the game uses its first member, Red. Choose another member.");
  });

  it("lists a Scene whose baked NavMesh the game cannot read, and what to do about it", async () => {
    const bake = packBakedNavMesh({ plane: "xz", tileCache: false, data: new Uint8Array(40) });
    const navMesh = createActor("nav", "NavMesh", { components: [{ id: "nav-mesh", classId: "NavMeshComponent", properties: {} }] });
    const warnings = async (navmesh: Uint8Array | null, actors: SerializedActor[]) => {
      const result = await exportScene([], { navmesh, actors });
      if (!result.ok) throw new Error(result.error);
      return result.value.warnings.filter((warning) => warning.includes("NavMesh"));
    };
    expect(await warnings(bake.slice(0, 20), [navMesh])).toEqual([
      expect.stringMatching(/^The baked NavMesh of "Arena" cannot be read.*Select its NavMesh and choose Bake NavMesh/),
    ]);
    expect(await warnings(new Uint8Array([1, 2, 3]), [])).toEqual([expect.stringMatching(/Place a NavMesh and choose Bake NavMesh/)]);
    expect(await warnings(bake, [navMesh])).toEqual([]);
    expect(await warnings(null, [navMesh])).toEqual([]);
  });

  it("packages a Material that failed to compile in this session with a warning naming it and its node", async () => {
    const warnings = async (body: string) => {
      const material = createDefaultMaterialDocument("Rock");
      material.nodes.push({ id: "glsl", type: "custom.glsl", position: { x: 0, y: 0 }, properties: { inputs: [], outputs: [{ id: "out", name: "Out", type: "vec3" }], body } });
      material.edges = [{ id: "out", sourceNodeId: "glsl", sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" }];
      const lowered = lowerMaterialDocument(material);
      if (lowered.ok && body.includes("Missing"))
        noteMaterialProgramFailure(lowered.plan, [{ code: "material.compile.glsl", severity: "error", nodeId: "glsl", message: "Fragment GLSL, line 1: 'Missing' : undeclared identifier" }]);
      const result = await exportScene([], { material });
      if (!result.ok) throw new Error(result.error);
      return result.value.warnings.filter((warning) => warning.includes("Material"));
    };
    expect(await warnings("return Missing;")).toEqual([
      `Material "Rock", node "Custom GLSL": Fragment GLSL, line 1: 'Missing' : undeclared identifier. Objects that use it draw a pink and black checkerboard in the game.`,
    ]);
    // A graph the engine refuses needs no earlier compile to be known.
    expect(await warnings("#define X 1")).toEqual([expect.stringMatching(/^Material "Rock", node "Custom GLSL": /)]);
    expect(await warnings("return vec3(1.0);")).toEqual([]);
  });

  it("fails on a Default Font that is gone once a text would draw with it, as Play stops on it", async () => {
    const label = (fontAssetGuid: string | null) => {
      const text = createText2DComponent("label-text");
      return createActor("label", "Label", { components: [{ ...text, properties: { ...text.properties, text: "Hi", fontAssetGuid } }] });
    };
    expect(await exportScene([], { actors: [label(null)], defaultFontGuid: "deleted" })).toEqual({
      ok: false, error: "Project Settings > Default Font names an asset that does not exist: deleted.",
    });
    expect((await exportScene([], { actors: [], defaultFontGuid: "deleted" })).ok).toBe(true);
  });

  it("fails on a Timeline error of a document the game includes, as Play stops on it", async () => {
    const result = await exportScene([{ id: "e", name: "On Finished", inputs: [], keys: [] }]);
    expect(result).toEqual({ ok: false, error: 'Arena: Intro: "On Finished" is the name of a built-in Timeline Clip event.' });
  });

  it("fails on a Behaviour Tree error of a tree the game includes, and reports its warnings, as Play does", async () => {
    const whole = createDefaultBehaviourTree("tree");
    const task = whole.nodes.find((node) => node.id === "task")!;
    const guard = (properties: object, blackboardGuid: string | null) => ({ ...whole, blackboardGuid,
      nodes: whole.nodes.map((node) => node === task ? { ...node, classId: "bt.task.moveToBlackboardKey", properties } : node) });
    const childless = { ...whole, nodes: whole.nodes.filter((node) => node !== task).map((node) => node.id === "sequence" ? { ...node, children: [] } : node) };
    const exportTree = (tree: object, placed = true) => exportScene([], {
      actors: placed ? [createActor("npc", "Npc", { components: [{ id: "bt", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree" } }] })] : [],
      others: [
        { guid: "tree", type: "BehaviourTree", name: "Guard", payload: tree },
        { guid: "board", type: "Blackboard", name: "Board", payload: { ...createDefaultBlackboard("board"), keys: [{ name: "Goal", type: { kind: "vec3" } }] } },
      ],
    });
    const warnings = async (tree: object) => {
      const result = await exportTree(tree);
      if (!result.ok) throw new Error(result.error);
      return result.value.warnings.filter((warning) => warning.startsWith("Guard: "));
    };
    expect(await exportTree(childless)).toEqual({ ok: false, error: expect.stringMatching(/^Guard: .*no children/) });
    // A tree the game leaves out does not stop it, and a whole one says nothing.
    expect((await exportTree(childless, false)).ok).toBe(true);
    expect(await warnings(whole)).toEqual([]);
    // An empty key is a warning; one the tree's Blackboard has is fine.
    expect(await warnings(guard({ key: "" }, "board"))).toEqual([expect.stringContaining("Blackboard")]);
    expect(await warnings(guard({ key: "Goal" }, "board"))).toEqual([]);
    expect(await exportTree(guard({ key: "Gone" }, "board"))).toEqual({ ok: false, error: expect.stringMatching(/^Guard: .*Gone/) });
  });

  it("compiles an Animation Event node as its event is now, as Play does", async () => {
    const at = { position: { x: 0, y: 0 } };
    const graph = { ...createDefaultAnimGraph("Loco", { dimension: "3d" }), skeletonGuid: "rig", animationObject: {
      nodes: [
        { id: "step", type: "anim.event.notify", ...at, data: { eventName: "Step", window: false } },
        { id: "log", type: "debug.log", ...at, data: { "default:message": "stepped" } },
      ],
      edges: [{ id: "e", source: "step", sourceHandle: "begin", target: "log", targetHandle: "execIn" }],
    } };
    const phases = async (durationMs: number) => {
      const walk = { skeletonGuid: "rig", clipName: "Walk", durationMs: 1000, events: [{ name: "Step", timeMs: 100, durationMs }] };
      const result = await exportScene([], {
        actors: [createActor("npc", "Npc", { components: [{ id: "anim", classId: "AnimationComponent", properties: { animationMode: "graph", animGraphGuid: "loco" } }] })],
        others: [
          { guid: "loco", type: "AnimationGraph3D", name: "Loco", payload: graph },
          { guid: "rig", type: "Skeleton", name: "Rig", payload: { modelGuid: null, kind: "hierarchy", bones: [] } },
        ],
        // The clip is not in the game; its header alone says what the event is.
        headers: [indexedAsset("walk", "Animation", "Walk", "assets/Walk.anim.hasset", { payload: walk })],
      });
      if (!result.ok) throw new Error(result.error);
      const scripts = result.value.manifest.assets.filter((entry) => entry.type === "CompiledScript")
        .map((entry) => new TextDecoder().decode(result.value.files.get(entry.path!))).join("\n");
      return ["event", "begin", "end"].filter((phase) => scripts.includes(`ctx.args.phase === \\"${phase}\\"`));
    };
    expect(await phases(0)).toEqual(["event"]);
    expect(await phases(200)).toEqual(["begin", "end"]);
  });
});

describe("exportProjectGameArtifact graph compile errors", () => {
  const at = { x: 0, y: 0 };
  /** An event whose Delta Seconds, a Float, is wired into a Branch's Bool: Play stops on it with Compile Errors. */
  const wrongWire = (event: string) => ({
    nodes: [{ id: "start", type: event, position: at, data: {} }, { id: "branch", type: "flow.branch", position: at, data: {} }],
    edges: [
      { id: "exec", source: "start", target: "branch", sourceHandle: "execOut", targetHandle: "execIn" },
      { id: "delta", source: "start", target: "branch", sourceHandle: "deltaSeconds", targetHandle: "condition" },
    ],
  });
  type Saved = { guid: string; type: string; name: string; path: string; payload: object; parentClass?: string; header?: Record<string, unknown> };
  const brokenClass = (guid: string, name: string, folder: string): Saved =>
    ({ guid, type: "Class", name, path: `assets/${folder}/${name}.class.hasset`, payload: wrongWire("flow.event.tick"), parentClass: "Actor" });
  const brokenAnimGraph: Saved = { guid: "loco", type: "AnimationGraph3D", name: "Loco", path: "assets/Game/Loco.anim3d.hasset",
    payload: { ...createDefaultAnimGraph("Loco", { dimension: "3d" }), animationObject: wrongWire("anim.event.update") } };
  /**
   * Exports the startup Scene Arena with `script` as its SceneScript, and every saved asset in assets/Game, which is always
   * packaged. `fileCountWarn` is the export preset's File Count Warn.
   */
  async function exportGame(saved: Saved[], { previewBuild = false, script, fileCountWarn, registryReversed = false }: { previewBuild?: boolean; script?: object; fileCountWarn?: number; registryReversed?: boolean } = {}) {
    const project = createEmptyProject("Compile Errors");
    project.settings.startupSceneGuid = "scene";
    project.settings.alwaysPackageFolders = ["assets/Game"];
    if (fileCountWarn !== undefined) project.settings.exportPresets = [{ ...defaultExportPreset(), fileCountWarn }];
    const documents: Saved[] = [
      { guid: "scene", type: "Scene", name: "Arena", path: "assets/Arena.scene.hasset", payload: { ...createDefaultScene("3d"), ...(script ? { script } : {}) } },
      ...saved,
    ];
    const assets = documents.map(({ guid, type, name, path, parentClass, header }) =>
      indexedAsset(guid, type, name, path, { ...(parentClass ? { parentClass } : {}), ...(header ? { payload: header } : {}) }));
    // Each read is a copy, as a file read is.
    const read = async (_kind: string, path: string) => structuredClone(documents.find((entry) => entry.path === path)!.payload);
    const projectService = {
      guid: "project-guid", plugins: [],
      registry: registryOf(registryReversed ? [...assets].reverse() : assets),
      extensions: { gameLibraries: async () => [], assertTrustGatedNodesAllowed: () => {}, offExtensionWith: () => null },
      listExportAssets: async () => assets,
      loadDocument: read,
      loadDocumentWithChunks: async (kind: string, path: string) => ({ document: await read(kind, path), header: assets.find((entry) => entry.path === path)!.header, chunks: new Map() }),
      readAssetChunk: async () => null,
    } as unknown as ProjectService;
    const result = await exportProjectGameArtifact(projectService, project, {
      platform: "web", scalability: defaultScalabilitySettings(), previewBuild,
      playerFiles: new Map([["index.html", new TextEncoder().encode("<html></html>")], ["player.js", new TextEncoder().encode("")]]),
    });
    if (!result.ok) throw new Error(result.error);
    return result.value;
  }
  const classError = (name: string) =>
    `Class "${name}" has a compile error at "Branch": "Delta Seconds" of Event Tick is a Float, which does not connect to "Condition" (Bool) on Branch.`;

  it.each([["a package", false], ["a Preview Build", true]])(
    "%s of a Class, a Scene script and an Animation Graph whose wire does not fit is made, and lists each error as Play's Compile Errors names it", async (_name, previewBuild) => {
      const game = await exportGame([brokenClass("broken", "Broken", "Game"), brokenAnimGraph],
        { previewBuild, script: wrongWire("flow.event.tick"), fileCountWarn: 1 });
      // The errors come first, before the export's own warnings, and alone: the Animation Graph's own warning (a
      // Sequence Player with no Animation) is not one.
      expect(game.warnings).toEqual([
        classError("Broken"),
        'Scene "Arena" has a compile error at "Branch": "Delta Seconds" of Event Tick is a Float, which does not connect to "Condition" (Bool) on Branch.',
        '3D Animation Graph "Loco" has a compile error at "Branch": "Delta Seconds" of Event Update Animation is a Float, which does not connect to "Condition" (Bool) on Branch.',
        expect.stringMatching(/^Export file count \d+ exceeds the warning threshold of 1\.$/),
      ]);
      // The game holds every script, the faulty ones included.
      expect(game.manifest.assets.filter((entry) => entry.type === "CompiledScript")).toHaveLength(3);
    });

  it("says nothing of a Class with a compile error that the game leaves out, nor of a game without errors", async () => {
    const spare = brokenClass("spare", "Spare", "Unused");
    expect((await exportGame([brokenClass("broken", "Broken", "Game"), spare])).warnings).toEqual([classError("Broken")]);
    expect((await exportGame([spare])).warnings).toEqual([]);
    const fine: Saved = { ...brokenClass("fine", "Fine", "Game"), payload: { nodes: [{ id: "start", type: "flow.event.tick", position: at, data: {} }], edges: [] } };
    expect((await exportGame([fine])).warnings).toEqual([]);
  });

  it("names the asset alone for an error that is at no node, and ends it as a sentence", async () => {
    // Two Event Dispatchers whose names give one identifier: the message itself has no full stop.
    const twins = { nodes: [], edges: [], members: [
      { id: "d1", kind: "dispatcher", name: "On Hit", pins: [] },
      { id: "d2", kind: "dispatcher", name: "On_Hit", pins: [] },
    ] };
    expect((await exportGame([{ ...brokenClass("twins", "Twins", "Game"), payload: twins }])).warnings).toEqual([
      'Class "Twins" has a compile error: Event Dispatchers "On Hit" and "On_Hit" compile to the same name "On_Hit"; rename one of them.',
    ]);
  });

  const code = (guid: string, name: string, folder: string, source: string, parentClass = "Actor"): Saved => ({
    guid, type: "Code", name, path: `assets/${folder}/${name}.code.hasset`, parentClass, payload: { kind: "code", source },
    // What the source declares, as saving it writes to the header.
    header: { codeClassName: /class (\w+)/.exec(source)![1], codeMethods: [...source.matchAll(/static (\w+)\(/g)].map((match) => ({ name: match[1] })) },
  });

  const door = (guid: string, name: string, folder: string) => code(guid, name, folder, "export default class Door extends Actor {}\n");
  const gate = code("gate", "Gate", "Game", "export default class Gate extends Door {}\n", "Door");
  const ambiguousGate = 'Code "Gate" has a compile error: Line 1: Door is ambiguous: assets/Game/Door.code.hasset and assets/Unused/SpareDoor.code.hasset both declare it. Rename one of the classes.';

  it("lists an extends that a Code class the game leaves out makes ambiguous", async () => {
    expect((await exportGame([door("door", "Door", "Game"), door("spare", "SpareDoor", "Unused"), gate])).warnings).toEqual([ambiguousGate]);
    expect((await exportGame([door("door", "Door", "Game"), gate])).warnings).toEqual([]);
  });

  it("lists a call of a function its library lacks after the graphs' errors, and an Animation Graph's, among the Code assets' own in the registry's order", async () => {
    const library = code("math", "MathLib", "Game", "export default class MathLib extends FunctionLibrary {\n  static echo(value: number): number { return value; }\n}\n", "FunctionLibrary");
    const typo = (name: string) => code(name, name, "Game", `export default class ${name} extends Actor {\n  override beginPlay() {\n    this.log(MathLib.ecko(1));\n  }\n}\n`);
    const missing = (name: string) => `Code "${name}" has a compile error: Line 3: MathLib has no function ecko. Call a function it has, or check its spelling.`;
    const saved = [typo("Zeta"), door("door", "Door", "Game"), door("spare", "SpareDoor", "Unused"), gate, typo("Alpha"), library, brokenAnimGraph, brokenClass("broken", "Broken", "Game")];
    const animGraph = expect.stringMatching(/^3D Animation Graph "Loco" has a compile error/);
    expect((await exportGame(saved)).warnings).toEqual([classError("Broken"), animGraph, missing("Zeta"), ambiguousGate, missing("Alpha")]);
    // The registry lists them the other way round, while the export is still given its assets in the same order.
    expect((await exportGame(saved, { registryReversed: true })).warnings).toEqual([classError("Broken"), animGraph, missing("Alpha"), ambiguousGate, missing("Zeta")]);
  });

  it("lists the Code warnings of lines that always throw, and none of a line that only reads undefined", async () => {
    const library = code("math", "MathLib", "Game", "export default class MathLib extends FunctionLibrary {\n  static echo(value: number): number { return value; }\n}\n", "FunctionLibrary");
    const lines = code("lines", "Lines", "Game", `export default class Lines extends Actor {
  override beginPlay() {
    if (MathLib.ecko) this.log(1);
    this.log((this as any) instanceof Door);
    Engine.Input.getAxisValue(this.pick());
  }
  pick(): string { return ""; }
}
`);
    expect((await exportGame([door("door", "Door", "Game"), library, lines])).warnings).toEqual([
      'Code "Lines" has a compile error: Line 4: Door is a class value (its class id), not a JavaScript class: instanceof always throws. Use Engine.Casting.castToObject(value, Door).',
    ]);
  });

  it("leaves out an error that does not stop Play: an execution wire to a pin its node no longer has", async () => {
    // Compiler Results lists it as an error, Play's Compile Errors does not (`isBlockingError`).
    const stale = { ...wrongWire("flow.event.tick") };
    stale.edges = [{ ...stale.edges[0]!, targetHandle: "gone" }];
    expect((await exportGame([{ ...brokenClass("stale", "Stale", "Game"), payload: stale }])).warnings).toEqual([]);
  });
});

describe("exportProjectGameArtifact with a plugin its preset disables", () => {
  const toolsAsset = (guid: string, type: string, name: string, path: string, parentClass: string | null = null): IndexedAsset =>
    ({ ...indexedAsset(guid, type, name, `plugins/tools/assets/${path}`, { parentClass }), rootId: "plugin:tools" });
  const tools = [
    toolsAsset("game", "Class", "Tools Game", "ToolsGame.class.hasset", "GameInstance"),
    toolsAsset("lever", "Class", "Lever", "Lever.class.hasset", "Actor"),
    toolsAsset("mixer", "AudioMixer", "Main Mix", "Main_Mix.hasset"),
    toolsAsset("wood", "Texture", "Wood", "Wood.hasset"),
    toolsAsset("workshop", "Scene", "Workshop", "Workshop.scene.hasset"),
  ];
  /** Exports the startup Scene Arena, whose header names what `scene` says, beside `others`, and the new assets `unsaved` that no save has written yet. Every document but a Class reads as `document`. */
  async function arenaArtifact(scene: Partial<IndexedAsset["header"]>, edit: (settings: ProjectSettings) => void = () => {}, others: IndexedAsset[] = [], unsaved: IndexedAsset[] = [], document = createDefaultScene("3d"), options: Partial<Parameters<typeof exportProjectGameArtifact>[2]> = {}) {
    const project = createEmptyProject("Left Out");
    project.settings.startupSceneGuid = "scene";
    project.settings.exportPresets = [{ ...defaultExportPreset(), pluginOverrides: { tools: { enabled: false } } }];
    edit(project.settings);
    const assets = [indexedAsset("scene", "Scene", "Arena", "assets/Arena.scene.hasset", scene), ...others, ...unsaved];
    const projectService = {
      guid: "project-guid",
      unsavedAssetPaths: unsaved.map((asset) => asset.path),
      plugins: [{ pluginGuid: "tools", source: "project", settings: createDefaultPluginSettings({ pluginGuid: "tools", displayName: "Tools" }) }],
      registry: registryOf(assets),
      extensions: { gameLibraries: async () => [], assertTrustGatedNodesAllowed: () => {}, offExtensionWith: (ref: string) => ref === "Talker" ? { name: "Dialogue", on: false } : null },
      listExportAssets: async (enabled: ReadonlySet<string>) => enabled.has("tools") ? [...assets, ...tools] : assets,
      loadDocument: async (kind: string) => kind === "graph" ? { nodes: [], edges: [], members: [] } : document,
      loadDocumentWithChunks: async () => ({ document, header: assets[0]!.header, chunks: new Map() }),
      readAssetChunk: async () => null,
    } as unknown as ProjectService;
    return exportProjectGameArtifact(projectService, project, {
      platform: "web", scalability: defaultScalabilitySettings(),
      playerFiles: new Map([["index.html", new TextEncoder().encode("<html><title>Game</title></html>")], ["player.js", new TextEncoder().encode("")]]),
      ...options,
    });
  }
  async function exportArena(...args: Parameters<typeof arenaArtifact>) {
    const result = await arenaArtifact(...args);
    return result.ok ? result.value.warnings : result.error;
  }

  it.each([["Arena Deluxe", "Arena Deluxe"], ["", "Left Out"]])("titles the page of a game whose Display Name is \"%s\" %s", async (displayName, title) => {
    const result = await arenaArtifact({}, (settings) => { settings.appIdentity.displayName = displayName; });
    if (!result.ok) throw new Error(String(result.error));
    expect(new TextDecoder().decode(result.value.files.get("index.html"))).toBe(`<html><title>${title}</title></html>`);
  });

  it.each<[string, Partial<IndexedAsset["header"]>, (settings: ProjectSettings) => void, string]>([
    ["the Game Instance", {}, (settings) => { settings.gameInstanceClass = "ToolsGame"; },
      'Project Settings > Game Instance names Class "Tools Game" (plugins/tools/assets/ToolsGame.class.hasset), which the export leaves out: its plugin "Tools" is disabled.'],
    ["the Startup Scene", {}, (settings) => { settings.startupSceneGuid = "workshop"; },
      'Project Settings > Startup Scene names Scene "Workshop" (plugins/tools/assets/Workshop.scene.hasset), which the export leaves out: its plugin "Tools" is disabled.'],
    ["a Startup Scene that is gone", {}, (settings) => { settings.startupSceneGuid = "deleted"; }, MISSING_STARTUP_SCENE_MESSAGE],
    ["the Audio Mixer", {}, (settings) => { settings.audio.audioMixerGuid = "mixer"; },
      'Project Settings > Audio Mixer names Audio Mixer "Main Mix" (plugins/tools/assets/Main_Mix.hasset), which the export leaves out: its plugin "Tools" is disabled.'],
    ["an Audio Mixer that is gone", {}, (settings) => { settings.audio.audioMixerGuid = "deleted"; },
      "Project Settings > Audio Mixer names an asset that does not exist: deleted."],
    ["a placed actor's Class", { classReferences: ["Lever"], requiredClassReferences: ["Lever"] }, () => {},
      'Scene "Arena" requires Class "Lever" (plugins/tools/assets/Lever.class.hasset), which the export could not pack: its plugin "Tools" is disabled.'],
    ["a placed actor's Class that is gone", { classReferences: ["Goblin"], requiredClassReferences: ["Goblin"] }, () => {},
      'Scene "Arena" requires Class Goblin, which is not in the project.'],
    ["a Class of an extension that is off", { classReferences: ["Talker"], requiredClassReferences: ["Talker"] }, () => {},
      'Scene "Arena" requires Class Talker, which is not in the project. It belongs to the extension "Dialogue", which is off. Turn it on in Project Settings > Project Extensions.'],
    ["a Hard asset", { dependencies: ["wood"], requiredDependencies: ["wood"] }, () => {},
      'Scene "Arena" requires Texture "Wood" (plugins/tools/assets/Wood.hasset), which the export could not pack: its plugin "Tools" is disabled.'],
  ])("fails, naming %s", async (_case, scene, edit, message) => {
    expect(await exportArena(scene, edit)).toBe(message);
  });

  it("names the open Scene, not the Startup Scene setting, when a Preview Build of it finds its plugin disabled or the Scene unsaved", async () => {
    const message = 'The open Scene "Workshop" (plugins/tools/assets/Workshop.scene.hasset) is left out: its plugin "Tools" is disabled.';
    expect(await exportArena({}, undefined, [], [], undefined, { previewBuild: true, startupSceneGuid: "workshop" })).toBe(message);
    expect(await exportArena({}, (settings) => { settings.startupSceneGuid = null; }, [], [], undefined, { previewBuild: true, startupSceneGuid: "workshop" })).toBe(message);
    const cave = indexedAsset("new", "Scene", "Cave", "assets/Cave.scene.hasset");
    expect(await exportArena({}, undefined, [], [cave], undefined, { previewBuild: true, startupSceneGuid: "new" })).toBe(
      'The open Scene "Cave" (assets/Cave.scene.hasset) is left out: it is not saved yet. Save All to include it.');
  });

  it.each([
    ["nothing names it", undefined, []],
    ["the Scene names it and keeps Color Grading off", { enabled: false, lutTextureGuid: "wood" }, []],
    ["the Scene names it and leaves the switch to the project", { lutTextureGuid: "wood" }, []],
    ["the Scene turns Color Grading on over it", { enabled: true },
      'Project Settings > LUT Texture names Texture "Wood" (plugins/tools/assets/Wood.hasset), which the export leaves out: its plugin "Tools" is disabled.'],
  ])("is not stopped by a project LUT it cannot pack unless a Scene shows it: %s", async (_what, colorGrading, expected) => {
    const scene = createDefaultScene("3d");
    if (colorGrading) scene.settings.effectsOverrides = { colorGrading };
    const named = collectAssetDependencyMetadata("Scene", scene as never);
    expect(await exportArena({ dependencies: named.dependencies, requiredDependencies: named.requiredDependencies },
      (settings) => { settings.render.effects!.colorGrading = { enabled: false, lutTextureGuid: "wood" }; }, [], [], scene)).toEqual(expected);
  });

  it.each<[string, Record<string, unknown> | undefined, string | null, string | string[]]>([
    ["names the Texture and its plugin for a Scene's own LUT that the project's switch shows", { lutTextureGuid: "wood" }, null,
      'Scene "Arena" requires Texture "Wood" (plugins/tools/assets/Wood.hasset), which the export could not pack: its plugin "Tools" is disabled.'],
    ["names the setting for the project's LUT", undefined, "wood",
      'Project Settings > LUT Texture names Texture "Wood" (plugins/tools/assets/Wood.hasset), which the export leaves out: its plugin "Tools" is disabled.'],
    ["is not stopped by the project's LUT when the only Scene turns Color Grading off", { enabled: false }, "wood", []],
    ["is not stopped by the project's LUT when the only Scene chose none", { lutTextureGuid: null }, "wood", []],
  ])("with the project's Color Grading on, %s", async (_what, colorGrading, lutTextureGuid, expected) => {
    const scene = createDefaultScene("3d");
    if (colorGrading) scene.settings.effectsOverrides = { colorGrading };
    const { dependencies, requiredDependencies } = collectAssetDependencyMetadata("Scene", scene as never);
    expect(await exportArena({ dependencies, requiredDependencies }, (settings) => { settings.render.effects!.colorGrading = { enabled: true, lutTextureGuid }; }, [], [], scene)).toEqual(expected);
  });

  it("warns of a project LUT nothing shows when something else uses its Texture and the game would miss it", async () => {
    const scene = createDefaultScene("3d");
    expect(await exportArena({ dependencies: ["wood"] }, (settings) => { settings.render.effects!.colorGrading = { enabled: false, lutTextureGuid: "wood" }; }, [], [], scene)).toEqual([
      'Scene "Arena" uses Texture "Wood" (plugins/tools/assets/Wood.hasset), which the export left out: its plugin "Tools" is disabled.']);
  });

  it("warns about a Soft reference, and says nothing of an asset the game does not ship", async () => {
    expect(await exportArena({ dependencies: ["wood"] })).toEqual([
      'Scene "Arena" uses Texture "Wood" (plugins/tools/assets/Wood.hasset), which the export left out: its plugin "Tools" is disabled.',
    ]);
    const unused = indexedAsset("unused", "Scene", "Workshop", "assets/Workshop.scene.hasset", { classReferences: ["Lever"], requiredClassReferences: ["Lever"] });
    expect(await exportArena({}, undefined, [unused])).toEqual([]);
  });

  it("leaves out a new asset that was never saved, as the Packaging window says", async () => {
    const action = (name: string) => indexedAsset(name, "InputAction", name, `assets/${name}.inputaction.hasset`);
    const game = await arenaArtifact({}, undefined, [action("Jump")], [action("Dash")]);
    if (!game.ok) throw new Error(game.error);
    expect(game.value.manifest.assets.flatMap((entry) => entry.type === "InputAction" ? [entry.name] : [])).toEqual(["Jump"]);
    expect(game.value.warnings).toEqual([]);
  });

  it("says that what the game needs is only unsaved, and how to include it", async () => {
    const crate = indexedAsset("crate", "Texture", "Crate", "assets/Crate.hasset");
    const boss = indexedAsset("boss", "Class", "Boss Game", "assets/BossGame.class.hasset", { parentClass: "GameInstance" });
    expect(await exportArena({ dependencies: ["crate"], requiredDependencies: ["crate"] }, undefined, [], [crate])).toBe(
      'Scene "Arena" requires Texture "Crate" (assets/Crate.hasset), which the export could not pack: it is not saved yet. Save All to include it.');
    expect(await exportArena({}, (settings) => { settings.gameInstanceClass = "BossGame"; }, [], [boss])).toBe(
      'Project Settings > Game Instance names Class "Boss Game" (assets/BossGame.class.hasset), which the export leaves out: it is not saved yet. Save All to include it.');
    expect(await exportArena({ dependencies: ["crate"] }, undefined, [], [crate])).toEqual([
      'Scene "Arena" uses Texture "Crate" (assets/Crate.hasset), which the export left out: it is not saved yet. Save All to include it.']);
  });

  describe("when a Project Setting names an asset that is only unsaved", () => {
    const stack = (materialGuid: string) => [{ id: "pass", materialGuid, enabled: true }] as unknown as ProjectSettings["sceneLayerPostProcessStack"];
    it.each<[string, IndexedAsset, (settings: ProjectSettings) => void, string]>([
      ["Startup Scene", indexedAsset("new", "Scene", "Cave", "assets/Cave.scene.hasset"), (settings) => { settings.startupSceneGuid = "new"; }, 'Scene "Cave" (assets/Cave.scene.hasset)'],
      ["App Icon", indexedAsset("new", "Texture", "Badge", "assets/Badge.hasset"), (settings) => { settings.appIdentity.iconTextureGuid = "new"; }, 'Texture "Badge" (assets/Badge.hasset)'],
      ["Game Instance", indexedAsset("new", "Class", "Boss Game", "assets/BossGame.class.hasset", { parentClass: "GameInstance" }), (settings) => { settings.gameInstanceClass = "BossGame"; }, 'Class "Boss Game" (assets/BossGame.class.hasset)'],
      ["Audio Mixer", indexedAsset("new", "AudioMixer", "Mix", "assets/Mix.hasset"), (settings) => { settings.audio.audioMixerGuid = "new"; }, 'Audio Mixer "Mix" (assets/Mix.hasset)'],
      ["Default Definition", indexedAsset("new", "SaveGame", "Progress", "assets/Progress.hasset"), (settings) => { settings.saveGame.definitionGuid = "new"; }, 'Save Game "Progress" (assets/Progress.hasset)'],
      ["LUT Texture", indexedAsset("new", "Texture", "Warm", "assets/Warm.hasset"), (settings) => { settings.render.effects!.colorGrading = { enabled: true, lutTextureGuid: "new" }; }, 'Texture "Warm" (assets/Warm.hasset)'],
      ["Scene Layer Post-Processing", indexedAsset("new", "Material", "Scanlines", "assets/Scanlines.hasset"), (settings) => { settings.sceneLayerPostProcessStack = stack("new"); }, 'Material "Scanlines" (assets/Scanlines.hasset)'],
    ])("stops and says so for the %s", async (label, asset, edit, named) => {
      expect(await exportArena({}, edit, [], [asset])).toBe(
        `Project Settings > ${label} names ${named}, which the export leaves out: it is not saved yet. Save All to include it.`);
    });

    it("says so for the Default Font once a text needs it", async () => {
      const font = indexedAsset("new", "Font", "Runes", "assets/Runes.hasset");
      const text = { ...createDefaultScene("3d"), actors: [createActor("sign", "Sign", { components: [createText2DComponent("text")] })] };
      expect(await exportArena({}, (settings) => { settings.fonts.defaultFontGuid = "new"; }, [], [font], text)).toBe(
        'Project Settings > Default Font names Font "Runes" (assets/Runes.hasset), which the export leaves out: it is not saved yet. Save All to include it.');
    });

    it("says so for the LUT Texture of a Scene that turns on Color Grading the project has off", async () => {
      const lut = indexedAsset("new", "Texture", "Warm", "assets/Warm.hasset"), scene = createDefaultScene("3d");
      scene.settings.effectsOverrides = { colorGrading: { enabled: true } };
      expect(await exportArena({}, (settings) => { settings.render.effects!.colorGrading = { enabled: false, lutTextureGuid: "new" }; }, [], [lut], scene)).toBe(
        'Project Settings > LUT Texture names Texture "Warm" (assets/Warm.hasset), which the export leaves out: it is not saved yet. Save All to include it.');
    });

    it("names the Startup Scene and the App Icon together, and a Scene no save has written is not one that is gone", async () => {
      const scene = indexedAsset("new", "Scene", "Cave", "assets/Cave.scene.hasset"), icon = indexedAsset("icon", "Texture", "Badge", "assets/Badge.hasset");
      const both = (await exportArena({}, (settings) => { settings.startupSceneGuid = "new"; settings.appIdentity.iconTextureGuid = "icon"; }, [], [scene, icon])) as string;
      expect(both.split("\n")).toEqual([expect.stringContaining('Startup Scene names Scene "Cave"'), expect.stringContaining('App Icon names Texture "Badge"')]);
      expect(await exportArena({}, (settings) => { settings.startupSceneGuid = "gone"; }, [], [scene])).toBe(MISSING_STARTUP_SCENE_MESSAGE);
    });
  });

  it("stops for a saved subsystem whose parent Class is only unsaved, which the game would start without", async () => {
    const clock = indexedAsset("clock", "Class", "Clock", "assets/Clock.class.hasset", { parentClass: "BaseClock", requiredClassReferences: ["BaseClock"], classReferences: ["BaseClock"] });
    const base = indexedAsset("base", "Class", "Base Clock", "assets/BaseClock.class.hasset", { parentClass: "GameSubsystem" });
    expect(await exportArena({}, undefined, [clock], [base])).toBe(
      'Class "Clock" requires Class "Base Clock" (assets/BaseClock.class.hasset), which the export could not pack: it is not saved yet. Save All to include it.');
  });
});

describe("exportProjectGameArtifact physics engines", () => {
  /** Exports the startup Scene Menu, which reaches `reached` (Change Scene), beside the Scenes nothing reaches. */
  async function exportedEngines(worlds: Record<string, "2d" | "3d">, reached: string[]) {
    const project = createEmptyProject("Physics Engines");
    project.settings.startupSceneGuid = "Menu";
    const pathOf = (name: string) => `assets/${name}.scene.hasset`;
    const assets = Object.keys(worlds).map((name) => indexedAsset(name, "Scene", name, pathOf(name), name === "Menu" ? { dependencies: reached } : {}));
    const read = async (_kind: string, path: string) => createDefaultScene(worlds[assets.find((asset) => asset.path === path)!.header.guid]);
    const projectService = {
      guid: "project-guid", plugins: [],
      registry: registryOf(assets),
      extensions: { gameLibraries: async () => [], assertTrustGatedNodesAllowed: () => {}, offExtensionWith: () => null },
      listExportAssets: async () => assets,
      loadDocument: read,
      loadDocumentWithChunks: async (kind: string, path: string) => ({ document: await read(kind, path), header: assets.find((asset) => asset.path === path)!.header, chunks: new Map() }),
      readAssetChunk: async () => null,
    } as unknown as ProjectService;
    const engines = ["havok/HavokPhysics.wasm", "assets/HavokPhysics_es-1.js", "rapier/rapier_wasm2d.wasm", "assets/rapier-1.js"];
    const result = await exportProjectGameArtifact(projectService, project, {
      platform: "web", scalability: defaultScalabilitySettings(),
      playerFiles: new Map(["index.html", "player.js", ...engines].map((path) => [path, new TextEncoder().encode("")])),
    });
    if (!result.ok) throw new Error(result.error);
    return { startupWorld: result.value.manifest.physicsWorld, engines: engines.filter((path) => result.value.files.has(path)) };
  }
  const havok = ["havok/HavokPhysics.wasm", "assets/HavokPhysics_es-1.js"];
  const rapier = ["rapier/rapier_wasm2d.wasm", "assets/rapier-1.js"];

  it("ships the engine of every Scene the game reaches, whatever the Startup Scene's Physics World", async () => {
    expect(await exportedEngines({ Menu: "2d", Level: "3d" }, ["Level"])).toEqual({ startupWorld: "2d", engines: [...havok, ...rapier] });
    expect(await exportedEngines({ Menu: "3d", Bonus: "2d" }, ["Bonus"])).toEqual({ startupWorld: "3d", engines: [...havok, ...rapier] });
  });

  it("leaves out an engine only Scenes outside the game use", async () => {
    expect(await exportedEngines({ Menu: "2d", Level: "2d", Unused: "3d" }, ["Level"])).toEqual({ startupWorld: "2d", engines: rapier });
    expect(await exportedEngines({ Menu: "3d", Level: "3d", Unused: "2d" }, ["Level"])).toEqual({ startupWorld: "3d", engines: havok });
  });
});

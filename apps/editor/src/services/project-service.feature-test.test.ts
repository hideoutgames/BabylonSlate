import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { projectPathDiagnostics, projectRootFilePaths } from "../lib/project-path-diagnostics";
import {
  documentId,
  documentKindForAssetType,
  isInputAssetType,
  ENGINE_COMPONENT_CLASS_IDS,
  OVERLAY_SURFACE_SIZE,
  componentRenderTransformOf,
  isIdentityRenderTransform,
  isOverlaySlotBoxClass,
  overlayActorElementPadding,
  overlayActorElementSizesToContent,
  normalizeOverlayLayoutContainer,
  overlayActorRootBox,
  overlayInheritedOpacity,
  OVERLAY_BUTTON_MATERIAL_KEYS,
  OVERLAY_BUTTON_STATES,
  overlayTurnedOff,
  serializedOverlayOpacityActor,
  overlayContainerClipping,
  overlayLayoutKey,
  overlayTextSize,
  resolveOverlayLayout,
  resolvedOverlayActorSlot,
  overlaySlotParent,
  parseText2DMsdfAtlas,
  PLAY_FRAME_CAP_AUTOMATIC,
  type ProjectDocument,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedScene,
  type SerializedActor,
  type SerializedSceneLayer,
  applyScalabilityPatch,
  createSessionSaveStorage,
  defaultScalabilitySettings,
  overallQualityLabel,
  packagedScalability,
  qualityPresetPatch,
  resolveRenderingQuality,
} from "@haptic/core";
import {
  blendSpaceNodeData,
  isBlendSpacePlayerType,
  resolveAnimGraphClips,
  validateAnimGraph,
  type AnimGraphDocument,
} from "@haptic/anim-graph";
import {
  decodeTileGid,
  FONT_MSDF_CHUNK_ID,
  FONT_MSDF_PNG_CHUNK_ID,
  normalizeAnimationPayload,
  normalizeFontPayload,
  normalizeAudioPayload,
  DEFAULT_MODEL_IMPORT_SCALE,
  normalizeModelPayload,
  normalizeTilemapPayload,
  normalizeTilesetPayload,
  parseSpriteAnimationPayload,
  refreshStaleTilemapTerrains,
  tilemapPaintedExtent,
  TILESET_TERRAIN_STYLES,
  tilesetTerrainById,
  tilesetTileById,
  type TilesetPayload,
  textureSamplers,
} from "@haptic/assets";
import { DEFAULT_EDIT_BYTE_BUDGET, EditSession } from "@haptic/edit";
import {
  normalizeParticleGraphDocument,
  validateParticleGraphDocument,
} from "@haptic/particle-graph";
import { physicsActorsDiagnostics } from "@haptic/physics";
import { createInProcessRuntime, loadCompiledModule, ScriptHost } from "@haptic/runtime";
import { requiredGameAssets, type GameManifest } from "@haptic/exporter";
import { FEATURE_TEST_CHECK_SCENES } from "./feature-test-check-scenes";
import {
  lowerMaterialDocument,
  usesMaterialAttributes,
  validateMaterialDocument,
  materializeMaterialInstances,
  normalizeMaterialDocument,
  normalizeMaterialFunctionDocument,
  normalizeMaterialInstanceDocument,
  type MaterialDocument,
  type MaterialFunctionDocument,
} from "@haptic/shader-graph";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { ENGINE_BUILT_IN_ASSET_GUIDS } from "@haptic/assets";
import { engineContentStorage } from "@haptic/assets/test-support/engine-content-node";
import { animClipCatalogFromAssets } from "../lib/anim-clip-catalog";
import { ClassRegistry, ENGINE_BASE_CLASSES } from "@haptic/object-model";
import { classIdFromClassAsset } from "../lib/class-asset-lookup";
import {
  CREATABLE_ASSET_TYPES,
  isMaterialSamplerTextureAsset,
} from "../lib/content-browser-helpers";
import { createEditorUtilityObjects, EDITOR_UTILITY_EVENTS, fireEditorUtilityEvent } from "../lib/editor-utility-scripts";
import { loadOptionalEngineContent } from "../lib/engine-content";
import { FEATURE_TEST_OPTIONAL_SLOTS, QUATERNIUS_VELOCIRAPTOR_PATH } from "../lib/feature-test/engine-content-files";
import { FEATURE_TEST_CODE_CLASSES } from "../lib/feature-test/code";
import { FEATURE_TEST_STARTER_FILES } from "../lib/feature-test/imports";
import { FEATURE_TEST_MAX_PHYSICS_STEPS_PER_FRAME, FEATURE_TEST_PHYSICS_RATE } from "../lib/feature-test/physics";
import { FEATURE_TEST_COLOR_PALETTE, FEATURE_TEST_EXPORT_SCALABILITY } from "../lib/feature-test/settings";
import { JournalBuffer } from "../lib/journal-buffer";
import { modelSimpleColliderCounter } from "../lib/physics-pairing-diagnostics";
import { DocumentEditingService } from "./document-editing-service";
import { DocumentService, type OpenDocument } from "./document-service";
import { openGraphDiagnostics } from "./open-graph-diagnostics";
import { assetsFromIndexed } from "./export-game";
import { exportProjectGameArtifact } from "./export-game-artifact";
import { defaultNodeRegistry, hydrateSerializedGraphForEditor } from "./graph-hydration";
import { acquirePlayAssetSources, requiredProjectAssets } from "./play-asset-sources";
import { createPlayContentService } from "./play-content-service";
import { CONTENT_DIAGNOSTIC_TYPES } from "../lib/content-diagnostics";
import { registryRuntimeValueContext } from "../lib/registry-runtime-values";
import { ProjectService } from "./project-service";
import { classIdForGraphPath, compileGraphDocuments } from "./script-compiler";
import { SourceControlService } from "./source-control-service";
import { compileBothWays } from "../testing/compile-both-ways";
import { emptySaveStorage, runProjectScene, standInPose } from "../testing/run-project-scene";

/** Three seconds of Play: past every probe's Delay, the Game Instance's spawn and console command, and the streamed room. */
const PLAY_TICKS = 180;

/** The repository files the starter loaded, and the ones its imports asked for. */
const { loadedContent, askedContent } = vi.hoisted(() => ({ loadedContent: [] as string[], askedContent: new Set<string>() }));
vi.mock("../lib/load-ahead", async (original) => {
  const { loadAhead } = await original<typeof import("../lib/load-ahead")>();
  return {
    loadAhead: (...args: Parameters<typeof loadAhead>) => {
      const load = loadAhead(...args);
      return (path: string) => { askedContent.add(path); return load(path); };
    },
  };
});
vi.mock("../lib/engine-content", async (original) => {
  const content = await original<typeof import("../lib/engine-content")>();
  return { ...content, loadEngineContentBytes: (path: string) => { loadedContent.push(path); return content.loadEngineContentBytes(path); } };
});

/** Source types FeatureTest imports from repository content. */
const IMPORTED_ASSET_TYPES = ["Texture", "Model", "Skeleton", "Animation", "Material", "Font"] as const;

describe("FeatureTest starter", () => {
  const storage = new MemoryStorageAdapter("documents");
  let created: ProjectService;
  let reopened: ProjectService;
  let document: ProjectDocument;

  beforeAll(async () => {
    // Engine Content, as the editor's bundled catalog serves it: FT_HUD draws one text in a built-in Font.
    const engine = await engineContentStorage();
    created = new ProjectService(storage, { encode: async () => ({ ktx2: new Uint8Array(), wallMs: 0 }) });
    created.setEnginePluginStorage(engine);
    await created.createEmptyProject("FeatureTest", { kind: "feature-test" });
    reopened = new ProjectService(storage, { encode: async () => ({ ktx2: new Uint8Array(), wallMs: 0 }) });
    reopened.setEnginePluginStorage(engine);
    const loaded = await reopened.loadCurrentProject();
    document = loaded.document;
  }, 300_000);

  afterAll(() => {
    created?.dispose();
    reopened?.dispose();
  });

  async function sceneDocuments(): Promise<Array<SerializedScene | SerializedSceneLayer>> {
    const assets = reopened.registry!.list().filter(
      (asset) => asset.header.type === "Scene" || asset.header.type === "SceneLayer",
    );
    return Promise.all(
      assets.map(async (asset) =>
        (await reopened.loadDocument(asset.header.type === "Scene" ? "scene" : "scene-layer", asset.path)) as
          | SerializedScene
          | SerializedSceneLayer,
      ),
    );
  }

  it("loads every repository file once, in the order the imports take them, the FBX first so it converts meanwhile", () => {
    expect([...askedContent]).toEqual(FEATURE_TEST_STARTER_FILES);
    expect(FEATURE_TEST_STARTER_FILES[0]).toBe(QUATERNIUS_VELOCIRAPTOR_PATH);
    expect(loadedContent.slice().sort()).toEqual([...FEATURE_TEST_STARTER_FILES].sort());
  });

  it("reopens cleanly with every asset resolved", () => {
    const assets = reopened.registry!.list();
    expect(assets.filter((asset) => asset.placeholder || asset.header.type === "Unresolved")).toEqual([]);
  });

  it("holds only paths that work on Windows: no case-only pairs, no forbidden names, none over 160 characters", () => {
    expect(projectPathDiagnostics(projectRootFilePaths(reopened.registry!))).toEqual([]);
  });

  it("contains every scene the Feature Test Check walks", () => {
    const missing = FEATURE_TEST_CHECK_SCENES
      .filter((scene) => reopened.registry!.getByPath(scene.path)?.header.type !== "Scene")
      .map((scene) => scene.path);
    expect(missing).toEqual([]);
  });

  it("showcases every engine component, asset type and engine base class", async () => {
    const registry = reopened.registry!;
    const assets = registry.list();
    const components: SerializedComponent[] = [];
    for (const scene of await sceneDocuments()) components.push(...scene.actors.flatMap((actor) => actor.components));
    for (const asset of assets) {
      if (asset.header.type === "Class") {
        const graph = (await reopened.loadDocument("graph", asset.path)) as SerializedGraph;
        components.push(...(graph.components ?? []));
      } else if (asset.header.type === "Prefab") {
        const prefab = (await reopened.loadDocument("prefab", asset.path)) as { components?: SerializedComponent[] };
        components.push(...(prefab.components ?? []));
      }
    }
    const classIds = new Set(components.map((component) => component.classId));
    expect(ENGINE_COMPONENT_CLASS_IDS.filter((classId) => !classIds.has(classId))).toEqual([]);

    const audioSlot = await loadOptionalEngineContent(FEATURE_TEST_OPTIONAL_SLOTS.loopAudio);
    const required = [...CREATABLE_ASSET_TYPES, ...IMPORTED_ASSET_TYPES, ...(audioSlot ? ["Audio"] : [])];
    const types = new Set(assets.map((asset) => asset.header.type));
    expect(required.filter((type) => !types.has(type))).toEqual([]);
    if (audioSlot) {
      const audioModes = new Map<string, string>();
      for (const asset of assets.filter((entry) => entry.header.type === "Audio")) {
        const payload = normalizeAudioPayload(await reopened.loadDocument("audio", asset.path));
        audioModes.set(asset.header.name, payload.playbackMode);
      }
      expect(audioModes.get("FT_AudioLoop")).toBe("streamed");
      expect(audioModes.get("FT_AudioOneShot")).toBe("decoded");
    }

    const parents = new Set(
      assets.filter((asset) => asset.header.type === "Class").map((asset) => asset.header.parentClass ?? ""),
    );
    expect(ENGINE_BASE_CLASSES.filter((base) => !parents.has(base))).toEqual([]);
  });

  it("smooths a Texture its model's file asks to keep hard-edged, draws the trees' colour ramps filtered and even, and turns the green of a dx normal map round", () => {
    const textures = reopened.registry!.list().filter((asset) => asset.header.type === "Texture" && asset.path.startsWith("assets/"));
    const settings = textures.map(({ header: { payload } }) => `${String(payload.usage)} ${String(payload.smoothFiltering ?? false)} ${String(payload.downsample ?? 1)}`);
    expect(settings).toContain("pixelArt true 1");
    expect(settings).toContain("albedo false 8");
    expect([...textureSamplers(textures).values()]).toEqual(expect.arrayContaining([{ wrapU: "mirror", wrapV: "mirror" }, { smoothFiltering: true, mipmaps: "off" }, { flipGreenChannel: true }]));
  });

  it("reopens an Animation whose authored Duration differs from its clip length", () => {
    const authored = reopened.registry!.list()
      .filter((asset) => asset.header.type === "Animation")
      .map((asset) => normalizeAnimationPayload(asset.header.payload))
      .filter((payload) => payload.durationMs !== payload.clipDurationMs);
    expect(authored.map(({ clipName, durationMs, clipDurationMs }) => ({ clipName, durationMs, clipDurationMs })))
      .toEqual([{ clipName: "open", durationMs: 1500, clipDurationMs: 1000 }]);
  });

  it("puts skinned characters with the same rig, and their rig's animation libraries, on one Skeleton", () => {
    const assets = reopened.registry!.list();
    const skeletonOfModel = (name: string) =>
      normalizeModelPayload(assets.find((asset) => asset.header.type === "Model" && asset.header.name === name)?.header.payload).skeletonGuid;
    const medium = skeletonOfModel("Knight");
    expect(medium).toBeTruthy();
    expect(skeletonOfModel("Rogue_Hooded")).toBe(medium);
    expect(skeletonOfModel("Rig_Medium_MovementBasic")).toBe(medium);
    const large = skeletonOfModel("Mannequin_Large");
    expect(large).toBeTruthy();
    expect(large).not.toBe(medium);
    const clipsOn = (skeleton: string | null) => assets
      .filter((asset) => asset.header.type === "Animation")
      .map((asset) => normalizeAnimationPayload(asset.header.payload))
      .filter((payload) => payload.skeletonGuid === skeleton)
      .map((payload) => payload.clipName);
    expect(clipsOn(medium)).toEqual(expect.arrayContaining(["Idle_A", "Interact", "PickUp", "Walking_A", "Running_A"]));
    expect(clipsOn(large)).toEqual(expect.arrayContaining(["Walking_A", "Running_A"]));
    // The Mannequin stands as tall as in a new 3D project, on the hub and wherever a zone or a crowd places it.
    const mannequin = assets.find((asset) => asset.header.type === "Model" && asset.header.name === "mannequin")!;
    expect(normalizeModelPayload(mannequin.header.payload).importScale).toBe(DEFAULT_MODEL_IMPORT_SCALE);
    // The Velociraptor comes from FBX: a Model on its own Skeleton with the file's clips.
    const raptor = skeletonOfModel("Velociraptor");
    expect(raptor).toBeTruthy();
    // Its file is not life-size in metres, so its Import Scale is not the default.
    expect(normalizeModelPayload(assets.find((asset) => asset.header.type === "Model" && asset.header.name === "Velociraptor")!.header.payload).importScale).toBe(15);
    expect(clipsOn(raptor).map((clip) => clip.slice(clip.lastIndexOf("_") + 1))).toEqual(expect.arrayContaining(["Run", "Idle", "Walk"]));
  });

  it("paints a Tilemap with a terrain of every autotile style, current with its Tilesets", async () => {
    const registry = reopened.registry!;
    const tilesets = new Map<string, TilesetPayload>();
    for (const asset of registry.list().filter((entry) => entry.header.type === "Tileset")) {
      tilesets.set(asset.header.guid, normalizeTilesetPayload(await reopened.loadDocument("tileset", asset.path)));
    }
    const painted = new Set<string>();
    for (const asset of registry.list().filter((entry) => entry.header.type === "Tilemap")) {
      const map = normalizeTilemapPayload(await reopened.loadDocument("tilemap", asset.path));
      // Loading never re-resolves the starter's terrain cells, so its hand-placed pieces stay.
      expect(refreshStaleTilemapTerrains(map, tilesets), asset.path).toBe(map);
      for (const gid of new Set(map.layers.flatMap((layer) => layer.chunks.flatMap((chunk) => chunk.tiles)))) {
        const hit = decodeTileGid(map, gid, tilesets);
        const terrain = hit ? tilesetTileById(hit.tileset, hit.localId)?.terrain : undefined;
        const style = hit && terrain ? tilesetTerrainById(hit.tileset, terrain.id)?.style : undefined;
        if (style) painted.add(style);
      }
    }
    expect(TILESET_TERRAIN_STYLES.filter((style) => !painted.has(style))).toEqual([]);
  });

  it("places an unbounded Tilemap with a pivot and tiles at negative cells in a scene", async () => {
    const registry = reopened.registry!;
    const unbounded = new Set<string>();
    for (const asset of registry.list().filter((entry) => entry.header.type === "Tilemap")) {
      const map = normalizeTilemapPayload(await reopened.loadDocument("tilemap", asset.path));
      const extent = tilemapPaintedExtent(map);
      if (map.unbounded && (map.pivot.x !== 0 || map.pivot.y !== 0) && extent && (extent.minX < 0 || extent.minY < 0)) {
        unbounded.add(asset.header.guid);
      }
    }
    const placed = (await sceneDocuments()).flatMap((scene) => scene.actors.flatMap((actor) => actor.components))
      .filter((component) => component.classId === "TilemapComponent" && unbounded.has(String(component.properties.assetGuid)));
    expect(placed.length).toBeGreaterThan(0);
  });

  it("plays Sprite Animations from Sprite frames and from a sheet's cells", async () => {
    const registry = reopened.registry!;
    const animations = await Promise.all(registry.list()
      .filter((entry) => entry.header.type === "SpriteAnimation")
      .map(async (asset) => parseSpriteAnimationPayload(await reopened.loadDocument("sprite-animation", asset.path))));
    const spriteFrames = animations.filter((animation) => animation.source === "frames" && animation.frames.some((frame) => frame.spriteGuid));
    const sheets = animations.filter((animation) => animation.source === "sheet" && animation.sheet.textureGuid && animation.frames.length > 1);
    expect({ spriteFrames: spriteFrames.length > 0, sheets: sheets.length > 0 }).toEqual({ spriteFrames: true, sheets: true });
  });

  it("keeps the Walking Robot on the ground through every pose of its 2D Animation Graph", async () => {
    const path = FEATURE_TEST_CHECK_SCENES.find((scene) => scene.name === "FT_2D")!.path;
    const heights: number[] = [];
    // Two seconds hold the whole Idle, Walk, Jump and Fall cycle, about 1.7 s long.
    await runProjectScene({ project: reopened, document, scenePath: path, ticks: 120, observe: {
      ticked: (_tick, _elapsedMs, runtime) => heights.push(runtime.getWorld().findActor("ft-2d-anim-body")!.transform.position.y),
    } });
    // It is placed 30 units above the plateau, whose top puts its feet at height 0; a frame's box may end a pixel higher.
    expect(Math.min(...heights)).toBeGreaterThan(-3);
  }, 120_000);

  it("reads a placed Mesh component's Inside Frustum from a Class graph", async () => {
    const registry = reopened.registry!;
    const readers: string[] = [];
    for (const asset of registry.list().filter((entry) => entry.header.type === "Class")) {
      const graph = (await reopened.loadDocument("graph", asset.path)) as SerializedGraph;
      if (graph.nodes.some((node) => node.type === "variables.get" && node.data?.classId === "MeshComponent" &&
        node.data?.propertyKey === "insideFrustum")) readers.push(classIdForGraphPath(asset.path));
    }
    const placed = new Set((await sceneDocuments()).flatMap((scene) => scene.actors.map((actor) => actor.classId)));
    expect(readers.filter((classId) => placed.has(classId))).toEqual(["FT_RenderFrustumWatcher"]);
  });

  it("overrides the project's Post-Processing in a Scene", async () => {
    const overridden = (await sceneDocuments()).filter((scene) =>
      "viewportMode" in scene && Object.keys(scene.settings.effectsOverrides ?? {}).length > 0);
    expect(overridden.map((scene) => scene.name)).toContain("FT_Lights");
  });

  it("reads Scene Depth and Scene Normal in FT_Lights' post-process stack, and in no other Scene's", async () => {
    const reading = new Map<string, string[]>();
    for (const scene of await sceneDocuments()) {
      if (!("viewportMode" in scene)) continue;
      for (const entry of scene.settings.postProcessStack.filter((candidate) => candidate.enabled)) {
        const asset = reopened.registry!.getByGuid(entry.materialGuid)!;
        const lowered = lowerMaterialDocument(normalizeMaterialDocument(await reopened.loadDocument("material", asset.path)));
        expect(lowered.ok, `${asset.header.name} in ${scene.name}`).toBe(true);
        if (!lowered.ok) continue;
        const reads = (["sceneDepth", "sceneNormal"] as const).filter((buffer) => lowered.plan.bufferRequirements[buffer]);
        if (reads.length) reading.set(scene.name, [...(reading.get(scene.name) ?? []), ...reads]);
      }
    }
    expect([...reading]).toEqual([["FT_Lights", ["sceneDepth", "sceneNormal"]]]);
  });

  it("shows Multiply on a direct Scene Layer over an earlier visual of it, as Text, and on a post-processed layer", async () => {
    const assets = reopened.registry!.list();
    const multiply = new Map<string, MaterialDocument["domain"]>();
    for (const asset of assets.filter((entry) => entry.header.type === "Material")) {
      const material = normalizeMaterialDocument(await reopened.loadDocument("material", asset.path));
      if (material.blendMode === "multiply") multiply.set(asset.header.guid, material.domain);
    }
    const documents = await sceneDocuments();
    // A layer is post-processed where its Scene's script registers Scene Layer post-processing (the Project Setting's
    // pass is authored off); every other spawned layer draws straight over the world.
    const postProcessed = new Map<string, boolean>();
    for (const scene of documents) {
      if (!("viewportMode" in scene)) continue;
      const registers = (scene.script?.nodes ?? []).some((node) => node.type === "scene-layer.registerPostProcess" &&
        typeof node.data?.["default:material"] === "string");
      for (const entry of scene.settings.sceneLayers) postProcessed.set(entry.assetGuid, registers);
    }
    const layerGuids = new Map(assets.filter((entry) => entry.header.type === "SceneLayer").map((entry) => [entry.header.name, entry.header.guid]));
    const shown = { direct: new Set<string>(), targeted: new Set<string>(), overEarlier: false };
    for (const layer of documents) {
      const targeted = postProcessed.get(layerGuids.get(layer.name) ?? "");
      if ("viewportMode" in layer || targeted === undefined) continue;
      // Root actors' rectangles (position, and XY scale of the 100-pixel square), depth and authored order: a larger z
      // draws first, and at one z an earlier root actor does.
      const visuals = layer.actors.filter((actor) => !actor.parentId).flatMap((actor, order) => actor.components
        .filter((component) => component.classId === "2DMaterialComponent" || component.classId === "2DTextComponent")
        .map((component) => ({
          domain: multiply.get(String(component.properties.materialGuid)) ?? null,
          x: actor.transform.position[0], y: actor.transform.position[1], z: actor.transform.position[2], order,
          w: actor.transform.scale[0] * OVERLAY_SURFACE_SIZE, h: actor.transform.scale[1] * OVERLAY_SURFACE_SIZE,
        })));
      for (const visual of visuals) {
        if (!visual.domain) continue;
        (targeted ? shown.targeted : shown.direct).add(visual.domain);
        const earlier = (other: typeof visual) => other.z > visual.z || (other.z === visual.z && other.order < visual.order);
        const overlaps = visuals.some((other) => !other.domain && earlier(other) &&
          Math.abs(other.x - visual.x) * 2 < other.w + visual.w && Math.abs(other.y - visual.y) * 2 < other.h + visual.h);
        if (!targeted && visual.domain === "ui" && overlaps) shown.overEarlier = true;
      }
    }
    expect({ direct: [...shown.direct].sort(), targeted: [...shown.targeted].sort(), overEarlier: shown.overEarlier })
      .toEqual({ direct: ["text", "ui"], targeted: ["text", "ui"], overEarlier: true });
  });

  it("shows an empty 2D Panel holding content, an untextured tinted 2D Texture, and Tint and Opacity on a Panel and a Texture", async () => {
    const layers = (await sceneDocuments()).filter((scene) => !("viewportMode" in scene));
    const actors = layers.flatMap((layer) => layer.actors);
    const visuals = actors.flatMap((actor) => actor.components.map((component) => ({ actor, component })));
    const of = (classId: string) => visuals.filter(({ component }) => component.classId === classId);
    const tinted = (component: SerializedComponent) => Array.isArray(component.properties.tint) &&
      (component.properties.tint as number[]).slice(0, 3).some((channel) => channel !== 1);
    const faded = (component: SerializedComponent) => typeof component.properties.opacity === "number" && component.properties.opacity < 1;
    // An empty panel draws nothing, so one that matters is a container: some actor sits under it.
    const emptyPanels = of("2DPanelComponent").filter(({ component }) => component.properties.source === "material"
      ? !component.properties.materialGuid : !component.properties.textureGuid);
    expect(emptyPanels.some(({ actor }) => actors.some((other) => other.parentId === actor.id))).toBe(true);
    expect(of("2DTextureComponent").some(({ component }) => !component.properties.textureGuid && tinted(component))).toBe(true);
    for (const classId of ["2DPanelComponent", "2DTextureComponent"]) {
      expect(of(classId).some(({ component }) => component.properties.textureGuid && tinted(component) && faded(component)), classId).toBe(true);
    }
  });

  it("fades a layout box's opaque, cut-out and translucent content with its inherited Opacity, and tweens a container's Opacity from a Class", async () => {
    const layers = (await sceneDocuments()).filter((document): document is SerializedSceneLayer => !("viewportMode" in document));
    const shown = { faded: false, tweened: false };
    for (const layer of layers) {
      const inherited = overlayInheritedOpacity(layer.actors.map(serializedOverlayOpacityActor));
      for (const actor of layer.actors) {
        const box = overlayActorRootBox(actor);
        if (!box || !(Number(box.properties.opacity) < 1)) continue;
        // Its children draw at their own Opacity times the box's: an opaque one, a translucent one and a textured one.
        const children = layer.actors.filter((child) => child.parentId === actor.id);
        const drawn = children.flatMap((child) => child.components.map((component) => ({ component, inherited: inherited.get(child.id)?.get(component.id) ?? 1 })));
        const faded = drawn.filter((entry) => entry.inherited < 1);
        if (faded.some((entry) => !(Number(entry.component.properties.opacity ?? 1) < 1)) && faded.some((entry) => Number(entry.component.properties.opacity) < 1) &&
          faded.some((entry) => entry.component.classId === "2DTextureComponent" && entry.component.properties.textureGuid)) shown.faded = true;
      }
    }
    for (const asset of reopened.registry!.list().filter((entry) => entry.header.type === "Class")) {
      const graph = (await reopened.loadDocument("graph", asset.path)) as SerializedGraph;
      const boxes = graph.nodes.filter((node) => node.type === "component.getNamed" && isOverlaySlotBoxClass(String(node.data?.componentClassId)));
      if (graph.nodes.some((node) => node.type === "tween.opacity") && boxes.length > 0) shown.tweened = true;
    }
    expect(shown).toEqual({ faded: true, tweened: true });
  });

  it("shows a tinted, rounded 2D Background Blur in FT_HUD holding a label that draws sharp over it", async () => {
    const layers = (await sceneDocuments()).filter((scene) => !("viewportMode" in scene));
    const actors = layers.flatMap((layer) => layer.actors);
    const blurs = actors.filter((actor) => actor.components.some((component) => component.classId === "2DBackgroundBlurComponent"));
    expect(blurs.length).toBeGreaterThan(0);
    const shown = blurs.find((actor) => {
      const blur = actor.components.find((component) => component.classId === "2DBackgroundBlurComponent")!;
      return Number(blur.properties.blurStrength) > 0 && Number(blur.properties.cornerRadius) > 0 &&
        (blur.properties.tint as number[] | undefined)?.slice(0, 3).some((channel) => channel !== 1) &&
        actors.some((child) => child.parentId === actor.id && child.components.some((component) => component.classId === "2DTextComponent"));
    });
    // Placed in the widget row, it is its label and Padding (8 px a side across): a placed blur has no size of its own.
    const layer = layers.find((entry) => entry.actors.includes(shown!))!;
    const layout = resolveOverlayLayout(layer.actors);
    const label = actors.find((child) => child.parentId === shown!.id)!;
    const blur = shown!.components.find((component) => component.classId === "2DBackgroundBlurComponent")!;
    const [width, height] = overlayTextSize(label.components[0]!.properties, label.components[0]!.classId, {});
    expect(layout.sizes.get(overlayLayoutKey(shown!.id, blur.id))).toEqual([expect.closeTo(width + 16), expect.closeTo(height + 12)]);
  });

  it("shows every Visibility in FT_HUD: a Hidden element keeps its place, a Collapsed one frees it, a Not Hit-Testable one draws", async () => {
    const layer = (await sceneDocuments()).find((document): document is SerializedSceneLayer => !("viewportMode" in document) && document.name === "FT_HUD")!;
    const byId = new Map(layer.actors.map((actor) => [actor.id, actor]));
    const placed = (state: string) => layer.actors.filter((actor) => actor.visibility === state && overlaySlotParent(actor, (id) => byId.get(id)));
    for (const state of ["hidden", "collapsed", "hitTestInvisible"]) expect(placed(state).length).toBeGreaterThan(0);
    const layout = resolveOverlayLayout(layer.actors);
    const hidden = placed("hidden")[0]!, collapsed = placed("collapsed")[0]!, ghost = placed("hitTestInvisible")[0]!;
    expect(layout.entries.get(hidden.id)).toMatchObject({ drawn: false, hitTestable: false });
    expect(layout.sizes.get(hidden.id)![0]).toBeGreaterThan(0);
    expect(layout.entries.get(collapsed.id)).toMatchObject({ drawn: false });
    expect(layout.entries.get(ghost.id)).toMatchObject({ interactive: true, hitTestable: false });
    expect(layout.entries.get(ghost.id)!.drawn).toBeUndefined();
  });

  it("shows a 2D Button with a User Interface Material per state hugging its label, and a disabled twin", async () => {
    const layer = (await sceneDocuments()).find((document): document is SerializedSceneLayer => !("viewportMode" in document) && document.name === "FT_HUD")!;
    const buttons = layer.actors.flatMap((actor) => actor.components.filter((component) => component.classId === "2DButtonComponent").map((button) => ({ actor, button })));
    const stated = buttons.filter(({ button }) => OVERLAY_BUTTON_STATES.every((state) => typeof button.properties[OVERLAY_BUTTON_MATERIAL_KEYS[state]] === "string"));
    expect(stated.some(({ button }) => button.properties.enabled !== false)).toBe(true);
    const disabled = stated.find(({ button }) => button.properties.enabled === false)!;
    expect(disabled).toBeDefined();
    // What it holds is off with it, also on child actors: a Checkbox that is on, which has a disabled look.
    const off = overlayTurnedOff(layer.actors);
    expect(layer.actors.flatMap((actor) => actor.components.filter((component) => off.get(actor.id)?.has(component.id) && component.classId === "2DCheckboxComponent" && component.properties.enabled !== false))
      .map((component) => component.properties.disabledMaterialGuid)).toEqual([disabled.button.properties.disabledMaterialGuid]);
    // Every state's Material is a distinct User Interface Material Instance.
    const live = stated.find(({ button }) => button.properties.enabled !== false)!;
    const guids = OVERLAY_BUTTON_STATES.map((state) => live.button.properties[OVERLAY_BUTTON_MATERIAL_KEYS[state]] as string);
    expect(new Set(guids).size).toBe(5);
    for (const guid of guids) expect(reopened.registry!.list().find((asset) => asset.header.guid === guid)?.header.type).toBe("MaterialInstance");
    // Placed in a content row, it is its label plus its Padding, and the disabled one keeps its place.
    const layout = resolveOverlayLayout(layer.actors, {});
    const label = layer.actors.find((child) => child.parentId === live.actor.id)!;
    const [width] = overlayTextSize(label.components[0]!.properties, label.components[0]!.classId, {});
    expect(layout.sizes.get(overlayLayoutKey(live.actor.id, live.button.id))![0]).toBeCloseTo(width + 16);
    expect(layout.sizes.get(overlayLayoutKey(disabled.actor.id, disabled.button.id))![0]).toBeGreaterThan(0);
  });

  it("draws a 2D Text in a built-in Font from read-only Engine Content, which the project holds no copy of", async () => {
    const texts = (await sceneDocuments()).flatMap((scene) => scene.actors.flatMap((actor) => actor.components))
      .filter((component) => component.classId === "2DTextComponent" || component.classId === "2DRichTextComponent");
    const builtIn = texts.filter((component) => ENGINE_BUILT_IN_ASSET_GUIDS.has(String(component.properties.fontAssetGuid ?? "")));
    expect(builtIn.length).toBeGreaterThan(0);
    for (const component of builtIn) {
      const font = reopened.registry!.getByGuid(String(component.properties.fontAssetGuid))!;
      expect(font.header.type).toBe("Font");
      expect(reopened.registry!.getRoot(font.rootId)?.readOnly).toBe(true);
    }
    expect(await storage.exists("plugins/engine-content")).toBe(false);
  });

  it("draws 2D Text as MSDF from its Font's attached atlas beside Bitmap twins in every style, and from the Default Font's", async () => {
    const texts = (await sceneDocuments()).flatMap((scene) => scene.actors.flatMap((actor) => actor.components))
      .filter((component) => component.classId === "2DTextComponent");
    const msdf = texts.filter((component) => component.properties.renderer === "msdf");
    const style = (component: SerializedComponent) => ({
      bold: component.properties.bold === true, italic: component.properties.italic === true, outline: Number(component.properties.outline ?? 0) > 0,
    });
    // Plain, bold, italic and outlined MSDF text, and one with no Font of its own.
    expect(new Set(msdf.map((component) => JSON.stringify(style(component)))).size).toBe(4);
    const defaultFont = msdf.filter((component) => !component.properties.fontAssetGuid);
    expect(defaultFont).toHaveLength(1);
    expect(document.settings.fonts.defaultFontGuid).toBeTruthy();
    for (const component of msdf) {
      const guid = String(component.properties.fontAssetGuid || document.settings.fonts.defaultFontGuid);
      const font = reopened.registry!.getByGuid(guid)!;
      expect(normalizeFontPayload(font.header.payload, font.header.name).representations).toMatchObject({ source: true, msdf: true });
      // The atlas holds the text's glyphs, and its page is a PNG.
      const atlas = parseText2DMsdfAtlas(await reopened.registry!.readChunk(guid, FONT_MSDF_CHUNK_ID))!;
      for (const ch of String(component.properties.text).replace(/\s/g, "")) expect(atlas.chars.get(ch.codePointAt(0)!)?.width).toBeGreaterThan(0);
      expect([...(await reopened.registry!.readChunk(guid, FONT_MSDF_PNG_CHUNK_ID)).subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
      // A Font's MSDF text has a Bitmap twin: the same Font and style, "Bitmap" for "MSDF".
      if (!component.properties.fontAssetGuid) continue;
      expect(texts.some((other) => other.properties.renderer !== "msdf" && other.properties.fontAssetGuid === guid &&
        other.properties.text === String(component.properties.text).replace("MSDF", "Bitmap") &&
        JSON.stringify(style(other)) === JSON.stringify(style(component)))).toBe(true);
    }
  });

  it("lays slotted children out by every slot kind: alignments, Fill, weighted stack Fill, Size to Content and size limits", async () => {
    const layers = (await sceneDocuments()).filter((document): document is SerializedSceneLayer => !("viewportMode" in document));
    const shown = { padded: false, fill: false, aligned: false, nested: false, weighted: false, sizedToContent: false, revealed: false, limited: false };
    for (const layer of layers) {
      const byId = new Map(layer.actors.map((actor) => [actor.id, actor]));
      for (const actor of layer.actors) {
        if (overlayActorElementSizesToContent(actor) && !overlaySlotParent(actor, (id) => byId.get(id))) shown.sizedToContent = true;
        if (actor.components.some((component) => component.properties.appearSizeToRevealed === true)) shown.revealed = true;
        const parent = overlaySlotParent(actor, (id) => byId.get(id));
        if (!parent) continue;
        const { horizontalAlignment, verticalAlignment, paddingRight, paddingBottom, size, fillWeight } = resolvedOverlayActorSlot(actor, parent);
        const container = overlayActorElementPadding(parent);
        if ((container.left || container.top) && !parent.components.some((component) => isOverlaySlotBoxClass(component.classId))) shown.padded = true;
        if (horizontalAlignment === "fill" || verticalAlignment === "fill") shown.fill = true;
        if (horizontalAlignment === "right" && verticalAlignment === "bottom" && paddingRight > 0 && paddingBottom > 0) shown.aligned = true;
        if (overlaySlotParent(parent, (id) => byId.get(id))) shown.nested = true;
        if (size === "fill" && fillWeight !== 1) shown.weighted = true;
        if (actor.layoutSize) shown.limited = true;
      }
    }
    expect(shown).toEqual({ padded: true, fill: true, aligned: true, nested: true, weighted: true, sizedToContent: true, revealed: true, limited: true });
  });

  it("lays out the Size Box, Scale Box, Wrap Box, Uniform Grid and Grid Panel showcase", async () => {
    const layer = (await sceneDocuments()).find((document): document is SerializedSceneLayer => !("viewportMode" in document) && document.name === "FT_HUD")!;
    const layout = resolveOverlayLayout(layer.actors, {});
    const rect = (actorId: string, componentId: string) => layout.entries.get(overlayLayoutKey(actorId, componentId))!.rect;
    // The Size Box caps its caption at its Max Desired Width, and the caption wraps inside it.
    expect(rect("ft-ui-size-box", "ft-ui-size-box-box").width).toBeCloseTo(180);
    expect(rect("ft-ui-size-box", "ft-ui-size-box-text").height).toBeGreaterThan(20);
    // The Scale Box fits its texture at scale 1.6 into its 90-pixel height.
    expect(rect("ft-ui-scale-box", "ft-ui-scale-box-image").height).toBeCloseTo(90);
    // The Wrap Box breaks its chips onto more than one line, and its last chip fills what its line leaves.
    const chips = [0, 1, 2, 3, 4, 5].map((index) => rect("ft-ui-wrap-box", `ft-ui-wrap-box-chip-${index}`));
    expect(new Set(chips.map((chip) => chip.y.toFixed(3))).size).toBeGreaterThan(1);
    expect(chips[5]!.width).toBeGreaterThan(45);
    // The Uniform Grid's cells are equal.
    const cells = [0, 1, 2, 3, 4, 5].map((index) => rect("ft-ui-uniform-grid", `ft-ui-uniform-grid-cell-${index}`));
    for (const cell of cells) expect([cell.width, cell.height]).toEqual([expect.closeTo(cells[0]!.width), expect.closeTo(cells[0]!.height)]);
    // The Grid Panel's header spans both columns; the Fill value column takes what the Auto label column leaves.
    const header = rect("ft-ui-grid-panel", "ft-ui-grid-panel-header-fill"), value = rect("ft-ui-grid-panel", "ft-ui-grid-panel-name-value");
    expect(header.width).toBeCloseTo(200 - 8);
    // Rects are centred: the value's right edge meets the header's.
    expect(value.x + value.width / 2).toBeCloseTo(header.x + header.width / 2);
    expect(value.width).toBeLessThan(header.width);
    expect(value.width).toBeGreaterThan(header.width / 2);
  });

  it("anchors FT_HUD's corner pieces and stretches its title bar across a wider screen", async () => {
    const layer = (await sceneDocuments()).find((document): document is SerializedSceneLayer => !("viewportMode" in document) && document.name === "FT_HUD")!;
    const anchored = layer.actors.filter((actor) => !actor.parentId && actor.canvasSlot);
    const stretches = (actor: SerializedActor) => actor.canvasSlot!.anchorMaxX! > actor.canvasSlot!.anchorMinX!;
    expect(anchored.some((actor) => !stretches(actor))).toBe(true);
    const bar = anchored.find(stretches)!;
    expect(bar).toBeDefined();
    // At 21:9 the 1920-pixel canvas widens to 2520: the bar grows by the 600 pixels and the joystick follows the left edge.
    const design = { width: 1920, height: 1080, center: [0, 0] as const };
    const layout = resolveOverlayLayout(layer.actors, { canvas: { design, view: { width: 2520, height: 1080, center: [0, 0] } } });
    const designed = resolveOverlayLayout(layer.actors, {});
    expect(layout.entries.get(bar.id)!.rect.width).toBeCloseTo(designed.entries.get(bar.id)!.rect.width + 600);
    expect(layout.entries.get("ft-ui-joystick")!.rect.x).toBeCloseTo(designed.entries.get("ft-ui-joystick")!.rect.x - 300);
    // At 16:10 it grows by 120 pixels in height: the title and the rich text under it rise with the bar.
    const tall = resolveOverlayLayout(layer.actors, { canvas: { design, view: { width: 1920, height: 1200, center: [0, 0] } } });
    const rise = (id: string) => tall.entries.get(id)!.rect.y - designed.entries.get(id)!.rect.y;
    expect(rise(bar.id)).not.toBe(0);
    for (const id of ["ft-ui-title", "ft-ui-rich-text"]) expect(rise(id)).toBeCloseTo(rise(bar.id));
  });

  it("routes each Named Slot card's own content into its 2D Named Slot, under the Class's header", async () => {
    const layer = (await sceneDocuments()).find((document): document is SerializedSceneLayer => !("viewportMode" in document) && document.name === "FT_HUD")!;
    const layout = resolveOverlayLayout(layer.actors, {});
    const entry = (actorId: string, componentId?: string) => layout.entries.get(componentId ? overlayLayoutKey(actorId, componentId) : actorId)!.rect;
    const cards = [["ft-ui-slot-card-text", "ft-ui-slot-card-text-label"], ["ft-ui-slot-card-swatches", "ft-ui-slot-card-swatches-row"]] as const;
    for (const [card, child] of cards) {
      expect(layer.actors.find((actor) => actor.id === child)?.layoutSlot?.slotName).toBe("Content");
      const slot = entry(card, `${card}-content`), held = entry(child), header = entry(card, `${card}-header`);
      // The slot hugs its content, which sits in it below the header.
      expect([held.x, held.y, held.width, held.height]).toEqual([expect.closeTo(slot.x), expect.closeTo(slot.y), expect.closeTo(slot.width), expect.closeTo(slot.height)]);
      expect(slot.width).toBeGreaterThan(0);
      expect(held.y).toBeLessThan(header.y);
    }
  });

  it("clips a Clip panel's overflowing title beside an Allow Overflow twin, and an Inherit container inside a Clip one", async () => {
    const layers = (await sceneDocuments()).filter((document): document is SerializedSceneLayer => !("viewportMode" in document));
    const shown = { clipped: false, overflowing: false, inherited: false };
    for (const layer of layers) {
      const byId = new Map(layer.actors.map((actor) => [actor.id, actor]));
      const layout = resolveOverlayLayout(layer.actors, {});
      for (const actor of layer.actors) {
        const parent = overlaySlotParent(actor, (id) => byId.get(id));
        const holder = parent ? layout.entries.get(parent.id) : undefined;
        if (!parent || !holder) continue;
        for (const component of actor.components.filter((entry) => entry.classId === "2DTextComponent")) {
          const drawn = layout.entries.get(overlayLayoutKey(actor.id, component.id));
          if (!drawn || drawn.rect.width <= holder.rect.width) continue;
          if (holder.clipping === "clip" && drawn.clip && drawn.clip.width <= holder.rect.width + 1e-6) shown.clipped = true;
          if (holder.clipping === "overflow" && !drawn.clip) shown.overflowing = true;
        }
        if (overlayContainerClipping(normalizeOverlayLayoutContainer(actor.layoutContainer)) === "inherit" && layout.entries.get(actor.id)?.clipping === "clip" &&
          normalizeOverlayLayoutContainer(parent.layoutContainer)?.clipping === "clip") shown.inherited = true;
      }
    }
    expect(shown).toEqual({ clipped: true, overflowing: true, inherited: true });
  });

  it("draws an actor's Render Transform over its child, a component's own, a layout box's over what it places, and tweens one from a Class", async () => {
    const layers = (await sceneDocuments()).filter((document): document is SerializedSceneLayer => !("viewportMode" in document));
    const shown = { carried: false, component: false, box: false, tweened: false };
    for (const layer of layers) {
      for (const actor of layer.actors) {
        if (actor.renderTransform && !isIdentityRenderTransform(actor.renderTransform) &&
          layer.actors.some((child) => child.parentId === actor.id)) shown.carried = true;
        if (actor.components.some((component) => !isIdentityRenderTransform(componentRenderTransformOf(component)))) shown.component = true;
        const box = overlayActorRootBox(actor);
        if (box && !isIdentityRenderTransform(componentRenderTransformOf(box)) && layer.actors.some((child) => child.parentId === actor.id)) shown.box = true;
      }
    }
    for (const asset of reopened.registry!.list().filter((entry) => entry.header.type === "Class")) {
      const graph = (await reopened.loadDocument("graph", asset.path)) as SerializedGraph;
      if (graph.nodes.some((node) => node.type.startsWith("tween.renderTransform")) &&
        graph.nodes.some((node) => node.type === "scene-layer.getRenderTransform")) shown.tweened = true;
    }
    expect(shown).toEqual({ carried: true, component: true, box: true, tweened: true });
  });

  it("opens every scene without rewriting its Class and Prefab instances", async () => {
    const documents = new DocumentService();
    const editing = new DocumentEditingService({
      documents,
      editSession: new EditSession({ maxBytes: DEFAULT_EDIT_BYTE_BUDGET }),
      project: reopened,
      sourceControl: new SourceControlService(),
      journal: new JournalBuffer(async () => {}),
      derivedStorage: () => Promise.reject(new Error("Recovery is not part of this test.")),
      bump: () => {},
      scheduleDebouncedSave: () => {},
      onHistoryCleared: () => {},
      stepLinkedDocument: () => {},
      registryTick: () => 0,
      isProjectDirty: () => false,
      onRecoveryResolved: () => {},
    });
    // A Scene or Scene Layer the open-time sync rewrites is dirty before the user touches it, and a
    // later Scene's open asks to Save or Discard a dirty Scene. Every Class here is closed, so sync reads its header rows; this
    // test cannot exercise the key-order-insensitive comparison, because bodies and headers are written
    // with sorted keys. document-editing-service.test.ts covers key order and a Class that is open
    // while its Scene opens.
    const dirtyOnOpen: string[] = [];
    for (const asset of reopened.registry!.list().filter((entry) => entry.header.type === "Scene" || entry.header.type === "SceneLayer")) {
      const id = await documents.openDocument(
        reopened,
        { kind: asset.header.type === "Scene" ? "scene" : "scene-layer", path: asset.path, label: asset.header.name },
        null,
        true,
      );
      await editing.syncPrefabInstances({ documentIds: [id] });
      if (documents.getDocument(id)!.dirty) dirtyOnOpen.push(asset.path);
    }
    expect(dirtyOnOpen).toEqual([]);
  });

  it("resolves every reference and decodes every document", async () => {
    const registry = reopened.registry!;
    for (const asset of registry.list()) {
      // Hard and soft references alike: a dangling soft reference fails only at runtime.
      for (const dependency of new Set([...asset.header.dependencies, ...registry.requiredDependenciesFor(asset.header.guid)])) {
        const target = registry.getByGuid(dependency);
        expect(target, `${asset.path} → ${dependency}`).toBeDefined();
        expect(target?.placeholder, `${asset.path} → ${dependency}`).toBeFalsy();
      }
      // A Code asset is its `.code.hasset` and the `.ts` source beside it.
      if (asset.header.type === "Code") expect(registry.isCodeSourceMissing(asset.path), asset.path).toBe(false);
      const kind = documentKindForAssetType(asset.header.type);
      if (!kind || kind === "trace") continue;
      await expect(reopened.loadDocument(kind, asset.path), asset.path).resolves.toBeTruthy();
    }
  });

  it("copies its folder into assets that name each other and no original, whatever form an id is stored in", async () => {
    // In a project of its own, away from the other checks.
    const files = new MemoryStorageAdapter("documents");
    await files.openDocumentsProject("FeatureTestCopies");
    const cloneFolder = async (folder: string): Promise<void> => {
      for (const entry of await storage.readdir(folder)) {
        const path = folder ? `${folder}/${entry.name}` : entry.name;
        if (!entry.isDir) { await files.writeBinary(path, await storage.readBinary(path)); continue; }
        await files.mkdir(path, true);
        await cloneFolder(path);
      }
    };
    await cloneFolder("");
    const service = new ProjectService(files, { encode: async () => ({ ktx2: new Uint8Array(), wallMs: 0 }) });
    await service.loadCurrentProject();
    const registry = service.registry!;
    const originals = registry.list().filter((asset) => asset.path.startsWith("assets/FeatureTest/"));
    expect(await registry.copyFolder("project", "FeatureTest", "")).toBe("FeatureTest_2");

    type Payload = { members?: Array<{ id?: string }>; fields?: Array<{ id?: string }> };
    const payloadOf = async (guid: string) => (await registry.readAssetDocument(guid)).payload as Payload;
    const memberIds = ({ members, fields }: Payload) => [...(members ?? []), ...(fields ?? [])].map((row) => row.id);
    // The ids only an original has: its own, and those of its members, which a copied Class or type renews.
    const taken = new Map<string, string>();
    const copies: Array<{ path: string; payload: Payload }> = [];
    for (const original of originals) {
      const path = original.path.replace("assets/FeatureTest/", "assets/FeatureTest_2/");
      // A copied Class's file is numbered, as Class ids are unique.
      const copy = registry.getByPath(path) ?? registry.getByPath(path.replace(/(\.\w+)?\.hasset$/, "_2$&"));
      expect(copy, path).toBeDefined();
      const payload = await payloadOf(copy!.header.guid);
      const renewed = memberIds(payload);
      taken.set(original.header.guid, original.path);
      memberIds(await payloadOf(original.header.guid)).forEach((id, index) => { if (id && id !== renewed[index]) taken.set(id, original.path); });
      copies.push({ path: copy!.path, payload });
    }
    expect(copies.length).toBeGreaterThan(300);

    const left: string[] = [];
    const check = (text: string, where: string) => {
      // An edge's own id names nothing, nor does a Format Text input, which goes by its argument's name.
      if (/^(e|arg):/.test(text)) return;
      // Prose can hold any word a member is named by, but never a whole guid.
      const words = text.length > 20_000 ? [] : text.split(/[^\w-]+/);
      for (const word of words) if (taken.has(word) && (!/\s/.test(text) || word.length === 36)) left.push(`${where} = ${text.slice(0, 80)} (${taken.get(word)})`);
    };
    const walk = (value: unknown, where: string): void => {
      if (typeof value === "string") check(value, where);
      else if (Array.isArray(value)) { if (typeof value[0] !== "number") value.forEach((entry) => walk(entry, `${where}[]`)); }
      else if (value && typeof value === "object") {
        // A Save Field node names a field of the project's Save Game, which stays the original.
        if (String((value as { type?: unknown }).type).startsWith("saveGame.")) return;
        for (const [key, entry] of Object.entries(value)) { check(key, `${where}.`); if (key !== "name") walk(entry, `${where}.${key}`); }
      }
    };
    for (const { path, payload } of copies) walk(payload, path);
    expect(left).toEqual([]);
  }, 60_000);

  it("lays every logic graph out with no node drawn over another", async () => {
    // A node's drawn box, as the canvas measures it: at least 320 wide, 52 plus 44 per pin row tall (inputs and
    // outputs share rows; header pins sit in the title; a row with a tall value field is taller still). A compact
    // variable getter is 168 by 56.
    const box = (node: SerializedGraph["nodes"][number]) => {
      if (node.data.__nodeType === "variables.get" || node.type === "variables.get") return { x: node.position.x, y: node.position.y, width: 168, height: 56 };
      const pins = Array.isArray(node.data.__pins) ? node.data.__pins as Array<{ direction?: string; placement?: string }> : [];
      const side = (direction: "in" | "out") => pins.filter((pin) => pin.placement !== "header" && (pin.direction === "out") === (direction === "out")).length;
      return { x: node.position.x, y: node.position.y, width: 320, height: 52 + 44 * Math.max(side("in"), side("out")) };
    };
    const overlaps: string[] = [];
    const check = (where: string, graph: Pick<SerializedGraph, "nodes" | "edges" | "members">) => {
      const nodes = hydrateSerializedGraphForEditor({ nodes: graph.nodes, edges: graph.edges, members: graph.members })
        .nodes.filter((node) => node.data.__reroute !== true);
      const boxes = nodes.map((node) => ({ id: `${node.id}[${String(node.data.__nodeType ?? node.type)}@${node.position.x},${node.position.y}]`, ...box(node) }));
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]!;
          const b = boxes[j]!;
          if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) overlaps.push(`${where}: ${a.id} / ${b.id}`);
        }
      }
    };
    for (const asset of reopened.registry!.list()) {
      if (asset.header.type === "Class") {
        const graph = (await reopened.loadDocument("graph", asset.path)) as SerializedGraph;
        check(asset.header.name, graph);
        for (const [id, fn] of Object.entries(graph.functionGraphs ?? {})) check(`${asset.header.name} › ${graph.members?.find((member) => member.id === id)?.name ?? id}`, { ...fn, members: graph.members });
      } else if (asset.header.type === "Scene" || asset.header.type === "SceneLayer") {
        const scene = (await reopened.loadDocument(asset.header.type === "Scene" ? "scene" : "scene-layer", asset.path)) as SerializedScene;
        if (scene.script) check(asset.header.name, scene.script);
      }
    }
    expect(overlaps).toEqual([]);
  });

  it("passes Play validation and compiles every graph", async () => {
    const playContent = createPlayContentService({
      documents: new DocumentService(),
      project: reopened,
      readAssetChunk: (path, chunk) => reopened.readAssetChunk(path, chunk),
      projectDocument: () => document,
      onGameScriptsCompiled: () => {},
    });
    const { bundles, diagnostics } = await playContent.compileGameScripts(undefined, undefined, undefined, { checkAnimGraphs: true });
    expect(diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    // Nor a wire to a missing pin, or an input reading a node that never runs, even where those are warnings.
    expect(diagnostics.filter((diagnostic) => ["ref.missing_pin", "pin.unexecuted_source"].includes(diagnostic.code))).toEqual([]);
    // Play's content checks pass on every Scene, Scene Layer, Timeline Clip and raw document, warnings included: no
    // dangling Enum value, Timeline track that cannot animate or stored value whose variable is gone.
    const registry = reopened.registry!;
    const contentDocuments = await Promise.all(registry.list().filter((asset) => CONTENT_DIAGNOSTIC_TYPES.has(asset.header.type)).map(async (asset) => ({
      guid: asset.header.guid, type: asset.header.type, name: asset.header.name, path: asset.path,
      payload: (await registry.readAssetDocument(asset.header.guid)).payload as Record<string, unknown>,
    })));
    expect(contentDocuments.length).toBeGreaterThan(0);
    expect((await playContent.checkPlayContent(contentDocuments, registryRuntimeValueContext(registry.list()))).map((entry) => `${entry.assetGuid}: ${entry.code} ${entry.message}`)).toEqual([]);
    // The check Compile and the graph editors share finds no error in any Class either: it builds its own catalogs.
    const classes = await Promise.all(registry.list().filter((asset) => asset.header.type === "Class" && asset.path.startsWith("assets/")).map(async (asset): Promise<OpenDocument> => {
      const ref = { kind: "graph" as const, path: asset.path, label: asset.header.name };
      return { id: documentId(ref), ref, content: await reopened.loadDocument("graph", asset.path) as OpenDocument["content"], layout: null, dirty: false };
    }));
    const classChecks = await openGraphDiagnostics(classes, { open: [], project: reopened, projectDocument: document });
    expect(classChecks.length).toBeGreaterThan(0);
    expect(classChecks.flatMap((check) => check.rows).filter((row) => row.severity === "error").map((row) => `${row.assetGuid}: ${row.code} ${row.message}`)).toEqual([]);
    // Play loads each generated module the same way; a codegen collision only surfaces here.
    const loadErrors: string[] = [];
    for (const bundle of bundles) {
      await loadCompiledModule(bundle, bundle.classId).catch((error: unknown) => {
        loadErrors.push(`${bundle.classId}: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
    expect(loadErrors).toEqual([]);
    // Event Physics Tick stays opt-in: only the spring and the Code component (its physicsTick) implement it, and the
    // Delta Seconds meters tick per frame.
    const events = (name: string) => {
      const asset = reopened.registry!.list().find((entry) => entry.header.type === "Class" && entry.header.name === name);
      expect(asset, name).toBeDefined();
      const bundle = bundles.find((entry) => entry.classId === classIdFromClassAsset(asset!));
      expect(bundle, name).toBeDefined();
      return bundle!.entryPoints.map((point) => point.event).filter((event) => event !== undefined).sort();
    };
    expect(events("FT_PhysSpring")).toEqual(["onBeginPlay", "onPhysicsTick", "onTick"]);
    expect(events("FT_PhysTickMeter")).toEqual(["onTick"]);
    expect(events("FT_UIFrameMeter")).toEqual(["onTick"]);
    const spring = reopened.registry!.list().find((entry) => entry.header.type === "Class" && entry.header.name === "FT_PhysSpring")!;
    expect(bundles.filter((bundle) => bundle.entryPoints.some((point) => point.event === "onPhysicsTick")).map((bundle) => bundle.classId))
      .toEqual([classIdFromClassAsset(spring), FEATURE_TEST_CODE_CLASSES.spin]);
    // A graph Class overriding a Code class's method compiles its override under the method's export, which the Code's
    // own `this.knock()` runs (Code does not play here: `code-compiler.test.ts` runs it).
    const knocker = reopened.registry!.list().find((entry) => entry.header.type === "Class" && entry.header.name === FEATURE_TEST_CODE_CLASSES.knocker)!;
    const knockerBundle = bundles.find((bundle) => bundle.classId === classIdFromClassAsset(knocker));
    expect(knockerBundle?.parentClassId).toBe(FEATURE_TEST_CODE_CLASSES.knock);
    expect(knockerBundle?.entryPoints.filter((point) => point.event === undefined).map((point) => point.name)).toEqual(["Knock"]);
  }, 60_000);

  it("stores every placed Class variable's value by its member id, never among the engine's properties", async () => {
    const registry = reopened.registry!, context = registryRuntimeValueContext(registry.list()), misplaced: string[] = [];
    let placed = 0;
    for (const asset of registry.list().filter((entry) => ["Scene", "SceneLayer", "Class"].includes(entry.header.type))) {
      const visit = (value: unknown): void => {
        if (!value || typeof value !== "object") return;
        const { classId, properties, defaults, variables } = value as { classId?: unknown; properties?: Record<string, unknown>; defaults?: object; variables?: object };
        if (typeof classId === "string" && !Array.isArray(value)) {
          // A Code Component's variables are those of the Code class it names.
          const code = typeof properties?.codeGuid === "string" ? registry.getByGuid(properties.codeGuid) : undefined;
          const names = new Set(context.classVariables(code ? classIdFromClassAsset(code) : classId).map((variable) => variable.name));
          for (const key of Object.keys({ ...properties, ...defaults })) if (names.has(key)) misplaced.push(`${asset.path}: ${classId} ${key}`);
          if (!Array.isArray(variables)) placed += Object.keys(variables ?? {}).length;
        }
        Object.values(value).forEach(visit);
      };
      visit((await registry.readAssetDocument(asset.header.guid)).payload);
    }
    expect(misplaced).toEqual([]);
    expect(placed).toBeGreaterThan(0);
  });

  it("wires every script graph to nodes and pins that exist", async () => {
    // A wire naming a pin its node lacks is dropped when the graph loads, so the code after it never runs and no
    // diagnostic says so; a node type nothing registers compiles to nothing.
    const registry = defaultNodeRegistry();
    const problems: string[] = [];
    const check = (owner: string, graph: SerializedGraph, slice: Pick<SerializedGraph, "nodes" | "edges">, classId?: string, functionId?: string) => {
      for (const node of slice.nodes) if (!registry.get(node.type)) problems.push(`${owner}: node ${node.id} has the unknown type ${node.type}`);
      const hydrated = hydrateSerializedGraphForEditor({ ...graph, nodes: slice.nodes, edges: slice.edges },
        undefined, { classId, functionId, functionGraphs: graph.functionGraphs });
      // A node with exec inputs runs only when a wire reaches one (a Call left without Pure gets exec pins).
      for (const node of hydrated.nodes) {
        if (node.data.enabledState === "disabled") continue;
        const pins = Array.isArray(node.data.__pins) ? node.data.__pins as Array<{ id: string; kind?: string; direction?: string }> : [];
        const execInputs = pins.filter((pin) => pin.kind === "exec" && pin.direction === "in").map((pin) => pin.id);
        if (execInputs.length > 0 && !hydrated.edges.some((edge) => edge.target === node.id && execInputs.includes(edge.targetHandle ?? ""))) {
          problems.push(`${owner}: nothing runs ${node.type} ${node.id}`);
        }
      }
      const kept = new Set(hydrated.edges.map((edge) => edge.id));
      for (const edge of slice.edges) {
        if (!kept.has(edge.id)) problems.push(`${owner}: ${edge.source}.${edge.sourceHandle} -> ${edge.target}.${edge.targetHandle}`);
      }
    };
    for (const asset of reopened.registry!.list()) {
      if (asset.header.type !== "Class") continue;
      const graph = (await reopened.loadDocument("graph", asset.path)) as SerializedGraph;
      const classId = classIdFromClassAsset(asset);
      check(asset.path, graph, graph, classId);
      for (const [functionId, slice] of Object.entries(graph.functionGraphs ?? {})) check(`${asset.path} ${functionId}`, graph, slice, classId, functionId);
    }
    for (const scene of await sceneDocuments()) if (scene.script) check(scene.name, scene.script, scene.script);
    expect(problems).toEqual([]);
  });

  it("runs the registered Editor Utility Object, which counts each scene save once", async () => {
    const playContent = createPlayContentService({
      documents: new DocumentService(),
      project: reopened,
      readAssetChunk: (path, chunk) => reopened.readAssetChunk(path, chunk),
      projectDocument: () => document,
      onGameScriptsCompiled: () => {},
    });
    // As the editor's utility host starts them: the registered utilities' scripts, one object each, its events on it.
    const { scripts, failures } = await playContent.compileEditorUtilityScripts({ check: true });
    expect([...failures]).toEqual([]);
    const classes = new ClassRegistry();
    const logs: string[] = [];
    const host = new ScriptHost({
      classRegistry: classes,
      log: (_severity, _category, message) => logs.push(message),
      print: (message) => logs.push(message),
      destroyActor: () => {},
      executeConsoleCommand: () => ({ success: false, output: "" }),
      delay: async () => {},
      reportError: (error) => { throw error; },
    });
    for (const script of scripts) await host.load(script);
    const objects = createEditorUtilityObjects(classes, scripts, document.settings.editorUtilityObjects);
    for (const event of [EDITOR_UTILITY_EVENTS.startup, EDITOR_UTILITY_EVENTS.sceneSaved, EDITOR_UTILITY_EVENTS.sceneSaved]) {
      fireEditorUtilityEvent(host, objects, event);
    }
    expect(logs).toEqual([
      "FeatureTest editor utility started",
      "FeatureTest scene saved 1 times this session",
      "FeatureTest scene saved 2 times this session",
    ]);
  });

  it("places the frame and physics tick showcase beside a plain stack, and the frame meter in FT_HUD", async () => {
    const documents = await sceneDocuments();
    const classIdOf = (name: string) =>
      classIdFromClassAsset(reopened.registry!.list().find((entry) => entry.header.type === "Class" && entry.header.name === name)!);
    const placed = (classId: string) => documents.flatMap((scene) => scene.actors.filter((actor) => actor.classId === classId)
      .map(() => scene.name));
    expect(placed(classIdOf("FT_PhysSpring"))).toEqual(["main"]);
    expect(placed(classIdOf("FT_PhysTickMeter"))).toEqual(["main"]);
    expect(placed(classIdOf("FT_UIFrameMeter"))).toEqual(["FT_HUD"]);
    const main = documents.find((scene) => scene.name === "main")!;
    // The plain bodies beside the spring are dynamic and run no script.
    const stack = main.actors.filter((actor) => actor.id.startsWith("ft-phys-tick-box-"));
    expect(stack).toHaveLength(3);
    for (const box of stack) {
      expect(box.classId).toBe("Actor");
      expect(box.components.find((component) => component.classId === "RigidBodyComponent")?.properties.motionType).toBe("dynamic");
    }
  });

  it("loads every graph compiled with a Simulation's execution probes", async () => {
    const playContent = createPlayContentService({
      documents: new DocumentService(),
      project: reopened,
      readAssetChunk: (path, chunk) => reopened.readAssetChunk(path, chunk),
      projectDocument: () => document,
      onGameScriptsCompiled: () => {},
    });
    const { bundles } = await playContent.compileGameScripts(undefined, undefined, undefined, { traceExecution: true });
    expect(bundles.some((bundle) => bundle.source.includes("__dbg"))).toBe(true);
    // The starter's Animation Graphs are probed too, their Animation Object graph under its own id.
    expect(bundles.some((bundle) => bundle.classId.startsWith("AnimGraph:") && bundle.source.includes('"animation-object")'))).toBe(true);
    const loadErrors: string[] = [];
    for (const bundle of bundles) {
      await loadCompiledModule(bundle, bundle.classId).catch((error: unknown) => {
        loadErrors.push(`${bundle.classId}: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
    expect(loadErrors).toEqual([]);
  });

  it("compiles every Material and validates every Particle and Animation Graph", async () => {
    const registry = reopened.registry!;
    const assets = registry.list();
    const ofType = (type: string) => assets.filter((asset) => asset.header.type === type);
    const functions: Record<string, MaterialFunctionDocument> = {};
    for (const asset of ofType("MaterialFunction")) {
      functions[asset.header.guid] = normalizeMaterialFunctionDocument(
        await reopened.loadDocument("material-function", asset.path),
      );
    }
    const materials = new Map<string, MaterialDocument>();
    for (const asset of ofType("Material")) {
      materials.set(asset.header.guid, normalizeMaterialDocument(await reopened.loadDocument("material", asset.path)));
    }
    const instances = new Map();
    for (const asset of ofType("MaterialInstance")) {
      instances.set(
        asset.header.guid,
        normalizeMaterialInstanceDocument(await reopened.loadDocument("material-instance", asset.path)),
      );
    }
    // Instances render as their root graph with replaced parameter values.
    for (const [guid, material] of materializeMaterialInstances(materials, instances)) materials.set(guid, material);
    // Same sampler rule as the Material editor (Textures and Render Target Textures).
    const textureExists = (guid: string) => {
      const header = registry.getByGuid(guid)?.header;
      return header ? isMaterialSamplerTextureAsset(header) : false;
    };
    const materialErrors = [...materials].flatMap(([guid, material]) => {
      const lowered = lowerMaterialDocument(material, { functions, textureExists });
      return lowered.ok
        ? []
        : [{ path: registry.getByGuid(guid)?.path, errors: lowered.diagnostics.filter((row) => row.severity === "error") }];
    });
    expect(materialErrors).toEqual([]);
    // No scaffold Material wires (or types a value into) an output input its Blend Mode or Shading Model ignores.
    const ignoredInputs = [...materials].flatMap(([guid, material]) =>
      validateMaterialDocument(material, { functions, textureExists })
        .filter((row) => row.code === "material.ignoredInput")
        .map((row) => `${registry.getByGuid(guid)?.path}: ${row.message}`));
    expect(ignoredInputs).toEqual([]);
    // Material Attributes: each of their nodes, on a Material in view whose function takes a surface and returns one.
    const attributes = [...materials].filter(([, material]) => usesMaterialAttributes(material)), used = attributes.flatMap(([, material]) => material.nodes);
    const called = used.flatMap(({ properties }) => typeof properties.functionGuid === "string" ? [functions[properties.functionGuid]!] : []);
    expect([...new Set([...used, ...called.flatMap(({ nodes }) => nodes)].map(({ type }) => type).filter((type) => type.startsWith("attributes.")))].sort())
      .toEqual(["attributes.blend", "attributes.break", "attributes.make", "attributes.set"]);
    expect(called.some(({ inputs, outputs }) => [inputs, outputs].every((pins) => pins.some(({ type }) => type === "attributes")))).toBe(true);
    const meshMaterials = new Set((await sceneDocuments()).flatMap(({ actors }) => actors).flatMap(({ components }) => components.map(({ properties }) => properties.materialGuid)));
    expect(attributes.some(([guid]) => meshMaterials.has(guid))).toBe(true);
    // Every Material domain is showcased, and the Decal domain in every Blend Mode, lit and unlit.
    expect([...new Set([...materials.values()].map((material) => material.domain))].sort())
      .toEqual(["decal", "landscape", "particle", "portal", "postProcess", "surface", "text", "ui"]);
    const decalMaterials = [...materials.values()].filter((material) => material.domain === "decal");
    expect([...new Set(decalMaterials.map((material) => material.blendMode))].sort())
      .toEqual(["additive", "masked", "multiply", "opaque", "translucent"]);
    expect([...new Set(decalMaterials.map((material) => material.shadingModel))].sort()).toEqual(["pbr", "unlit"]);

    for (const asset of ofType("ParticleGraph")) {
      const graph = normalizeParticleGraphDocument(await reopened.loadDocument("particle-graph", asset.path));
      expect(validateParticleGraphDocument(graph).filter((row) => row.severity === "error"), asset.path).toEqual([]);
    }
    const clipCatalog = animClipCatalogFromAssets(reopened.registry!.list());
    const blendSpacePlayers = new Set<string>();
    const poseNodeTypes = new Set<string>();
    const variableTypes = new Set<string>();
    const syncGroupMembers = new Map<string, number>();
    let aliasTransitions = 0;
    for (const [type, kind, dimension] of [
      ["AnimationGraph3D", "anim-graph-3d", "3d"],
      ["AnimationGraph2D", "anim-graph-2d", "2d"],
    ] as const) {
      for (const asset of ofType(type)) {
        const graph = (await reopened.loadDocument(kind, asset.path)) as unknown as AnimGraphDocument;
        expect(validateAnimGraph(graph, clipCatalog, { dimension }).filter((row) => row.severity === "error"), asset.path).toEqual([]);
        for (const variable of graph.variables) variableTypes.add(variable.typeId);
        const aliasIds = new Set((graph.stateMachine.aliases ?? []).map((alias) => alias.id));
        aliasTransitions += graph.stateMachine.transitions.filter((row) => aliasIds.has(row.fromStateId)).length;
        // Every Blend Space Player finds its samples in the catalog, as Play resolves them.
        for (const state of resolveAnimGraphClips(graph, clipCatalog).stateMachine.states) {
          for (const node of state.stateGraph.nodes) {
            poseNodeTypes.add(node.type);
            const group = typeof node.data.syncGroup === "string" ? node.data.syncGroup : "";
            if (group) syncGroupMembers.set(`${asset.path}:${group}`, (syncGroupMembers.get(`${asset.path}:${group}`) ?? 0) + 1);
            if (!isBlendSpacePlayerType(node.type)) continue;
            blendSpacePlayers.add(node.type);
            expect(blendSpaceNodeData(node).samples.length, `${asset.path} ${state.name}`).toBeGreaterThan(1);
          }
        }
      }
    }
    // Both the 3D and the 2D Blend Space Player are showcased.
    expect([...blendSpacePlayers].sort()).toEqual(["anim.frame.spriteBlendSpacePlayer", "anim.pose.blendSpacePlayer"]);
    // A Sync Group is showcased: one graph has at least two players in the same group.
    expect(Math.max(0, ...syncGroupMembers.values())).toBeGreaterThan(1);
    // A State Alias with a transition is showcased.
    expect(aliasTransitions).toBeGreaterThan(0);
    // An additive Animation is showcased (Apply Additive adds it), and one with root motion.
    expect(clipCatalog.some((entry) => entry.type === "Animation" && entry.additive)).toBe(true);
    const rootMotionClip = clipCatalog.find((entry) => entry.type === "Animation" && entry.rootMotion);
    expect(rootMotionClip?.rootMotion?.bone).toBe("hips");
    // Its track lives in its document; scanned Animation headers name only the bone.
    const rootMotionDocument = await reopened.loadDocument("animation", reopened.registry!.getByGuid(rootMotionClip!.guid)!.path);
    expect(normalizeAnimationPayload(rootMotionDocument).rootMotion?.track.x.length).toBeGreaterThan(1);
    expect(ofType("Animation").filter((asset) => "rootMotion" in asset.header.payload).map((asset) => asset.path)).toEqual([]);
    // Per-bone layering, cached poses, additive poses and a skeletal control are showcased.
    expect([...poseNodeTypes]).toEqual(expect.arrayContaining([
      "anim.pose.layeredBlendPerBone",
      "anim.pose.saveCachedPose",
      "anim.pose.useCachedPose",
      "anim.control.transformBone",
      "anim.control.lookAt",
      "anim.control.twoBoneIk",
      "anim.control.springBones",
      "anim.control.footPlacement",
      "anim.pose.applyAdditive",
      "anim.pose.slot",
      "anim.frame.slot",
    ]));
    // Vector and Rotator graph variables drive the skeletal controls' targets.
    expect([...variableTypes]).toEqual(expect.arrayContaining(["vec3", "rotator", "enum"]));
  });

  it("authors the Physics Rate, step budget, frame cap and collection interval Play runs it with", () => {
    expect(document.settings.physics).toMatchObject({
      physicsRate: FEATURE_TEST_PHYSICS_RATE, maxPhysicsStepsPerFrame: FEATURE_TEST_MAX_PHYSICS_STEPS_PER_FRAME,
    });
    // Play follows the display; the Feature Test Check sets its own cap for measurements.
    expect(document.settings.playFrameCap).toBe(PLAY_FRAME_CAP_AUTOMATIC);
    expect(document.settings.garbageCollectionIntervalSeconds).toBe(0.5);
  });

  it("authors a color palette with stable ids for pickers and Palette Color values", () => {
    // The Scripting module appends its own palette for the Palette Color probe.
    expect(document.settings.colorPalettes[0]).toEqual(FEATURE_TEST_COLOR_PALETTE);
    expect(document.settings.colorPalettes.map((palette) => palette.name)).toEqual(["FT_Palette", "FT_ScriptPalette"]);
    // Pickers show opaque and translucent swatches.
    expect(FEATURE_TEST_COLOR_PALETTE.swatches.some((swatch) => swatch.color[3] < 1)).toBe(true);
  });

  it("authors its own packaged Scalability, so its packages start alike whichever device makes them", () => {
    expect(document.settings.exportScalability).toEqual(FEATURE_TEST_EXPORT_SCALABILITY);
    const device = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("ultra"));
    expect(overallQualityLabel(resolveRenderingQuality(packagedScalability(document.settings.exportScalability, device)))).toBe("medium");
  });

  it("shows Scalability's Materials group: a Material in view draws less at Low", async () => {
    const asset = reopened.registry!.list().find(({ header }) => header.type === "Material" && header.name === "FT_MatNoiseMasked")!;
    const material = normalizeMaterialDocument(await reopened.loadDocument("material", asset.path));
    const nodesAt = (quality: "low" | "medium") => {
      const lowered = lowerMaterialDocument(material, { quality });
      if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
      return lowered.plan.operations.map(({ nodeType }) => nodeType);
    };
    expect(nodesAt("medium")).toContain("color.gradient");
    expect(nodesAt("low")).not.toContain("color.gradient");
  });

  it("authors the project-owned rendering choices, and overrides each from an ft_ command", async () => {
    expect(document.settings.render).toMatchObject({
      antiAliasing: { method: "msaa" },
      occlusionCulling: true,
      shadows: { filter: "pcf", softness: 0.05, autoBias: true, depthBias: 0.0001, normalBias: 0.5, fadeFraction: 0.1 },
    });
    const commands: Record<string, Record<string, unknown>> = {};
    for (const asset of reopened.registry!.list().filter((entry) => entry.header.type === "Class" && entry.header.parentClass === "DebugCommand")) {
      const graph = (await reopened.loadDocument("graph", asset.path)) as SerializedGraph;
      const run = graph.nodes.find((node) => node.type === "flow.event.commandRun");
      const setter = graph.nodes.find((node) => node.type.startsWith("scalability."));
      if (run && setter) commands[String(run.data?.commandName)] = { node: setter.type, ...setter.data };
    }
    expect(commands).toMatchObject({
      ft_fxaa: { node: "scalability.setAntiAliasingMethod", "default:method": "fxaa" },
      ft_msaa: { node: "scalability.setAntiAliasingMethod", "default:method": "msaa" },
      ft_occlusion: { node: "scalability.setOcclusionCulling", "default:enabled": true },
      ft_pixelart: { node: "scalability.setPixelArtEnabled", "default:enabled": true },
      ft_pixelart_off: { node: "scalability.setPixelArtEnabled", "default:enabled": false },
      ft_pixelart_world: { node: "scalability.setPixelArtStyle", "default:style": "world" },
      ft_pixelart_screen: { node: "scalability.setPixelArtStyle", "default:style": "screen" },
      ft_pixelart_outlines: { node: "scalability.setPixelArtOutlines", "default:enabled": true, "default:width": 1 },
      ft_pixelart_outlines_off: { node: "scalability.setPixelArtOutlines", "default:enabled": false, "default:width": 1 },
    });
  });

  it("changes to FT_2D from ft_travel as a Scene its command's Class loads on demand", () => {
    const registry = reopened.registry!;
    const twoD = registry.getByPath(FEATURE_TEST_CHECK_SCENES.find((scene) => scene.name === "FT_2D")!.path)!.header.guid;
    const command = registry.list().find((asset) => asset.header.type === "Class" && asset.header.name === "FT_ScriptTravelCommand")!;
    expect(registry.dependenciesFor(command.header.guid)).toContain(twoD);
    // It ships, but nothing that starts the main Scene or registers the command loads it.
    const main = registry.getByPath(FEATURE_TEST_CHECK_SCENES.find((scene) => scene.name === "main")!.path)!.header.guid;
    const loaded = requiredGameAssets({ assets: assetsFromIndexed(registry.list()) } as unknown as GameManifest, [main, command.header.guid]);
    expect(loaded.has(command.header.guid)).toBe(true);
    expect(loaded.has(twoD)).toBe(false);
  });

  it("spawns the crowd of ft_sprites over the view of FT_Sprites, with see-through Sprites right under as many as asked for, five of which circle with what covers them", async () => {
    const path = FEATURE_TEST_CHECK_SCENES.find((scene) => scene.name === "FT_Sprites")!.path, problems: string[] = [];
    let answer: { success: boolean; output: string } | null = null, crowd: Array<{ classId: string; place: string }> = [];
    const turns = new Set<number>();
    await runProjectScene({ project: reopened, document, scenePath: path, ticks: 12, observe: {
      command: (command) => { if (command.type === "diagnostic") problems.push(command.message); },
      ticked: (tick, _ms, runtime) => {
        // The second takes the place of the first.
        if (tick === 2) void runtime.executeConsoleCommandAsync("ft_sprites 120 20");
        if (tick === 5) void runtime.executeConsoleCommandAsync("ft_sprites 90 7").then((result) => { answer = result; });
        const actors = runtime.getWorld().getActors().filter((entry) => !entry.destroyed);
        for (const { classId, transform } of actors) if (classId === "FT_SpritesWalker") turns.add(transform.rotation.z);
        crowd = actors.filter((entry) => ["FT_SpritesSolid", "FT_SpritesShade", "FT_SpritesWalker"].includes(entry.classId))
          .map((entry) => ({ classId: entry.classId, place: `${entry.transform.position.x},${entry.transform.position.y}` }));
      },
    } });
    expect([problems, answer]).toEqual([[], { success: true, output: "The crowd stands" }]);
    const places = (classId: string) => crowd.filter((entry) => entry.classId === classId).map(({ place }) => place);
    const walking = places("FT_SpritesWalker"), solid = [...walking, ...places("FT_SpritesSolid")];
    expect([walking.length, solid.length, new Set(solid).size, turns.size > 5]).toEqual([5, 90, 90, true]);
    expect(places("FT_SpritesShade")).toEqual(solid.slice(5, 7));
    // All of it in the view of 1,600 by 900.
    expect(solid.every((place) => { const [x, y] = place.split(",").map(Number) as [number, number]; return Math.abs(x) < 780 && Math.abs(y) < 430; })).toBe(true);
  });

  it("authors physics without pairing problems", async () => {
    const modelSimpleColliderCount = modelSimpleColliderCounter(reopened.registry);
    for (const scene of await sceneDocuments()) {
      // A SceneLayer simulates in its own 2D world.
      const physicsWorld = "viewportMode" in scene ? scene.settings.physicsWorld : "2d";
      expect(physicsActorsDiagnostics(scene.actors, { physicsWorld, modelSimpleColliderCount }), scene.name).toEqual([]);
    }
    for (const asset of reopened.registry!.list()) {
      if (asset.header.type !== "Class") continue;
      const graph = (await reopened.loadDocument("graph", asset.path)) as SerializedGraph;
      const actors = [{ id: asset.header.name, components: graph.components ?? [] }];
      expect(physicsActorsDiagnostics(actors, { modelSimpleColliderCount }), asset.path).toEqual([]);
    }
  });

  it("loads the Knight's Throw on demand in Play, as an exported game does, with the clip its Models bind", async () => {
    const registry = reopened.registry!;
    const sceneGuid = registry.list().find((asset) => asset.path === FEATURE_TEST_CHECK_SCENES.find((scene) => scene.name === "FT_Animation")!.path)!.header.guid;
    const host = { registry, project: document, createScope: (owner: string) => reopened.createAssetLoadScope(owner),
      compile: async () => ({ bundles: [], diagnostics: [] }) };
    const signal = new AbortController().signal;
    const prepared = await acquirePlayAssetSources(host, [sceneGuid], { consumer: "FT_Animation", signal });
    try {
      const animations = (guids: Iterable<string>) => [...guids].filter((guid) => registry.getByGuid(guid)?.header.type === "Animation").sort();
      // The exported player loads a Scene with the closure of its required edges, which Play's closure follows too.
      const exported = requiredGameAssets({ assets: assetsFromIndexed(registry.list()) } as unknown as GameManifest, [sceneGuid]);
      expect(animations(prepared.required)).toEqual(animations(exported));
      // The Knight plays Throw only through Play Slot Animation's pin, a Soft reference: it ships but loads on demand.
      const knight = registry.list().find((asset) => asset.header.type === "Class" && asset.header.name === "FT_AnimKnight")!;
      const throwGuid = registry.dependenciesFor(knight.header.guid).find((guid) => {
        const header = registry.getByGuid(guid)?.header;
        return header?.type === "Animation" && normalizeAnimationPayload(header.payload).clipName === "Throw";
      })!;
      expect(throwGuid).toBeDefined();
      expect(prepared.required.has(throwGuid)).toBe(false);
      const clip = await acquirePlayAssetSources(host, [throwGuid], { consumer: "Play Slot Animation", signal });
      try {
        // Its load brings the clip on its library Model, which shares a Skeleton with a Model the Scene holds, so the
        // render's source union binds it to that Model by name (`mergeSceneSourceAssets`).
        const owner = [...clip.sources.assets?.modelClipAnimationGuids ?? []].find(([, clips]) => clips.get("Throw") === throwGuid)?.[0];
        expect(owner).toBeDefined();
        const skeleton = clip.game.modelPayloads.get(owner!)?.skeletonGuid;
        expect(skeleton).toBeTruthy();
        expect([...prepared.game.modelPayloads].some(([guid, model]) => guid !== owner && model.skeletonGuid === skeleton)).toBe(true);
      } finally {
        clip.release();
      }
    } finally {
      prepared.release();
    }
  }, 120_000);

  it("starts the exported game with the Classes Rich Text and easing curves name by string, as Play does", async () => {
    const registry = reopened.registry!;
    // Packaging runs as for a project the user trusts: its console command opens a URL.
    const trusted = Object.create(reopened, {
      extensions: { value: Object.create(reopened.extensions, { assertTrustGatedNodesAllowed: { value: () => {} } }) },
    }) as ProjectService;
    const exported = await exportProjectGameArtifact(trusted, document, {
      platform: "web", previewBuild: true, scalability: defaultScalabilitySettings(),
      playerFiles: new Map([["index.html", new TextEncoder().encode("<html></html>")], ["player.js", new TextEncoder().encode("")]]),
    });
    if (!exported.ok) throw new Error(exported.error);
    const { manifest } = exported.value;
    // The player boots the startup Scene's closure and the startup-required assets, then loads their compiled scripts.
    const startup = requiredGameAssets(manifest, [manifest.startupSceneGuid, ...manifest.assets.flatMap((entry) => entry.startupRequired ? [entry.guid] : [])]);
    const startupScripts = new Set(manifest.assets.flatMap((entry) => entry.type === "CompiledScript" && startup.has(entry.guid) ? [entry.classId] : []));
    const named = ["FT_RichTextHintTag", "FT_RichTextTiltEffect", "FT_RichTextRiseMode", "FT_ScriptEaseSquare"];
    // Play loads every Class named only by a string with any Scene (`requiredProjectAssets`).
    const playRoots = requiredProjectAssets(registry, document);
    const playClasses = playRoots.flatMap((guid) => {
      const asset = registry.getByGuid(guid);
      return asset?.header.type === "Class" ? [classIdFromClassAsset(asset)] : [];
    });
    expect(playClasses).toEqual(expect.arrayContaining(named));
    expect(named.filter((classId) => !startupScripts.has(classId))).toEqual([]);
    // Both start the same assets. Play reads the Input assets beside its roots, and a subsystem Class brings its bases.
    const starts = manifest.assets.flatMap((entry) => entry.startupRequired && !isInputAssetType(entry.type) ? [entry.guid] : []);
    expect(starts.length).toBeGreaterThan(named.length);
    expect(playRoots.filter((guid) => !starts.includes(guid))).toEqual([]);
    const playStarts = requiredGameAssets(manifest, playRoots);
    expect(starts.filter((guid) => !playStarts.has(guid))).toEqual([]);
  }, 300_000);

  it("generates the same code for every script of the exported game as Play does", async () => {
    const trusted = Object.create(reopened, {
      extensions: { value: Object.create(reopened.extensions, { assertTrustGatedNodesAllowed: { value: () => {} } }) },
    }) as ProjectService;
    const { play, exported } = await compileBothWays(trusted, document);
    expect(exported.length).toBeGreaterThan(200);
    expect(exported.map((script) => script.classId)).toEqual(play.map((script) => script.classId));
    expect(exported.filter((script, index) => JSON.stringify(script) !== JSON.stringify(play[index]))).toEqual([]);
  }, 300_000);

  // Each scene plays headlessly as in editor Play: its probes assert what they check, so a broken feature fails here.
  // Event handlers whose asserts would pass by never running also print a line, which must appear.
  const HEARD: Partial<Record<(typeof FEATURE_TEST_CHECK_SCENES)[number]["name"], string[]>> = {
    main: [
      "Feature Test scene script heard On Intro Line (Intro) through FT_Timeline", "FT_HUD script plays its own FT_HudPulse",
      // The HUD's rich text reveals on start; its Class hears each letter shown, then the reveal finish.
      "FT_UIRichText heard On Appear Finished (Markup)",
      // The Card Switcher switches to Card B at 2.5 s, spawning it with its entry's Emphasis (a value stored by member id).
      "FT_UICardB was switched in with Emphasis 0.75",
      // Each headless Step is one frame with exactly one physics step, so Event Physics Tick ran once per frame.
      "FT_PhysSpring ran 60 Event Physics Ticks over 60 frames",
      // A Global Event reaches its caller and the Game Instance, with its fields.
      "Global Scored 5 from Interface Probe (Interface Probe)",
      "Global Scored 5 from Interface Probe (Game Instance)",
      // Each probe prints once every assert before it passed, so a probe that never ran fails here.
      // Scene scripts: Get <Actor>, and the sun's Light Actor wrapper; FT_HUD's title through its 2D Text Actor.
      "Feature Test scene script found Mannequin", "Feature Test scene script set the sun's Light Actor intensity",
      "FT_HUD script found Title", "FT_HUD script set its title through its 2D Text Actor and read it back",
      // Audio: the project mixer's volumes, Set Channel Volume read back.
      "FT_AudioMixProbe read the mixer and set FT_AudioCues to 0.5",
      // Materials: a chained Material Instance's own and inherited parameters, set and reset.
      "FT_MatParameterProbe read, set and reset FT_MatSurfaceInstanceMetal's Roughness",
      // Save Game: the actor that the probe saved and destroyed begins play as Load Game makes it.
      "Save Mark began play again as Load Game made it",
      // Physics: Line Trace Distance onto a static box, Box Overlap Actors counting the untouched stack.
      "FT_PhysQueryProbe traced the Ramp Bumper and overlapped 15 stack boxes",
      // Movement drives a weightless body up in its first second; the overlay pit holds all its boxes once settled.
      "FT_PhysFlyer rose by its Movement input in its first second", "FT_UIPitCounter counted 8 boxes in the pit",
      // Movement beside a Ragdoll: it rests while the body is limp, then stands up and walks on.
      "FT_PhysStumbler went limp, stood up and walked on",
      // Ground that moves and turns carries a Movement character that only stands, and Get Movement Base names it.
      "FT_PhysPassenger stood on FT_PhysFerry and was carried along",
      // One that jumps keeps the ferry's speed in the air.
      "FT_PhysJumper jumped off FT_PhysFerry with its speed",
      // The overlay camera rig sets and reads back its layer's Z-Order.
      "FT_UICameraRig set its layer's Z-Order and read it back",
      // Canvas to Drawn Location and Drawn to Canvas Location return the rig to its own location.
      "FT_UICameraRig converted its canvas place to where it is drawn and back",
      // AI: Set and Get Blackboard Value, Is Path Valid, Find Path to and Get Closest Navigable Point on the baked navmesh.
      "FT_AISentryBrain read Reaction Time back and found a path across the arena",
      // Particles: both spawn nodes' handles, and a Particle component's parameter set and read back.
      "FT_FxSpawner spawned FT_FxFlash at its location and attached", "FT_FxGlowPulse read Glow Rate 240 back",
      // Rendering: Spawn Decal and a Decal component's Material set and read back.
      "FT_RenderDecalSpawner spawned its decal and switched its own Decal Material",
      // Layer Components: the hosted Layer Actor and Scene Layer.
      "FT_LayerSign found its Layer Actor and Scene Layer",
      // Scripting. The Data Probe's report follows every assert in its chain (data, curves, random, tags, Input Mode, Sort Array).
      "Iron Sword: 25 dmg, 3.5 kg (found true, 2 weapons, Math Expression 5)",
      // Its Data Tree Entry variable names the Sword by id, beside a path no entry has.
      "Starting Item Weapons/Sword is Iron Sword",
      // The Interface Probe's report follows its asserts: the Fast Spinner's override calling its parent's ComputeWave.
      "Describe Fast Spinner (override) | Spinner - Game Instance booted true, object class FT_ScriptDataObject",
      // Save Game, then Load Game restoring the Save Game Component's variable; the Game Instance hears On Game Loaded.
      "Saved visits 1", "Save Probe loaded Visits 1 back from its save", "Save Game restored the Save Probe",
      "Objects: kept Made by Create Object", "Camera Shake: hit, world sway, path, stopped",
      // Color Palettes from Project Settings, read in Play.
      "Palette: Tint {w: 1, x: 0.95, y: 0.4, z: 0.1}, palettes [FT_Palette, FT_ScriptPalette]",
      // An Event Dispatcher's bound event, a deferred spawn's Expose on Spawn value, a console command's output, streaming.
      "On Pulsed reached its bound event", "FT_ScriptSpawned entered play (spawned by FT_GameInstance in Scripting)",
      "FeatureTest score 0, spinners 19, spawned 1", "Streamed scene loaded by Stream Loader",
    ],
    FT_World: [
      "FT_TimelineListener heard On Door Open (Door Loop)", "FT_SwingDoor heard On Swing Open (FT_DoorSwing)",
      // Sample Water Surface finds the Lake and its surface height.
      "FT_WorldWaterProbe sampled the Lake's surface",
    ],
    FT_Portals: [
      // Event On Portal Traveled, on the character that walked into the Portal ahead.
      "FT_PortalWalker went through a Portal",
      // Disable and Enable Portal and Teleport and Link Portal, their asserts passed.
      "FT_PortalSwitch closed, linked and opened its Portal",
      // The Scene Streaming actor with Auto Load in the room the character came into.
      "FT_PortalColumn arrived by Auto Load",
      // The Scene behind the Portal that the character came near.
      "FT_PortalAlcove arrived by Auto Load",
    ],
    FT_Navigation: [
      // A mesh built in Play: shut at first, then open once the gate is gone, and on into a streamed room.
      "FT_NavGate was shut and opens", "FT_NavScout walked through the open gate into the streamed room",
    ],
    // Animation Events reach each graph's Animation Object: clip events, a window's Begin and End, and state events.
    FT_Animation: [
      "FT_AnimAdventurer heard Footstep",
      "FT_AnimAdventurer heard Stride Begin",
      "FT_AnimAdventurer heard Stride End",
      "FT_AnimAdventurer heard Move Started",
      // A socket name attaches like a bone name.
      "FT_Animation script attached Socket Prop to Knight's FT_Grip",
      // Play Slot Animation's On Completed runs once the Throw has played through on the UpperBody slot.
      "FT_AnimKnight finished Throw on UpperBody",
      // Set Anim Graph Variable takes a Vector for the reacher's Two Bone IK.
      "FT_Animation script set IK Reacher's ReachTarget",
      // Death_A's root motion moves its actor back until its Class returns it.
      "FT_AnimRootMotionActor moved back 1.2 m by root motion",
    ],
    FT_2D: [
      "FT_2DRobotGraph heard Step",
      "FT_2DRobotGraph heard Jump Started",
      // A 2D graph's Frame Slot plays a Sprite Animation from a script.
      "FT_2D script played Jump on Robot Mascot's Action slot",
      // Convert to Sprite and Set Sprite, read back by Get Sprite and Get Sprite Flip.
      "FT_2D Texture Sprite shows the robot walk3 Texture through Convert to Sprite",
      // A Nav Agent on a NavMesh of the 2D plane: Move to goes round the Sky Island's tiles and ends in Success.
      "FT_2D Nav Scout flew round the Sky Island",
      "FT_2D Sheet Torch went out and burns again by its graph's Mode",
    ],
  };
  /** Lines only a filled one-shot audio slot prints (the mix probe's sound handle checks). */
  const HEARD_WITH_ONE_SHOT: Partial<Record<(typeof FEATURE_TEST_CHECK_SCENES)[number]["name"], string[]>> = {
    main: ["FT_AudioMixProbe played, paused and stopped FT_AudioOneShot"],
  };
  for (const scene of FEATURE_TEST_CHECK_SCENES) {
    it(`plays ${scene.name} without session errors or failed asserts`, async () => {
      const run = await runProjectScene({ project: reopened, document, scenePath: scene.path, ticks: PLAY_TICKS });
      expect(run.problems).toEqual([]);
      expect(run.tickIndex).toBe(PLAY_TICKS);
      const oneShot = reopened.registry!.list().some((asset) => asset.header.type === "Audio" && asset.header.name === "FT_AudioOneShot");
      for (const line of [...HEARD[scene.name] ?? [], ...(oneShot ? HEARD_WITH_ONE_SHOT[scene.name] ?? [] : [])]) {
        expect(run.logs.filter((log) => log.includes(line)), line).not.toEqual([]);
      }
      // The decal spawner loads its Soft decal Materials first (Load Assets (Async)): no on-demand load warns for them.
      expect(run.logs.filter((log) => log.includes("FT_MatDecal") && log.includes("was not loaded with this"))).toEqual([]);
    }, 120_000);
  }

  // Its ragdoll falls to the same side each round and it stands up where it lies, so without a way back it walks off
  // its floor within minutes of Play, long after the headless play of the whole scene above has ended.
  it("starts every round of the Stumbler on its place, however far it fell to one side", async () => {
    const ROUNDS = 40; // It left the floor in the 34th.
    const main = FEATURE_TEST_CHECK_SCENES.find((scene) => scene.name === "main")!;
    const scene = (await reopened.loadDocument("scene", main.path)) as SerializedScene;
    const actors = ["ft-movement-floor", "ft-phys-stumbler"].map((id) => scene.actors.find((entry) => entry.id === id)!);
    const asset = reopened.registry!.list().find((entry) => entry.header.type === "Class" && entry.header.name === "FT_PhysStumbler")!;
    const content = (await reopened.loadDocument("graph", asset.path)) as SerializedGraph;
    const problems: string[] = [];
    let rounds = 0;
    const runtime = createInProcessRuntime({ seed: 1, playScene: { ...scene, actors }, onCommand: (command) => {
      if (command.type === "diagnostic") problems.push(command.message);
      if (command.type === "print" && command.message === "FT_PhysStumbler went limp, stood up and walked on") rounds += 1;
      if (command.type !== "captureRagdollPose") return;
      // Each bone 5 cm further to the side than the one below: the body topples that way.
      const pose = standInPose(runtime, command);
      pose.bones?.forEach((bone, index) => { bone.position.x += index * 5; });
      queueMicrotask(() => runtime.applyRagdollPoseCaptured(pose));
    } });
    try {
      await runtime.loadScripts(compileGraphDocuments([{ path: asset.path, content, parentClassId: "Actor" }]));
      await runtime.loadPhysics();
      runtime.realizePlayWorld();
      runtime.start();
      const stumbler = runtime.getWorld().findActor("ft-phys-stumbler")!;
      const [x, , z] = actors[1]!.transform.position;
      let farthest = 0;
      for (let tick = 0, seen = 0; tick < 200 * ROUNDS && rounds < ROUNDS && problems.length === 0; tick++) {
        runtime.tick();
        // The graph's waits go on in microtasks.
        for (let turn = 0; turn < 3; turn++) await Promise.resolve();
        if (rounds === seen) continue;
        seen = rounds;
        farthest = Math.max(farthest, Math.hypot(stumbler.transform.position.x - x, stumbler.transform.position.z - z));
      }
      expect(problems).toEqual([]);
      expect(rounds).toBe(ROUNDS);
      // Centimetres; a step of its walk is 2.5.
      expect(farthest).toBeLessThan(10);
    } finally {
      runtime.stop();
    }
  }, 30_000);

  // The Scene is a benchmark: bodies that the sweeper pushes over the edge of the floor fall for good, and its load
  // shrinks while it is measured.
  it("keeps every body of FT_Stress on the floor for longer than a measurement takes", async () => {
    const stress = FEATURE_TEST_CHECK_SCENES.find((scene) => scene.name === "FT_Stress")!;
    const scene = (await reopened.loadDocument("scene", stress.path)) as SerializedScene;
    const actors = scene.actors.filter(({ id }) => /^ft-(stress-(floor|rim)|phys-stress-(body|sweeper))/.test(id));
    const asset = reopened.registry!.list().find((entry) => entry.header.type === "Class" && entry.header.name === "FT_PhysSweeper")!;
    const content = (await reopened.loadDocument("graph", asset.path)) as SerializedGraph;
    const problems: string[] = [];
    const runtime = createInProcessRuntime({ seed: 1, playScene: { ...scene, actors }, onCommand: (command) => {
      if (command.type === "diagnostic") problems.push(command.message);
    } });
    try {
      await runtime.loadScripts(compileGraphDocuments([{ path: asset.path, content, parentClassId: "Actor" }]));
      await runtime.loadPhysics();
      runtime.realizePlayWorld();
      runtime.start();
      const bodies = actors.filter(({ id }) => id.startsWith("ft-phys-stress-body-")).map(({ id }) => runtime.getWorld().findActor(id)!);
      for (let second = 0; second < 60; second++) for (let tick = 0; tick < 60; tick++) runtime.tick();
      expect(problems).toEqual([]);
      expect(bodies.length).toBe(320);
      expect(bodies.filter((body) => body.transform.position.y < 0).length).toBe(0);
    } finally {
      runtime.stop();
    }
  }, 60_000);

  // A packaged game keeps its saves, where Play wipes them first (Wipe Preview Saves on Play).
  it("plays main again on the saves of the time before, as a packaged game's next launch does", async () => {
    const main = FEATURE_TEST_CHECK_SCENES.find((scene) => scene.name === "main")!;
    const saves = createSessionSaveStorage(emptySaveStorage);
    for (const visits of [1, 2]) {
      const run = await runProjectScene({ project: reopened, document, scenePath: main.path, ticks: PLAY_TICKS, saves });
      expect(run.problems).toEqual([]);
      for (const line of [`Saved visits ${visits}`, `Save Probe loaded Visits ${visits} back from its save`]) expect(run.logs.filter((log) => log.includes(line)), line).not.toEqual([]);
    }
  }, 240_000);
});

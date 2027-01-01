import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { setSceneGameTimePaused } from "./scene-game-time";
import { beginRenderFrameCapture } from "./render-frame-report";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Animation } from "@babylonjs/core/Animations/animation";
import { Constants } from "@babylonjs/core/Engines/constants";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Effect } from "@babylonjs/core/Materials/effect";
import { PrecisionDate } from "@babylonjs/core/Misc/precisionDate";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialModes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialModes";
import { NullEngine, NullEngineOptions } from "@babylonjs/core/Engines/nullEngine";
import { PassPostProcess } from "@babylonjs/core/PostProcesses/passPostProcess";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene, ScenePerformancePriority } from "@babylonjs/core/scene";
import type { GPUParticleSystem } from "@babylonjs/core/Particles/gpuParticleSystem";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import { FloatingOriginCurrentScene } from "@babylonjs/core/Materials/floatingOriginMatrixOverrides";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { FrameGraphRenderContext } from "@babylonjs/core/FrameGraph/frameGraphRenderContext";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import type { FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import type { FrameGraphTask } from "@babylonjs/core/FrameGraph/frameGraphTask";
import { FrameGraphObjectRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/objectRendererTask";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { createDefaultMaterialDocument } from "@haptic/shader-graph";
import { GRID_MESH_NAME } from "./helper-mesh";
import { MaterialLibrary } from "./material-library";
import type { FrameGraphPostProcessTask } from "@babylonjs/core/FrameGraph/Tasks/PostProcesses/postProcessTask";
import { afterEach, expect, it, vi } from "vitest";
import { normalizeParticleEmitterPayload } from "@haptic/assets";
import {
  DEFAULT_RENDER_EFFECTS,
  fogVolumeBindings,
  normalizePixelArtSettings,
  normalizeRenderingQuality,
  normalizeShadowSettings,
  qualityPresetPatch,
  type AntiAliasingMode,
  parseSkyboxProperties,
} from "@haptic/core";
import { upsertFogVolumes } from "./fog-volumes";
import { noteVariantSwap, probeVariantSwaps, toleratedInSteadyFrames } from "./variant-swaps";
import { isRevealPending } from "./reveal-pending";
import { verifyScopedReadinessProbes } from "./readiness-scope";
import { generateModelLods, provideTemplateLods } from "./model-lod";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { setSceneOutputScale } from "./scene-output-scale";
import { ParticleService } from "./particle-service";
import { createBabylonParticleSystem, createParticleReadinessTexture } from "./particle-system-factory";
import {
  allowSceneScreenShadows,
  excludeSceneSpatialEffects,
  excludeSceneWorldPostEffects,
  sceneLodDistanceScale,
  sceneRenderingSettings,
  sceneTextureLodBias,
  setSceneEffectsEnabled,
  setSceneFsrOutputDebug,
  updateSceneRenderingSettings,
} from "./render-settings";
import { registerSceneAuxiliaryViews } from "./scene-auxiliary-views";
import { noteSceneMaterialTextures, pixelArtTextureLevelStats, setPixelArtTextures, trackMaterialTexture } from "./nearest-textures";
import { FrameGraphBloomBlurTask } from "./bloom-blur-task";
import { followReflectiveParameters, noteReflectiveMaterial, refreshReflection } from "./reflective-materials";
import { requestSceneAntiAliasingMode } from "./test-support/anti-aliasing-mode";
import { managedRenderReservations } from "./managed-render-resources";
import { setSceneWorldDebug } from "./world-debug";
import { setSceneRenderSettings } from "./scene-render-mode";
import { sceneShadowController } from "./shadow-controller";
import { AtlasCascadedShadowGenerator, shadowAtlasGeneration, shadowAtlasTexture } from "./shadow-atlas";
import { HAPTIC_SHADOW_ATLAS } from "./haptic-lighting-shader";
import { screenShadowsForPass } from "./screen-shadows";
import { hapticLightBuffer, hapticShadowedSun } from "./haptic-lights";
import { VOLUME_SHADOW_CODE } from "./volumetric-lights";
import { configureCutoutSorting, RENDERING_GROUP } from "./sorting";
import { createSkyboxMeshFor } from "./skybox";

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

function captureRenderFrame<T>(engine: AbstractEngine, draw: () => T) {
  const scope = beginRenderFrameCapture(engine);
  try {
    return { value: draw(), report: scope.capture.report };
  } finally {
    scope.dispose();
  }
}

/**
 * The Scene's object renderers but the light block's one-texel shadow atlas stand-in, which the first lighting sync
 * makes and the Scene keeps: the graph's own tasks' renderers.
 */
const graphRenderers = (scene: Scene) => scene.objectRenderers.filter((renderer) => renderer.name !== "hapticShadowAtlasPlaceholder");

function host(engine = new NullEngine()) {
  if (!engines.includes(engine)) engines.push(engine);
  // Pinned MRT extension installs WebGL calls on ThinEngine without NullEngine
  // overrides. Supply only that absent GPU boundary; graph/tasks remain real.
  vi.spyOn(engine, "buildTextureLayout").mockImplementation(
    (enabled, backbuffer) =>
      backbuffer
        ? [0x0405]
        : enabled.map((value, index) => (value ? 0x8ce0 + index : 0)),
  );
  vi.spyOn(engine, "bindAttachments").mockImplementation(() => {});
  // Babylon 9.40 graph clears go through the extension's clearAttachments,
  // which reads the absent WebGL context. NullEngine.clear draws nothing either.
  vi.spyOn(engine, "clearAttachments").mockImplementation(() => {});
  vi.spyOn(engine, "restoreSingleAttachment").mockImplementation(() => {});
  vi.spyOn(engine, "restoreSingleAttachmentForRenderTarget").mockImplementation(
    () => {},
  );
  // Babylon 9.40 NullEngine has no FrameGraph allocation overrides. Adapt only
  // those hardware boundaries, retaining real textures, wrappers and refcounts.
  vi.spyOn(engine, "_createInternalTexture").mockImplementation(
    (size, options) => {
      const wrapper = engine.createRenderTargetTexture(size, {
        ...(typeof options === "object" ? options : {}),
        generateDepthBuffer: false,
      });
      const texture = wrapper.texture!;
      texture.format = typeof options === "object" ? (options.format ?? 5) : 5;
      wrapper.dispose(true);
      return texture;
    },
  );
  vi.spyOn(engine, "createMultipleRenderTarget").mockImplementation((size) =>
    engine._createHardwareRenderTargetWrapper(true, false, size),
  );
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -4), scene);
  scene.activeCamera = camera;
  return { engine, scene, camera };
}

/** A world view's Scene at the tier's FXAA Anti-Aliasing (the FXAA pass), or Off. */
function setTierFxaa(scene: Scene, on: boolean) {
  allowSceneScreenShadows(scene, () => false);
  requestSceneAntiAliasingMode(scene, on ? "fxaa" : "off");
  updateSceneRenderingSettings(scene);
}

it("captures graph frames and skips an unsupported camera setup without drawing", async () => {
  const { engine, scene, camera } = host();
  const owner = new ForwardSceneFrameGraph(scene);
  await owner.prepare(camera);
  const graphFrame = captureRenderFrame(engine, () => owner.render(camera));
  expect(graphFrame.value.path).toBe("frameGraph");
  expect(graphFrame.report.stages.some((stage) => stage.kind === "task" && stage.completed)).toBe(true);
  expect(graphFrame.report.graphs).toHaveLength(1);
  scene.activeCameras = [camera];
  const skipped = captureRenderFrame(engine, () => owner.render(camera));
  expect(skipped.value).toMatchObject({ rendered: false, reason: expect.stringContaining("Multiple") });
  expect(skipped.report.stages).toHaveLength(0);
  expect(skipped.report.tasks).toHaveLength(0);
  owner.dispose();
});

it("gives a Pixel Art view's own passes the picture's texture levels and levels of detail, and the Scene's other views the tier's", async () => {
  const { engine, scene, camera } = host();
  allowSceneScreenShadows(scene, () => false);
  updateSceneRenderingSettings(scene, {
    pixelArt: normalizePixelArtSettings({ enabled: true, height: 64 }),
    quality: normalizeRenderingQuality({ textures: { lodBias: 1 }, geometry: { lodDistanceScale: 2 }, resolution: { pixelArtSamples: 2 } }),
  });
  const box = MeshBuilder.CreateBox("box", { size: 1 }, scene);
  box.material = new StandardMaterial("box", scene);
  // A Material texture sampled without filtering, with mip levels: it reads them in the picture's passes alone.
  const hard = RawTexture.CreateRGBATexture(new Uint8Array(64), 4, 4, scene, true, false, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
  // As a real Engine's: raw pixels are uploaded at once.
  hard.getInternalTexture()!.isReady = true;
  trackMaterialTexture(engine, hard, undefined);
  setPixelArtTextures(engine, scene, true);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toContain("Scene Effects Pixel Art Resolve");
  const other = new FreeCamera("capture", new Vector3(0, 0, -4), scene);
  const readsLevels = () => hard.samplingMode === Constants.TEXTURE_NEAREST_NEAREST_MIPLINEAR ? 1 : 0;
  const seen: Record<string, number[]> = {};
  const note = (name: string) => { seen[name] ??= [sceneTextureLodBias(scene), sceneLodDistanceScale(scene, camera), sceneLodDistanceScale(scene, other), readsLevels()]; };
  // The Scene's captures and Mirrors draw here: after the view's shadow maps, before its own objects.
  const release = registerSceneAuxiliaryViews(scene, () => note("other views"));
  box.onBeforeRenderObservable.add(() => note("own passes"));
  note("between frames");
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  note("after the frame");
  release();
  // 64 rows of 2 samples where the view draws 256 without the mode: half the rows, and one texture level more.
  // The bias is the passes' own. The filter is set as they begin and stays: a frame with nothing else to draw changes
  // no filter, so the view's next frame finds it set.
  expect(seen).toEqual({
    "between frames": [1, 1, 2, 0],
    "other views": [1, 1, 2, 0],
    "own passes": [2, 1, 2, 1],
    "after the frame": [1, 1, 2, 1],
  });
  const switches = () => pixelArtTextureLevelStats(engine).filterSwitches;
  expect(switches()).toBe(1);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect([readsLevels(), switches()]).toEqual([1, 1]);
  // Another view of the Engine draws without the mode: it puts the plain filter back before it draws, and the
  // picture's next frame sets its own again.
  const plain = host(engine);
  allowSceneScreenShadows(plain.scene, () => false);
  const plainGraph = new ForwardSceneFrameGraph(plain.scene);
  expect(await plainGraph.prepare(plain.camera)).toEqual({ path: "frameGraph" });
  expect(plainGraph.render(plain.camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect([readsLevels(), switches()]).toEqual([0, 2]);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect([readsLevels(), switches()]).toEqual([1, 3]);
  // A Scene Layer of 2D content samples no Material texture and leaves the filter where the world needs it; one
  // whose Materials sample textures draws them as without the mode.
  const layer = host(engine);
  excludeSceneWorldPostEffects(layer.scene);
  const layerGraph = new ForwardSceneFrameGraph(layer.scene);
  expect(await layerGraph.prepare(layer.camera)).toEqual({ path: "frameGraph" });
  expect(layerGraph.render(layer.camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect([readsLevels(), switches()]).toEqual([1, 3]);
  noteSceneMaterialTextures(layer.scene);
  expect(layerGraph.render(layer.camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect([readsLevels(), switches()]).toEqual([0, 4]);
  setPixelArtTextures(engine, scene, false);
  layerGraph.dispose();
  plainGraph.dispose();
  graph.dispose();
  // Three Scenes and their graphs: 40 ms here, and far more under coverage on a slow runner.
}, 30_000);

it("draws a multisampled world view into its own scene targets, copies them to the single-sample output, and charges every sample", async () => {
  const { engine, scene, camera } = host();
  engine.getCaps().maxMSAASamples = 4;
  allowSceneScreenShadows(scene, () => false);
  const graph = new ForwardSceneFrameGraph(scene);
  const prepare = async (antiAliasing: AntiAliasingMode, chain = false) => {
    requestSceneAntiAliasingMode(scene, antiAliasing);
    updateSceneRenderingSettings(scene, { effects: { ...DEFAULT_RENDER_EFFECTS, vignette: { ...DEFAULT_RENDER_EFFECTS.vignette, enabled: chain } } });
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    const frame = captureRenderFrame(engine, () => graph.render(camera));
    expect(frame.value).toEqual({ path: "frameGraph", drewOutput: true });
    // The scene colour and depth the objects draw into.
    const objects = frame.report.tasks.find((task) => task.name === "Forward objects")!;
    const targets = objects.passes.flatMap((pass) => [...pass.colorTargets ?? [], ...pass.depthTarget === undefined ? [] : [pass.depthTarget]]);
    const samples = targets.map((handle) => frame.report.resources.find((resource) => resource.handle === handle)?.samples ?? 1);
    return { tasks: graph.taskNames(), samples, sceneBytes: managedRenderReservations(engine).categoryBytes };
  };
  // 4x without a chain: own multisampled colour and depth, then one copy to the backbuffer.
  const msaa = await prepare("msaa4");
  expect(msaa.samples).toEqual([4, 4]);
  expect(msaa.tasks.at(-1)).toBe("Multisample output");
  const off = await prepare("off");
  // Off draws straight into the backbuffer, as before.
  expect(off.tasks).not.toContain("Multisample output");
  expect(off.sceneBytes.sceneColor).toBe(0);
  // Each 4x sample is charged beside the resolved texture: (1 + 4) × RGBA8, (1 + 4) × depth32 at 1 × 1.
  expect([msaa.sceneBytes.sceneColor, msaa.sceneBytes.depth]).toEqual([
    (1 + 4) * 4 * engine.getRenderWidth() * engine.getRenderHeight(), (1 + 4) * 4 * engine.getRenderWidth() * engine.getRenderHeight(),
  ]);
  // A settings chain's own scene targets multisample too, and MSAA never runs FXAA as well; FXAA mode runs it single-sample.
  const chain = await prepare("msaa2", true);
  expect(chain.samples).toEqual([2, 2]);
  expect(chain.tasks).toContain("Scene Effects Display Color");
  expect(chain.tasks).not.toContain("Scene Effects FXAA");
  const fxaa = await prepare("fxaa");
  expect(fxaa.samples).toEqual([1, 1]);
  expect(fxaa.tasks).toContain("Scene Effects FXAA");
  graph.dispose();
});

it.each([
  ["displaySpace", "output"], ["sceneLinear", "output"], ["displaySpace", "upscaled"], ["sceneLinear", "upscaled"],
] as const)(
  "merges bloom over the multisampled %s scene colour in one single-sample Display Color pass into the %s, with no merge target",
  async (mode, into) => {
    const { engine, scene, camera } = host();
    engine.getCaps().maxMSAASamples = 4;
    allowSceneScreenShadows(scene, () => false);
    requestSceneAntiAliasingMode(scene, "msaa4");
    // No spatial stage before bloom: it reads the objects' own scene colour. FSR upscaling follows the pass with a stage
    // of its own, so the pass then writes a target of its own.
    updateSceneRenderingSettings(scene, {
      mode: "pbr",
      effects: {
        ...DEFAULT_RENDER_EFFECTS,
        colorPipeline: { mode },
        bloom: { enabled: true, threshold: 0.8, weight: 0.2, kernel: 16, scale: 0.5 },
        upscaling: { ...DEFAULT_RENDER_EFFECTS.upscaling, enabled: into === "upscaled", renderScale: 0.5 },
      },
    });
    const graph = new ForwardSceneFrameGraph(scene);
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    const frame = captureRenderFrame(engine, () => graph.render(camera));
    expect(frame.value).toEqual({ path: "frameGraph", drewOutput: true });
    const { textureManager, tasks } = (graph as unknown as { graph: FrameGraph }).graph;
    const resource = (handle: number | undefined) => frame.report.resources.find((entry) => entry.handle === handle);
    const objects = frame.report.tasks.find((task) => task.name === "Forward objects")!;
    const sceneColorHandle = objects.passes[0]!.colorTargets![0]!;
    const sceneColor = resource(sceneColorHandle);
    const type = mode === "sceneLinear" ? Constants.TEXTURETYPE_HALF_FLOAT : Constants.TEXTURETYPE_UNSIGNED_BYTE;
    expect(sceneColor).toMatchObject({ samples: 4, types: [type] });
    // Bloom draws its downscale and blurs only, into targets at its scale.
    const bloom = frame.report.tasks.find((task) => task.name === "Scene Effects Bloom")!;
    expect(bloom.passes.map((pass) => pass.name)).toEqual(
      ["Scene Effects Bloom Downscale", "Scene Effects Bloom Blur X", "Scene Effects Bloom Blur Y"]);
    for (const pass of bloom.passes)
      expect(resource(pass.colorTargets![0])).toMatchObject({ samples: 1, width: sceneColor!.width! / 2, height: sceneColor!.height! / 2 });
    // The merge is the first stage of the one full-size pass after bloom, which reads the multisampled scene colour.
    const name = mode === "sceneLinear" ? "Scene Effects Display Color" : "Scene Effects Bloom Merge";
    const display = tasks.find((task) => task.name === name) as FrameGraphPostProcessTask;
    expect(textureManager.getTextureFromHandle(display.sourceTexture!)).toBe(textureManager.getTextureFromHandle(sceneColorHandle));
    const written = frame.report.tasks.find((task) => task.name === name)!.passes;
    expect(written).toHaveLength(1);
    expect(textureManager.isBackbufferColor(display.outputTexture)).toBe(into === "output");
    if (into === "upscaled")
      // Encoded for display by then (Scene Linear) or display colour throughout: eight bits either way.
      expect(resource(written[0]!.colorTargets![0])).toMatchObject({ samples: 1, types: [Constants.TEXTURETYPE_UNSIGNED_BYTE], width: sceneColor!.width, height: sceneColor!.height });
    // The chain's targets: no full-size one holds the merged colour between bloom and the rest of the pass, and the pass
    // has a target of its own only when a stage follows it.
    const names = [...textureManager._textures.values()].filter((entry) => entry && !entry.refHandle).map((entry) => entry!.name);
    expect(names.filter((entry) => entry.startsWith("Scene Effects")).sort()).toEqual([
      "Scene Effects Scene Color", "Scene Effects Scene Z",
      "Scene Effects Bloom Downscale", "Scene Effects Bloom Blur X", "Scene Effects Bloom Blur Y",
      ...into === "upscaled" ? [name, "Scene Effects FSR Upscale"] : [],
    ].sort());
    graph.dispose();
  },
);

it.each([["displaySpace", false], ["sceneLinear", false], ["sceneLinear", true]] as const)(
  "clears the %s scene targets inside the objects pass, with the view's clear settings as each frame finds them (exact sRGB curve: %s)",
  async (mode, exact) => {
    const { engine, scene, camera } = host();
    Object.defineProperty(engine, "useExactSrgbConversions", { value: exact });
    engine.getCaps().maxMSAASamples = 4;
    allowSceneScreenShadows(scene, () => false);
    requestSceneAntiAliasingMode(scene, "msaa4");
    updateSceneRenderingSettings(scene, {
      mode: "pbr",
      effects: { ...DEFAULT_RENDER_EFFECTS, colorPipeline: { mode }, bloom: { enabled: true, threshold: 0.8, weight: 0.2, kernel: 16, scale: 0.5 } },
    });
    const graph = new ForwardSceneFrameGraph(scene);
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    // No clear task of its own: no render pass stores the cleared targets for the objects pass to load.
    expect(graph.taskNames()).not.toContain("Forward clear");
    const clears: unknown[] = [];
    vi.spyOn(FrameGraphRenderContext.prototype, "clearAttachments").mockImplementation(function (this: FrameGraphRenderContext, color, attachments, colour, depth, stencil, value) {
      const pass = (this as unknown as { _currentRenderTarget?: { name: string } })._currentRenderTarget?.name;
      const channels = color ? [color.r, color.g, color.b, color.a] : [];
      clears.push({ pass, color: channels.map((channel) => Math.round(channel * 1e4) / 1e4), attachments, flags: [colour, depth, stencil, value] });
    });
    scene.clearColor = new Color4(0.25, 0.5, 0.75, 1);
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    scene.autoClear = false;
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    // A Scene Linear scene colour holds linear values: the display-space clear colour by the Engine's curve, the exact
    // one ((c + 0.055) / 1.055) ^ 2.4 or the power 2.2, as the Display Color stage encodes it back.
    const color = mode === "displaySpace" ? [0.25, 0.5, 0.75, 1] : exact ? [0.0509, 0.214, 0.5225, 1] : [0.0474, 0.2176, 0.531, 1];
    expect(clears).toEqual([
      { pass: "Forward objects", color, attachments: [0x8ce0], flags: [true, true, true, 0] },
      { pass: "Forward objects", color, attachments: [0x8ce0], flags: [false, true, true, 0] },
    ]);
    graph.dispose();
  },
);

it("retains the previous graph's tasks during a settings transaction, frees its targets, and releases superseded candidates", async () => {
  const { engine, scene, camera } = host();
  // 4x MSAA: the view draws into its own multisampled scene colour and depth.
  engine.getCaps().maxMSAASamples = 4;
  allowSceneScreenShadows(scene, () => false);
  requestSceneAntiAliasingMode(scene, "msaa4");
  updateSceneRenderingSettings(scene);
  const live = () => engine.getLoadedTexturesCache().filter((texture) => texture._references > 0);
  // The light block's one-texel atlas stand-in, which the first lighting sync makes and the Scene keeps, is not the graph's.
  shadowAtlasTexture(scene);
  const before = live();
  const graph = new ForwardSceneFrameGraph(scene);
  await graph.prepare(camera);
  const targets = live().filter((texture) => !before.includes(texture));
  expect(targets).toHaveLength(2);
  const release = vi.spyOn(FrameGraphObjectRendererTask.prototype, "dispose");
  const releasePrevious = graph.retainResources();
  setTierFxaa(scene, true);
  await graph.prepare(camera);
  // Its targets went before the replacement allocated; its tasks (and the Effects they hold) wait for the retain.
  expect(live().filter((texture) => targets.includes(texture))).toEqual([]);
  expect(release).not.toHaveBeenCalled();
  expect(graph.taskNames()).toContain("Scene Effects FXAA");
  // A cancelled intermediate build must not accumulate another retained graph.
  setTierFxaa(scene, false);
  await graph.prepare(camera);
  expect(release).toHaveBeenCalledTimes(1);
  releasePrevious(); releasePrevious();
  expect(release).toHaveBeenCalledTimes(2);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  graph.dispose();
  expect(release).toHaveBeenCalledTimes(3);
});

it("probes without rendering and preserves the chosen camera through one scene frame", async () => {
  const { scene, camera } = host();
  const other = new FreeCamera("other", Vector3.Zero(), scene);
  const before = vi.fn(() => expect(scene.activeCamera).toBe(camera));
  const after = vi.fn(() => expect(scene.activeCamera).toBe(camera));
  scene.onBeforeRenderObservable.add(before);
  scene.onAfterRenderObservable.add(after);
  const update = vi.spyOn(camera, "update");
  const otherUpdate = vi.spyOn(other, "update");
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(scene.activeCamera).toBe(camera);
  expect(before).not.toHaveBeenCalled();
  expect(after).not.toHaveBeenCalled();
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(update).toHaveBeenCalledTimes(1);
  expect(otherUpdate).not.toHaveBeenCalled();
  expect(before).toHaveBeenCalledTimes(1);
  expect(after).toHaveBeenCalledTimes(1);
  expect(scene.activeCamera).toBe(camera);
  expect(scene.frameGraph).toBeNull();
  expect(scene.customRenderFunction).toBeUndefined();
  graph.dispose();
});

it("preserves native infinite-far sky projection during the main object draw", async () => {
  const { scene, camera } = host();
  camera.maxZ = 100;
  const sky = MeshBuilder.CreateBox("sky", { size: 1000 }, scene);
  sky.ignoreCameraMaxZ = true;
  sky.material = new StandardMaterial("sky", scene);
  sky.material.backFaceCulling = false;
  const projections: number[] = [];
  sky.onBeforeBindObservable.add(() => projections.push(camera.maxZ));
  const graph = new ForwardSceneFrameGraph(scene);
  await graph.prepare(camera);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(projections).toEqual([0]);
  expect(camera.maxZ).toBe(100);
  expect(scene._intermediateRendering).toBe(false);
  graph.dispose();
});

it("keeps the authored cutout draw order when a FrameGraph owns the rendering manager", async () => {
  const { scene, camera } = host();
  configureCutoutSorting(scene);
  const texture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene);
  texture.hasAlpha = true;
  texture.getInternalTexture()!.isReady = true;
  const material = new StandardMaterial("cutout", scene);
  material.diffuseTexture = texture;
  material.transparencyMode = 1;
  const order: string[] = [];
  for (const [name, index] of [["front", 20], ["back", 10]] as const) {
    const mesh = MeshBuilder.CreatePlane(name, {}, scene);
    mesh.material = material;
    mesh.renderingGroupId = 1;
    mesh.alphaIndex = index;
    mesh.onBeforeBindObservable.add(() => order.push(name));
    await material.forceCompilationAsync(mesh);
  }
  scene.render();
  expect(order).toEqual(["back", "front"]);
  order.length = 0;
  const graph = new ForwardSceneFrameGraph(scene);
  await graph.prepare(camera);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(order).toEqual(["back", "front"]);
  graph.dispose();
});

it("restores scene ownership after a callback throws and leaves a shared Engine scene usable", async () => {
  const first = host();
  const second = host(first.engine);
  const graph = new ForwardSceneFrameGraph(first.scene);
  await graph.prepare(first.camera);
  const observer = first.scene.onBeforeRenderObservable.add(() => {
    throw new Error("owned callback failed");
  });
  expect(() => graph.render(first.camera)).toThrow("owned callback failed");
  expect(first.scene.activeCamera).toBe(first.camera);
  expect(first.scene.frameGraph).toBeNull();
  first.scene.onBeforeRenderObservable.remove(observer);
  graph.dispose();
  graph.dispose();
  expect(first.scene.frameGraphs).toHaveLength(0);
  expect(() => second.scene.render()).not.toThrow();
  expect(second.scene.activeCamera).toBe(second.camera);
  expect(first.engine.isDisposed).toBe(false);
});

it("rejects foreign and disposed cameras without changing or rendering either scene", async () => {
  const first = host();
  const second = host(first.engine);
  const graph = new ForwardSceneFrameGraph(first.scene);
  await graph.prepare(first.camera);
  const firstFrame = vi.fn();
  const secondFrame = vi.fn();
  first.scene.onBeforeRenderObservable.add(firstFrame);
  second.scene.onBeforeRenderObservable.add(secondFrame);
  const disposed = new FreeCamera("disposed", Vector3.Zero(), first.scene);
  disposed.dispose();
  for (const invalid of [second.camera, disposed]) {
    expect(graph.render(invalid)).toMatchObject({
      rendered: false,
      reason: expect.stringContaining("Camera"),
    });
    await expect(graph.prepare(invalid)).rejects.toThrow("Camera");
  }
  expect(first.scene.activeCamera).toBe(first.camera);
  expect(second.scene.activeCamera).toBe(second.camera);
  expect(firstFrame).not.toHaveBeenCalled();
  expect(secondFrame).not.toHaveBeenCalled();
  graph.dispose();
});

it("restores floating-origin matrices, viewport and shadow flags when object readiness throws", async () => {
  const engine = new NullEngine();
  vi.spyOn(engine, "getCreationOptions").mockReturnValue({
    useLargeWorldRendering: true,
  });
  const { scene, camera } = host(engine);
  camera.position.x = 2000;
  scene.render();
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const ubo = scene.getSceneUniformBuffer();
  const view = Array.from(scene.getViewMatrix().asArray());
  const projection = Array.from(scene.getProjectionMatrix().asArray());
  MeshBuilder.CreateBox("new candidate", {}, scene);
  const light = new PointLight("light", Vector3.Up(), scene);
  graphRenderers(scene)[0]!.customIsReadyFunction = () => {
    expect(FloatingOriginCurrentScene.getScene()).toBe(scene);
    expect(scene.getSceneUniformBuffer()).not.toBe(ubo);
    throw new Error("object readiness failed");
  };
  const sibling = host(engine);
  const previousScene = FloatingOriginCurrentScene.getScene;
  FloatingOriginCurrentScene.eyeAtCamera = false;
  const viewport = new Viewport(0.2, 0.1, 0.5, 0.7);
  engine.setViewport(viewport);
  engine.currentRenderPassId = 42;
  await expect(graph.prepare(camera)).rejects.toThrow("object readiness failed");
  expect(scene.activeCamera).toBe(camera);
  expect(scene.getSceneUniformBuffer()).toBe(ubo);
  expect(Array.from(scene.getViewMatrix().asArray())).toEqual(view);
  expect(Array.from(scene.getProjectionMatrix().asArray())).toEqual(projection);
  expect(engine.currentViewport).toEqual(viewport);
  expect(engine.currentRenderPassId).toBe(42);
  expect(FloatingOriginCurrentScene.getScene).toBe(previousScene);
  expect(FloatingOriginCurrentScene.eyeAtCamera).toBe(false);
  expect(light.shadowEnabled).toBe(true);
  expect(graphRenderers(scene)).toHaveLength(0);
  expect(() => sibling.scene.render()).not.toThrow();
  graph.dispose();
});

it("rejects unmanaged shadows, native passes, unsupported targets and frozen queues without replacing them", async () => {
  const { scene, camera } = host();
  const graph = new ForwardSceneFrameGraph(scene);
  await graph.prepare(camera);
  const light = new PointLight("managed", Vector3.Up(), scene);
  const shadow = new ShadowGenerator(32, light);
  const texture = shadow.getShadowMap();
  expect(graph.render(camera)).toMatchObject({
    rendered: false,
    reason: expect.stringContaining("Unmanaged shadow allocations"),
  });
  expect(light.getShadowGenerator()).toBe(shadow);
  expect(shadow.getShadowMap()).toBe(texture);
  shadow.dispose();
  // A native camera pass is unsupported; its detached slot is not.
  const external = new PassPostProcess("external", 1, camera);
  expect(graph.render(camera)).toMatchObject({
    rendered: false,
    reason: expect.stringContaining("Native camera post-processes"),
  });
  external.dispose(camera);
  const target = new RenderTargetTexture("shared view", 32, scene, { generateMipMaps: false, generateDepthBuffer: false });
  camera.outputRenderTarget = target;
  // A target without depth draws through the view's own scene colour and depth, then copies colour into it.
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toEqual(expect.arrayContaining(["Forward objects", "Capture output"]));
  const multisampled = new RenderTargetTexture("multisampled view", 32, scene);
  vi.spyOn(multisampled, "samples", "get").mockReturnValue(4);
  camera.outputRenderTarget = multisampled;
  await expect(graph.prepare(camera)).rejects.toThrow("single-sample 2D color texture");
  camera.outputRenderTarget = null;
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  await new Promise<void>((resolve) =>
    scene.freezeActiveMeshes(false, resolve),
  );
  await expect(graph.prepare(camera)).rejects.toThrow("Frozen active-mesh queues");
  expect(graph.render(camera)).toMatchObject({ rendered: false });
  scene.unfreezeActiveMeshes();
  await new Promise<void>((resolve) =>
    scene.freezeActiveMeshes(false, resolve, undefined, true, true),
  );
  await expect(graph.prepare(camera)).rejects.toThrow("Frozen active-mesh queues");
  scene.unfreezeActiveMeshes();
  graph.dispose();
});

it("disposes task resources after a build failure and can prepare a new graph", async () => {
  const { scene, camera } = host();
  const graph = new ForwardSceneFrameGraph(scene);
  const release = vi.spyOn(FrameGraphObjectRendererTask.prototype, "dispose");
  const record = vi
    .spyOn(FrameGraphObjectRendererTask.prototype, "record")
    .mockImplementationOnce(() => {
      throw new Error("build boundary failure");
    });
  await expect(graph.prepare(camera)).rejects.toThrow("build boundary failure");
  expect(release).toHaveBeenCalledTimes(1);
  expect(scene.frameGraphs).toHaveLength(0);
  expect(scene.activeCamera).toBe(camera);
  record.mockRestore();
  graph.invalidate();
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  graph.dispose();
  expect(release).toHaveBeenCalledTimes(2);
});

it("settles a pending readiness wait when the scene is disposed", async () => {
  const { scene, camera } = host();
  const graph = new ForwardSceneFrameGraph(scene);
  vi.spyOn(FrameGraphObjectRendererTask.prototype, "isReady").mockReturnValue(
    false,
  );
  const prepare = graph.prepare(camera);
  scene.dispose();
  await expect(prepare).rejects.toThrow("disposed");
  expect(scene.frameGraphs).toHaveLength(0);
});

it("refreshes the resized backbuffer dimensions while retaining the object renderer", async () => {
  const options = new NullEngineOptions();
  options.renderWidth = 80;
  options.renderHeight = 64;
  const { scene, camera } = host(new NullEngine(options));
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const renderer = graphRenderers(scene)[0]!;
  const probe = vi.spyOn(renderer, "isReadyForRendering");
  // NullEngine owns no canvas; its options are the actual backbuffer boundary.
  options.renderWidth = 96;
  options.renderHeight = 72;
  expect(graph.render(camera)).toMatchObject({
    rendered: false,
    reason: expect.stringContaining("preparation"),
  });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(probe).toHaveBeenLastCalledWith(96, 72);
  expect(graphRenderers(scene)).toEqual([renderer]);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  graph.dispose();
});

it("renders a scaled view at its scale into own targets whose single output copy fills the backbuffer", async () => {
  const options = new NullEngineOptions();
  options.renderWidth = 80;
  options.renderHeight = 64;
  const { scene, camera } = host(new NullEngine(options));
  const graph = new ForwardSceneFrameGraph(scene);
  const owned = graph as unknown as { graph?: FrameGraph; ownScene?: { color: FrameGraphTextureHandle } };
  const ownSize = () => {
    const texture = owned.ownScene ? owned.graph!.textureManager.getTextureFromHandle(owned.ownScene.color) : null;
    return texture ? [texture.width, texture.height] : null;
  };
  const outputCopies = () => owned.graph!.tasks.filter((task) => task.getClassName() === "FrameGraphCopyToBackbufferColorTask").length;
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(ownSize()).toBeNull();
  expect(outputCopies()).toBe(0);
  setSceneOutputScale(scene, 0.5);
  expect(graph.render(camera)).toMatchObject({ rendered: false, reason: expect.stringContaining("preparation") });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(ownSize()).toEqual([40, 32]);
  expect(outputCopies()).toBe(1);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  setSceneOutputScale(scene, 1);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(ownSize()).toBeNull();
  expect(outputCopies()).toBe(0);
  graph.dispose();
});

it("renders a whole-multiple world at exactly the output's size over the multiple, enlarged nearest-neighbour only when asked", async () => {
  // Native Resolution Scene Layers: a 22 x 12 world enlarged x3 to a 66 x 36 device-pixel backbuffer.
  const options = new NullEngineOptions();
  options.renderWidth = 66;
  options.renderHeight = 36;
  const { engine, scene, camera } = host(new NullEngine(options));
  const graph = new ForwardSceneFrameGraph(scene);
  const owned = graph as unknown as { graph?: FrameGraph; ownScene?: { color: FrameGraphTextureHandle } };
  const ownTexture = () => owned.graph!.textureManager.getTextureFromHandle(owned.ownScene!.color)!;
  const sampling = vi.spyOn(engine, "updateTextureSamplingMode");
  const copySampling = () => sampling.mock.calls.filter(([, texture]) => texture === ownTexture()).map(([mode]) => mode);
  setSceneOutputScale(scene, 1 / 3, { nearest: true });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect([ownTexture().width, ownTexture().height]).toEqual([22, 12]);
  // Graph textures start nearest, but a pooled one keeps the filtering an earlier reader of its memory set.
  engine.updateTextureSamplingMode(Constants.TEXTURE_BILINEAR_SAMPLINGMODE, ownTexture());
  sampling.mockClear();
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  // Nearest for the copy, then the texture's own mode again for any other reader.
  expect(copySampling()).toEqual([Constants.TEXTURE_NEAREST_SAMPLINGMODE, Constants.TEXTURE_BILINEAR_SAMPLINGMODE]);
  expect(ownTexture().samplingMode).toBe(Constants.TEXTURE_BILINEAR_SAMPLINGMODE);
  // The same scale without `nearest` (a Resolution Scale below the output) keeps Babylon's filtered copy.
  sampling.mockClear();
  setSceneOutputScale(scene, 1 / 3);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(copySampling()).toEqual([]);
  graph.dispose();
});

it("ends a scaled view's upscale at the view's size, one copy filling the output, and at the output under `fsrdebug output device`", async () => {
  const options = new NullEngineOptions();
  options.renderWidth = 80;
  options.renderHeight = 64;
  const { scene, camera } = host(new NullEngine(options));
  // The backbuffer keeps 80 x 64 for Scene Layers; the world's view is 40 x 32 and renders at half of that.
  setSceneOutputScale(scene, 0.5);
  updateSceneRenderingSettings(scene, { mode: "pbr", effects: { ...DEFAULT_RENDER_EFFECTS, upscaling: { ...DEFAULT_RENDER_EFFECTS.upscaling, enabled: true, renderScale: 0.5 } } });
  const graph = new ForwardSceneFrameGraph(scene);
  const owned = graph as unknown as { graph?: FrameGraph };
  const upscaled = () => {
    const task = owned.graph!.tasks.find((entry) => entry.name === "Scene Effects FSR Upscale") as unknown as { targetTexture: FrameGraphTextureHandle };
    const size = owned.graph!.textureManager.getTextureDescription(task.targetTexture).size;
    return [size.width, size.height];
  };
  const outputCopies = () => owned.graph!.tasks.filter((task) => task.getClassName() === "FrameGraphCopyToBackbufferColorTask").map((task) => task.name);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  // The default: upscaled and sharpened to the view's size, one copy filling the output.
  expect(upscaled()).toEqual([40, 32]);
  expect(outputCopies()).toEqual(["Scene post-process output"]);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(setSceneFsrOutputDebug(scene, "device")).toBe(true);
  expect(setSceneFsrOutputDebug(scene, "device")).toBe(false);
  // The prepared graph is stale.
  expect(graph.render(camera)).toMatchObject({ rendered: false });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  // Upscaled to the output, whose sharpening writes it; no copy.
  expect(upscaled()).toEqual([80, 64]);
  expect(outputCopies()).toEqual([]);
  expect(setSceneFsrOutputDebug(scene, "view")).toBe(true);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(upscaled()).toEqual([40, 32]);
  // A view as large as its output has nothing to end early.
  setSceneOutputScale(scene, 1);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(upscaled()).toEqual([80, 64]);
  expect(outputCopies()).toEqual([]);
  graph.dispose();
});

it("multisamples a scaled view's own targets at its scale and resolves them through its single output copy", async () => {
  const options = new NullEngineOptions();
  options.renderWidth = 80;
  options.renderHeight = 64;
  const { engine, scene, camera } = host(new NullEngine(options));
  engine.getCaps().maxMSAASamples = 4;
  // A world view at the default Medium tier: MSAA 2x.
  allowSceneScreenShadows(scene, () => false);
  setSceneOutputScale(scene, 0.5);
  const graph = new ForwardSceneFrameGraph(scene);
  const owned = graph as unknown as { graph?: FrameGraph; ownScene?: { color: FrameGraphTextureHandle } };
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const description = owned.graph!.textureManager.getTextureDescription(owned.ownScene!.color);
  expect([description.size.width, description.size.height, description.options.samples]).toEqual([40, 32, 2]);
  expect(owned.graph!.tasks.filter((task) => task.getClassName() === "FrameGraphCopyToBackbufferColorTask").map((task) => task.name))
    .toEqual(["Multisample output"]);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  graph.dispose();
});

it("draws the Atmosphere's sky after the view's opaque visuals and before its blended ones", async () => {
  const { scene, camera } = host();
  new DirectionalLight("sun", new Vector3(0, -1, 1).normalize(), scene);
  createSkyboxMeshFor(scene, "sky", parseSkyboxProperties({ clouds: 0 }));
  // NullEngine uploads no texture.
  for (const texture of scene.textures) vi.spyOn(texture, "isReady").mockReturnValue(true);
  const glass = MeshBuilder.CreateBox("glass", {}, scene);
  const solid = MeshBuilder.CreateBox("solid", {}, scene);
  for (const mesh of [glass, solid]) {
    mesh.material = new StandardMaterial(mesh.name, scene);
    mesh.renderingGroupId = RENDERING_GROUP.world;
  }
  glass.material!.alpha = 0.5;
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const drawn: string[] = [];
  const render = SubMesh.prototype.render;
  vi.spyOn(SubMesh.prototype, "render").mockImplementation(function (this: SubMesh, ...args) {
    drawn.push(this.getMesh().name);
    return render.apply(this, args);
  });
  for (let frame = 0; frame < 2; frame += 1) {
    drawn.length = 0;
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    expect(drawn).toEqual(["solid", "sky", "glass"]);
  }
  graph.dispose();
});

it("draws Play particle systems on graph frames", async () => {
  const { scene, camera } = host();
  scene.performancePriority = ScenePerformancePriority.Intermediate;
  const material = new NodeMaterial("particle", scene);
  material.mode = NodeMaterialModes.Particle;
  material.createEffectForParticles = () => {};
  const service = new ParticleService({
    scene,
    gpuSupported: false,
    statsScope: "local",
    acquireMaterial: (_guid, owner) => ({ key: owner.instanceKey, resource: material, ready: undefined, release: () => {} }),
  });
  service.setLibrary({
    emitters: new Map([["emitter", { kind: "basic", payload: normalizeParticleEmitterPayload({ render: { materialGuid: "mat" } }) }]]),
    systems: new Map([["system", { emitterGuids: ["emitter"], space: "world", previewSkybox: true }]]),
  });
  service.handleCommand({ type: "assignParticle", slotId: 1, actorGuid: "fx", componentId: "particle-1",
    particleSystemGuid: "system", play: true });
  const system = scene.particleSystems[0]!;
  // NullEngine uploads no texture and compiles no particle effect: stub only readiness and the native draw. A system
  // starts once it is ready to draw.
  vi.spyOn(system.particleTexture!, "isReady").mockReturnValue(true);
  vi.spyOn(system, "isReady").mockReturnValue(true);
  await vi.waitFor(() => expect(system.isStarted()).toBe(true));
  const draw = vi.spyOn(system, "render").mockReturnValue(0);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  for (let frame = 0; frame < 3; frame += 1) expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  // Babylon draws a particle system only when its emitter survives the graph's Cull Objects task.
  expect(draw).toHaveBeenCalledTimes(3);
  // Babylon takes a disposed particle system out of the Scene without announcing it. It leaves nothing to compile:
  // the frames after it probe nothing.
  const probed = graph.strictReadinessChecks;
  service.dispose();
  expect(scene.particleSystems).toHaveLength(0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  for (let frame = 0; frame < 3; frame += 1) expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(graph.strictReadinessChecks).toBe(probed);
  graph.dispose();
});

it("draws a transparent depth pre-pass with its depth-only variant and the colour pass with the full one, frozen or not", async () => {
  const priorities = [ScenePerformancePriority.BackwardCompatible, ScenePerformancePriority.Intermediate];
  const path = "frameGraph";
  for (const priority of priorities) {
    const { engine, scene, camera } = host();
    scene.performancePriority = priority;
    const glass = MeshBuilder.CreateBox("glass", {}, scene);
    const material = new PBRMaterial("glass", scene);
    material.alpha = 0.5;
    material.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    material.needDepthPrePass = true;
    glass.material = material;
    /** Each completed draw of `glass`: its colour writes and whether the effect it bound is the depth-only variant. */
    const draws: string[] = [];
    glass.onAfterRenderObservable.add(() => {
      const depthOnly = glass.subMeshes[0]!.effect?.defines.includes("#define DEPTHPREPASS\n");
      draws.push(`${engine.getColorWrite() ? "colour" : "depth"}:${depthOnly ? "depth-only" : "full"}`);
    });
    const graph = new ForwardSceneFrameGraph(scene);
    const created = vi.spyOn(engine, "createEffect");
    expect(await graph.prepare(camera)).toMatchObject({ path });
    // The graph's strict readiness probe compiles the depth-only variant too, before the first presented frame.
    expect(created.mock.results.some(({ value }) => value.defines.includes("#define DEPTHPREPASS\n"))).toBe(true);
    const frame = () => {
      draws.length = 0;
      expect(graph.render(camera)).toMatchObject({ path });
      return [...draws];
    };
    const expected = ["depth:depth-only", "colour:full"];
    await vi.waitFor(() => expect(frame()).toEqual(expected));
    expect(material.isFrozen).toBe(priority === ScenePerformancePriority.Intermediate);
    // Steady frames prepare no effect: each variant keeps its own draw wrapper.
    created.mockClear();
    for (let i = 0; i < 3; i++) expect(frame()).toEqual(expected);
    expect(created).not.toHaveBeenCalled();
    // A frozen Play material re-prepares only when marked dirty (a define change outside a readiness probe):
    // each draw re-prepares its own variant instead of the colour pass inheriting the depth-only one.
    material.markDirty(true);
    for (let i = 0; i < 3; i++) expect(frame()).toEqual(expected);
    graph.dispose();
  }
});

it("resizes settings-only effect targets together with the output depth", async () => {
  const options = new NullEngineOptions();
  options.renderWidth = 480;
  options.renderHeight = 270;
  const { scene, camera } = host(new NullEngine(options));
  setTierFxaa(scene, true);
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    for (const [width, height] of [[480, 270], [384, 216], [240, 135], [480, 270]]) {
      options.renderWidth = width!;
      options.renderHeight = height!;
      // buildAsync validates the actual color/depth dimensions. A stale effect
      // target would latch a native fallback and silently lose the graph.
      expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
      expect(graph.taskNames()).toContain("Scene Effects FXAA");
      expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    }
  } finally { graph.dispose(); }
});

it("skips strict readiness probes on unchanged frames after admission", async () => {
  const { scene, camera } = host();
  MeshBuilder.CreateBox("box", {}, scene);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  const checks = graph.strictReadinessChecks;
  for (let frame = 0; frame < 20; frame += 1)
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(graph.strictReadinessChecks).toBe(checks);
  graph.dispose();
});

it("adds up the time its strict readiness checks take, once its diagnostics were read", async () => {
  const { scene, camera } = host();
  MeshBuilder.CreateBox("box", {}, scene);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  // A clock that moves 3 ms every time it is read: each timed check reads it at its start and its end.
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 3));
  try {
    // Before a reader asks, checks are counted and not timed.
    graph.markReadinessDirty();
    expect(graph.sceneStrictlyReady(camera)).toBe(true);
    const before = graph.diagnostics();
    expect(before.readinessProbeMs).toBe(0);
    graph.markReadinessDirty();
    expect(graph.sceneStrictlyReady(camera)).toBe(true);
    // An unchanged Scene is not checked again.
    expect(graph.sceneStrictlyReady(camera)).toBe(true);
    const after = graph.diagnostics();
    expect(after.strictReadinessChecks - before.strictReadinessChecks).toBe(1);
    expect(after.readinessProbeMs).toBeGreaterThanOrEqual(3);
    expect(after.readinessProbeMs % 3).toBe(0);
  } finally {
    clock.mockRestore();
    graph.dispose();
  }
});

it("counts why each strict readiness check ran, once its diagnostics were read", async () => {
  const { scene, camera } = host();
  MeshBuilder.CreateBox("box", {}, scene);
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    // Before a reader asks, nothing is recorded.
    graph.markReadinessDirty("renderSettings");
    expect(graph.sceneStrictlyReady(camera)).toBe(true);
    expect(graph.diagnostics().readinessProbeReasons).toEqual({});
    MeshBuilder.CreateBox("added", {}, scene);
    // Babylon announces an added mesh in a later task.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const checks = graph.strictReadinessChecks;
    expect(graph.sceneStrictlyReady(camera)).toBe(true);
    expect(graph.strictReadinessChecks).toBe(checks + 1);
    const after = graph.diagnostics();
    expect(after.readinessProbeReasons.meshAdded).toBe(1);
    expect(after.readinessProbeReasons.renderSettings).toBeUndefined();
    // A passing check clears the reasons: an unchanged Scene adds none.
    expect(graph.sceneStrictlyReady(camera)).toBe(true);
    expect(graph.diagnostics().readinessProbeReasons).toEqual(after.readinessProbeReasons);
  } finally {
    graph.dispose();
  }
});

it("counts a failed strict readiness check once for each pending reason, until one passes", async () => {
  const { scene, camera } = host();
  const mesh = MeshBuilder.CreateBox("box", {}, scene);
  const material = new StandardMaterial("stubbed", scene);
  mesh.material = material;
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    graph.diagnostics();
    const probe = vi.spyOn(material, "isReadyForSubMesh").mockReturnValue(false);
    graph.markReadinessDirty("materialParameters");
    expect(graph.sceneStrictlyReady(camera)).toBe(false);
    expect(graph.sceneStrictlyReady(camera)).toBe(false);
    probe.mockRestore();
    await vi.waitFor(() => expect(graph.sceneStrictlyReady(camera)).toBe(true));
    const counted = graph.diagnostics();
    expect(counted.failedReadinessProbes).toBeGreaterThanOrEqual(2);
    expect(counted.readinessProbeReasons.materialParameters).toBe(counted.failedReadinessProbes + 1);
  } finally {
    graph.dispose();
  }
});

it("names what a failed strict readiness check found unready, once a reader asked", async () => {
  const { scene, camera } = host();
  const mesh = MeshBuilder.CreateBox("box", {}, scene);
  const material = new StandardMaterial("stubbed", scene);
  mesh.material = material;
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    expect(graph.diagnostics().readinessBlockers).toEqual([]);
    const probe = vi.spyOn(material, "isReadyForSubMesh").mockReturnValue(false);
    graph.markReadinessDirty("materialParameters");
    expect(graph.sceneStrictlyReady(camera)).toBe(false);
    probe.mockRestore();
    const failed = graph.diagnostics().readinessBlockers;
    expect(failed[0]).toBe('mesh "box" (Material "stubbed"): it requested no Effect');
    // The check that passes afterwards leaves the last failure's names for the reader.
    await vi.waitFor(() => expect(graph.sceneStrictlyReady(camera)).toBe(true));
    expect(graph.diagnostics().readinessBlockers).toEqual(failed);
  } finally {
    graph.dispose();
  }
});

it("counts a strict readiness check run only for a pending variant swap as a swap recheck", async () => {
  const { scene, camera } = host();
  const mesh = MeshBuilder.CreateBox("box", {}, scene);
  const material = new StandardMaterial("swapping", scene);
  mesh.material = material;
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    graph.diagnostics();
    // A steady frame's check finds the mesh still drawing its previous Effect while its new variant compiles.
    const ready = material.isReadyForSubMesh.bind(material);
    const swapping = vi.spyOn(material, "isReadyForSubMesh").mockImplementation((...args) => {
      noteVariantSwap();
      return ready(...args);
    });
    graph.markReadinessDirty("lightEnabled");
    expect(probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera))).toBe(true);
    swapping.mockRestore();
    const marked = graph.diagnostics();
    expect(marked).toMatchObject({ readinessProbeReasons: { lightEnabled: 1 }, readinessSwapRechecks: 0 });
    // The next steady frame checks again with nothing marked, only because the swap was pending.
    graph.recheckVariantSwaps();
    expect(probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera))).toBe(true);
    const rechecked = graph.diagnostics();
    expect(rechecked.strictReadinessChecks).toBe(marked.strictReadinessChecks + 1);
    expect(rechecked.readinessSwapRechecks).toBe(1);
    expect(rechecked.readinessProbeReasons).toEqual(marked.readinessProbeReasons);
  } finally {
    graph.dispose();
  }
});

it.each([["the swapping mesh is named", true], ["something no mesh names waits too", false]])("asks a steady frame's next probe for the pending swaps alone only when %s", async (_case, named) => {
  const { scene, camera } = host();
  const [kept, swapping] = ["kept", "swapping"].map((name) => {
    const mesh = MeshBuilder.CreateBox(name, {}, scene);
    mesh.material = new StandardMaterial(name, scene);
    return mesh;
  });
  const graph = new ForwardSceneFrameGraph(scene);
  const steady = () => probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera));
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    const ready = swapping!.material!.isReadyForSubMesh.bind(swapping!.material);
    const probed = vi.spyOn(swapping!.material!, "isReadyForSubMesh").mockImplementation((...args) => {
      noteVariantSwap(swapping!);
      if (!named) noteVariantSwap();
      return ready(...args);
    });
    graph.markReadinessDirty("lightEnabled");
    expect(steady()).toBe(true);
    // The swap goes on for two more frames, then the new variant draws.
    const others = vi.spyOn(kept!.material!, "isReadyForSubMesh");
    for (let frame = 0; frame < 2; frame += 1) {
      probed.mockClear();
      others.mockClear();
      graph.recheckVariantSwaps();
      expect(steady()).toBe(true);
      expect(probed).toHaveBeenCalled();
      expect(others.mock.calls.length > 0).toBe(!named);
    }
    probed.mockImplementation(ready);
    graph.recheckVariantSwaps();
    expect(steady()).toBe(true);
    // Nothing is pending any more: an unchanged frame probes nothing.
    const checks = graph.strictReadinessChecks;
    graph.recheckVariantSwaps();
    expect(steady()).toBe(true);
    expect(graph.strictReadinessChecks).toBe(checks);
  } finally {
    graph.dispose();
  }
});

it("skips strict readiness probes on unchanged frames in CEL mode", async () => {
  const { scene, camera } = host();
  const mesh = MeshBuilder.CreateBox("box", {}, scene);
  mesh.material = new StandardMaterial("pbr", scene);
  setSceneRenderSettings(scene, { mode: "cel" });
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  // The CEL-wrapped material may need an asynchronous first compile before
  // the strict probe admits the scene and caches.
  await vi.waitFor(() => {
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  });
  const checks = graph.strictReadinessChecks;
  for (let frame = 0; frame < 20; frame += 1)
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(graph.strictReadinessChecks).toBe(checks);
  graph.dispose();
});

it("re-probes strict readiness exactly once after each invalidating change", async () => {
  const { scene, camera } = host();
  const mesh = MeshBuilder.CreateBox("box", {}, scene);
  const light = new PointLight("light", Vector3.Up(), scene);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  const expectOneCheck = async (mutate: () => void) => {
    const before = graph.strictReadinessChecks;
    mutate();
    // A changed material/light variant may compile asynchronously. While the
    // strict probe reports unready each render runs exactly one probe and
    // falls back; the first ready frame re-admits and caches again.
    let frames = 0;
    let probes = 0;
    await vi.waitFor(() => {
      const checks = graph.strictReadinessChecks;
      expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
      probes += graph.strictReadinessChecks - checks;
      frames += 1;
    });
    expect(probes).toBe(frames);
    expect(probes).toBeGreaterThan(0);
    expect(graph.strictReadinessChecks).toBeGreaterThan(before);
    const admitted = graph.strictReadinessChecks;
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    expect(graph.strictReadinessChecks).toBe(admitted);
  };
  await expectOneCheck(() => {
    MeshBuilder.CreateBox("added", {}, scene);
  });
  await expectOneCheck(() => {
    mesh.material = new StandardMaterial("replacement", scene);
  });
  await expectOneCheck(() => light.setEnabled(false));
  await expectOneCheck(() => graph.invalidate());
  graph.dispose();
});

it("asks no mesh for a GPU particle system that joins, plays and leaves, whose tables only its own programs read", async () => {
  const { engine, scene, camera } = host();
  vi.spyOn(engine, "getCaps").mockReturnValue({ ...engine.getCaps(), supportTransformFeedbacks: true });
  const kept = MeshBuilder.CreateBox("kept", {}, scene);
  kept.material = new StandardMaterial("kept", scene);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  const asked = vi.spyOn(kept.material, "isReadyForSubMesh");
  const steady = async () => {
    // Past the task on which Babylon announces what was added.
    await new Promise((resolve) => setTimeout(resolve, 20));
    asked.mockClear();
    expect(probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera))).toBe(true);
    expect(asked).not.toHaveBeenCalled();
  };
  const textures = scene.textures.length;
  const system = createBabylonParticleSystem("burst", scene, 16, true) as GPUParticleSystem;
  system.addColorGradient(0, new Color4(1, 1, 1, 1));
  system.addColorGradient(1, new Color4(1, 1, 1, 0));
  system.addSizeGradient(0, 1);
  system.addSizeGradient(1, 0);
  await steady();
  // Its gradient tables are baked as it first plays.
  const made = scene.textures.length;
  system._recreateUpdateEffect();
  expect(scene.textures.length).toBe(made + 2);
  await steady();
  system.dispose();
  expect(scene.textures.length).toBe(textures);
  await steady();
  graph.dispose();
});

it("probes nothing for what leaves the Scene, nor for a particle system's readiness placeholder", async () => {
  const { scene, camera } = host();
  MeshBuilder.CreateBox("kept", {}, scene);
  const leaving = MeshBuilder.CreateBox("leaving", {}, scene);
  const source = MeshBuilder.CreateBox("source", {}, scene);
  const instance = source.createInstance("instance");
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  const probesOver = async (change: () => void) => {
    const before = graph.strictReadinessChecks;
    change();
    // Past the task on which Babylon announces what was added.
    await new Promise((resolve) => setTimeout(resolve, 20));
    for (let frame = 0; frame < 3; frame += 1) expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    return graph.strictReadinessChecks - before;
  };
  // A mesh that leaves needs nothing compiled.
  expect(await probesOver(() => leaving.dispose())).toBe(0);
  // The placeholder a particle system holds for Babylon's own readiness is drawn by nothing.
  let placeholder!: BaseTexture;
  expect(await probesOver(() => { placeholder = createParticleReadinessTexture(scene); })).toBe(0);
  expect(await probesOver(() => placeholder.dispose())).toBe(0);
  // An instance that leaves can change the variant its source's batch draws with (here: without instancing again).
  let before = graph.strictReadinessChecks;
  instance.dispose();
  await vi.waitFor(() => expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true }));
  expect(graph.strictReadinessChecks).toBeGreaterThan(before);
  // Any other texture may be one a Material is about to sample.
  before = graph.strictReadinessChecks;
  RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
  graph.render(camera);
  expect(graph.strictReadinessChecks).toBe(before + 1);
  graph.dispose();
});

it("asks nothing for a new mesh that draws nothing, until it draws", async () => {
  const { scene, camera } = host();
  MeshBuilder.CreateBox("kept", {}, scene);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  const steady = () => probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera));
  const before = graph.strictReadinessChecks;
  // One a frame draws before Babylon announces it (the Scene's mesh count gives it away), and one announced first.
  const early = new Mesh("early", scene);
  expect(steady()).toBe(true);
  const late = new Mesh("late", scene);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(steady()).toBe(true);
  expect(graph.strictReadinessChecks).toBe(before);
  // Each is asked before it draws, in the frame it has geometry.
  for (const [index, mesh] of [early, late].entries()) {
    MeshBuilder.CreateBox("shape", {}, scene).geometry!.applyToMesh(mesh);
    const asked = vi.spyOn(scene.defaultMaterial, "isReadyForSubMesh");
    expect(steady(), `mesh ${index}`).toBe(true);
    expect(asked.mock.calls.some(([, subMesh]) => subMesh === mesh.subMeshes[0]), `mesh ${index}`).toBe(true);
    asked.mockRestore();
  }
  graph.dispose();
});

it("asks nothing for a particle system a steady frame spawns, which draws once it is ready, and waits for one elsewhere", async () => {
  const { scene, camera } = host();
  MeshBuilder.CreateBox("kept", {}, scene);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  const system = (name: string) => {
    const spawned = new ParticleSystem(name, 4, scene);
    spawned.emitter = new Mesh(`${name} place`, scene);
    vi.spyOn(spawned, "isReady").mockReturnValue(false);
    return spawned;
  };
  const before = graph.strictReadinessChecks;
  system("spawned");
  expect(probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera))).toBe(true);
  expect(graph.strictReadinessChecks).toBe(before);
  // A load or a presentation still waits for the systems it adds.
  const loaded = system("loaded");
  expect(graph.sceneStrictlyReady(camera)).toBe(false);
  expect(loaded.isReady).toHaveBeenCalled();
  graph.dispose();
});

it("probes once for a mesh it found before Babylon announced it, and still for one added as another leaves", async () => {
  const { scene, camera } = host();
  const first = MeshBuilder.CreateBox("first", {}, scene);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  // Drawn before the announcement: the Scene's mesh count gives the new mesh away, and it is probed until ready.
  MeshBuilder.CreateBox("added", {}, scene);
  let probed = graph.strictReadinessChecks;
  graph.render(camera);
  expect(graph.strictReadinessChecks).toBeGreaterThan(probed);
  // The announcement, a task later, finds it probed.
  await vi.waitFor(() => expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true }));
  probed = graph.strictReadinessChecks;
  await new Promise((resolve) => setTimeout(resolve, 20));
  for (let frame = 0; frame < 3; frame += 1) expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(graph.strictReadinessChecks).toBe(probed);
  // One mesh joins as another leaves: the count is what it was, and the new mesh is still probed.
  MeshBuilder.CreateBox("swapped in", {}, scene);
  first.dispose();
  graph.render(camera);
  expect(graph.strictReadinessChecks).toBeGreaterThan(probed);
  graph.dispose();
});

it("asks only the meshes a change named in a steady frame, and every mesh otherwise", async () => {
  const { scene, camera } = host();
  const kept = MeshBuilder.CreateBox("kept", {}, scene);
  const keptMaterial = kept.material = new StandardMaterial("kept", scene);
  const spawnedMaterial = new StandardMaterial("spawned", scene);
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    graph.diagnostics();
    const askedKept = vi.spyOn(keptMaterial, "isReadyForSubMesh");
    // The spawned mesh's first variant compiles over its first probes.
    let compiling = true;
    const compiled = spawnedMaterial.isReadyForSubMesh.bind(spawnedMaterial);
    const askedSpawned = vi.spyOn(spawnedMaterial, "isReadyForSubMesh").mockImplementation((...args) => !compiling && compiled(...args));
    const steadyProbe = () => {
      askedKept.mockClear();
      askedSpawned.mockClear();
      return probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera));
    };
    const scoped = () => graph.diagnostics().scopedReadinessProbes;

    // A spawned mesh: the Scene's mesh count gives it away, and only it is asked.
    const spawned = MeshBuilder.CreateBox("spawned", {}, scene);
    spawned.material = spawnedMaterial;
    expect(steadyProbe()).toBe(true);
    expect(askedSpawned).toHaveBeenCalled();
    expect(askedKept).not.toHaveBeenCalled();
    expect(scoped()).toBe(1);
    // It was hidden while its first variant compiles: the rechecks that reveal it ask it alone too.
    expect(isRevealPending(spawned)).toBe(true);
    graph.recheckVariantSwaps();
    expect(steadyProbe()).toBe(true);
    expect(askedSpawned).toHaveBeenCalled();
    expect(askedKept).not.toHaveBeenCalled();
    expect(isRevealPending(spawned)).toBe(true);
    compiling = false;
    await vi.waitFor(() => {
      graph.recheckVariantSwaps();
      expect(steadyProbe()).toBe(true);
      expect(isRevealPending(spawned)).toBe(false);
    });
    // The steady frame after the reveal finds no swap pending; Babylon's announcement of the mesh then marks nothing.
    graph.recheckVariantSwaps();
    expect(steadyProbe()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    const settled = scoped();

    // A change that names no mesh (a particle system's Material, a readiness check) asks none.
    scene.addIsReadyCheck({ isReady: () => true });
    expect(steadyProbe()).toBe(true);
    expect(askedKept).not.toHaveBeenCalled();
    expect(askedSpawned).not.toHaveBeenCalled();
    expect(scoped()).toBe(settled);

    // Another Material on one mesh asks that mesh alone, before it draws with it.
    const swapped = new StandardMaterial("swapped", scene);
    expect(steadyProbe()).toBe(true);
    const askedSwapped = vi.spyOn(swapped, "isReadyForSubMesh");
    const beforeSwap = scoped();
    askedKept.mockClear();
    spawned.material = swapped;
    expect(probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera))).toBe(true);
    expect(askedSwapped).toHaveBeenCalled();
    expect(askedKept).not.toHaveBeenCalled();
    expect(scoped()).toBe(beforeSwap + 1);
    spawned.material = spawnedMaterial;
    expect(steadyProbe()).toBe(true);
    const named = scoped();

    // A change that can touch any mesh asks them all, also when one that named its meshes came first.
    graph.markReadinessDirty("meshAdded", [spawned]);
    graph.markReadinessDirty("renderSettings");
    expect(steadyProbe()).toBe(true);
    expect(askedKept).toHaveBeenCalled();
    expect(askedSpawned).toHaveBeenCalled();
    // So does a probe that tolerates no swap: a load, a preparation, a capture.
    graph.markReadinessDirty("meshAdded", [spawned]);
    askedKept.mockClear();
    expect(graph.sceneStrictlyReady(camera)).toBe(true);
    expect(askedKept).toHaveBeenCalled();
    expect(scoped()).toBe(named);
  } finally {
    graph.dispose();
  }
});

it("walks no pass in a steady frame for a particle effect that began or ended its preparation", async () => {
  const { scene, camera } = host();
  MeshBuilder.CreateBox("kept", {}, scene).material = new StandardMaterial("kept", scene);
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    const steadyProbe = () => probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera));
    const walks = graph.strictReadinessChecks, scoped = graph.diagnostics().scopedReadinessProbes;
    // An effect that prepares: a steady frame passes over its own check, and draws.
    const preparing = toleratedInSteadyFrames({ isReady: () => false });
    scene.addIsReadyCheck(preparing);
    graph.markReadinessDirty("particlePreparation", []);
    expect(steadyProbe()).toBe(true);
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    scene.removeIsReadyCheck(preparing);
    graph.markReadinessDirty("particlePrepared", []);
    expect(steadyProbe()).toBe(true);
    expect(graph.strictReadinessChecks).toBe(walks);
    // Nor is one counted: reports print the scoped probes as a part of the strict ones.
    expect(graph.diagnostics().scopedReadinessProbes).toBe(scoped);
    // Anyone else's check still holds the frame until it is ready.
    let ready = false;
    const other = { isReady: () => ready };
    scene.addIsReadyCheck(other);
    expect(steadyProbe()).toBe(false);
    ready = true;
    expect(steadyProbe()).toBe(true);
    // A load waits for the effect, so it asks every pass.
    scene.addIsReadyCheck(preparing);
    graph.markReadinessDirty("particlePreparation", []);
    const before = graph.strictReadinessChecks;
    expect(graph.sceneStrictlyReady(camera)).toBe(false);
    expect(graph.strictReadinessChecks).toBe(before + 1);
  } finally {
    graph.dispose();
  }
});

// The walk a starting effect caused waited for whatever the Scene was still loading. Verification still runs it, so both
// ways are held here: to have the frames held again, `asksNothing` asks `getWaitingItemsCount` too and `draws` is false.
it.each([
  { walk: "leaves out", verify: false, draws: true },
  { walk: "runs", verify: true, draws: false },
])("with a Model still being read as an effect starts, draws on: $draws, in a view that $walk the walk", async ({ verify, draws }) => {
  const { scene, camera } = host();
  MeshBuilder.CreateBox("kept", {}, scene).material = new StandardMaterial("kept", scene);
  const graph = new ForwardSceneFrameGraph(scene);
  verifyScopedReadinessProbes(verify);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    const steadyFrame = () => probeVariantSwaps(true, () => graph.render(camera)).rendered !== false;
    expect(steadyFrame()).toBe(true);
    // As Babylon's loader notes a file it reads into the live Scene: pending data, and no mark.
    const reading = {};
    scene.addPendingData(reading);
    expect(steadyFrame()).toBe(true);
    graph.markReadinessDirty("particlePreparation", []);
    // Not one frame but every one, until the file is read.
    expect([steadyFrame(), steadyFrame(), steadyFrame()]).toEqual([draws, draws, draws]);
    // A load waits for the file either way.
    graph.markReadinessDirty("particlePrepared", []);
    expect(graph.sceneStrictlyReady(camera)).toBe(false);
    scene.removePendingData(reading);
    expect(steadyFrame()).toBe(true);
    expect(graph.sceneStrictlyReady(camera)).toBe(true);
  } finally {
    verifyScopedReadinessProbes(false);
    graph.dispose();
  }
});

it("keeps what a view knows of a mesh in one weak entry", async () => {
  const { scene, camera } = host();
  const graph = new ForwardSceneFrameGraph(scene);
  const meshes = ["first", "second", "third"].map((name) => MeshBuilder.CreateBox(name, {}, scene));
  const tables = new Map<object, Set<object>>();
  const note = (table: object, key: object) => { if (meshes.includes(key as typeof meshes[number])) tables.set(key, (tables.get(key) ?? new Set()).add(table)); };
  const set = WeakMap.prototype.set, add = WeakSet.prototype.add;
  vi.spyOn(WeakMap.prototype, "set").mockImplementation(function (this: WeakMap<WeakKey, unknown>, key, value) { note(this, key as object); return set.call(this, key, value); });
  vi.spyOn(WeakSet.prototype, "add").mockImplementation(function (this: WeakSet<WeakKey>, key) { note(this, key as object); return add.call(this, key); });
  const second = new ForwardSceneFrameGraph(scene);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    // Hidden and shown again, so that every fact a view keeps of a mesh is written.
    meshes[0]!.isVisible = false;
    graph.render(camera);
    meshes[0]!.isVisible = true;
    graph.render(camera);
    // WebKit walks every weak entry at each collection, so each table of its own for a mesh makes them all longer: one
    // that the modules share, and one for each of the two views.
    for (const mesh of meshes) expect(tables.get(mesh)!.size).toBeLessThanOrEqual(3);
  } finally {
    vi.restoreAllMocks();
    second.dispose();
    graph.dispose();
  }
});

it("limits a strict probe to the meshes a change named, for a view that asked for it (a Scene Layer)", async () => {
  const { scene, camera } = host();
  const kept = MeshBuilder.CreateBox("kept", {}, scene);
  const keptMaterial = kept.material = new StandardMaterial("kept", scene);
  const changed = MeshBuilder.CreateBox("changed", {}, scene);
  const changedMaterial = changed.material = new StandardMaterial("changed", scene);
  const graph = new ForwardSceneFrameGraph(scene, { scopedStrictProbes: true });
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    graph.diagnostics();
    const askedKept = vi.spyOn(keptMaterial, "isReadyForSubMesh");
    let ready = true;
    const own = changedMaterial.isReadyForSubMesh.bind(changedMaterial);
    const askedChanged = vi.spyOn(changedMaterial, "isReadyForSubMesh").mockImplementation((...args) => ready && own(...args));
    // A visual whose style starts to blend: its meshes are asked, no other.
    graph.markReadinessDirty("layerStyle", [changed]);
    expect(graph.sceneStrictlyReady(camera)).toBe(true);
    expect(askedChanged).toHaveBeenCalled();
    expect(askedKept).not.toHaveBeenCalled();
    expect(graph.diagnostics().scopedReadinessProbes).toBe(1);
    // A named mesh that is not ready holds the view, as in any strict probe, until it is.
    ready = false;
    graph.markReadinessDirty("layerStyle", [changed]);
    expect(graph.sceneStrictlyReady(camera)).toBe(false);
    expect(askedKept).not.toHaveBeenCalled();
    ready = true;
    await vi.waitFor(() => expect(graph.sceneStrictlyReady(camera)).toBe(true));
    // A change that can touch any mesh asks them all.
    askedKept.mockClear();
    graph.markReadinessDirty("renderSettings");
    expect(graph.sceneStrictlyReady(camera)).toBe(true);
    expect(askedKept).toHaveBeenCalled();
  } finally {
    graph.dispose();
  }
});

it("follows no mesh that left the Scene before Babylon announced it", async () => {
  const { scene, camera } = host();
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    // A visual made and replaced in one frame (a pool group's source, a label redrawn): Babylon announces the
    // addition on a later task, after the mesh was disposed.
    const replaced = MeshBuilder.CreateBox("replaced", {}, scene);
    replaced.dispose();
    const kept = MeshBuilder.CreateBox("kept", {}, scene);
    await vi.waitFor(() => expect(kept.onMaterialChangedObservable.hasObservers()).toBe(true));
    // Watching the disposed mesh would keep it, and the graph's observer on it, for the rest of the session.
    expect(replaced.onMaterialChangedObservable.hasObservers()).toBe(false);
  } finally {
    graph.dispose();
  }
});

it("asks a source's batch when an instance leaves or joins it, and no other mesh", async () => {
  const { scene, camera } = host();
  const kept = MeshBuilder.CreateBox("kept", {}, scene);
  const keptMaterial = kept.material = new StandardMaterial("kept", scene);
  const source = MeshBuilder.CreateBox("source", {}, scene);
  const sourceMaterial = source.material = new StandardMaterial("source", scene);
  source.createInstance("first");
  const leaving = source.createInstance("leaving");
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    graph.diagnostics();
    const askedKept = vi.spyOn(keptMaterial, "isReadyForSubMesh");
    const askedSource = vi.spyOn(sourceMaterial, "isReadyForSubMesh");
    // An instance that leaves: the batch it leaves can draw with another variant.
    leaving.dispose();
    expect(probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera))).toBe(true);
    expect(askedSource).toHaveBeenCalled();
    expect(askedKept).not.toHaveBeenCalled();
    expect(graph.diagnostics().scopedReadinessProbes).toBe(1);
    // An instance that joins.
    askedSource.mockClear();
    source.createInstance("second");
    expect(probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera))).toBe(true);
    expect(askedSource).toHaveBeenCalled();
    expect(askedKept).not.toHaveBeenCalled();
  } finally {
    graph.dispose();
  }
});

it("counts a scoped probe that a probe of every mesh disagrees with, while verifying", async () => {
  const { scene, camera } = host();
  const kept = MeshBuilder.CreateBox("kept", {}, scene);
  const keptMaterial = kept.material = new StandardMaterial("kept", scene);
  // A twin drawing the point-cloud variant from the start: the Engine holds it.
  const twin = MeshBuilder.CreateBox("twin", {}, scene);
  const twinMaterial = twin.material = new StandardMaterial("twin", scene);
  twinMaterial.pointsCloud = true;
  const graph = new ForwardSceneFrameGraph(scene);
  verifyScopedReadinessProbes(true);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    graph.diagnostics();
    const steadyProbe = () => probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera));
    // A scoped mark for a change that touched no other mesh: the probe of every mesh agrees.
    graph.markReadinessDirty("particleBind", []);
    expect(steadyProbe()).toBe(true);
    expect(graph.diagnostics()).toMatchObject({ scopedReadinessProbes: 1, scopedReadinessMismatches: 0, scopedReadinessIdleRequests: 0 });
    // A dirty flag that changes no variant: the probe of every mesh asks again for the Effect the kept mesh already
    // draws with in each pass. Idle, not a disagreement.
    keptMaterial.markAsDirty(Constants.MATERIAL_AllDirtyFlag);
    graph.markReadinessDirty("particleBind", []);
    expect(steadyProbe()).toBe(true);
    expect(graph.diagnostics().scopedReadinessIdleRequests).toBeGreaterThan(0);
    expect(graph.diagnostics()).toMatchObject({ scopedReadinessProbes: 2, scopedReadinessMismatches: 0 });
    // A mark that names too few meshes. The kept mesh's variant changed to one the Engine already holds (the twin's):
    // nothing new compiles, and only the probe of every mesh asks for it.
    keptMaterial.pointsCloud = true;
    graph.markReadinessDirty("particleBind", []);
    expect(steadyProbe()).toBe(true);
    expect(graph.diagnostics()).toMatchObject({ scopedReadinessProbes: 3, scopedReadinessMismatches: 1 });
    // The disagreement says what the probe of every mesh did, after which mark, and names the Effect it asked for.
    expect(graph.diagnostics().scopedReadinessMismatchCauses).toHaveLength(1);
    expect(graph.diagnostics().scopedReadinessMismatchCauses[0]).toMatch(/^the whole probe asked for \d+ after particleBind \(0 scoped\): .+ \[.+\] \S+ \(ready; /);
    // The kept mesh is not ready, and only the probe of every mesh sees it.
    vi.spyOn(keptMaterial, "isReadyForSubMesh").mockReturnValue(false);
    graph.markReadinessDirty("particleBind", []);
    expect(steadyProbe()).toBe(true);
    expect(graph.diagnostics()).toMatchObject({ scopedReadinessProbes: 4, scopedReadinessMismatches: 2 });
    expect(graph.diagnostics().scopedReadinessMismatchCauses[1]).toMatch(/^the whole probe failed after particleBind \(0 scoped\)/);
  } finally {
    verifyScopedReadinessProbes(false);
    graph.dispose();
  }
});

/** A view over a pooled sphere's group whose far member draws its source's level of detail. */
async function levelledGroup() {
  const { engine, scene, camera } = host();
  engine.getCaps().instancedArrays = true;
  const template = MeshBuilder.CreateSphere("template", { segments: 32 }, scene);
  template.setEnabled(false);
  const source = new Mesh("source", scene);
  template.geometry!.applyToMesh(source);
  const material = source.material = new StandardMaterial("group", scene);
  expect(provideTemplateLods(template, await generateModelLods({ meshes: [template] }), [source])).toBe(true);
  source.isVisible = false;
  const near = source.createInstance("near"), far = source.createInstance("far");
  const direction = camera.getForwardRay().direction;
  near.position.copyFrom(camera.globalPosition.add(direction.scale(2)));
  far.position.copyFrom(camera.globalPosition.add(direction.scale(60)));
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const draw = () => expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  draw();
  const levels = source.getLODLevels().map((level) => level.mesh!);
  const drawn = levels.find((level) => (far as unknown as { _currentLOD: Mesh })._currentLOD === level)!;
  expect(drawn).toBeDefined();
  const pass = scene.objectRenderers.find((renderer) => source.subMeshes[0]!._getDrawWrapper(renderer.renderPassId)?.effect)!.renderPassId;
  const effect = (mesh: Mesh) => mesh.subMeshes[0]!._getDrawWrapper(pass)?.effect;
  // As a steady frame of Play: a mesh whose new variant compiles draws its previous one.
  const steady = <T>(run: () => T) => probeVariantSwaps(true, run);
  const probe = () => steady(() => graph.sceneStrictlyReady(camera));
  return { graph, material, source, levels, drawn, effect, draw: () => steady(draw), probe };
}

it("asks a pooled source's levels for the variant they draw: the source's own, which the Engine then holds", async () => {
  const { graph, material, source, levels, drawn, effect, draw, probe } = await levelledGroup();
  verifyScopedReadinessProbes(true);
  try {
    graph.diagnostics();
    const asked = vi.spyOn(material, "isReadyForSubMesh");
    graph.markReadinessDirty("other");
    expect(probe()).toBe(true);
    const ofLevels = asked.mock.calls.filter(([mesh]) => levels.includes(mesh as Mesh));
    expect(ofLevels.length).toBeGreaterThan(0);
    expect(ofLevels.every(([, , instanced]) => instanced === true)).toBe(true);
    draw();
    // One Effect for the source and its level: a level is ready to draw exactly when its source is.
    expect(effect(drawn) === effect(source)).toBe(true);
    expect(effect(drawn)!.defines).toContain("#define INSTANCES");
    graph.markReadinessDirty("particleBind", []);
    expect(probe()).toBe(true);
    expect(graph.diagnostics()).toMatchObject({ scopedReadinessProbes: 1, scopedReadinessMismatches: 0, scopedReadinessMismatchCauses: [] });
  } finally {
    verifyScopedReadinessProbes(false);
    graph.dispose();
  }
});

it("keeps drawing a level's instances with an instanced Effect while the group's new variant compiles", async () => {
  const { graph, material, drawn, effect, draw, probe } = await levelledGroup();
  const compiling = vi.spyOn(Effect.prototype, "isReady").mockImplementation(function (this: Effect) {
    return !(this.defines.includes("#define INSTANCES") && this.defines.includes("#define POINTSIZE"));
  });
  try {
    const before = effect(drawn);
    expect(before!.defines).toContain("#define INSTANCES");
    material.pointsCloud = true;
    graph.markReadinessDirty("other");
    expect(probe()).toBe(true);
    draw();
    // A failure would print both Effects whole.
    expect(effect(drawn) === before).toBe(true);
    compiling.mockRestore();
    graph.markReadinessDirty("other");
    expect(probe()).toBe(true);
    draw();
    expect(effect(drawn)!.defines).toContain("#define INSTANCES");
    expect(effect(drawn)!.defines).toContain("#define POINTSIZE");
  } finally {
    compiling.mockRestore();
    graph.dispose();
  }
});

/** Ways a visual is in the Scene while no pass draws it, and how it becomes drawable. */
const UNDRAWN_VISUALS: Array<{ way: string; make: (scene: Scene) => Mesh; show: (mesh: Mesh) => void }> = [
  {
    way: "disabled",
    make: (scene) => { const mesh = MeshBuilder.CreateBox("late", {}, scene); mesh.setEnabled(false); return mesh; },
    show: (mesh) => mesh.setEnabled(true),
  },
  {
    way: "invisible",
    make: (scene) => { const mesh = MeshBuilder.CreateBox("late", {}, scene); mesh.isVisible = false; return mesh; },
    show: (mesh) => { mesh.isVisible = true; },
  },
  {
    way: "under a disabled parent",
    make: (scene) => {
      const parent = new TransformNode("row", scene);
      parent.setEnabled(false);
      const mesh = MeshBuilder.CreateBox("late", {}, scene);
      mesh.parent = parent;
      return mesh;
    },
    show: (mesh) => mesh.parent!.setEnabled(true),
  },
  {
    way: "without geometry",
    make: (scene) => new Mesh("late", scene),
    show: (mesh) => VertexData.CreateBox({}).applyToMesh(mesh),
  },
];

const PROBING_VIEWS = [
  { view: "a Scene Layer", options: { scopedStrictProbes: true }, tolerant: false },
  { view: "a world view's steady frame", options: {}, tolerant: true },
];

it.each(UNDRAWN_VISUALS.flatMap((visual) => PROBING_VIEWS.map((view) => ({ ...visual, ...view }))))(
  "probes a visual $way on the first frame it becomes drawable, in $view",
  async ({ make, show, options, tolerant }) => {
    const { scene, camera } = host();
    const kept = MeshBuilder.CreateBox("kept", {}, scene);
    kept.material = new StandardMaterial("kept", scene);
    const graph = new ForwardSceneFrameGraph(scene, options);
    verifyScopedReadinessProbes(true);
    try {
      expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
      expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
      graph.diagnostics();
      const probe = () => tolerant ? probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera)) : graph.sceneStrictlyReady(camera);
      // Spawned while no pass draws it: the probe its arrival marks for passes over it.
      const late = make(scene);
      const lateMaterial = late.material = new StandardMaterial("late", scene);
      expect(probe()).toBe(true);
      const own = lateMaterial.isReadyForSubMesh.bind(lateMaterial);
      let compiled = false;
      const askedLate = vi.spyOn(lateMaterial, "isReadyForSubMesh").mockImplementation((...args) => compiled && own(...args));
      // Drawable now, with nothing else marked: the next frame asks it before drawing.
      show(late);
      expect(graph.readinessDirty).toBe(true);
      if (tolerant) {
        // A world view holds the frame, or hides a mesh that has never drawn until it is ready: either way, no frame
        // draws without its variant.
        const ready = probe();
        expect(askedLate).toHaveBeenCalled();
        expect(!ready || isRevealPending(late)).toBe(true);
      } else {
        // A Scene Layer holds the frame until it is ready.
        expect(probe()).toBe(false);
        expect(askedLate).toHaveBeenCalled();
      }
      compiled = true;
      await vi.waitFor(() => {
        if (tolerant) graph.recheckVariantSwaps();
        expect(probe()).toBe(true);
        expect(isRevealPending(late)).toBe(false);
      });
      // A later probe for an unrelated change agrees with a probe of every mesh.
      graph.markReadinessDirty("layerStyle", [kept]);
      expect(probe()).toBe(true);
      expect(graph.diagnostics()).toMatchObject({ scopedReadinessMismatches: 0 });
    } finally {
      verifyScopedReadinessProbes(false);
      graph.dispose();
    }
  },
);

it.each(PROBING_VIEWS)("probes a mesh whose sub-meshes are rebuilt, as a redrawn text's are, and no vertex update, in $view", async ({ options, tolerant }) => {
  const { scene, camera } = host();
  const kept = MeshBuilder.CreateBox("kept", {}, scene);
  kept.material = new StandardMaterial("kept", scene);
  const text = MeshBuilder.CreatePlane("glyphs", { updatable: true }, scene);
  const textMaterial = text.material = new StandardMaterial("glyphs", scene);
  const graph = new ForwardSceneFrameGraph(scene, options);
  verifyScopedReadinessProbes(true);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    graph.diagnostics();
    const probe = () => tolerant ? probeVariantSwaps(true, () => graph.sceneStrictlyReady(camera)) : graph.sceneStrictlyReady(camera);
    const checks = graph.strictReadinessChecks;
    // Its vertices rewritten in place (a box resize's counter-scale): the sub-meshes it drew with stay.
    text.updateVerticesData(VertexBuffer.PositionKind, text.getVerticesData(VertexBuffer.PositionKind)!);
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    expect(graph.strictReadinessChecks).toBe(checks);
    // Redrawn with the same attributes: new vertex data with its indices gives it new sub-meshes, which hold no variant
    // for any pass yet, though the variant they draw is the one the Engine holds. It adds no probe of its own...
    const askedText = vi.spyOn(textMaterial, "isReadyForSubMesh");
    for (let redraw = 0; redraw < 3; redraw += 1) {
      VertexData.CreatePlane({ width: 2 + redraw }).applyToMesh(text);
      expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    }
    expect(graph.strictReadinessChecks).toBe(checks);
    // ...and the next probe, run for an unrelated change, asks it and agrees with a probe of every mesh.
    askedText.mockClear();
    graph.markReadinessDirty("layerStyle", [kept]);
    expect(probe()).toBe(true);
    expect(askedText).toHaveBeenCalled();
    expect(graph.diagnostics()).toMatchObject({ scopedReadinessMismatches: 0 });
    // Redrawn with other attributes (vertex colours), its variant can change: the next frame asks it before it draws.
    const colored = VertexData.CreatePlane({ width: 2 });
    colored.colors = new Array((colored.positions!.length / 3) * 4).fill(1);
    colored.applyToMesh(text);
    expect(graph.readinessDirty).toBe(true);
    askedText.mockClear();
    expect(probe()).toBe(true);
    expect(askedText).toHaveBeenCalled();
    graph.markReadinessDirty("layerStyle", [kept]);
    expect(probe()).toBe(true);
    expect(graph.diagnostics()).toMatchObject({ scopedReadinessMismatches: 0 });
  } finally {
    verifyScopedReadinessProbes(false);
    graph.dispose();
  }
});

it("probes a mesh whose visibility crosses 1, as a revealed glyph's does, and no other fade step", async () => {
  const { scene, camera } = host();
  const kept = MeshBuilder.CreateBox("kept", {}, scene);
  kept.material = new StandardMaterial("kept", scene);
  const glyph = MeshBuilder.CreatePlane("glyph", {}, scene);
  const glyphMaterial = glyph.material = new StandardMaterial("glyph", scene);
  glyph.visibility = 0;
  const graph = new ForwardSceneFrameGraph(scene, { scopedStrictProbes: true });
  verifyScopedReadinessProbes(true);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    graph.diagnostics();
    const checks = graph.strictReadinessChecks;
    // Steps of a fade that stays blended draw the variant they drew.
    glyph.visibility = 0.4;
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    expect(graph.strictReadinessChecks).toBe(checks);
    // Revealed: no longer blended, it draws another variant, asked before the frame draws.
    const askedGlyph = vi.spyOn(glyphMaterial, "isReadyForSubMesh");
    glyph.visibility = 1;
    expect(graph.readinessDirty).toBe(true);
    expect(graph.sceneStrictlyReady(camera)).toBe(true);
    expect(askedGlyph).toHaveBeenCalled();
    // A later probe for an unrelated change agrees with a probe of every mesh.
    graph.markReadinessDirty("layerStyle", [kept]);
    expect(graph.sceneStrictlyReady(camera)).toBe(true);
    expect(graph.diagnostics()).toMatchObject({ scopedReadinessMismatches: 0 });
  } finally {
    verifyScopedReadinessProbes(false);
    graph.dispose();
  }
});

it("probes a hidden visual when shown only after a passing probe skipped it, so steady toggles probe nothing", async () => {
  const { scene, camera } = host();
  const kept = MeshBuilder.CreateBox("kept", {}, scene);
  kept.material = new StandardMaterial("kept", scene);
  const toggled = MeshBuilder.CreateBox("toggled", {}, scene);
  toggled.material = new StandardMaterial("toggled", scene);
  const graph = new ForwardSceneFrameGraph(scene, { scopedStrictProbes: true });
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    const checks = graph.strictReadinessChecks;
    // Hidden and shown again, its geometry rewritten in place: its variants are as the last probe found them.
    for (let frame = 0; frame < 3; frame += 1) {
      toggled.setEnabled(false);
      expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
      toggled.setEnabled(true);
      toggled.isVisible = false;
      toggled.isVisible = true;
      toggled.updateVerticesData(VertexBuffer.PositionKind, toggled.getVerticesData(VertexBuffer.PositionKind)!);
      expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    }
    expect(graph.strictReadinessChecks).toBe(checks);
    // A probe for a change touching a hidden visual's variants passes over it: shown, it is asked before it draws.
    toggled.setEnabled(false);
    graph.markReadinessDirty("layerStyle", [toggled, kept]);
    expect(graph.sceneStrictlyReady(camera)).toBe(true);
    const askedToggled = vi.spyOn(toggled.material, "isReadyForSubMesh").mockReturnValue(false);
    toggled.setEnabled(true);
    expect(graph.render(camera)).toMatchObject({ rendered: false });
    expect(askedToggled).toHaveBeenCalled();
  } finally {
    graph.dispose();
  }
});

it("keeps probing every frame while unready, then caches once admitted", async () => {
  const { scene, camera } = host();
  const mesh = MeshBuilder.CreateBox("box", {}, scene);
  const material = new StandardMaterial("stubbed", scene);
  mesh.material = material;
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  const probe = vi.spyOn(material, "isReadyForSubMesh").mockReturnValue(false);
  graph.invalidate();
  const before = graph.strictReadinessChecks;
  for (let frame = 0; frame < 3; frame += 1)
    expect(graph.render(camera)).toMatchObject({ rendered: false });
  expect(graph.strictReadinessChecks).toBe(before + 3);
  probe.mockRestore();
  // The restored probe may compile asynchronously; skip frames until it passes.
  await vi.waitFor(() => {
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  });
  const admitted = graph.strictReadinessChecks;
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(graph.strictReadinessChecks).toBe(admitted);
  graph.dispose();
});

it("keeps the default graph free of effect tasks, copies and owned passes", async () => {
  const { scene, camera } = host();
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  // The pre-D1 task list: defaults must add no effect task, output copy or
  // extra render target so Play costs exactly what it always has.
  expect(graph.taskNames()).toEqual([
    "Forward admitted shadows",
    "Forward cull",
    "Forward objects",
  ]);
  expect(graph.postProcessPassCount()).toBe(0);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  const checks = graph.strictReadinessChecks;
  for (let frame = 0; frame < 20; frame += 1)
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(graph.strictReadinessChecks).toBe(checks);
  graph.dispose();
});

it("composes the settings effect chain in Scene Linear, its last stage drawing the output", async () => {
  const { scene, camera } = host();
  setTierFxaa(scene, true);
  updateSceneRenderingSettings(scene, {
    mode: "pbr",
    effects: {
      ...DEFAULT_RENDER_EFFECTS,
      colorPipeline: { mode: "sceneLinear" },
      toneMapping: "aces",
      bloom: { enabled: true, threshold: 0.9, weight: 0.5, kernel: 32, scale: 0.5 },
    },
  });
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const names = graph.taskNames();
  const bloom = names.indexOf("Scene Effects Bloom");
  const display = names.indexOf("Scene Effects Display Color");
  const fxaa = names.indexOf("Scene Effects FXAA");
  expect(bloom).toBeGreaterThanOrEqual(0);
  expect(display).toBeGreaterThan(bloom);
  expect(fxaa).toBeGreaterThan(display);
  // FXAA renders into the backbuffer itself: no output copy follows it.
  expect(names.at(-1)).toBe("Scene Effects FXAA");
  expect(names).not.toContain("Scene post-process output");
  // Per-material image processing moved into the display stage.
  expect(scene.imageProcessingConfiguration.applyByPostProcess).toBe(true);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(graph.postProcessPassCount()).toBe(3);
  graph.dispose();
});

it("keeps Display Space effects display-space without a display stage", async () => {
  const { scene, camera } = host();
  setTierFxaa(scene, true);
  updateSceneRenderingSettings(scene, {
    mode: "pbr",
    effects: {
      ...DEFAULT_RENDER_EFFECTS,
      bloom: { enabled: true, threshold: 0.8, weight: 0.2, kernel: 16, scale: 0.5 },
    },
  });
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const names = graph.taskNames();
  expect(names).not.toContain("Scene Effects Display Color");
  const bloom = names.indexOf("Scene Effects Bloom");
  const fxaa = names.indexOf("Scene Effects FXAA");
  expect(bloom).toBeGreaterThanOrEqual(0);
  expect(fxaa).toBeGreaterThan(bloom);
  expect(names.at(-1)).toBe("Scene Effects FXAA");
  expect(names).not.toContain("Scene post-process output");
  expect(scene.imageProcessingConfiguration.applyByPostProcess).toBe(false);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  graph.dispose();
});

it("draws a new 3D project's output in its Display Color stage", async () => {
  const { scene, camera } = host();
  setTierFxaa(scene, false);
  updateSceneRenderingSettings(scene, {
    mode: "pbr",
    effects: { ...DEFAULT_RENDER_EFFECTS, colorPipeline: { mode: "sceneLinear" }, toneMapping: "neutral" },
  });
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const names = graph.taskNames();
  expect(names.at(-1)).toBe("Scene Effects Display Color");
  expect(names).not.toContain("Scene post-process output");
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(graph.postProcessPassCount()).toBe(1);
  graph.dispose();
});

it("draws a Display Space chain of bloom alone into the output from its merge, with no output copy", async () => {
  const { scene, camera } = host();
  setTierFxaa(scene, false);
  updateSceneRenderingSettings(scene, {
    mode: "pbr",
    effects: {
      ...DEFAULT_RENDER_EFFECTS,
      bloom: { enabled: true, threshold: 0.8, weight: 0.2, kernel: 16, scale: 0.5 },
    },
  });
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const names = graph.taskNames();
  // Bloom's merge is a single post process: it takes the output as its target.
  expect(names.slice(names.indexOf("Scene Effects Bloom"))).toEqual(["Scene Effects Bloom", "Scene Effects Bloom Merge"]);
  expect(names).not.toContain("Scene post-process output");
  expect(names).not.toContain("Scene Effects Display Color");
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(graph.postProcessPassCount()).toBe(2);
  graph.dispose();
});

it("treats the Scene Linear setting as display-space identity under CEL", async () => {
  const { scene, camera } = host();
  updateSceneRenderingSettings(scene, {
    mode: "cel",
    effects: {
      ...DEFAULT_RENDER_EFFECTS,
      colorPipeline: { mode: "sceneLinear" },
      toneMapping: "aces",
      exposure: 2,
    },
  });
  const graph = new ForwardSceneFrameGraph(scene);
  // CEL is display-space by construction: the linear stage adds no tasks.
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(
    graph.taskNames().filter((name) => name.startsWith("Scene Effects")),
  ).toHaveLength(0);
  expect(scene.imageProcessingConfiguration.applyByPostProcess).toBe(false);
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  // Display-space effects still apply; the display stage stays identity.
  updateSceneRenderingSettings(scene, {
    mode: "cel",
    effects: {
      ...DEFAULT_RENDER_EFFECTS,
      colorPipeline: { mode: "sceneLinear" },
      vignette: { enabled: true, weight: 2, color: [0, 0, 0] },
    },
  });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toContain("Scene Effects Display Color");
  expect(scene.imageProcessingConfiguration.applyByPostProcess).toBe(false);
  graph.dispose();
});

it("rebuilds the effect chain on a settings change without drawing stale output", async () => {
  const { scene, camera } = host();
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(graph.taskNames()).not.toContain("Scene post-process output");
  setTierFxaa(scene, true);
  // The prepared key is stale: hold the frame until the graph reprepares.
  expect(graph.render(camera)).toMatchObject({
    rendered: false,
  });
  expect(graph.readiness(camera)).toEqual({ path: "frameGraph", ready: false, preparationRequired: true });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toContain("Scene Effects FXAA");
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  // The session toggle releases the chain the same way.
  setSceneEffectsEnabled(scene, false);
  expect(graph.render(camera)).toMatchObject({ rendered: false });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).not.toContain("Scene Effects FXAA");
  graph.dispose();
});

it("keeps a graph stale when settings change while it is being prepared", async () => {
  const { scene, camera } = host();
  const graph = new ForwardSceneFrameGraph(scene);
  const pending = graph.prepare(camera);
  setTierFxaa(scene, true);
  expect(await pending).toEqual({ path: "frameGraph" });
  // The finished graph was built from the previous settings.
  expect(graph.taskNames()).not.toContain("Scene Effects FXAA");
  expect(graph.readiness(camera)).toEqual({ path: "frameGraph", ready: false, preparationRequired: true });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toContain("Scene Effects FXAA");
  graph.dispose();
});

it("re-plans the graph when project Water quality changes, including during preparation", async () => {
  const { scene, camera } = host();
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const release = vi.spyOn(FrameGraphObjectRendererTask.prototype, "dispose");
  // Water-owned passes (scene copy, planar, FFT) are planned at graph build.
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { refraction: false } }) });
  expect(graph.readiness(camera)).toEqual({ path: "frameGraph", ready: false, preparationRequired: true });
  expect(graph.render(camera)).toMatchObject({ rendered: false, reason: "FrameGraph preparation is required." });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(release).toHaveBeenCalledTimes(1);
  expect(graph.readiness(camera)).toEqual({ path: "frameGraph", ready: true });

  // A change while a build awaits readiness leaves that build stale.
  const pending = graph.prepare(camera);
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { refraction: true } }) });
  expect(await pending).toEqual({ path: "frameGraph" });
  expect(graph.readiness(camera)).toEqual({ path: "frameGraph", ready: false, preparationRequired: true });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  graph.dispose();
});

it("gives the settings effect chain's offscreen scene color a real depth attachment", async () => {
  const { scene, camera } = host();
  updateSceneRenderingSettings(scene, {
    mode: "pbr",
    effects: {
      ...DEFAULT_RENDER_EFFECTS,
      colorPipeline: { mode: "sceneLinear" },
    },
  });
  const captured: { graph: FrameGraph; task: FrameGraphTask }[] = [];
  const addTask = FrameGraph.prototype.addTask;
  vi.spyOn(FrameGraph.prototype, "addTask").mockImplementation(function (
    this: FrameGraph,
    task: FrameGraphTask,
  ) {
    captured.push({ graph: this, task });
    return addTask.call(this, task);
  });
  const latestObjects = () => {
    const record = captured
      .filter((entry) => entry.task.name === "Forward objects")
      .at(-1);
    expect(record?.task).toBeInstanceOf(FrameGraphObjectRendererTask);
    return record! as {
      graph: FrameGraph;
      task: FrameGraphObjectRendererTask;
    };
  };
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    const objects = latestObjects();
    const manager = objects.graph.textureManager;
    const target = objects.task.targetTexture as FrameGraphTextureHandle;
    const depth = objects.task.depthTexture!;
    // A view on the backbuffer holds no depth texture to lend: without an
    // owned depth target the object pass draws into a depth-less target.
    expect(manager.isBackbufferColor(target)).toBe(false);
    expect(manager.isBackbufferDepthStencil(depth)).toBe(false);
    expect(manager.getTextureFromHandle(depth)).not.toBeNull();
    expect(manager.getTextureDescription(depth).size).toEqual(
      manager.getTextureDescription(target).size,
    );
    // Without an effect chain the object pass draws the backbuffer again.
    updateSceneRenderingSettings(scene, {
      mode: "pbr",
      effects: DEFAULT_RENDER_EFFECTS,
    });
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    const restored = latestObjects();
    expect(
      restored.graph.textureManager.isBackbufferColor(
        restored.task.targetTexture as FrameGraphTextureHandle,
      ),
    ).toBe(true);
    expect(
      restored.graph.textureManager.isBackbufferDepthStencil(
        restored.task.depthTexture!,
      ),
    ).toBe(true);
  } finally {
    graph.dispose();
  }
});

/** A surface that may reflect, in front of the camera: the Scene plans Real-Time Reflections while its Material lives. */
function addMirror(scene: Scene, name = "mirror"): Mesh {
  const mesh = MeshBuilder.CreateBox(name, {}, scene);
  mesh.material = new StandardMaterial(`${name} material`, scene);
  noteReflectiveMaterial(mesh.material);
  return mesh;
}

it("clears the spatial geometry attachments on their own target, never the backbuffer", async () => {
  const { engine, scene, camera } = host();
  // The spatial chain needs four float targets and depth sampling.
  Object.assign(engine.getCaps(), {
    maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true,
    textureHalfFloatRender: true, textureFloatRender: true, texelFetch: true,
  });
  updateSceneRenderingSettings(scene, {
    mode: "pbr",
    effects: { ...DEFAULT_RENDER_EFFECTS, reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true } },
  });
  // WebGL2 accepts only a single BACK or NONE draw buffer on the default
  // framebuffer; any other layout is INVALID_OPERATION, which fails the
  // editor's presented frame. clearAttachments binds its layout first.
  const backbufferLayouts: number[][] = [];
  const bind = (attachments: number[]) => {
    if (!engine._currentRenderTarget && (attachments.length !== 1 || ![0x0405, 0].includes(attachments[0]!)))
      backbufferLayouts.push(attachments);
  };
  addMirror(scene);
  const farClears: boolean[] = [];
  vi.mocked(engine.bindAttachments).mockImplementation(bind);
  vi.mocked(engine.clearAttachments).mockImplementation((color, attachments) => {
    bind(attachments);
    // Sky pixels' view depth terminates at the far plane, in the geometry target.
    if (color?.r === camera.maxZ) farClears.push(engine._currentRenderTarget !== null);
  });
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.taskNames()).toContain("Scene Reflections");
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    expect(backbufferLayouts).toEqual([]);
    expect(farClears).toEqual([true]);
  } finally {
    graph.dispose();
  }
});

it("keeps the editor's helpers out of the depth and normals a Post-Process Material reads, in its probes too", async () => {
  const { engine, scene, camera } = host();
  Object.assign(engine.getCaps(), {
    maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true,
    textureHalfFloatRender: true, textureFloatRender: true, texelFetch: true,
  });
  const pass = createDefaultMaterialDocument("Depth", "postProcess");
  pass.nodes.push({ id: "depth", type: "input.sceneDepth", position: { x: 0, y: 0 }, properties: {} });
  pass.edges = [{ id: "depth-output", sourceNodeId: "depth", sourcePinId: "depth", targetNodeId: "output", targetPinId: "color" }];
  const library = new MaterialLibrary({ resolveTexture: () => null });
  const box = MeshBuilder.CreateBox("box", {}, scene);
  const icon = MeshBuilder.CreatePlane("light icon", {}, scene);
  icon.metadata = { editorBillboard: true };
  const grid = MeshBuilder.CreateGround(GRID_MESH_NAME, {}, scene);
  const graph = new ForwardSceneFrameGraph(scene);
  graph.attachPostProcess({ scene, camera, library, stack: [{ id: "depth", materialGuid: "depth", enabled: true, order: 0 }], documentFor: () => pass }, () => {});
  type Pass = { objectList: { meshes: AbstractMesh[] } };
  const internals = graph as unknown as { postProcessGraph: { geometryTask: Pass }; objects: Pass; graphReady(): boolean };
  const probed: string[][] = [];
  const graphReady = internals.graphReady.bind(graph);
  internals.graphReady = () => {
    probed.push(internals.postProcessGraph.geometryTask.objectList.meshes.map((mesh) => mesh.name));
    return graphReady();
  };
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(graph.render(camera)).toMatchObject({ path: "frameGraph", drewOutput: true });
    expect(internals.objects.objectList.meshes).toEqual(expect.arrayContaining([box, icon, grid]));
    expect(internals.postProcessGraph.geometryTask.objectList.meshes.map((mesh) => mesh.name)).toEqual(["box"]);
    expect(probed.length).toBeGreaterThan(0);
    for (const names of probed) expect(names).toEqual(["box"]);
  } finally {
    graph.dispose();
    library.dispose();
  }
});

it("draws steady frames of a spatial geometry pass without a pass over every mesh's lights", async () => {
  const { engine, scene, camera } = host();
  // The spatial chain needs four float targets and depth sampling.
  Object.assign(engine.getCaps(), {
    maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true,
    textureHalfFloatRender: true, textureFloatRender: true, texelFetch: true,
  });
  updateSceneRenderingSettings(scene, {
    mode: "pbr",
    effects: { ...DEFAULT_RENDER_EFFECTS, reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true } },
  });
  const box = MeshBuilder.CreateBox("box", {}, scene);
  addMirror(scene);
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    // The geometry pass draws the view's world list, which Babylon observes from then on.
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    const lightDirty = vi.spyOn(box, "_markSubMeshesAsLightDirty");
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    expect(lightDirty).not.toHaveBeenCalled();
  } finally {
    graph.dispose();
  }
});

/**
 * A spatial-effects host with one Fog Volume 10 units in front of the camera, a light the volumetric march lights it
 * with, and one beyond the march's reach (Max Distance plus the light's range) that tests can bring near.
 */
async function fogHost(
  effects: Partial<typeof DEFAULT_RENDER_EFFECTS>,
  quality?: ReturnType<typeof normalizeRenderingQuality>,
  setup?: (scene: Scene) => void,
  options?: ConstructorParameters<typeof ForwardSceneFrameGraph>[1],
) {
  const { engine, scene, camera } = host();
  // Centimetres: the camera 4 m back, a 1 m Fog Volume 6 m ahead.
  camera.position.z = -400;
  // The spatial chain needs four float targets and depth sampling.
  Object.assign(engine.getCaps(), {
    maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true,
    textureHalfFloatRender: true, textureFloatRender: true, texelFetch: true,
  });
  updateSceneRenderingSettings(scene, { mode: "pbr", effects: { ...DEFAULT_RENDER_EFFECTS, ...effects }, ...(quality ? { quality } : {}) });
  const root = new TransformNode("fog", scene);
  root.position.z = 600;
  upsertFogVolumes(scene, "fog", root, fogVolumeBindings([{ id: "fog", classId: "FogVolumeComponent", properties: {} }]));
  new PointLight("near", new Vector3(0, 200, 0), scene);
  const far = new PointLight("far", new Vector3(50_000, 200, 0), scene);
  // Far enough to light the Fog Volume from beside the camera: one that does not reach it takes no slot.
  far.range = 1_000;
  setup?.(scene);
  const graph = new ForwardSceneFrameGraph(scene, options);
  await graph.prepare(camera);
  /** Names of the graph tasks that ran their disabled passes in one frame. */
  const skipped = (result: object = { path: "frameGraph", drewOutput: true }) => {
    const frame = captureRenderFrame(engine, () => graph.render(camera));
    expect(frame.value).toEqual(result);
    return frame.report.stages.filter((stage) => stage.kind === "task" && stage.fallbackPasses).map((stage) => stage.name);
  };
  return { engine, scene, camera, graph, skipped, far };
}
const FOG_ONLY_TASKS = ["Spatial Geometry", "Scene Volumetric Lighting", "Scene Effects Compose"].sort();

it("skips the Fog Volume geometry and march while none is in front of the camera, without rebuilding", async () => {
  const { camera, graph, skipped } = await fogHost({});
  expect(graph.taskNames()).toEqual(expect.arrayContaining(FOG_ONLY_TASKS));
  const builds = graph.diagnostics().graphBuilds;
  const tasks = graph.taskNames();
  expect(skipped()).toEqual([]);
  camera.rotation.y = Math.PI;
  expect(skipped().sort()).toEqual(FOG_ONLY_TASKS);
  camera.rotation.y = 0;
  expect(skipped()).toEqual([]);
  // Looking away and back only toggles tasks: the prepared graph is untouched.
  expect(graph.diagnostics().graphBuilds).toBe(builds);
  expect(graph.taskNames()).toEqual(tasks);
  graph.dispose();
});

/** Records what the volumetric march binds: per-slot light positions and shadow kinds, the slot count and textures. */
function marchBindings() {
  const float4 = vi.spyOn(Effect.prototype, "setFloat4");
  const float = vi.spyOn(Effect.prototype, "setFloat");
  const depth = vi.spyOn(Effect.prototype, "setDepthStencilTexture");
  const named = <T extends unknown[]>(spy: { mock: { calls: T[] } }, name: string) =>
    spy.mock.calls.filter((call) => call[0] === name).map((call) => call.slice(1));
  return {
    clear: () => { for (const spy of [float4, float, depth]) spy.mockClear(); },
    position: (slot: number) => named(float4, `volumePosition${slot}`),
    /** [kind, views] per bind: 0 none, 1 compare, 2 cube, 3 cascades (`VOLUME_SHADOW_CODE`). */
    shadow: (slot: number) => named(float4, `volumeShadow${slot}`).map((values) => values.slice(0, 2)),
    count: () => named(float, "volumeLightCount").map(([count]) => count),
    /** The shadow atlas, or its stand-in, each bind sampled. */
    atlas: () => named(depth, HAPTIC_SHADOW_ATLAS).map(([value]) => value),
    /** The Effects the march bound its first slot on. */
    marches: () => new Set(float4.mock.calls.flatMap((call, index) => call[0] === "volumePosition0" ? [float4.mock.contexts[index]] : [])),
  };
}

it("keeps an idle fog march's graph while lights come within reach, and binds them once the march runs", async () => {
  const { camera, graph, skipped, far } = await fogHost({});
  const builds = graph.diagnostics().graphBuilds;
  const bindings = marchBindings();
  expect(skipped()).toEqual([]);
  const marches = bindings.marches();
  expect(marches.size).toBe(1);
  camera.rotation.y = Math.PI;
  expect(skipped().sort()).toEqual(FOG_ONLY_TASKS);
  // With no Fog Volume in view the march binds no light.
  far.position.x = 100;
  bindings.clear();
  expect(skipped().sort()).toEqual(FOG_ONLY_TASKS);
  expect(bindings.count()).toEqual([]);
  // Looking back at the Fog Volume runs the same march, which binds the light that came within reach.
  camera.rotation.y = 0;
  expect(graph.readiness(camera)).not.toMatchObject({ preparationRequired: true });
  expect(skipped()).toEqual([]);
  expect(bindings.count()).toEqual([2]);
  expect(bindings.position(1)).toEqual([[100, 200, 0, 1]]);
  expect(bindings.marches()).toEqual(marches);
  expect(graph.diagnostics().graphBuilds).toBe(builds);
  graph.dispose();
});

it.each([
  ["a Fog Volume in view", {}, undefined, 0],
  ["scene-wide fog", { volumetricLighting: { ...DEFAULT_RENDER_EFFECTS.volumetricLighting, enabled: true, density: 0.3 } },
    normalizeRenderingQuality(qualityPresetPatch("high")), Math.PI],
] as const)("binds lights that come within reach of a running fog march and leave it, without re-planning it (%s)", async (_, effects, quality, yaw) => {
  const { scene, camera, graph, skipped, far } = await fogHost(effects, quality);
  camera.rotation.y = yaw;
  const bindings = marchBindings();
  expect(skipped()).toEqual([]);
  const marches = bindings.marches();
  expect(bindings.count()).toEqual([1]);
  const builds = graph.diagnostics().graphBuilds;
  far.position.x = 100;
  expect(graph.readiness(camera)).not.toMatchObject({ preparationRequired: true });
  bindings.clear();
  expect(skipped()).toEqual([]);
  expect(bindings.count()).toEqual([2]);
  expect(bindings.position(1)).toEqual([[100, 200, 0, 1]]);
  // A light that moves within reach inside the frame, after the view's checks, is bound in that same frame.
  far.position.x = 50_000;
  scene.onBeforeRenderObservable.addOnce(() => { far.position.x = 100; });
  bindings.clear();
  expect(skipped()).toEqual([]);
  expect(bindings.count()).toEqual([2]);
  far.position.x = 50_000;
  bindings.clear();
  expect(skipped()).toEqual([]);
  expect(bindings.count()).toEqual([1]);
  expect(bindings.marches()).toEqual(marches);
  expect(graph.diagnostics().graphBuilds).toBe(builds);
  graph.dispose();
});

it("binds whichever light is nearest to a running march's slot without a rebuild while their shadow shapes match", async () => {
  // One slot, so the light nearest the camera is the only one the march binds.
  const volumetricLighting = { ...DEFAULT_RENDER_EFFECTS.volumetricLighting, enabled: true, density: 0.3, maxLights: 1 };
  const { camera, graph, skipped, far } = await fogHost({ volumetricLighting }, normalizeRenderingQuality(qualityPresetPatch("high")));
  expect(skipped()).toEqual([]);
  const builds = graph.diagnostics().graphBuilds;
  const bound = vi.spyOn(Effect.prototype, "setFloat4");
  const slotPositions = () => bound.mock.calls.filter(([name]) => name === "volumePosition0").map(([, ...position]) => position);
  // `near` holds the only slot until `far`, which casts no shadow either, comes closer to the camera than it.
  far.position.set(0, 100, 0);
  expect(graph.readiness(camera)).not.toMatchObject({ preparationRequired: true });
  bound.mockClear();
  expect(skipped()).toEqual([]);
  expect(slotPositions()).toEqual([[0, 100, 0, 1]]);
  expect(graph.diagnostics().graphBuilds).toBe(builds);
  far.position.set(50_000, 200, 0);
  bound.mockClear();
  expect(skipped()).toEqual([]);
  expect(slotPositions()).toEqual([[0, 200, 0, 1]]);
  expect(graph.diagnostics().graphBuilds).toBe(builds);
  graph.dispose();
});

/** A Fog Volume host whose volumetric march samples a shadowed sun's tile of the shadow atlas. */
async function shadowedFogHost() {
  let sun: DirectionalLight | undefined;
  const host = await fogHost({}, undefined, (scene) => {
    // The sun's atlas map is cascaded, as every WebGL2 Engine supports.
    scene.getEngine()._features.supportCSM = true;
    updateSceneRenderingSettings(scene, { shadows: normalizeShadowSettings({ cascades: 1, mapSize: 256 }) });
    sun = new DirectionalLight("sun", new Vector3(0, -1, 0.2), scene);
    const receiver = MeshBuilder.CreatePlane("receiver", { size: 200 }, scene);
    receiver.position.z = 100;
    receiver.material = new StandardMaterial("receiver", scene);
    const controller = sceneShadowController(scene);
    controller.register(sun, true);
    controller.sync();
  });
  const controller = sceneShadowController(host.scene);
  expect(controller.generator(sun!)).toBeInstanceOf(AtlasCascadedShadowGenerator);
  return { ...host, sun: sun!, controller };
}

it("draws a running fog march's shadowed light with its tiles, and unshadowed with the atlas's stand-in once the map goes, without re-planning", async () => {
  const { scene, camera, graph, skipped, sun, controller } = await shadowedFogHost();
  const builds = graph.diagnostics().graphBuilds;
  const bindings = marchBindings();
  expect(skipped()).toEqual([]);
  const marches = bindings.marches();
  // The shadowed sun ranks into the first slot (a directional light's type is 0), which samples its one cascade's
  // view of the atlas.
  expect(bindings.position(0).map((position) => position[3])).toEqual([0]);
  expect(bindings.shadow(0)).toEqual([[VOLUME_SHADOW_CODE.cascades, 1]]);
  const atlas = shadowAtlasTexture(scene);
  expect(atlas.name).toBe(HAPTIC_SHADOW_ATLAS);
  expect(bindings.atlas()).toEqual([atlas]);
  controller.register(sun, false);
  controller.sync();
  expect(controller.generator(sun)).toBeNull();
  // The dropped map re-prepares the lighting, not the graph.
  await graph.prepare(camera);
  bindings.clear();
  expect(skipped()).toEqual([]);
  expect(bindings.shadow(0)).toEqual([[VOLUME_SHADOW_CODE.none, 0]]);
  // The emptied atlas is released, so the march samples its stand-in: the released atlas is never bound again.
  expect(atlas.getInternalTexture()).toBeNull();
  expect(bindings.atlas()).toHaveLength(1);
  expect(bindings.atlas()[0]).not.toBe(atlas);
  expect(bindings.atlas()[0]).toBe(shadowAtlasTexture(scene));
  expect(bindings.marches()).toEqual(marches);
  expect(graph.diagnostics().graphBuilds).toBe(builds);
  graph.dispose();
});

it("draws a fog march that wakes inside a frame with the shadow kinds its lights have then", async () => {
  const { scene, camera, graph, skipped, sun, controller } = await shadowedFogHost();
  const builds = graph.diagnostics().graphBuilds;
  camera.rotation.y = Math.PI;
  expect(skipped().sort()).toEqual(FOG_ONLY_TASKS);
  controller.register(sun, false);
  controller.sync();
  await graph.prepare(camera);
  expect(skipped().sort()).toEqual(FOG_ONLY_TASKS);
  // The view checks its graph before the frame moves the camera (inputs, animation): the march wakes after that check.
  const bindings = marchBindings();
  scene.onBeforeRenderObservable.addOnce(() => { camera.rotation.y = 0; });
  expect(skipped()).toEqual([]);
  expect(bindings.shadow(0)).toEqual([[VOLUME_SHADOW_CODE.none, 0]]);
  expect(graph.readiness(camera)).not.toMatchObject({ preparationRequired: true });
  expect(graph.diagnostics().graphBuilds).toBe(builds);
  graph.dispose();
});

it("keeps drawing a running fog march in the frame in which shadow admission drops one of its lights' maps", async () => {
  const { scene, camera, graph, skipped, sun, controller } = await shadowedFogHost();
  const builds = graph.diagnostics().graphBuilds;
  expect(skipped()).toEqual([]);
  const atlas = shadowAtlasTexture(scene);
  // Shadow admission also runs inside the frame, after the view's check and the light block's write: the slot binds
  // the sun as the block holds it, as the frame's surfaces draw it, in a frame that is not presented. It samples the
  // emptied atlas's stand-in, never the released atlas.
  const bindings = marchBindings();
  scene.onBeforeRenderObservable.addOnce(() => {
    controller.register(sun, false);
    controller.sync();
  });
  expect(skipped({ path: "frameGraph", drewOutput: true, rendered: false })).toEqual([]);
  expect(controller.generator(sun)).toBeNull();
  expect(bindings.shadow(0)).toEqual([[VOLUME_SHADOW_CODE.cascades, 1]]);
  expect(bindings.atlas()).toHaveLength(1);
  expect(bindings.atlas()[0]).not.toBe(atlas);
  // The next preparation writes the block again: the slot draws the sun unshadowed.
  await graph.prepare(camera);
  bindings.clear();
  expect(skipped()).toEqual([]);
  expect(bindings.shadow(0)).toEqual([[VOLUME_SHADOW_CODE.none, 0]]);
  expect(graph.diagnostics().graphBuilds).toBe(builds);
  graph.dispose();
});

it("skips light block uploads on steady readiness frames and writes once after shadow admission drops a map", async () => {
  const { scene, camera, graph, sun, controller } = await shadowedFogHost();
  expect(graph.readiness(camera)).not.toMatchObject({ preparationRequired: true });
  const writes = vi.spyOn(hapticLightBuffer(scene), "update");
  // A steady frame's readiness: unchanged light and shadow state skips redundant UBO uploads.
  for (let frame = 0; frame < 3; frame += 1) graph.readiness(camera);
  expect(writes).toHaveBeenCalledTimes(0);
  expect(hapticShadowedSun(scene)).toBe(sun);
  // Admission drops the sun's map inside the readiness: the block is uploaded once, without its sun shadow.
  writes.mockClear();
  controller.register(sun, false);
  graph.readiness(camera);
  expect(controller.generator(sun)).toBeNull();
  expect(writes).toHaveBeenCalledTimes(1);
  expect(hapticShadowedSun(scene)).toBeNull();
  graph.dispose();
});

it("asks each shadow map the shadow task binds once per readiness probe, and still waits for one that is not ready", async () => {
  const { camera, graph, sun, controller } = await shadowedFogHost();
  expect(graph.readiness(camera)).not.toMatchObject({ preparationRequired: true });
  const map = controller.generator(sun)!.getShadowMap()!;
  const asked = vi.spyOn(map, "isReadyForRendering");
  graph.markReadinessDirty();
  expect(graph.readiness(camera)).toMatchObject({ ready: true });
  expect(asked).toHaveBeenCalledOnce();
  // The one ask still decides: a map whose casters are not ready holds the strict probe.
  asked.mockClear();
  asked.mockReturnValue(false);
  graph.markReadinessDirty();
  expect(graph.readiness(camera)).toMatchObject({ ready: false });
  expect(asked).toHaveBeenCalledOnce();
  graph.dispose();
});

it("keeps the geometry pass and the compose running for another spatial effect while the fog march is skipped", async () => {
  const { camera, graph, skipped } = await fogHost({ ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true } });
  camera.rotation.y = Math.PI;
  // The one compose still applies the occlusion, without the fog's term.
  expect(skipped()).toEqual(["Scene Volumetric Lighting"]);
  graph.dispose();
});

/** An opaque box and a blended one in view: the object pass stores the first one's depth and not the second's. */
function opaqueAndBlended(scene: Scene): void {
  MeshBuilder.CreateBox("opaque", {}, scene).position.x = -1;
  const blended = MeshBuilder.CreateBox("blended", {}, scene);
  blended.position.x = 1;
  blended.material = new StandardMaterial("glass", scene);
  blended.material.alpha = 0.5;
}
type SpatialGeometry = {
  objectList: { meshes: { name: string }[] };
  isReady(): boolean;
  onBeforeTaskExecute: { add(callback: () => void): unknown };
  onAfterTaskExecute: { add(callback: () => void): unknown };
  seed?: { wrapper: { isReady(): boolean; dispose(): void } };
};
const spatialGeometry = (graph: ForwardSceneFrameGraph) =>
  (graph as unknown as { effectsGraph: { spatial: { geometry: SpatialGeometry } } }).effectsGraph.spatial.geometry;

// A Fog Volume's march reads the view depth alone. In a game's world view (`seedsFromSceneDepth`) its geometry pass
// follows the objects and starts from their depth, so it draws the blended box and not the opaque one again.
it.each([
  [true, "after", ["blended"], [[2, -1, 10000]], []],
  [false, "before", ["opaque", "blended"], [], [true]],
] as const)("with a game's world view %s, draws a Fog Volume's geometry pass %s the objects with the meshes their depth lacks", async (game, order, meshes, seeds, depthClears) => {
  const depthRange = vi.spyOn(Effect.prototype, "setFloat3");
  const { engine, graph, skipped } = await fogHost({}, undefined, opaqueAndBlended, { seedsFromSceneDepth: game });
  const tasks = graph.taskNames();
  expect(tasks.indexOf("Spatial Geometry") > tasks.indexOf("Forward objects") ? "after" : "before").toBe(order);
  // The pass clears its own depth, within its render pass (a seeded one writes every pixel's): no clear task precedes it.
  expect(tasks).not.toContain("Spatial Geometry Clear");
  let inPass = false;
  const cleared: boolean[] = [];
  spatialGeometry(graph).onBeforeTaskExecute.add(() => { inPass = true; });
  spatialGeometry(graph).onAfterTaskExecute.add(() => { inPass = false; });
  // The host's attachment clears reach no GPU; record the depth clears within the pass.
  const clear = vi.spyOn(engine, "clearAttachments").mockImplementation((_color, _attachments, _clearColor, depth) => { if (inPass && depth) cleared.push(depth); });
  depthRange.mockClear();
  expect(skipped()).toEqual([]);
  clear.mockImplementation(() => {});
  expect(cleared).toEqual(depthClears);
  expect(spatialGeometry(graph).objectList.meshes.map((mesh) => mesh.name)).toEqual(meshes);
  // The depth copy runs once a frame: clip depth spans -1 to 1 here, and a pixel nothing drew lies at the camera's far plane.
  expect(depthRange.mock.calls.filter((call) => call[0] === "depthRange").map((call) => call.slice(1))).toEqual(seeds);
  graph.dispose();
});

// `worlddebug geometrypass off`: the pass still runs and clears (a seeded one its depth, in place of the seed's draw), and
// draws nothing; every other task runs as before, the graph is not rebuilt, and switching back draws the meshes again.
// `worlddebug geometryonce off` (and its scissored variant): the graph builds again with one more geometry pass right
// before the real one, drawing what it draws into targets nothing reads; back on, the graph is today's again. The
// shadow atlas is never made again.
it.each(["geometryonce", "geometryoncescissor"] as const)("draws the geometry pass a second time first with %s off, the shadow atlas untouched", async (part) => {
  const { engine, scene, camera, graph, skipped } = await shadowedFogHost();
  const generation = shadowAtlasGeneration(scene);
  let drawing: string | null = null;
  const draws = new Map<string, number>();
  const scissors: number[][] = [];
  const count = () => { if (drawing) draws.set(drawing, (draws.get(drawing) ?? 0) + 1); };
  vi.spyOn(engine, "drawElementsType").mockImplementation(count);
  vi.spyOn(engine, "drawArraysType").mockImplementation(count);
  vi.spyOn(engine, "enableScissor").mockImplementation((...area) => { if (drawing) scissors.push(area); });
  const observe = () => {
    const spatial = (graph as unknown as { effectsGraph: { spatial: { geometry: SpatialGeometry; geometryProbe?: SpatialGeometry } } }).effectsGraph.spatial;
    for (const [name, task] of [["geometry", spatial.geometry], ["probe", spatial.geometryProbe]] as const) {
      task?.onBeforeTaskExecute.add(() => { drawing = name; });
      task?.onAfterTaskExecute.add(() => { drawing = null; });
    }
  };
  const frame = () => {
    draws.clear();
    scissors.length = 0;
    expect(skipped()).toEqual([]);
    return Object.fromEntries(draws);
  };
  observe();
  const today = graph.taskNames();
  const once = frame();
  expect(once.geometry).toBeGreaterThan(0);
  expect(once.probe).toBeUndefined();
  expect(setSceneWorldDebug(scene, part, false)).toBe(true);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  observe();
  const repeated = [...today];
  repeated.splice(today.indexOf("Spatial Geometry"), 0, "Spatial Geometry Probe");
  expect(graph.taskNames()).toEqual(repeated);
  // The same draws once more, the scissored one under a 1x1 scissor after its clears.
  expect(frame()).toEqual({ geometry: once.geometry, probe: once.geometry });
  expect(scissors).toEqual(part === "geometryoncescissor" ? [[0, 0, 1, 1]] : []);
  expect(setSceneWorldDebug(scene, part, true)).toBe(true);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  observe();
  expect(graph.taskNames()).toEqual(today);
  expect(frame()).toEqual(once);
  expect(shadowAtlasGeneration(scene)).toBe(generation);
  graph.dispose();
});

it("asks a seeded Fog Volume geometry pass's readiness only for the meshes it draws", async () => {
  const { camera, graph } = await fogHost({}, undefined, opaqueAndBlended, { seedsFromSceneDepth: true });
  const geometry = spatialGeometry(graph);
  const probed: string[][] = [];
  const isReady = geometry.isReady.bind(geometry);
  vi.spyOn(geometry, "isReady").mockImplementation(() => {
    probed.push(geometry.objectList.meshes.map((mesh) => mesh.name));
    return isReady();
  });
  graph.markReadinessDirty();
  expect(graph.readiness(camera)).toMatchObject({ ready: true });
  // The opaque box's geometry variant is one the pass never draws: no probe compiles it.
  expect(probed).toEqual([["blended"]]);
  graph.dispose();
});

it("holds a seeded Fog Volume geometry pass's readiness until its depth copy compiles, and retires that program with the graph", async () => {
  const { camera, graph } = await fogHost({}, undefined, opaqueAndBlended, { seedsFromSceneDepth: true });
  const seed = spatialGeometry(graph).seed!.wrapper;
  const compiled = vi.spyOn(seed, "isReady").mockReturnValue(false);
  graph.markReadinessDirty();
  expect(graph.readiness(camera)).toMatchObject({ ready: false });
  compiled.mockReturnValue(true);
  expect(graph.readiness(camera)).toMatchObject({ ready: true });
  const disposed = vi.spyOn(seed, "dispose");
  await graph.retire();
  expect(disposed).toHaveBeenCalledTimes(1);
});

// The depth copy samples one texel per pixel: a multisampled object pass resolves its depth for it.
it.each([["msaa4", true], ["fxaa", false]] as const)("with %s, a seeded Fog Volume geometry pass has the objects' depth resolved: %s", async (antiAliasing, resolved) => {
  const { graph } = await fogHost({}, undefined, (scene) => {
    const engine = scene.getEngine();
    Object.assign(engine.getCaps(), { maxMSAASamples: 4 });
    vi.spyOn(engine as NullEngine, "webGLVersion", "get").mockReturnValue(2);
    allowSceneScreenShadows(scene, () => false);
    requestSceneAntiAliasingMode(scene, antiAliasing);
    updateSceneRenderingSettings(scene, {});
  }, { seedsFromSceneDepth: true });
  expect(spatialGeometry(graph).seed).toBeDefined();
  expect((graph as unknown as { objects: FrameGraphObjectRendererTask }).objects.resolveMSAADepth).toBe(resolved);
  graph.dispose();
});

const AMBIENT_OCCLUSION = { ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true } };
const REFLECTIONS = { reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true } };

// Occlusion reads the scene's depth itself; of what that depth holds, only a surface that may reflect draws again.
it.each([
  ["ambient occlusion", AMBIENT_OCCLUSION, ["blended"]],
  ["reflections", REFLECTIONS, ["blended", "mirror"]],
  ["both", { ...AMBIENT_OCCLUSION, ...REFLECTIONS }, ["blended", "mirror"]],
] as const)("starts a geometry pass that also feeds %s from the scene's depth, after the objects", async (_name, effects, meshes) => {
  const { engine, graph, skipped } = await fogHost(effects, undefined, (scene) => {
    opaqueAndBlended(scene);
    addMirror(scene);
  }, { seedsFromSceneDepth: true });
  const tasks = graph.taskNames();
  expect(tasks.indexOf("Spatial Geometry")).toBeGreaterThan(tasks.indexOf("Forward objects"));
  // A surface drawn over its own depth is offset toward the camera; the offset ends with the pass.
  const offsets: Record<"pass" | "after", unknown[]> = { pass: [], after: [] };
  let where: "pass" | "after" | null = null;
  spatialGeometry(graph).onBeforeTaskExecute.add(() => { where = "pass"; });
  spatialGeometry(graph).onAfterTaskExecute.add(() => { where = "after"; });
  const setState = vi.spyOn(engine, "setState").mockImplementation((_culling, zOffset = 0, _force, _reverse, _back, _stencil, units = 0) => {
    if (where) offsets[where].push(`${zOffset},${units}`);
  });
  expect(skipped()).toEqual([]);
  expect(engine.setState).toBe(setState);
  expect(offsets.pass.filter((offset) => offset === "-0.1,-16")).toHaveLength("reflections" in effects ? 2 : 0);
  expect(new Set(offsets.after)).toEqual(new Set(["0,0"]));
  expect(spatialGeometry(graph).objectList.meshes.map((mesh) => mesh.name)).toEqual(meshes);
  graph.dispose();
});

it("takes the seeded pass's depth offset off the engine when one of its draws throws", async () => {
  const { engine, camera, graph } = await fogHost(REFLECTIONS, undefined, (scene) => { addMirror(scene); }, { seedsFromSceneDepth: true });
  const setState = engine.setState;
  let inPass = false, thrown = false;
  spatialGeometry(graph).onBeforeTaskExecute.add(() => { inPass = true; });
  const draw = engine.drawElementsType.bind(engine);
  vi.spyOn(engine, "drawElementsType").mockImplementation((...args) => {
    if (inPass && engine.setState !== setState) { thrown = true; throw new Error("lost draw"); }
    draw(...args);
  });
  try { graph.render(camera); } catch { /* However the view reports it. */ }
  expect(thrown).toBe(true);
  expect(engine.setState).toBe(setState);
  graph.dispose();
});

it.each([
  ["with Screen-Space Shadows, which the objects read", true, true],
  ["in the editor's viewport, whose depth holds its helpers", false, false],
] as const)("keeps the whole geometry pass before the objects %s", async (_name, screenShadows, game) => {
  // No light here casts shadows: the march idles (the fog keeps the geometry pass running), yet stays planned.
  const { graph, skipped } = await fogHost({ ...AMBIENT_OCCLUSION, ...REFLECTIONS }, undefined, (scene) => {
    opaqueAndBlended(scene);
    addMirror(scene);
    if (!screenShadows) return;
    allowSceneScreenShadows(scene, () => true);
    updateSceneRenderingSettings(scene, undefined, undefined, { screenShadows: "high" });
  }, { seedsFromSceneDepth: game });
  const tasks = graph.taskNames();
  expect(tasks.indexOf("Spatial Geometry")).toBeLessThan(tasks.indexOf("Forward objects"));
  expect(skipped()).toEqual(screenShadows ? ["Screen shadows"] : []);
  expect(spatialGeometry(graph).seed).toBeUndefined();
  expect(spatialGeometry(graph).objectList.meshes.map((mesh) => mesh.name)).toEqual(["opaque", "blended", "mirror"]);
  graph.dispose();
});

it("draws a whole geometry pass's opaque surfaces of one Material nearest first, and its cut-out ones as created", async () => {
  const { graph, skipped } = await fogHost(AMBIENT_OCCLUSION, undefined, (scene) => {
    const opaque = new StandardMaterial("opaque", scene);
    const cutout = new StandardMaterial("cutout", scene);
    cutout.transparencyMode = StandardMaterial.MATERIAL_ALPHATEST;
    vi.spyOn(cutout, "needAlphaTestingForMesh").mockReturnValue(true);
    for (const [kind, material] of [["opaque", opaque], ["cutout", cutout]] as const)
      for (const [place, z] of [["far", 200], ["near", 0], ["middle", 100]] as const) {
        const mesh = MeshBuilder.CreateBox(`${kind} ${place}`, {}, scene);
        mesh.material = material;
        mesh.position.z = z;
      }
  });
  const drawn: string[] = [];
  let inPass = false;
  spatialGeometry(graph).onBeforeTaskExecute.add(() => { inPass = true; });
  spatialGeometry(graph).onAfterTaskExecute.add(() => { inPass = false; });
  // The first frame fills the pass's list.
  skipped();
  for (const mesh of spatialGeometry(graph).objectList.meshes as unknown as Mesh[])
    mesh.onBeforeDrawObservable.add(() => { if (inPass) drawn.push(mesh.name); });
  skipped();
  expect(drawn.filter((name) => name.startsWith("opaque"))).toEqual(["opaque near", "opaque middle", "opaque far"]);
  expect(drawn.filter((name) => name.startsWith("cutout"))).toEqual(["cutout far", "cutout near", "cutout middle"]);
  graph.dispose();
});

const REFLECTION_TASKS = ["Scene Reflections", "Scene Reflections Blur X", "Scene Reflections Blur Y"];

// The Fog Volume lies ahead of the camera and is behind it here, so its march idles throughout.
it.each([
  // Seeded, occlusion asks the geometry pass for nothing; whole, it still reads that pass's normals.
  ["a game's world view", true, AMBIENT_OCCLUSION, ["Spatial Geometry"]],
  ["the editor's viewport", false, AMBIENT_OCCLUSION, []],
  // Without occlusion nothing is left to compose either.
  ["a view without occlusion", false, {}, ["Spatial Geometry", "Scene Effects Compose"]],
] as const)("idles the reflections of %s while no surface that may reflect is in view, without rebuilding", async (_name, game, effects, alsoIdle) => {
  let mirror!: Mesh;
  const { camera, graph, skipped } = await fogHost({ ...effects, ...REFLECTIONS }, undefined, (scene) => {
    opaqueAndBlended(scene);
    mirror = addMirror(scene);
  }, { seedsFromSceneDepth: game });
  camera.rotation.y = Math.PI;
  for (const mesh of camera.getScene().meshes) mesh.position.z = -800;
  const builds = graph.diagnostics().graphBuilds;
  expect(skipped()).toEqual(["Scene Volumetric Lighting"]);
  mirror.position.z = 800;
  expect(skipped().sort()).toEqual(["Scene Volumetric Lighting", ...REFLECTION_TASKS, ...alsoIdle].sort());
  // Back in the very frame it shows again.
  mirror.position.z = -800;
  expect(skipped()).toEqual(["Scene Volumetric Lighting"]);
  expect(graph.diagnostics().graphBuilds).toBe(builds);
  graph.dispose();
});

const SCENE_LINEAR = { colorPipeline: { ...DEFAULT_RENDER_EFFECTS.colorPipeline, mode: "sceneLinear" as const } };

// Scene Linear always has a Display Color pass: it applies every spatial effect, so none has a full-size pass of its own.
it.each([
  ["Scene Linear", false, SCENE_LINEAR],
  ["Display Space", true, {}],
] as const)("under %s, composes occlusion, reflections and fog in a pass of their own: %s", async (_name, apart, pipeline) => {
  const { graph, skipped } = await fogHost({ ...pipeline, ...AMBIENT_OCCLUSION, ...REFLECTIONS, bloom: { ...DEFAULT_RENDER_EFFECTS.bloom, enabled: true, threshold: 0.5 } },
    undefined, (scene) => { opaqueAndBlended(scene); addMirror(scene); }, { seedsFromSceneDepth: true });
  const tasks = graph.taskNames();
  expect(tasks.includes("Scene Effects Compose")).toBe(apart);
  // Bloom takes its highlights after the marches either way; only their composition moved behind it.
  expect(tasks.indexOf("Scene Effects Bloom")).toBeGreaterThan(tasks.indexOf("Scene Volumetric Lighting"));
  const display = (graph as unknown as { effectsGraph: { displayColorPrograms: Map<boolean, Effect> } }).effectsGraph.displayColorPrograms.get(false)!;
  const bound = vi.spyOn(display, "_bindTexture");
  expect(skipped()).toEqual([]);
  const samples = ["aoSampler", "sceneDepthSampler", "reflectionSampler", "normalSampler", "reflectivitySampler", "fogSampler"];
  expect(samples.filter((name) => bound.mock.calls.some(([sampler]) => sampler === name))).toEqual(apart ? [] : samples);
  graph.dispose();
});

it.each([
  ["Scene Linear", SCENE_LINEAR, true],
  ["Display Space, whose compose fogs the colour before bloom", {}, false],
] as const)("takes bloom's highlights from the fogged colour under %s, and reads no fog of an idle march", async (_name, pipeline, applies) => {
  const { camera, graph, skipped } = await fogHost({ ...pipeline, bloom: { ...DEFAULT_RENDER_EFFECTS.bloom, enabled: true, threshold: 0.5 } });
  const { effectsGraph } = graph as unknown as { effectsGraph: { tasks: FrameGraphTask[] } };
  const bloom = effectsGraph.tasks.find((task) => task instanceof FrameGraphBloomBlurTask) as FrameGraphBloomBlurTask;
  const extract = bloom.effects[0]!;
  const active = vi.spyOn(extract, "setFloat"), bound = vi.spyOn(extract, "_bindTexture");
  const fogged = () => {
    active.mockClear();
    skipped();
    return active.mock.calls.filter(([name]) => name === "fogActive").map(([, value]) => value);
  };
  expect(fogged()).toEqual(applies ? [1] : []);
  expect(bound.mock.calls.some(([name]) => name === "fogSampler")).toBe(applies);
  camera.rotation.y = Math.PI;
  expect(fogged()).toEqual(applies ? [0] : []);
  graph.dispose();
});

it("leaves out in the Display Color pass the terms of what idles this frame", async () => {
  let mirror!: Mesh;
  const { camera, graph, skipped } = await fogHost({ ...SCENE_LINEAR, ...AMBIENT_OCCLUSION, ...REFLECTIONS }, undefined,
    (scene) => { mirror = addMirror(scene); }, { seedsFromSceneDepth: true });
  const floats = vi.spyOn(Effect.prototype, "setFloat");
  const active = () => {
    floats.mockClear();
    skipped();
    return Object.fromEntries(["reflectionActive", "fogActive"].map((name) => [name, floats.mock.calls.filter((call) => call[0] === name).map((call) => call[1])]));
  };
  expect(active()).toEqual({ reflectionActive: [1], fogActive: [1] });
  mirror.position.z = -800;
  expect(active()).toEqual({ reflectionActive: [0], fogActive: [1] });
  camera.rotation.y = Math.PI;
  expect(active()).toEqual({ reflectionActive: [1], fogActive: [0] });
  graph.dispose();
});

it("traces reflections from the very frame a script raises Metallic, and compiles nothing for it then", async () => {
  let metallic = 0;
  let mirror!: Mesh;
  const { engine, graph, skipped } = await fogHost({ ...AMBIENT_OCCLUSION, ...REFLECTIONS }, undefined, (scene) => {
    opaqueAndBlended(scene);
    mirror = addMirror(scene);
    followReflectiveParameters(mirror.material!, {
      outputs: { metallic: { kind: "operation", operationId: "metallic", pinId: "out" } },
      operations: [{ id: "metallic", nodeType: "param.float", inputs: {}, properties: { name: "Metallic", value: [0] }, source: { nodeId: "metallic", path: [] } }],
    } as unknown as Parameters<typeof followReflectiveParameters>[1], () => ({ kind: "float", value: metallic }));
  }, { seedsFromSceneDepth: true });
  const drawn = () => spatialGeometry(graph).objectList.meshes.map((mesh) => mesh.name);
  const builds = graph.diagnostics().graphBuilds;
  expect(skipped()).toEqual(REFLECTION_TASKS);
  expect(drawn()).toEqual(["blended"]);
  metallic = 0.6;
  refreshReflection(mirror.material!);
  const compile = vi.spyOn(engine, "createEffect");
  expect(skipped()).toEqual([]);
  expect(drawn()).toEqual(["blended", "mirror"]);
  expect(compile).not.toHaveBeenCalled();
  expect(graph.diagnostics().graphBuilds).toBe(builds);
  graph.dispose();
});

it("leaves occlusion alone, without a geometry pass, until a Material that may reflect loads, and prepares the view again then", async () => {
  const { engine, scene, camera } = host();
  Object.assign(engine.getCaps(), {
    maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true,
    textureHalfFloatRender: true, textureFloatRender: true, texelFetch: true,
  });
  updateSceneRenderingSettings(scene, { mode: "pbr", effects: { ...DEFAULT_RENDER_EFFECTS, ...AMBIENT_OCCLUSION, ...REFLECTIONS } });
  opaqueAndBlended(scene);
  const graph = new ForwardSceneFrameGraph(scene, { seedsFromSceneDepth: true });
  await graph.prepare(camera);
  expect(graph.taskNames()).not.toEqual(expect.arrayContaining(["Spatial Geometry"]));
  expect(graph.taskNames()).not.toEqual(expect.arrayContaining(["Scene Reflections"]));
  const mirror = addMirror(scene);
  // No frame of the old graph is drawn as if it reflected, nor one of a half-built graph.
  expect(graph.readiness(camera)).toMatchObject({ ready: false, preparationRequired: true });
  await graph.prepare(camera);
  expect(graph.taskNames()).toEqual(expect.arrayContaining(["Spatial Geometry", ...REFLECTION_TASKS]));
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(spatialGeometry(graph).objectList.meshes.map((mesh) => mesh.name)).toContain(mirror.name);
  graph.dispose();
});

// A Text or User Interface Material writes its colour alone, never the geometry targets: drawn into the multi-target
// geometry pass (a Scene Layer's editor view under the project's ambient occlusion), its draw is a GL error on ANGLE.
it("leaves meshes drawing a Text or User Interface Material out of the spatial geometry pass", async () => {
  const { graph, skipped } = await fogHost({ ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true } }, undefined, (scene) => {
    opaqueAndBlended(scene);
    for (const domain of ["text", "ui"]) {
      const overlay = MeshBuilder.CreatePlane(domain, {}, scene);
      overlay.material = new StandardMaterial(`${domain} material`, scene);
      overlay.material.metadata = { materialDomain: domain };
      overlay.material.alpha = 0.5;
    }
  });
  skipped();
  expect(spatialGeometry(graph).objectList.meshes.map((mesh) => mesh.name)).toEqual(["opaque", "blended"]);
  graph.dispose();
});

/** A world view with Screen-Space Shadows at High and no Fog Volume: a sun (shadowed as `shadowed` says) over a plane. */
async function screenShadowsHost(shadowed: boolean, effects: Partial<typeof DEFAULT_RENDER_EFFECTS> = {}, nullEngine?: NullEngine,
  quality?: ReturnType<typeof normalizeRenderingQuality>) {
  const { engine, scene, camera } = host(nullEngine);
  Object.assign(engine.getCaps(), {
    maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true,
    textureHalfFloatRender: true, textureFloatRender: true, texelFetch: true,
  });
  engine._features.supportCSM = true;
  updateSceneRenderingSettings(scene, {
    mode: "pbr", effects: { ...DEFAULT_RENDER_EFFECTS, ...effects }, shadows: normalizeShadowSettings({ cascades: 1, mapSize: 256 }),
    ...(quality ? { quality } : {}),
  });
  allowSceneScreenShadows(scene, () => true);
  updateSceneRenderingSettings(scene, undefined, undefined, { screenShadows: "high" });
  const sun = new DirectionalLight("sun", new Vector3(0, -1, 0.2), scene);
  MeshBuilder.CreatePlane("receiver", { size: 2 }, scene).position.z = 1;
  addMirror(scene);
  const controller = sceneShadowController(scene);
  controller.register(sun, shadowed);
  controller.sync();
  const graph = new ForwardSceneFrameGraph(scene);
  await graph.prepare(camera);
  /**
   * The first presented frame's skipped tasks, and whether the objects' draws read the march's target (else the lit
   * placeholder, read off). A shadow map's change holds a frame or two for its casters' readiness.
   */
  const frame = () => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const captured = captureRenderFrame(engine, () => graph.render(camera));
      if ((captured.value as { rendered?: boolean }).rendered === false) continue;
      expect(captured.value).toEqual({ path: "frameGraph", drewOutput: true });
      const skipped = captured.report.stages.filter((stage) => stage.kind === "task" && stage.fallbackPasses).map((stage) => stage.name);
      // The objects pass of the graph now prepared (a projection change rebuilds it).
      const objectsPass = (graph as unknown as { objects: FrameGraphObjectRendererTask }).objects.objectRenderer.renderPassId;
      return { skipped: skipped.sort(), reads: screenShadowsForPass(scene, objectsPass) !== null };
    }
    throw new Error("The view presented no frame.");
  };
  /** Casts or stops casting the sun's shadows; the view's preparation writes the light block the next frame draws with. */
  const cast = async (on: boolean) => {
    controller.register(sun, on);
    controller.sync();
    await graph.prepare(camera);
  };
  return { scene, camera, graph, frame, cast };
}
const SCREEN_SHADOW_TASKS = ["Screen shadows", "Spatial Geometry"];

it("marches Screen-Space Shadows into a half-resolution target, rounded up", async () => {
  const options = new NullEngineOptions();
  options.renderWidth = 161;
  options.renderHeight = 127;
  const { graph, frame } = await screenShadowsHost(true, {}, new NullEngine(options));
  expect(frame()).toEqual({ skipped: [], reads: true });
  const { textureManager } = (graph as unknown as { graph: FrameGraph }).graph;
  const [handle] = [...textureManager._textures].find(([, entry]) => entry?.name === "Screen shadows")!;
  expect(textureManager.getTextureDescription(handle).size).toEqual({ width: 81, height: 64 });
  graph.dispose();
});

it("idles Screen-Space Shadows and the geometry pass without a shadowed sun, reading none, and marches again once the sun casts, without rebuilding", async () => {
  const { scene, graph, frame, cast } = await screenShadowsHost(true);
  const builds = graph.diagnostics().graphBuilds;
  expect(frame()).toEqual({ skipped: [], reads: true });
  await cast(false);
  expect(hapticShadowedSun(scene)).toBeNull();
  expect(frame()).toEqual({ skipped: SCREEN_SHADOW_TASKS, reads: false });
  await cast(true);
  expect(frame()).toEqual({ skipped: [], reads: true });
  expect(graph.diagnostics().graphBuilds).toBe(builds);
  graph.dispose();
});

it("idles Screen-Space Shadows and the geometry pass for an orthographic camera, and marches again once it turns perspective", async () => {
  const { camera, graph, frame } = await screenShadowsHost(true);
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  Object.assign(camera, { orthoLeft: -2, orthoRight: 2, orthoTop: 2, orthoBottom: -2 });
  await graph.prepare(camera);
  expect(frame()).toEqual({ skipped: SCREEN_SHADOW_TASKS, reads: false });
  camera.mode = Camera.PERSPECTIVE_CAMERA;
  await graph.prepare(camera);
  expect(frame()).toEqual({ skipped: [], reads: true });
  graph.dispose();
});

// A Scene Layer's editor view (`excludeSceneSpatialEffects`) has no world for the spatial effects: it builds none of
// their passes whatever the project enables, through later settings updates too, and keeps its screen effects.
it("builds no spatial geometry, effect or Screen-Space Shadows pass for a Scene without spatial effects", async () => {
  const spatialTasks = (names: string[]) => names.filter((name) => SPATIAL_TASK_PREFIXES.some((prefix) => name.startsWith(prefix)));
  const effects = {
    ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true },
    reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true },
    volumetricLighting: { ...DEFAULT_RENDER_EFFECTS.volumetricLighting, enabled: true },
    bloom: { ...DEFAULT_RENDER_EFFECTS.bloom, enabled: true },
  };
  const { scene, camera, graph, frame } = await screenShadowsHost(true, effects);
  expect(spatialTasks(graph.taskNames())).toEqual(expect.arrayContaining(
    ["Spatial Geometry", "Screen shadows", "Scene Ambient Occlusion", "Scene Reflections", "Scene Effects Compose"]));
  expect(frame().reads).toBe(true);
  excludeSceneSpatialEffects(scene);
  await graph.prepare(camera);
  expect(spatialTasks(graph.taskNames())).toEqual([]);
  expect(graph.taskNames()).toContain("Scene Effects Bloom");
  expect(frame()).toEqual({ skipped: [], reads: false });
  // A later project or quality update plans them out again.
  updateSceneRenderingSettings(scene, { mode: "pbr", effects: { ...DEFAULT_RENDER_EFFECTS, ...effects } }, undefined, { screenShadows: "high" });
  await graph.prepare(camera);
  expect(spatialTasks(graph.taskNames())).toEqual([]);
  expect(sceneRenderingSettings(scene).effectsPlan).toMatchObject(
    { ambientOcclusion: null, reflections: null, volumetricLighting: null, screenShadows: null });
  graph.dispose();
});
const SPATIAL_TASK_PREFIXES = ["Spatial Geometry", "Screen shadows", "Scene Ambient Occlusion", "Scene Reflections", "Scene Volumetric Lighting",
  "Scene Effects Compose"];

it("keeps the geometry pass for ambient occlusion while Screen-Space Shadows idle", async () => {
  const { graph, frame } = await screenShadowsHost(false, { ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true } });
  expect(frame()).toEqual({ skipped: ["Screen shadows"], reads: false });
  graph.dispose();
});

// High plans volumetric lighting; its march and occlusion's are at half the render size, as the screen shadows'.
const HIGH = normalizeRenderingQuality(qualityPresetPatch("high"));
const ULTRA = normalizeRenderingQuality(qualityPresetPatch("ultra"));

it("draws the screen shadows before the objects and the ambient occlusion and volumetric marches in passes of their own after them", async () => {
  const { graph, frame } = await screenShadowsHost(true, {
    ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true },
    volumetricLighting: { ...DEFAULT_RENDER_EFFECTS.volumetricLighting, enabled: true },
  }, undefined, HIGH);
  const tasks = graph.taskNames();
  expect(tasks.slice(tasks.indexOf("Spatial Geometry"), tasks.indexOf("Forward objects") + 1))
    .toEqual(["Spatial Geometry", "Screen shadows", "Forward objects"]);
  expect(tasks.indexOf("Scene Ambient Occlusion")).toBeGreaterThan(tasks.indexOf("Forward objects"));
  expect(tasks.indexOf("Scene Volumetric Lighting")).toBeGreaterThan(tasks.indexOf("Forward objects"));
  expect(frame()).toEqual({ skipped: [], reads: true });
  graph.dispose();
});

it.each([
  // Ultra's full occlusion blurs in two separable passes; High's reduced one in one.
  ["Ultra", ULTRA, ["Scene Ambient Occlusion Blur X", "Scene Ambient Occlusion Blur Y"]],
  ["High", HIGH, ["Scene Ambient Occlusion Blur"]],
])("draws each ambient occlusion and reflection blur in a pass of its own at %s", async (_tier, quality, occlusionBlurs) => {
  const { graph, frame } = await screenShadowsHost(true, {
    ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true },
    reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true },
  }, undefined, quality);
  expect(graph.taskNames().filter((name) => /^(Scene Ambient Occlusion|Scene Reflections)( Blur( [XY])?)?$/.test(name))).toEqual([
    "Scene Ambient Occlusion", ...occlusionBlurs,
    "Scene Reflections", "Scene Reflections Blur X", "Scene Reflections Blur Y",
  ]);
  expect(frame()).toEqual({ skipped: [], reads: true });
  graph.dispose();
});

// Bloom at weight 0 and Real-Time Reflections at strength 0 in Scene Linear write their input unchanged
// (`withoutIdleStages`): the chain leaves them out. Ambient occlusion at strength 0 is not exact (its compose's floor).
it.each([
  ["bloom", { bloom: { ...DEFAULT_RENDER_EFFECTS.bloom, enabled: true, weight: 0 } }, "Scene Effects Bloom", false],
  ["bloom", { bloom: { ...DEFAULT_RENDER_EFFECTS.bloom, enabled: true, weight: 0.15 } }, "Scene Effects Bloom", true],
  ["reflections", { reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true, strength: 0 } }, "Scene Reflections", false],
  ["reflections", { reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true, strength: 0.5 } }, "Scene Reflections", true],
  ["ambient occlusion", { ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true, strength: 0 } },
    "Scene Ambient Occlusion", true],
] as const)("in Scene Linear, builds %s's passes only where they change the image (%o)", async (_name, effects, task, built) => {
  const { engine, scene, camera } = host();
  Object.assign(engine.getCaps(), {
    maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true,
    textureHalfFloatRender: true, textureFloatRender: true, texelFetch: true,
  });
  updateSceneRenderingSettings(scene, {
    mode: "pbr",
    effects: { ...DEFAULT_RENDER_EFFECTS, colorPipeline: { ...DEFAULT_RENDER_EFFECTS.colorPipeline, mode: "sceneLinear" }, ...effects },
  });
  addMirror(scene);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toMatchObject({ path: "frameGraph" });
  expect(graph.taskNames().includes(task)).toBe(built);
  graph.dispose();
});

it("never skips scene-wide fog, which fogs pixels without any Fog Volume in view", async () => {
  const volumetricLighting = { ...DEFAULT_RENDER_EFFECTS.volumetricLighting, enabled: true, density: 0.3 };
  const { camera, graph, skipped } = await fogHost({ volumetricLighting }, normalizeRenderingQuality(qualityPresetPatch("high")));
  camera.rotation.y = Math.PI;
  expect(skipped()).toEqual([]);
  graph.dispose();
});

it("redraws without advancing native animation or catching up after resume", async () => {
  const path = "frameGraph";
  const { scene, camera, engine } = host();
  const moving = new TransformNode("moving", scene);
  const animation = new Animation("move", "position.x", 60, Animation.ANIMATIONTYPE_FLOAT);
  animation.setKeys([{ frame: 0, value: 0 }, { frame: 600, value: 100 }]);
  moving.animations = [animation];
  scene.beginAnimation(moving, 0, 600, true);
  const clock = vi.spyOn(PrecisionDate, "Now", "get");
  clock.mockReturnValue(engine.startTime + 1000);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toMatchObject({ path });
  graph.render(camera);
  clock.mockReturnValue(engine.startTime + 1100);
  graph.render(camera);
  expect(moving.position.x).toBeCloseTo(1);
  setSceneGameTimePaused(scene, true);
  const frame = scene.getFrameId();
  clock.mockReturnValue(engine.startTime + 11100);
  expect(graph.render(camera)).toMatchObject({ path });
  expect(scene.getFrameId()).toBe(frame + 1);
  expect(moving.position.x).toBeCloseTo(1);
  setSceneGameTimePaused(scene, false);
  clock.mockReturnValue(engine.startTime + 11200);
  graph.render(camera);
  expect(moving.position.x).toBeCloseTo(2);
  graph.dispose();
});

it("keeps occlusion's march and blurs in one half-float channel, which every reader of them takes", async () => {
  const options = new NullEngineOptions();
  options.renderWidth = 160;
  options.renderHeight = 128;
  const { engine, scene, camera } = host(new NullEngine(options));
  // The spatial chain needs four float targets and depth sampling.
  Object.assign(engine.getCaps(), {
    maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true,
    textureHalfFloatRender: true, textureFloatRender: true, texelFetch: true,
  });
  updateSceneRenderingSettings(scene, {
    mode: "pbr",
    antiAliasing: { method: "off" },
    effects: { ...DEFAULT_RENDER_EFFECTS, ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true } },
    quality: normalizeRenderingQuality({
      postprocessing: { resolutionScale: 1, ambientOcclusion: true, ambientOcclusionDetail: "full" },
    }),
  });
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    const { textureManager } = (graph as unknown as { graph: FrameGraph }).graph;
    const formats = Object.fromEntries([...textureManager._textures].filter(([, entry]) => entry?.name.startsWith("Scene Ambient Occlusion"))
      .map(([handle, entry]) => [entry!.name, textureManager.getTextureFromHandle(handle)!.format]));
    expect(formats).toEqual({
      "Scene Ambient Occlusion": Constants.TEXTUREFORMAT_R,
      "Scene Ambient Occlusion Blur X": Constants.TEXTUREFORMAT_R,
      "Scene Ambient Occlusion Blur Y": Constants.TEXTUREFORMAT_R,
    });
    // The 160 × 128 RGBA16F compose, and two 80 × 64 R16F targets at 2 B a pixel (the march and Blur Y share one
    // texture: the blur Y writes after the blur X has read the march), where RGBA16F took 8 B.
    expect(managedRenderReservations(engine).categoryBytes.postprocess).toBe(160 * 128 * 8 + 2 * 80 * 64 * 2);
  } finally {
    graph.dispose();
  }
});

it("sizes every screen-space target of the world view from its render scale; only the backbuffer stays at output size", async () => {
  const options = new NullEngineOptions();
  options.renderWidth = 160;
  options.renderHeight = 128;
  const { engine, scene, camera } = host(new NullEngine(options));
  // The spatial chain needs four float targets and depth sampling.
  Object.assign(engine.getCaps(), {
    maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true,
    textureHalfFloatRender: true, textureFloatRender: true, texelFetch: true,
  });
  updateSceneRenderingSettings(scene, {
    mode: "pbr",
    antiAliasing: { method: "off" },
    effects: {
      ...DEFAULT_RENDER_EFFECTS,
      ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true },
      reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true },
      volumetricLighting: { ...DEFAULT_RENDER_EFFECTS.volumetricLighting, enabled: true },
    },
    quality: normalizeRenderingQuality({
      postprocessing: {
        resolutionScale: 1, ambientOcclusion: true, reflections: true, volumetricLighting: true,
        ambientOcclusionDetail: "full", volumetricDetail: "full",
      },
    }),
  });
  new PointLight("light", new Vector3(0, 2, 0), scene);
  addMirror(scene);
  const graph = new ForwardSceneFrameGraph(scene);
  /** Every texture the graph creates (not imported or aliased), by name, as width x height. */
  const sizes = () => {
    const { textureManager } = (graph as unknown as { graph: FrameGraph }).graph;
    return Object.fromEntries([...textureManager._textures].filter(([, entry]) => entry && !entry.refHandle).map(([handle, entry]) => {
      const { size } = textureManager.getTextureDescription(handle);
      return [entry!.name, `${size.width}x${size.height}`];
    }));
  };
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    // Each effect's own scale (the defaults' 0.5) applies on top of the render size.
    const full = {
      "backbuffer color": "160x128", "backbuffer depth/stencil": "160x128",
      "Scene Effects Scene Color": "160x128", "Scene Effects Scene Z": "160x128",
      "Spatial Geometry Z": "160x128", "Spatial Geometry ViewDepth": "160x128",
      "Spatial Geometry WorldNormal": "160x128", "Spatial Geometry Reflectivity": "160x128",
      "Scene Ambient Occlusion": "80x64", "Scene Ambient Occlusion Blur X": "80x64", "Scene Ambient Occlusion Blur Y": "80x64",
      "Scene Reflections": "80x64", "Scene Reflections Blur X": "80x64", "Scene Reflections Blur Y": "80x64",
      "Scene Volumetric Lighting": "80x64", "Scene Effects Compose": "160x128",
    };
    expect(sizes()).toEqual(full);
    // Half the render scale halves every target but the backbuffer, which the view's output copy fills.
    setSceneOutputScale(scene, 0.5);
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    const half = Object.fromEntries(Object.entries(full).map(([name, size]) => {
      if (name.startsWith("backbuffer")) return [name, size];
      const [width, height] = size.split("x").map(Number);
      return [name, `${width! / 2}x${height! / 2}`];
    }));
    expect(sizes()).toMatchObject(half);
    expect(Object.keys(sizes()).filter((name) => !(name in half))).toEqual([]);
  } finally {
    graph.dispose();
  }
});

it("splits ForwardSceneFrameGraph for projected decals while the scene has authored decals or spawned any since its last clear", async () => {
  const { DECAL_CLASS_ID, RENDER_QUALITY_PROFILES, decalBindings } = await import("@haptic/core");
  const { clearDecals, sceneDecalHost, sceneDecalStats, spawnDynamicDecal, upsertDecals } = await import("./decal-pass");
  const { scene, camera } = host();
  camera.position.set(0, 2, -10);
  camera.setTarget(new Vector3(0, 0, 0));
  updateSceneRenderingSettings(scene, {
    effects: { ...DEFAULT_RENDER_EFFECTS, toneMapping: "none" },
    antiAliasing: { method: "off" },
    quality: RENDER_QUALITY_PROFILES.low,
  });
  const graph = new ForwardSceneFrameGraph(scene);
  const taskNames = () => (graph as unknown as { graph: FrameGraph }).graph.tasks.map((task) => task.name);
  try {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    const baseTasks = taskNames();
    expect(baseTasks).not.toContain("Decal split");
    expect(baseTasks).not.toContain("Forward decals");
    expect(baseTasks).not.toContain("Forward transparent");

    const root = new TransformNode("decal-actor", scene);
    upsertDecals(scene, "decal-actor", root, decalBindings([
      { id: "d1", classId: DECAL_CLASS_ID, properties: { materialGuid: "scorch" } },
    ]));
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    const decalTasks = taskNames();
    expect(decalTasks).toContain("Decal split");
    expect(decalTasks).toContain("Forward decals");
    expect(decalTasks).toContain("Forward transparent");
    expect(decalTasks.indexOf("Forward objects")).toBeLessThan(decalTasks.indexOf("Forward decals"));
    expect(decalTasks.indexOf("Forward decals")).toBeLessThan(decalTasks.indexOf("Forward transparent"));

    clearDecals(scene);
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    const clearedTasks = taskNames();
    expect(clearedTasks).not.toContain("Decal split");
    expect(clearedTasks).not.toContain("Forward decals");

    // The first Spawn Decal adds the pass; expiry and later spawns reuse that graph until the decals are cleared.
    const spawn = () => spawnDynamicDecal(scene, {
      materialGuid: "impact", position: [0, 0, 0], rotation: [0, 0, 0, 1], size: [1, 1, 1], lifetime: 1,
    });
    spawn();
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    const spawnedGraph = (graph as unknown as { graph: FrameGraph }).graph;
    expect(taskNames()).toContain("Forward decals");
    sceneDecalHost(scene).advanceTimers(2);
    expect(sceneDecalStats(scene).dynamic).toBe(0);
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    spawn();
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect((graph as unknown as { graph: FrameGraph }).graph).toBe(spawnedGraph);
    expect(taskNames()).toContain("Forward decals");
    clearDecals(scene);
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(taskNames()).not.toContain("Forward decals");
  } finally {
    graph.dispose();
  }
});

// A replaced graph's decal split goes with it: its transparent pass holds an object renderer, a depth-peeling renderer
// with its own full-screen quad, a scene uniform buffer and render pass ids, which each settings change or restore that
// built the graph again once kept for the session.
it("releases a replaced graph's decal split, holding the same GPU buffers after every rebuild", async () => {
  const { DECAL_CLASS_ID, RENDER_QUALITY_PROFILES, decalBindings } = await import("@haptic/core");
  const { clearDecals, upsertDecals } = await import("./decal-pass");
  const { engine, scene, camera } = host();
  camera.position.set(0, 2, -10);
  camera.setTarget(new Vector3(0, 0, 0));
  updateSceneRenderingSettings(scene, {
    effects: { ...DEFAULT_RENDER_EFFECTS, toneMapping: "none" },
    antiAliasing: { method: "off" },
    quality: RENDER_QUALITY_PROFILES.low,
  });
  // The vertex and index buffers the Engine holds.
  const buffers = new Set<object>();
  for (const name of ["createVertexBuffer", "createDynamicVertexBuffer", "createIndexBuffer"] as const) {
    const create = engine[name].bind(engine) as (...args: unknown[]) => object;
    vi.spyOn(engine, name).mockImplementation(((...args: unknown[]) => {
      const buffer = create(...args);
      buffers.add(buffer);
      return buffer;
    }) as never);
  }
  const release = engine._releaseBuffer.bind(engine);
  vi.spyOn(engine, "_releaseBuffer").mockImplementation((buffer) => {
    const released = release(buffer);
    if (released) buffers.delete(buffer);
    return released;
  });
  const graph = new ForwardSceneFrameGraph(scene);
  const root = new TransformNode("decal-actor", scene);
  const held: number[] = [];
  try {
    for (let round = 0; round < 4; round++) {
      upsertDecals(scene, "decal-actor", root, decalBindings([{ id: "d1", classId: DECAL_CLASS_ID, properties: { materialGuid: "scorch" } }]));
      expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
      clearDecals(scene);
      expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
      held.push(buffers.size);
    }
  } finally {
    graph.dispose();
  }
  expect(new Set(held).size, `buffers held after each round: ${held.join(", ")}`).toBe(1);
});


import { CascadedShadowGenerator } from "@babylonjs/core/Lights/Shadows/cascadedShadowGenerator";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Constants } from "@babylonjs/core/Engines/constants";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine, NullEngineOptions } from "@babylonjs/core/Engines/nullEngine";
import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { Scene } from "@babylonjs/core/scene";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { afterEach, expect, it, vi } from "vitest";
import {
  createDefaultRenderTargetCaptureProperties, createDefaultWaterDefinition, DEFAULT_RENDER_EFFECTS, normalizeRenderingQuality, normalizeShadowSettings,
  normalizeWaterBody, outlineBindings, type RenderTargetCaptureQuality,
} from "@haptic/core";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { SceneOutlineHost } from "./scene-outline-host";
import { managedRenderReservations } from "./managed-render-resources";
import { RenderTargetCaptures } from "./render-target-capture";
import { updateSceneRenderingSettings } from "./render-settings";
import { openRenderChangeReader, renderChangeJournalStats } from "./render-change-journal";
import { SceneRenderCoordinator } from "./scene-render-coordinator";
import { sceneShadowController } from "./shadow-controller";
import { AtlasCascadedShadowGenerator, SHADOW_ATLAS_BYTES_PER_TEXEL, shadowAtlasBytes } from "./shadow-atlas";
import { awaitsFirstDraw } from "./shadow-first-draw";
import { enableHeadlessCascades } from "./shadow-test-fixtures";
import { configureEditorRenderingGroups } from "./sorting";
import { createWaterMesh } from "./water-mesh";
import { isMainWaterPass, waterSceneCopyForPass } from "./water-scene-copy";
import { builtInWaterMaterial } from "./water-template";

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

/**
 * A scene view (the editor viewport or Play) over a lake, a pier box and an
 * editor helper, with one capture aimed at the lake. The capture renders from
 * the view's own frame, as in the editor and Play.
 */
function host(quality: RenderTargetCaptureQuality) {
  const options = new NullEngineOptions();
  options.renderWidth = 96;
  options.renderHeight = 64;
  const engine = adaptNullEngineFrameGraph(new NullEngine(options));
  engines.push(engine);
  // Refraction samples a half-float scene copy.
  engine.getCaps().textureHalfFloatRender = true;
  // NullEngine does not record the GPU allocator's format metadata.
  const allocate = engine.createRenderTargetTexture.bind(engine);
  vi.spyOn(engine, "createRenderTargetTexture").mockImplementation((size, creation) => {
    const target = allocate(size, creation);
    target.texture!.format = Constants.TEXTUREFORMAT_RGBA;
    return target;
  });
  const scene = new Scene(engine);
  configureEditorRenderingGroups(scene);
  const camera = new FreeCamera("Main Camera", new Vector3(0, 600, -1200), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 400, length: 400, resolution: 8 }),
    { ...createDefaultWaterDefinition(), refraction: 0.35 }, builtInWaterMaterial(scene));
  const pier = MeshBuilder.CreateBox("pier", { size: 100 }, scene);
  pier.material = new StandardMaterial("pier", scene);
  pier.position.y = 50;
  const helper = MeshBuilder.CreateBox("helper", { size: 100 }, scene);
  helper.metadata = { editorHelper: true };
  const view = new SceneRenderCoordinator(scene);
  const captures = new RenderTargetCaptures(scene);
  captures.setAssets(new Map([["target", { mode: "SceneColor", width: 32, height: 16 }]]),
    new Map([["texture", { renderTargetGuid: "target" }]]));
  const root = new Mesh("Capture Root", scene);
  root.position.set(0, 500, -600);
  root.lookAt(Vector3.Zero());
  const settings = { ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: "target", quality };
  captures.configure("capture", settings, () => root);
  const output = captures.acquireTexture("texture")!.resource;
  return { engine, scene, camera, lake, pier, helper, view, captures, root, settings, output };
}

/** Compiled defines of `mesh` in render pass `pass` ("" before that pass has an effect). */
function compiled(mesh: Mesh, pass: number): string {
  return mesh.subMeshes[0]!._getDrawWrapper(pass)?.effect?.defines ?? "";
}

/**
 * Render scene view frames until the capture publishes. NullEngine never
 * completes a raw upload, so stand in for the water field textures' GPU upload.
 */
async function untilPublished(scene: Scene, view: SceneRenderCoordinator, captures: RenderTargetCaptures): Promise<void> {
  await vi.waitFor(() => {
    for (const texture of scene.textures) {
      const internal = texture.getInternalTexture();
      if (internal) internal.isReady = true;
    }
    view.render();
    expect(captures.diagnostics()[0]?.published).toBe(true);
  }, { timeout: 5000 });
}

it("keeps Fast on the lightweight capture pass: no forward view and no water scene copy", async () => {
  const { scene, lake, view, captures, output } = host("fast");
  await untilPublished(scene, view, captures);
  expect(captures.diagnostics()).toEqual([{
    actorId: "capture", renderTargetGuid: "target", quality: "fast", published: true, taskNames: [], waterSceneCopyPass: null,
    // No mesh in this Scene samples the output: who shows it is not known, so the capture keeps drawing.
    strictReadinessChecks: 0, shownBy: "unknown consumer", draws: expect.any(Number), rateSkips: 0,
  }]);
  // A Fast colour capture's pass draws its scene colour target, which one pass then stores in the output.
  const capturePass = scene.objectRenderers.find((renderer) => renderer.name === "renderTarget:target:scene")!.renderPassId;
  expect(compiled(lake, capturePass)).toMatch(/^#define HAPTIC_WATER_SURFACE$/m);
  expect(compiled(lake, capturePass)).not.toContain("HAPTIC_WATER_NODE_COPY\n");
  expect(isMainWaterPass(scene, capturePass)).toBe(false);
  expect(output.getInternalTexture()).toBe(scene.textures.find((texture) => texture.name === "renderTarget:target")!.getInternalTexture());
  view.dispose();
});

it.each([["sceneLinear", 0.2176], ["displaySpace", 0.5]] as const)("clears a Fast capture with the scene's background once encoded for display (%s)", async (mode, cleared) => {
  const { engine, scene, view, captures } = host("fast");
  updateSceneRenderingSettings(scene, { mode: "pbr", effects: { ...DEFAULT_RENDER_EFFECTS, colorPipeline: { mode } } });
  scene.clearColor = new Color4(0.5, 0.5, 0.5, 1);
  const colours: number[] = [];
  const clear = engine.clear.bind(engine);
  vi.spyOn(engine, "clear").mockImplementation((color, ...rest) => {
    const into = scene.textures.find((texture) => (texture as RenderTargetTexture).renderTarget === engine._currentRenderTarget);
    if (color && into?.name.startsWith("renderTarget:target")) colours.push(color.r);
    clear(color, ...rest);
  });
  await untilPublished(scene, view, captures);
  expect(colours[0]).toBeCloseTo(cleared, 3);
});

it("renders Full Quality through the forward pipeline with its own scene copy, without disturbing the scene view", async () => {
  const { scene, camera, lake, pier, helper, view, captures, output } = host("fullQuality");
  // The scene view mirrors the lake with a planar reflection; the capture must not draw one of its own.
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { reflections: "planar" } }) });
  /** Cameras `mesh` was drawn for. */
  const drawnFor = (mesh: Mesh) => {
    const cameras = new Set<string>();
    mesh.onBeforeRenderObservable.add(() => cameras.add(scene.activeCamera?.name ?? ""));
    return cameras;
  };
  const pierCameras = drawnFor(pier), helperCameras = drawnFor(helper);
  await untilPublished(scene, view, captures);
  const [capture] = captures.diagnostics();
  expect(capture).toMatchObject({ quality: "fullQuality", published: true });
  expect(capture!.taskNames).toEqual(expect.arrayContaining([
    "Forward admitted shadows", "Forward objects", "Water scene copy", "Forward transparent", "Capture output",
  ]));
  // Water compiles refraction in the capture's own transparent pass, which samples the capture's own copy.
  const pass = capture!.waterSceneCopyPass!;
  expect(isMainWaterPass(scene, pass)).toBe(true);
  expect(waterSceneCopyForPass(scene, pass)!.invSize).toEqual([1 / 32, 1 / 16]);
  expect(compiled(lake, pass)).toContain("#define HAPTIC_WATER_NODE_COPY\n");
  // The scene view keeps its own pass, camera and published output.
  const viewObjects = scene.objectRenderers.filter((renderer) => renderer.name === "Forward objects")
    .map((renderer) => renderer.renderPassId);
  expect(viewObjects).toHaveLength(2);
  expect(scene.activeCamera).toBe(camera);
  const captureCamera = scene.cameras.find((entry) => entry.name === "renderTargetCapture:capture")!;
  expect(output.getInternalTexture()).toBe(captureCamera.outputRenderTarget!.getInternalTexture());
  // The view draws into its own scene targets: the output holds colour only.
  expect(captureCamera.outputRenderTarget!.depthStencilTexture).toBeNull();
  // Editor helpers stay out of the capture, and the capture compiles nothing for them; world geometry draws in both views.
  // The scene view's planar reflection mirrors the pier too; the capture draws no planar reflection of its own.
  expect(pierCameras).toEqual(new Set(["Main Camera", "renderTargetCapture:capture", "waterPlanarReflection:Main Camera"]));
  expect(helperCameras).toEqual(new Set(["Main Camera"]));
  expect(compiled(helper, captureCamera.renderPassId)).toBe("");
  // Steady frames re-probe neither view: each view's camera swaps are not authored camera changes for the other.
  view.render();
  const checks = view.strictReadinessChecks;
  const captureChecks = captures.diagnostics()[0]!.strictReadinessChecks;
  for (let frame = 0; frame < 3; frame += 1) expect(view.render()).toMatchObject({ rendered: true, readyForPresentation: true });
  expect(view.strictReadinessChecks).toBe(checks);
  expect(captures.diagnostics()[0]).toMatchObject({ published: true, strictReadinessChecks: captureChecks });
  view.dispose();
});

it.each([
  ["highQuality", false],
  ["fullQuality", true],
] as const)("draws %s through its own view, with the screen effects and authored stack only at Full Quality", async (quality, screenEffects) => {
  const { scene, view, captures } = host(quality);
  updateSceneRenderingSettings(scene, {
    mode: "pbr",
    effects: {
      ...DEFAULT_RENDER_EFFECTS, colorPipeline: { mode: "sceneLinear" }, toneMapping: "aces",
      bloom: { enabled: true, threshold: 0.9, weight: 0.5, kernel: 32, scale: 0.5 },
    },
  });
  const attach = vi.fn(() => null);
  captures.setPostProcess(attach);
  await untilPublished(scene, view, captures);
  expect(view.taskNames()).toEqual(expect.arrayContaining(["Scene Effects Bloom", "Scene Effects Display Color"]));
  const [capture] = captures.diagnostics();
  expect(capture).toMatchObject({ quality, published: true });
  // Both keep the view's own water scene copy and their Scene Linear display stage, which draws the output; High
  // Quality's only encodes.
  expect(capture!.taskNames).toEqual(expect.arrayContaining(["Water scene copy", "Scene Effects Display Color"]));
  expect(capture!.taskNames.at(-1)).toBe("Scene Effects Display Color");
  expect(capture!.taskNames.includes("Scene Effects Bloom")).toBe(screenEffects);
  expect(attach).toHaveBeenCalledTimes(screenEffects ? 1 : 0);
  // A new authored stack reaches only a Full Quality view.
  captures.setPostProcess(attach);
  view.render();
  expect(attach).toHaveBeenCalledTimes(screenEffects ? 2 : 0);
  view.dispose();
});

it("draws a Full Quality capture after the frame's evaluation, so it shows this frame's particle step", async () => {
  const { scene, view, captures } = host("fullQuality");
  const emitter = new Mesh("particleEmitter:test", scene);
  emitter.alwaysSelectAsActiveMesh = true;
  const system = new ParticleSystem("sparks", 8, scene);
  system.emitter = emitter;
  system.start();
  vi.spyOn(system, "isReady").mockReturnValue(true);
  const events: string[] = [];
  const animate = system.animate.bind(system);
  vi.spyOn(system, "animate").mockImplementation((preWarm) => { events.push("step"); animate(preWarm); });
  vi.spyOn(system, "render").mockImplementation(() => {
    events.push(scene.activeCamera?.name === "renderTargetCapture:capture" ? "capture" : "view");
    return 0;
  });
  await untilPublished(scene, view, captures);
  events.length = 0;
  expect(view.render()).toMatchObject({ rendered: true });
  // The emitter mesh has no geometry, as the particle service builds them.
  expect(events).toEqual(["step", "capture", "view"]);
  view.dispose();
});

it("draws gameplay outlines in a Full Quality capture but never the editor selection", async () => {
  const { scene, pier, view, captures } = host("fullQuality");
  const outlines = new SceneOutlineHost(scene, view, () => {});
  captures.setOutlines((renderer) => outlines.attachCaptureView(renderer));
  outlines.replaceActors([{ id: "pier", meshes: [pier], bindings: [] }]);
  outlines.setSelection(["pier"]);
  await untilPublished(scene, view, captures);
  expect(view.taskNames()).toContain("Shared outlines");
  expect(captures.diagnostics()[0]!.taskNames).not.toContain("Shared outlines");
  // An Outline component is a game visual: the capture draws it as the view does.
  const ink = outlineBindings("pier", [{ id: "ink", classId: "OutlineComponent", properties: { color: [1, 0, 0], width: 2 } }]);
  outlines.replaceActors([{ id: "pier", meshes: [pier], bindings: ink }]);
  await vi.waitFor(() => {
    view.render();
    expect(captures.diagnostics()[0]!.taskNames).toContain("Shared outlines");
  }, { timeout: 5000 });
  outlines.dispose();
  view.dispose();
});

it("draws only the captured actors' outlines in a Capture Only Actors capture", async () => {
  const { scene, pier, view, captures, root, settings } = host("fullQuality");
  const post = MeshBuilder.CreateBox("post", { size: 100 }, scene);
  post.position.x = 200;
  captures.registerActor("pier", () => pier);
  captures.registerActor("post", () => post);
  const outlines = new SceneOutlineHost(scene, view, () => {});
  captures.setOutlines((renderer, includes) => outlines.attachCaptureView(renderer, includes));
  const ink = outlineBindings("pier", [{ id: "ink", classId: "OutlineComponent", properties: { color: [1, 0, 0], width: 2 } }]);
  outlines.replaceActors([{ id: "pier", meshes: [pier], bindings: ink }, { id: "post", meshes: [post], bindings: [] }]);
  captures.configure("capture", { ...settings, captureOnlyActors: true, actorIds: ["post"] }, () => root);
  await untilPublished(scene, view, captures);
  for (let frame = 0; frame < 3; frame++) view.render();
  // The scene view outlines the pier; the capture, which leaves the pier out, does not.
  expect(view.taskNames()).toContain("Shared outlines");
  expect(captures.diagnostics()[0]!.taskNames).not.toContain("Shared outlines");
  // Capturing the pier as well brings its outline into the capture.
  captures.configure("capture", { ...settings, captureOnlyActors: true, actorIds: ["post", "pier"] }, () => root);
  await vi.waitFor(() => {
    view.render();
    expect(captures.diagnostics()[0]!.taskNames).toContain("Shared outlines");
  }, { timeout: 5000 });
  outlines.dispose();
  view.dispose();
});

it("keeps the scene view's frame and the capture's last image when a Full Quality capture fails to draw", async () => {
  const { scene, view, captures, output } = host("fullQuality");
  await untilPublished(scene, view, captures);
  const image = output.getInternalTexture();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const render = ForwardSceneFrameGraph.prototype.render;
  vi.spyOn(ForwardSceneFrameGraph.prototype, "render").mockImplementation(
    function (this: ForwardSceneFrameGraph, camera: Camera, updateCameras?: boolean, reuseAdmission?: boolean) {
      if (camera.name.startsWith("renderTargetCapture:")) throw new Error("capture draw failed");
      return render.call(this, camera, updateCameras, reuseAdmission);
    });
  for (let frame = 0; frame < 3; frame++) expect(view.render()).toMatchObject({ rendered: true });
  expect(captures.diagnostics()[0]).toMatchObject({ published: true });
  expect(output.getInternalTexture()).toBe(image);
  expect(warn.mock.calls.filter(([message]) => String(message).includes("capture draw failed"))).toHaveLength(1);
  view.dispose();
});

it("retries a failed Full Quality preparation at most once a second and warns once", async () => {
  const { scene, view, captures } = host("fullQuality");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  // A refused budget for the capture's own scene targets (only auxiliary views declare them).
  const refuse = vi.spyOn(ForwardSceneFrameGraph.prototype as unknown as { declareOwnSceneTargets: () => never }, "declareOwnSceneTargets")
    .mockImplementation(() => { throw new Error("Capture scene targets exceed the shared rendering budget."); });
  const frames = async (count: number) => {
    for (let frame = 0; frame < count; frame++) {
      view.render();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  await vi.waitFor(() => { view.render(); expect(refuse).toHaveBeenCalled(); }, { timeout: 5000 });
  await frames(15);
  expect(refuse).toHaveBeenCalledTimes(1);
  await new Promise((resolve) => setTimeout(resolve, 1_050));
  await frames(3);
  expect(refuse).toHaveBeenCalledTimes(2);
  expect(warn.mock.calls.filter(([message]) => String(message).includes("Render Target Capture's own view"))).toHaveLength(1);
  expect(captures.diagnostics()[0]!.published).toBe(false);
  // Once the budget admits it, the next retry draws the capture.
  refuse.mockRestore();
  await new Promise((resolve) => setTimeout(resolve, 1_050));
  await untilPublished(scene, view, captures);
  view.dispose();
}, 15_000);

/**
 * A scene view over a box on a floor under a cascaded, shadowed sun and an
 * unranged shadowed spot, with one Full Quality capture far from the scene
 * camera, with a different lens and clip range. The shadow atlas's edge is the
 * device's texture limit: 1024 texels by default, with room for every map and
 * the capture's own sun cascades; NullEngine's own 512 leaves one 256-texel
 * tile beside the scene view's three. The target is wider than a small capture
 * (`SMALL_CAPTURE_EDGE`), so its maps take the scene map's cascades.
 */
function shadowedHost(maxTextureSize = 1024, target = { width: 640, height: 16 }, cascades = 2) {
  const options = new NullEngineOptions();
  options.renderWidth = 96;
  options.renderHeight = 64;
  const engine = adaptNullEngineFrameGraph(new NullEngine(options));
  engines.push(engine);
  Object.assign(engine.getCaps(), { maxTexturesImageUnits: 16, maxTextureSize });
  enableHeadlessCascades(engine);
  const allocate = engine.createRenderTargetTexture.bind(engine);
  engine.createRenderTargetTexture = (size, creation) => {
    const target = allocate(size, creation);
    // NullEngine does not record the requested format.
    target.texture!.format = typeof creation === "object" && creation.format !== undefined ? creation.format : Constants.TEXTUREFORMAT_RGBA;
    return target;
  };
  const scene = new Scene(engine);
  configureEditorRenderingGroups(scene);
  const camera = new UniversalCamera("Main Camera", new Vector3(0, 3, -12), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  updateSceneRenderingSettings(scene, {
    shadows: normalizeShadowSettings({ cascades, distance: 100, mapSize: 256, localMapSize: 256, maxLocalLights: 1 }),
  });
  const material = new StandardMaterial("opaque", scene);
  const box = MeshBuilder.CreateBox("caster", {}, scene);
  box.position.y = 1;
  box.material = material;
  const floor = MeshBuilder.CreateGround("floor", { width: 20, height: 20 }, scene);
  floor.material = material;
  const sun = new DirectionalLight("sun", new Vector3(0.3, -1, 0.4), scene);
  // Unbounded range: its depth range comes from the camera unless fitted explicitly.
  const spot = new SpotLight("spot", new Vector3(0, 4, -2), new Vector3(0, -1, 0.4), Math.PI / 2, 1, scene);
  const controller = sceneShadowController(scene);
  controller.register(sun, true);
  controller.register(spot, true);
  controller.sync();
  const view = new SceneRenderCoordinator(scene);
  const captures = new RenderTargetCaptures(scene);
  captures.setAssets(new Map([["target", { mode: "SceneColor", ...target }]]),
    new Map([["texture", { renderTargetGuid: "target" }]]));
  const lens = new Mesh("Lens", scene);
  lens.position.set(30, 4, 30);
  lens.lookAt(new Vector3(30, 0, 40));
  // A visible geometry-less caster would keep the maps redrawing by itself.
  lens.isVisible = false;
  const settings = { ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: "target",
    quality: "fullQuality" as const, fieldOfView: 40, nearClip: 0.5, farClip: 60 };
  captures.configure("capture", settings, () => lens);
  captures.acquireTexture("texture");
  const captureCamera = () => scene.cameras.find((entry) => entry.name === "renderTargetCapture:capture");
  return { engine, scene, camera, sun, spot, controller, view, captures, lens, settings, captureCamera };
}

/** Actual passes (one per face or cascade) of a map; readiness probes do not clear. */
function passes(generator: ShadowGenerator): () => number {
  let count = 0;
  generator.getShadowMap()!.onClearObservable.add(() => { count++; });
  return () => count;
}

it("draws a Full Quality capture's own sun maps, fitted to its camera, when they change, and leaves the scene view's maps as they were", async () => {
  const { scene, camera, sun, spot, controller, view, captures, lens, captureCamera } = shadowedHost();
  const main = controller.generator(sun) as AtlasCascadedShadowGenerator;
  expect(main).toBeInstanceOf(AtlasCascadedShadowGenerator);
  const local = controller.generator(spot)!;
  const mainPasses = passes(main), localPasses = passes(local);
  // Each frame executes the scene view's graph and, inside its frame, the capture's.
  // (A render hook on a caster would make the maps redraw every frame by themselves.)
  const executes = vi.spyOn(FrameGraph.prototype, "execute");
  await untilPublished(scene, view, captures);
  const capture = captureCamera()!;
  // The capture's sun map is the controller's, keyed to the capture camera, with the scene map's allocation: cascade
  // tiles of the same atlas, of their own.
  const own = sun.getShadowGenerator(capture) as AtlasCascadedShadowGenerator;
  expect(own).toBeInstanceOf(AtlasCascadedShadowGenerator);
  expect(own).toBe(controller.viewBoundGenerator(sun, capture));
  expect(own.camera).toBe(capture);
  expect(own.numCascades).toBe(main.numCascades);
  expect(own.getShadowMap()!.getSize()).toEqual(main.getShadowMap()!.getSize());
  expect(own.tiles.some((tile) => main.tiles.some((held) => held.layer === tile.layer && held.x === tile.x && held.y === tile.y))).toBe(false);
  // The scene view keeps binding its own map; the spot map is shared.
  expect(sun.getShadowGenerator()).toBe(main);
  expect(spot.getShadowGenerators()?.size).toBe(1);
  // Settle: a map's first draws feed its next snapshot once.
  for (let frame = 0; frame < 5; frame++) view.render();
  const mainFit = Array.from({ length: main.numCascades }, (_, layer) => [...main.getCascadeTransformMatrix(layer)!.m]);
  const ownPasses = passes(own);
  const before = { main: mainPasses(), local: localPasses(), executes: executes.mock.calls.length };
  for (let frame = 0; frame < 4; frame++) expect(view.render()).toMatchObject({ rendered: true });
  expect(executes.mock.calls.length - before.executes).toBe(8);
  // The scene view's maps stay cached and keep their cascade fit, and so do the capture's own: a still capture of still
  // casters draws no depth.
  expect(mainPasses() - before.main).toBe(0);
  expect(localPasses() - before.local).toBe(0);
  expect(ownPasses()).toBe(0);
  // A capture camera that moves refits its own maps, which draw again once, and the scene view's do not.
  lens.position.x += 2;
  expect(view.render()).toMatchObject({ rendered: true });
  expect(ownPasses()).toBe(own.numCascades);
  for (let frame = 0; frame < 3; frame++) view.render();
  const settled = ownPasses();
  for (let frame = 0; frame < 3; frame++) view.render();
  expect(ownPasses()).toBe(settled);
  expect(mainPasses() - before.main).toBe(0);
  expect(Array.from({ length: main.numCascades }, (_, layer) => [...main.getCascadeTransformMatrix(layer)!.m])).toEqual(mainFit);
  expect(sun.getShadowGenerator()).toBe(main);
  // The capture's cascades follow its own camera, far from the scene camera's.
  expect([...own.getCascadeTransformMatrix(0)!.m]).not.toEqual(mainFit[0]);
  // The capture's receivers bind the depth range its borrowed spot map was drawn with.
  expect([spot.getDepthMinZ(capture), spot.getDepthMaxZ(capture)])
    .toEqual([spot.getDepthMinZ(camera), spot.getDepthMaxZ(camera)]);
  view.dispose();
});

it("draws one sun cascade of its own for a capture no larger than 512 × 512, beside the scene view's cascades", async () => {
  const { scene, sun, controller, view, captures, captureCamera } = shadowedHost(1024, { width: 512, height: 256 });
  const main = controller.generator(sun) as AtlasCascadedShadowGenerator;
  await untilPublished(scene, view, captures);
  const own = sun.getShadowGenerator(captureCamera()!) as AtlasCascadedShadowGenerator;
  expect(own).toBeInstanceOf(AtlasCascadedShadowGenerator);
  expect([main.numCascades, own.numCascades]).toEqual([2, 1]);
  expect(own.tiles).toHaveLength(1);
  for (let frame = 0; frame < 5; frame++) view.render();
  const ownPasses = passes(own);
  for (let frame = 0; frame < 3; frame++) expect(view.render()).toMatchObject({ rendered: true });
  // Still: drawn once, then kept.
  expect(ownPasses()).toBe(0);
  view.dispose();
});

it("lets a Full Quality capture whose own sun map does not fit sample the scene view's, without rebuilding materials each frame", async () => {
  // The scene view's three sun cascades (the last in a 128-texel tile) and spot tile leave no 256-texel tile of the
  // 512-texel atlas for the small capture's one cascade at the smallest map size.
  const { scene, sun, controller, view, captures, captureCamera } = shadowedHost(512, { width: 32, height: 16 }, 3);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await untilPublished(scene, view, captures);
  const capture = captureCamera()!;
  expect(sun.getShadowGenerator(capture)).toBeNull();
  expect(controller.viewBoundGenerator(sun, capture)).toBe(controller.generator(sun));
  for (let frame = 0; frame < 3; frame++) view.render();
  const dirty = vi.spyOn(sun, "_markMeshesAsLightDirty");
  for (let frame = 0; frame < 4; frame++) expect(view.render()).toMatchObject({ rendered: true });
  expect(dirty).not.toHaveBeenCalled();
  expect(warn.mock.calls.filter(([message]) => String(message).includes("main camera's map: its own map does not fit the shadow atlas")))
    .toHaveLength(1);
  view.dispose();
});

it("releases a Full Quality capture's own sun maps on quality change, removal and scene change, charging the ledger nothing", async () => {
  const { engine, scene, sun, controller, view, captures, lens, settings, captureCamera } = shadowedHost();
  const shadowBytes = () => managedRenderReservations(engine).categoryBytes.shadow ?? 0;
  /** Passes drawn by the scene view's maps alone. */
  let scenePasses = 0;
  let own: AtlasCascadedShadowGenerator;
  const published = async () => {
    await untilPublished(scene, view, captures);
    own = sun.getShadowGenerator(captureCamera()!) as AtlasCascadedShadowGenerator;
    expect(own).toBeInstanceOf(AtlasCascadedShadowGenerator);
    expect(own.getShadowMap()).not.toBeNull();
    expect(controller.metrics().passes).toBe(scenePasses + own.numCascades);
  };
  await untilPublished(scene, view, captures);
  scenePasses = controller.metrics().passes - (sun.getShadowGenerator(captureCamera()!) as CascadedShadowGenerator).numCascades;
  // The mirror is tiles of the scene's atlas, which holds their memory: the ledger charges it nothing of its own.
  const sceneBytes = shadowBytes();
  await published();
  expect(shadowBytes()).toBe(sceneBytes);
  const released = async () => {
    await captures.whenReleased();
    expect(own.getShadowMap()).toBeNull();
    expect(sun.getShadowGenerator(captureCamera()!)).toBeNull();
    expect(controller.metrics().passes).toBe(scenePasses);
    expect(shadowBytes()).toBe(sceneBytes);
  };
  captures.configure("capture", { ...settings, quality: "fast" }, () => lens);
  await released();

  captures.configure("capture", settings, () => lens);
  await published();
  captures.removeActor("capture");
  await captures.whenReleased();
  expect(own!.getShadowMap()).toBeNull();
  expect(controller.metrics().passes).toBe(scenePasses);

  captures.configure("capture", settings, () => lens);
  await published();
  view.dispose();
  await view.whenReleased();
  scene.dispose();
  await captures.whenReleased();
  expect(own!.getShadowMap()).toBeNull();
  expect(managedRenderReservations(engine)).toMatchObject({ shadowBytes: 0, resourceBytes: 0, pendingBytes: 0 });
});

it.each(["fast", "fullQuality"] as const)(
  "keeps a manual %s capture requested in the frame a shadow atlas resize frees the old atlas until the new maps exist",
  async (quality) => {
    // Medium's 4096-texel atlas grows to High's 8192 one: the sync that plans it frees the old atlas with its maps,
    // and a later Engine frame builds the new ones. The scene view's graph is unchanged, so it draws that frame with
    // no maps. A manual capture keeps the image it publishes: one requested then waits for the new maps.
    const { engine, scene, sun, spot, controller, view, captures, lens, settings, captureCamera } = shadowedHost(8192);
    lens.position.set(0, 4, -8);
    lens.lookAt(Vector3.Zero());
    captures.configure("capture", { ...settings, quality, captureEveryFrame: false }, () => lens);
    const frame = () => {
      for (const texture of scene.textures) {
        const internal = texture.getInternalTexture();
        if (internal) internal.isReady = true;
      }
      engine.beginFrame();
      try {
        view.render();
      } finally {
        engine.endFrame();
      }
    };
    // A Full Quality capture draws after the frame's maps, its own sun map included, so it samples them drawn; a Fast
    // one draws before them, so a map made that frame exists but has not drawn yet.
    const sampled = (map: ShadowGenerator | null) => !!map && (quality === "fast" || !awaitsFirstDraw(map));
    /** Per capture draw of the floor: whether it samples the sun and spot maps. */
    const captured: boolean[] = [];
    (scene.getMeshByName("floor") as Mesh).onBeforeRenderObservable.add(() => {
      const camera = captureCamera();
      if (!camera || scene.activeCamera !== camera) return;
      captured.push(sampled(controller.viewBoundGenerator(sun, camera)) && sampled(controller.generator(spot)));
    });
    /** Requests a capture after `change`, in the same frame, and reports the maps' reasons in that frame. */
    const capture = async (change = () => {}) => {
      captured.length = 0;
      change();
      captures.request("capture");
      frame();
      const reasons = controller.diagnostics().map(({ reason }) => reason);
      await vi.waitFor(() => {
        frame();
        expect(captured.length).toBeGreaterThan(0);
      }, { timeout: 5000 });
      const drawn = captured.length;
      // A manual capture draws no more once it has published.
      for (let index = 0; index < 3; index++) frame();
      return { reasons, drew: drawn > 0, published: captured.length === drawn, withMaps: captured.every(Boolean) };
    };
    // The scene view's maps draw, then a first capture prepares the capture's pass.
    await vi.waitFor(() => {
      frame();
      for (const map of [controller.generator(sun), controller.generator(spot)]) expect(!!map && !awaitsFirstDraw(map)).toBe(true);
    }, { timeout: 5000 });
    expect(await capture()).toMatchObject({ drew: true, published: true, withMaps: true });
    expect(shadowAtlasBytes(scene)).toBe(4096 ** 2 * SHADOW_ATLAS_BYTES_PER_TEXEL);
    const during = await capture(() => updateSceneRenderingSettings(scene, {
      shadows: normalizeShadowSettings({ profile: "high", cascades: 2, distance: 100, mapSize: 256, localMapSize: 256, maxLocalLights: 1 }),
    }));
    expect({ during, atlas: shadowAtlasBytes(scene) }).toEqual({
      during: { reasons: ["shadow atlas resizing", "shadow atlas resizing"], drew: true, published: true, withMaps: true },
      atlas: 8192 ** 2 * SHADOW_ATLAS_BYTES_PER_TEXEL,
    });
    view.dispose();
  },
);

it("releases a Full Quality view's graph, output and ledger charge on disable, removal and scene close", async () => {
  const { engine, scene, view, captures, root, settings, output } = host("fullQuality");
  const fallback = output.getInternalTexture();
  const renderUntilPublished = () => untilPublished(scene, view, captures);
  const captureCamera = () => scene.cameras.find((entry) => entry.name === "renderTargetCapture:capture");

  await renderUntilPublished();
  let pass = captures.diagnostics()[0]!.waterSceneCopyPass!;
  captures.configure("capture", { ...settings, enabled: false }, () => root);
  // Materials fall back at once, before the native release completes.
  expect(output.getInternalTexture()).toBe(fallback);
  await captures.whenReleased();
  expect(waterSceneCopyForPass(scene, pass)).toBeNull();
  expect(captureCamera()!.outputRenderTarget).toBeNull();
  // What the scene view and the uncaptured fallback hold without the capture.
  const idle = managedRenderReservations(engine).reservedBytes;
  const expectReleased = async (pass: number) => {
    await captures.whenReleased();
    expect(managedRenderReservations(engine).reservedBytes).toBe(idle);
    expect(waterSceneCopyForPass(scene, pass)).toBeNull();
    expect(captureCamera()?.outputRenderTarget ?? null).toBeNull();
  };

  captures.configure("capture", settings, () => root);
  await renderUntilPublished();
  expect(managedRenderReservations(engine).reservedBytes).toBeGreaterThan(idle);
  pass = captures.diagnostics()[0]!.waterSceneCopyPass!;
  captures.configure("capture", { ...settings, enabled: false }, () => root);
  await expectReleased(pass);

  captures.configure("capture", settings, () => root);
  await renderUntilPublished();
  pass = captures.diagnostics()[0]!.waterSceneCopyPass!;
  // Switching to Fast retires the forward view too.
  captures.configure("capture", { ...settings, quality: "fast" }, () => root);
  await captures.whenReleased();
  expect(waterSceneCopyForPass(scene, pass)).toBeNull();
  captures.configure("capture", settings, () => root);
  await renderUntilPublished();
  pass = captures.diagnostics()[0]!.waterSceneCopyPass!;
  captures.removeActor("capture");
  await expectReleased(pass);

  captures.configure("capture", settings, () => root);
  await renderUntilPublished();
  view.dispose();
  await view.whenReleased();
  scene.dispose();
  await captures.whenReleased();
  expect(managedRenderReservations(engine)).toMatchObject({ resourceBytes: 0, pendingBytes: 0 });
});

it("reads the Scene's changes while nothing shows it, so none waits for it and its next draw asks only what changed", async () => {
  const { scene, camera, view, captures, pier, output } = host("highQuality");
  // A screen that shows the output: the capture draws while the view sees it.
  const screen = MeshBuilder.CreateBox("screen", { size: 100 }, scene);
  const shows = new StandardMaterial("screen", scene);
  shows.emissiveTexture = output;
  screen.material = shows;
  screen.position.y = 100;
  await untilPublished(scene, view, captures);
  const row = () => captures.diagnostics()[0]!;
  const movers = Array.from({ length: 200 }, (_, index) => new Mesh(`mover ${index}`, scene));
  // The Scene records moves only for a reader of them, as Play's cull, shadows and instance uploads are.
  const moves = openRenderChangeReader(scene);
  let moved = 0;
  const frame = () => {
    for (const mover of movers) { mover.position.x += 1; mover.computeWorldMatrix(true); }
    view.render();
    moves.drain(() => { moved++; });
  };
  for (let count = 0; count < 5; count++) frame();
  screen.setEnabled(false);
  for (let count = 0; count < 3; count++) frame();
  expect(row().shownBy).toBeNull();
  const { draws, strictReadinessChecks } = row();
  // Far past the journal's limit for a reader that is behind (65,536 entries).
  for (let count = 0; count < 500; count++) frame();
  expect(row().draws).toBe(draws);
  expect(moved).toBeGreaterThan(1 << 16);
  expect(renderChangeJournalStats(scene)).toMatchObject({ overflowed: 0 });
  expect(renderChangeJournalStats(scene)!.maxLag).toBeLessThan(5_000);
  // A mesh hidden and shown meanwhile was heard, and one removed is not held.
  pier.setEnabled(false);
  frame();
  pier.setEnabled(true);
  movers.pop()!.dispose();
  screen.setEnabled(true);
  await vi.waitFor(() => { frame(); expect(row().draws).toBeGreaterThan(draws); }, { timeout: 5000 });
  expect(row().strictReadinessChecks - strictReadinessChecks).toBeLessThanOrEqual(2);
  expect(camera).toBe(scene.activeCamera);
  view.dispose();
  // More than 500 frames of 200 movers: about 3 s under coverage on a hosted runner, and over 5 s on a slow one.
}, 30_000);

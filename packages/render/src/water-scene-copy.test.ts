import { Constants } from "@babylonjs/core/Engines/constants";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine, NullEngineOptions } from "@babylonjs/core/Engines/nullEngine";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { Scene } from "@babylonjs/core/scene";
import { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Effect } from "@babylonjs/core/Materials/effect";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { FrameGraphRenderContext } from "@babylonjs/core/FrameGraph/frameGraphRenderContext";
import type { FrameGraphRenderPass } from "@babylonjs/core/FrameGraph/Passes/renderPass";
import { FrameGraphObjectRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/objectRendererTask";
import { afterEach, expect, it, vi } from "vitest";
import {
  createDefaultWaterDefinition,
  DECAL_CLASS_ID,
  decalBindings,
  DEFAULT_RENDER_EFFECTS,
  normalizeRenderingQuality,
  normalizeWaterBody,
} from "@haptic/core";
import { AREA_LIGHT_LOOKUP_BYTES } from "./area-light-resources";
import { sceneDecalHost, upsertDecals } from "./decal-pass";
import { COMPILE_AHEAD_LIMIT } from "./driver-compile";
import { setSceneOutputScale } from "./scene-output-scale";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { limitManagedRenderBytes, managedRenderReservations } from "./managed-render-resources";
import { allowSceneScreenShadows, setSceneGpuDebug, setSceneReflectiveMaterials, updateSceneRenderingSettings } from "./render-settings";
import { prewarmSceneMaterials } from "./scene-perf";
import { SharedOutlineOwner } from "./shared-outline";
import { setOutlineContribution } from "./test-support/shared-outline-contributions";
import { applyComponentSorting, applyWorldVisualGroup, configureEditorRenderingGroups } from "./sorting";
import { createEditorGrid, GRID_MESH_NAME } from "./editor-grid";
import { createWaterMesh, isBuiltInWaterMesh, setSceneWaterDebug, updateSceneWater } from "./water-mesh";
import { isMainWaterPass, waterSceneCopyForPass } from "./water-scene-copy";
import { completeRawUploads } from "./test-support/null-engine-uploads";
import { builtInWaterMaterial } from "./water-template";

const DEFAULT_TASKS = [
  "Forward admitted shadows",
  "Forward cull",
  "Forward objects",
];

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

/** A device with half-float targets and the shared-depth group setup Play and the editor use. */
function host({ sharedDepth = true, options = new NullEngineOptions() } = {}) {
  const engine = new NullEngine(options);
  engines.push(engine);
  engine.getCaps().textureHalfFloatRender = true;
  // Pinned MRT extension installs WebGL calls on ThinEngine without NullEngine
  // overrides. Supply only that absent GPU boundary; graph/tasks remain real.
  vi.spyOn(engine, "buildTextureLayout").mockImplementation((enabled, backbuffer) =>
    backbuffer ? [0x0405] : enabled.map((value, index) => (value ? 0x8ce0 + index : 0)));
  vi.spyOn(engine, "bindAttachments").mockImplementation(() => {});
  // Babylon 9.40 graph clears go through the extension's clearAttachments,
  // which reads the absent WebGL context. NullEngine.clear draws nothing either.
  vi.spyOn(engine, "clearAttachments").mockImplementation(() => {});
  vi.spyOn(engine, "restoreSingleAttachment").mockImplementation(() => {});
  vi.spyOn(engine, "restoreSingleAttachmentForRenderTarget").mockImplementation(() => {});
  // Babylon 9.40 NullEngine has no FrameGraph allocation overrides. Adapt only
  // those hardware boundaries, retaining real textures, wrappers and refcounts.
  vi.spyOn(engine, "_createInternalTexture").mockImplementation((size, options) => {
    const wrapper = engine.createRenderTargetTexture(size, {
      ...(typeof options === "object" ? options : {}),
      generateDepthBuffer: false,
    });
    const texture = wrapper.texture!;
    texture.format = typeof options === "object" ? (options.format ?? 5) : 5;
    wrapper.dispose(true);
    return texture;
  });
  vi.spyOn(engine, "createMultipleRenderTarget").mockImplementation((size) =>
    engine._createHardwareRenderTargetWrapper(true, false, size));
  // Water's readiness waits on its terrain and contact fields' raw uploads.
  completeRawUploads(engine);
  const scene = new Scene(engine);
  if (sharedDepth) configureEditorRenderingGroups(scene);
  const camera = new FreeCamera("camera", new Vector3(0, 6, -12), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  return { engine, scene, camera };
}

/** Water quality whose water samples no scene copy: no Water Refraction, Sky Only reflections. */
const noCopyQuality = () => normalizeRenderingQuality({ water: { refraction: false, reflections: "sky" } });

function lake(scene: Scene, water = createDefaultWaterDefinition()): Mesh {
  return createWaterMesh(scene, "lake", normalizeWaterBody({ width: 4, length: 4, resolution: 8 }), water, builtInWaterMaterial(scene));
}

function box(scene: Scene, name: string, alpha = 1): Mesh {
  const mesh = MeshBuilder.CreateBox(name, {}, scene);
  const material = new StandardMaterial(name, scene);
  material.alpha = alpha;
  mesh.material = material;
  mesh.position.y = 0.5;
  return mesh;
}

/**
 * The object renderer (by render pass id; a depth pre-pass by its pass name) and the bound target, output or an
 * offscreen texture, of the current draw.
 */
function currentPass(scene: Scene): string {
  const engine = scene.getEngine();
  const id = engine.currentRenderPassId;
  const renderer = scene.objectRenderers.find((candidate) => candidate.renderPassId === id)?.name ?? engine.getCurrentRenderPassName();
  return `${renderer} → ${engine._currentRenderTarget ? "texture" : "output"}`;
}

/** `currentPass` for each draw of `mesh`. */
function drawnBy(scene: Scene, mesh: Mesh): string[] {
  const passes: string[] = [];
  mesh.onBeforeRenderObservable.add(() => passes.push(currentPass(scene)));
  return passes;
}

/**
 * A started particle system on a geometry-less, always-active emitter mesh, as
 * ParticleService builds them, and `currentPass` for each of its draws.
 * NullEngine uploads no texture and compiles no particle effect: stub only
 * readiness and the native draw.
 */
function particles(scene: Scene): string[] {
  const emitter = new Mesh("particleEmitter:test", scene);
  emitter.isPickable = false;
  emitter.alwaysSelectAsActiveMesh = true;
  const system = new ParticleSystem("sparks", 8, scene);
  system.emitter = emitter;
  system.start();
  vi.spyOn(system, "isReady").mockReturnValue(true);
  const passes: string[] = [];
  vi.spyOn(system, "render").mockImplementation(() => { passes.push(currentPass(scene)); return 0; });
  return passes;
}

/**
 * Water's first frame creates its field textures. NullEngine never completes
 * a raw upload: stand in for that GPU boundary, then render until a frame
 * draws with readiness settled. The contact field rescans objects every
 * 100 ms and may then replace its texture, so settle once more after a scan.
 */
async function settle(graph: ForwardSceneFrameGraph, camera: FreeCamera): Promise<void> {
  const scene = camera.getScene();
  const drawn = () => vi.waitFor(() => {
    for (const texture of scene.textures) {
      const internal = texture.getInternalTexture();
      if (internal) internal.isReady = true;
    }
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  });
  await drawn();
  await new Promise((resolve) => setTimeout(resolve, 150));
  await drawn();
}

/** Split frames, frames with visible copy-sampling water, and copy draws during `run`. */
function frames(graph: ForwardSceneFrameGraph, run: () => void) {
  const before = graph.waterSceneCopyDiagnostics()!;
  run();
  const after = graph.waterSceneCopyDiagnostics()!;
  return {
    frames: after.frames - before.frames,
    visibleFrames: after.visibleFrames - before.visibleFrames,
    copies: after.copies - before.copies,
  };
}

it("keeps the default graph when no built-in water could sample a copy", async () => {
  const { scene, camera } = host();
  box(scene, "opaque");
  // A custom-material water surface without water nodes cannot sample the copy.
  createWaterMesh(scene, "custom", normalizeWaterBody({ resolution: 8 }), undefined, new StandardMaterial("custom", scene));
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toEqual(DEFAULT_TASKS);
  expect(graph.waterSceneCopyDiagnostics()).toBeNull();
  graph.dispose();
});

it("admits the copy only without per-group depth clears, and re-plans when that changes", async () => {
  const { scene, camera } = host({ sharedDepth: false });
  lake(scene);
  const graph = new ForwardSceneFrameGraph(scene);
  // Babylon's default clears depth before groups 1–3: a transparent pass would lose the opaque depth.
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toEqual(DEFAULT_TASKS);
  configureEditorRenderingGroups(scene);
  expect(graph.readiness(camera)).toEqual({ path: "frameGraph", ready: false, preparationRequired: true });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toContain("Water scene copy");
  // Without Water Refraction, reflecting the sky only, the copy is not planned.
  updateSceneRenderingSettings(scene, { quality: noCopyQuality() });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toEqual(DEFAULT_TASKS);
  graph.dispose();
});

it("copies a multisampled world view's resolved scene, depth included, and draws the transparent pass into its samples", async () => {
  const { engine, scene, camera } = host();
  engine.getCaps().maxMSAASamples = 4;
  // A world view at the default Medium tier: MSAA 2x.
  allowSceneScreenShadows(scene, () => false);
  const water = lake(scene);
  const samples = new Map<string, number | undefined>();
  const record = FrameGraphObjectRendererTask.prototype.record;
  vi.spyOn(FrameGraphObjectRendererTask.prototype, "record").mockImplementation(function (this: FrameGraphObjectRendererTask, ...args) {
    const description = this._frameGraph.textureManager.getTextureDescription(this.targetTexture as number);
    samples.set(this.name, description.options.samples);
    return record.apply(this, args);
  });
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  // No own pair: the copy samples the view's own multisampled scene targets once the objects resolve them.
  expect(graph.taskNames()).toEqual([
    "Forward admitted shadows", "Forward cull", "Water split", "Forward objects", "Water scene copy",
    "Forward transparent", "Multisample output",
  ]);
  expect(Object.fromEntries(samples)).toEqual({ "Forward objects": 2, "Forward transparent": 2 });
  await settle(graph, camera);
  // The objects pass clears the scene targets as it starts; the transparent pass draws over what it left.
  const clears: (string | undefined)[] = [];
  vi.spyOn(FrameGraphRenderContext.prototype, "clearAttachments").mockImplementation(function (this: FrameGraphRenderContext) {
    clears.push((this as unknown as { _currentRenderTarget?: { name: string } })._currentRenderTarget?.name);
  });
  const work = frames(graph, () => {
    for (let frame = 0; frame < 2; frame += 1) expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  });
  expect(work).toEqual({ frames: 2, visibleFrames: 2, copies: 2 });
  expect(clears).toEqual(["Forward objects", "Forward objects"]);
  // The depth resolves for the copy, and not in a frame without one.
  const resolvesDepth = () => (graph as unknown as { graph: FrameGraph }).graph.tasks.flatMap((task) => task instanceof FrameGraphObjectRendererTask && task.resolveMSAADepth ? [task.name] : []);
  expect(resolvesDepth()).toEqual(["Forward objects"]);
  water.isVisible = false;
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(resolvesDepth()).toEqual([]);
  graph.dispose();
});

/** The multisampled passes of a frame that `graph` draws, each with whether it resolves its colour as it leaves its target. */
function colorResolves(engine: NullEngine, graph: ForwardSceneFrameGraph, camera: FreeCamera): Record<string, boolean> {
  const resolves: Record<string, boolean> = {};
  const passes = (graph as unknown as { graph: FrameGraph }).graph.tasks.flatMap((task) => task.passes as FrameGraphRenderPass[]);
  const names = new Map(passes.map((pass) => [pass.frameGraphRenderTarget?.renderTargetWrapper, pass.name] as const));
  const restore = engine.restoreDefaultFramebuffer;
  const unbind = vi.spyOn(engine, "restoreDefaultFramebuffer").mockImplementation(() => {
    const target = engine._currentRenderTarget, name = target && names.get(target);
    if (name?.startsWith("Forward")) resolves[name] = target!.resolveMSAAColors;
    restore.call(engine);
  });
  try { expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true }); } finally { unbind.mockRestore(); }
  return resolves;
}

it("resolves a multisampled scene's colour only where it is read: after its last pass, and before the water's scene copy", async () => {
  const { engine, scene, camera } = host();
  engine.getCaps().maxMSAASamples = 4;
  allowSceneScreenShadows(scene, () => false);
  const water = lake(scene);
  box(scene, "opaque");
  upsertDecals(scene, "decal", new TransformNode("decal", scene), decalBindings([{ id: "decal", classId: DECAL_CLASS_ID, properties: { materialGuid: "decal" } }]));
  let decals = false;
  vi.spyOn(sceneDecalHost(scene), "prepare").mockImplementation(() => decals);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toEqual(expect.arrayContaining(["Forward objects", "Forward decals", "Water scene copy", "Forward transparent"]));
  await settle(graph, camera);
  const frame = () => colorResolves(engine, graph, camera);
  // The copy samples what the opaque pass left, or the decals, which draw over it; it is never drawn again unresolved.
  expect(frame()).toEqual({ "Forward objects": true, "Forward transparent": true });
  decals = true;
  expect(frame()).toEqual({ "Forward objects": false, "Forward decals": true, "Forward transparent": true });
  // Without the water in view nothing copies: the transparent pass's resolve is the only one read.
  water.position.x = 10_000;
  water.computeWorldMatrix(true);
  const alone = frame();
  expect(alone).toMatchObject({ "Forward objects": false, "Forward transparent": true });
  // The decals here have no Material ready, so their pass binds no target, which would resolve nothing.
  expect(alone["Forward decals"] ?? false).toBe(false);
  // One pass draws the frame, whose resolve is read.
  decals = false;
  expect(frame()).toEqual({ "Forward objects": true });
  graph.dispose();
});

it("resolves a multisampled view without copying water once in a frame that draws decals", async () => {
  const { engine, scene, camera } = host();
  engine.getCaps().maxMSAASamples = 4;
  allowSceneScreenShadows(scene, () => false);
  box(scene, "opaque");
  upsertDecals(scene, "decal", new TransformNode("decal", scene), decalBindings([{ id: "decal", classId: DECAL_CLASS_ID, properties: { materialGuid: "decal" } }]));
  let decals = true;
  vi.spyOn(sceneDecalHost(scene), "prepare").mockImplementation(() => decals);
  // A decal draws: the pass binds its target.
  vi.spyOn(sceneDecalHost(scene), "render").mockImplementation((context) => { context.setDepthStates(false, false); (context as unknown as { _applyRenderTarget(): void })._applyRenderTarget(); return 1; });
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toEqual(expect.arrayContaining(["Decal split", "Forward objects", "Forward decals", "Forward transparent"]));
  await settle(graph, camera);
  expect(colorResolves(engine, graph, camera)).toEqual({ "Forward objects": false, "Forward decals": false, "Forward transparent": true });
  decals = false;
  expect(colorResolves(engine, graph, camera)).toEqual({ "Forward objects": true });
  graph.dispose();
});

it("resolves a multisampled view's depth again after the water, for the outlines that read it after both passes", async () => {
  const { engine, scene, camera } = host();
  engine.getCaps().maxMSAASamples = 4;
  allowSceneScreenShadows(scene, () => false);
  lake(scene);
  const outlined = box(scene, "outlined");
  const view = SharedOutlineOwner.forScene(scene).createView("test");
  setOutlineContribution(view, "outlined", { kind: "component", color: [1, 0, 0], width: 2, targets: [{ key: "outlined", meshes: [outlined] }] });
  // A game's view, whose outlines start from the scene's depth: without the water in it they draw over the water.
  const graph = new ForwardSceneFrameGraph(scene, { seedsFromSceneDepth: true });
  graph.attachSharedOutline(view, () => {});
  const resolved = new Map<string, boolean>();
  const record = FrameGraphObjectRendererTask.prototype.record;
  vi.spyOn(FrameGraphObjectRendererTask.prototype, "record").mockImplementation(function (this: FrameGraphObjectRendererTask, ...args) {
    if (this.name.startsWith("Forward")) resolved.set(this.name, this.resolveMSAADepth);
    return record.apply(this, args);
  });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(Object.fromEntries(resolved)).toEqual({ "Forward objects": true, "Forward transparent": true });
  const names = graph.taskNames();
  expect(names.indexOf("Shared outlines")).toBeGreaterThan(names.indexOf("Forward transparent"));
  graph.dispose();
  view.dispose();
});

it("resolves the depth after the water for a seeded geometry pass too, unless gpudebug blendeddepth is off", async () => {
  const { engine, scene, camera } = host();
  engine.getCaps().maxMSAASamples = 4;
  Object.assign(engine.getCaps(), { textureFloatRender: true, texelFetch: true, maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true });
  allowSceneScreenShadows(scene, () => false);
  updateSceneRenderingSettings(scene, { effects: { ...DEFAULT_RENDER_EFFECTS, ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true } } });
  lake(scene);
  const graph = new ForwardSceneFrameGraph(scene, { seedsFromSceneDepth: true });
  const resolved = new Map<string, boolean>();
  const record = FrameGraphObjectRendererTask.prototype.record;
  vi.spyOn(FrameGraphObjectRendererTask.prototype, "record").mockImplementation(function (this: FrameGraphObjectRendererTask, ...args) {
    if (this.name.startsWith("Forward")) resolved.set(this.name, this.resolveMSAADepth);
    return record.apply(this, args);
  });
  for (const enabled of [true, false, true]) {
    setSceneGpuDebug(scene, "blendeddepth", enabled);
    resolved.clear();
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(Object.fromEntries(resolved)).toEqual({ "Forward objects": true, "Forward transparent": enabled });
  }
  graph.dispose();
});

it("swaps the backbuffer view onto an own pair only on frames with visible copy-sampling water", async () => {
  const { scene, camera } = host();
  const water = lake(scene);
  const opaque = box(scene, "opaque");
  const glass = box(scene, "glass", 0.5);
  const waterDraws = drawnBy(scene, water), opaqueDraws = drawnBy(scene, opaque), glassDraws = drawnBy(scene, glass);
  const sparkDraws = particles(scene);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  // Water opaque draws through Forward objects' renderer: one pass id and one readiness probe serve both.
  // (The Scene's other object renderer is the light block's one-texel shadow atlas stand-in.)
  expect(scene.objectRenderers.map((renderer) => renderer.name).sort())
    .toEqual(["Forward objects", "Forward transparent", "hapticShadowAtlasPlaceholder"]);
  // The split switches the output clear too, so it decides before that clear runs.
  expect(graph.taskNames()).toEqual([
    "Forward admitted shadows", "Forward cull", "Water split", "Forward clear",
    "Forward objects", "Water clear", "Water opaque", "Water scene copy", "Forward transparent", "Water output",
  ]);
  await settle(graph, camera);
  // Exactly one scene clear per frame, including frames where the split swaps paths.
  const clears = vi.spyOn(FrameGraphRenderContext.prototype, "clearAttachments");
  let work = frames(graph, () => {
    waterDraws.length = opaqueDraws.length = glassDraws.length = sparkDraws.length = 0;
    for (let frame = 0; frame < 3; frame += 1) expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  });
  expect(work).toEqual({ frames: 3, visibleFrames: 3, copies: 3 });
  expect(clears).toHaveBeenCalledTimes(3);
  expect(graph.waterSceneCopyDiagnostics()).toMatchObject({ ownTargets: true, scale: 0.5 });
  // Opaques draw into the own pair; water, transparents and particles after the copy, in the registered pass only
  // (water's depth pre-pass under that pass's own pre-pass id).
  expect(new Set(waterDraws)).toEqual(new Set(["Forward transparent depth pre-pass → texture", "Forward transparent → texture"]));
  expect(opaqueDraws).toEqual(Array(3).fill("Forward objects → texture"));
  expect(glassDraws).toEqual(Array(3).fill("Forward transparent → texture"));
  expect(sparkDraws).toEqual(Array(3).fill("Forward transparent → texture"));

  // Without such water in view (culled; disabled water would also drop its copy intent and re-plan the graph) the
  // direct path draws everything; the split passes stay empty.
  water.isVisible = false;
  work = frames(graph, () => {
    waterDraws.length = opaqueDraws.length = glassDraws.length = sparkDraws.length = 0;
    for (let frame = 0; frame < 3; frame += 1) expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  });
  expect(work).toEqual({ frames: 3, visibleFrames: 0, copies: 0 });
  expect(clears).toHaveBeenCalledTimes(6);
  expect(waterDraws).toEqual([]);
  expect(opaqueDraws).toEqual(Array(3).fill("Forward objects → output"));
  expect(glassDraws).toEqual(Array(3).fill("Forward objects → output"));
  expect(sparkDraws).toEqual(Array(3).fill("Forward objects → output"));

  water.isVisible = true;
  work = frames(graph, () => expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true }));
  expect(work).toEqual({ frames: 1, visibleFrames: 1, copies: 1 });
  expect(clears).toHaveBeenCalledTimes(7);
  graph.dispose();
});

it("draws water before the editor grid and every other blended surface, with or without the copy, so they composite over it", async () => {
  const { scene, camera } = host();
  // The lake lies below the grid plane and nearer the eye than the glass: by distance alone the glass would draw first.
  const water = lake(scene);
  water.position.set(0, -1, -2);
  const grid = createEditorGrid(scene, { mode: "3d" });
  const sprite = box(scene, "sprite", 0.5);
  applyComponentSorting(sprite, ["Background", "Default", "Foreground", "UI"]);
  const glass = box(scene, "glass", 0.5);
  glass.position.z = 4;
  // Actor visuals, water included, draw in the world group with the grid (`applyWorldVisualGroup`).
  for (const mesh of [water, glass]) applyWorldVisualGroup(mesh, { components: [] });
  const order: string[] = [];
  for (const mesh of [water, grid.mesh, sprite, glass]) {
    mesh.onBeforeRenderObservable.add(() => {
      // Colour draws only: water's depth pre-pass draws under its own pass id just before its colour.
      if (!currentPass(scene).includes("depth pre-pass") && !order.includes(mesh.name)) order.push(mesh.name);
    });
  }
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  await settle(graph, camera);
  const render = () => {
    order.length = 0;
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  };
  // The split's transparent pass, after the copy.
  expect(frames(graph, render)).toEqual({ frames: 1, visibleFrames: 1, copies: 1 });
  expect(order).toEqual(["lake", GRID_MESH_NAME, "sprite", "glass"]);
  // Without the copy, water blends in the objects pass's transparent queue, in the same order.
  updateSceneRenderingSettings(scene, { quality: noCopyQuality() });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.waterSceneCopyDiagnostics()).toBeNull();
  await settle(graph, camera);
  render();
  expect(order).toEqual(["lake", GRID_MESH_NAME, "sprite", "glass"]);
  graph.dispose();
  grid.dispose();
});

it("draws water without its depth pre-pass only while `waterdebug prepass` is off", async () => {
  const { scene, camera } = host();
  const water = lake(scene);
  const passes = drawnBy(scene, water);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  await settle(graph, camera);
  const frame = () => {
    passes.length = 0;
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    return [...passes];
  };
  expect(frame()).toEqual(["Forward transparent depth pre-pass → texture", "Forward transparent → texture"]);
  setSceneWaterDebug(scene, "prepass", false);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  await settle(graph, camera);
  expect(frame()).toEqual(["Forward transparent → texture"]);
  setSceneWaterDebug(scene, "prepass", true);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  await settle(graph, camera);
  expect(frame()).toEqual(["Forward transparent depth pre-pass → texture", "Forward transparent → texture"]);
  graph.dispose();
});

it("draws water's colour only at the depth its pre-pass left, and other blended Materials with the ordinary test", async () => {
  const { engine, scene, camera } = host();
  const water = lake(scene), glass = box(scene, "glass", 0.5);
  glass.material!.needDepthPrePass = true;
  const draws: Array<{ mesh: string; colour: boolean; equal: boolean }> = [];
  for (const mesh of [water, glass]) mesh.onAfterRenderObservable.add(() => draws.push({
    mesh: mesh.name, colour: engine.getColorWrite(), equal: engine.depthCullingState.depthFunc === Constants.EQUAL,
  }));
  const graph = new ForwardSceneFrameGraph(scene);
  const frame = async () => {
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    await settle(graph, camera);
    draws.length = 0;
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
    return [...draws];
  };
  const glassDraws = [{ mesh: "glass", colour: false, equal: false }, { mesh: "glass", colour: true, equal: false }];
  const all = [{ mesh: "lake", colour: false, equal: false }, { mesh: "lake", colour: true, equal: true }, ...glassDraws];
  expect(await frame()).toEqual(all);
  // Without the pre-pass no depth of its own is there to test for.
  setSceneWaterDebug(scene, "prepass", false);
  expect(await frame()).toEqual([{ mesh: "lake", colour: true, equal: false }, ...glassDraws]);
  setSceneWaterDebug(scene, "prepass", true);
  // Without a scene copy too.
  updateSceneRenderingSettings(scene, { quality: noCopyQuality() });
  expect((await frame()).filter((draw) => draw.mesh === "lake")).toEqual(all.slice(0, 2));
  // A pre-pass whose program is not ready draws nothing, and the water still shows.
  const depth = water.subMeshes[0]!._drawWrappers.find((wrapper) => wrapper?.effect?.defines.includes("#define DEPTHPREPASS\n"))!.effect!;
  vi.spyOn(depth, "isReady").mockReturnValue(false);
  draws.length = 0;
  graph.render(camera);
  expect(draws.filter((draw) => draw.mesh === "lake" && draw.colour)).toEqual([{ mesh: "lake", colour: true, equal: false }]);
  graph.dispose();
});

it("shares an effect chain's scene targets, deferring transparents only while water is visible", async () => {
  const { scene, camera } = host();
  updateSceneRenderingSettings(scene, { effects: { ...DEFAULT_RENDER_EFFECTS, vignette: { ...DEFAULT_RENDER_EFFECTS.vignette, enabled: true } } });
  const water = lake(scene);
  const glass = box(scene, "glass", 0.5);
  const glassDraws = drawnBy(scene, glass);
  const sparkDraws = particles(scene);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const names = graph.taskNames();
  expect(names).not.toContain("Water clear");
  expect(names.indexOf("Water split")).toBe(names.indexOf("Forward objects") - 1);
  expect(names.indexOf("Water scene copy")).toBe(names.indexOf("Forward objects") + 1);
  expect(names.indexOf("Forward transparent")).toBe(names.indexOf("Water scene copy") + 1);
  expect(names.indexOf("Scene Effects Display Color")).toBeGreaterThan(names.indexOf("Forward transparent"));
  await settle(graph, camera);
  expect(graph.waterSceneCopyDiagnostics()).toMatchObject({ ownTargets: false });
  let work = frames(graph, () => {
    glassDraws.length = sparkDraws.length = 0;
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  });
  expect(work).toEqual({ frames: 1, visibleFrames: 1, copies: 1 });
  expect(glassDraws).toEqual(["Forward transparent → texture"]);
  expect(sparkDraws).toEqual(["Forward transparent → texture"]);
  // Enabled water outside the view frustum is not in the cull output: nothing is deferred or copied.
  water.position.x = 500;
  // Moving a surface rebuilds its contact field.
  await settle(graph, camera);
  work = frames(graph, () => {
    glassDraws.length = sparkDraws.length = 0;
    expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  });
  expect(work).toEqual({ frames: 1, visibleFrames: 0, copies: 0 });
  expect(glassDraws).toEqual(["Forward objects → texture"]);
  expect(sparkDraws).toEqual(["Forward objects → texture"]);
  graph.dispose();
});

it("plans no copy for disabled copy-sampling water, authored off or under a deactivated actor, and re-plans when it is enabled", async () => {
  const { engine, scene, camera } = host();
  createWaterMesh(scene, "authored off", normalizeWaterBody({ width: 4, length: 4, resolution: 8, enabled: false }), createDefaultWaterDefinition(), builtInWaterMaterial(scene));
  const actor = new TransformNode("actor", scene);
  actor.setEnabled(false);
  lake(scene).parent = actor;
  /** One frame, then NullEngine's never-completing raw uploads (the water fields) stand in as uploaded. */
  const frame = (render: () => unknown) => {
    render();
    for (const texture of scene.textures) {
      const internal = texture.getInternalTexture();
      if (internal) internal.isReady = true;
    }
  };
  // The water update follows each surface's enabled state, its own and its ancestors', every frame.
  frame(() => scene.render());
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toEqual(DEFAULT_TASKS);
  expect(managedRenderReservations(engine).categoryBytes.water).toBe(0);
  actor.setEnabled(true);
  frame(() => graph.render(camera));
  expect(graph.readiness(camera)).toMatchObject({ ready: false, preparationRequired: true });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toContain("Water scene copy");
  expect(managedRenderReservations(engine).categoryBytes.water).toBeGreaterThan(0);
  actor.setEnabled(false);
  frame(() => graph.render(camera));
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toEqual(DEFAULT_TASKS);
  graph.dispose();
});

it("registers the transparent pass before its first readiness probe and unregisters it on release", async () => {
  const { engine, scene, camera } = host();
  const water = lake(scene);
  const probed: { pass: number; registered: boolean; attached: boolean }[] = [];
  const material = water.material!;
  const isReady = material.isReadyForSubMesh.bind(material);
  vi.spyOn(material, "isReadyForSubMesh").mockImplementation((...args) => {
    const pass = engine.currentRenderPassId;
    const copy = waterSceneCopyForPass(scene, pass);
    probed.push({ pass, registered: copy !== null, attached: Boolean(copy?.texture.getInternalTexture()) });
    return isReady(...args);
  });
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const first = graph.waterSceneCopyDiagnostics()!.renderPassId;
  const copy = waterSceneCopyForPass(scene, first)!;
  // The plugin's defines settle with the copy present at the very first probe of that pass.
  expect(probed.find((entry) => entry.pass === first)).toEqual({ pass: first, registered: true, attached: true });
  expect(probed.filter((entry) => entry.pass !== first).every((entry) => !entry.registered)).toBe(true);
  expect(isMainWaterPass(scene, first)).toBe(true);
  expect(isMainWaterPass(scene, camera.renderPassId)).toBe(false);
  expect(copy.invSize).toEqual([1 / engine.getRenderWidth(true), 1 / engine.getRenderHeight(true)]);
  // Medium's Refraction Resolution.
  expect(copy.scale).toBe(0.5);
  expect(copy.texture.wrapU).toBe(0);
  expect(copy.texture.getSize()).toMatchObject({
    width: Math.round(engine.getRenderWidth(true) * 0.5), height: Math.round(engine.getRenderHeight(true) * 0.5),
  });

  // A retained graph keeps its registration until its deferred release.
  const releasePrevious = graph.retainResources();
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { refractionScale: 0.75 } }) });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const second = graph.waterSceneCopyDiagnostics()!.renderPassId;
  expect(second).not.toBe(first);
  expect(waterSceneCopyForPass(scene, second)?.scale).toBe(0.75);
  expect(waterSceneCopyForPass(scene, first)).toBe(copy);
  releasePrevious();
  expect(waterSceneCopyForPass(scene, first)).toBeNull();
  graph.dispose();
  expect(waterSceneCopyForPass(scene, second)).toBeNull();
});

/** The kind of a water effect, from its defines: depth pre-pass, or colour with or without the scene copy's features. */
function waterVariant(defines: string): string {
  if (defines.includes("#define DEPTHPREPASS\n")) return "depth";
  return defines.includes("#define HAPTIC_WATER_NODE_COPY\n") ? "colour with copy" : "colour without copy";
}

/** Every water variant the engine has compiled. */
function compiledWaterVariants(engine: NullEngine): string[] {
  const effects = (engine as unknown as { _compiledEffects: Record<string, { defines: string }> })._compiledEffects;
  return Object.values(effects).filter((effect) => /^#define HAPTIC_WATER_SURFACE$/m.test(effect.defines ?? ""))
    .map((effect) => waterVariant(effect.defines)).sort();
}

it("compiles the water variants the view draws before its first frame, and none it never draws", async () => {
  const { engine, scene, camera } = host();
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { profile: "ultra" } }) });
  const water = lake(scene, { ...createDefaultWaterDefinition(), refraction: 0.35 });
  const drawn = new Set<string>();
  water.onAfterRenderObservable.add(() => drawn.add(waterVariant(water.subMeshes[0]!.effect?.defines ?? "")));
  // The load's order: the shader warm-up first, then the view's graph is prepared.
  await prewarmSceneMaterials(scene, undefined, isBuiltInWaterMesh);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  // Water the view draws through its scene copy: the drawn colour variant and its depth pre-pass, nothing else.
  expect(compiledWaterVariants(engine)).toEqual(["colour with copy", "depth"]);
  await settle(graph, camera);
  expect([...drawn].sort()).toEqual(["colour with copy", "depth"]);
  expect(compiledWaterVariants(engine)).toEqual(["colour with copy", "depth"]);
  // A stale plan (a Refraction Resolution change) is probed by the render loop until the re-plan: it still draws
  // through a copy, so the probe compiles no copy-less variant.
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { profile: "ultra", refractionScale: 0.75 } }) });
  expect(graph.readiness(camera)).toMatchObject({ ready: false, preparationRequired: true });
  graph.sceneStrictlyReady(camera);
  expect(compiledWaterVariants(engine)).toEqual(["colour with copy", "depth"]);
  // Without a copy, the re-plan compiles the variant the main pass then draws before the next frame.
  drawn.clear();
  updateSceneRenderingSettings(scene, { quality: noCopyQuality() });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const replanned = compiledWaterVariants(engine);
  expect(replanned).toContain("colour without copy");
  await settle(graph, camera);
  expect([...drawn].sort()).toEqual(["colour without copy", "depth"]);
  expect(compiledWaterVariants(engine)).toEqual(replanned);
  graph.dispose();
});

it("leaves a view without a scene copy's water to the graph's probe, which compiles the variant it draws", async () => {
  const { engine, scene, camera } = host();
  updateSceneRenderingSettings(scene, { quality: noCopyQuality() });
  const water = lake(scene, { ...createDefaultWaterDefinition(), refraction: 0.35 });
  const drawn = new Set<string>();
  water.onAfterRenderObservable.add(() => drawn.add(waterVariant(water.subMeshes[0]!.effect?.defines ?? "")));
  await prewarmSceneMaterials(scene, undefined, isBuiltInWaterMesh);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(graph.sceneStrictlyReady(camera)).toBe(true);
  expect(compiledWaterVariants(engine)).toEqual([]);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(compiledWaterVariants(engine)).toEqual(["colour without copy", "depth"]);
  await settle(graph, camera);
  expect([...drawn].sort()).toEqual(["colour without copy", "depth"]);
  expect(compiledWaterVariants(engine)).toEqual(["colour without copy", "depth"]);
  graph.dispose();
});

it("compiles no pass-less water variant when the view's scene copy cannot be planned during the warm-up", async () => {
  const { engine, scene, camera } = host();
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { profile: "ultra" } }) });
  const water = lake(scene, { ...createDefaultWaterDefinition(), refraction: 0.35 });
  const drawn = new Set<string>();
  water.onAfterRenderObservable.add(() => drawn.add(waterVariant(water.subMeshes[0]!.effect?.defines ?? "")));
  // With no camera the plan has no demand yet; the load's camera arrives before the graph prepares.
  scene.activeCamera = null;
  await prewarmSceneMaterials(scene, undefined, isBuiltInWaterMesh);
  scene.activeCamera = camera;
  const graph = new ForwardSceneFrameGraph(scene);
  expect(graph.sceneStrictlyReady(camera)).toBe(true);
  expect(compiledWaterVariants(engine)).toEqual([]);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(compiledWaterVariants(engine)).toEqual(["colour with copy", "depth"]);
  await settle(graph, camera);
  expect([...drawn].sort()).toEqual(["colour with copy", "depth"]);
  expect(compiledWaterVariants(engine)).toEqual(["colour with copy", "depth"]);
  graph.dispose();
});

/**
 * A parallel-compile driver (KHR_parallel_shader_compile) that keeps each water link pending until released: the
 * driver reports a link's completion only, so its effect stays unready while the graph goes on probing. `requested`
 * lists the water variants asked for so far, in order.
 */
function holdWaterLinks(engine: NullEngine) {
  engine.getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0x91b1 };
  const held: Effect[] = [];
  const released = new Set<Effect>();
  let holding = true;
  const createEffect = engine.createEffect.bind(engine);
  vi.spyOn(engine, "createEffect").mockImplementation((...args) => {
    const effect = createEffect(...args);
    if (!held.includes(effect) && /^#define HAPTIC_WATER_SURFACE$/m.test(effect.defines)) {
      held.push(effect);
      if (!holding) released.add(effect);
      const isReady = effect.isReady.bind(effect);
      vi.spyOn(effect, "isReady").mockImplementation(() => released.has(effect) && isReady());
    }
    return effect;
  });
  return {
    requested: () => held.map((effect) => effect.defines.includes("#define PREPASS\n") ? "geometry" : waterVariant(effect.defines)),
    /** The defines of every link requested so far. */
    requestedDefines: () => held.map((effect) => effect.defines),
    /** Finish the first `count` links requested. */
    release: (count: number) => { for (const effect of held.slice(0, count)) released.add(effect); },
    /** Finish every link, and later ones as they are requested. */
    releaseAll: () => { holding = false; for (const effect of held) released.add(effect); },
    /** Hold the links requested from now on. */
    hold: () => { holding = true; },
  };
}

/**
 * A level body that refracts and mirrors objects (the planar reflection), one that only refracts and a tilted one that
 * marches its object reflections, side by side, warmed as a load warms: three bodies whose variants all differ and all
 * sample the scene copy.
 */
async function threeWaterBodies(scene: Scene): Promise<Mesh[]> {
  const refracting = { ...createDefaultWaterDefinition(), objectReflections: false };
  const looks = [createDefaultWaterDefinition(), refracting, createDefaultWaterDefinition()];
  const bodies = looks.map((water, index) => {
    const mesh = createWaterMesh(scene, `water-${index}`, normalizeWaterBody({ width: 4, length: 4, resolution: 8 }), { ...water }, builtInWaterMaterial(scene));
    mesh.position.x = (index - 1) * 4;
    return mesh;
  });
  bodies[2]!.rotation.z = 0.1;
  updateSceneWater(scene);
  await prewarmSceneMaterials(scene, undefined, isBuiltInWaterMesh);
  return bodies;
}

/** Time for the graph's readiness loop, which probes every 16 ms, to probe several more times. */
const moreProbes = () => new Promise((resolve) => setTimeout(resolve, 100));

it("links the next water bodies' variants while the first still links, a bounded number at a time", async () => {
  const { engine, scene, camera } = host();
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { profile: "ultra" } }) });
  await threeWaterBodies(scene);
  const links = holdWaterLinks(engine);
  const graph = new ForwardSceneFrameGraph(scene);
  const prepared = graph.prepare(camera);
  // Each body draws a colour variant and a depth pre-pass: more links than may be pending at once.
  expect(COMPILE_AHEAD_LIMIT + 1).toBeLessThan(6);
  // The probe waits on the first body's colour variant; its depth pre-pass and the next body link meanwhile.
  await vi.waitFor(() => expect(links.requested().length).toBeGreaterThan(2));
  expect(links.requested().slice(0, 2)).toEqual(["colour with copy", "depth"]);
  await moreProbes();
  const pending = links.requested().length;
  expect(pending).toBeLessThanOrEqual(COMPILE_AHEAD_LIMIT + 1);
  // While none finishes, none more starts; as one finishes, the next start.
  await moreProbes();
  expect(links.requested()).toHaveLength(pending);
  links.release(1);
  await vi.waitFor(() => expect(links.requested().length).toBeGreaterThan(pending));
  links.releaseAll();
  expect(await prepared).toEqual({ path: "frameGraph" });
  // Each body's two variants, once each: nothing linked that no pass draws. The two level bodies' depth pre-passes are
  // one variant (the mirror is a colour feature), which Babylon shares.
  expect(compiledWaterVariants(engine)).toEqual(["colour with copy", "colour with copy", "colour with copy", "depth", "depth"]);
  // The next readiness episode links ahead again: fog changes every body's variants (outside Scene observables, so
  // the change marks readiness dirty itself).
  const episode = links.requested().length;
  links.hold();
  scene.fogMode = Scene.FOGMODE_EXP2;
  graph.markReadinessDirty();
  expect(graph.readiness(camera).ready).toBe(false);
  expect(links.requested().length - episode).toBeGreaterThan(2);
  links.releaseAll();
  await vi.waitFor(() => expect(graph.readiness(camera).ready).toBe(true));
  graph.dispose();
});

it("links the transparent pass's water while an earlier geometry pass still links its own", async () => {
  const { engine, scene, camera } = host();
  // The spatial chain (its geometry pass feeds the reflections) needs four float targets and depth sampling.
  Object.assign(engine.getCaps(), { maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true, textureFloatRender: true, texelFetch: true });
  updateSceneRenderingSettings(scene, {
    quality: normalizeRenderingQuality({ water: { profile: "ultra" } }),
    effects: { ...DEFAULT_RENDER_EFFECTS, reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true } },
  });
  // A metal somewhere in the Scene: the plan holds the reflections.
  setSceneReflectiveMaterials(scene);
  await threeWaterBodies(scene);
  const links = holdWaterLinks(engine);
  const graph = new ForwardSceneFrameGraph(scene);
  const prepared = graph.prepare(camera);
  // The geometry pass, which runs before the object passes, waits on the first body; the other bodies' geometry
  // variants and the transparent pass's first variant link meanwhile.
  await vi.waitFor(() => expect(links.requested()).toContain("colour with copy"));
  expect(links.requested()[0]).toBe("geometry");
  expect(links.requested().filter((variant) => variant === "geometry").length).toBeGreaterThan(1);
  links.releaseAll();
  expect(await prepared).toEqual({ path: "frameGraph" });
  graph.dispose();
});

it.each([["transparent", false], ["geometry", true]] as const)(
  "links ahead again, in the %s pass, the water it already linked ahead once a change mid-load gives it new variants",
  async (_pass, geometry) => {
    const { engine, scene, camera } = host();
    // The spatial chain (its geometry pass feeds the reflections) needs four float targets and depth sampling.
    if (geometry) Object.assign(engine.getCaps(), { maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true, textureFloatRender: true, texelFetch: true });
    updateSceneRenderingSettings(scene, {
      quality: normalizeRenderingQuality({ water: { profile: "ultra" } }),
      ...(geometry ? { effects: { ...DEFAULT_RENDER_EFFECTS, reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true } } } : {}),
    });
    if (geometry) setSceneReflectiveMaterials(scene);
    const [first, second] = await threeWaterBodies(scene);
    const links = holdWaterLinks(engine);
    const graph = new ForwardSceneFrameGraph(scene);
    const prepared = graph.prepare(camera);
    // The pass's probe waits on the first body and has linked the second body's variants ahead.
    await vi.waitFor(() => expect(links.requested().length).toBeGreaterThan(2));
    const pass = geometry
      ? scene.objectRenderers.find((renderer) => renderer.name === "Spatial Geometry")!.renderPassId
      : graph.waterSceneCopyDiagnostics()!.renderPassId;
    /** Whether the pass holds `mesh`'s fog variant. */
    const fogged = (mesh: Mesh) => /#define FOG\n/.test(mesh.subMeshes[0]!._getDrawWrapper(pass)?.effect?.defines ?? "");
    expect([fogged(first!), fogged(second!)]).toEqual([false, false]);
    /** Whether the pass's fog variant of the mirroring first body or the second body, which mirrors nothing, was requested. */
    const fogLinked = (second: boolean) => links.requestedDefines().some((defines) =>
      defines.includes("#define FOG\n") && defines.includes("#define PREPASS\n") === geometry
      && !defines.includes("#define DEPTHPREPASS\n") && defines.includes("#define HAPTIC_WATER_NODE_PLANAR\n") === !second);
    // Fog gives every body new variants before the load is ready (outside Scene observables, so the change marks
    // readiness dirty itself) and the links requested so far finish. The probe waits on the first body's new
    // variant, and the second body's link ahead again meanwhile; both keep their previous variants until then.
    scene.fogMode = Scene.FOGMODE_EXP2;
    graph.markReadinessDirty();
    links.release(links.requested().length);
    await vi.waitFor(() => expect([fogLinked(false), fogLinked(true)]).toEqual([true, true]));
    expect([fogged(first!), fogged(second!)]).toEqual([false, false]);
    links.releaseAll();
    expect(await prepared).toEqual({ path: "frameGraph" });
    expect([fogged(first!), fogged(second!)]).toEqual([true, true]);
    graph.dispose();
  },
);

it("names only water with the built-in material as built-in, so a Custom Material water mesh is still warmed", () => {
  const { scene } = host();
  const custom = createWaterMesh(scene, "custom", normalizeWaterBody({ width: 4, length: 4, resolution: 8 }), createDefaultWaterDefinition(), new StandardMaterial("custom", scene));
  expect(isBuiltInWaterMesh(lake(scene))).toBe(true);
  expect(isBuiltInWaterMesh(custom)).toBe(false);
  expect(isBuiltInWaterMesh(box(scene, "crate"))).toBe(false);
});

it("follows a backbuffer resize in place, keeping every task and render pass id", async () => {
  const options = new NullEngineOptions();
  options.renderWidth = 320;
  options.renderHeight = 200;
  const { engine, scene, camera } = host({ options });
  lake(scene);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  await settle(graph, camera);
  const tasks = graph.taskNames();
  const passes = () => scene.objectRenderers.filter((renderer) => renderer.name.startsWith("Forward "))
    .map((renderer) => [renderer.name, renderer.renderPassId]);
  const before = passes();
  const { renderPassId } = graph.waterSceneCopyDiagnostics()!;
  const { revision } = waterSceneCopyForPass(scene, renderPassId)!;
  // NullEngine owns no canvas; its options are the backbuffer boundary (a Resolution Scale change).
  options.renderWidth = 256;
  options.renderHeight = 160;
  expect(graph.readiness(camera)).toEqual({ path: "frameGraph", ready: false, preparationRequired: true });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  // Materials keep their draw wrappers and settled variants: no new pass needs a strict probe.
  expect(graph.taskNames()).toEqual(tasks);
  expect(passes()).toEqual(before);
  expect(graph.waterSceneCopyDiagnostics()!.renderPassId).toBe(renderPassId);
  const copy = waterSceneCopyForPass(scene, renderPassId)!;
  expect(copy.invSize).toEqual([1 / 256, 1 / 160]);
  expect(copy.revision).not.toBe(revision);
  expect(copy.texture.getSize()).toEqual({ width: 128, height: 80 });
  // The resized copy and own pair replace the previous charge.
  expect(managedRenderReservations(engine)).toMatchObject({ pendingBytes: 0 });
  expect(managedRenderReservations(engine).categoryBytes.water).toBe(128 * 80 * 8 + 256 * 160 * 8);
  // Water reads the copy's size on every draw, so its refraction and march follow the resize without recompiling.
  const binds = vi.spyOn(Effect.prototype, "setFloat4");
  await settle(graph, camera);
  const screens = binds.mock.calls.filter(([name]) => name === "hapticWaterNodeScreen");
  expect(screens.length).toBeGreaterThan(0);
  expect(screens.at(-1)!.slice(1, 3)).toEqual([1 / 256, 1 / 160]);
  graph.dispose();
});

it("sizes the copy from the world's render scale when Play composites it at full backbuffer size", async () => {
  const options = new NullEngineOptions();
  options.renderWidth = 320;
  options.renderHeight = 200;
  const { scene, camera } = host({ options });
  lake(scene);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  await settle(graph, camera);
  const copySize = () => waterSceneCopyForPass(scene, graph.waterSceneCopyDiagnostics()!.renderPassId)!.texture.getSize();
  // Medium's Refraction Resolution 0.5 of the 320 × 200 view.
  expect(copySize()).toEqual({ width: 160, height: 100 });
  // Scene Layers keep the backbuffer at full size and scale the world through its output scale.
  setSceneOutputScale(scene, 0.5);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  await settle(graph, camera);
  expect(copySize()).toEqual({ width: 80, height: 50 });
  graph.dispose();
});

it("charges the copy and own pair to the water ledger and releases them with the graph", async () => {
  const { engine, scene, camera } = host();
  lake(scene);
  const width = engine.getRenderWidth(true), height = engine.getRenderHeight(true);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const copyBytes = Math.round(width * 0.5) * Math.round(height * 0.5) * 8;
  expect(managedRenderReservations(engine).categoryBytes.water).toBe(copyBytes + width * height * 8);
  graph.dispose();
  await graph.whenReleased();
  // Only the light block's area-light lookup tables, which the Scene keeps, stay charged.
  expect(managedRenderReservations(engine)).toMatchObject({ resourceBytes: AREA_LIGHT_LOOKUP_BYTES, pendingBytes: 0 });
  expect(managedRenderReservations(engine).categoryBytes.areaLight).toBe(AREA_LIGHT_LOOKUP_BYTES);
});

it("still draws decals when the shared budget refuses the water's scene copy", async () => {
  const { engine, scene, camera } = host();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  box(scene, "opaque");
  upsertDecals(scene, "decal", new TransformNode("decal", scene), decalBindings([{ id: "decal", classId: DECAL_CLASS_ID, properties: { materialGuid: "decal" } }]));
  vi.spyOn(sceneDecalHost(scene), "prepare").mockReturnValue(true);
  const draws = vi.spyOn(sceneDecalHost(scene), "render").mockReturnValue(1);
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  // Room for the replaced graph's targets again, which go before the new ones come, not for the copy.
  const { reservedBytes } = managedRenderReservations(engine);
  limitManagedRenderBytes(engine, reservedBytes + 1024);
  lake(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Left out for lack of render memory: Water Refraction/));
  await settle(graph, camera);
  draws.mockClear();
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(draws).toHaveBeenCalledTimes(1);
  graph.dispose();
});

it("degrades to the plain graph with a warning when the shared budget refuses the copy", async () => {
  const { engine, scene, camera } = host();
  lake(scene);
  // Room for the light block's area-light lookup tables and 1 KiB more, far short of the copy.
  limitManagedRenderBytes(engine, AREA_LIGHT_LOOKUP_BYTES + 1024);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Left out for lack of render memory: Water Refraction/));
  expect(graph.taskNames()).toEqual(DEFAULT_TASKS);
  // The refusal is part of the prepared plan: frames keep rendering without re-planning.
  await settle(graph, camera);
  expect(graph.readiness(camera)).toEqual({ path: "frameGraph", ready: true });
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(warn).toHaveBeenCalledTimes(1);
  graph.dispose();
});

it.each(["decals", "water"] as const)("draws a faded mesh of an opaque Material once in a view split for %s", async (split) => {
  const { scene, camera } = host();
  const faded = box(scene, "faded"), blended = box(scene, "blended", 0.5);
  // As every compiled Material does, it states its mode, which Babylon asks before the mesh's visibility.
  faded.material!.transparencyMode = Material.MATERIAL_OPAQUE;
  faded.visibility = 0.5;
  if (split === "water") lake(scene);
  else {
    upsertDecals(scene, "decal", new TransformNode("decal", scene), decalBindings([{ id: "decal", classId: DECAL_CLASS_ID, properties: { materialGuid: "decal" } }]));
    vi.spyOn(sceneDecalHost(scene), "prepare").mockReturnValue(true);
  }
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.taskNames()).toContain(split === "water" ? "Water split" : "Decal split");
  await settle(graph, camera);
  const passes = { faded: drawnBy(scene, faded), blended: drawnBy(scene, blended) };
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(passes.faded.map((pass) => pass.split(" → ")[0])).toEqual(["Forward objects"]);
  expect(passes.blended.map((pass) => pass.split(" → ")[0])).toEqual(["Forward transparent"]);
  // What the two splits do differ in: the decals' prepares the faded mesh for the later pass too, here with the
  // program it already has.
  const effectIn = (pass: string) => {
    const id = scene.objectRenderers.find((renderer) => renderer.name === pass)!.renderPassId;
    return faded.subMeshes[0]!._getDrawWrapper(id)?.effect ?? null;
  };
  expect(effectIn("Forward objects")).not.toBeNull();
  expect(effectIn("Forward transparent")).toBe(split === "decals" ? effectIn("Forward objects") : null);
  graph.dispose();
});

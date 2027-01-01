import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { compileMaterialPlan } from "./material-compiler";
import { limitManagedRenderBytes, managedRenderReservations } from "./managed-render-resources";
import { MaterialLibrary } from "./material-library";
import { sceneRenderTargetShortfalls } from "./render-target-shortfall";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Effect } from "@babylonjs/core/Materials/effect";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { NullEngine, NullEngineOptions } from "@babylonjs/core/Engines/nullEngine";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Scene } from "@babylonjs/core/scene";
import { SphericalPolynomial } from "@babylonjs/core/Maths/sphericalPolynomial";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { SceneOutlineHost } from "./scene-outline-host";
import { makingSelectionVariants } from "./selection-variants";
import { createSceneStreamAdmission, isSceneStreamSlotPending } from "./scene-stream-admission";
import { createSnapshotSceneBinding, retirePlaySlot } from "./snapshot-apply";
import { createDefaultAudioPayload, createDefaultSoundAttenuationPayload } from "@haptic/assets";
import { DEFAULT_RENDER_EFFECTS, type AntiAliasingMode, type RenderEffectsSettings, createActor, createDefaultScene, fogVolumeBindings, normalizePixelArtSettings, normalizeRenderingQuality, normalizeShadowSettings, outlineBindings, REFLECTION_PROBE_CLASS_ID, reflectionProbeBindings } from "@haptic/core";
import { EditorDebugOverlay } from "./editor-debug-overlay";
import { sceneShadowController } from "./shadow-controller";
import { sceneInstancePool } from "./instance-pool";
import { sceneReflectionProbes } from "./reflection-probes";
import { setSceneOutputScale } from "./scene-output-scale";
import { setSceneRenderSettings } from "./scene-render-mode";
import { allowSceneScreenShadows, sceneRenderingSettings, updateSceneRenderingSettings } from "./render-settings";
import { requestSceneAntiAliasingMode } from "./test-support/anti-aliasing-mode";
import { hasFogVolumes, selectFogVolumes, upsertFogVolumes } from "./fog-volumes";
import { markSceneReadinessDirty } from "./scene-perf";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EventState } from "@babylonjs/core/Misc/observable";
import type { FrameGraphPostProcessTask } from "@babylonjs/core/FrameGraph/Tasks/PostProcesses/postProcessTask";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { FrameGraphTextureManager } from "@babylonjs/core/FrameGraph/frameGraphTextureManager";
import { backbufferColorTextureHandle, type FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import type { FrameGraphObjectRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/objectRendererTask";
import { COMPILE_HOLD_STALL_MS, PreparationTimedOut, SceneRenderCoordinator } from "./scene-render-coordinator";
import {
  SCENE_DRIVER_COMPILE_TIMEOUT_MS, SCENE_PREPARATION_CEILING_MS, SCENE_THREAD_HELD_BUDGET_MS, SCENE_THREAD_HELD_MS,
} from "./stall-deadline";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { SharedOutlineOwner } from "./shared-outline";
import { createGizmoHost } from "./gizmo-host";
import { applyCableFrame, createCableMesh } from "./cable-mesh";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { DISPLAY_COLOR_SHADER } from "./display-color-task";
import { SHARED_OUTLINE_TILES_SHADER } from "./shared-outline-shaders";
import { AREA_LIGHT_LOOKUP_BYTES } from "./area-light-resources";
import { registerFirstDrawPasses, withFirstDrawRound } from "./variant-first-draws";
import { setSceneBindsPreviousEffects } from "./variant-swaps";
import { setOutlineContribution } from "./test-support/shared-outline-contributions";

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

function host(compileHolds = false) {
  const options = new NullEngineOptions();
  options.renderWidth = 80;
  options.renderHeight = 64;
  const engine = adaptNullEngineFrameGraph(new NullEngine(options));
  engines.push(engine);
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -4), scene);
  scene.activeCamera = camera;
  const renderer = new SceneRenderCoordinator(scene, { compileHolds });
  return { options, engine, scene, camera, renderer };
}

describe("effects the driver is still compiling", () => {
  type Link = { ready: boolean; linked: boolean; error: string };
  /**
   * A scene whose strict probe waits for an Effect the driver is still linking, requested the way a material's
   * variant is: through `engine.createEffect`, by the scene's own readiness probe, the first time it fails.
   * `foreign` leaves the request out, as for a preview's or thumbnail's compile on the shared Engine;
   * `eager` makes the first probe request it even while the scene is ready.
   */
  function waitingScene(engine: NullEngine, scene: Scene, { exposed = true, foreign = false, eager = false } = {}) {
    if (exposed) engine.getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0x91b1 };
    const link: Link = { ready: true, linked: false, error: "" };
    const effect = { isReady: () => link.linked, getCompilationError: () => link.error } as unknown as Effect;
    const effects = (engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects;
    const create = engine.createEffect.bind(engine) as unknown as (...args: unknown[]) => Effect;
    vi.spyOn(engine, "createEffect").mockImplementation(((name: unknown, ...rest: unknown[]) =>
      name === "lit-variant" ? effect : create(name, ...rest)) as unknown as typeof engine.createEffect);
    let requested = false;
    scene.addIsReadyCheck({ isReady: () => {
      if ((eager || !link.ready) && !requested) {
        requested = true;
        effects["lit-variant"] = effect;
        if (!foreign) engine.createEffect("lit-variant", [], [], [], "");
      }
      return link.ready;
    } });
    return (change: Partial<Link>) => {
      // A scene turning unready asks for its variant again, as a changed light would.
      if (change.ready === false) requested = false;
      Object.assign(link, change);
      markSceneReadinessDirty(scene);
    };
  }

  it("holds from the first unready frame until a frame draws, also after the effects finished", async () => {
    const { engine, scene, renderer } = host(true);
    const set = waitingScene(engine, scene);
    await renderer.prepare();
    expect(renderer.render().rendered).toBe(true);
    set({ ready: false });
    expect(renderer.render()).toMatchObject({ rendered: false, reason: "Scene is not ready to render." });
    expect(renderer.holdingForCompiles).toBe(true);
    // The picture is still frozen: the game does not resume before something draws.
    set({ linked: true });
    expect(renderer.render().rendered).toBe(false);
    expect(renderer.holdingForCompiles).toBe(true);
    set({ ready: true });
    expect(renderer.render()).toMatchObject({ rendered: true });
    expect(renderer.holdingForCompiles).toBe(false);
    renderer.dispose();
  });

  it("holds through the graph's own preparation once its effects are compiling", async () => {
    const { engine, scene, renderer } = host(true);
    // The scene's probe passes yet requests the Effect, so only the graph is left to prepare.
    waitingScene(engine, scene, { eager: true });
    expect(renderer.render()).toMatchObject({ rendered: false, reason: "FrameGraph preparation is required." });
    expect(renderer.holdingForCompiles).toBe(true);
    await renderer.prepare();
    expect(renderer.render().rendered).toBe(true);
    expect(renderer.holdingForCompiles).toBe(false);
    renderer.dispose();
  });

  it.each([
    ["every effect has linked", { exposed: true, foreign: false, linked: true, defers: true }],
    ["the driver reports no background compile", { exposed: false, foreign: false, linked: false, defers: true }],
    ["the view does not hold its image for GPU work", { exposed: true, foreign: false, linked: false, defers: false }],
    ["the pending effect is another owner's, a preview's or a thumbnail's", { exposed: true, foreign: true, linked: false, defers: true }],
  ])("does not hold for a wait that waits for none of its own compiles: %s", async (_name, { exposed, foreign, linked, defers }) => {
    const { engine, scene, renderer } = host(defers);
    const set = waitingScene(engine, scene, { exposed, foreign });
    await renderer.prepare();
    set({ ready: false, linked });
    expect(renderer.render().rendered).toBe(false);
    expect(renderer.holdingForCompiles).toBe(false);
    renderer.dispose();
  });

  it("ends the hold for a skipped draw that is not a wait for readiness", async () => {
    const { engine, scene, renderer } = host(true);
    const set = waitingScene(engine, scene);
    await renderer.prepare();
    set({ ready: false });
    renderer.render();
    expect(renderer.holdingForCompiles).toBe(true);
    // Once the scene is ready the graph can still refuse a draw, as for a paused redraw: waiting for the effects cannot end that.
    set({ ready: true });
    vi.spyOn(ForwardSceneFrameGraph.prototype, "render")
      .mockReturnValueOnce({ path: "frameGraph", reason: "Paused redraw is unavailable.", rendered: false });
    expect(renderer.render()).toMatchObject({ rendered: false, reason: "Paused redraw is unavailable." });
    expect(renderer.holdingForCompiles).toBe(false);
    renderer.dispose();
  });

  it("ends the hold when the preparation fails: an error is not a wait", async () => {
    const { engine, scene, renderer } = host(true);
    waitingScene(engine, scene, { eager: true });
    vi.spyOn(ForwardSceneFrameGraph.prototype, "prepare").mockRejectedValue(new Error("Scene cannot render: unsupported."));
    expect(renderer.render().rendered).toBe(false);
    expect(renderer.holdingForCompiles).toBe(true);
    // A preparation that cannot finish latches its failure, which `isReady` rethrows.
    await vi.waitFor(() => expect(() => renderer.isReady()).toThrow("unsupported"));
    expect(renderer.render().rendered).toBe(false);
    expect(renderer.holdingForCompiles).toBe(false);
    renderer.dispose();
  });

  it("does not hold for a scene the graph reports it cannot render", async () => {
    const { engine, scene, renderer } = host(true);
    const set = waitingScene(engine, scene);
    await renderer.prepare();
    vi.spyOn(ForwardSceneFrameGraph.prototype, "readiness")
      .mockReturnValue({ path: "frameGraph", ready: false, reason: "Unsupported scene.", preparationRequired: true });
    vi.spyOn(ForwardSceneFrameGraph.prototype, "prepare").mockRejectedValue(new Error("Scene cannot render: unsupported."));
    set({ ready: false });
    expect(renderer.render().rendered).toBe(false);
    expect(renderer.holdingForCompiles).toBe(false);
    renderer.dispose();
  });

  it("ends the hold on invalidation and disposal", async () => {
    const { engine, scene, renderer } = host(true);
    const set = waitingScene(engine, scene);
    await renderer.prepare();
    set({ ready: false });
    renderer.render();
    expect(renderer.holdingForCompiles).toBe(true);
    renderer.invalidate();
    expect(renderer.holdingForCompiles).toBe(false);
    // The effect still compiles: the next unready frame holds again.
    renderer.render();
    expect(renderer.holdingForCompiles).toBe(true);
    renderer.dispose();
    expect(renderer.holdingForCompiles).toBe(false);
  });

  describe("when the effects never finish", () => {
    async function holdingView() {
      const { engine, scene, renderer } = host(true);
      const set = waitingScene(engine, scene);
      await renderer.prepare();
      let now = 1_000;
      vi.spyOn(performance, "now").mockImplementation(() => now);
      set({ ready: false });
      renderer.render();
      expect(renderer.holdingForCompiles).toBe(true);
      return { renderer, set, advance: (ms: number) => { now += ms; markSceneReadinessDirty(scene); } };
    }

    it("releases the game, not the image, as soon as a link fails", async () => {
      const { renderer, set } = await holdingView();
      set({ error: "Uniform limit exceeded." });
      expect(renderer.render()).toMatchObject({ rendered: false, reason: "Scene is not ready to render." });
      expect(renderer.holdingForCompiles).toBe(false);
      // The same wait starts no second hold, even when the scene keeps requesting compiles.
      set({ error: "" });
      expect(renderer.render().rendered).toBe(false);
      expect(renderer.holdingForCompiles).toBe(false);
      // A frame that draws ends the wait: a later one holds again.
      set({ ready: true });
      expect(renderer.render().rendered).toBe(true);
      set({ ready: false });
      expect(renderer.render().rendered).toBe(false);
      expect(renderer.holdingForCompiles).toBe(true);
      renderer.dispose();
    });

    it("releases the game after the stall bound once nothing of the view's is pending", async () => {
      const { renderer, set, advance } = await holdingView();
      // The link finished, yet the scene is still unready for another reason.
      set({ linked: true });
      advance(COMPILE_HOLD_STALL_MS - 1);
      renderer.render();
      expect(renderer.holdingForCompiles).toBe(true);
      advance(1);
      expect(renderer.render().rendered).toBe(false);
      expect(renderer.holdingForCompiles).toBe(false);
      renderer.dispose();
    });

    it("keeps waiting while the link is pending, up to the driver compile bound", async () => {
      const { renderer, advance } = await holdingView();
      advance(SCENE_DRIVER_COMPILE_TIMEOUT_MS - 1);
      renderer.render();
      expect(renderer.holdingForCompiles).toBe(true);
      advance(1);
      expect(renderer.render().rendered).toBe(false);
      expect(renderer.holdingForCompiles).toBe(false);
      renderer.dispose();
    });
  });
});

/**
 * The Scene's object renderers but the light block's one-texel shadow atlas stand-in, which the first lighting sync
 * makes and the Scene keeps: the graph's own tasks' renderers.
 */
const graphRenderers = (scene: Scene) => scene.objectRenderers.filter((renderer) => renderer.name !== "hapticShadowAtlasPlaceholder");

function holdGraphInitialization() {
  let entered!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const initialize = FrameGraph.prototype._whenAsynchronousInitializationDoneAsync;
  vi.spyOn(FrameGraph.prototype, "_whenAsynchronousInitializationDoneAsync").mockImplementationOnce(async function (this: FrameGraph) {
    await initialize.call(this);
    entered();
    await gate;
  });
  return { started, release };
}

it("coalesces cable uploads at render admission and preserves held frames during preparation", async () => {
  const { scene, renderer } = host();
  const cable = createCableMesh(scene, "cable", { numSegments: 2, numSides: 4, cableWidth: 0.4 }, 1);
  const upload = vi.spyOn(cable, "updateVerticesData");
  let ready = false;
  scene.addIsReadyCheck({ isReady: () => ready });
  applyCableFrame(scene, new Float32Array([1, 3, -1, -1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 0, 2, 1, 0]), 1);
  expect(renderer.render().rendered).toBe(false);
  expect(upload).not.toHaveBeenCalled();
  ready = true;
  await renderer.prepare();
  expect(upload).not.toHaveBeenCalled();
  applyCableFrame(scene, new Float32Array([1, 3, -1, -1, 0, 0, 0, 0, 0, 0, 0, 2, 0, 1, 2, 0, 2, 2, 0]), 2);
  expect(renderer.render().rendered).toBe(true);
  expect(cable.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(1.8);
  expect(upload.mock.calls.filter(([kind]) => kind === VertexBuffer.PositionKind)).toHaveLength(1);
  expect(renderer.render().rendered).toBe(true);
  expect(upload.mock.calls.filter(([kind]) => kind === VertexBuffer.PositionKind)).toHaveLength(1);
  renderer.dispose();
});

it("keeps parent graph frames rendering while streamed resources and fog wait for publication", async () => {
  const { scene, camera, renderer } = host();
  const binding = createSnapshotSceneBinding();
  const parent = MeshBuilder.CreateBox("parent", {}, scene);
  binding.meshes.set(1, parent);
  await renderer.prepare();
  const admission = createSceneStreamAdmission(scene, binding);
  const identity = { actorGuid: "stream", streamLoadId: 1 };
  admission.receive({ type: "sceneStreamLoading", ...identity });
  admission.receive({ type: "spawn", actorGuid: "child", classId: "Actor", slotId: 2,
    sceneStreamActorGuid: identity.actorGuid, streamLoadId: identity.streamLoadId });
  const child = MeshBuilder.CreateBox("child", {}, scene);
  const childMaterial = new StandardMaterial("stream-material", scene);
  child.material = childMaterial;
  const texture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene);
  childMaterial.diffuseTexture = texture;
  const textureReady = vi.spyOn(texture, "isReady").mockReturnValue(false);
  binding.meshes.set(2, child);
  const fog = fogVolumeBindings([{ id: "fog", classId: "FogVolumeComponent", properties: {} }]);
  binding.onVisualChanged = (slot) => {
    if (slot === 2) upsertFogVolumes(scene, "child", child, fog, !isSceneStreamSlotPending(scene, slot));
  };
  binding.onVisualChanged(2);
  admission.sync();
  expect(child.isEnabled()).toBe(false);
  expect(hasFogVolumes(scene)).toBe(false);
  expect(sceneRenderingSettings(scene).effectsPlan).toBeNull();
  expect(selectFogVolumes(scene, camera)).toHaveLength(0);
  expect(renderer.render().rendered).toBe(true);
  // A normal parent-world spawn remains admitted while the stream is pending.
  const ordinary = MeshBuilder.CreateBox("normal-spawn", {}, scene);
  binding.meshes.set(3, ordinary);
  admission.sync();
  expect(ordinary.isEnabled()).toBe(true);
  expect(renderer.render().rendered).toBe(true);
  textureReady.mockReturnValue(true);
  admission.publish([2], identity);
  expect(child.isEnabled()).toBe(true);
  expect(selectFogVolumes(scene, camera)).toHaveLength(1);
  await renderer.prepare();
  expect(renderer.render().rendered).toBe(true);
  retirePlaySlot(binding, 2);
  expect(hasFogVolumes(scene)).toBe(false);
  expect(sceneRenderingSettings(scene).effectsPlan).toBeNull();
  admission.clear(); renderer.dispose();
});

it("retains parent readiness failures and separates sibling publication including empty streams", async () => {
  const { scene, renderer } = host();
  const binding = createSnapshotSceneBinding();
  const parent = MeshBuilder.CreateBox("parent", {}, scene);
  const parentMaterial = new StandardMaterial("parent-material", scene);
  parent.material = parentMaterial;
  binding.meshes.set(1, parent);
  await renderer.prepare();
  const admission = createSceneStreamAdmission(scene, binding);
  admission.receive({ type: "sceneStreamLoading", actorGuid: "left", streamLoadId: 1 });
  admission.receive({ type: "sceneStreamLoading", actorGuid: "right", streamLoadId: 2 });
  admission.receive({ type: "spawn", actorGuid: "child", classId: "Actor", slotId: 2,
    sceneStreamActorGuid: "right", streamLoadId: 2 });
  const right = MeshBuilder.CreateBox("right", {}, scene);
  binding.meshes.set(2, right);
  admission.sync();
  admission.publish([], { actorGuid: "left", streamLoadId: 1 });
  expect(right.isEnabled()).toBe(false);
  const texture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene);
  const textureReady = vi.spyOn(texture, "isReady").mockReturnValue(false);
  parentMaterial.diffuseTexture = texture;
  markSceneReadinessDirty(scene);
  expect(renderer.render().rendered).toBe(false);
  textureReady.mockReturnValue(true);
  expect(renderer.render().rendered).toBe(true);
  admission.publish([2], { actorGuid: "right", streamLoadId: 1 });
  expect(right.isEnabled()).toBe(false);
  admission.publish([2], { actorGuid: "right", streamLoadId: 2 });
  expect(right.isEnabled()).toBe(true);
  admission.clear(); renderer.dispose();
});

it("keeps the parent drawing after cancel while native import and detached texture work retire", async () => {
  const { scene, renderer } = host();
  const binding = createSnapshotSceneBinding();
  const parent = MeshBuilder.CreateBox("parent", {}, scene);
  const parentMaterial = new StandardMaterial("parent", scene);
  parent.material = parentMaterial;
  binding.meshes.set(1, parent);
  await renderer.prepare();
  const admission = createSceneStreamAdmission(scene, binding);
  admission.receive({ type: "sceneStreamLoading", actorGuid: "cancelled", streamLoadId: 1 });
  // Native GLB loading owns Scene pending data independently of the slot's
  // abortable promise. Texture GPU work can outlive that pending-data record.
  const nativeImport = {};
  scene.addPendingData(nativeImport);
  // Babylon 9.40 cube image loads register a bare GUID string per face.
  const cubeImage = "cube-image-token";
  scene.addPendingData(cubeImage);
  const texture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene);
  vi.spyOn(texture, "isReady").mockReturnValue(false);
  admission.receive({ type: "sceneStreamRemoved", actorGuid: "cancelled", streamLoadId: 1 });
  admission.sync();
  expect(renderer.render().rendered).toBe(true);
  // Named scene-level work, such as a water reflection's irradiance, is the
  // parent's own and still holds it while the stream scope exists.
  const parentWork = new (class ParentSceneWork {})();
  scene.addPendingData(parentWork);
  markSceneReadinessDirty(scene);
  expect(renderer.render().rendered).toBe(false);
  scene.removePendingData(parentWork);
  markSceneReadinessDirty(scene);
  expect(renderer.render().rendered).toBe(true);
  scene.removePendingData(nativeImport);
  scene.removePendingData(cubeImage);
  admission.sync();
  expect(renderer.render().rendered).toBe(true);
  // Sharing that same pending resource with a live parent must still block it.
  parentMaterial.diffuseTexture = texture;
  markSceneReadinessDirty(scene);
  expect(renderer.render().rendered).toBe(false);
  parentMaterial.diffuseTexture = null;
  markSceneReadinessDirty(scene);
  expect(renderer.render().rendered).toBe(true);
  texture.dispose();
  admission.sync();
  expect(renderer.render().rendered).toBe(true);
  admission.clear(); renderer.dispose();
});

it("keeps canceled roots staged between Removed and Despawn and rejects obsolete publication after slot reuse", async () => {
  const { scene, renderer } = host();
  const binding = createSnapshotSceneBinding();
  binding.meshes.set(1, MeshBuilder.CreateBox("parent", {}, scene));
  await renderer.prepare();
  const admission = createSceneStreamAdmission(scene, binding);
  admission.receive({ type: "sceneStreamLoading", actorGuid: "stream", streamLoadId: 1 });
  admission.receive({ type: "spawn", actorGuid: "old-child", classId: "Actor", slotId: 2,
    sceneStreamActorGuid: "stream", streamLoadId: 1 });
  const child = MeshBuilder.CreateBox("canceled-child", {}, scene);
  const childMaterial = new StandardMaterial("child-material", scene);
  child.material = childMaterial;
  const texture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene);
  childMaterial.diffuseTexture = texture;
  const textureReady = vi.spyOn(texture, "isReady").mockReturnValue(false);
  binding.meshes.set(2, child);
  admission.sync();
  admission.receive({ type: "sceneStreamRemoved", actorGuid: "stream", streamLoadId: 1 });
  admission.sync();
  expect(child.isEnabled()).toBe(false);
  expect(renderer.render().rendered).toBe(true);
  admission.receive({ type: "despawn", actorGuid: "old-child", slotId: 2 });
  retirePlaySlot(binding, 2);
  admission.sync();
  expect(renderer.render().rendered).toBe(true);

  admission.receive({ type: "sceneStreamLoading", actorGuid: "stream", streamLoadId: 2 });
  admission.receive({ type: "spawn", actorGuid: "new-child", classId: "Actor", slotId: 2,
    sceneStreamActorGuid: "stream", streamLoadId: 2 });
  const replacement = MeshBuilder.CreateBox("replacement", {}, scene);
  const replacementMaterial = new StandardMaterial("replacement-material", scene);
  replacement.material = replacementMaterial;
  replacementMaterial.diffuseTexture = texture;
  binding.meshes.set(2, replacement);
  admission.sync();
  admission.receive({ type: "despawn", actorGuid: "old-child", slotId: 2 });
  admission.publish([2], { actorGuid: "stream", streamLoadId: 1 });
  admission.sync();
  expect(replacement.isEnabled()).toBe(false);
  expect(renderer.render().rendered).toBe(true);
  textureReady.mockReturnValue(true);
  admission.publish([2], { actorGuid: "stream", streamLoadId: 2 });
  expect(replacement.isEnabled()).toBe(true);
  admission.clear(); renderer.dispose();
});

it("draws editor gizmos once after each graph frame, never during preparation or skipped frames", async () => {
  const { scene, camera, renderer } = host();
  const box = MeshBuilder.CreateBox("selected", {}, scene);
  const gizmos = createGizmoHost(scene, {
    registerOverlay: (draw) => renderer.attachEditorOverlay(draw),
  });
  gizmos.attachTo(box);
  const layer = gizmos.positionGizmo.gizmoLayer.utilityLayerScene;
  let frames = 0;
  layer.onAfterRenderObservable.add(() => { frames += 1; });
  let ready = false;
  scene.addIsReadyCheck({ isReady: () => ready });
  expect(renderer.render().rendered).toBe(false);
  expect(frames).toBe(0);
  ready = true;
  await renderer.prepare();
  expect(frames).toBe(0);
  expect(renderer.render().path).toBe("frameGraph");
  expect(frames).toBe(1);
  expect(camera.getScene()).toBe(scene);

  // A new camera uses the same layer.
  const replacement = new FreeCamera("replacement", new Vector3(0, 0, -8), scene);
  scene.activeCamera = replacement;
  await renderer.prepare();
  expect(renderer.render()).toMatchObject({ path: "frameGraph", rendered: true });
  expect(layer.activeCamera).toBe(replacement);
  expect(replacement.getScene()).toBe(scene);
  expect(frames).toBe(2);
  gizmos.dispose();
  renderer.render();
  expect(frames).toBe(2);
  renderer.dispose();
});

it("restores a borrowed camera after an editor overlay fails and leaves sibling scenes usable", async () => {
  const { scene, camera, engine, renderer } = host();
  const gizmos = createGizmoHost(scene, {
    registerOverlay: (draw) => renderer.attachEditorOverlay(draw),
  });
  const layer = gizmos.positionGizmo.gizmoLayer.utilityLayerScene;
  await renderer.prepare();
  const failure = layer.onBeforeRenderObservable.add(() => { throw new Error("overlay draw failed"); });
  expect(() => renderer.render()).toThrow("overlay draw failed");
  expect(camera.getScene()).toBe(scene);
  expect(scene.activeCamera).toBe(camera);
  expect(engine._currentRenderTarget).toBeNull();
  layer.onBeforeRenderObservable.remove(failure);
  const sibling = new Scene(engine);
  sibling.activeCamera = new FreeCamera("sibling", Vector3.Zero(), sibling);
  expect(() => sibling.render()).not.toThrow();
  expect(renderer.render().readyForPresentation).toBe(true);
  gizmos.dispose();
  renderer.dispose();
  sibling.dispose();
});

it("never presents an unready scene or draws before its graph is prepared", async () => {
  const { scene, renderer } = host();
  let assetsReady = false;
  scene.addIsReadyCheck({ isReady: () => assetsReady });
  const frame = vi.fn();
  scene.onAfterRenderObservable.add(frame);
  expect(renderer.render()).toMatchObject({ rendered: false, readyForPresentation: false });
  expect(frame).not.toHaveBeenCalled();
  assetsReady = true;
  expect(renderer.render()).toMatchObject({ rendered: false, readyForPresentation: false });
  expect(frame).not.toHaveBeenCalled();
  await renderer.prepare();
  expect(frame).not.toHaveBeenCalled();
  expect(renderer.isReady()).toBe(true);
  expect(renderer.render()).toEqual({ path: "frameGraph", drewOutput: true, rendered: true, readyForPresentation: true });
  expect(frame).toHaveBeenCalledTimes(1);
  renderer.dispose();
});

it("ends a preparation a frame asked for once its owner supersedes it, and never an owner's", async () => {
  const { scene, renderer } = host();
  // The scene is not ready, so a preparation keeps waiting.
  let assetsReady = false;
  scene.addIsReadyCheck({ isReady: () => assetsReady });
  const build = vi.spyOn(ForwardSceneFrameGraph.prototype, "prepare");
  // A frame finds the view unprepared and asks for a preparation itself.
  expect(renderer.render()).toMatchObject({ rendered: false });
  await vi.waitFor(() => expect(build).toHaveBeenCalledTimes(1));
  // Left running, it restarts for an invalidation and prepares the graph again.
  renderer.invalidate();
  await vi.waitFor(() => expect(build).toHaveBeenCalledTimes(2));
  // A loading owner supersedes it before its load invalidates the view: nothing is prepared for those invalidations.
  renderer.supersedeRequestedPreparation();
  renderer.invalidate();
  renderer.invalidate();
  await vi.waitFor(() => expect(renderer.preparing).toBe(false));
  expect(build).toHaveBeenCalledTimes(2);
  // The owner's own preparation is not ended by it, and prepares the view once.
  const owned = renderer.prepare();
  renderer.supersedeRequestedPreparation();
  assetsReady = true;
  await owned;
  expect(build).toHaveBeenCalledTimes(3);
  expect(renderer.render()).toMatchObject({ rendered: true });
  renderer.dispose();
});

it("restarts camera and resized-output preparation without drawing or releasing a stale first-frame permit", async () => {
  const { options, scene, renderer } = host();
  let assetsReady = false;
  scene.addIsReadyCheck({ isReady: () => assetsReady });
  const frame = vi.fn();
  scene.onBeforeRenderObservable.add(frame);
  const preparing = renderer.prepare();
  await vi.waitFor(() => expect(graphRenderers(scene)).toHaveLength(1));
  const replacement = new FreeCamera("replacement", new Vector3(0, 0, -8), scene);
  scene.activeCamera = replacement;
  options.renderWidth = 96;
  options.renderHeight = 72;
  expect(renderer.isReady()).toBe(false);
  assetsReady = true;
  expect(await preparing).toEqual({ path: "frameGraph" });
  expect(frame).not.toHaveBeenCalled();
  expect(scene.activeCamera).toBe(replacement);
  expect(renderer.render()).toMatchObject({ path: "frameGraph", readyForPresentation: true });
  expect(scene.activeCamera).toBe(replacement);
  expect(graphRenderers(scene)).toHaveLength(1);
  renderer.dispose();
});

it("rejects a superseded owner while allowing its replacement to finish preparation", async () => {
  const { scene, renderer } = host();
  let assetsReady = false;
  let current = true;
  scene.addIsReadyCheck({ isReady: () => assetsReady });
  const first = expect(renderer.prepare(() => { if (!current) throw new Error("old owner cancelled"); })).rejects.toThrow("old owner cancelled");
  await vi.waitFor(() => expect(graphRenderers(scene)).toHaveLength(1));
  current = false;
  renderer.invalidate();
  const replacement = renderer.prepare();
  assetsReady = true;
  await first;
  expect(await replacement).toEqual({ path: "frameGraph" });
  expect(graphRenderers(scene)).toHaveLength(1);
  expect(renderer.render()).toMatchObject({ path: "frameGraph", readyForPresentation: true });
  renderer.dispose();
});

// Play loads invalidate the graph as assets arrive (for example an Area Light's emission texture).
it("finishes a current owner's preparation when the graph is invalidated during it", async () => {
  const { scene, renderer } = host();
  let assetsReady = false;
  scene.addIsReadyCheck({ isReady: () => assetsReady });
  const preparing = renderer.prepare();
  await vi.waitFor(() => expect(graphRenderers(scene)).toHaveLength(1));
  renderer.invalidate();
  assetsReady = true;
  expect(await preparing).toEqual({ path: "frameGraph" });
  expect(renderer.render()).toMatchObject({ path: "frameGraph", readyForPresentation: true });
  renderer.dispose();
});

it("disposes a pending graph without stranding readiness or touching a sibling scene", async () => {
  const { engine, scene, renderer } = host();
  scene.addIsReadyCheck({ isReady: () => false });
  const pending = expect(renderer.prepare()).rejects.toThrow("disposed");
  await vi.waitFor(() => expect(graphRenderers(scene)).toHaveLength(1));
  renderer.dispose();
  await pending;
  expect(graphRenderers(scene)).toHaveLength(0);
  const sibling = new Scene(engine);
  sibling.activeCamera = new FreeCamera("sibling", Vector3.Zero(), sibling);
  expect(() => sibling.render()).not.toThrow();
  expect(engine.isDisposed).toBe(false);
});

it("does not resume native task allocation after disposal during asynchronous initialization", async () => {
  const { scene, renderer } = host();
  const { started, release } = holdGraphInitialization();
  const allocate = vi.spyOn(FrameGraphTextureManager.prototype, "_allocateTextures");
  const pending = expect(renderer.prepare()).rejects.toThrow("disposed");
  await started;
  renderer.dispose();
  release();
  await pending;
  expect(allocate).not.toHaveBeenCalled();
  expect(graphRenderers(scene)).toHaveLength(0);
});

it("rejects a changed output the graph cannot draw without drawing a frame", async () => {
  const { scene, camera, renderer } = host();
  const { started, release } = holdGraphInitialization();
  const pending = renderer.prepare();
  const settled = pending.then(() => undefined, (error: unknown) => error);
  await started;
  const target = new RenderTargetTexture("multisampled target", 32, scene);
  vi.spyOn(target, "samples", "get").mockReturnValue(4);
  camera.outputRenderTarget = target;
  const frame = vi.fn();
  scene.onAfterRenderObservable.add(frame);
  try {
    expect(renderer.isReady()).toBe(false);
    expect(renderer.render()).toMatchObject({ rendered: false, readyForPresentation: false });
  } finally {
    release();
  }
  expect(String(await settled)).toContain("single-sample 2D color texture");
  expect(frame).not.toHaveBeenCalled();
  expect(camera.outputRenderTarget).toBe(target);
  renderer.dispose();
  expect(target.getInternalTexture()).not.toBeNull();
});

/**
 * A virtual `performance.now()` that moves only when a test advances it from
 * inside a readiness probe, so the real speed of the runner never changes what a
 * gap between checkpoints looks like. A probe that advances by `POLL_MS` models
 * one poll of the preparation loop; one that advances by seconds models a
 * synchronous call that held the thread.
 */
function virtualClock() {
  // A whole millisecond, so sums of whole-millisecond advances stay exact: from a
  // fractional start, "now + bound" and the elapsed difference round apart.
  const start = Math.floor(performance.now());
  let now = start;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  return { advance: (ms: number) => { now += ms; }, elapsed: () => now - start };
}
/** The longest gap that still counts as polling. */
const POLL_MS = SCENE_THREAD_HELD_MS - 100;

it("rejects the loading owner at the preparation deadline instead of accepting a timeout as readiness", async () => {
  const { scene, renderer } = host();
  const clock = virtualClock();
  scene.addIsReadyCheck({ isReady: () => { clock.advance(POLL_MS); return false; } });
  await expect(renderer.prepare()).rejects.toThrow("timed out");
  expect(graphRenderers(scene)).toHaveLength(0);
  renderer.dispose();
});

// Without KHR_parallel_shader_compile (SwiftShader) the probe links every effect
// before it returns, and on a cold runner that held the thread for 13 to 15 s.
describe("preparation while a synchronous probe holds the thread", () => {
  it("finishes when one probe outlasts the preparation deadline and the next finds the scene ready", async () => {
    const { scene, renderer } = host();
    const clock = virtualClock();
    let probes = 0;
    scene.addIsReadyCheck({ isReady: () => { probes += 1; if (probes === 1) clock.advance(15_000); return probes > 1; } });
    await expect(renderer.prepare()).resolves.toEqual({ path: "frameGraph" });
    renderer.dispose();
  });

  it("finishes when the probe that held the thread is the one that finds the scene ready", async () => {
    const { scene, renderer } = host();
    const clock = virtualClock();
    scene.addIsReadyCheck({ isReady: () => { clock.advance(15_000); return true; } });
    await expect(renderer.prepare()).resolves.toEqual({ path: "frameGraph" });
    renderer.dispose();
  });

  it("still rejects a scene that never becomes ready after the thread was held", async () => {
    const { scene, renderer } = host();
    const clock = virtualClock();
    let probes = 0;
    scene.addIsReadyCheck({ isReady: () => { probes += 1; clock.advance(probes === 1 ? 15_000 : POLL_MS); return false; } });
    await expect(renderer.prepare()).rejects.toThrow("timed out");
    renderer.dispose();
  });

  // Nothing above the coordinator bounds a preparation, so a credit without a ceiling could hold a scene that
  // never becomes ready (a texture that never arrives, on a host where every probe is slow) forever.
  it("rejects a scene that stays unready while every probe holds the thread, once the credit budget is spent", async () => {
    const { scene, renderer } = host();
    const clock = virtualClock();
    scene.addIsReadyCheck({ isReady: () => { clock.advance(SCENE_THREAD_HELD_MS * 1.5); return false; } });
    await expect(renderer.prepare()).rejects.toThrow("timed out");
    // The 60 s total bound, extended by at most the credit budget (plus the probe that crossed it).
    expect(clock.elapsed()).toBeGreaterThan(SCENE_THREAD_HELD_BUDGET_MS);
    expect(clock.elapsed()).toBeLessThanOrEqual(2 * SCENE_THREAD_HELD_BUDGET_MS + 2 * SCENE_THREAD_HELD_MS);
    renderer.dispose();
  });

  // Every probe finds the scene ready, so the graph's own readiness loop exits at once and only the coordinator
  // still bounds the preparation: each probe also invalidates the graph, the way an asset arriving mid-load does,
  // and the coordinator starts over.
  it("bounds a preparation that every probe invalidates while holding the thread, once the coordinator's credit budget is spent", async () => {
    const { scene, renderer } = host();
    const clock = virtualClock();
    const held = 5_000;
    scene.addIsReadyCheck({ isReady: () => { clock.advance(held); renderer.invalidate(); return true; } });
    await expect(renderer.prepare()).rejects.toThrow("timed out");
    expect(clock.elapsed()).toBeGreaterThan(SCENE_THREAD_HELD_BUDGET_MS);
    // The 60 s total bound and the credit budget, plus one 60 s renewal for the effects the first build compiled:
    // every rebuild compiles the same variants again, which is no progress.
    expect(clock.elapsed()).toBeLessThanOrEqual(3 * SCENE_THREAD_HELD_BUDGET_MS + 2 * held);
    renderer.dispose();
  }, 20_000);
});

describe("preparation while the driver compiles", () => {
  /** A scene that is not ready while one effect compiles on a parallel-compile driver. */
  function compilingHost() {
    const made = host();
    made.engine.getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0x91b1 };
    let compiled = false;
    (made.engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects["water"] =
      { isReady: () => compiled, getCompilationError: () => "" };
    // Each poll of the readiness loop is one probe, and the clock follows the polls.
    const clock = virtualClock();
    let polls = 0;
    made.scene.addIsReadyCheck({ isReady: () => { polls += 1; clock.advance(POLL_MS); return compiled; } });
    const settled: { value: unknown } = { value: undefined };
    const done = made.renderer.prepare().then(() => { settled.value = "ready"; }, (error: unknown) => { settled.value = error; });
    const pollsPast = (ms: number) => vi.waitFor(() => expect(polls * POLL_MS).toBeGreaterThan(ms), { timeout: 20_000 });
    return { ...made, settled, done, finishCompile: () => { compiled = true; }, pollsPast, polledMs: () => polls * POLL_MS };
  }

  it("outlasts the preparation deadline and finishes when the compile completes", async () => {
    const { renderer, settled, done, finishCompile, pollsPast } = compilingHost();
    await pollsPast(10_001);
    expect(settled.value).toBeUndefined();
    finishCompile();
    await done;
    expect(settled.value).toBe("ready");
    renderer.dispose();
  });

  it("rejects once the same compile has been pending for the driver bound", async () => {
    const { renderer, settled, done, pollsPast, polledMs } = compilingHost();
    await pollsPast(10_001);
    expect(settled.value).toBeUndefined();
    await done;
    expect(settled.value).toEqual(expect.objectContaining({ message: expect.stringContaining("timed out") }));
    expect(polledMs()).toBeGreaterThan(SCENE_DRIVER_COMPILE_TIMEOUT_MS);
    renderer.dispose();
  });
});

// SwiftShader has no parallel compile, so each probe links its variants before it returns and nothing is ever pending
// on the driver; with the extension exposed, a program already complete at its first check looks the same.
// Links shorter than SCENE_THREAD_HELD_MS are polling to the held-thread credit; finished variants are progress.
describe.each([false, true])("preparation while synchronous links finish one after another (parallel compile exposed: %s)", (exposed) => {
  /** Each probe advances the virtual clock by `ms`; while `linking()` it also finishes one more shader variant. */
  function linkingHost(ms: number, linking: (probe: number) => boolean, ready: (probe: number) => boolean) {
    const made = host();
    if (exposed) made.engine.getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0x91b1 };
    const effects = (made.engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects;
    const clock = virtualClock();
    let probes = 0;
    let lastLink = 0;
    made.scene.addIsReadyCheck({ isReady: () => {
      probes += 1;
      clock.advance(ms);
      if (linking(probes)) {
        effects[`linked-${probes}`] = { isReady: () => true, getCompilationError: () => "" };
        lastLink = clock.elapsed();
      }
      return ready(probes);
    } });
    return { ...made, clock, lastLink: () => lastLink };
  }

  // Past the coordinator's 10 s and 60 s bounds, and the graph loop's 10 s bound plus its probe credit.
  it("finishes a cold load whose short links together outlast every preparation bound", async () => {
    const { renderer, clock } = linkingHost(500, () => true, (probe) => probe > 160);
    await expect(renderer.prepare()).resolves.toEqual({ path: "frameGraph" });
    expect(clock.elapsed()).toBeGreaterThan(SCENE_THREAD_HELD_BUDGET_MS + 20_000);
    renderer.dispose();
  }, 30_000);

  it("fails once links stop finishing, a whole bound after the last one, and reports the shaders compiled", async () => {
    const { renderer, clock, lastLink } = linkingHost(500, (probe) => probe <= 40, () => false);
    const error = await renderer.prepare().then(() => null, (failure: unknown) => failure as Error);
    expect(error).toBeInstanceOf(PreparationTimedOut);
    expect(error?.message).toContain("timed out after 10 s without progress");
    // The 40 links, and the graph's own effects.
    expect(Number(/Shaders: (\d+) compiled while waiting/.exec(error?.message ?? "")?.[1])).toBeGreaterThanOrEqual(40);
    expect(lastLink()).toBeCloseTo(20_000);
    expect(clock.elapsed() - lastLink()).toBeGreaterThanOrEqual(10_000);
    expect(clock.elapsed() - lastLink()).toBeLessThanOrEqual(20_000 + 500);
    renderer.dispose();
  });

  // Every probe holds the thread for seconds, so the held-thread credit applies too until its budget is spent; neither
  // it nor the progress extends the ceiling.
  it("ends a preparation that keeps linking but never becomes ready at the ceiling", async () => {
    const held = 5_000;
    const { renderer, clock } = linkingHost(held, () => true, () => false);
    const error = await renderer.prepare().then(() => null, (failure: unknown) => failure as Error);
    expect(error).toBeInstanceOf(PreparationTimedOut);
    expect(error?.message).toContain(`timed out after its ${SCENE_PREPARATION_CEILING_MS / 1000} s limit`);
    expect(clock.elapsed()).toBeGreaterThanOrEqual(SCENE_PREPARATION_CEILING_MS);
    expect(clock.elapsed()).toBeLessThanOrEqual(SCENE_PREPARATION_CEILING_MS + held);
    renderer.dispose();
  });
});

it("rejects a frozen active-mesh queue instead of drawing it", async () => {
  const { scene, renderer } = host();
  const mesh = MeshBuilder.CreateBox("box", {}, scene);
  await new Promise<void>((resolve) => scene.freezeActiveMeshes(false, resolve));
  const drawn = vi.spyOn(mesh, "render");
  await expect(renderer.prepare()).rejects.toThrow("Frozen");
  expect(renderer.render()).toMatchObject({ rendered: false, readyForPresentation: false });
  expect(drawn).not.toHaveBeenCalled();
  renderer.dispose();
});


it("retires pending allocation before the host releases a borrowed target", async () => {
  const { scene, camera, renderer } = host();
  const target = new RenderTargetTexture("borrowed output", 32, scene);
  // NullEngine has no depth-texture driver; this cancellation case never builds
  // or draws attachments. Supply the supported-target boundary only.
  vi.spyOn(target, "depthStencilTexture", "get").mockReturnValue(target.getInternalTexture());
  camera.outputRenderTarget = target;
  const borrowedRenderers = [...graphRenderers(scene)];
  const { started, release } = holdGraphInitialization();
  const pending = expect(renderer.prepare()).rejects.toThrow("disposed");
  await started;
  let retired = false;
  const retirement = renderer.retire().then(() => { retired = true; });
  await Promise.resolve();
  expect(retired).toBe(false);
  expect(target.getInternalTexture()).not.toBeNull();
  release();
  await pending;
  await retirement;
  expect(graphRenderers(scene)).toEqual(borrowedRenderers);
  expect(target.getInternalTexture()).not.toBeNull();
  target.dispose();
});


it("rejects retirement when owned task cleanup fails instead of permitting target destruction", async () => {
  const { scene, renderer } = host();
  await renderer.prepare();
  const taskRenderer = graphRenderers(scene)[0]!;
  const dispose = vi.spyOn(taskRenderer, "dispose").mockImplementationOnce(() => { throw new Error("native cleanup failed"); });
  await expect(renderer.retire()).rejects.toThrow("native cleanup failed");
  dispose.mockRestore();
});


it("reports asynchronous retirement cleanup failure without permitting the borrowed owner to release", async () => {
  const { scene, renderer } = host();
  const { started, release } = holdGraphInitialization();
  const preparing = expect(renderer.prepare()).rejects.toThrow();
  await started;
  const taskRenderer = graphRenderers(scene)[0]!;
  const dispose = vi.spyOn(taskRenderer, "dispose").mockImplementation(() => { throw new Error("pending cleanup failed"); });
  const retirement = expect(renderer.retire()).rejects.toThrow("pending cleanup failed");
  release();
  await preparing;
  await retirement;
  dispose.mockRestore();
});


it("releases replaced stack tasks without a frame and rejects stale facade disposal", async () => {
  const { scene, camera, renderer } = host();
  const library = new MaterialLibrary();
  try {
    const first = renderer.attachPostProcess({ scene, camera, library, stack: [], documentFor: () => null });
    await renderer.prepare();
    const old = graphRenderers(scene)[0]!;
    const second = renderer.attachPostProcess({ scene, camera, library, stack: [], documentFor: () => null });
    expect(graphRenderers(scene)).not.toContain(old);
    await renderer.prepare();
    const current = graphRenderers(scene)[0]!;
    first.dispose();
    expect(graphRenderers(scene)).toContain(current);
    second.dispose();
    expect(graphRenderers(scene)).not.toContain(current);
  } finally { await renderer.retire(); library.dispose(); }
});


it("draws without an authored stack the ledger has no room for, and says so once", async () => {
  const { scene, camera, engine, renderer } = host();
  engine.getCaps().depthTextureExtension = true;
  // Room for the light block's area-light lookup tables, which the first lighting sync retains, and nothing more.
  limitManagedRenderBytes(engine, AREA_LIGHT_LOOKUP_BYTES + 1);
  const library = new MaterialLibrary();
  const document = createDefaultMaterialDocument("Scene Color", "postProcess");
  try {
    renderer.attachPostProcess({ scene, camera, library, documentFor: () => document,
      stack: [{ id: "pass", materialGuid: "color", enabled: true, order: 0 }] });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(renderer.postProcessPassCount()).toBe(0);
    expect(sceneRenderTargetShortfalls(scene).map(({ features }) => features)).toEqual([["postProcessPasses"]]);
    renderer.rebuildGraph();
    await renderer.prepare();
    expect(warn.mock.calls.flat()).toEqual([expect.stringContaining("Left out for lack of render memory: Post-Process Passes")]);
  } finally { await renderer.retire(); library.dispose(); }
});

it("draws without outlines the ledger has no room for, and never builds the graph again for them", async () => {
  const { scene, engine, renderer } = host();
  const mesh = MeshBuilder.CreateBox("box", {}, scene);
  const view = SharedOutlineOwner.forScene(scene).createView("outlines");
  const detach = renderer.attachSharedOutline(view);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await renderer.prepare();
    renderer.render();
    limitManagedRenderBytes(engine, managedRenderReservations(engine).reservedBytes + 4096);
    setOutlineContribution(view, "selection", { kind: "selection", targets: [{ key: "box", meshes: [mesh] }], color: [0, 1, 0], width: 2, throughMeshes: true });
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(sceneRenderTargetShortfalls(scene).map(({ features }) => features)).toEqual([["outlines"]]);
    expect(warn.mock.calls.flat()).toEqual([expect.stringContaining("Left out for lack of render memory: Outlines")]);
    const builds = renderer.diagnostics().graphBuilds;
    for (let frame = 0; frame < 3; frame++) expect(renderer.render().rendered).toBe(true);
    expect(renderer.diagnostics().graphBuilds).toBe(builds);
  } finally { detach(); view.dispose(); await renderer.retire(); }
});

it("caches strict readiness on unchanged frames and re-probes once after a scene change", async () => {
  const { scene, renderer } = host();
  MeshBuilder.CreateBox("box", {}, scene);
  await renderer.prepare();
  expect(renderer.isReady()).toBe(true);
  expect(renderer.render()).toEqual({
    path: "frameGraph",
    drewOutput: true,
    rendered: true,
    readyForPresentation: true,
  });
  const checks = renderer.strictReadinessChecks;
  for (let frame = 0; frame < 10; frame += 1) {
    expect(renderer.isReady()).toBe(true);
    expect(renderer.render()).toMatchObject({
      path: "frameGraph",
      rendered: true,
      readyForPresentation: true,
    });
  }
  expect(renderer.strictReadinessChecks).toBe(checks);
  MeshBuilder.CreateBox("added", {}, scene);
  expect(renderer.isReady()).toBe(true);
  expect(renderer.strictReadinessChecks).toBe(checks + 1);
  renderer.dispose();
});

it("keeps strict readiness cached across in-place light value edits, and re-probes when a light stops illuminating", async () => {
  const { scene, renderer } = host();
  MeshBuilder.CreateBox("box", {}, scene);
  const point = new PointLight("point", new Vector3(0, 2, -3), scene);
  const spot = new SpotLight("spot", new Vector3(0, 2, 3), new Vector3(0, -1, 0), 1, 2, scene);
  const sky = new HemisphericLight("sky", Vector3.Up(), scene);
  await renderer.prepare();
  // The lights' shader variants may compile asynchronously before the scene is admitted.
  await vi.waitFor(() => { expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true }); });
  const checks = renderer.strictReadinessChecks;
  for (let edit = 1; edit <= 5; edit += 1) {
    point.range = 4 + edit;
    point.intensity = 1 + edit;
    point.diffuse = new Color3(edit / 5, 0.5, 0.25);
    spot.angle = 0.5 + edit / 10;
    spot.innerAngle = 0.2 + edit / 10;
    sky.groundColor = new Color3(0, edit / 10, 0);
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
  }
  expect(renderer.strictReadinessChecks).toBe(checks);
  point.setEnabled(false);
  renderer.render();
  expect(renderer.strictReadinessChecks).toBeGreaterThan(checks);
  renderer.dispose();
});

/** A view of one batched shape 1 m across, and a Reflection Probe with a box of 10 m that is not published yet. */
async function probedShape(compileHolds = false) {
  const made = host(compileHolds), { scene, engine, renderer } = made;
  const material = new PBRMaterial("surface", scene), pool = sceneInstancePool(scene);
  const shape = pool.join({ geometry: { key: "primitive:box", build: (owner, name) => MeshBuilder.CreateBox(name, { size: 1 }, owner) },
    material, receiveShadows: true, renderingGroupId: 0 }, "shape");
  await renderer.prepare();
  expect(renderer.render(false).rendered).toBe(true);
  const root = new TransformNode("probe actor", scene), probes = sceneReflectionProbes(scene);
  probes.upsert("actor", root, reflectionProbeBindings([{ id: "probe", classId: REFLECTION_PROBE_CLASS_ID, properties: { size: [10, 10, 10], resolution: 64 } }]));
  /** Capturing needs a GPU: what its publishing sets. */
  const publish = () => {
    const internals = probes as unknown as { probes: Map<string, Array<{ published: boolean; failed: boolean }>>; republish(): void };
    const view = new CubeTexture("", engine);
    view._texture = Object.assign(engine.createTexture("cube", false, false, null), { isCube: true, _sphericalPolynomial: new SphericalPolynomial() });
    view.boundingBoxSize = Vector3.One();
    const target = { capture: null, filtered: { release: () => {} }, view, sceneUbos: [] };
    Object.assign(internals.probes.get("actor")![0]!, { published: true, failed: true, target });
    internals.republish();
  };
  return { ...made, shape, root, publish };
}

it("shows the frame in which batched shapes change the Reflection Probe they reflect", async () => {
  const { renderer, shape, root, publish } = await probedShape();
  const shared = shape.sourceMesh, groups: boolean[] = [];
  publish();
  for (const x of [0, 0, 50, 50, 0, 0]) {
    shape.position.x = x;
    shape.computeWorldMatrix(true);
    expect(renderer.render(false).rendered).toBe(true);
    groups.push(shape.sourceMesh !== shared);
  }
  expect(groups).toEqual([true, true, false, false, true, true]);
  // The probe's own move, as on a vehicle.
  for (const x of [50, 0]) {
    root.position.x = x;
    root.computeWorldMatrix(true);
    expect(renderer.render(false).rendered).toBe(true);
    expect(shape.sourceMesh !== shared).toBe(x === 0);
  }
  renderer.dispose();
});

it("keeps the picture while the batch that reflects a new Reflection Probe compiles its shader", async () => {
  const { scene, engine, renderer, shape, publish } = await probedShape(true);
  setSceneBindsPreviousEffects(scene);
  expect(renderer.render(false).rendered).toBe(true);
  // From here on the driver is still at every new program.
  let linked = false, asked = 0;
  const shared = shape.sourceMesh, old = shared.subMeshes[0]!._drawWrappers.find((wrapper) => wrapper?.effect)!.effect!, held = old._refCount;
  const known = new Set(Object.values((engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects)), create = engine.createEffect.bind(engine);
  vi.spyOn(engine, "createEffect").mockImplementation((...args: Parameters<typeof create>) => {
    const effect = create(...args);
    if (effect === old) asked++;
    if (known.has(effect)) return effect;
    known.add(effect);
    const ready = effect.isReady.bind(effect);
    effect.isReady = () => linked && ready();
    return effect;
  });
  publish();
  const shown = Array.from({ length: 5 }, () => renderer.render(false).rendered);
  expect(shown).toEqual([true, true, true, true, true]);
  linked = true;
  for (let frame = 0; frame < 4; frame++) expect(renderer.render(false).rendered).toBe(true);
  expect(shape.sourceMesh).not.toBe(shared);
  // The new batch let go of the old shader: none of its passes draws with it, and what Babylon counts for each request is left.
  expect(shape.sourceMesh.subMeshes[0]!._drawWrappers.some((wrapper) => wrapper?.effect === old)).toBe(false);
  expect(old._refCount).toBe(held + asked);
  renderer.dispose();
});

it("asks a batch's borrowed shaders each frame without allocating while one of its passes does not draw", async () => {
  const { scene, renderer, shape, publish } = await probedShape(true);
  setSceneBindsPreviousEffects(scene);
  expect(renderer.render(false).rendered).toBe(true);
  // A Mirror drew the old batch once, and is out of view from then on.
  const shared = shape.sourceMesh, part = shared.subMeshes[0]!, drawn = part._drawWrappers.find((wrapper) => wrapper?.effect)!;
  const mirror = scene.getEngine().createRenderPassId("mirror");
  part._getDrawWrapper(mirror, true)!.setEffect(drawn.effect, drawn.defines);
  const before = scene.onAfterRenderObservable.observers.length;
  publish();
  for (let frame = 0; frame < 8; frame++) expect(renderer.render(false).rendered).toBe(true);
  expect(shape.sourceMesh).not.toBe(shared);
  const after = scene.onAfterRenderObservable.observers.slice(before);
  expect(shape.sourceMesh.subMeshes[0]!._drawWrappers[mirror]!.effect).toBe(drawn.effect);
  expect(after).toHaveLength(1);
  const state = { mask: -1 } as unknown as EventState;
  expect(allocatedBytesPerCall(() => { after[0]!.callback(scene, state); })).toBeLessThan(4);
  renderer.dispose();
});

it("is settled only while no preparation is running", async () => {
  const { renderer } = host();
  expect(renderer.settled).toBe(true);
  const preparing = renderer.prepare();
  expect(renderer.settled).toBe(false);
  await preparing;
  expect(renderer.settled).toBe(true);
  renderer.dispose();
});

it("draws unvalidated frames without acknowledging them and re-probes a scene change once", async () => {
  const { scene, renderer } = host();
  MeshBuilder.CreateBox("box", {}, scene);
  await renderer.prepare();
  const frame = vi.fn();
  scene.onAfterRenderObservable.add(frame);
  expect(renderer.render(false)).toEqual({ path: "frameGraph", drewOutput: true, rendered: true, readyForPresentation: false });
  expect(frame).toHaveBeenCalledTimes(1);
  const checks = renderer.strictReadinessChecks;
  MeshBuilder.CreateBox("added", {}, scene);
  expect(renderer.render(false)).toEqual({ path: "frameGraph", drewOutput: true, rendered: true, readyForPresentation: false });
  expect(renderer.render()).toEqual({ path: "frameGraph", drewOutput: true, rendered: true, readyForPresentation: true });
  expect(frame).toHaveBeenCalledTimes(3);
  expect(renderer.strictReadinessChecks).toBe(checks + 1);
  renderer.dispose();
});

it("probes once in the frame a mesh joins a Scene that casts shadows", async () => {
  const { scene, engine, renderer } = host();
  Object.assign(engine.getCaps(), { maxTextureSize: 4096, textureHalfFloatRender: true, textureHalfFloatLinearFiltering: true });
  engine._features.supportCSM = true;
  const sun = new DirectionalLight("sun", new Vector3(0, -1, 1), scene);
  const controller = sceneShadowController(scene);
  controller.register(sun, true);
  setSceneRenderSettings(scene, { shadows: normalizeShadowSettings({ profile: "medium", cascades: 1 }) });
  MeshBuilder.CreateBox("box", {}, scene);
  await renderer.prepare();
  await vi.waitFor(() => { expect(renderer.render(false)).toMatchObject({ rendered: true }); });
  expect(renderer.render(false)).toMatchObject({ rendered: true });
  const checks = renderer.strictReadinessChecks;
  // The shadow controller learns of the mesh at the frame's admission, which stales readiness for its casters.
  const added = MeshBuilder.CreateBox("added", {}, scene);
  expect(renderer.render(false)).toMatchObject({ rendered: true });
  expect(controller.generator(sun)?.getShadowMap()?.renderList).toContain(added);
  expect(renderer.strictReadinessChecks).toBe(checks + 1);
  expect(renderer.render(false)).toMatchObject({ rendered: true });
  expect(renderer.strictReadinessChecks).toBe(checks + 1);
  renderer.dispose();
});

it.each(["isReady", "render"] as const)("probes a Scene that is not ready once for each %s", async (probe) => {
  const { scene, renderer } = host();
  MeshBuilder.CreateBox("box", {}, scene);
  await renderer.prepare();
  expect(renderer.render(false)).toMatchObject({ rendered: true });
  let ready = false;
  const asked = vi.fn(() => ready);
  scene.addIsReadyCheck({ isReady: asked });
  const ask = () => probe === "isReady" ? renderer.isReady() : renderer.render(false).rendered;
  for (let frame = 1; frame <= 3; frame += 1) {
    const checks = renderer.strictReadinessChecks;
    asked.mockClear();
    expect(ask()).toBe(false);
    expect(renderer.strictReadinessChecks).toBe(checks + 1);
    expect(asked).toHaveBeenCalledOnce();
  }
  ready = true;
  const checks = renderer.strictReadinessChecks;
  expect(ask()).toBe(true);
  expect(renderer.strictReadinessChecks).toBe(checks + 1);
  expect(ask()).toBe(true);
  expect(renderer.strictReadinessChecks).toBe(checks + 1);
  renderer.dispose();
});

it.each(["isReady", "render"] as const)("applies a new shadow profile while %s is waiting for shaders", async (probe) => {
  const { scene, engine, renderer } = host();
  Object.assign(engine.getCaps(), { maxTextureSize: 4096, textureHalfFloatRender: true, textureHalfFloatLinearFiltering: true });
  // The sun's atlas map is cascaded, as every WebGL2 Engine supports.
  engine._features.supportCSM = true;
  const sun = new DirectionalLight("sun", new Vector3(0, -1, 1), scene);
  const controller = sceneShadowController(scene);
  controller.register(sun, true);
  setSceneRenderSettings(scene, { shadows: normalizeShadowSettings({ profile: "medium", cascades: 1 }) });
  controller.sync();
  expect(controller.generator(sun)?.getShadowMap()?.getSize().width).toBe(2048);
  await renderer.prepare();
  let shadersReady = false;
  scene.addIsReadyCheck({ isReady: () => shadersReady });
  markSceneReadinessDirty(scene);
  setSceneRenderSettings(scene, { shadows: normalizeShadowSettings({ profile: "ultra", cascades: 1 }) });
  if (probe === "isReady") expect(renderer.isReady()).toBe(false);
  else expect(renderer.render()).toMatchObject({ rendered: false, readyForPresentation: false });
  expect(controller.generator(sun)?.getShadowMap()?.getSize().width).toBe(4096);
  shadersReady = true;
  await renderer.prepare();
  expect(renderer.isReady()).toBe(true);
  renderer.dispose();
});

it("holds frames when light admission invalidates its cached shader readiness", async () => {
  const { scene, renderer } = host();
  const quality = normalizeRenderingQuality({ lighting: { localLightMode: "manual", maxLocalLights: 1 } });
  updateSceneRenderingSettings(scene, { quality });
  const first = new PointLight("first", new Vector3(0, 0, -3), scene);
  const second = new PointLight("second", new Vector3(100, 0, -3), scene);
  let secondReady = false;
  scene.addIsReadyCheck({ isReady: () => !second.isEnabled() || secondReady });
  await renderer.prepare();
  expect(renderer.render()).toMatchObject({ path: "frameGraph", rendered: true });
  const draws = vi.fn();
  scene.onAfterRenderObservable.add(draws);
  first.position.x = 100;
  second.position.x = 0;
  expect(renderer.render()).toMatchObject({ rendered: false, readyForPresentation: false });
  expect(second.isEnabled()).toBe(true);
  expect(draws).not.toHaveBeenCalled();
  secondReady = true;
  await renderer.prepare();
  expect(draws).not.toHaveBeenCalled();
  expect(renderer.render()).toMatchObject({ rendered: true });
  expect(draws).toHaveBeenCalledOnce();
  renderer.dispose();
});

it("holds a frame invalidated before its graph draws, and keeps one invalidated after, probing again next frame", async () => {
  const { scene, renderer } = host();
  const path = "frameGraph";
  await renderer.prepare();
  let ready = true;
  scene.addIsReadyCheck({ isReady: () => ready });
  expect(renderer.render()).toMatchObject({ path, rendered: true });
  scene.onBeforeRenderObservable.addOnce(() => { ready = false; markSceneReadinessDirty(scene); });
  expect(renderer.render()).toMatchObject({ rendered: false, readyForPresentation: false });
  expect(renderer.render()).toMatchObject({ rendered: false, readyForPresentation: false });
  ready = true;
  expect(renderer.render()).toMatchObject({ path, rendered: true, readyForPresentation: true });
  // A visual added before the draw: Babylon announces it only after the frame, so its count alone holds the frame.
  scene.onBeforeRenderObservable.addOnce(() => { MeshBuilder.CreateBox("added before the draw", {}, scene); });
  expect(renderer.render()).toMatchObject({ rendered: false });
  expect(renderer.render()).toMatchObject({ path, rendered: true });
  // A mesh nothing draws (an actor's root, a spawned effect's place) has nothing to get ready: the frame stays drawn.
  scene.onBeforeRenderObservable.addOnce(() => { new Mesh("drawn by nothing", scene); });
  expect(renderer.render()).toMatchObject({ path, rendered: true, readyForPresentation: true });
  // After the graph has drawn (a Spawn Emitter's spawned Emitter, a drained one's disposal), a change cannot alter the
  // image: the frame stays drawn, though not presentable, and the next frame probes again before it draws.
  scene.onAfterRenderObservable.addOnce(() => {
    new Mesh("added after the draw", scene);
    ready = false;
    markSceneReadinessDirty(scene);
  });
  expect(renderer.render()).toMatchObject({ path, rendered: true, readyForPresentation: false });
  expect(renderer.render()).toMatchObject({ rendered: false, reason: "Scene is not ready to render." });
  ready = true;
  expect(renderer.render()).toMatchObject({ path, rendered: true, readyForPresentation: true });
  renderer.dispose();
});

it("attaches an inactive outline view without allocating or replacing the admitted graph and prevents cross-view reuse", async () => {
  const { scene, engine, renderer } = host();
  await renderer.prepare();
  const objectRenderer = graphRenderers(scene)[0];
  const reservations = managedRenderReservations(engine);
  const view = SharedOutlineOwner.forScene(scene).createView("editor");
  const detach = renderer.attachSharedOutline(view);
  const sibling = new SceneRenderCoordinator(scene);
  expect(() => sibling.attachSharedOutline(view)).toThrow("already attached");
  expect(renderer.render()).toMatchObject({ path: "frameGraph", readyForPresentation: true });
  expect(graphRenderers(scene)[0]).toBe(objectRenderer);
  expect(renderer.taskNames().some((name) => name.includes("Shared outlines"))).toBe(false);
  expect(managedRenderReservations(engine)).toEqual(reservations);
  detach();
  expect(renderer.render()).toMatchObject({ path: "frameGraph", readyForPresentation: true });
  expect(graphRenderers(scene)[0]).toBe(objectRenderer);
  const detachSibling = sibling.attachSharedOutline(view);
  detachSibling();
  const foreign = new Scene(engine);
  expect(() => renderer.attachSharedOutline(SharedOutlineOwner.forScene(foreign).createView("foreign"))).toThrow("another Scene");
  sibling.dispose();
  renderer.dispose();
  view.dispose();
  foreign.dispose();
});

describe("a resized view with outlines", () => {
  // A size change replaces a graph with outlines. Released before its replacement asked for them, the outline masks'
  // reference-counted Material variants were disposed and built again, holding the view's last image, scaled to its new
  // box, for seconds; the replacement must take back the variants and Effects the replaced graph held.
  async function outlinedView() {
    const { options, engine, scene, renderer } = host();
    const lowered = lowerMaterialDocument(createDefaultMaterialDocument());
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const source = compileMaterialPlan(lowered.plan, { scene, name: "authored" });
    if (!source.ok) throw new Error(JSON.stringify(source.diagnostics));
    expect(await source.ready).toEqual([]);
    const box = MeshBuilder.CreateBox("outlined", {}, scene);
    box.material = source.material;
    const view = SharedOutlineOwner.forScene(scene).createView("editor");
    setOutlineContribution(view, "selection", {
      kind: "selection", targets: [{ key: "actor", meshes: [box] }], color: [1, 0, 0], width: 1, throughMeshes: true,
    });
    const detach = renderer.attachSharedOutline(view);
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ path: "frameGraph", rendered: true });
    expect(renderer.taskNames()).toContain("Shared outlines");
    const effects = (engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects;
    const resize = async (width: number, height: number) => {
      options.renderWidth = width;
      options.renderHeight = height;
      // The resized view's next frame cannot draw: it asks for a replacement graph, which the owner then prepares.
      expect(renderer.render()).toMatchObject({ rendered: false });
      await renderer.prepare();
      expect(renderer.render()).toMatchObject({ path: "frameGraph", rendered: true });
    };
    const close = () => { detach(); renderer.dispose(); view.dispose(); };
    return { options, engine, scene, renderer, effects, resize, close };
  }

  it("rebuilds for its new size without building its outline mask variants or any Effect again", async () => {
    const { scene, effects, resize, close } = await outlinedView();
    const added: string[] = [];
    const removed: string[] = [];
    scene.onNewMaterialAddedObservable.add((material) => added.push(material.name));
    scene.onMaterialRemovedObservable.add((material) => removed.push(material.name));
    const before = new Set(Object.values(effects));
    await resize(96, 72);
    expect([added, removed]).toEqual([[], []]);
    // Every Effect the resized graph draws with came from the cache; none the replaced graph held was released.
    expect(Object.values(effects).filter((effect) => !before.has(effect))).toEqual([]);
    expect([...before].filter((effect) => effect.isDisposed)).toEqual([]);
    close();
  });

  it("keeps them through a replacement superseded before it prepared, as each size of a splitter drag is", async () => {
    const { options, scene, effects, close, renderer } = await outlinedView();
    const graph = (renderer as unknown as { graph: ForwardSceneFrameGraph }).graph;
    const camera = scene.activeCamera!;
    const added: string[] = [];
    scene.onNewMaterialAddedObservable.add((material) => added.push(material.name));
    const before = new Set(Object.values(effects));
    options.renderWidth = 96; options.renderHeight = 72;
    let superseded = false;
    const first = graph.prepare(camera, () => { if (superseded) throw new Error("superseded by the next size"); });
    superseded = true;
    await expect(first).rejects.toThrow("superseded");
    options.renderWidth = 112; options.renderHeight = 84;
    await graph.prepare(camera);
    expect(added).toEqual([]);
    expect(Object.values(effects).filter((effect) => !before.has(effect))).toEqual([]);
    close();
  });

  it("holds nothing while paused for Play in the middle of a superseded drag, then resumes and presents at its new size", async () => {
    const { options, engine, scene, effects, close, renderer } = await outlinedView();
    const graph = (renderer as unknown as { graph: ForwardSceneFrameGraph }).graph;
    const camera = scene.activeCamera!;
    const live = () => ({
      materials: scene.materials.length,
      effects: Object.values(effects).filter((effect) => !effect.isDisposed).length,
      reservations: managedRenderReservations(engine).reservedBytes,
    });
    // What a view paused with nothing in flight holds; its resumed graph is the one to compare against below.
    // Release finishes asynchronously: read once the counts stop changing.
    const settled = async () => {
      let last = JSON.stringify(live());
      await vi.waitFor(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        const next = JSON.stringify(live());
        const stable = next === last;
        last = next;
        expect(stable).toBe(true);
      }, { timeout: 2000 });
      return live();
    };
    renderer.releaseResources();
    const paused = await settled();
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true });
    // A drag: the replacement for its first size is superseded before it prepares, so it hands its retain on.
    options.renderWidth = 96; options.renderHeight = 72;
    let superseded = false;
    const first = graph.prepare(camera, () => { if (superseded) throw new Error("superseded by the next size"); });
    superseded = true;
    await expect(first).rejects.toThrow("superseded");
    // Play opens and pauses the view before the next size prepares.
    renderer.releaseResources();
    await vi.waitFor(() => expect(live()).toEqual(paused), { timeout: 2000 });
    // Play stops: the view prepares again at its current size and presents.
    options.renderWidth = 112; options.renderHeight = 84;
    expect(renderer.render()).toMatchObject({ rendered: false });
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ path: "frameGraph", rendered: true, readyForPresentation: true });
    expect(renderer.taskNames()).toContain("Shared outlines");
    expect(engine.getRenderWidth(true)).toBe(112);
    close();
  });

  it("returns its live Materials, Effects, textures and render reservations to their baseline after repeated resizes", async () => {
    const { engine, scene, effects, resize, close } = await outlinedView();
    const live = () => ({
      materials: scene.materials.length,
      effects: Object.values(effects).filter((effect) => !effect.isDisposed).length,
      textures: engine.getLoadedTexturesCache().filter((texture) => texture._references > 0).length,
      reservations: managedRenderReservations(engine),
    });
    const baseline = live();
    for (let round = 0; round < 3; round += 1) {
      await resize(96, 72);
      await resize(80, 64);
    }
    await vi.waitFor(() => expect(live()).toEqual(baseline), { timeout: 2000 });
    close();
  });
});

it("composes a multisampled WebGL2 view's outlines onto the backbuffer after its single blit, with no resolve or output copy", async () => {
  const { engine, scene, renderer } = host();
  engine.getCaps().maxMSAASamples = 4;
  vi.spyOn(engine, "webGLVersion", "get").mockReturnValue(2);
  allowSceneScreenShadows(scene, () => false);
  requestSceneAntiAliasingMode(scene, "msaa4");
  updateSceneRenderingSettings(scene, {});
  const box = MeshBuilder.CreateBox("outlined", {}, scene);
  const view = SharedOutlineOwner.forScene(scene).createView("editor");
  setOutlineContribution(view, "selection", {
    kind: "selection", targets: [{ key: "actor", meshes: [box] }], color: [1, 0, 0], width: 1, throughMeshes: true,
  });
  const detach = renderer.attachSharedOutline(view);
  await renderer.prepare();
  expect(renderer.render()).toMatchObject({ path: "frameGraph", rendered: true });
  // The outline only blends onto its target: it follows the blit that presents the multisampled colour.
  const tasks = renderer.taskNames();
  expect(tasks.slice(tasks.indexOf("Multisample present"))).toEqual(["Multisample present", "Shared outlines"]);
  expect(tasks).not.toContain("Multisample output");
  const graph = (renderer as unknown as { graph: { objects: FrameGraphObjectRendererTask; outlineTask: { targetTexture: unknown } } }).graph;
  expect(graph.objects.resolveMSAAColors).toBe(false);
  expect(graph.outlineTask.targetTexture).toBe(backbufferColorTextureHandle);
  detach();
  renderer.dispose();
  view.dispose();
});

// The outlines land on the image before antialiasing. A chain's Display Color pass composites their stroke itself, after
// their masks; without one they blend in place onto that image. With no FXAA or FSR after them that image is the view's
// output itself: drawn there by the chain's last own stage, or by the objects without a chain.
it.each([
  ["no effects", "off", {}, ["Forward objects", "Shared outlines"]],
  ["Display Color", "off", { vignette: { enabled: true, weight: 2, color: [0, 0, 0] } }, ["Shared outlines", "Scene Effects Display Color"]],
  ["Display Color over a multisampled scene", "msaa4", { vignette: { enabled: true, weight: 2, color: [0, 0, 0] } },
    ["Shared outlines", "Scene Effects Display Color"]],
  ["bloom alone", "off", { bloom: { enabled: true, threshold: 0.8, weight: 0.2, kernel: 16, scale: 0.5 } },
    ["Scene Effects Bloom", "Shared outlines", "Scene Effects Bloom Merge"]],
  ["Display Color and FXAA", "fxaa", { colorPipeline: { mode: "sceneLinear" } },
    ["Shared outlines", "Scene Effects Display Color", "Scene Effects FXAA"]],
] as Array<[string, AntiAliasingMode, Partial<RenderEffectsSettings>, string[]]>)(
  "places the outlines of a view with %s (%s) on its output unless antialiasing follows them, with no output copy",
  async (_, antiAliasing, effects, tail) => {
    const { engine, scene, renderer } = host();
    Object.assign(engine.getCaps(), { maxMSAASamples: 4 });
    vi.spyOn(engine, "webGLVersion", "get").mockReturnValue(2);
    allowSceneScreenShadows(scene, () => false);
    requestSceneAntiAliasingMode(scene, antiAliasing);
    updateSceneRenderingSettings(scene, { mode: "pbr", effects: { ...DEFAULT_RENDER_EFFECTS, ...effects } });
    const box = MeshBuilder.CreateBox("outlined", {}, scene);
    const view = SharedOutlineOwner.forScene(scene).createView("play");
    setOutlineContribution(view, "component", { kind: "component", targets: [{ key: "actor", meshes: [box] }], color: [1, 0, 0], width: 1 });
    const detach = renderer.attachSharedOutline(view);
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ path: "frameGraph", rendered: true });
    const tasks = renderer.taskNames();
    expect(tasks.slice(-tail.length)).toEqual(tail);
    expect(tasks).not.toContain("Scene post-process output");
    expect(tasks).not.toContain("Multisample output");
    const graph = (renderer as unknown as { graph: {
      graph: FrameGraph; outlineTask: { targetTexture: FrameGraphTextureHandle; externalCompose: boolean; passes: { name: string }[] };
    } }).graph;
    const textures = graph.graph.textureManager;
    // The pass after the outlines' masks composites their stroke: every case but the one without a chain.
    const fused = tail.at(-1) !== "Shared outlines";
    const composite = fused ? graph.graph.tasks.find((task) => task.name === tail[tail.indexOf("Shared outlines") + 1]) as FrameGraphPostProcessTask : undefined;
    expect(graph.outlineTask.externalCompose).toBe(fused);
    // The image the stroke lands on: before FXAA the display image FXAA reads; otherwise the output.
    const fxaa = tail.at(-1) === "Scene Effects FXAA";
    expect(textures.isBackbufferColor(composite?.outputTexture ?? graph.outlineTask.targetTexture)).toBe(!fxaa);
    // The strict mask and its blocks, and the outlines' own composition only without a Display Color pass.
    expect(graph.outlineTask.passes.some((pass) => pass.name === "Shared outlines Compose")).toBe(!fused);
    expect(renderer.sharedOutlineDiagnostics().drawingPassCount).toBe(fused ? 2 : 3);
    detach();
    renderer.dispose();
    view.dispose();
  },
);

// A game's world view (`seedsFromSceneDepth`) starts its strict outline mask from the scene's depth wherever that is
// a texture: the view's own multisampled pair's (resolved by sample) or a settings chain's. The backbuffer's cannot be read.
it.each([
  ["msaa4", true, true, true],
  ["fxaa", true, true, false],
  ["off", true, false, false],
  ["msaa4", false, false, false],
] as const)("with %s and the option %s, seeds the strict outline mask from the scene's depth: %s", async (antiAliasing, option, seeded, resolvesDepth) => {
  const options = new NullEngineOptions();
  options.renderWidth = 80; options.renderHeight = 64;
  const engine = adaptNullEngineFrameGraph(new NullEngine(options));
  engines.push(engine);
  Object.assign(engine.getCaps(), { maxMSAASamples: 4 });
  vi.spyOn(engine, "webGLVersion", "get").mockReturnValue(2);
  const scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -4), scene);
  const renderer = new SceneRenderCoordinator(scene, { seedsFromSceneDepth: option });
  allowSceneScreenShadows(scene, () => false);
  requestSceneAntiAliasingMode(scene, antiAliasing);
  updateSceneRenderingSettings(scene, {});
  const box = MeshBuilder.CreateBox("outlined", {}, scene);
  const view = SharedOutlineOwner.forScene(scene).createView("play");
  setOutlineContribution(view, "component", { kind: "component", targets: [{ key: "actor", meshes: [box] }], color: [1, 0, 0], width: 1 });
  const detach = renderer.attachSharedOutline(view);
  await renderer.prepare();
  expect(renderer.render()).toMatchObject({ path: "frameGraph", rendered: true });
  // The compose, the strict mask and its blocks; the mask's pass draws the depth copy where it is seeded.
  expect(renderer.sharedOutlineDiagnostics()).toEqual({ drawingPassCount: 3, depthCopies: seeded ? 1 : 0 });
  const graph = (renderer as unknown as { graph: { objects: FrameGraphObjectRendererTask } }).graph;
  expect(graph.objects.resolveMSAADepth).toBe(resolvesDepth);
  detach();
  renderer.dispose();
  view.dispose();
});

it("rejects an outlined view on a scene the graph cannot draw without drawing it", async () => {
  const { scene, renderer } = host();
  const box = MeshBuilder.CreateBox("outlined", {}, scene);
  const view = SharedOutlineOwner.forScene(scene).createView("editor");
  setOutlineContribution(view, "selection", {
    kind: "selection", targets: [{ key: "actor", meshes: [box] }],
    color: [1, 0, 0], width: 1, throughMeshes: true,
  });
  const detach = renderer.attachSharedOutline(view);
  const nativeDraw = vi.fn();
  scene.customRenderFunction = nativeDraw;
  await expect(renderer.prepare()).rejects.toThrow("render owner");
  expect(renderer.render()).toMatchObject({ rendered: false, readyForPresentation: false });
  expect(nativeDraw).not.toHaveBeenCalled();
  detach();
  renderer.dispose();
  view.dispose();
});

describe("selection outline changes", () => {
  function outlinedScene(strictOutline = true) {
    const setup = host();
    const { scene, renderer } = setup;
    const meshes = ["a", "b", "c"].map((name, index) => {
      const mesh = MeshBuilder.CreateBox(name, {}, scene);
      mesh.position.x = index - 1;
      return mesh;
    });
    const instance = MeshBuilder.CreateBox("source", {}, scene).createInstance("instance");
    const outlines = new SceneOutlineHost(scene, renderer, () => {});
    // "c" carries an authored outline, so the strict occluder group is active too.
    const ink = strictOutline
      ? outlineBindings("c", [{ id: "ink", classId: "OutlineComponent", properties: { color: [1, 0, 0], width: 2 } }]) : [];
    outlines.replaceActors([...meshes, instance].map((mesh) => ({ id: mesh.name, meshes: [mesh], bindings: mesh.name === "c" ? ink : [] })));
    return { ...setup, outlines };
  }

  it("holds frames for the newly selected meshes alone, without a scene probe or graph rebuild", async () => {
    const { renderer, outlines } = outlinedScene();
    outlines.setSelection(["a"]);
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(renderer.taskNames()).toContain("Shared outlines");
    const { graphBuilds } = renderer.diagnostics();
    const strict = renderer.strictReadinessChecks;
    const outline = renderer.diagnostics().outlineReadinessChecks;
    // The new selection's mask program is still compiling: no frame may present before it is ready.
    let compiled = false;
    const isReady = Effect.prototype.isReady;
    vi.spyOn(Effect.prototype, "isReady").mockImplementation(function (this: Effect) {
      return (this.name === "hapticSharedOutlineMask" ? compiled : true) && isReady.call(this);
    });
    outlines.setSelection(["b"]);
    for (let frame = 0; frame < 3; frame += 1)
      expect(renderer.render()).toMatchObject({ rendered: false, readyForPresentation: false });
    compiled = true;
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(renderer.strictReadinessChecks).toBe(strict);
    expect(renderer.diagnostics().graphBuilds).toBe(graphBuilds);
    expect(renderer.diagnostics().outlineReadinessChecks).toBeGreaterThan(outline);
    // Admitted again: steady frames add no probe of any kind.
    const settled = renderer.diagnostics().outlineReadinessChecks;
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(renderer.diagnostics().outlineReadinessChecks).toBe(settled);
    expect(renderer.strictReadinessChecks).toBe(strict);
    renderer.dispose();
  });

  it("neither rebuilds the graph nor probes the Scene as a selection comes and goes in a view that keeps its targets", async () => {
    const { renderer, outlines } = outlinedScene(false);
    outlines.keepSelectionTargets(() => true);
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(renderer.sharedOutlineDiagnostics()).toEqual({ drawingPassCount: 0, depthCopies: 0 });
    const { graphBuilds } = renderer.diagnostics();
    // The instance's source takes its identity stream with its first selection, which the Scene's own draw follows once.
    outlines.setSelection(["instance"]);
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    const strict = renderer.strictReadinessChecks;
    for (const selected of [[], ["a"], [], ["instance"], []]) {
      outlines.setSelection(selected);
      expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
      expect(renderer.sharedOutlineDiagnostics().drawingPassCount, `selected ${selected.join()}`).toBe(selected.length ? 3 : 0);
    }
    expect(renderer.diagnostics().graphBuilds).toBe(graphBuilds);
    expect(renderer.strictReadinessChecks).toBe(strict);
    // Show Outlines off: the view gives the targets back.
    outlines.keepSelectionTargets(null);
    expect(renderer.render()).toMatchObject({ rendered: false });
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(renderer.taskNames()).not.toContain("Shared outlines");
    renderer.dispose();
  });

  it.each<[string, number, number, Parameters<typeof updateSceneRenderingSettings>[1]]>([
    ["a plain view", 1, 80 * 64, {}],
    ["a view with post-processing", 1, 80 * 64, { effects: { ...DEFAULT_RENDER_EFFECTS, vignette: { enabled: true, weight: 2, color: [0, 0, 0] } } }],
    ["a view at a lower output scale", 0.5, 40 * 32, {}],
    ["an upscaled view", 1, 40 * 32, { effects: { ...DEFAULT_RENDER_EFFECTS, upscaling: { ...DEFAULT_RENDER_EFFECTS.upscaling, enabled: true, renderScale: 0.5 } } }],
    ["Pixel Art", 1, 80 * 64, { pixelArt: normalizePixelArtSettings({ enabled: true, height: 32 }) }],
  ])("says what the selection's targets of %s take, whether it keeps them or not", async (_, scale, pixels, settings) => {
    const { scene, renderer, outlines } = outlinedScene(false);
    allowSceneScreenShadows(scene, () => false);
    updateSceneRenderingSettings(scene, { mode: "pbr", ...settings });
    setSceneOutputScale(scene, scale);
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true });
    const bytes = renderer.selectionTargetBytes(), create = vi.spyOn(FrameGraphTextureManager.prototype, "createRenderTargetTexture");
    outlines.keepSelectionTargets(() => true);
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true });
    // An RGBA8 identity, a 32 bit depth and the RGBA8 blocks.
    const targets = create.mock.calls.filter(([name]) => /outlines.* (Identity|Depth|Tiles)$/.test(name)).map(([, { size }]) => size as { width: number; height: number });
    expect(targets).toHaveLength(3);
    expect(bytes).toBe(targets.reduce((sum, { width, height }) => sum + width * height * 4, 0));
    expect(bytes).toBeGreaterThan(pixels * 8);
    expect(bytes).toBeLessThan(pixels * 8.1);
    expect(renderer.selectionTargetBytes()).toBe(bytes);
    renderer.dispose();
  });

  it("opens a view that keeps its selection's targets without the stroke's programs, which a rehearsal or a selection asks for", async () => {
    const compiled = async (prepare: (outlines: SceneOutlineHost) => void) => {
      const { engine, scene, renderer, outlines } = outlinedScene(false);
      updateSceneRenderingSettings(scene, { mode: "pbr", effects: { ...DEFAULT_RENDER_EFFECTS, vignette: { enabled: true, weight: 2, color: [0, 0, 0] } } });
      const programs: Array<{ name: string; effect: Effect }> = [];
      const createEffect = engine.createEffect.bind(engine);
      vi.spyOn(engine, "createEffect").mockImplementation((...args: Parameters<typeof engine.createEffect>) => {
        const effect = createEffect(...args), { fragment } = args[0] as { fragment?: string };
        const name = fragment === SHARED_OUTLINE_TILES_SHADER ? "tiles" : fragment !== DISPLAY_COLOR_SHADER ? null
          : effect.defines.includes("#define OUTLINE\n") ? "stroke" : "plain";
        if (name && !programs.some((program) => program.effect === effect)) programs.push({ name, effect });
        return effect;
      });
      const names = () => programs.map((program) => program.name).sort();
      outlines.keepSelectionTargets(() => true);
      await renderer.prepare();
      expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
      expect(names()).toEqual(["plain"]);
      const { graphBuilds } = renderer.diagnostics();
      prepare(outlines);
      return { renderer, outlines, programs, names, graphBuilds };
    };
    const rehearsed = await compiled((outlines) => outlines.view.rehearsePasses("draw"));
    // The frames go on with the plain program while the others compile, then draw them once with nothing to show.
    const stroke = () => rehearsed.programs.find((program) => program.name === "stroke")!.effect;
    let ready = false;
    const isReady = Effect.prototype.isReady;
    const compiling = vi.spyOn(Effect.prototype, "isReady").mockImplementation(function (this: Effect) {
      return (ready || !rehearsed.programs.some((program) => program.name === "stroke" && program.effect === this)) && isReady.call(this);
    });
    for (let frame = 0; frame < 3; frame += 1)
      expect(rehearsed.renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(rehearsed.names()).toEqual(["plain", "stroke", "tiles"]);
    expect(rehearsed.outlines.view.rehearsalAsked).toBe(true);
    const bound = vi.spyOn(stroke(), "setFloat3");
    ready = true;
    await vi.waitFor(() => {
      expect(rehearsed.renderer.render()).toMatchObject({ rendered: true });
      expect(rehearsed.outlines.view.rehearsalAsked).toBe(false);
    });
    expect(bound).toHaveBeenCalledWith("activeGroups", 0, 0, 0);
    // Once: the frames after draw the plain program again.
    bound.mockClear();
    expect(rehearsed.renderer.render()).toMatchObject({ rendered: true });
    expect(bound).not.toHaveBeenCalled();
    rehearsed.outlines.setSelection(["a"]);
    expect(rehearsed.renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(bound).toHaveBeenCalledWith("activeGroups", 0, 0, 1);
    expect(rehearsed.renderer.diagnostics().graphBuilds).toBe(rehearsed.graphBuilds);
    expect(rehearsed.programs).toHaveLength(3);
    rehearsed.renderer.dispose();
    await vi.waitFor(() => expect(rehearsed.programs.map(({ effect }) => effect.isDisposed)).toEqual([true, true, true]), { timeout: 2000 });
    compiling.mockRestore();
    // A selection that comes first waits for them, in the graph it finds.
    const selected = await compiled((outlines) => outlines.setSelection(["a"]));
    expect(selected.renderer.render()).toMatchObject({ rendered: false, readyForPresentation: false });
    await selected.renderer.prepare();
    expect(selected.renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(selected.names()).toEqual(["plain", "stroke", "tiles"]);
    expect(selected.renderer.diagnostics().graphBuilds).toBe(selected.graphBuilds);
    selected.renderer.dispose();
  });

  it("probes no mesh for a variant only a selection pass draws with, and every mesh for any other Material", async () => {
    const { scene, renderer } = outlinedScene(false);
    // Babylon announces what joins the Scene on a later task.
    const announced = () => new Promise((resolve) => setTimeout(resolve, 5));
    await announced();
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true });
    const strict = renderer.strictReadinessChecks;
    const variant = makingSelectionVariants(scene, () => new StandardMaterial("variant", scene));
    await announced();
    renderer.render();
    variant.dispose();
    renderer.render();
    expect(renderer.strictReadinessChecks).toBe(strict);
    new StandardMaterial("authored", scene);
    renderer.render();
    expect(renderer.strictReadinessChecks).toBeGreaterThan(strict);
    renderer.dispose();
  });

  it("builds the graph again for the first selection beside an authored outline, and keeps the selection's targets after", async () => {
    const { renderer, outlines } = outlinedScene();
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    // Only the authored outline's group has targets: no selection mask, depth or passes.
    expect(renderer.sharedOutlineDiagnostics()).toEqual({ drawingPassCount: 3, depthCopies: 0 });
    const { graphBuilds } = renderer.diagnostics();
    outlines.setSelection(["a"]);
    expect(renderer.render()).toMatchObject({ rendered: false });
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(renderer.diagnostics().graphBuilds).toBe(graphBuilds + 1);
    expect(renderer.sharedOutlineDiagnostics()).toEqual({ drawingPassCount: 4, depthCopies: 0 });
    // Clearing and selecting again keep the graph: the selection's targets stay until the graph is next built.
    outlines.setSelection([]);
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(renderer.sharedOutlineDiagnostics()).toEqual({ drawingPassCount: 3, depthCopies: 0 });
    outlines.setSelection(["b"]);
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(renderer.diagnostics().graphBuilds).toBe(graphBuilds + 1);
    renderer.dispose();
  });

  it.each(["the view", "an effects key change", "a lost context"] as const)(
    "switches the Display Color pass between its programs with and without the stroke as a selection comes and goes, linking each once, until %s lets them go",
    async (ending) => {
    const { engine, scene, renderer, outlines } = outlinedScene(false);
    updateSceneRenderingSettings(scene, { mode: "pbr", effects: { ...DEFAULT_RENDER_EFFECTS, vignette: { enabled: true, weight: 2, color: [0, 0, 0] } } });
    const programs: Effect[] = [];
    const createEffect = engine.createEffect.bind(engine);
    vi.spyOn(engine, "createEffect").mockImplementation((...args: Parameters<typeof engine.createEffect>) => {
      const effect = createEffect(...args);
      if ((args[0] as { fragment?: string }).fragment === DISPLAY_COLOR_SHADER) programs.push(effect);
      return effect;
    });
    const settle = async () => {
      if (!renderer.render().rendered) await renderer.prepare();
      expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    };
    await settle();
    const names = () => renderer.taskNames().filter((name) => name === "Shared outlines" || name === "Scene Effects Display Color");
    expect(names()).toEqual(["Scene Effects Display Color"]);
    const [plain] = programs;
    const { graphBuilds } = renderer.diagnostics();
    // A selection: its masks, then the pass that composites the stroke, compiled with the outline stage.
    outlines.setSelection(["a"]);
    await settle();
    expect(names()).toEqual(["Shared outlines", "Scene Effects Display Color"]);
    expect(renderer.diagnostics().graphBuilds).toBe(graphBuilds + 1);
    const fused = programs.at(-1)!;
    expect(fused.defines).toContain("#define OUTLINE\n");
    expect(plain!.defines).not.toContain("OUTLINE");
    // Membership alone: no rebuild, no program.
    outlines.setSelection(["b"]);
    await settle();
    expect(renderer.diagnostics().graphBuilds).toBe(graphBuilds + 1);
    // Cleared and selected again: each switch rebuilds the graph and finds its program linked already.
    outlines.setSelection([]);
    await settle();
    expect(names()).toEqual(["Scene Effects Display Color"]);
    outlines.setSelection(["c"]);
    await settle();
    expect(renderer.diagnostics().graphBuilds).toBe(graphBuilds + 3);
    expect(new Set(programs)).toEqual(new Set([plain, fused]));
    expect([plain!.isDisposed, fused.isDisposed]).toEqual([false, false]);
    const cached = () => Object.values((engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects);
    const vignette = (weight: number) => updateSceneRenderingSettings(scene, {
      mode: "pbr", effects: { ...DEFAULT_RENDER_EFFECTS, vignette: { enabled: true, weight, color: [0, 0, 0] } },
    });
    const keptUnder = async (weight: number) => {
      vignette(weight);
      await settle();
      outlines.setSelection([]);
      await settle();
      return programs.at(-1)!;
    };
    switch (ending) {
      case "the view": {
        // Only the kept program holds the plain one now: the view lets it go with it.
        renderer.dispose();
        expect(plain!.isDisposed).toBe(true);
        expect(cached()).not.toContain(plain);
        break;
      }
      case "an effects key change": {
        // Other settings: the plain program's defines change, so the one kept for the earlier key goes as the graph for
        // the new one is built. The stroke program's do not: the replaced graph, kept until its replacement prepared,
        // still held it, so the new key's graph took it back from the cache rather than linking it again.
        const other = await keptUnder(3);
        expect(other).not.toBe(plain);
        expect(plain!.isDisposed).toBe(true);
        expect(cached()).not.toContain(plain);
        expect(new Set(programs)).toEqual(new Set([plain, fused, other]));
        expect(fused.isDisposed).toBe(false);
        // Nothing outlives the view.
        renderer.dispose();
        await vi.waitFor(() => expect([fused.isDisposed, other.isDisposed]).toEqual([true, true]), { timeout: 2000 });
        expect(cached()).not.toContain(fused);
        break;
      }
      case "a lost context": {
        // Deselected: the fused program is kept, held by nothing else. A lost context lets it go, as the Engine's other
        // kept Effects go, rather than have a restore link it again.
        outlines.setSelection([]);
        await settle();
        expect(fused.isDisposed).toBe(false);
        engine.onContextLostObservable.notifyObservers(engine);
        expect(fused.isDisposed).toBe(true);
        renderer.dispose();
        break;
      }
    }
  });

  it("probes the scene again when a selection gives an instance source its identity stream", async () => {
    const { renderer, outlines } = outlinedScene(false);
    outlines.setSelection(["a"]);
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    const strict = renderer.strictReadinessChecks;
    outlines.setSelection(["instance"]);
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    expect(renderer.strictReadinessChecks).toBeGreaterThan(strict);
    renderer.dispose();
  });
});

describe("editor selection guides", () => {
  it("shows, edits and hides light, camera and audio guides without a scene probe or graph rebuild", async () => {
    const { scene, renderer } = host();
    MeshBuilder.CreateBox("world", {}, scene);
    // The editor builds its overlay before content loads, so the guides join the first probe.
    const overlay = new EditorDebugOverlay(scene, { now: () => 0 });
    const document = (range: number) => ({
      ...createDefaultScene(),
      actors: [
        createActor("spot", "Spot", {
          components: [{ id: "light", classId: "LightComponent", properties: { lightKind: "spot", range, outerAngle: 40 } }],
        }),
        createActor("cam", "Camera", {
          components: [{ id: "camera", classId: "CameraComponent", properties: { fieldOfView: 60 } }],
        }),
        createActor("speaker", "Speaker", {
          components: [{ id: "audio", classId: "AudioComponent", properties: { audioAssetGuid: "sound" } }],
        }),
      ],
    });
    const audioLibrary = {
      audio: new Map([["sound", { ...createDefaultAudioPayload(), soundAttenuationGuid: "near" }]]),
      attenuations: new Map([["near", { ...createDefaultSoundAttenuationPayload(), innerRadius: 2, maxRadius: 20 }]]),
    };
    await renderer.prepare();
    expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    const strict = renderer.strictReadinessChecks;
    const { graphBuilds } = renderer.diagnostics();
    // Select a light, drag its range, switch to the camera and an emitter, select all, then clear.
    for (const [range, selectedActorIds] of [[10, ["spot"]], [14, ["spot"]], [14, ["cam"]], [14, ["speaker"]], [14, ["spot", "cam", "speaker"]], [14, []]] as const) {
      overlay.sync({ sceneData: document(range), selectedActorIds, audioLibrary });
      expect(renderer.render()).toMatchObject({ rendered: true, readyForPresentation: true });
    }
    expect(renderer.strictReadinessChecks).toBe(strict);
    expect(renderer.diagnostics().graphBuilds).toBe(graphBuilds);
    overlay.dispose();
    renderer.dispose();
  });
});

it("admits a cold variant in each steady frame, also when no readiness round runs in it", async () => {
  // A re-planned graph's new pass gives a mesh draw wrappers with no previous Effect, so a variant its real draws first
  // ask for there is no swap: no probe marks the view's readiness and no round follows to admit it (water drew nothing
  // after a Water quality change).
  const { engine, scene, renderer } = host(true);
  setSceneBindsPreviousEffects(scene);
  await renderer.prepare();
  expect(renderer.render(false).rendered).toBe(true);
  const pass = engine.createRenderPassId("Forward objects");
  registerFirstDrawPasses(engine, [pass]);
  const variant = withFirstDrawRound(engine, true, () => engine.createEffect(
    { vertexSource: "void main() { gl_Position = vec4(0.0); }", fragmentSource: "void main() { gl_FragColor = vec4(1.0); }" },
    ["position"], [], [], "#define WATER_DETAIL_1",
  ));
  const readyInPass = () => {
    const current = engine.currentRenderPassId;
    engine.currentRenderPassId = pass;
    try { return variant.isReady(); } finally { engine.currentRenderPassId = current; }
  };
  expect(readyInPass()).toBe(false);
  (engine as unknown as { _frameId: number })._frameId += 1;
  expect(renderer.render(false).rendered).toBe(true);
  expect(readyInPass()).toBe(true);
  renderer.dispose();
});

import { existingGpuProbe } from "./gpu-probe-engine";
import { discardsSamples } from "./sample-discard";
import { ktx2HeaderBytes, mockCubeTextureIO } from "./texture-test-fixtures";
import { isRevealPending } from "./reveal-pending";
import { overlayHardCutouts } from "./overlay-paint-order";
import { bitmapGlyphRasterScale } from "./text2d-bitmap";
import { isBatchedSpriteRoot } from "./sprite-batch-handle";
import { isSpriteQuad } from "./sprite-quad";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { GPUParticleSystem } from "@babylonjs/core/Particles/gpuParticleSystem";
import type { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { KhronosTextureContainer2 } from "@babylonjs/core/Misc/khronosTextureContainer2";
import { Material } from "@babylonjs/core/Materials/material";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Color4 } from "@babylonjs/core/Maths/math.color";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { PrecisionDate } from "@babylonjs/core/Misc/precisionDate";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { HapticLightingBlock } from "./haptic-lighting-block";
import { DracoDecoder } from "@babylonjs/core/Meshes/Compression/dracoDecoder";
import { overlayVisualStyle } from "./overlay-visual-style";
import {
  SNAPSHOT_FLAG_OVERLAY,
  SNAPSHOT_FLAG_VISIBLE,
  SNAPSHOT_DIRTY_FLAG_FULL,
  SNAPSHOT_DIRTY_FLAG_TRACKED,
  SeqLockSnapshotPair,
  markSnapshotDirtyRow,
  snapshotFloatCount,
  writeActorSlot,
  type ActorSlot,
  writeSnapshotDirtyMeta,
  writeSnapshotHeader,
  type CommandMessage,
  type GameFrameSource,
} from "@haptic/bridge";
import {
  createActor,
  areaRectLightBindings,
  decalBindings,
  fogVolumeBindings,
  reflectionProbeBindings,
  REFLECTION_PROBE_CLASS_ID,
  outlineBindings,
  createDefaultScene,
  createDefaultRenderTargetCaptureProperties,
  createDefaultWaterDefinition,
  createMeshComponent,
  DEFAULT_RENDER_EFFECTS,
  normalizePixelArtSettings,
  normalizeRenderSettings,
  normalizeWaterBody,
  parseLayerComponentProperties,
  engineCommandBus,
  requestEditorDrop,
  parseCableProperties,
  parseSkyboxProperties,
  parseText2DProperties,
  parseJoystick2DProperties,
  parseUIControl2DProperties,
  type RenderSettings,
  type RenderSettingsPatch,
  resetSessionTrail,
  sessionTrail,
  type SerializedScene,
  setCustomEasingCurves,
} from "@haptic/core";
import { bindEmissiveLight } from "./emissive-light";
import { createDefaultMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import { isRenderingContextLostError } from "./context-lost-error";
import { COMPILE_HOLD_PAUSE_DELAY_MS, syncEditorPlayState } from "./create-engine";
import { recordShortfalls } from "./render-target-shortfall";
import type { EngineHandle } from "./create-engine-types";
import { createEngine } from "./editor-engine";
import { AUTHORED_CAMERA_PREFIX } from "./scene-illumination";
import { sceneOutputNearest, sceneOutputScale } from "./scene-output-scale";
import type { RenderPerformanceSample } from "./render-performance";
import { isDisposedGpuTexture } from "./gpu-resource-live";
import { AREA_EMISSION_EDGE, decodeAreaEmission, encodeAreaEmission, createDefaultParticleSystemPayload, createDefaultSpritePayload, createDefaultTilemapPayload, encodeGlbJsonBin, normalizeParticleEmitterPayload, normalizeTilesetPayload, setTile, textureSpriteId, type ParticleLibraryEmitter } from "@haptic/assets";
import { createDefaultParticleGraphDocument } from "@haptic/particle-graph";
import { encodeTriangleGlb, encodeUvSphereGlb } from "./glb-test-fixtures";
import { nativePreparationForEngine } from "./native-preparation";
import { SnapshotSampler } from "./snapshot-sync";
import { acquireMaterialTexture, ALBEDO_2D_TEXTURE_SAMPLING, MATERIAL_TEXTURE_SAMPLING, PIXEL_ART_TEXTURE_SAMPLING, ResourceCache, resourceCacheForEngine } from "./resource-cache";
import { batchedSpriteOf, findWorldSpriteBatcher } from "./world-sprite-batcher";
import { encodeRgbaPng } from "./png-encode";
import { buildFloatDdsCubeFixture } from "@haptic/test-kit/environment-fixtures";
import { editorComponentMeshName, editorMeshName } from "./scene-loader";
import { visualMeshes } from "./visual-meshes";
import { instanceParameterOf } from "./instance-parameters";
import { prewarmMaterial, waterVariantBase } from "./material-compiler";
import { isMaterialFallback } from "./material-fallback";
import { MaterialLibrary, ownedMaterialPreparation } from "./material-library";
import { OwnedPostProcess } from "./owned-post-process";
import { latentPreparationProgress } from "./scene-resource-progress";
import { markSceneReadinessDirty, prewarmSceneMaterials, SCENE_DRIVER_COMPILE_TIMEOUT_MS, SCENE_FIRST_FRAME_TIMEOUT_MS, SCENE_SHADER_WARM_TIMEOUT_MS } from "./scene-perf";
import { installTimerClock } from "./virtual-clock-test-fixtures";
import { SceneRenderCoordinator } from "./scene-render-coordinator";
import { isSceneGameTimePaused, sceneGameTimeNow } from "./scene-game-time";
import { sceneRenderTargetCaptures } from "./render-target-capture";
import { DisplayConversion } from "./display-conversion";
import { SharedOutlineOwner, type SharedOutlineView } from "./shared-outline";
import * as sceneWork from "./scene-work";
import * as decalPass from "./decal-pass";
import * as glbAnim from "./glb-anim";
import { AudioService } from "./audio-service";
import { ParticleService } from "./particle-service";
import { RenderScheduler } from "./render-scheduler";
import * as gpuBusyProbe from "./gpu-busy-probe";
import { engineFrameBackpressure } from "./frame-backpressure";
import * as snapshotApply from "./snapshot-apply";
import { engineFramePhase } from "./engine-frame-phase";
import { engineGpuProbe } from "./gpu-probe-engine";
import * as frameClock from "./frame-clock";
import { sceneWaterTime } from "./water-scene-clock";
import * as presentation from "./presented-frame";
import { hasFogVolumes, selectFogVolumes } from "./fog-volumes";
import { DEFAULT_CAMERA_PREVIEW_FRAME_RATE } from "./editor-debug-overlay";
import { findSceneReflectionProbes } from "./reflection-probes";
import { scene2DLighting } from "./lights-2d";
import { isSceneStaticMesh } from "./scene-static-meshes";
import { sceneMultisampleCount, sceneRenderingSettings, setSceneEffectsEnabled, setSceneReflectiveMaterials, updateSceneRenderingSettings } from "./render-settings";
import { setNearestTextures } from "./nearest-textures";
import { managedRenderReservations } from "./managed-render-resources";
import { uiControl2DMesh } from "./ui-controls2d-mesh";
import * as waterMesh from "./water-mesh";
import { builtInWaterMaterial } from "./water-template";
import { countEffectCompiles } from "./effect-requests";
import { sceneDrawBatcher } from "./draw-batching";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { emptyDrawPasses, withDrawPass } from "./draw-passes";
import { layerCanvas } from "./scene-layer-canvas-fixtures";
import { nodeBlockName } from "./test-support/material-node-blocks";


const createEffectForPostProcess = NodeMaterial.prototype.createEffectForPostProcess;

/** Graph post-process passes in creation order; shader prewarm passes excluded. */
function captureGraphPasses(): OwnedPostProcess[] {
  const passes: OwnedPostProcess[] = [];
  vi.spyOn(NodeMaterial.prototype, "createEffectForPostProcess").mockImplementation(function (this: NodeMaterial, postProcess, ...rest) {
    if (postProcess instanceof OwnedPostProcess && !postProcess.name.endsWith("PostProcess")) passes.push(postProcess);
    return createEffectForPostProcess.call(this, postProcess, ...rest);
  });
  return passes;
}

/**
 * The babylon Vitest project runs under Node. createEngine only needs a
 * listener surface plus width/height for registerView.
 */
class FakeCanvas {
  width = 256;
  height = 256;
  clientWidth = 256;
  clientHeight = 256;
  readonly style = { cursor: "", touchAction: "" };
  readonly listeners = new Map<string, Set<EventListener>>();
  capturedPointers: number[] = [];
  prevented = 0;

  focus(): void {}

  addEventListener(type: string, listener: EventListener): void {
    const set = this.listeners.get(type) ?? new Set<EventListener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  setPointerCapture(pointerId: number): void {
    this.capturedPointers.push(pointerId);
  }

  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      width: this.clientWidth,
      height: this.clientHeight,
    };
  }

  getContext(kind: string): unknown {
    if (kind === "2d") return { clearRect() {}, drawImage() {} };
    return null;
  }

  emit(type: string, event: Record<string, unknown>): void {
    const payload = {
      ...event,
      preventDefault: () => {
        this.prevented += 1;
      },
    } as unknown as Event;
    for (const listener of this.listeners.get(type) ?? []) {
      listener(payload);
    }
  }
}

function spawnOverlayButton(
  handle: ReturnType<typeof createEngine>,
  renderFrame: () => void,
  layerId = "hud",
  canvas: ReturnType<typeof layerCanvas> = layerCanvas(3200, 1800),
  pose: { x: number; y: number; scale: number } = { x: 0, y: 0, scale: 1 },
): void {
  handle.applyCommand({
    type: "sceneLayerCreate",
    layerId,
    assetGuid: "hud-asset",
    zOrder: 0,
    ownerSceneGuid: null,
    canvas,
  });
  handle.applyCommand({
    type: "spawn",
    slotId: 1,
    actorGuid: "btn",
    classId: "SceneLayerActor",
    sceneLayerId: layerId,
  });
  handle.applyCommand({
    type: "assignMesh",
    slotId: 1,
    meshAssetGuid: null,
    meshKind: "2dbutton",
    actorGuid: "btn",
    hitTest: "block",
    hasButton: true,
  });
  // Play visuals stay hidden, and so unclickable, until a snapshot shows them.
  const snapshot = new Float32Array(snapshotFloatCount(8));
  writeSnapshotHeader(snapshot, {
    frameId: 1,
    tickIndex: 1,
    actorCount: 1,
    scriptMs: 0,
    physicsMs: 0,
  });
  writeActorSlot(snapshot, 0, {
    slotId: 1,
    position: { x: pose.x, y: pose.y, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    scale: { x: pose.scale, y: pose.scale, z: 1 },
    flags: SNAPSHOT_FLAG_VISIBLE | SNAPSHOT_FLAG_OVERLAY,
  });
  handle.pushSnapshot(snapshot);
  renderFrame();
}

function pointerAt(
  x: number,
  y: number,
  extras: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    pointerId: 1,
    clientX: x,
    clientY: y,
    button: 0,
    pointerType: "touch",
    ...extras,
  };
}

/** A live session render change, as the runtime's ScalabilitySession emits it. */
function scalabilityCommand(overrides: RenderSettingsPatch): CommandMessage {
  return {
    type: "setScalability",
    transaction: { revision: 1, settings: { render: normalizeRenderSettings({}), frameCap: 60 }, overrides },
  };
}

describe("Play createEngine view", () => {
  const handles: Array<{ dispose: () => void }> = [];
  const engines: NullEngine[] = [];

  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()?.dispose();
    }
    while (engines.length > 0) {
      engines.pop()?.dispose();
    }
  });

  it.each([["before it", ["off", "burst"]], ["while it runs", ["burst", "off"]], ["between two", ["burst", "off", "burst"]]] as const)("gives the Engine its frame limit back when the game ends in the middle of a burst, set %s", (_when, lines) => {
    const engine = sharedEngine(), handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    for (const line of lines) handle.applyCommand(line === "burst" ? { type: "setGpuProbeDebug", action: "burst" } : { type: "setFramesInFlightDebug", mode: line });
    handle.dispose();
    expect(engineFrameBackpressure(engine).stats().mode).toBe(2);
  });

  it("leaves the project's Engine as it was when the game ends: what the console changed on it lasts for the session", () => {
    const engine = sharedEngine(), handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    const state = () => ({ framesInFlight: engineFrameBackpressure(engine).stats().mode, discards: discardsSamples(engine), probing: existingGpuProbe(engine)?.active ?? false });
    const before = state();
    for (const command of [
      { type: "setFramesInFlightDebug", mode: "off" }, { type: "setDiscardSamplesDebug", enabled: false }, { type: "setGpuLoadDebug", units: 8 },
    ] satisfies CommandMessage[]) handle.applyCommand(command);
    expect(state()).toEqual({ framesInFlight: "off", discards: false, probing: true });
    handle.dispose();
    expect(state()).toEqual(before);
  });

  it("shares prepared models, textures and environment cubes until the final source scope releases", async () => {
    const engine = sharedEngine();
    // NullEngine has no prefiltered cube uploader. Keep the real cube wrapper,
    // preparation admission and cache ownership around its native I/O boundary.
    vi.spyOn(engine, "createPrefilteredCubeTexture").mockImplementation((url) => {
      const texture = engine.createTexture(url, false, false, null);
      texture.isCube = true;
      return texture;
    });
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    handles.push(handle);
    const models = new Map([["shared-model", encodeTriangleGlb()]]);
    const environment = buildFloatDdsCubeFixture();
    const albedo = encodeRgbaPng(2, 2, new Uint8Array(16).fill(255));
    const sources = { assets: { modelBytes: models, textureBytes: new Map([["shared-environment", environment], ["shared-albedo", albedo]]) } };
    const progress: number[] = [];
    const first = await handle.acquireSceneSources(sources, { prepare: true, onProgress: (value) => progress.push(value) });
    // One step for each of the two textures and the Model.
    expect(progress).toEqual([1 / 3, 2 / 3, 1]);
    const geometry = handle.accountedGeometryBytes();
    expect(geometry).toBeGreaterThan(0);
    const textureCount = handle.resourceCache.resourceStats().wrappers;
    const environmentLease = handle.resourceCache.acquireTexture("shared-environment", engine, environment, { isCube: true });
    const cube = environmentLease.resource;
    expect(cube.isCube).toBe(true);
    expect(cube.gammaSpace).toBe(false);
    // A Material binds the 2D upload the preparation made, not a second one.
    const albedoLease = acquireMaterialTexture(handle.resourceCache, "shared-albedo", engine, albedo)!;
    expect(handle.resourceCache.resourceStats().wrappers).toBe(textureCount);
    albedoLease.release();
    environmentLease.release();
    const second = await handle.acquireSceneSources(sources, { prepare: true });
    expect(handle.accountedGeometryBytes()).toBe(geometry);
    expect(handle.resourceCache.resourceStats().wrappers).toBe(textureCount);
    first();
    handle.resourceCache.flushUnreferenced();
    expect(handle.accountedGeometryBytes()).toBe(geometry);
    expect(isDisposedGpuTexture(cube)).toBe(false);
    second();
    handle.resourceCache.flushUnreferenced();
    expect(handle.accountedGeometryBytes()).toBe(0);
    expect(isDisposedGpuTexture(cube)).toBe(true);
  });

  it("moves a latent preparation's progress on through the shaders it compiles, which come after its sources", async () => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: sharedEngine(), playMode: true });
    handles.push(handle);
    const materialDocuments = new Map(["stone", "moss"].map((name) => [name, createDefaultMaterialDocument(name)]));
    const compiling: number[] = [];
    const compile = NodeMaterial.prototype.forceCompilationAsync;
    const progress: number[] = [];
    const spy = vi.spyOn(NodeMaterial.prototype, "forceCompilationAsync").mockImplementation(function (this: NodeMaterial, ...args) {
      compiling.push(progress.at(-1)!);
      return compile.apply(this, args);
    });
    try {
      const release = await handle.acquireSceneSources({ materialDocuments }, { prepare: true, warm: true, onProgress: (value) => progress.push(value) });
      // The two Materials are the sources; compiling starts where they end.
      expect(progress.slice(0, 2)).toEqual([latentPreparationProgress("sources", 0.5), latentPreparationProgress("sources", 1)]);
      expect(compiling.length).toBeGreaterThan(0);
      expect(compiling[0]).toBe(latentPreparationProgress("shaders"));
      expect(progress).toEqual([...progress].sort((left, right) => left - right));
      expect(progress.at(-1)).toBe(latentPreparationProgress("shaders", 1));
      release();
    } finally { spy.mockRestore(); }
  });

  it("runs the world's Material time at the game's speed, and a Scene Layer's as before", async () => {
    const engine = sharedEngine(), session = () => {
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
      handles.push(handle);
      return handle;
    };
    const handle = session();
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    const layer = handle.scene.getEngine().scenes.find((scene) => scene !== handle.scene)!;
    const passed = (scene: Scene) => { const now = PrecisionDate.Now; return sceneGameTimeNow(scene, now + 1000) - sceneGameTimeNow(scene, now); };
    expect(passed(handle.scene)).toBe(1000);
    for (const scale of [0.25, 0]) {
      handle.applyCommand({ type: "setSimulationTimeScale", scale });
      expect(passed(handle.scene)).toBeCloseTo(1000 * scale);
      expect(passed(layer)).toBe(1000);
    }
    handle.dispose();
    // The next Play starts at normal speed.
    expect(passed(session().scene)).toBe(1000);
  });

  it.each([["slowed down", 0.25], ["paused", 0]])("keeps a game %s over a change of Scene, for Materials, Decals and particles", async (_state, scale) => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true,
      materialDocuments: new Map([["sparks", createDefaultMaterialDocument("Sparks", "particle")]]),
      particleLibrary: {
        emitters: new Map([["emitter", { kind: "basic", payload: normalizeParticleEmitterPayload({ render: { materialGuid: "sparks" } }) }]]),
        systems: new Map([["system", { ...createDefaultParticleSystemPayload(), emitterGuids: ["emitter"] }]]),
      } });
    handles.push(handle);
    const { scene } = handle, camera = new UniversalCamera("view", new Vector3(0, 10, 0), scene);
    vi.spyOn(engine, "getDeltaTime").mockReturnValue(1000);
    // As a host activates a Scene (`activatePlayScene`): the worker sends its speed when that changes, not again here.
    const activate = (sceneAssetGuid: string) => {
      const next = createDefaultScene();
      handle.loadScene(next, { sceneAssetGuid });
      handle.applySceneEnvironment(next);
      handle.startAudioScene();
      handle.setAudioReverbField(null);
      handle.resetParticleSession();
    };
    /** Of a second: what Material time takes, whether a Decal of half a second is left, and a particle system's speed. */
    const second = (slotId: number) => {
      const now = PrecisionDate.Now;
      handle.applyCommand({ type: "spawn", slotId, actorGuid: `actor-${slotId}`, classId: "Actor" });
      handle.applyCommand({ type: "assignParticle", slotId, actorGuid: `actor-${slotId}`, componentId: "particle", particleSystemGuid: "system" });
      handle.applyCommand({ type: "spawnDecal", decal: { materialGuid: "mark", position: [0, 0, 0], rotation: [0, 0, 0, 1], size: [100, 100, 100], lifetime: 0.5 } });
      engine.endFrame();
      decalPass.sceneDecalHost(scene).prepare(camera, true);
      return { material: sceneGameTimeNow(scene, now + 1000) - sceneGameTimeNow(scene, now), decals: decalPass.sceneDecalStats(scene).dynamic, particles: scene.particleSystems.at(-1)!.updateSpeed };
    };
    activate("first");
    const normal = second(1);
    expect(normal).toMatchObject({ material: 1000, decals: 0 });
    handle.applyCommand({ type: "setSimulationTimeScale", scale });
    activate("second");
    const held = second(2);
    expect.soft(held.material, "Materials").toBeCloseTo(1000 * scale);
    expect.soft(held.decals, "Decals").toBe(1);
    expect.soft(held.particles, "particles").toBeCloseTo(normal.particles * scale);
  });

  it("accounts the geometry of primitives, once where actors share it, and lets it go when they despawn", async () => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: sharedEngine(), playMode: true });
    handles.push(handle);
    const spawn = (slotId: number, meshKind: "box" | "sphere", meshAssetGuid: string | null = null) => {
      handle.applyCommand({ type: "spawn", slotId, actorGuid: `a${slotId}`, classId: "Actor" });
      handle.applyCommand({ type: "assignMesh", slotId, actorGuid: `a${slotId}`, meshKind, meshAssetGuid });
    };
    const empty = handle.accountedGeometryBytes();
    spawn(1, "box");
    // 24 vertices of 32 bytes and 36 indices of 4.
    expect(handle.accountedGeometryBytes() - empty).toBe(24 * 32 + 36 * 4);
    spawn(2, "sphere");
    expect(handle.accountedGeometryBytes() - empty).toBeGreaterThan(24 * 32 + 36 * 4);
    handle.applyCommand({ type: "despawn", slotId: 1, actorGuid: "a1" });
    handle.applyCommand({ type: "despawn", slotId: 2, actorGuid: "a2" });
    expect(handle.accountedGeometryBytes()).toBe(empty);

    // The two actors draw the container's own geometry.
    const release = await handle.acquireSceneSources({ assets: { modelBytes: new Map([["model", encodeTriangleGlb()]]) } }, { prepare: true });
    const prepared = handle.accountedGeometryBytes();
    expect(prepared).toBeGreaterThan(empty);
    for (const slotId of [3, 4]) spawn(slotId, "box", "model");
    const models: Array<{ done: number; total: number }> = [];
    await handle.whenEditorModelsReady(undefined, (count) => models.push(count));
    expect(models).toEqual([{ done: 1, total: 2 }, { done: 2, total: 2 }]);
    for (const slotId of [3, 4]) expect(visualMeshes(handle.scene.getMeshByName(`actor-${slotId}`)!)).not.toEqual([]);
    expect(handle.accountedGeometryBytes()).toBe(prepared);
    release();
  });

  it("plays the first Scene's Particle System in the next Scene that holds it too, once the host emptied its first preparation", async () => {
    const library = () => ({ systems: new Map([["sparkle", { ...createDefaultParticleSystemPayload(), emitterGuids: [] }]]), emitters: new Map() });
    const first = library();
    const diagnostics: string[] = [];
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: sharedEngine(), playMode: true, particleLibrary: first, onParticleDiagnostic: ({ code }) => diagnostics.push(code),
    });
    handles.push(handle);
    // Change Scene: the next Scene's sources arrive, then the first Scene's go and the host empties what it prepared.
    await handle.acquireSceneSources({ particleLibrary: library() });
    handle.releaseInitialSources();
    first.systems.clear();
    handle.applyCommand({ type: "assignParticle", slotId: 1, actorGuid: "hit-fx", componentId: "particle", particleSystemGuid: "sparkle" });
    expect(diagnostics).toEqual([]);
  });

  it("installs nothing when a released source scope's keys stay held, and only the keys a released winner held", async () => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: sharedEngine(), playMode: true });
    handles.push(handle);
    const glow = createDefaultMaterialDocument();
    // An Item's closure as each command source load gives it: fresh objects with the same content.
    const closure = (document = glow) => ({
      assets: { spritePayloads: new Map([["pickup-sprite", { ...createDefaultSpritePayload(), textureGuid: "pickup" }]]), pixelsPerUnit: 32 },
      materialDocuments: new Map([["glow", structuredClone(document)]]),
      audioLibrary: { mixerGuid: null, mixers: new Map(), channels: new Map(), attenuations: new Map(), audio: new Map() },
      particleLibrary: { systems: new Map([["sparkle", { ...createDefaultParticleSystemPayload(), emitterGuids: [] }]]), emitters: new Map() },
    });
    // The Class preload holds the closure for the whole session.
    await handle.acquireSceneSources(closure());
    const installs = {
      audio: vi.spyOn(AudioService.prototype, "setLibrary"),
      particles: vi.spyOn(ParticleService.prototype, "setLibrary"),
      meshesAndMaterials: vi.spyOn(decalPass, "refreshDecalMaterials"),
      sweeps: vi.spyOn(glbAnim, "releaseUnownedGlbSources"),
      invalidate: vi.spyOn(RenderScheduler.prototype, "invalidate"),
    };
    const counts = () => ({
      audio: installs.audio.mock.calls.length, particles: installs.particles.mock.calls.length,
      meshesAndMaterials: installs.meshesAndMaterials.mock.calls.length, sweeps: installs.sweeps.mock.calls.length,
      assetInvalidations: installs.invalidate.mock.calls.filter(([reason]) => reason === "asset").length,
    });
    try {
      for (let item = 0; item < 3; item += 1) {
        const release = await handle.acquireSceneSources(closure());
        release();
      }
      expect(counts()).toEqual({ audio: 0, particles: 0, meshesAndMaterials: 0, sweeps: 0, assetInvalidations: 0 });
      // A newer scope that wins the Material hands it back to the preload's document when it goes, and installs nothing else.
      const edited = { ...glow, name: "Edited glow" };
      const release = await handle.acquireSceneSources(closure(edited));
      const acquired = counts();
      release();
      const released = counts();
      expect({ audio: released.audio - acquired.audio, particles: released.particles - acquired.particles,
        meshesAndMaterials: released.meshesAndMaterials - acquired.meshesAndMaterials, sweeps: released.sweeps - acquired.sweeps,
        assetInvalidations: released.assetInvalidations - acquired.assetInvalidations })
        .toEqual({ audio: 0, particles: 0, meshesAndMaterials: 1, sweeps: 0, assetInvalidations: 1 });
    } finally {
      for (const spy of Object.values(installs)) spy.mockRestore();
    }
  });

  /** Records how many preparation jobs the Engine's queue is running when each job is scheduled. */
  function watchPreparation(engine: NullEngine) {
    const scheduler = nativePreparationForEngine(engine);
    const schedule = scheduler.schedule.bind(scheduler);
    const activeAtSchedule = new Map<string, number>();
    const spy = vi.spyOn(scheduler, "schedule").mockImplementation(((request, prepare) => {
      activeAtSchedule.set(request.label, scheduler.snapshot().active);
      return schedule(request, prepare);
    }) as typeof scheduler.schedule);
    return { activeAtSchedule, restore: () => spy.mockRestore() };
  }

  it("prepares a scope's textures together and releases everything it acquired when a model fails", async () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    handles.push(handle);
    const watched = watchPreparation(engine);
    try {
      const wrappers = handle.resourceCache.resourceStats().wrappers;
      const png = (value: number) => encodeRgbaPng(2, 2, new Uint8Array(16).fill(value));
      await expect(handle.acquireSceneSources({ assets: {
        textureBytes: new Map([["albedo-a", png(255)], ["albedo-b", png(128)]]),
        modelBytes: new Map([["model-good", encodeTriangleGlb()], ["model-broken", new Uint8Array([1, 2, 3, 4])]]),
      } }, { prepare: true })).rejects.toThrow("Unsupported model content");
      // The second texture was scheduled while the first was still being prepared.
      expect(watched.activeAtSchedule.get("Texture albedo-a")).toBe(0);
      expect(watched.activeAtSchedule.get("Texture albedo-b")).toBe(1);
      handle.resourceCache.flushUnreferenced();
      expect(handle.resourceCache.resourceStats().wrappers).toBe(wrappers);
      expect(handle.accountedGeometryBytes()).toBe(0);
      expect(nativePreparationForEngine(engine).snapshot()).toMatchObject({ active: 0, queued: 0, temporaryBytes: 0 });
    } finally {
      watched.restore();
    }
  });

  it("queues neither a texture another sampling holds on the GPU nor a Material another Scene on the Engine prepared", async () => {
    const engine = sharedEngine();
    const editor = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine });
    handles.push(editor);
    const png = (value: number) => encodeRgbaPng(2, 2, new Uint8Array(16).fill(value));
    const sprite = png(200);
    const fresh = png(90);
    const material = createDefaultMaterialDocument("Warm Material");
    // The editor holds the sprite in its pixel-art sampling and has prepared the Material.
    const spriteLease = editor.resourceCache.acquireTexture("sprite", engine, sprite, PIXEL_ART_TEXTURE_SAMPLING);
    await spriteLease.ready;
    const releaseEditor = await editor.acquireSceneSources({ materialDocuments: new Map([["warm-material", material]]) }, { prepare: true });
    const play = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    handles.push(play);
    const watched = watchPreparation(engine);
    try {
      const wrappers = play.resourceCache.resourceStats().wrappers;
      const releasePlay = await play.acquireSceneSources({
        assets: { textureBytes: new Map([["sprite", sprite], ["fresh", fresh]]) },
        materialDocuments: new Map([["warm-material", material]]),
      }, { prepare: true });
      // Only the texture nothing on the Engine holds yet was queued, in the sampling Materials take.
      expect([...watched.activeAtSchedule.keys()]).toEqual(["Texture fresh"]);
      expect(play.resourceCache.resourceStats().wrappers).toBe(wrappers + 1);
      expect(play.scene.materials.some((entry) => entry.name.includes("warm-material"))).toBe(true);
      releasePlay();
    } finally {
      watched.restore();
      releaseEditor();
      spriteLease.release();
    }
  });

  it("prepares a Sprite's texture in the sampling sprites lease, which the scope keeps after its last sprite goes", async () => {
    const engine = sharedEngine();
    engine.getCaps().instancedArrays = true;
    const { handle } = playHandle(engine);
    const coin = encodeRgbaPng(2, 2, new Uint8Array(16).fill(200));
    const release = await handle.acquireSceneSources({ assets: {
      textureBytes: new Map([["coin", coin]]),
      spritePayloads: new Map([["coin-sprite", { ...createDefaultSpritePayload(), textureGuid: "coin" }]]),
    } }, { prepare: true });
    const cache = resourceCacheForEngine(engine);
    try {
      expect(ResourceCache.hasReadyTexture(cache, "coin", engine, coin, ALBEDO_2D_TEXTURE_SAMPLING)).toBe(true);
      // Only sprites sample it: nothing warms the Materials' sampling.
      expect(ResourceCache.hasReadyTexture(cache, "coin", engine, coin, MATERIAL_TEXTURE_SAMPLING)).toBe(false);
      handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "coin-1", classId: "Actor" });
      handle.applyCommand({ type: "assignMesh", slotId: 1, meshKind: "sprite", meshAssetGuid: "coin-sprite", castShadows: false });
      // The spawned sprite draws the prepared variant at once.
      const texture = batchedSpriteOf(handle.scene.getMeshByName("actor-1")!)!.primary.texture!;
      expect(texture.isReady()).toBe(true);
      handle.applyCommand({ type: "despawn", slotId: 1, actorGuid: "coin-1" });
      findWorldSpriteBatcher(handle.scene)!.flush();
      expect(isDisposedGpuTexture(texture)).toBe(false);
      expect(ResourceCache.hasReadyTexture(cache, "coin", engine, coin, ALBEDO_2D_TEXTURE_SAMPLING)).toBe(true);
    } finally {
      release();
    }
  });

  it("changes a Sprite to one made from a Texture through a host that loads its assets by guid", async () => {
    const engine = sharedEngine();
    engine.getCaps().instancedArrays = true;
    const { handle } = playHandle(engine);
    const image = (width: number, height: number) => encodeRgbaPng(width, height, new Uint8Array(width * height * 4).fill(200));
    const project = new Map<string, Parameters<typeof handle.acquireSceneSources>[0]["assets"]>([
      ["idle", { textureBytes: new Map([["idle-art", image(2, 2)]]), spritePayloads: new Map([["idle", { ...createDefaultSpritePayload(), textureGuid: "idle-art", width: 2, height: 2 }]]) }],
      ["robot-art", { textureBytes: new Map([["robot-art", image(8, 4)]]), texturePixelSizes: new Map([["robot-art", { width: 8, height: 4 }]]) }],
    ]);
    handle.setCommandSourceLoader!(async (guids) => {
      const assets = project.get(guids.join());
      if (!assets) throw new Error(`Play needs an asset that does not exist: ${guids.join()}`);
      return handle.acquireSceneSources({ assets }, { prepare: true });
    });
    handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "robot", classId: "Actor" });
    const shows = async (meshAssetGuid: string) => {
      handle.applyCommand({ type: "assignMesh", slotId: 1, actorGuid: "robot", meshKind: "sprite", meshAssetGuid, castShadows: false });
      await handle.whenEditorModelsReady();
      const { textureGuid, width, height } = batchedSpriteOf(handle.scene.getMeshByName("actor-1")!)!.primary;
      return { textureGuid, width, height };
    };
    expect(await shows("idle")).toEqual({ textureGuid: "idle-art", width: 2, height: 2 });
    expect(await shows(textureSpriteId("robot-art"))).toEqual({ textureGuid: "robot-art", width: 8, height: 4 });
  });

  it("hides a component at once while a new look loads for it, and shows it again only with that look", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    let loaded!: () => void;
    const loading = new Promise<void>((resolve) => { loaded = resolve; });
    handle.setCommandSourceLoader!(async () => {
      await loading;
      return handle.acquireSceneSources({ assets: { modelBytes: new Map([["statue", encodeTriangleGlb()]]) } }, { prepare: true });
    });
    const assign = (meshAssetGuid: string | null, hidden = false) => handle.applyCommand({ type: "assignMesh", slotId: 1, actorGuid: "hero", primaryComponentId: "body",
      meshKind: "box", meshAssetGuid, ...(hidden ? { hidden } : {}) });
    const drawn = () => {
      const root = handle.scene.getMeshByName("actor-1")!;
      return [root, ...root.getChildMeshes()].filter((mesh) => mesh.isVisible && mesh.getTotalVertices() > 0).map((mesh) => mesh.getTotalVertices());
    };
    handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "hero", classId: "Actor" });
    assign(null);
    const snapshot = new Float32Array(snapshotFloatCount(1));
    writeSnapshotHeader(snapshot, { frameId: 1, tickIndex: 1, actorCount: 1, scriptMs: 0, physicsMs: 0 });
    writeActorSlot(snapshot, 0, { slotId: 1, position: { x: 0, y: 0, z: 5 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE });
    handle.pushSnapshot(snapshot);
    engine.beginFrame(); renderViews(engine); engine.endFrame();
    const box = 24, statue = 3;
    expect(drawn()).toEqual([box]);
    assign("statue");
    expect(drawn()).toEqual([box]);
    assign("statue", true);
    expect(drawn()).toEqual([]);
    assign("statue");
    expect(drawn()).toEqual([]);
    loaded();
    await handle.whenEditorModelsReady();
    expect(drawn()).toEqual([statue]);
  });

  it("cancels a scope mid-preparation with the caller's reason, starting nothing more and keeping nothing", async () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    handles.push(handle);
    const controller = new AbortController();
    const scheduler = nativePreparationForEngine(engine);
    const schedule = scheduler.schedule.bind(scheduler);
    const started: string[] = [];
    // The scope is cancelled as its third texture is queued behind the two being prepared.
    const spy = vi.spyOn(scheduler, "schedule").mockImplementation(((request, prepare) => {
      const job = schedule(request, () => { started.push(request.label); return prepare(); });
      if (request.label === "Texture albedo-c") controller.abort(new Error("Scene unloaded"));
      return job;
    }) as typeof scheduler.schedule);
    try {
      const wrappers = handle.resourceCache.resourceStats().wrappers;
      const png = (value: number) => encodeRgbaPng(2, 2, new Uint8Array(16).fill(value));
      await expect(handle.acquireSceneSources({
        assets: { textureBytes: new Map([["albedo-a", png(255)], ["albedo-b", png(128)], ["albedo-c", png(64)]]) },
        materialDocuments: new Map([["cancelled-material", createDefaultMaterialDocument("Cancelled Material")]]),
      }, { prepare: true, signal: controller.signal })).rejects.toThrow("Scene unloaded");
      expect(started).toEqual(["Texture albedo-a", "Texture albedo-b"]);
      handle.resourceCache.flushUnreferenced();
      expect(handle.resourceCache.resourceStats().wrappers).toBe(wrappers);
      expect(handle.scene.materials.some((material) => material.name.includes("cancelled-material"))).toBe(false);
      expect(nativePreparationForEngine(engine).snapshot()).toMatchObject({ active: 0, queued: 0, temporaryBytes: 0 });
    } finally {
      spy.mockRestore();
    }
  });

  it("resolves a prepared scope while its Auto LOD levels still generate, and generates none for a model without Auto LOD", async () => {
    const replies: Array<() => void> = [];
    let terminated = 0;
    class HeldWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: unknown = null;
      onmessageerror: unknown = null;
      terminate() { terminated++; }
      postMessage(message: { meshes: unknown[] }) {
        replies.push(() => this.onmessage?.({ data: { levels: message.meshes.map(() => []) } }));
      }
    }
    vi.stubGlobal("Worker", HeldWorker);
    try {
      const engine = sharedEngine();
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
      handles.push(handle);
      const payload = { materialSlots: [], skeletonGuid: null, importScale: 1, simpleColliders: [] };
      const release = await handle.acquireSceneSources({ assets: {
        modelBytes: new Map([["dense-lod", encodeUvSphereGlb()], ["dense-full", encodeUvSphereGlb()]]),
        modelPayloads: new Map([["dense-lod", { ...payload, autoLod: true }], ["dense-full", { ...payload, autoLod: false }]]),
      } }, { prepare: true });
      // Generation started on the held lease; the scope did not wait for it.
      await vi.waitFor(() => expect(replies).toHaveLength(1));
      replies[0]!();
      // The worker exits once no model is left to simplify.
      await vi.waitFor(() => expect(terminated).toBe(1));
      expect(replies).toHaveLength(1);
      release();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows the NavMesh Blockers of the Scene Play loaded last with shownav", () => {
    const engine = new NullEngine();
    engines.push(engine);
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    handles.push(handle);
    // A volume draws as a mesh and its outline, all named for the actor.
    const blockers = () => [...new Set(handle.scene.meshes.flatMap((mesh) => /^navmeshDebug:blocker:([a-z]+)/.exec(mesh.name)?.[1] ?? []))];
    for (const id of ["first", "second"]) {
      const blocker = createActor(id, id, { components: [{ id: `${id}-blocker`, classId: "NavMeshBlockerComponent", properties: {} }] });
      handle.loadScene({ ...createDefaultScene(), actors: [blocker] }, { sceneAssetGuid: id });
      expect(blockers()).toEqual([]);
      handle.applyCommand({ type: "setShowNav", enabled: true, navmesh: null });
      expect(blockers()).toEqual([id]);
    }
  });

  it("installs collected editor assets and materials without replaying the previous document", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(handle);
    const oldActor = createActor("old", "Old", { components: [createMeshComponent("old-mesh", "box")] });
    const newActor = createActor("next", "Next", { components: [createMeshComponent("next-mesh", "box")] });
    handle.loadScene({ ...createDefaultScene(), actors: [oldActor] });
    const addMesh = vi.spyOn(handle.scene, "addMesh");
    await handle.loadSceneAsync({ ...createDefaultScene(), actors: [newActor] }, {
      signal: new AbortController().signal,
      assets: { pixelsPerUnit: 64 },
      materialDocuments: new Map(),
      materialFunctions: new Map(),
    });
    const created = addMesh.mock.calls.map(([mesh]) => mesh.name);
    addMesh.mockRestore();
    expect(created.filter((name) => name === editorMeshName("old"))).toHaveLength(0);
    expect(created.filter((name) => name === editorMeshName("next"))).toHaveLength(1);
    expect(handle.scene.getMeshByName(editorMeshName("old"))).toBeNull();
    expect(handle.scene.getMeshByName(editorMeshName("next"))?.isDisposed()).toBe(false);
  });

  it("keeps the loading owner when a surface Material completes between realization chunks", async () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(handle);
    handle.loadScene({ ...createDefaultScene(), actors: [] });
    const material = createDefaultMaterialDocument();
    material.twoSided = true;
    const next = { ...createDefaultScene(), actors: Array.from({ length: 80 }, (_, index) => {
      const mesh = createMeshComponent(`mesh-${index}`, "ground");
      mesh.properties.materialGuid = "surface";
      return createActor(`receiver-${index}`, "Receiver", { components: [mesh] });
    }) };
    const run = sceneWork.runSceneWork;
    let completedDuringLoad: NodeMaterial | null = null;
    let firstRoot: Mesh | null = null;
    // Control only the cooperative scheduling boundary. The real compiler,
    // library publication callback and scene realization all remain in use.
    const scheduling = vi.spyOn(sceneWork, "runSceneWork").mockImplementation((steps, options) => run(steps, {
      ...options,
      stepsPerYield: 32,
      yieldControl: async () => {
        const candidate = handle.scene.getMaterialByName("material:surface");
        if (!(candidate instanceof NodeMaterial) || completedDuringLoad) return;
        completedDuringLoad = candidate;
        firstRoot = handle.editor!.sync.meshForActor("receiver-0");
        expect(handle.editor!.sync.serializedScene()?.actors).toEqual([]);
        await prewarmMaterial(candidate, null);
      },
    }));
    try {
      await handle.loadSceneAsync(next, {
        signal: new AbortController().signal,
        materialDocuments: new Map([["surface", material]]),
      });
      await handle.whenEditorModelsReady();
      expect(completedDuringLoad).toBeInstanceOf(NodeMaterial);
      expect(handle.editor!.sync.serializedScene()).toBe(next);
      expect(handle.editor!.sync.meshForActor("receiver-0")).toBe(firstRoot);
      expect(handle.editor!.sync.actorCount()).toBe(80);
      for (const actor of next.actors)
        expect(handle.editor!.sync.meshForActor(actor.id)?.material).toBe(completedDuringLoad);
    } finally { scheduling.mockRestore(); }
  });

  it("compiles loaded Materials in the load's warm-up, under the scene's final fog", async () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(handle);
    handle.loadScene({ ...createDefaultScene(), actors: [] });
    const base = createDefaultScene();
    const next = {
      ...base,
      settings: { ...base.settings, fogEnabled: true, fogMode: "exponential" as const, fogDensity: 0.02 },
      actors: Array.from({ length: 80 }, (_, index) => {
        const mesh = createMeshComponent(`mesh-${index}`, "ground");
        mesh.properties.materialGuid = "surface";
        return createActor(`receiver-${index}`, "Receiver", { components: [mesh] });
      }),
    };
    const fogWhenCompiled: boolean[] = [];
    const compile = vi.spyOn(NodeMaterial.prototype, "forceCompilationAsync").mockImplementation(async () => {
      fogWhenCompiled.push(handle.scene.fogEnabled);
    });
    // The Material finishes between realization chunks, before the Scene's fog and lights are applied.
    const run = sceneWork.runSceneWork;
    let settled = false;
    const scheduling = vi.spyOn(sceneWork, "runSceneWork").mockImplementation((steps, options) => run(steps, {
      ...options,
      stepsPerYield: 32,
      yieldControl: async () => {
        const candidate = handle.scene.getMaterialByName("material:surface");
        if (!(candidate instanceof NodeMaterial) || settled) return;
        settled = true;
        await ownedMaterialPreparation(candidate);
      },
    }));
    try {
      await handle.loadSceneAsync(next, {
        signal: new AbortController().signal,
        materialDocuments: new Map([["surface", createDefaultMaterialDocument()]]),
      });
      await handle.whenEditorModelsReady();
      expect(settled).toBe(true);
      expect(fogWhenCompiled).toEqual([]);
      await handle.prewarmSceneMaterials();
      expect(fogWhenCompiled.length).toBeGreaterThan(0);
      expect(fogWhenCompiled.every(Boolean)).toBe(true);
    } finally { scheduling.mockRestore(); compile.mockRestore(); }
  });

  it("compiles a loaded model's Materials in the load's warm-up, and a model added later as it publishes", async () => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: sharedEngine(), editor: true });
    handles.push(handle);
    handle.loadScene({ ...createDefaultScene(), actors: [] });
    const model = (id: string) => {
      const mesh = createMeshComponent(`${id}-mesh`, "box");
      mesh.properties.assetGuid = "model";
      return createActor(id, "Model", { components: [mesh] });
    };
    const lamp = createActor("lamp", "Lamp", { components: [{ id: "light", classId: "LightComponent", properties: { lightKind: "point" } }] });
    const base = createDefaultScene();
    const next = { ...base, actors: [...base.actors, model("first"), lamp] };
    let phase = "load";
    const compiled: Array<{ mesh: AbstractMesh; phase: string }> = [];
    const compile = vi.spyOn(Material.prototype, "forceCompilationAsync").mockImplementation(async (mesh) => {
      compiled.push({ mesh, phase });
    });
    const partsOf = (actorId: string) => visualMeshes(handle.editor!.sync.meshForActor(actorId)!);
    const phasesFor = (actorId: string) => compiled.filter(({ mesh }) => partsOf(actorId).includes(mesh)).map((entry) => entry.phase);
    try {
      await handle.loadSceneAsync(next, { signal: new AbortController().signal, assets: { modelBytes: new Map([["model", encodeTriangleGlb()]]) } });
      await handle.whenEditorModelsReady();
      expect(partsOf("first").length).toBeGreaterThan(0);
      // Its lights and their shadow maps are final only once the load warms up.
      expect(compiled.map(({ mesh }) => mesh.name)).toEqual([]);
      phase = "warm-up";
      await handle.prewarmSceneMaterials();
      expect(phasesFor("first")).toContain("warm-up");
      phase = "edit";
      handle.loadScene({ ...next, actors: [...next.actors, model("second")] });
      await handle.whenEditorModelsReady();
      expect(phasesFor("second")).toContain("edit");
    } finally { compile.mockRestore(); }
  });

  describe("a model that Play assigns while the world loads", () => {
    /** Play's world with a Material compile that only records which model it was for and which phase it ran in. */
    function playModelCompiles() {
      const { handle } = playHandle(sharedEngine());
      handle.setMeshAssets({ modelBytes: new Map([["model", encodeTriangleGlb()]]) });
      let phase = "load";
      const compiled: Array<{ mesh: AbstractMesh; phase: string }> = [];
      const compile = vi.spyOn(Material.prototype, "forceCompilationAsync").mockImplementation(async (mesh) => {
        compiled.push({ mesh, phase });
      });
      const parts = (slotId: number) => visualMeshes(handle.scene.getMeshByName(`actor-${slotId}`)!);
      return {
        handle,
        restore: () => compile.mockRestore(),
        enter: (next: string) => { phase = next; },
        /** Assigns the model to a slot and waits for it to publish. */
        assign: async (slotId: number) => {
          handle.applyCommand({ type: "assignMesh", slotId, actorGuid: `hero-${slotId}`, meshKind: "box", meshAssetGuid: "model" });
          await handle.whenEditorModelsReady();
          expect(parts(slotId).length).toBeGreaterThan(0);
        },
        /** The phases the slot's model compiled in. */
        phases: (slotId: number) => compiled.filter(({ mesh }) => parts(slotId).includes(mesh)).map((entry) => entry.phase),
      };
    }

    it("compiles nothing until the world's warm-up, including a model of the load a newer one superseded", async () => {
      const play = playModelCompiles();
      try {
        play.handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "first", sceneLoadId: 1 });
        await play.assign(2);
        play.handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "second", sceneLoadId: 2 });
        await play.assign(3);
        // Give slot 3 a distinct shader variant so warm-up compiles both slots independently.
        for (const part of visualMeshes(play.handle.scene.getMeshByName("actor-3")!)) {
          part.receiveShadows = !part.receiveShadows;
        }
        // Its lights and their shadow maps are final only once the load warms up.
        expect([play.phases(2), play.phases(3)]).toEqual([[], []]);
        play.enter("warm-up");
        await play.handle.prewarmSceneMaterials();
        expect(play.phases(2)).toContain("warm-up");
        expect(play.phases(3)).toContain("warm-up");
        // What spawns after the warm-up compiles as it publishes.
        play.enter("spawn");
        await play.assign(4);
        expect(play.phases(4)).toContain("spawn");
      } finally { play.restore(); }
    });

    it("compiles as it publishes once its load failed, and holds through the failure of an older load", async () => {
      const play = playModelCompiles();
      try {
        play.handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "first", sceneLoadId: 1 });
        play.handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "second", sceneLoadId: 2 });
        play.handle.applyCommand({ type: "sceneLoadFailed", sceneAssetGuid: "first", sceneLoadId: 1, message: "Superseded" });
        await play.assign(2);
        expect(play.phases(2)).toEqual([]);
        play.enter("after-failure");
        play.handle.applyCommand({ type: "sceneLoadFailed", sceneAssetGuid: "second", sceneLoadId: 2, message: "Realization failed" });
        await play.assign(3);
        expect(play.phases(3)).toContain("after-failure");
      } finally { play.restore(); }
    });
  });

  it.each(["spawned", "in the world as it loads", "streamed in"] as const)("draws a Model with the Per Instance values of its own actor: %s", async (arrival) => {
    const engine = sharedEngine();
    engine.getCaps().instancedArrays = true;
    const { handle } = playHandle(engine);
    // A Material whose base color is the Color parameter Tint, marked Per Instance.
    const tinted = createDefaultMaterialDocument("tinted");
    const tint = tinted.nodes.find((node) => node.id === "baseColor")!;
    tint.type = "param.color";
    tint.properties = { name: "Tint", value: [0.8, 0.8, 0.8, 1], perInstance: true };
    tinted.edges.find((edge) => edge.sourceNodeId === "baseColor")!.sourcePinId = "rgb";
    handle.setMaterialDocuments(new Map([["tinted", tinted]]));
    handle.setMeshAssets({ modelBytes: new Map([["tree", encodeTriangleGlb()]]) });
    const stream = { actorGuid: "stream", streamLoadId: 1 };
    const plant = (slotId: number, value: [number, number, number, number]) => {
      const actorGuid = `tree-${slotId}`;
      handle.applyCommand({ type: "spawn", slotId, actorGuid, classId: "Actor", ...(arrival === "streamed in" ? { sceneStreamActorGuid: "stream", streamLoadId: 1 } : {}) });
      // The runtime sends an actor's saved values right after its mesh.
      handle.applyCommand({ type: "assignMesh", slotId, actorGuid, meshKind: "box", meshAssetGuid: "tree", primaryComponentId: "mesh" });
      handle.applyCommand({ type: "assignMaterial", slotId, componentId: "mesh", materialAssetGuid: "tinted" });
      handle.applyCommand({ type: "setMaterialParameter", slotId, componentId: "mesh", materialAssetGuid: "tinted", parameterName: "Tint", parameter: { kind: "color", value } });
    };
    if (arrival === "in the world as it loads") handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "forest", sceneLoadId: 1 });
    if (arrival === "streamed in") handle.applyCommand({ type: "sceneStreamLoading", ...stream });
    plant(3, [1, 0, 0, 1]);
    plant(4, [0, 0, 1, 1]);
    if (arrival === "streamed in") await handle.prepareSceneStream([3, 4], new AbortController().signal, undefined, stream);
    await handle.whenEditorModelsReady();
    await handle.prewarmSceneMaterials();
    const leaves = [3, 4].map((slotId) => visualMeshes(handle.scene.getMeshByName(`actor-${slotId}`)!)[0] as InstancedMesh);
    const drawn = leaves.map((leaf) => (leaf.instancedBuffers[instanceParameterOf(leaf.material!, "Tint")!.attribute] as Color4).toGammaSpace().asArray().map((channel) => Math.round(channel * 100) / 100));
    expect(drawn).toEqual([[1, 0, 0, 1], [0, 0, 1, 1]]);
    // Still one batch.
    expect(leaves[0]!.sourceMesh).toBe(leaves[1]!.sourceMesh);
  });

  describe("a loaded Material whose program the Engine cannot compile", () => {
    const log = "FRAGMENT SHADER ERROR: 0:12: 'albedo' : undeclared identifier";

    async function loadReceiver(options: { assetName?: (guid: string) => string | undefined; onMaterialDiagnostic?: (diagnostic: { code: string; message: string; severity?: string }) => void } = {}) {
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: sharedEngine(), editor: true, ...options });
      handles.push(handle);
      const mesh = createMeshComponent("mesh", "ground");
      mesh.properties.materialGuid = "surface";
      await handle.loadSceneAsync({ ...createDefaultScene(), actors: [createActor("receiver", "Receiver", { components: [mesh] })] }, {
        signal: new AbortController().signal,
        materialDocuments: new Map([["surface", createDefaultMaterialDocument()]]),
      });
      await handle.whenEditorModelsReady();
      const material = handle.scene.getMaterialByName("material:surface");
      if (!(material instanceof NodeMaterial)) throw new Error("Expected the loaded Material");
      await ownedMaterialPreparation(material);
      return { handle, material, receiver: handle.editor!.sync.meshForActor("receiver")! };
    }

    it("keeps the load going with the checkerboard when its warm-up finds the failure", async () => {
      const diagnostics: string[] = [];
      const { handle, receiver } = await loadReceiver({ onMaterialDiagnostic: ({ message }) => diagnostics.push(message) });
      const compile = vi.spyOn(NodeMaterial.prototype, "forceCompilationAsync").mockRejectedValue(log);
      try {
        await expect(handle.prewarmSceneMaterials()).resolves.toBeUndefined();
      } finally { compile.mockRestore(); }
      expect(isMaterialFallback(receiver.material)).toBe(true);
      expect(diagnostics).toEqual([log]);
    });

    it("names the Material when the presentation after its failure ends in WebGL errors, until a frame presents", async () => {
      const diagnostics: string[] = [];
      const { handle, material } = await loadReceiver({ assetName: (guid) => guid === "surface" ? "Rock" : undefined, onMaterialDiagnostic: ({ message }) => diagnostics.push(message) });
      material.onError?.({ getCompilationError: () => log } as Effect, log);
      await Promise.resolve();
      expect(diagnostics).toEqual([`Material "Rock": ${log}`]);
      await handle.prewarmSceneMaterials();
      let failing = true;
      const submitted = vi.spyOn(presentation, "submitPresentedFrame").mockImplementation((_engine, draw) => {
        draw();
        return { completed: failing ? Promise.reject(new Error("Scene presentation WebGL errors: 1282")) : Promise.resolve(), cancel: () => {}, fenceWaiting: () => false };
      });
      const engine = handle.scene.getEngine();
      const present = async () => {
        const presented = handle.presentFirstFrame().then(() => "presented", (error: Error) => error.message);
        for (let frame = 0; frame < 3; frame += 1) { engine.beginFrame(); renderViews(engine as NullEngine); engine.endFrame(); await Promise.resolve(); }
        return presented;
      };
      try {
        // The presentation's own error leads: the Material is context, not a proven cause.
        expect(await present()).toBe(`Scene presentation WebGL errors: 1282. Failed to compile earlier: Material "Rock": ${log}`);
        failing = false;
        expect(await present()).toBe("presented");
        failing = true;
        expect(await present()).toBe("Scene presentation WebGL errors: 1282");
      } finally { submitted.mockRestore(); }
    });

    it("prepares a Scene's sources with the checkerboard, reporting the Material and the node once", async () => {
      const diagnostics: Array<{ message: string; severity?: string }> = [];
      const document = createDefaultMaterialDocument("Rock");
      document.nodes.push({ id: "glsl", type: "custom.glsl", position: { x: 0, y: 0 }, properties: { inputs: [], outputs: [{ id: "out", name: "Out", type: "vec3" }], body: "#define X 1" } });
      document.edges = [{ id: "out", sourceNodeId: "glsl", sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" }];
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: sharedEngine(), playMode: true, assetName: () => "Rock",
        onMaterialDiagnostic: ({ message, severity }) => diagnostics.push({ message, severity }) });
      handles.push(handle);
      const release = await handle.acquireSceneSources({ materialDocuments: new Map([["surface", document]]) }, { prepare: true, warm: true });
      expect(diagnostics).toEqual([{ severity: "error", message: expect.stringMatching(/^Material "Rock", node "Custom GLSL": /) }]);
      // Every object it is assigned to draws the checkerboard, one with values of its own too, and none reports again.
      for (const slotId of [3, 4]) {
        handle.applyCommand({ type: "spawn", slotId, actorGuid: `box-${slotId}`, classId: "Actor" });
        handle.applyCommand({ type: "assignMesh", slotId, actorGuid: `box-${slotId}`, meshKind: "box", meshAssetGuid: null, primaryComponentId: "mesh" });
        handle.applyCommand({ type: "assignMaterial", slotId, componentId: "mesh", materialAssetGuid: "surface" });
      }
      await handle.prewarmSceneMaterials();
      expect([3, 4].map((slotId) => isMaterialFallback(handle.scene.getMeshByName(`actor-${slotId}`)!.material))).toEqual([true, true]);
      expect(diagnostics).toHaveLength(1);
      release();
    });

    it("reports the compiler's log and keeps the mesh drawn with the checkerboard", async () => {
      const diagnostics: Array<{ code: string; message: string; severity?: string }> = [];
      const { handle, material, receiver } = await loadReceiver({ onMaterialDiagnostic: (diagnostic) => diagnostics.push(diagnostic) });
      expect(receiver.material).toBe(material);
      material.onError?.({ getCompilationError: () => log } as Effect, log);
      await Promise.resolve();
      expect(diagnostics).toEqual([{ code: "material.compile.failed", message: log, severity: "error" }]);
      expect(isMaterialFallback(receiver.material)).toBe(true);
      expect(handle.scene.getMaterialByName("material:surface")).toBeNull();
      await expect(handle.prewarmSceneMaterials()).resolves.toBeUndefined();
    });
  });

  /** The Scene the Scene Layer post-processing passes run in: the one drawing the layers' shared target full screen. */
  function sceneLayerPassScene(engine: NullEngine): Scene {
    const scene = engine.scenes.find((candidate) => !candidate.isDisposed && candidate.getMeshByName("sceneLayerPostProcessInput"));
    if (!scene) throw new Error("No Scene Layer post-processing Scene.");
    return scene;
  }

  function sharedEngine(): NullEngine {
    // Production FrameGraph ownership; only absent NullEngine driver calls are adapted.
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    // These tests drive frames explicitly; keep real loop registration without
    // a competing timer drawing while an async preparation assertion waits.
    engine.customAnimationFrameRequester = { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} };
    mockCubeTextureIO(engine);
    Object.assign(engine.getCaps(), {
      maxTextureSize: 4096, maxDrawBuffers: 4, drawBuffersExtension: true,
      depthTextureExtension: true, textureFloatRender: true, textureHalfFloatRender: true,
    });
    engines.push(engine);
    return engine;
  }

  function playHandle(engine: NullEngine) {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
    });
    handles.push(handle);
    return { handle, canvas };
  }

  it("keeps SceneLayer textures at full anisotropy whatever the world's texture tier", () => {
    const engine = sharedEngine();
    Object.assign(engine.getCaps(), { maxAnisotropy: 16 });
    const { handle } = playHandle(engine);
    handle.setLocalQualityOverrides({ textures: { anisotropy: 2 } });
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    const layerScene = handle.sceneLayerScenes().find(layer => layer.layerId === "hud")!.scene;
    const world = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, handle.scene);
    const overlay = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, layerScene);
    expect(world.anisotropicFilteringLevel).toBe(2);
    expect(overlay.anisotropicFilteringLevel).toBe(16);
    handle.setLocalQualityOverrides({ textures: { anisotropy: 4 } });
    expect(overlay.anisotropicFilteringLevel).toBe(16);
  });

  it("runs a shared Engine's frames after the browser's update while a view plays on it, and only then", async () => {
    const engine = sharedEngine();
    const editor = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(editor);
    const phase = () => engineFramePhase(engine);
    expect(phase()).toBe("animationFrame");
    const { handle } = playHandle(engine);
    expect(phase()).toBe("afterUpdate");
    expect(handle.renderDiagnostics().engineLoop?.framePhase).toBe("afterUpdate");
    handle.applyCommand({ type: "setFramePhaseDebug", phase: "animationFrame" });
    expect(phase()).toBe("animationFrame");
    handle.applyCommand({ type: "setFramePhaseDebug", phase: null });
    expect(phase()).toBe("afterUpdate");
    handle.dispose();
    expect(phase()).toBe("animationFrame");
    expect(editor.renderDiagnostics().engineLoop?.framePhase).toBe("animationFrame");
  });

  it("waits for a capped game's next frame on a timer, and asks at once after a change of cap, a lost context or framepacing", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const engine = sharedEngine();
      let queued: FrameRequestCallback | null = null;
      engine.customAnimationFrameRequester = {
        requestAnimationFrame: (callback: FrameRequestCallback) => { queued = callback; return 1; },
        cancelAnimationFrame: () => { queued = null; },
      };
      const { handle } = playHandle(engine);
      handle.attachGameFrames({ beforeSample: () => {}, afterSample: () => {}, paired: () => false, resetClock: () => {} } as unknown as Parameters<typeof handle.attachGameFrames>[0]);
      // In the animation frame, so the test needs no message tasks.
      handle.applyCommand({ type: "setFramePhaseDebug", phase: "animationFrame" });
      handle.scheduler.setPaused(true);
      handle.scheduler.setFrameCap(30);
      const run = (refreshes: number) => {
        let ran = 0;
        for (let index = 0; index < refreshes; index++) {
          vi.advanceTimersByTime(1000 / 60);
          const callback = queued;
          queued = null;
          if (callback) { ran += 1; callback(performance.now()); }
        }
        return ran;
      };
      run(30);
      const pacing = () => handle.renderDiagnostics().engineLoop?.framePacing;
      expect(pacing()).toBe("timer");
      expect(run(40)).toBe(20);
      expect(queued).toBeNull();
      handle.applyCommand({ type: "setFramePacingDebug", pacing: "everyFrame" });
      expect(queued).not.toBeNull();
      expect(pacing()).toBe("everyFrame");
      expect(run(40)).toBe(40);
      handle.applyCommand({ type: "setFramePacingDebug", pacing: null });
      run(3);
      expect(run(40)).toBe(20);
      if (queued) run(1);
      expect(queued).toBeNull();
      engine.onContextLostObservable.notifyObservers(engine);
      expect(queued).not.toBeNull();
      expect(run(10)).toBe(10);
      engine.onContextRestoredObservable.notifyObservers(engine);
      run(3);
      expect(run(40)).toBe(20);
    } finally {
      vi.useRealTimers();
    }
  });

  it("paces an editor view's Engine by the view's slots, and by every frame while it loads or its context is lost", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const engine = sharedEngine();
      let queued: FrameRequestCallback | null = null;
      engine.customAnimationFrameRequester = {
        requestAnimationFrame: (callback: FrameRequestCallback) => { queued = callback; return 1; },
        cancelAnimationFrame: () => { queued = null; },
      };
      const editorView = () => {
        const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true, frameCap: 30 });
        handles.push(handle);
        // Only the pacing is under test: the view draws each frame its scheduler admits.
        const { scheduler } = handle, admit = scheduler.shouldRender.bind(scheduler);
        vi.spyOn(scheduler, "shouldRender").mockImplementation((now, loading, at) => {
          if (admit(now, loading, at)) scheduler.noteRendered(now);
          return false;
        });
        return handle;
      };
      const run = (refreshes: number) => {
        let ran = 0;
        for (let index = 0; index < refreshes; index++) {
          vi.advanceTimersByTime(1000 / 60);
          const callback = queued;
          queued = null;
          if (callback) { ran += 1; callback(performance.now()); }
        }
        return ran;
      };
      const handle = editorView();
      run(30);
      expect(handle.renderDiagnostics().engineLoop).toMatchObject({ framePacing: "timer", framePhase: "animationFrame" });
      expect(run(40)).toBe(20);

      // A GPU probe polls at each of the Engine's frames.
      const probe = vi.spyOn(engineGpuProbe(engine), "active", "get").mockReturnValue(true);
      run(3);
      expect(run(40)).toBe(40);
      probe.mockRestore();
      run(3);

      if (queued) run(1);
      expect(queued).toBeNull();
      const first = handle.presentFirstFrame().catch(() => {});
      expect(queued).not.toBeNull();
      expect(run(40)).toBe(40);
      engine.onContextLostObservable.notifyObservers(engine);
      expect(run(40)).toBe(40);
      engine.onContextRestoredObservable.notifyObservers(engine);
      run(3);
      if (queued) run(1);
      expect(queued).toBeNull();
      engine.onContextLostObservable.notifyObservers(engine);
      expect(queued).not.toBeNull();
      engine.onContextRestoredObservable.notifyObservers(engine);
      run(3);
      expect(run(40)).toBe(20);

      // Another tab's viewport at 60 wants every frame while it is on, or once it is shown while it loads; its load
      // waits for it to be shown, so hidden it leaves the Engine to the first.
      const other = editorView();
      other.scheduler.setFrameCap(60);
      run(20);
      expect(run(40)).toBe(40);
      other.setRegisterViewEnabled(false);
      run(3);
      expect(run(40)).toBe(20);
      if (queued) run(1);
      expect(queued).toBeNull();
      other.setRegisterViewEnabled(true);
      expect(queued).not.toBeNull();
      expect(run(40)).toBe(40);
      other.scheduler.setFrameCap(15);
      run(3);
      other.scheduler.setVisible(false);
      const loading = other.presentFirstFrame().catch(() => {});
      run(3);
      expect(run(40)).toBe(20);
      other.scheduler.setVisible(true);
      expect(run(40)).toBe(40);
      other.dispose();
      await loading;
      await other.whenReleased();
      await Promise.resolve();
      run(60);
      expect(run(40)).toBe(20);

      // Held under a game, it leaves the pace to the game: 15 fps, not its own 30.
      const { handle: play } = playHandle(engine);
      play.attachGameFrames({ beforeSample: () => {}, afterSample: () => {}, paired: () => false, resetClock: () => {} } as unknown as Parameters<typeof play.attachGameFrames>[0]);
      play.applyCommand({ type: "setFramePhaseDebug", phase: "animationFrame" });
      play.scheduler.setPaused(true);
      play.scheduler.setFrameCap(15);
      handle.setPaused(true);
      run(60);
      expect(run(40)).toBe(10);
      play.dispose();
      handle.setPaused(false);
      // The closed view's drain takes every frame until it is over.
      expect(run(4)).toBe(4);
      await play.whenReleased();
      await Promise.resolve();
      run(60);
      expect(run(40)).toBe(20);

      // Closed and made again, as React's development mode does: the new view alone paces the Engine.
      handle.dispose();
      const again = editorView();
      again.scheduler.setFrameCap(15);
      await first;
      await handle.whenReleased();
      await Promise.resolve();
      run(60);
      expect(run(40)).toBe(10);
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves an editor view's camera for a held control in the frames it draws, asking the page for none", () => {
    const page = vi.fn(() => 1);
    vi.stubGlobal("requestAnimationFrame", page);
    let now = performance.now();
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(handle);
    const editor = handle.editor!, before = editor.camera.camera.radius;
    const frame = () => {
      now += 1000 / 30;
      engine.onBeginFrameObservable.notifyObservers(engine);
      for (const loop of [...engine.activeRenderLoops]) loop();
      engine.onEndFrameObservable.notifyObservers(engine);
    };
    editor.zoomDrive.start(1);
    expect(editor.camera.camera.radius).toBe(before);
    for (let index = 0; index < 9; index++) frame();
    // 300 ms at a factor of 3 a second.
    expect(before / editor.camera.camera.radius).toBeCloseTo(3 ** 0.3, 3);
    // Under a dialog it draws nothing, so the camera stands still.
    const held = editor.camera.camera.radius, release = handle.scheduler.acquireObstruction();
    frame();
    expect(editor.camera.camera.radius).toBe(held);
    release();
    editor.zoomDrive.stop();
    frame();
    expect(editor.camera.camera.radius).toBe(held);
    expect(page).not.toHaveBeenCalled();
  });

  it("reports the lightsdebug switch without reading diagnostics", () => {
    const { handle } = playHandle(sharedEngine());
    expect(handle.lightsDebugEnabled()).toBe(false);
    handle.applyCommand({ type: "setLightsDebug", enabled: true });
    expect(handle.lightsDebugEnabled()).toBe(true);
    handle.applyCommand({ type: "setLightsDebug", enabled: false });
    expect(handle.lightsDebugEnabled()).toBe(false);
  });

  it("ignores commands and snapshots that arrive after the view stops", () => {
    const { handle } = playHandle(sharedEngine());
    const { scene } = handle;
    handle.dispose();
    handle.applyCommand({ type: "spawn", slotId: 4, actorGuid: "hero", classId: "Actor" });
    handle.applyCommand({ type: "assignMesh", slotId: 4, actorGuid: "hero", meshAssetGuid: null, meshKind: "box", castShadows: false });
    expect(scene.getMeshByName("actor-4")).toBeNull();
    const snapshot = new Float32Array(snapshotFloatCount(1));
    writeSnapshotHeader(snapshot, { frameId: 1, tickIndex: 1, actorCount: 1, scriptMs: 0, physicsMs: 0 });
    writeActorSlot(snapshot, 0, { slotId: 4, position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE });
    handle.pushSnapshot(snapshot);
    expect(handle.lastActorPositions()).toEqual([]);
  });

  it("drains accepted cold assignment sources before the final authoring fence completes", async () => {
    const { handle } = playHandle(sharedEngine());
    handle.applyCommand({ type: "spawn", slotId: 4, actorGuid: "hero", classId: "Actor" });
    handle.applyCommand({ type: "assignMesh", slotId: 4, actorGuid: "hero", meshAssetGuid: null, meshKind: "box", castShadows: false });
    const mesh = handle.scene.getMeshByName("actor-4")!;
    const predecessor = mesh.material;
    let prepared!: () => void;
    const preparation = new Promise<void>(resolve => { prepared = resolve; });
    let sourceReleases = 0;
    handle.setCommandSourceLoader!(async () => {
      await preparation;
      const release = await handle.acquireSceneSources({ materialDocuments: new Map([
        ["cold-material", createDefaultMaterialDocument("Cold Material")],
      ]) });
      return () => { sourceReleases++; release(); };
    });
    handle.applyCommand({ type: "assignMaterial", slotId: 4, materialAssetGuid: "cold-material" });
    handle.setGameTimePaused(true);
    let settled = false;
    const captured = handle.quiesceAuthoringRevision(11, new AbortController().signal).then(value => { settled = true; return value; });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(mesh.material).toBe(predecessor);
    prepared();
    await expect(captured).resolves.toEqual({ commandRevision: 11 });
    expect(mesh.material).not.toBe(predecessor);
    expect(mesh.material?.name).toContain("cold-material");
    expect(sourceReleases).toBe(0);
    handle.dispose();
    await handle.whenReleased();
    expect(sourceReleases).toBe(1);
  });

  it("rejects a final capture when a new command arrives during accepted source preparation", async () => {
    const { handle } = playHandle(sharedEngine());
    handle.applyCommand({ type: "spawn", slotId: 4, actorGuid: "hero", classId: "Actor" });
    handle.applyCommand({ type: "assignMesh", slotId: 4, actorGuid: "hero", meshAssetGuid: null, meshKind: "box", castShadows: false });
    let prepared!: () => void;
    const preparation = new Promise<void>(resolve => { prepared = resolve; });
    handle.setCommandSourceLoader!(async () => { await preparation; return () => {}; });
    handle.applyCommand({ type: "assignMaterial", slotId: 4, materialAssetGuid: "pending" });
    handle.setGameTimePaused(true);
    const captured = handle.quiesceAuthoringRevision(12, new AbortController().signal);
    const rejection = expect(captured).rejects.toThrow("arrived after the final capture fence");
    handle.applyCommand({ type: "setCursorVisible", visible: true, frameId: 9 });
    await rejection;
    // Cancelling a capture wait is not cancelling an already-owned asset load.
    prepared();
    await handle.whenEditorModelsReady();
  });

  it("reports accepted source load failures instead of capturing the predecessor visual", async () => {
    const { handle } = playHandle(sharedEngine());
    handle.applyCommand({ type: "spawn", slotId: 4, actorGuid: "hero", classId: "Actor" });
    handle.applyCommand({ type: "assignMesh", slotId: 4, actorGuid: "hero", meshAssetGuid: null, meshKind: "box", castShadows: false });
    const predecessor = handle.scene.getMeshByName("actor-4")!.material;
    handle.setCommandSourceLoader!(async () => { throw new Error("Missing cold source"); });
    handle.applyCommand({ type: "assignMaterial", slotId: 4, materialAssetGuid: "missing" });
    handle.setGameTimePaused(true);
    await expect(handle.quiesceAuthoringRevision(13, new AbortController().signal)).rejects.toThrow("Missing cold source");
    expect(handle.scene.getMeshByName("actor-4")!.material).toBe(predecessor);
  });

  it("routes cable frames through the shared Play/player command host and ignores retired actors", () => {
    const { handle } = playHandle(sharedEngine());
    const cable = { ...parseCableProperties({ numSegments: 2, numSides: 4, cableWidth: 0.4 }), simulationId: 11 };
    handle.applyCommand({ type: "assignMesh", slotId: 7, meshKind: "cable", meshAssetGuid: null, parts: [{ componentId: "rope", meshKind: "cable", meshAssetGuid: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], cable }] });
    handle.applyCommand({ type: "cableFrame", frameId: 1, data: new Float32Array([11, 3, -1, -1, 0, 0, 0, 0, 0, 0, 2, 5, 0, 3, 5, 0, 4, 5, 0]) });
    handle.scene.onBeforeRenderObservable.notifyObservers(handle.scene);
    const mesh = handle.scene.getMeshByName("actor-7|rope")!;
    expect(mesh.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(4.8);
    expect(mesh.getBoundingInfo().boundingBox.maximumWorld.x).toBeCloseTo(4);
    handle.applyCommand({ type: "despawn", slotId: 7, actorGuid: "actor" });
    expect(mesh.isDisposed()).toBe(true);
    expect(() => handle.applyCommand({ type: "cableFrame", frameId: 2, data: new Float32Array([11, 3, -1, -1, 0, 0, 0, 0, 0, 0, 20, 50, 0, 30, 50, 0, 40, 50, 0]) })).not.toThrow();
    expect(handle.scene.getMeshByName("actor-7|rope")).toBeNull();
  });

  /** A frozen clock the tests advance, so a hold's pause delay passes without waiting. */
  function frozenClock() {
    // A whole millisecond, so elapsed differences stay exact: from a fractional start, an advance that crosses a
    // power of two rounds down, and a hold measures 249.99… ms after advancing by the 250 ms pause delay.
    let now = Math.floor(performance.now());
    const spy = vi.spyOn(performance, "now").mockImplementation(() => now);
    handles.push({ dispose: () => spy.mockRestore() });
    return { advance: (ms: number) => { now += ms; } };
  }

  it("presents a load's first frame while earlier frames fill the GPU queue, and holds steady frames behind it", async () => {
    // GPU markers that never finish: frames queued before the load (software GL compiling their programs) keep the
    // Engine at its frames-in-flight limit. Before the fix the load's frame waited behind them until its deadline.
    const markers = vi.spyOn(gpuBusyProbe, "engineFrameMarkers").mockReturnValue((submitted) => ({ submitted, done: () => false, dispose: () => {} }));
    handles.push({ dispose: () => markers.mockRestore() });
    const engine = sharedEngine();
    const gate = engineFrameBackpressure(engine);
    for (let queued = 0; queued < 2; queued++) { gate.admit(); gate.frameEnd(); }
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, { sharedEngine: engine, playMode: true });
    handles.push(handle);
    await handle.prewarmSceneMaterials();
    const frame = () => {
      handle.scheduler.invalidate("manual");
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
    };
    const presented = handle.presentFirstFrame();
    frame();
    await presented;
    expect(handle.renderDiagnostics().presentation!.drawn).toBe(1);
    expect(gate.stats()).toMatchObject({ mode: 2, inFlight: 3, skipped: 0 });
    // A loaded view's steady frames still wait for the queue.
    frame();
    expect(handle.renderDiagnostics().presentation!.drawn).toBe(1);
    expect(gate.stats()).toMatchObject({ mode: 2, inFlight: 3, skipped: 1 });
  });

  /** A Play view with one actor, the poses, frames and Scene loads its host gives it, and a clock only the test advances. */
  function loadedPlayView(options: Parameters<typeof createEngine>[1] = {}) {
    const clock = frozenClock();
    const engine = sharedEngine();
    engine._features.supportCSM = true;
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const canvas = new FakeCanvas();
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true, ...options });
    handles.push(handle);
    handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "hero", classId: "Actor" });
    handle.applyCommand({ type: "assignMesh", slotId: 1, actorGuid: "hero", meshAssetGuid: null, meshKind: "box", castShadows: false });
    const pose = (x: number, frameId: number, controlVisible = true) => {
      const snapshot = new Float32Array(snapshotFloatCount(4));
      writeSnapshotHeader(snapshot, { frameId, tickIndex: frameId, actorCount: 2, scriptMs: 0, physicsMs: 0 });
      writeActorSlot(snapshot, 0, { slotId: 1, position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE });
      writeActorSlot(snapshot, 1, { slotId: 2, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: controlVisible ? SNAPSHOT_FLAG_VISIBLE | SNAPSHOT_FLAG_OVERLAY : SNAPSHOT_FLAG_OVERLAY });
      handle.pushSnapshot(snapshot);
    };
    /**
     * One frame: whether the view drew it at all, or kept its picture, whether the world drew with no clear over it
     * afterwards, and which Scene Layers did (`layers`) or drew under one (`hidden`).
     */
    const frame = async () => {
      let world = false;
      let covered = false;
      let layers: string[] = [];
      const hidden: string[] = [];
      const watched = handle.sceneLayerScenes().map(({ layerId, scene }) => ({ scene, observer: scene.onAfterRenderObservable.add(() => { layers.push(layerId); }) }));
      const { attempted } = handle.renderDiagnostics().presentation!;
      const rendered = handle.scene.onAfterRenderObservable.add(() => { world = true; covered = false; });
      const clear = vi.spyOn(engine, "clear").mockImplementation((color) => { if (color === handle.scene.clearColor) { covered = true; hidden.push(...layers); layers = []; } });
      handle.scheduler.invalidate("manual");
      engine.beginFrame(); renderViews(engine); engine.endFrame();
      await Promise.resolve();
      clear.mockRestore();
      handle.scene.onAfterRenderObservable.remove(rendered);
      for (const { scene, observer } of watched) scene.onAfterRenderObservable.remove(observer);
      return { layers, hidden, drew: handle.renderDiagnostics().presentation!.attempted > attempted, shown: world && !covered, x: handle.scene.getMeshByName("actor-1")!.position.x };
    };
    /** Loads a Scene through its presented frame; `realize` sends what its realization does. */
    const load = async (sceneLoadId: number, realize = () => {}) => {
      handle.applyCommand({ type: "activeScene", sceneAssetGuid: "level", sceneLoadId });
      realize();
      await handle.prewarmSceneMaterials();
      let loaded = false;
      const presented = handle.presentFirstFrame().then(() => { loaded = true; });
      const frames = [];
      while (!loaded) {
        frames.push(await frame());
        expect(frames.length).toBeLessThan(20);
      }
      await presented;
      return frames;
    };
    /** The commands that create a Scene Layer, of the loaded Scene or of no Scene. */
    const createLayer = (layerId: string, layerLoadId: number, owned: boolean) => {
      handle.applyCommand({ type: "sceneLayerLoading", layerId, layerLoadId, assetGuid: "layer-asset" });
      handle.applyCommand({ type: "sceneLayerCreate", layerId, assetGuid: "layer-asset", zOrder: 0, ownerSceneGuid: owned ? "level" : null, canvas: layerCanvas(900, 900) });
    };
    /** Draws a layer's first frame; answers the frames it took. */
    const presentLayer = async (layerId: string, layerLoadId: number) => {
      await handle.prewarmSceneMaterials({ layerId, layerLoadId });
      let ready = false;
      void handle.presentFirstFrame({ layerId, layerLoadId }).then(() => { ready = true; });
      const frames = [];
      while (!ready) {
        clock.advance(20);
        frames.push(await frame());
        expect(frames.length).toBeLessThan(20);
      }
      return frames;
    };
    /** Puts a control that fills the middle of the view on a layer. */
    const control = (layerId: string, part: Pick<Extract<CommandMessage, { type: "assignMesh" }>, "meshKind"> & Record<string, unknown>) => {
      handle.applyCommand({ type: "spawn", slotId: 2, actorGuid: "control", classId: "SceneLayerActor", sceneLayerId: layerId });
      handle.applyCommand({ type: "assignMesh", slotId: 2, actorGuid: "control", sceneLayerId: layerId, meshKind: part.meshKind, meshAssetGuid: null, hitTest: "block", hasButton: part.meshKind === "2dbutton",
        ...(part.meshKind === "2dbutton" ? {} : { parts: [{ componentId: "part", meshAssetGuid: null, parentId: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], ...part }] }) } as CommandMessage);
    };
    const begin = (sceneLoadId: number) => handle.applyCommand({ type: "sceneBegan", sceneAssetGuid: "level", sceneLoadId });
    /** Whether `whenWorldShown` has settled for a load. */
    const worldShown = (sceneLoadId: number) => {
      const state = { settled: false };
      void handle.whenWorldShown(sceneLoadId).then(() => { state.settled = true; });
      return state;
    };
    return { clock, engine, canvas, handle, pose, frame, load, createLayer, presentLayer, control, begin, worldShown };
  }

  it("draws the light of glowing Materials from the Scene load that brings one, and warns once of one a script brings later", async () => {
    const lamp: MaterialDocument = { ...createDefaultMaterialDocument("Lamp"), emitLight: { enabled: true, source: "emissive", color: [1, 0.5, 0], intensity: 2, range: 500 } };
    lamp.nodes.push({ id: "glow", type: "param.color", position: { x: 0, y: 0 }, properties: { name: "Glow", value: [1, 0.5, 0, 1] } });
    lamp.edges.push({ id: "glow", sourceNodeId: "glow", sourcePinId: "rgb", targetNodeId: lamp.nodes.find(({ type }) => type === "output.surface")!.id, targetPinId: "emissive" });
    const diagnostics: string[] = [];
    const { clock, engine, handle, load, pose, frame, begin } = loadedPlayView({ onMaterialDiagnostic: ({ code }) => diagnostics.push(code) });
    engine.createRawTexture3D = (data, width, height, _depth, ...rest) => engine.createRawTexture(data, width, height, rest[0], rest[1], rest[2], rest[3]);
    const light = () => handle.renderDiagnostics().rendererWork?.emissiveLight;
    const wear = () => handle.applyCommand({ type: "assignMaterial", slotId: 1, materialAssetGuid: "lamp" });
    await load(1);
    pose(0, 1);
    await frame();
    expect(light()).toBeUndefined();
    const release = await handle.acquireSceneSources({ materialDocuments: new Map([["lamp", lamp]]) }, {});
    wear();
    wear();
    await frame();
    expect(diagnostics).toEqual(["material.emitLight.late"]);
    expect(light()).toBeUndefined();
    await load(2, wear);
    pose(100, 2);
    await frame();
    // Begin Play puts the player far from the Scene's own camera, under the picture that still covers the world.
    (handle.scene.activeCamera as import("@babylonjs/core/Cameras/freeCamera").FreeCamera).position.set(0, 0, -500);
    begin(2);
    pose(100, 3);
    await frame();
    let shown = -1;
    bindEmissiveLight(handle.scene, { setTexture: () => {}, setFloat3: () => {}, setFloat4: (...values: unknown[]) => { shown = values[4] as number; } } as never);
    expect(shown).toBe(1);
    await frame();
    expect(light()).toMatchObject({ lights: 1, waiting: 0 });
    expect(diagnostics).toEqual(["material.emitLight.late"]);
    // A parameter a script sets gives the object a Material of its own, and changes its light; a second write does in place.
    for (const value of [[1, 0, 0, 1], [0, 0, 1, 1]]) {
      const { work } = light()!;
      handle.applyCommand({ type: "setMaterialParameter", slotId: 1, materialAssetGuid: "lamp", parameterName: "Glow", parameter: { kind: "color", value } } as CommandMessage);
      // The object keeps its picture until the Material of its own has its program.
      for (let drawn = 0, turns = 0; drawn < 2; turns++) {
        expect(turns).toBeLessThan(50);
        await new Promise((resolve) => setImmediate(resolve));
        clock.advance(20);
        if ((await frame()).drew) drawn++;
      }
      expect(light()!.lights).toBe(1);
      expect(light()!.work).toBeGreaterThan(work);
    }
    release();
  });

  it("shows a loaded world only from the frame that applies the pose sent before its game began, and keeps its picture until then", async () => {
    const { handle, pose, frame, load, begin, worldShown } = loadedPlayView();
    pose(0, 1);
    expect((await load(1)).some(({ shown }) => shown)).toBe(false);
    const first = worldShown(1);
    // Presented, and waiting for its game: a stale load's command shows nothing either.
    begin(7);
    expect(await frame()).toMatchObject({ drew: false, shown: false });
    expect(await frame()).toMatchObject({ drew: false, shown: false });
    expect(first.settled).toBe(false);
    // A paused start sends its pose with the frame id the load's own had.
    handle.setPaused(true);
    pose(5, 1);
    begin(1);
    expect(await frame()).toMatchObject({ drew: true, shown: true, x: 5 });
    expect(first.settled).toBe(true);
    handle.setPaused(false);
    expect((await frame()).shown).toBe(true);
    // The next Scene covers its own world again.
    expect((await load(2)).some(({ shown }) => shown)).toBe(false);
    const second = worldShown(2);
    await Promise.resolve();
    expect(second.settled).toBe(false);
    begin(2);
    pose(6, 2);
    expect((await frame()).shown).toBe(true);
    expect(second.settled).toBe(true);
  });

  it("keeps its picture through a late first tick, and draws again, the world still covered, only past a guard", async () => {
    const { clock, pose, frame, load, begin, worldShown } = loadedPlayView();
    pose(0, 1);
    await load(1);
    const shown = worldShown(1);
    // Native physics or fonts still loading at the start, or a long Begin Play.
    clock.advance(2000);
    expect((await frame()).drew).toBe(false);
    clock.advance(999);
    expect((await frame()).drew).toBe(false);
    clock.advance(1);
    expect(await frame()).toMatchObject({ drew: true, shown: false });
    expect(shown.settled).toBe(false);
    pose(5, 2);
    begin(1);
    expect(await frame()).toMatchObject({ drew: true, shown: true, x: 5 });
    expect(shown.settled).toBe(true);
  });

  it.each(["removed", "cleared"] as const)("keeps the picture again as a loading screen is %s after a start slower than the guard, until the world shows", async (change) => {
    const { clock, handle, pose, frame, load, createLayer, presentLayer, begin } = loadedPlayView();
    pose(0, 1);
    await load(1, () => { createLayer("hud", 1, true); createLayer("cover", 2, false); });
    await presentLayer("cover", 2);
    await presentLayer("hud", 1);
    // The game takes 4 s to its first tick, and no blocking load says why.
    clock.advance(3000);
    expect(await frame()).toMatchObject({ drew: true, shown: false, layers: ["cover"] });
    clock.advance(1000);
    // A picture asked for before the command must not draw what the command leaves.
    handle.scheduler.requestPausedFrame();
    handle.applyCommand(change === "removed" ? { type: "sceneLayerRemove", layerId: "cover" } : { type: "sceneLayerClear" });
    for (let count = 0; count < 10; count++) {
      expect((await frame()).drew).toBe(false);
      clock.advance(290);
    }
    pose(5, 2);
    begin(1);
    expect(await frame()).toMatchObject({ drew: true, shown: true, x: 5 });
  });

  it("does not keep the picture for a loading screen that goes while a blocking load holds the game, or of a lost context", async () => {
    const { clock, engine, handle, pose, frame, load, createLayer, presentLayer } = loadedPlayView();
    pose(0, 1);
    await load(1, () => { createLayer("first", 1, false); createLayer("second", 2, false); createLayer("third", 3, false); });
    handle.setSceneStreamingPaused(true);
    for (const [index, layerId] of ["first", "second", "third"].entries()) await presentLayer(layerId, index + 1);
    handle.applyCommand({ type: "sceneLayerRemove", layerId: "first" });
    clock.advance(20);
    pose(0, 2);
    expect(await frame()).toMatchObject({ drew: true, shown: false, layers: ["second", "third"] });
    handle.setSceneStreamingPaused(false);
    expect((await frame()).drew).toBe(false);
    engine.onContextLostObservable.notifyObservers(engine);
    engine.onContextRestoredObservable.notifyObservers(engine);
    handle.applyCommand({ type: "sceneLayerRemove", layerId: "second" });
    expect((await frame()).drew).toBe(true);
  });

  it("keeps its picture after its page was hidden, while the game stood still", async () => {
    const page = Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false, documentElement: { classList: { contains: () => false } } });
    vi.stubGlobal("document", page);
    handles.push({ dispose: () => vi.unstubAllGlobals() });
    const { clock, pose, frame, load } = loadedPlayView();
    pose(0, 1);
    await load(1);
    const show = (visibilityState: "hidden" | "visible") => { Object.assign(page, { visibilityState, hidden: visibilityState === "hidden" }); page.dispatchEvent(new Event("visibilitychange")); };
    show("hidden");
    clock.advance(60_000);
    show("visible");
    expect((await frame()).drew).toBe(false);
    clock.advance(3000);
    expect((await frame()).drew).toBe(true);
  });

  it("draws a blocking load's loading screen before the first tick at once, and keeps its picture from the load's end until the world shows", async () => {
    const { clock, handle, pose, frame, load, createLayer, presentLayer, begin } = loadedPlayView();
    pose(0, 1);
    await load(1, () => createLayer("hud", 1, true));
    await presentLayer("hud", 1);
    expect((await frame()).drew).toBe(false);
    handle.setSceneStreamingPaused(true);
    createLayer("loading", 2, false);
    expect((await presentLayer("loading", 2)).find(({ drew }) => drew)).toMatchObject({ shown: false, hidden: ["hud"], layers: ["loading"] });
    // However long it takes, what its loading screen changes draws, and neither the world nor its HUD shows.
    clock.advance(20_000);
    pose(0, 2);
    expect(await frame()).toMatchObject({ drew: true, shown: false, hidden: ["hud"], layers: ["loading"] });
    // The game removes it as the load ends.
    handle.setSceneStreamingPaused(false);
    handle.applyCommand({ type: "sceneLayerRemove", layerId: "loading" });
    expect((await frame()).drew).toBe(false);
    clock.advance(2900);
    expect((await frame()).drew).toBe(false);
    pose(5, 3);
    begin(1);
    expect(await frame()).toMatchObject({ drew: true, shown: true, x: 5, layers: ["hud"] });
  });

  it("draws the loading screen while Scenes stream in before the game begins, and keeps its picture from then until the world shows", async () => {
    const { clock, handle, pose, frame, load, createLayer, presentLayer, begin } = loadedPlayView();
    pose(0, 1);
    createLayer("loading", 1, false);
    await presentLayer("loading", 1);
    await load(1);
    const hold = (held: boolean, sceneLoadId = 1) => handle.applyCommand({ type: "sceneBeginHeld", sceneLoadId, held });
    expect((await frame()).drew).toBe(false);
    hold(true);
    clock.advance(20_000);
    pose(0, 2);
    expect(await frame()).toMatchObject({ drew: true, shown: false, layers: ["loading"] });
    // Late news of another load changes nothing.
    hold(false, 0);
    expect((await frame()).drew).toBe(true);
    hold(false);
    handle.applyCommand({ type: "sceneLayerRemove", layerId: "loading" });
    clock.advance(2900);
    expect((await frame()).drew).toBe(false);
    pose(5, 3);
    begin(1);
    expect(await frame()).toMatchObject({ drew: true, shown: true, x: 5 });
  });

  it("clears a covered world whose frame turned incoherent after it drew its output", async () => {
    const { clock, handle, pose, frame, load } = loadedPlayView();
    pose(0, 1);
    await load(1);
    clock.advance(3000);
    const { held } = handle.renderDiagnostics().presentation!;
    const changed = handle.scene.onBeforeRenderObservable.add(() => markSceneReadinessDirty(handle.scene));
    expect(await frame()).toMatchObject({ drew: true, shown: false });
    handle.scene.onBeforeRenderObservable.remove(changed);
    expect(handle.renderDiagnostics().presentation!.held).toBe(held + 1);
  });

  it("draws the Scene's own layers under the cover while the game waits for them to load, and shows them with the world", async () => {
    const { clock, handle, pose, frame, load, createLayer, presentLayer, begin } = loadedPlayView();
    pose(0, 1);
    await load(1, () => { createLayer("hud", 1, true); createLayer("cover", 2, false); });
    // Each load's first draw completes: the HUD's under the cover, the loading screen's in the picture.
    clock.advance(3200);
    const drawn = (frames: Awaited<ReturnType<typeof presentLayer>>) => frames.filter(({ drew }) => drew).at(-1);
    expect(drawn(await presentLayer("cover", 2))).toMatchObject({ shown: false, layers: ["cover"] });
    expect(drawn(await presentLayer("hud", 1))).toMatchObject({ shown: false, hidden: ["hud"], layers: ["cover"] });
    // The hold has its own time from the layer's frame on, however long the layer took.
    clock.advance(2900);
    expect((await frame()).drew).toBe(false);
    // One its Begin Play adds is none the game waits for.
    createLayer("later", 3, true);
    expect((await frame()).drew).toBe(false);
    handle.applyCommand({ type: "sceneLayerRemove", layerId: "cover" });
    begin(1);
    expect(await frame()).toMatchObject({ shown: true, layers: ["hud"], hidden: [] });
  });

  it("hides a Scene's own layers with its world as the game leaves it, and until a failed load's successor shows", async () => {
    const { handle, pose, frame, load, createLayer, presentLayer, begin } = loadedPlayView();
    pose(0, 1);
    await load(1, () => { createLayer("hud", 1, true); createLayer("cover", 2, false); });
    await presentLayer("cover", 2);
    await presentLayer("hud", 1);
    begin(1);
    expect((await frame()).layers).toEqual(["hud", "cover"]);
    handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "next", sceneLoadId: 2 });
    expect(await frame()).toMatchObject({ shown: false, layers: ["cover"] });
    handle.applyCommand({ type: "sceneLoadFailed", sceneAssetGuid: "next", sceneLoadId: 2, message: "Missing" });
    expect(await frame()).toMatchObject({ shown: false, layers: ["cover"] });
  });

  it("gives the Scene's own layers no input until a frame that shows them was presented", async () => {
    const events: string[] = [];
    const { canvas, clock, pose, frame, load, createLayer, presentLayer, control, begin } = loadedPlayView({ onSceneLayerPointer: ({ event }) => events.push(event) });
    const click = () => { canvas.emit("pointerdown", pointerAt(128, 128)); canvas.emit("pointerup", pointerAt(128, 128)); };
    await load(1, () => { createLayer("hud", 1, true); control("hud", { meshKind: "2dbutton" }); pose(0, 1); });
    await presentLayer("hud", 1);
    // Held, and drawing under the cover.
    await frame();
    click();
    clock.advance(10_000);
    expect((await frame()).drew).toBe(true);
    click();
    // Pressed before it shows and let go after: no click either.
    canvas.emit("pointerdown", pointerAt(128, 128));
    pose(0, 2);
    begin(1);
    expect(await frame()).toMatchObject({ shown: true, layers: ["hud"] });
    canvas.emit("pointerup", pointerAt(128, 128));
    expect(events).toEqual([]);
    click();
    expect(events).toEqual(["onMouseEnter", "onPressStart", "onPressEnd", "onClick"]);
  });

  it("gives the Scene's own layers no input while the frame that would show its world is held", async () => {
    const events: string[] = [];
    const { canvas, handle, pose, frame, load, createLayer, presentLayer, control, begin, worldShown } = loadedPlayView({ onSceneLayerPointer: ({ event }) => events.push(event) });
    const click = () => { canvas.emit("pointerdown", pointerAt(128, 128)); canvas.emit("pointerup", pointerAt(128, 128)); };
    await load(1, () => { createLayer("hud", 1, true); control("hud", { meshKind: "2dbutton" }); pose(0, 1); });
    await presentLayer("hud", 1);
    const shown = worldShown(1);
    // An Effect of the world still compiles: the frame is held, and the old picture stays.
    let ready = false;
    handle.scene.addIsReadyCheck({ isReady: () => ready });
    markSceneReadinessDirty(handle.scene);
    pose(0, 2);
    begin(1);
    expect(await frame()).toMatchObject({ drew: true, shown: false });
    click();
    expect({ settled: shown.settled, events }).toEqual({ settled: false, events: [] });
    ready = true;
    markSceneReadinessDirty(handle.scene);
    for (let count = 0; count < 20 && !shown.settled; count++) await frame();
    click();
    expect(events).toContain("onClick");
  });

  it.each(["removed", "hidden"] as const)("lets go of a loading screen's stick at once when the screen is %s while the picture is held", async (change) => {
    const axes = new Map<string, number>();
    const { canvas, handle, pose, frame, load, createLayer, presentLayer, control, begin } = loadedPlayView({ onTouchAxis: (id, value) => axes.set(id, value) });
    await load(1, () => { createLayer("cover", 1, false); control("cover", { meshKind: "2djoystick", joystick: parseJoystick2DProperties({ radius: 200, joystickRadius: 100, deadZone: 0 }) }); pose(0, 1); });
    // Loaded before the world presented, as a loading screen is: a blocked game lets it draw here.
    handle.setSceneStreamingPaused(true);
    await presentLayer("cover", 1);
    handle.setSceneStreamingPaused(false);
    expect((await frame()).drew).toBe(false);
    canvas.emit("pointerdown", pointerAt(128, 128));
    canvas.emit("pointermove", pointerAt(150, 128));
    // It shows, so it still works in the held picture.
    expect(axes.get("joystick-x")).toBeGreaterThan(0);
    if (change === "removed") handle.applyCommand({ type: "sceneLayerRemove", layerId: "cover" });
    else {
      pose(0, 2, false);
      expect((await frame()).drew).toBe(false);
    }
    // Before the first tick, which would read it.
    expect(axes.get("joystick-x")).toBe(0);
    canvas.emit("pointermove", pointerAt(160, 128));
    expect(axes.get("joystick-x")).toBe(0);
    begin(1);
    expect((await frame()).shown).toBe(true);
    expect(handle.ownsGamePointer(1)).toBe(false);
  });

  it("delivers a press and a release on a loading screen's control while the picture is held", async () => {
    const actions: string[] = [];
    const { canvas, handle, pose, frame, load, createLayer, presentLayer, control } = loadedPlayView({ onSceneLayerControl: ({ action }) => actions.push(action) });
    const classId = "2DCheckboxComponent";
    await load(1, () => { createLayer("cover", 1, false); control("cover", { meshKind: "2dcontrol", uiControl: { classId, properties: parseUIControl2DProperties(classId, { width: 400, height: 200 }) } }); pose(0, 1); });
    handle.setSceneStreamingPaused(true);
    await presentLayer("cover", 1);
    handle.setSceneStreamingPaused(false);
    canvas.emit("pointerdown", pointerAt(128, 128));
    expect((await frame()).drew).toBe(false);
    canvas.emit("pointerup", pointerAt(128, 128));
    expect(actions).toEqual(["focus", "change", "commit"]);
    expect(handle.ownsGamePointer(1)).toBe(false);
  });

  it.each(["a newer load", "its failure", "Stop"] as const)("waits for a covered world's first frame no longer than %s", async (ending) => {
    const { handle, pose, frame, load, worldShown } = loadedPlayView();
    pose(0, 1);
    await load(1);
    const shown = worldShown(1);
    await frame();
    expect(shown.settled).toBe(false);
    if (ending === "a newer load") handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "next", sceneLoadId: 2 });
    else if (ending === "its failure") handle.applyCommand({ type: "sceneLoadFailed", sceneAssetGuid: "level", sceneLoadId: 1, message: "Begin Play failed" });
    else handle.dispose();
    await Promise.resolve();
    expect(shown.settled).toBe(true);
    if (ending === "its failure") expect((await frame()).drew).toBe(true);
    // The load it asks for is over: nothing is left to wait for.
    const late = worldShown(1);
    await Promise.resolve();
    expect(late.settled).toBe(true);
    if (ending !== "a newer load") return;
    const next = worldShown(2);
    await Promise.resolve();
    expect(next.settled).toBe(false);
  });

  it("draws at once under the cover after a lost graphics context took the picture", async () => {
    const { engine, pose, frame, load, begin } = loadedPlayView();
    pose(0, 1);
    await load(1);
    expect((await frame()).drew).toBe(false);
    engine.onContextLostObservable.notifyObservers(engine);
    engine.onContextRestoredObservable.notifyObservers(engine);
    expect(await frame()).toMatchObject({ drew: true, shown: false });
    begin(1);
    // The view prepares its graph again first.
    for (let count = 0; count < 20 && !(await frame()).shown; count++) await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await frame()).shown).toBe(true);
  });

  /** A prewarmed Play view on `engine` whose drawn frames' times (`engine.getDeltaTime`, as effects read it) collect in `deltas`. */
  async function timedPlayView(engine: NullEngine, frameCap: number) {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true, frameCap });
    handles.push(handle);
    await handle.prewarmSceneMaterials();
    const deltas: number[] = [];
    let ratios = 0;
    handle.scene.onAfterRenderObservable.add(() => { deltas.push(engine.getDeltaTime()); ratios += handle.scene.getAnimationRatio(); });
    const line = () => handle.applyCommand({
      type: "debugDraw", kind: "line", duration: 1, color: { x: 1, y: 1, z: 1, w: 1 }, frameId: 1, start: { x: 0, y: 0, z: 0 }, end: { x: 1, y: 0, z: 0 },
    });
    return { handle, deltas, line, total: () => deltas.reduce((sum, delta) => sum + delta, 0), ratios: () => ratios };
  }

  /** The Engine's own frames on a 60 Hz display, measured by its performance monitor. */
  function displayFrames(engine: NullEngine) {
    let now = 10_000;
    const clocks = [vi.spyOn(performance, "now"), vi.spyOn(Date, "now")].map((clock) => clock.mockImplementation(() => now));
    handles.push({ dispose: () => { for (const clock of clocks) clock.mockRestore(); } });
    return (count: number, before = 0) => {
      now += before;
      for (let frame = 0; frame < count; frame++) {
        now += 1000 / 60;
        engine.beginFrame();
        engine._renderFrame();
        engine.endFrame();
      }
    };
  }

  it("gives each view's drawn frames the time since that view last drew, whatever its frame cap", async () => {
    const engine = sharedEngine();
    const capped = await timedPlayView(engine, 30);
    const free = await timedPlayView(engine, 0);
    // A new Play view turns the others off.
    capped.handle.setRegisterViewEnabled(true);
    const run = displayFrames(engine);
    run(60);
    for (const view of [capped, free]) view.deltas.length = 0;
    const ratios = [capped.ratios(), free.ratios()];
    run(60);
    expect(capped.deltas).toHaveLength(30);
    expect(free.deltas).toHaveLength(60);
    expect(capped.total()).toBeCloseTo(1000, 3);
    expect(free.total()).toBeCloseTo(1000, 3);
    // Particles step by the ratio: 60 of them a second.
    expect(capped.ratios() - ratios[0]!).toBeCloseTo(60, 3);
    expect(free.ratios() - ratios[1]!).toBeCloseTo(60, 3);
    // The Engine's own measurement stays its own.
    expect(engine.getDeltaTime()).toBeCloseTo(1000 / 60, 3);
    // A debug line lasts its second in both.
    for (const view of [capped, free]) {
      const before = view.handle.scene.meshes.length;
      view.line();
      expect(view.handle.scene.meshes.length).toBeGreaterThan(before);
      run(57);
      expect(view.handle.scene.meshes.length).toBeGreaterThan(before);
      run(6);
      expect(view.handle.scene.meshes.length).toBe(before);
    }
  });

  it("gives the frame after GPU backpressure the time it held back, up to a second", async () => {
    let busy = false;
    const markers = vi.spyOn(gpuBusyProbe, "engineFrameMarkers").mockReturnValue((submitted) => ({ submitted, done: () => !busy, dispose: () => {} }));
    handles.push({ dispose: () => markers.mockRestore() });
    const engine = sharedEngine();
    const { deltas } = await timedPlayView(engine, 0);
    const run = displayFrames(engine);
    run(10);
    const held = (frames: number) => {
      busy = true;
      run(4);
      deltas.length = 0;
      run(frames);
      expect(deltas).toEqual([]);
      busy = false;
      run(2);
      return deltas;
    };
    // One marker was queued already, so one of the four frames drew: the three held, three more and the frame that
    // draws again count, once.
    const [first, second] = held(3);
    expect(first).toBeCloseTo(7 * 1000 / 60, 3);
    expect(second).toBeCloseTo(1000 / 60, 3);
    expect(held(300)[0]).toBe(1000);
  });

  it.each([
    ["is paused", (handle: ReturnType<typeof createEngine>, away: boolean) => handle.setPaused(away)],
    ["is off screen", (handle: ReturnType<typeof createEngine>, away: boolean) => handle.scheduler.setVisible(!away)],
    ["is covered by a dialog", (handle: ReturnType<typeof createEngine>, away: boolean) => handle.scheduler.setObstructed(away)],
    ["has its view turned off", (handle: ReturnType<typeof createEngine>, away: boolean) => handle.setRegisterViewEnabled(!away)],
  ] as const)("keeps no time for a capped view while it %s", async (_case, setAway) => {
    const engine = sharedEngine();
    const { handle, deltas, total } = await timedPlayView(engine, 30);
    const run = displayFrames(engine);
    run(61);
    setAway(handle, true);
    deltas.length = 0;
    run(300);
    expect(deltas).toEqual([]);
    setAway(handle, false);
    run(60);
    expect(Math.max(...deltas)).toBeLessThan(2.01 * 1000 / 60);
    expect(total()).toBeGreaterThan(950);
    expect(total()).toBeLessThan(1000.01);
  });

  it("does not count the time the page was hidden", async () => {
    const engine = sharedEngine();
    for (const frameCap of [0, 30]) {
      const { handle, deltas } = await timedPlayView(engine, frameCap);
      const run = displayFrames(engine);
      run(61);
      deltas.length = 0;
      // No animation frame runs while the page is hidden: the first one after spans it.
      handle.scheduler.setDocumentVisible(false);
      handle.scheduler.setDocumentVisible(true);
      run(60, 5000);
      expect(Math.max(...deltas)).toBeLessThan(2.01 * 1000 / 60);
      expect(deltas.reduce((sum, delta) => sum + delta, 0)).toBeGreaterThan(950);
    }
  });

  it("pauses Play's game time but keeps drawing while the world view holds for compiling effects", async () => {
    const engine = sharedEngine();
    const clock = frozenClock();
    const holds: boolean[] = [];
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, { sharedEngine: engine, playMode: true, onCompileHold: (held) => holds.push(held) });
    handles.push(handle);
    await handle.prewarmSceneMaterials();
    void handle.presentFirstFrame().catch(() => {});
    const frame = () => {
      handle.scheduler.invalidate("manual");
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
    };
    // NullEngine links inside the call, so nothing stays pending; the world view's hold is the seam. A failing assertion must not leak the spy.
    const holding = vi.spyOn(SceneRenderCoordinator.prototype, "holdingForCompiles", "get").mockReturnValue(true);
    handles.push({ dispose: () => holding.mockRestore() });
    frame();
    // A brief hold costs no stop.
    expect(holds).toEqual([]);
    expect(isSceneGameTimePaused(handle.scene)).toBe(false);
    clock.advance(COMPILE_HOLD_PAUSE_DELAY_MS);
    frame();
    expect(holds).toEqual([true]);
    expect(isSceneGameTimePaused(handle.scene)).toBe(true);
    // A SceneLayer created mid-hold joins the pause instead of running its clock.
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    const layerScene = handle.sceneLayerScenes().find(layer => layer.layerId === "hud")!.scene;
    expect(isSceneGameTimePaused(layerScene)).toBe(true);
    // The frame that finds the effects ready must still draw.
    expect(handle.scheduler.shouldRender(Number.MAX_SAFE_INTEGER)).toBe(true);
    holding.mockReturnValue(false);
    frame();
    expect(holds).toEqual([true, false]);
    expect(isSceneGameTimePaused(handle.scene)).toBe(false);
    expect(isSceneGameTimePaused(layerScene)).toBe(false);
  });

  /**
   * A Play view on a driver that links effects in the background. While `ready` is false the scene fails its
   * strict readiness probe, and `linked` says whether the Effect behind that wait has finished compiling:
   * each time the scene turns unready its probe requests that Effect through `createEffect`, as a material does.
   */
  function playViewWithCompilingEffect() {
    const engine = sharedEngine();
    engine.getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0x91b1 };
    const clock = frozenClock();
    const holds: boolean[] = [];
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const effects = (engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects;
    const state = { ready: true, linked: true, error: "" };
    const effect = { isReady: () => state.linked, getCompilationError: () => state.error, getEngine: () => engine } as unknown as Effect;
    const create = engine.createEffect.bind(engine) as unknown as (...args: unknown[]) => Effect;
    // The driver boundary, under the Engine's own `createEffect` wrappers (Play installs them as it is created).
    vi.spyOn(engine, "createEffect").mockImplementation(((name: unknown, ...rest: unknown[]) =>
      name === "lit-variant" ? effect : create(name, ...rest)) as unknown as typeof engine.createEffect);
    const handle = createEngine(canvas, { sharedEngine: engine, playMode: true, onCompileHold: (held) => holds.push(held) });
    handles.push(handle);
    let requested = false;
    handle.scene.addIsReadyCheck({ isReady: () => {
      if (!state.ready && !requested) {
        requested = true;
        effects["lit-variant"] = effect;
        engine.createEffect("lit-variant", [], [], [], "");
      }
      return state.ready;
    } });
    const set = (change: Partial<typeof state>) => {
      if (change.ready === false) requested = false;
      Object.assign(state, change);
      markSceneReadinessDirty(handle.scene);
    };
    const frame = () => {
      handle.scheduler.invalidate("manual");
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
    };
    /** The first frame presents behind its load, which already pauses the game: effects compiling then raise no hold. */
    const presentFirstFrame = async (whileCompiling = false) => {
      await handle.prewarmSceneMaterials();
      if (whileCompiling) set({ ready: false, linked: false });
      const presented = handle.presentFirstFrame();
      if (whileCompiling) {
        frame();
        clock.advance(COMPILE_HOLD_PAUSE_DELAY_MS);
        frame();
        expect(holds).toEqual([]);
        set({ ready: true, linked: true });
      }
      frame();
      await presented;
    };
    return { handle, canvas, holds, set, frame, clock, presentFirstFrame };
  }

  it("draws again after a context restore when a preparation failed while the context was lost", async () => {
    const { handle, frame, presentFirstFrame } = playViewWithCompilingEffect();
    // The first override only establishes the quality baseline.
    handle.setLocalQualityOverrides({ postprocessing: { resolutionScale: 0.5 } });
    await presentFirstFrame();
    const drawn = () => handle.renderDiagnostics().presentation!.drawn;
    const settle = async (frames: number) => {
      for (let index = 0; index < frames; index++) {
        frame();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };
    // A resolution scale change rebuilds the view's graph; the context is lost while that preparation runs, and its
    // build fails as Babylon's texture creation does on a lost context, which latches the graph's failure.
    const build = vi.spyOn(FrameGraph.prototype, "buildAsync").mockRejectedValueOnce(new Error("Unable to create texture"));
    handles.push({ dispose: () => build.mockRestore() });
    handle.setLocalQualityOverrides({ postprocessing: { resolutionScale: 0.25 } });
    frame();
    const held = drawn();
    handle.engine.onContextLostObservable.notifyObservers(handle.engine);
    await vi.waitFor(() => expect(build).toHaveBeenCalled());
    await settle(4);
    expect(drawn()).toBe(held);
    handle.engine.onContextRestoredObservable.notifyObservers(handle.engine);
    for (let attempt = 0; attempt < 20 && drawn() === held; attempt++) await settle(1);
    expect(drawn()).toBeGreaterThan(held);
  });

  describe("a context restored while paused", () => {
    /**
     * Frames of the display, each with a turn for the view's preparation, until `atLeast` of them drew and `after` more
     * passed; answers how many drew.
     */
    async function framesDrawn(view: ReturnType<typeof playViewWithCompilingEffect>, atLeast = 0, after = 12) {
      const drawn = () => view.handle.renderDiagnostics().presentation!.drawn;
      const before = drawn();
      const run = async () => {
        view.clock.advance(20);
        view.frame();
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      for (let index = 0; index < 400 && drawn() - before < atLeast; index++) await run();
      for (let index = 0; index < after; index++) await run();
      return drawn() - before;
    }

    it.each([
      ["game time", (handle: EngineHandle) => handle.setGameTimePaused(true)],
      ["the view", (handle: EngineHandle) => handle.setPaused(true)],
    ] as const)("draws again while %s is paused, once its effects are ready again, and rests once nothing more comes back", async (_what, pause) => {
      const view = playViewWithCompilingEffect();
      const { handle, set } = view;
      await view.presentFirstFrame();
      pause(handle);
      expect(await framesDrawn(view)).toBe(0);
      handle.engine.onContextLostObservable.notifyObservers(handle.engine);
      set({ ready: false, linked: false });
      handle.engine.onContextRestoredObservable.notifyObservers(handle.engine);
      // The restored canvas is empty: the view asks until its effects have compiled again.
      expect(await framesDrawn(view)).toBe(0);
      set({ ready: true, linked: true });
      expect(await framesDrawn(view, 1)).toBeGreaterThan(1);
      // Six seconds on nothing has compiled for five: the paused view rests.
      await framesDrawn(view, 0, 300);
      expect(await framesDrawn(view)).toBe(0);
    });

    it("draws again until a Scene Layer that was left out of the frame is ready", async () => {
      const view = playViewWithCompilingEffect();
      const { handle } = view;
      await view.presentFirstFrame();
      handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
      const layerScene = handle.sceneLayerScenes().find((layer) => layer.layerId === "hud")!.scene;
      let ready = true;
      layerScene.addIsReadyCheck({ isReady: () => ready });
      handle.setGameTimePaused(true);
      expect(await framesDrawn(view)).toBe(0);
      handle.engine.onContextLostObservable.notifyObservers(handle.engine);
      ready = false;
      markSceneReadinessDirty(layerScene);
      handle.engine.onContextRestoredObservable.notifyObservers(handle.engine);
      // The world draws; the layer's own effects still compile, so the view keeps asking.
      expect(await framesDrawn(view, 4)).toBeGreaterThan(4);
      // However long that takes.
      await framesDrawn(view, 0, 300);
      expect(await framesDrawn(view)).toBe(12);
      ready = true;
      markSceneReadinessDirty(layerScene);
      // Its own graph prepares again first; then a frame has everything, and the paused view rests after a while.
      expect(await framesDrawn(view, 1, 40)).toBeGreaterThan(0);
      await framesDrawn(view, 0, 300);
      expect(await framesDrawn(view)).toBe(0);
    }, 30_000);
  });

  it("pauses Play's game time but keeps drawing while an effect compiles mid-session, until a frame draws", async () => {
    const { handle, holds, set, frame, clock, presentFirstFrame } = playViewWithCompilingEffect();
    await presentFirstFrame(true);
    expect(holds).toEqual([]);
    // A light switches on: the view keeps its last image, and the game waits once the hold is no longer brief.
    set({ ready: false, linked: false });
    frame();
    expect(holds).toEqual([]);
    expect(isSceneGameTimePaused(handle.scene)).toBe(false);
    clock.advance(COMPILE_HOLD_PAUSE_DELAY_MS);
    frame();
    expect(holds).toEqual([true]);
    expect(isSceneGameTimePaused(handle.scene)).toBe(true);
    // The frame that finds the effects ready must still draw.
    expect(handle.scheduler.shouldRender(Number.MAX_SAFE_INTEGER)).toBe(true);
    // The picture is still frozen once the effect has linked, so the game keeps waiting.
    set({ linked: true });
    frame();
    expect(holds).toEqual([true]);
    expect(isSceneGameTimePaused(handle.scene)).toBe(true);
    set({ ready: true });
    frame();
    expect(holds).toEqual([true, false]);
    expect(isSceneGameTimePaused(handle.scene)).toBe(false);
  });

  it("counts each held Play frame under the reason the world view gave, and nothing for a drawn frame", async () => {
    const { handle, set, frame, presentFirstFrame } = playViewWithCompilingEffect();
    await presentFirstFrame();
    const presentation = () => handle.renderDiagnostics().presentation!;
    const { drawn, held } = presentation();
    expect(presentation().heldReasons).toEqual({});
    // A light switches on: its variant is not ready, so the world view holds its last image.
    set({ ready: false, linked: false });
    frame();
    frame();
    expect(presentation()).toMatchObject({ drawn, held: held + 2, heldReasons: { "Scene is not ready to render.": 2 } });
    set({ ready: true, linked: true });
    frame();
    expect(presentation()).toMatchObject({ drawn: drawn + 1, held: held + 2, heldReasons: { "Scene is not ready to render.": 2 } });
  });

  it("keeps the frames in which a Spawn Emitter creates and disposes its Emitters, after the world has drawn", async () => {
    // The Feature Test main scene's surface sparks play a flash from each dying particle (Spawn Emitter). The particle
    // service creates each spawned Emitter, and disposes a drained one, in the Scene's after-render observers: after the
    // world's graph has drawn, so they cannot change that frame's image, and must not discard it ("World readiness
    // changed during the draw.").
    const engine = sharedEngine();
    // A 100 ms frame clock, so a spawned Emitter runs its Duration and drains within a few frames.
    vi.spyOn(engine, "getDeltaTime").mockReturnValue(100);
    const graph = createDefaultParticleGraphDocument();
    graph.materialGuid = "sparks";
    // A Spawn Emitter whose Condition always fires, spliced into the default graph's spine.
    graph.nodes.push(
      { id: "spawn", type: "trigger.spawn", position: { x: 0, y: 0 }, properties: { emitterGuid: "flash", limit: 2, minInterval: 0, inheritVelocity: false } },
      { id: "one", type: "const.float", position: { x: 0, y: 0 }, properties: { value: [1] } },
    );
    graph.edges = graph.edges.filter((edge) => edge.id !== "e-velocity-color");
    graph.edges.push(
      { id: "e-velocity-spawn", sourceNodeId: "velocity", sourcePinId: "out", targetNodeId: "spawn", targetPinId: "particle" },
      { id: "e-spawn-color", sourceNodeId: "spawn", sourcePinId: "out", targetNodeId: "updateColor", targetPinId: "particle" },
      { id: "e-one-spawn", sourceNodeId: "one", sourcePinId: "out", targetNodeId: "spawn", targetPinId: "condition" },
    );
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine, playMode: true,
      materialDocuments: new Map([["sparks", createDefaultMaterialDocument("Sparks", "particle")]]),
      particleLibrary: {
        emitters: new Map<string, ParticleLibraryEmitter>([
          ["surface", { kind: "graph", document: graph }],
          ["flash", { kind: "basic", payload: normalizeParticleEmitterPayload({
            emitter: { loop: "once", duration: 0.2, capacity: 16 }, spawn: { rate: { mode: "constant", value: 30 } },
            initialize: { lifetime: { mode: "constant", value: 0.1 } }, render: { materialGuid: "sparks" },
          }) }],
        ]),
        systems: new Map([["system", { ...createDefaultParticleSystemPayload(), emitterGuids: ["surface"] }]]),
      },
    });
    handles.push(handle);
    handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "surface", classId: "Actor" });
    handle.applyCommand({ type: "assignParticle", slotId: 1, actorGuid: "surface", componentId: "particle", particleSystemGuid: "system" });
    const frame = async () => {
      handle.scheduler.invalidate("manual");
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
      // Material bindings settle between frames.
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    await handle.prewarmSceneMaterials();
    let presented = false;
    const pending = handle.presentFirstFrame().then(() => { presented = true; });
    for (let index = 0; index < 20 && !presented; index++) await frame();
    await pending;
    const spawns = () => handle.scene.meshes.filter((mesh) => mesh.name.startsWith("particleSpawn:"));
    // Steady frames until the surface plays (its Material binds after the load) and spawns its first flash.
    for (let index = 0; index < 20 && !spawns().length; index++) await frame();
    const presentation = () => handle.renderDiagnostics().presentation!;
    const before = presentation();
    let spawned = 0;
    let disposed = 0;
    let live = new Set<AbstractMesh>(spawns());
    for (let index = 0; index < 30; index++) {
      await frame();
      const now = new Set(spawns());
      for (const mesh of now) if (!live.has(mesh)) spawned++;
      for (const mesh of live) if (!now.has(mesh)) disposed++;
      live = now;
    }
    const after = presentation();
    expect({ spawned: spawned > 1, disposed: disposed > 1, drawn: after.drawn - before.drawn, held: after.held - before.held, heldReasons: after.heldReasons })
      .toEqual({ spawned: true, disposed: true, drawn: 30, held: 0, heldReasons: before.heldReasons });
  });

  it("does not pause Play for a hold that ends within the pause delay, and restarts the delay for the next one", async () => {
    const { handle, holds, set, frame, clock, presentFirstFrame } = playViewWithCompilingEffect();
    await presentFirstFrame();
    set({ ready: false, linked: false });
    frame();
    clock.advance(COMPILE_HOLD_PAUSE_DELAY_MS - 1);
    frame();
    expect(isSceneGameTimePaused(handle.scene)).toBe(false);
    set({ ready: true, linked: true });
    frame();
    // The next hold is brief on its own, however long ago the last one began.
    set({ ready: false, linked: false });
    frame();
    clock.advance(COMPILE_HOLD_PAUSE_DELAY_MS - 1);
    frame();
    expect(holds).toEqual([]);
    expect(isSceneGameTimePaused(handle.scene)).toBe(false);
  });

  it("stops game time for a hold without leaving pointer lock, which only a real pause does", async () => {
    const { handle, canvas, holds, set, frame, clock, presentFirstFrame } = playViewWithCompilingEffect();
    await presentFirstFrame();
    const exitPointerLock = vi.fn();
    Object.assign(canvas, { ownerDocument: { pointerLockElement: canvas, exitPointerLock } });
    set({ ready: false, linked: false });
    frame();
    clock.advance(COMPILE_HOLD_PAUSE_DELAY_MS);
    frame();
    expect(holds).toEqual([true]);
    expect(isSceneGameTimePaused(handle.scene)).toBe(true);
    expect(exitPointerLock).not.toHaveBeenCalled();
    set({ ready: true });
    frame();
    handle.setGameTimePaused(true);
    expect(exitPointerLock).toHaveBeenCalledOnce();
  });

  it("releases a compile hold when the Engine is disposed, so a host never keeps its rendering pause", async () => {
    const { handle, holds, set, frame, clock, presentFirstFrame } = playViewWithCompilingEffect();
    await presentFirstFrame();
    set({ ready: false, linked: false });
    frame();
    clock.advance(COMPILE_HOLD_PAUSE_DELAY_MS);
    frame();
    expect(holds).toEqual([true]);
    handle.dispose();
    expect(holds).toEqual([true, false]);
    // Disposing again changes nothing.
    handle.dispose();
    expect(holds).toEqual([true, false]);
  });

  it("keeps manual Pause and blocking streaming pauses independent", () => {
    const { handle } = playHandle(sharedEngine());
    expect(handle.scheduler.shouldRender(0)).toBe(true);
    handle.setSceneStreamingPaused(true);
    expect(handle.scheduler.shouldRender(0)).toBe(false);
    handle.setPaused(true);
    handle.setSceneStreamingPaused(false);
    expect(handle.scheduler.shouldRender(0)).toBe(false);
    handle.setSceneStreamingPaused(true);
    handle.setPaused(false);
    expect(handle.scheduler.shouldRender(0)).toBe(false);
    handle.setSceneStreamingPaused(false);
    expect(handle.scheduler.shouldRender(0)).toBe(true);
  });

  it("admits one explicit render-only redraw without clearing other pause reasons", () => {
    const { handle } = playHandle(sharedEngine());
    expect(handle.requestPausedRedraw().accepted).toBe(false);
    handle.setGameTimePaused(true);
    expect(handle.scheduler.shouldRender(0)).toBe(false);
    expect(handle.requestPausedRedraw()).toEqual({ accepted: true });
    expect(handle.scheduler.shouldRender(0)).toBe(true);
    handle.scheduler.noteRendered(0);
    expect(handle.scheduler.shouldRender(1)).toBe(false);
    handle.setPaused(true);
    handle.setGameTimePaused(false);
    expect(handle.scheduler.shouldRender(1)).toBe(false);
    handle.setPaused(false);
    expect(handle.scheduler.shouldRender(1)).toBe(true);
  });

  it("refuses paused redraw for an unpaused GPU owner and admits its frozen buffers", () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getCaps").mockReturnValue({ ...engine.getCaps(), supportTransformFeedbacks: true });
    const { handle } = playHandle(engine);
    const system = new GPUParticleSystem("Live GPU Emitter", { capacity: 8 }, handle.scene);
    system.emitter = Vector3.Zero();
    system.start(0);
    handle.setGameTimePaused(true);
    expect(handle.requestPausedRedraw()).toMatchObject({ accepted: false, reason: expect.stringContaining("Live GPU Emitter") });
    expect(handle.scheduler.shouldRender(0)).toBe(false);
    system.paused = true;
    expect(handle.requestPausedRedraw()).toEqual({ accepted: true });
    system.dispose();
  });

  it("captures a coherent paused presentation, excludes held attempts and refuses concurrent profiling", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    handle.setGameTimePaused(true);
    let ready = false;
    handle.scene.addIsReadyCheck({ isReady: () => ready });
    markSceneReadinessDirty(handle.scene);
    const frame = () => { engine.beginFrame(); renderViews(engine); engine.endFrame(); };
    let delivered = false;
    const requested = handle.captureFrame().then((report) => { delivered = true; return report; });
    expect(() => handle.observePerformance(() => {})).toThrow("frame capture");
    frame();
    await Promise.resolve();
    expect(delivered).toBe(false);
    expect(handle.renderDiagnostics().presentation!.copied).toBe(0);
    ready = true;
    frame();
    const report = await requested;
    expect(report.frame).toMatchObject({ tickId: 0, viewId: handle.scene.uniqueId });
    expect(report.stages.some((stage) => stage.kind === "composition" && stage.name === "World output" && stage.completed)).toBe(true);
    expect(handle.scheduler.shouldRender(performance.now())).toBe(false);
    const release = handle.observePerformance(() => {});
    await expect(handle.captureFrame()).rejects.toThrow("performance recording");
    release();
    const cancelled = expect(handle.captureFrame()).rejects.toThrow("disposed");
    handle.dispose();
    await cancelled;
  });

  it("compiles blending water bodies' variants once, with Blend, before the first frame's update", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    const west = waterMesh.createWaterMesh(handle.scene, "west", normalizeWaterBody({ width: 24, length: 24, resolution: 24 }), undefined, builtInWaterMaterial(handle.scene));
    // Water draws the starter's water variant, so the load prepares that, not the starter.
    expect(west.material).not.toBe(builtInWaterMaterial(handle.scene));
    expect(waterVariantBase(west.material)).toBe(builtInWaterMaterial(handle.scene));
    // Within the blend distance of the first body: both blend once the water update has seen them.
    waterMesh.createWaterMesh(handle.scene, "east", normalizeWaterBody({ width: 24, length: 24, resolution: 24 }), undefined, builtInWaterMaterial(handle.scene)).position.set(16, 0.5, 0);
    const compiled = () => compiledGraphWater(engine);
    await handle.prewarmSceneMaterials();
    const afterLoad = compiled();
    expect(afterLoad.length).toBeGreaterThan(0);
    for (const defines of afterLoad) expect(defines).toMatch(/^#define HAPTIC_WATER_BLEND$/m);
    // The first frame's update finds nothing left to change, so no pass compiles a second variant.
    for (let index = 0; index < 2; index++) { engine.beginFrame(); renderViews(engine); engine.endFrame(); }
    expect(compiled()).toEqual(afterLoad);
  });

  /**
   * Two water assets that sample no scene copy, so their bodies draw in the main pass and a graph that is already
   * prepared probes one as soon as it appears. "glitter" is a second asset with more whitecaps.
   */
  const waterAssets = () => {
    const calm = { ...createDefaultWaterDefinition(), refraction: 0, objectReflections: false };
    return new Map([["calm", calm], ["glitter", { ...calm, crestFoam: 0.5 }]]);
  };

  /** Frames with time for the graph's asynchronous preparation to finish in between. */
  async function settleFrames(engine: NullEngine, count = 6): Promise<void> {
    for (let index = 0; index < count; index++) {
      engine.beginFrame(); renderViews(engine); engine.endFrame();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  /** The defines of every built-in water graph effect (`builtInWaterMaterial`) the Engine has compiled so far. */
  function compiledGraphWater(engine: NullEngine): string[] {
    return Object.values((engine as unknown as { _compiledEffects: Record<string, { defines?: string }> })._compiledEffects)
      .map((effect) => effect.defines ?? "").filter((defines) => /^#define HAPTIC_WATER_SURFACE$/m.test(defines));
  }

  /**
   * Every built-in water graph variant compiled while `work` runs, with the render pass that asked for it: one per new
   * define set, as Babylon shares an equal variant. Effects the Engine replaces are dropped from its cache, so this, not
   * the cache, shows a variant that compiled and was superseded within a frame.
   */
  async function waterCompilesDuring(engine: NullEngine, work: () => Promise<void>): Promise<{ defines: string; pass: number }[]> {
    const compiles: { defines: string; pass: number }[] = [];
    const seen = new WeakSet(Object.values((engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects));
    const create = engine.createEffect.bind(engine) as unknown as (...args: unknown[]) => Effect;
    const spy = vi.spyOn(engine, "createEffect").mockImplementation(((...args: unknown[]) => {
      const effect = create(...args);
      if (!seen.has(effect) && /^#define HAPTIC_WATER_SURFACE$/m.test(effect.defines)) compiles.push({ defines: effect.defines, pass: engine.currentRenderPassId });
      seen.add(effect);
      return effect;
    }) as unknown as typeof engine.createEffect);
    try { await work(); } finally { spy.mockRestore(); }
    return compiles;
  }

  /**
   * The new body blends its neighbour too, so every variant both draw changes: a compile without Blend would be one
   * nothing draws once the water update has seen them.
   */
  function expectEveryCompileBlends(compiles: readonly { defines: string; pass: number }[]): void {
    expect(compiles.length).toBeGreaterThan(0);
    expect(compiles.filter(({ defines }) => !/^#define HAPTIC_WATER_BLEND$/m.test(defines)).map(({ pass }) => pass)).toEqual([]);
  }

  it("compiles a water body added beside another once, with Blend, though no prewarm runs", async () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(handle);
    handle.setMeshAssets({ waters: waterAssets() });
    const lake = (id: string, assetGuid: string, x: number) => createActor(id, id, {
      transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ id: `${id}-water`, classId: "WaterLakeComponent", properties: { assetGuid, width: 24, length: 24, resolution: 24 } }],
    });
    handle.loadScene({ ...createDefaultScene(), actors: [lake("west", "calm", 0)] });
    await handle.prewarmSceneMaterials();
    await settleFrames(engine);
    expect(compiledGraphWater(engine).length).toBeGreaterThan(0);
    // The editor's Drop and Inspector edits reach the viewport as `loadScene` with the next document, with no prewarm.
    // The new lake sits within the blend distance, so both draw with Blend once the water update has seen them.
    const compiles = await waterCompilesDuring(engine, async () => {
      handle.loadScene({ ...createDefaultScene(), actors: [lake("west", "calm", 0), lake("east", "glitter", 16)] });
      await settleFrames(engine);
    });
    expectEveryCompileBlends(compiles);
  });

  // Without a fog volume the render loop's settle covers the published water; with one, publication waits for the graph's
  // preparation, which probes before any frame runs, so the handler's own settle after publication is what counts.
  it.each([false, true])("compiles a streamed water body once, with Blend, beside a settled one (fog volume: %s)", async (fog) => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    handle.setMeshAssets({ waters: waterAssets() });
    const lake = (slotId: number, assetGuid: string, x: number, stream?: boolean) => {
      const actorGuid = `lake-${slotId}`;
      handle.applyCommand({ type: "spawn", slotId, actorGuid, classId: "Actor", ...(stream ? { sceneStreamActorGuid: "stream", streamLoadId: 1 } : {}) });
      handle.applyCommand({ type: "assignMesh", slotId, actorGuid, meshAssetGuid: assetGuid, meshKind: "water", parts: [{
        componentId: "water", meshKind: "water", meshAssetGuid: assetGuid, parentId: null, position: [x, 0, 0],
        rotation: [0, 0, 0, 1], scale: [1, 1, 1], water: normalizeWaterBody({ assetGuid, width: 24, length: 24, resolution: 24 }),
      }] });
    };
    const pose = (slots: readonly number[], frameId: number) => {
      const snapshot = new Float32Array(snapshotFloatCount(8));
      writeSnapshotHeader(snapshot, { frameId, tickIndex: frameId, actorCount: slots.length, scriptMs: 0, physicsMs: 0 });
      slots.forEach((slotId, index) => writeActorSlot(snapshot, index, { slotId, position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE }));
      handle.pushSnapshot(snapshot);
    };
    lake(3, "calm", 0);
    pose([3], 1);
    await handle.prewarmSceneMaterials();
    await settleFrames(engine);
    expect(compiledGraphWater(engine).length).toBeGreaterThan(0);
    handle.applyCommand({ type: "sceneStreamLoading", actorGuid: "stream", streamLoadId: 1 });
    const compiles = await waterCompilesDuring(engine, async () => {
      lake(4, "glitter", 16, true);
      if (fog) handle.applyCommand({ type: "setFogVolumes", slotId: 4, actorId: "lake-4", volumes: fogVolumeBindings([{ id: "fog", classId: "FogVolumeComponent", properties: {} }]) });
      await handle.prepareSceneStream([4], new AbortController().signal, undefined, { actorGuid: "stream", streamLoadId: 1 });
      handle.applyCommand({ type: "sceneStreamBegan", actorGuid: "stream", streamLoadId: 1 });
      pose([3, 4], 2);
      await settleFrames(engine);
    });
    expectEveryCompileBlends(compiles);
  });

  it("leaves water that spawns while the world loads to the load's own settle, not to the frames that only draw a layer", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    handle.applyCommand({ type: "sceneLayerLoading", layerId: "global", layerLoadId: 1, assetGuid: "overlay" });
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "global", assetGuid: "overlay", zOrder: 1, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    const layer = engine.scenes.at(-1)!;
    await handle.prewarmSceneMaterials({ layerId: "global", layerLoadId: 1 });
    const layerFrames = vi.fn();
    layer.onAfterRenderObservable.add(layerFrames);
    const release = handle.scheduler.acquireObstruction();
    handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "next", sceneLoadId: 2 });
    const first = handle.presentFirstFrame({ layerId: "global", layerLoadId: 1 });
    // Spawn batches keep arriving while the loading world draws nothing; the ready layer keeps drawing meanwhile.
    waterMesh.createWaterMesh(handle.scene, "lake", normalizeWaterBody({ width: 8, length: 8, resolution: 8 }), undefined, builtInWaterMaterial(handle.scene));
    const settle = vi.spyOn(waterMesh, "settleSceneWater");
    renderViews(engine);
    engine.onEndFrameObservable.notifyObservers(engine);
    await first;
    expect(layerFrames).toHaveBeenCalledTimes(1);
    expect(settle).not.toHaveBeenCalled();
    release();
  });

  it("keeps drawing a new layer whose first frame is on screen while that frame's fence waits", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    // The game draws every frame, as a running one does; the cadence that spaces frames while an owner loads reads the
    // clock, which these back-to-back frames do not advance.
    vi.spyOn(handle.scheduler, "shouldRenderReadyOwners").mockReturnValue(true);
    const frame = () => { handle.scheduler.invalidate("asset"); engine.beginFrame(); renderViews(engine); engine.endFrame(); };
    await handle.prewarmSceneMaterials();
    const world = handle.presentFirstFrame();
    frame();
    await world;
    handle.applyCommand({ type: "sceneLayerLoading", layerId: "menu", layerLoadId: 1, assetGuid: "menu-asset" });
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "menu", assetGuid: "menu-asset", zOrder: 1, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    const layer = handle.sceneLayerScenes().find((entry) => entry.layerId === "menu")!.scene;
    await handle.prewarmSceneMaterials({ layerId: "menu", layerLoadId: 1 });
    let layerFrames = 0;
    layer.onAfterRenderObservable.add(() => { layerFrames += 1; });
    let worldFrames = 0;
    handle.scene.onAfterRenderObservable.add(() => { worldFrames += 1; });
    let waiting = true;
    let complete!: () => void;
    const submitted = vi.spyOn(presentation, "submitPresentedFrame").mockImplementation((_engine, draw) => {
      draw();
      return { completed: new Promise<void>((resolve) => { complete = resolve; }), cancel: () => {}, fenceWaiting: () => waiting };
    });
    try {
      let presented = false;
      const first = handle.presentFirstFrame({ layerId: "menu", layerLoadId: 1 }).then(() => { presented = true; });
      frame();
      expect([worldFrames, layerFrames]).toEqual([1, 1]);
      // The driver has not signalled the first frame's fence: the world goes on drawing, and the layer with it.
      frame();
      frame();
      expect([worldFrames, layerFrames]).toEqual([3, 3]);
      expect(submitted).toHaveBeenCalledTimes(1);
      expect(presented).toBe(false);
      waiting = false;
      complete();
      await first;
      frame();
      expect([worldFrames, layerFrames]).toEqual([4, 4]);
    } finally {
      submitted.mockRestore();
    }
  });

  function renderViews(engine: NullEngine) {
    if (!engine.getRenderingCanvas())
      vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(new FakeCanvas() as unknown as HTMLCanvasElement);
    return engine._renderViews();
  }

  it("uploads the Texture a Noise node reads back uncompressed, whatever the one Materials sample is", async () => {
    const engine = sharedEngine();
    const upload = vi.spyOn(engine, "createTexture");
    const graph = createDefaultParticleGraphDocument();
    graph.materialGuid = "smoke";
    graph.nodes.push({ id: "noise", type: "update.noise", position: { x: 0, y: 0 }, properties: { textureGuid: "clouds" } });
    graph.edges = graph.edges.filter((edge) => edge.id !== "e-velocity-color");
    graph.edges.push(
      { id: "e-velocity-noise", sourceNodeId: "velocity", sourcePinId: "out", targetNodeId: "noise", targetPinId: "particle" },
      { id: "e-noise-color", sourceNodeId: "noise", sourcePinId: "out", targetNodeId: "updateColor", targetPinId: "particle" },
    );
    const clouds = ktx2HeaderBytes(4, 4);
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine, playMode: true, textureBytes: new Map([["clouds", clouds]]),
      materialDocuments: new Map([["smoke", createDefaultMaterialDocument("Smoke", "particle")]]),
      particleLibrary: {
        emitters: new Map<string, ParticleLibraryEmitter>([["fire", { kind: "graph", document: graph }]]),
        systems: new Map([["system", { ...createDefaultParticleSystemPayload(), emitterGuids: ["fire"] }]]),
      },
    });
    handles.push(handle);
    /** The loader options of each KTX2 upload since the last look: the decoder's per-texture choices. */
    const uploads = () => upload.mock.calls.splice(0).filter((args) => args.includes("image/ktx2"))
      .map((args) => args.find((arg) => typeof arg === "object" && arg !== null && "forceRGBA" in arg) ?? null);
    handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "fire", classId: "Actor" });
    handle.applyCommand({ type: "assignParticle", slotId: 1, actorGuid: "fire", componentId: "particle", particleSystemGuid: "system" });
    expect(uploads()).toEqual([{ forceRGBA: true }]);
    // Whoever samples the same Texture gets an upload of its own, in the device's block format.
    const lease = acquireMaterialTexture(handle.resourceCache, "clouds", engine, clouds);
    expect(uploads()).toEqual([null]);
    lease!.release();
  });

  it("runs a spawned effect's Pre Warm where its actor is and at its scale, once the actor's first pose is in", async () => {
    const engine = sharedEngine();
    // The sun's cascaded shadow map, which the actors' boxes ask for.
    engine._features.supportCSM = true;
    const graph = createDefaultParticleGraphDocument();
    graph.materialGuid = "smoke";
    graph.settings.prewarm = 1;
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine, playMode: true,
      materialDocuments: new Map([["smoke", createDefaultMaterialDocument("Smoke", "particle")]]),
      particleLibrary: {
        emitters: new Map<string, ParticleLibraryEmitter>([["campfire", { kind: "graph", document: graph }]]),
        systems: new Map([["system", { ...createDefaultParticleSystemPayload(), emitterGuids: ["campfire"], space: "world" }]]),
      },
    });
    handles.push(handle);
    const spawn = (slotId: number) => {
      handle.applyCommand({ type: "spawn", slotId, actorGuid: `fire-${slotId}`, classId: "Actor" });
      handle.applyCommand({ type: "assignMesh", slotId, meshKind: "box", meshAssetGuid: null });
      handle.applyCommand({ type: "assignParticle", slotId, actorGuid: `fire-${slotId}`, componentId: "particle", particleSystemGuid: "system" });
    };
    /** The poses of actors 0 to `count` - 1: each 100 m further along X, and at scale 2. */
    const pose = (frameId: number, count: number) => {
      const snapshot = new Float32Array(snapshotFloatCount(8));
      writeSnapshotHeader(snapshot, { frameId, tickIndex: frameId, actorCount: count, scriptMs: 0, physicsMs: 0 });
      for (let slotId = 0; slotId < count; slotId++) {
        writeActorSlot(snapshot, slotId, { slotId, position: { x: 10_000 * (slotId + 1), y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 2, y: 2, z: 2 }, flags: SNAPSHOT_FLAG_VISIBLE });
      }
      handle.pushSnapshot(snapshot);
    };
    const frame = async () => {
      handle.scheduler.invalidate("manual");
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const fires = () => handle.scene.particleSystems.filter((system) => system.name.startsWith("particle:fire-")) as ParticleSystem[];
    spawn(0);
    pose(1, 1);
    await handle.prewarmSceneMaterials();
    let presented = false;
    const pending = handle.presentFirstFrame().then(() => { presented = true; });
    for (let index = 0; index < 20 && !(presented && fires()[0]?.isStarted()); index++) await frame();
    await pending;
    expect(fires()[0]!.isStarted()).toBe(true);
    // The second fire is ready as soon as it is assigned. Its commands are in before its pose, and a frame draws in between.
    spawn(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await frame();
    pose(2, 2);
    for (let index = 0; index < 5 && !fires()[1]!.isStarted(); index++) await frame();
    for (const [index, system] of fires().entries()) {
      // A second of particles within a few metres of their fire, drawn at its scale.
      expect(system.particles.length).toBeGreaterThan(5);
      for (const particle of system.particles) {
        expect(Math.abs(particle.position.x - 10_000 * (index + 1))).toBeLessThan(1_000);
        expect((particle as unknown as { hapticEffectScale: number }).hapticEffectScale).toBeCloseTo(2, 5);
      }
    }
  });

  it("retires particle owners on world replacement and SceneLayer lifecycle commands", async () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine, playMode: true,
      materialDocuments: new Map([["particle-material", createDefaultMaterialDocument("Sparks", "particle")]]),
      particleLibrary: {
        emitters: new Map([["emitter", { kind: "basic", payload: normalizeParticleEmitterPayload({ render: { materialGuid: "particle-material" } }) }]]),
        systems: new Map([["system", { ...createDefaultParticleSystemPayload(), emitterGuids: ["emitter"] }]]),
      },
    });
    handles.push(handle);
    // Each native particle slot owns one Material lease; count the ones still held.
    let liveLeases = 0;
    const acquire = MaterialLibrary.prototype.acquire;
    const release = MaterialLibrary.prototype.release;
    vi.spyOn(MaterialLibrary.prototype, "acquire").mockImplementation(function (this: MaterialLibrary, ...args) {
      if (args[1] === "particle-material") liveLeases += 1;
      return acquire.apply(this, args);
    });
    vi.spyOn(MaterialLibrary.prototype, "release").mockImplementation(function (this: MaterialLibrary, ...args) {
      if (args[1] === "particle-material") liveLeases -= 1;
      return release.apply(this, args);
    });
    const assign = (slotId: number, layer?: string) => {
      handle.applyCommand({ type: "spawn", slotId, actorGuid: `particle-${slotId}`, classId: "Actor", sceneLayerId: layer });
      handle.applyCommand({ type: "assignParticle", slotId, actorGuid: `particle-${slotId}`, componentId: "particle", particleSystemGuid: "system" });
    };
    const createLayer = () => handle.applyCommand({ type: "sceneLayerCreate", layerId: "particles", assetGuid: "layer", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    assign(1);
    assign(2, "particles");
    expect(handle.scene.particleSystems).toHaveLength(1);
    expect(liveLeases).toBe(1);
    createLayer();
    expect(handle.sceneLayerScenes()[0]!.scene.particleSystems).toHaveLength(1);
    expect(liveLeases).toBe(2);
    handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "next", sceneLoadId: 1 });
    expect(handle.scene.particleSystems).toHaveLength(0);
    expect(liveLeases).toBe(1);
    handle.applyCommand({ type: "sceneLayerRemove", layerId: "particles" });
    expect(liveLeases).toBe(0);
    createLayer(); assign(3, "particles");
    handle.applyCommand({ type: "sceneLayerClear" });
    expect(liveLeases).toBe(0);
    assign(4);
    handle.applyCommand({ type: "despawn", slotId: 4, actorGuid: "particle-4" });
    expect(liveLeases).toBe(0);
    assign(5);
    handle.resetParticleSession();
    expect(liveLeases).toBe(0);
    assign(6);
    handle.dispose();
    await handle.whenReleased();
    expect(liveLeases).toBe(0);
  });

  function editorHandle(engine: NullEngine) {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, { sharedEngine: engine });
    handles.push(handle);
    return { handle, canvas };
  }

  it.each(["editor", "play"] as const)("rolls back late %s construction failure without disturbing shared views", async (kind) => {
    const engine = sharedEngine();
    const { handle: sibling } = editorHandle(engine);
    const { handle: hidden } = editorHandle(engine);
    await sibling.prewarmSceneMaterials();
    await hidden.prewarmSceneMaterials();
    hidden.setRegisterViewEnabled(false);
    // NullEngine hardcodes its scaling getter to 1; model the real engine's
    // mutable scaling boundary so rollback must restore the prior value.
    let hardwareScaling = 1;
    vi.spyOn(engine, "getHardwareScalingLevel").mockImplementation(() => hardwareScaling);
    vi.spyOn(engine, "setHardwareScalingLevel").mockImplementation((level) => { hardwareScaling = level; });
    engine.setHardwareScalingLevel(2);
    const scenes = [...engine.scenes];
    const utilityScenes = [...engine._virtualScenes];
    const views = [...engine.views];
    const enabled = views.map((view) => view.enabled);
    const loops = [...engine.activeRenderLoops];
    const observers = [engine.onEndFrameObservable, engine.onContextLostObservable, engine.onContextRestoredObservable];
    const observerCounts = observers.map((observable) => observable.observers.length);
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const retainedLease = sibling.resourceCache.acquireTexture("sibling-texture", engine, bytes);
    const retained = retainedLease.resource;
    const cache = resourceCacheForEngine(engine);
    cache.setClientBudget(sibling, 100);
    cache.setClientBudget(hidden, 100);
    const failedCanvas = new FakeCanvas();
    const failure = new Error("Injected late construction failure");
    // Cover partial loop registration and a later failure after context/pointer
    // subscriptions have been installed by the Play view.
    const originalRun = engine.runRenderLoop.bind(engine);
    const injection = kind === "editor"
      ? vi.spyOn(engine, "runRenderLoop").mockImplementationOnce((callback) => {
        originalRun(callback);
        throw failure;
      })
      : vi.spyOn(engineCommandBus, "subscribe").mockImplementationOnce(() => { throw failure; });
    try {
      expect(() => createEngine(failedCanvas as unknown as HTMLCanvasElement, {
        sharedEngine: engine,
        editor: kind === "editor",
        playMode: kind === "play",
        hardwareScalingLevel: 1.5,
        textureBytes: new Map([["failed-view-texture", bytes]]),
      })).toThrow(failure);
    } finally {
      injection.mockRestore();
    }
    expect(engine.scenes).toEqual(scenes);
    expect(engine._virtualScenes).toEqual(utilityScenes);
    expect(engine.views).toEqual(views);
    expect(engine.views.map((view) => view.enabled)).toEqual(enabled);
    expect(engine.activeRenderLoops).toEqual(loops);
    expect(engine.getHardwareScalingLevel()).toBe(2);
    expect([...failedCanvas.listeners.values()].every((listeners) => listeners.size === 0)).toBe(true);
    await vi.waitFor(() => expect(observers.map((observable) => observable.observers.length)).toEqual(observerCounts));
    expect(resourceCacheForEngine(engine)).toBe(cache);
    expect(sibling.resourceCache.acquireTexture("sibling-texture", engine, bytes).resource).toBe(retained);
    expect(isDisposedGpuTexture(retained)).toBe(false);
    sibling.scheduler.invalidate("manual");
    const previousFrames = sibling.scheduler.stats().renderedFrames;
    const now = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 1_000);
    try { loops[0]!(); } finally { now.mockRestore(); }
    expect(sibling.scheduler.stats().renderedFrames).toBe(previousFrames + 1);
  });

  it("reports rollback errors while continuing to release remaining owners", () => {
    const engine = sharedEngine();
    const constructionError = new Error("Render loop failed");
    const cleanupError = new Error("Scene cleanup failed");
    const run = vi.spyOn(engine, "runRenderLoop").mockImplementationOnce(() => {
      vi.spyOn(engine.scenes.at(-1)!, "dispose").mockImplementationOnce(() => { throw cleanupError; });
      throw constructionError;
    });
    let failure: unknown;
    try {
      createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    } catch (error) { failure = error; } finally { run.mockRestore(); }
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).cause).toBe(constructionError);
    expect((failure as AggregateError).errors).toEqual([constructionError, cleanupError]);
    expect(engine.scenes).toEqual([]);
    expect(engine.views).toEqual([]);
    expect(engine.activeRenderLoops).toEqual([]);
  });

  it("presents exactly one loading frame under a modal without resuming normal rendering", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    const render = () => renderViews(engine);
    handle.setPaused(true);
    handle.scheduler.setObstructed(true);
    let frames = 0;
    handle.scene.onBeforeRenderObservable.add(() => { expect(handle.scene.frameGraph).not.toBeNull(); });
    handle.scene.onAfterRenderObservable.add(() => { frames += 1; });
    let ready = false;
    const presented = handle.presentFirstFrame().then(() => { ready = true; });
    render();
    expect(frames).toBe(1);
    expect(ready).toBe(false);
    engine.onEndFrameObservable.notifyObservers(engine);
    await presented;
    render();
    expect(frames).toBe(1);
    expect(handle.scheduler.shouldRender(performance.now() + 1000)).toBe(false);
  });

  it("does not acknowledge a copied first frame until its owning GPU fence completes", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    let signaled = false;
    const gl = {
      NO_ERROR: 0, CONTEXT_LOST_WEBGL: 37442, SYNC_GPU_COMMANDS_COMPLETE: 37143,
      WAIT_FAILED: 37149, ALREADY_SIGNALED: 37146, CONDITION_SATISFIED: 37148,
      getError: () => 0, isContextLost: () => false, fenceSync: () => ({}),
      clientWaitSync: () => signaled ? 37148 : 37147, deleteSync: vi.fn(), flush: () => {},
    };
    Object.assign(engine, { _gl: gl });
    handle.setPaused(true);
    let ready = false;
    const presented = handle.presentFirstFrame().then(() => { ready = true; });
    renderViews(engine);
    engine.onEndFrameObservable.notifyObservers(engine);
    await Promise.resolve();
    expect(ready).toBe(false);
    signaled = true;
    await presented;
    expect(ready).toBe(true);
    expect(gl.deleteSync).toHaveBeenCalledOnce();
    Reflect.deleteProperty(engine, "_gl");
  });

  it("issues no loading work while a presentation fence is pending, then retries and skips the pre-draw error read", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    const frame = () => { engine.beginFrame(); renderViews(engine); engine.endFrame(); };
    await handle.prewarmSceneMaterials();
    handle.setPaused(true);
    // The first draw lands but a late readiness change keeps it from being presentable.
    let worldReady = true;
    let frames = 0;
    handle.scene.addIsReadyCheck({ isReady: () => worldReady });
    handle.scene.onAfterRenderObservable.add(() => {
      frames += 1;
      if (frames === 1) { worldReady = false; markSceneReadinessDirty(handle.scene); }
    });
    markSceneReadinessDirty(handle.scene);
    let waiting = true;
    const completions: Array<() => void> = [];
    const submitted = vi.spyOn(presentation, "submitPresentedFrame").mockImplementation((_engine, draw) => {
      draw();
      const completed = new Promise<void>((resolve) => { completions.push(resolve); });
      return { completed, cancel: () => {}, fenceWaiting: () => waiting };
    });
    let presented = false;
    const pending = handle.presentFirstFrame().then(() => { presented = true; });
    frame();
    expect(submitted).toHaveBeenCalledTimes(1);
    expect(frames).toBe(1);
    worldReady = true;
    markSceneReadinessDirty(handle.scene);
    frame();
    frame();
    expect(submitted).toHaveBeenCalledTimes(1);
    expect(frames).toBe(1);
    waiting = false;
    completions[0]!();
    await Promise.resolve();
    frame();
    expect(submitted).toHaveBeenCalledTimes(2);
    expect(frames).toBe(2);
    expect(submitted.mock.calls[0]![2]).toEqual({ errorStateKnownClear: false });
    expect(submitted.mock.calls[1]![2]).toEqual({ errorStateKnownClear: true });
    completions[1]!();
    await pending;
    expect(presented).toBe(true);
    submitted.mockRestore();
  });

  it("applies locked output quality before preparation without resizing inside a scene render owner", async () => {
    const engine = sharedEngine();
    // NullEngine hard-codes scale 1; model the native scale storage boundary.
    let hardwareScaling = 1;
    vi.spyOn(engine, "getHardwareScalingLevel").mockImplementation(() => hardwareScaling);
    vi.spyOn(engine, "setHardwareScalingLevel").mockImplementation((level) => { hardwareScaling = level; });
    const { handle } = playHandle(engine);
    let width = 256, height = 256;
    vi.spyOn(engine, "getRenderWidth").mockImplementation(() => width);
    vi.spyOn(engine, "getRenderHeight").mockImplementation(() => height);
    const resize = vi.spyOn(engine, "setSize").mockImplementation((nextWidth, nextHeight) => {
      if (nextWidth === width && nextHeight === height) return false;
      expect(handle.scene.frameGraph).toBeNull();
      width = nextWidth; height = nextHeight;
      // A resize that emits beginFrame synchronously.
      // Keep the real registered-view admission and graph ownership around it.
      engine.onBeginFrameObservable.notifyObservers(engine);
      return true;
    });
    handle.setSize(480, 270);
    handle.setRenderSettings(normalizeRenderSettings({
      quality: { resolution: { scale: 0.8 } },
    }));
    await handle.prewarmSceneMaterials();
    expect(resize).toHaveBeenCalledWith(384, 216);
    expect([width, height]).toEqual([384, 216]);
    const presented = handle.presentFirstFrame();
    renderViews(engine);
    engine.onEndFrameObservable.notifyObservers(engine);
    await presented;
    expect(handle.scene.frameGraph).toBeNull();
  });

  /**
   * A presented Play view whose first frame confirmed its starting settings (`renderSettings`, and `scene`'s where given), with
   * an Engine frame as the browser runs it.
   */
  async function presentedPlay({ renderSettings, scene }: { renderSettings?: RenderSettings; scene?: SerializedScene } = {}) {
    const engine = sharedEngine();
    const acknowledged: number[] = [];
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine, playMode: true, renderSettings, onScalabilityApplied: (acknowledgement) => acknowledged.push(acknowledgement.revision),
    });
    handles.push(handle);
    if (scene) handle.loadScene(scene);
    await handle.prewarmSceneMaterials();
    const frame = async () => {
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
      // Past the frame cap's interval, so every call draws and presents.
      await new Promise((resolve) => setTimeout(resolve, 20));
    };
    const presented = handle.presentFirstFrame();
    await frame();
    await presented;
    for (let i = 0; i < 8 && acknowledged.length === 0; i++) await frame();
    expect(acknowledged).toEqual([0]);
    return { engine, handle, acknowledged, frame };
  }

  // The game's physics takes the waves of what is confirmed, so it must be what the Scene draws, not the project's.
  it("confirms the Water Style its starting Scene chose over the project's", async () => {
    const scene = createDefaultScene();
    scene.settings.water = { style: "storm" };
    const { handle } = await presentedPlay({ renderSettings: normalizeRenderSettings({ water: { style: "tropical", styleWaves: false } }), scene });
    expect(handle.scalabilityStatus()?.effective?.render.water).toMatchObject({ style: "storm", styleWaves: false });
  });

  it("keeps the shared Engine frame loop running when a presented Play frame's readiness probe fails", async () => {
    const { engine, handle } = await presentedPlay();
    // A stored preparation failure rethrows from readiness; the frame loop
    // must survive it. The probe runs for the frame that confirms a transaction.
    const probe = vi.spyOn(SceneRenderCoordinator.prototype, "isReady").mockImplementation(() => {
      throw new Error("Scene rendering preparation timed out.");
    });
    try {
      handle.applyCommand(scalabilityCommand({}));
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderViews(engine);
      expect(() => engine.onEndFrameObservable.notifyObservers(engine)).not.toThrow();
      expect(probe).toHaveBeenCalled();
    } finally {
      probe.mockRestore();
    }
  });

  it("probes readiness after a presented Play frame only while a scalability transaction awaits that frame", async () => {
    const { handle, acknowledged, frame } = await presentedPlay();
    const probe = vi.spyOn(SceneRenderCoordinator.prototype, "isReady");
    try {
      // Steady frames confirm nothing: none walks the frame path again after it presented.
      for (let i = 0; i < 4; i++) await frame();
      expect(probe).not.toHaveBeenCalled();
      // The frame that confirms a transaction probes, and acknowledges it; then probing stops again.
      handle.applyCommand(scalabilityCommand({}));
      for (let i = 0; i < 8 && acknowledged.length === 1; i++) await frame();
      expect(acknowledged).toEqual([0, 1]);
      const confirming = probe.mock.calls.length;
      expect(confirming).toBeGreaterThan(0);
      for (let i = 0; i < 4; i++) await frame();
      expect(probe).toHaveBeenCalledTimes(confirming);
    } finally {
      probe.mockRestore();
    }
  });

  it("restores the editor scale before readmitting shared views when Play stops", async () => {
    const engine = sharedEngine();
    let hardwareScaling = 1;
    let restoring = false;
    vi.spyOn(engine, "getHardwareScalingLevel").mockImplementation(() => hardwareScaling);
    vi.spyOn(engine, "setHardwareScalingLevel").mockImplementation((level) => {
      hardwareScaling = level;
      if (restoring) {
        // A resize that synchronously re-enters native view admission.
        expect(engine.views.every((view) => !view.enabled)).toBe(true);
        engine.onBeginFrameObservable.notifyObservers(engine);
      }
    });
    const { handle: editor } = editorHandle(engine);
    editor.setRenderSettings(normalizeRenderSettings({
      quality: { resolution: { scale: 0.8 } },
    }));
    await editor.prewarmSceneMaterials();
    expect(hardwareScaling).toBe(1.25);
    const editorView = engine.views[0]!;
    for (let cycle = 0; cycle < 2; cycle += 1) {
      const { handle: play } = playHandle(engine);
      play.setRenderSettings(normalizeRenderSettings({
        quality: { resolution: { scale: 0.5 } },
      }));
      await play.prewarmSceneMaterials();
      expect(hardwareScaling).toBe(2);
      expect(editorView.enabled).toBe(false);
      restoring = true;
      play.dispose();
      restoring = false;
      await play.whenReleased();
      expect(engine.getHardwareScalingLevel()).toBe(1.25);
      expect(editor.scaling.getLevel()).toBe(1.25);
      expect(engine.views).toEqual([editorView]);
      expect(editorView.enabled).toBe(true);
    }
  });

  it.each([["a viewport", { editor: true }], ["Play", { playMode: true }]])("lays black behind the picture of %s from its first picture on, and leaves the page's color until then", async (_view, options) => {
    const engine = sharedEngine();
    const canvas = new FakeCanvas(), style = canvas.style as { backgroundColor?: string };
    const behind: (string | undefined)[] = [];
    vi.spyOn(canvas, "getContext").mockReturnValue({ clearRect() {}, drawImage: () => { behind.push(style.backgroundColor); } });
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, ...options });
    handles.push(handle);
    await handle.prewarmSceneMaterials();
    await vi.waitFor(() => {
      engine.beginFrame(); renderViews(engine); engine.endFrame();
      expect(behind.length).toBeGreaterThan(1);
    });
    expect([behind[0], behind[1]]).toEqual([undefined, "#000"]);
  });

  it("draws an RTT preview once while every registered canvas retains its paused bitmap", async () => {
    const engine = sharedEngine();
    const nativeDispatch = engine._renderViews;
    const source = new FakeCanvas();
    vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(source as unknown as HTMLCanvasElement);
    const visible = new FakeCanvas();
    const clear = vi.fn();
    const copy = vi.fn();
    vi.spyOn(visible, "getContext").mockReturnValue({ clearRect: clear, drawImage: copy });
    const main = createEngine(visible as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    const preview = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true, present: "rtt" });
    handles.push(main, preview);
    main.setPaused(true);
    await preview.prewarmSceneMaterials();
    const mainDraw = vi.fn();
    const previewDraw = vi.fn();
    main.scene.onAfterRenderObservable.add(mainDraw);
    preview.scene.onAfterRenderObservable.add(previewDraw);
    // A lighting allocation first admitted at frame time skips that frame and
    // re-prepares; the next frame draws.
    for (let frame = 0; frame < 20 && !previewDraw.mock.calls.length; frame += 1) {
      engine.beginFrame();
      expect(engine.views?.every((view) => !view.enabled)).toBe(true);
      if (!renderViews(engine)) engine._renderFrame();
      engine.endFrame();
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    }
    expect(previewDraw).toHaveBeenCalledOnce();
    expect(mainDraw).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
    expect(engine.activeView).toBeNull();
    expect(engine._currentRenderTarget).toBeNull();
    preview.dispose();
    expect(engine._renderViews).toBe(nativeDispatch);
  });

  it("waits for the exact RTT canvas copy after engine end-frame", async () => {
    const engine = sharedEngine();
    const loops = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    let copied = false;
    vi.spyOn(canvas, "getContext").mockImplementation(() => ({ putImageData: () => { copied = true; } }));
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, present: "rtt", playMode: true });
    handles.push(handle);
    const performanceSamples: RenderPerformanceSample[] = [];
    handle.observePerformance((sample) => performanceSamples.push(sample));
    handle.setPaused(true);
    await handle.prewarmSceneMaterials();
    let resolve!: (pixels: Uint8Array) => void;
    const pixels = new Promise<Uint8Array>((done) => { resolve = done; });
    const read = vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockReturnValue(pixels);
    const previousImageData = globalThis.ImageData;
    globalThis.ImageData = class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} } as unknown as typeof ImageData;
    const drawn = vi.fn();
    handle.scene.onAfterRenderObservable.add(drawn);
    let ready = false;
    const presented = handle.presentFirstFrame().then(() => { ready = true; });
    void presented.catch(() => {});
    try {
      await vi.waitFor(() => {
        loops.mock.calls[0]![0]();
        engine.onEndFrameObservable.notifyObservers(engine);
        expect(read).toHaveBeenCalledOnce();
      });
      await Promise.resolve();
      expect(ready).toBe(false);
      expect(copied).toBe(false);
      expect(performanceSamples).toHaveLength(0);
      expect(read).toHaveBeenCalledOnce();
      expect(drawn).toHaveBeenCalledOnce();
      resolve(new Uint8Array(256 * 256 * 4));
      await presented;
      expect(ready).toBe(true);
      expect(copied).toBe(true);
      expect(performanceSamples).toHaveLength(1);
      expect(performanceSamples[0]).toMatchObject({ width: 256, height: 256, loading: true });
      expect(performanceSamples[0]!.copyMs).toBeGreaterThanOrEqual(0);
    } finally {
      handle.dispose();
      await presented.catch(() => {});
      read.mockRestore();
      globalThis.ImageData = previousImageData;
    }
  });

  it.each(["completed", "stalled"] as const)("waits beyond shader readiness for a slow owned GPU frame that is %s", async (completion) => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    handle.setPaused(true);
    let finishGpu!: () => void;
    let cancelGpu!: (error: Error) => void;
    const gpu = new Promise<void>((resolve, reject) => { finishGpu = resolve; cancelGpu = reject; });
    const cancel = vi.fn(() => cancelGpu(new Error("Owned GPU wait cancelled")));
    const submission = vi.spyOn(presentation, "submitPresentedFrame").mockImplementation((_engine, draw) => {
      draw();
      return { completed: gpu, cancel, fenceWaiting: () => false };
    });
    vi.useFakeTimers();
    let state = "pending";
    const frame = handle.presentFirstFrame().then(() => { state = "ready"; }, error => { state = "failed"; return error as Error; });
    try {
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(state).toBe("pending");
      expect(cancel).not.toHaveBeenCalled();
      if (completion === "completed") {
        finishGpu();
        await frame;
        expect(state).toBe("ready");
      } else {
        // The unblocked fence wait spans the driver's compile of the draw, which can outlast 15 s.
        await vi.advanceTimersByTimeAsync(11_000);
        expect(state).toBe("pending");
        expect(cancel).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(SCENE_DRIVER_COMPILE_TIMEOUT_MS - 16_000);
        expect(await frame).toMatchObject({ message: expect.stringContaining("loading deadline") });
        expect(state).toBe("failed");
        expect(cancel).toHaveBeenCalledOnce();
      }
    } finally {
      handle.dispose();
      await frame;
      submission.mockRestore();
      vi.useRealTimers();
    }
  });

  it("does not spend a loading permit on a sibling view or a hidden document", async () => {
    const engine = sharedEngine();
    const runLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle, canvas } = playHandle(engine);
    const { canvas: sibling } = editorHandle(engine);
    await handle.prewarmSceneMaterials();
    const render = runLoop.mock.calls[0]![0];
    handle.setPaused(true);
    let frames = 0;
    handle.scene.onAfterRenderObservable.add(() => { frames += 1; });
    const presented = handle.presentFirstFrame();
    engine.activeView = engine.views!.find((view) => view.target === sibling)!;
    render();
    expect(frames).toBe(0);
    engine.activeView = engine.views!.find((view) => view.target === canvas)!;
    handle.scheduler.setDocumentVisible(false);
    render();
    expect(frames).toBe(0);
    handle.scheduler.setDocumentVisible(true);
    renderViews(engine);
    engine.onEndFrameObservable.notifyObservers(engine);
    await presented;
    expect(frames).toBe(1);
    engine.activeView = null;
  });

  it("neither resizes the shared Engine nor draws for a view whose canvas lost its layout", async () => {
    const engine = sharedEngine();
    const { handle, canvas } = editorHandle(engine);
    await handle.prewarmSceneMaterials();
    const setSize = vi.spyOn(engine, "setSize");
    let frames = 0;
    handle.scene.onAfterRenderObservable.add(() => { frames += 1; });
    const frame = () => {
      handle.scheduler.invalidate("manual");
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
    };
    Object.assign(canvas, { clientWidth: 300, clientHeight: 180 });
    frame();
    const shown = frames;
    expect(shown).toBeGreaterThan(0);
    expect(setSize).toHaveBeenLastCalledWith(300, 180);
    // A hidden dock tab: no layout box, while the scheduler still believes the view is on screen.
    setSize.mockClear();
    Object.assign(canvas, { clientWidth: 0, clientHeight: 0 });
    frame();
    expect(setSize).not.toHaveBeenCalled();
    expect(frames).toBe(shown);
    Object.assign(canvas, { clientWidth: 320, clientHeight: 200 });
    frame();
    expect(setSize).toHaveBeenLastCalledWith(320, 200);
    expect(frames).toBeGreaterThan(shown);
  });

  it.each(["registered", "rtt"] as const)("keeps a hidden %s 2D view from resizing the shared Engine or refitting its camera", async (present) => {
    const engine = sharedEngine();
    const { handle: shown } = editorHandle(engine);
    await shown.prewarmSceneMaterials();
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const layer = createEngine(canvas, {
      sharedEngine: engine, editor: true, viewportMode: "2d", overlayTransformBox: true,
      ...(present === "rtt" ? { present: "rtt" as const } : { fullQuality: true }),
    });
    handles.push(layer);
    Object.assign(canvas, { clientWidth: 400, clientHeight: 200 });
    layer.resize();
    const camera = layer.editor!.camera.camera;
    const bounds = () => [camera.orthoLeft, camera.orthoRight, camera.orthoTop, camera.orthoBottom];
    const framed = bounds();
    expect((framed[1]! - framed[0]!) / (framed[2]! - framed[3]!)).toBeCloseTo(2);
    // A hidden dock tab: Stop Play resizes every mounted viewport, this one included.
    const setSize = vi.spyOn(engine, "setSize");
    Object.assign(canvas, { clientWidth: 0, clientHeight: 0 });
    layer.resize();
    expect(setSize).not.toHaveBeenCalled();
    expect(bounds()).toEqual(framed);
    Object.assign(canvas, { clientWidth: 400, clientHeight: 200 });
    layer.resize();
    expect(bounds()).toEqual(framed);
  });

  it("holds a frame whose draw throws, reports the failure once and keeps the shared Engine's frames going", async () => {
    const engine = sharedEngine();
    const { handle } = editorHandle(engine);
    await handle.prewarmSceneMaterials();
    let failing = true;
    let drawn = 0;
    handle.scene.onBeforeRenderObservable.add(() => { if (failing) throw new Error("outline pass failed"); });
    handle.scene.onAfterRenderObservable.add(() => { drawn += 1; });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const frame = () => {
      handle.scheduler.invalidate("manual");
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
    };
    // Thrown out of the view's render callback, it would end Babylon's frame before the next one is queued.
    expect(frame).not.toThrow();
    expect(frame).not.toThrow();
    expect(error).toHaveBeenCalledTimes(1);
    expect(handle.renderDiagnostics().presentation!.heldReasons).toMatchObject({ "Frame failed: outline pass failed": 2 });
    failing = false;
    frame();
    expect(drawn).toBe(1);
  });

  it("refits a 2D view's backbuffer and camera on its first frame after it is shown again, before it draws", async () => {
    const engine = sharedEngine();
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const layer = createEngine(canvas, { sharedEngine: engine, editor: true, viewportMode: "2d", overlayTransformBox: true, fullQuality: true });
    handles.push(layer);
    await layer.prewarmSceneMaterials();
    const camera = layer.editor!.camera.camera;
    const aspect = () => (camera.orthoRight! - camera.orthoLeft!) / (camera.orthoTop! - camera.orthoBottom!);
    let aspectAtDraw: number | null | undefined;
    layer.scene.onBeforeRenderObservable.add(() => { aspectAtDraw = aspect(); });
    const frame = () => {
      layer.scheduler.invalidate("manual");
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
    };
    Object.assign(canvas, { clientWidth: 400, clientHeight: 200 });
    layer.resize();
    frame();
    expect(aspect()).toBeCloseTo(2);
    Object.assign(canvas, { clientWidth: 0, clientHeight: 0 });
    frame();
    // Whatever reached the camera while hidden, and with no resize observer reporting the canvas shown again.
    layer.editor!.camera.updateOrthoBounds(1);
    aspectAtDraw = null;
    const setSize = vi.spyOn(engine, "setSize");
    Object.assign(canvas, { clientWidth: 400, clientHeight: 200 });
    frame();
    expect(setSize).toHaveBeenCalledWith(400, 200);
    expect(aspectAtDraw).toBeCloseTo(2);
  });

  it("fits Play's camera and Scene Layers to its own aspect when another view sized the Engine as they were made", async () => {
    const engine = sharedEngine();
    // The headless Engine draws at one size whatever it is set to.
    const drawn = { width: 400, height: 200 };
    vi.spyOn(engine, "getRenderWidth").mockImplementation(() => drawn.width);
    vi.spyOn(engine, "getRenderHeight").mockImplementation(() => drawn.height);
    vi.spyOn(engine, "setSize").mockImplementation((width, height) => { Object.assign(drawn, { width, height }); return true; });
    const canvas = Object.assign(new FakeCanvas(), { clientWidth: 400, clientHeight: 200 }) as unknown as HTMLCanvasElement;
    const play = createEngine(canvas, { sharedEngine: engine, playMode: true });
    handles.push(play);
    await play.prewarmSceneMaterials();
    play.resize();
    // The editor viewport's last frame, before Play's first.
    engine.setSize(120, 100);
    play.applyCommand({ type: "assignMesh", slotId: 1, meshKind: "camera", meshAssetGuid: null, camera: { projectionMode: "orthographic", orthographicSize: 5 } });
    play.applyCommand({ type: "possessCamera", slotId: 1 });
    play.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(400, 200) });
    engine.onBeginFrameObservable.notifyObservers(engine);
    const aspect = (camera: Camera) => (camera.orthoRight! - camera.orthoLeft!) / (camera.orthoTop! - camera.orthoBottom!);
    expect({ camera: aspect(play.scene.activeCamera!), layer: aspect(play.sceneLayerScenes()[0]!.scene.activeCamera!) }).toEqual({ camera: 2, layer: 2 });
  });

  // Software GL can take longer than the shader stall budget to produce a heavy scene's first valid frame.
  it("holds a first frame's budget while its view is hidden, and gives it a full one once shown", async () => {
    const engine = sharedEngine();
    const { handle, canvas } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    handle.setPaused(true);
    const ready = vi.fn(() => false);
    handle.scene.addIsReadyCheck({ isReady: ready });
    markSceneReadinessDirty(handle.scene);
    const frame = () => {
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
    };
    vi.useFakeTimers();
    let state = "pending";
    const presented = handle.presentFirstFrame().then(() => { state = "ready"; }, (error) => { state = "failed"; return error as Error; });
    try {
      // A Simulation behind another editor tab: its canvas has no layout box while the scheduler still believes it shown.
      Object.assign(canvas, { clientWidth: 0, clientHeight: 0 });
      for (let second = 0; second < 2 * SCENE_FIRST_FRAME_TIMEOUT_MS / 1_000; second++) {
        frame();
        await vi.advanceTimersByTimeAsync(1_000);
      }
      expect(state).toBe("pending");
      Object.assign(canvas, { clientWidth: 256, clientHeight: 256 });
      frame();
      await vi.advanceTimersByTimeAsync(SCENE_FIRST_FRAME_TIMEOUT_MS - 1_000);
      expect(state).toBe("pending");
      ready.mockReturnValue(true);
      frame();
      await presented;
      expect(state).toBe("ready");
    } finally {
      handle.dispose();
      await presented;
      vi.useRealTimers();
    }
  });

  it("readies a Scene Layer created while its view is behind another tab without a drawn frame", async () => {
    const engine = sharedEngine();
    const { handle, canvas } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    const frame = () => {
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
    };
    const world = handle.presentFirstFrame();
    frame();
    await world;
    const owner = { layerId: "hud", layerLoadId: 1 };
    handle.applyCommand({ type: "sceneLayerLoading", ...owner, assetGuid: "hud-asset" });
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(256, 256) });
    await handle.prewarmSceneMaterials(owner);
    let ready = false;
    Object.assign(canvas, { clientWidth: 0, clientHeight: 0 });
    const presented = handle.presentFirstFrame(owner).then(() => { ready = true; });
    await Promise.resolve();
    expect(ready).toBe(false);
    frame();
    await presented;
    expect(ready).toBe(true);
  });

  it.each(["validates", "never validates"] as const)("gives a first frame that %s the first-frame budget", async (outcome) => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    handle.setPaused(true);
    const ready = vi.fn(() => false);
    handle.scene.addIsReadyCheck({ isReady: ready });
    markSceneReadinessDirty(handle.scene);
    vi.useFakeTimers();
    let state = "pending";
    const frame = handle.presentFirstFrame().then(() => { state = "ready"; }, (error) => { state = "failed"; return error as Error; });
    try {
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
      await vi.advanceTimersByTimeAsync(SCENE_SHADER_WARM_TIMEOUT_MS * 2);
      expect(state).toBe("pending");
      if (outcome === "validates") {
        ready.mockReturnValue(true);
        renderViews(engine);
        engine.onEndFrameObservable.notifyObservers(engine);
        await frame;
        expect(state).toBe("ready");
      } else {
        await vi.advanceTimersByTimeAsync(SCENE_FIRST_FRAME_TIMEOUT_MS);
        expect(await frame).toMatchObject({ message: expect.stringContaining("loading deadline") });
        expect(state).toBe("failed");
      }
    } finally {
      handle.dispose();
      await frame;
      vi.useRealTimers();
    }
  });

  // A view that reuses a closed view's linked programs (`effect-bridge.ts`) shows no compile progress, and on software
  // GL their first use can hold the thread for longer than the whole first-frame budget.
  it("does not charge the first-frame budget for a held thread", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    handle.setPaused(true);
    const ready = vi.fn(() => false);
    handle.scene.addIsReadyCheck({ isReady: ready });
    markSceneReadinessDirty(handle.scene);
    const clock = installTimerClock();
    let state = "pending";
    const frame = handle.presentFirstFrame().then(() => { state = "ready"; }, (error) => { state = "failed"; return error as Error; });
    try {
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
      await clock.run(1_000);
      await clock.block(SCENE_FIRST_FRAME_TIMEOUT_MS + 1_000);
      await clock.run(SCENE_FIRST_FRAME_TIMEOUT_MS - 2_000);
      expect(state).toBe("pending");
      ready.mockReturnValue(true);
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
      await frame;
      expect(state).toBe("ready");
    } finally {
      handle.dispose();
      await frame;
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  // Where links are synchronous the first draws' readiness probes link each variant themselves: a link shorter than a
  // second earns no held-thread credit, but every one that finishes renews the budget.
  it("renews the first-frame budget while shaders keep finishing on the Engine, and fails once they stop", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    handle.setPaused(true);
    handle.scene.addIsReadyCheck({ isReady: () => false });
    markSceneReadinessDirty(handle.scene);
    vi.useFakeTimers();
    // DriverCompileWatch reads performance.now; follow the faked clock whether or not it is faked itself.
    const clock = vi.spyOn(performance, "now").mockImplementation(() => Date.now());
    const effects = (engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects;
    let state = "pending";
    const frame = handle.presentFirstFrame().then(() => { state = "ready"; }, (error) => { state = "failed"; return error as Error; });
    try {
      renderViews(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
      for (let second = 0; second < 2 * SCENE_FIRST_FRAME_TIMEOUT_MS / 1_000; second++) {
        effects[`linked-${second}`] = { isReady: () => true, getCompilationError: () => "" };
        await vi.advanceTimersByTimeAsync(1_000);
      }
      expect(state).toBe("pending");
      await vi.advanceTimersByTimeAsync(2 * SCENE_FIRST_FRAME_TIMEOUT_MS);
      expect(await frame).toMatchObject({ message: expect.stringContaining("loading deadline") });
      expect(state).toBe("failed");
    } finally {
      handle.dispose();
      await frame;
      clock.mockRestore();
      vi.useRealTimers();
    }
  });

  it("keeps loading through skipped effects until a complete ready frame is presented", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    handle.setPaused(true);
    const ready = vi.fn(() => false);
    const draw = vi.spyOn(handle.scene, "render");
    handle.scene.addIsReadyCheck({ isReady: ready });
    // Custom checks join strict readiness without a Scene observable; the
    // production registration path marks the cached readiness result dirty.
    markSceneReadinessDirty(handle.scene);
    let presented = false;
    const frame = handle.presentFirstFrame().then(() => { presented = true; });
    const render = () => renderViews(engine);
    render();
    engine.onEndFrameObservable.notifyObservers(engine);
    await Promise.resolve();
    expect(presented).toBe(false);
    expect(draw).not.toHaveBeenCalled();
    ready.mockReturnValue(true);
    render();
    engine.onEndFrameObservable.notifyObservers(engine);
    await frame;
    expect(presented).toBe(true);
  });

  it("rejects stale first-frame and shader completions after reload or disposal", async () => {
    const engine = sharedEngine();
    const { handle } = editorHandle(engine);
    const oldFrame = expect(handle.presentFirstFrame()).rejects.toThrow("superseded");
    handle.loadScene(createDefaultScene());
    await oldFrame;
    let finishCompile!: () => void;
    vi.spyOn(handle.scene.defaultMaterial, "forceCompilationAsync").mockReturnValue(
      new Promise((resolve) => { finishCompile = resolve; }),
    );
    // Shared-engine teardown defers scene disposal, so warming aborts through
    // the handle's loading-generation check instead of scene.isDisposed.
    const warming = expect(handle.prewarmSceneMaterials()).rejects.toThrow("superseded or disposed");
    const frame = expect(handle.presentFirstFrame()).rejects.toThrow("disposed");
    handle.dispose();
    finishCompile();
    await Promise.all([warming, frame]);
    await expect(handle.whenMaterialTexturesReady()).rejects.toThrow("disposed");
  });

  it("abandons world warm-up once a live Play scene change begins", async () => {
    const { handle } = playHandle(sharedEngine());
    const warming = expect(handle.prewarmSceneMaterials()).rejects.toThrow("superseded");
    handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "next", sceneLoadId: 1 });
    await warming;
  });

  it("fails the loading transaction when its first render throws", async () => {
    const engine = sharedEngine();
    const runLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    handle.setPaused(true);
    await handle.prewarmSceneMaterials();
    vi.spyOn(handle.scene, "render").mockImplementation(() => { throw new Error("allocation failed"); });
    const frame = expect(handle.presentFirstFrame()).rejects.toThrow("allocation failed");
    runLoop.mock.calls[0]![0]();
    await frame;
    engine.onEndFrameObservable.notifyObservers(engine);
    expect(handle.scheduler.stats().renderedFrames).toBe(0);
  });

  it("keeps a ready global layer drawing while a different owner waits, and cancels only the removed layer's frame", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    const render = () => renderViews(engine);
    const addLayer = (layerId: string, layerLoadId: number) => {
      handle.applyCommand({ type: "sceneLayerLoading", layerId, layerLoadId, assetGuid: "overlay" });
      handle.applyCommand({ type: "sceneLayerCreate", layerId, assetGuid: "overlay", zOrder: 1, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
      return engine.scenes.at(-1)!;
    };
    const global = addLayer("global", 1);
    await handle.prewarmSceneMaterials({ layerId: "global", layerLoadId: 1 });
    const frames: string[] = [];
    handle.scene.onAfterRenderObservable.add(() => { frames.push("world"); });
    global.onAfterRenderObservable.add(() => { frames.push("global"); });
    global.onBeforeRenderObservable.add(() => { expect(global.frameGraph).not.toBeNull(); });
    const release = handle.scheduler.acquireObstruction();
    handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "next", sceneLoadId: 2 });
    const first = handle.presentFirstFrame({ layerId: "global", layerLoadId: 1 });
    render();
    engine.onEndFrameObservable.notifyObservers(engine);
    await first;
    expect(frames).toEqual(["global"]);
    const pending = addLayer("pending", 2);
    pending.onAfterRenderObservable.add(() => { frames.push("pending"); });
    const notReady = { isReady: () => false };
    pending.addIsReadyCheck(notReady);
    const time = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 1000);
    render();
    expect(frames).toEqual(["global", "global"]);
    handle.setPaused(true);
    render();
    expect(frames).toHaveLength(2);
    const cancelled = expect(handle.presentFirstFrame({ layerId: "pending", layerLoadId: 2 })).rejects.toThrow("removed");
    handle.applyCommand({ type: "sceneLayerRemove", layerId: "pending" });
    await cancelled;
    handle.setPaused(false);
    time.mockRestore();
    release();
  });

  it("waits for owned BRDF decode after texture load without waiting on an unrelated scene texture", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    const texture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, handle.scene, false);
    const internal = texture.getInternalTexture()!;
    handle.scene.environmentBRDFTexture = texture;
    internal.isReady = false;
    texture.onLoadObservable.notifyObservers(texture);
    let ready = false;
    const loaded = handle.whenMaterialTexturesReady().then(() => { ready = true; });
    await Promise.resolve();
    expect(ready).toBe(false);
    const unrelated = new Scene(engine);
    const other = RawTexture.CreateRGBATexture(new Uint8Array([0, 0, 0, 255]), 1, 1, unrelated, false);
    other.getInternalTexture()!.isReady = false;
    internal.isReady = true;
    await loaded;
    expect(ready).toBe(true);
    unrelated.dispose();
  });

  it("counts the textures a Scene still waits for as each becomes ready", async () => {
    vi.useFakeTimers();
    try {
      const { handle } = playHandle(sharedEngine());
      const pending = ["first", "second", "third"].map((name) => {
        const texture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, handle.scene, false);
        texture.name = name;
        texture.getInternalTexture()!.isReady = false;
        return texture.getInternalTexture()!;
      });
      const counts: Array<{ done: number; total: number }> = [];
      let ready = false;
      const waiting = handle.whenMaterialTexturesReady(undefined, (count) => counts.push(count)).then(() => { ready = true; });
      await vi.advanceTimersByTimeAsync(200);
      expect(counts.at(-1)).toEqual({ done: 0, total: 3 });
      pending[1]!.isReady = true;
      await vi.advanceTimersByTimeAsync(200);
      expect(counts.at(-1)).toEqual({ done: 1, total: 3 });
      for (const texture of pending) texture.isReady = true;
      await vi.advanceTimersByTimeAsync(200);
      await waiting;
      expect(ready).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("finishes a scene load after a texture's last sprite goes, while another scope held it in the Materials' sampling", async () => {
    const engine = sharedEngine();
    engine.getCaps().instancedArrays = true;
    const { handle } = playHandle(engine);
    const coin = encodeRgbaPng(2, 2, new Uint8Array(16).fill(200));
    const releaseSources = await handle.acquireSceneSources({ assets: {
      textureBytes: new Map([["coin", coin]]),
      spritePayloads: new Map([["coin-sprite", { ...createDefaultSpritePayload(), textureGuid: "coin" }]]),
    } });
    // Another scope's lease keeps the cache entry: releasing the sprite's own sampling disposes that sampling's Texture.
    const other = handle.resourceCache.acquireTexture("coin", engine, coin, MATERIAL_TEXTURE_SAMPLING);
    await other.ready;
    handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "coin-1", classId: "Actor" });
    handle.applyCommand({ type: "assignMesh", slotId: 1, meshKind: "sprite", meshAssetGuid: "coin-sprite", castShadows: false });
    const sprite = batchedSpriteOf(handle.scene.getMeshByName("actor-1")!)!;
    await sprite.primary.preparation;
    const spriteTexture = sprite.primary.texture!;
    const snapshot = new Float32Array(snapshotFloatCount(1));
    writeSnapshotHeader(snapshot, { frameId: 1, tickIndex: 1, actorCount: 1, scriptMs: 0, physicsMs: 0 });
    writeActorSlot(snapshot, 0, { slotId: 1, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE });
    handle.pushSnapshot(snapshot);
    engine.beginFrame(); renderViews(engine); engine.endFrame();
    expect(sprite.primary.batch?.mesh.thinInstanceCount).toBe(1);
    handle.applyCommand({ type: "despawn", slotId: 1, actorGuid: "coin-1" });
    findWorldSpriteBatcher(handle.scene)!.flush();
    expect(isDisposedGpuTexture(spriteTexture)).toBe(true);
    vi.useFakeTimers();
    try {
      let outcome: "ready" | Error | null = null;
      void handle.whenMaterialTexturesReady().then(() => { outcome = "ready"; }, (error: Error) => { outcome = error; });
      // Waiting on the disposed Texture would still be pending here, or fail at the stall deadline.
      await vi.advanceTimersByTimeAsync(SCENE_SHADER_WARM_TIMEOUT_MS + 200);
      expect(outcome).toBe("ready");
    } finally {
      vi.useRealTimers();
      other.release();
      releaseSources();
    }
  });

  it("fails texture readiness only when the pending set stalls, naming what is still unready", async () => {
    vi.useFakeTimers();
    try {
      const engine = sharedEngine();
      const { handle } = playHandle(engine);
      const first = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, handle.scene, false);
      first.name = "slow-albedo";
      const second = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, handle.scene, false);
      second.name = "stuck-normal";
      // An asset's texture is named by its upload address, which says nothing to a reader: the asset's id does.
      const asset = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, handle.scene, false);
      asset.name = handle.resourceCache.acquireTexture("stone", handle.engine, new Uint8Array([1, 2, 3, 4])).resource.name;
      first.getInternalTexture()!.isReady = false;
      second.getInternalTexture()!.isReady = false;
      asset.getInternalTexture()!.isReady = false;
      let outcome: "ready" | Error | null = null;
      const pending = handle.whenMaterialTexturesReady().then(() => { outcome = "ready"; }, (error: Error) => { outcome = error; });
      // Progress just before the stall budget keeps the load alive past the total budget.
      await vi.advanceTimersByTimeAsync(SCENE_SHADER_WARM_TIMEOUT_MS - 100);
      expect(outcome).toBeNull();
      first.getInternalTexture()!.isReady = true;
      await vi.advanceTimersByTimeAsync(SCENE_SHADER_WARM_TIMEOUT_MS - 100);
      expect(outcome).toBeNull();
      await vi.advanceTimersByTimeAsync(200);
      await pending;
      expect(outcome).toBeInstanceOf(Error);
      expect((outcome as unknown as Error).message).toBe(
        'Material textures did not become ready before the loading deadline. Still waiting for 2: texture "stuck-normal", texture "stone".',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  describe("a load step the graphics context is lost in", () => {
    /** Play's load waiting for a texture that never becomes ready, which only a loss or a newer load ends. */
    function waitingLoad() {
      const engine = sharedEngine();
      const { handle } = playHandle(engine);
      const texture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, handle.scene, false);
      texture.getInternalTexture()!.isReady = false;
      return { engine, handle, step: handle.whenMaterialTexturesReady() };
    }

    it.each([["while it is gone", false], ["once it is back", true]] as const)("fails as a lost context, %s", async (_when, restored) => {
      const { engine, step } = waitingLoad();
      engine.onContextLostObservable.notifyObservers(engine);
      if (restored) engine.onContextRestoredObservable.notifyObservers(engine);
      const error = await step.catch((reason: unknown) => reason);
      expect(isRenderingContextLostError(error)).toBe(true);
      expect((error as Error).message).toMatch(/^Rendering context was lost during scene loading \(textures held: /);
    });

    it("fails as a lost context whatever the step met first, keeping that as its cause", async () => {
      const engine = sharedEngine();
      const { handle } = playHandle(engine);
      const met = new Error("Unable to create texture");
      // The context goes, and the step meets what Babylon could not create on it before the loss event arrives.
      new Material("met", handle.scene).getActiveTextures = () => {
        Object.assign(engine, { _contextWasLost: true });
        throw met;
      };
      const error = await handle.whenMaterialTexturesReady().catch((reason: unknown) => reason);
      expect(isRenderingContextLostError(error)).toBe(true);
      expect((error as Error).cause).toBe(met);
    });

    it("still ends as superseded when a newer load replaced it before the context went", async () => {
      const { engine, handle, step } = waitingLoad();
      handle.loadScene(createDefaultScene());
      engine.onContextLostObservable.notifyObservers(engine);
      await expect(step).rejects.toThrow("Scene loading was superseded or disposed.");
    });
  });

  describe("a stalled texture while the driver compiles", () => {
    /** One scene texture that never loads, and one driver compile (the decode's post-process effect) still pending. */
    function stalledWithCompile() {
      const engine = sharedEngine();
      engine.getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0x91b1 };
      const compile = { ready: false };
      (engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects["postprocess+rgbdDecode"] =
        { isReady: () => compile.ready, getCompilationError: () => "" } as unknown as Effect;
      const { handle } = playHandle(engine);
      const texture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, handle.scene, false);
      texture.name = "data:EnvironmentBRDFTexture2";
      texture.getInternalTexture()!.isReady = false;
      let outcome: "ready" | Error | null = null;
      const settled = handle.whenMaterialTexturesReady().then(() => { outcome = "ready"; }, (error: Error) => { outcome = error; });
      return { compile, texture, settled, outcome: () => outcome };
    }

    it("keeps waiting across stall budgets and finishes when the compile and the texture do", async () => {
      vi.useFakeTimers();
      // DriverCompileWatch reads performance.now; follow the faked clock whether or not it is faked itself.
      const clock = vi.spyOn(performance, "now").mockImplementation(() => Date.now());
      try {
        const { compile, texture, settled, outcome } = stalledWithCompile();
        await vi.advanceTimersByTimeAsync(SCENE_SHADER_WARM_TIMEOUT_MS * 3);
        expect(outcome()).toBeNull();
        compile.ready = true;
        texture.getInternalTexture()!.isReady = true;
        await vi.advanceTimersByTimeAsync(100);
        await settled;
        expect(outcome()).toBe("ready");
      } finally {
        clock.mockRestore();
        vi.useRealTimers();
      }
    });

    it("fails once the same compile has stayed pending for the driver bound", async () => {
      vi.useFakeTimers();
      const clock = vi.spyOn(performance, "now").mockImplementation(() => Date.now());
      try {
        const { settled, outcome } = stalledWithCompile();
        await vi.advanceTimersByTimeAsync(SCENE_DRIVER_COMPILE_TIMEOUT_MS - 5_000);
        expect(outcome()).toBeNull();
        await vi.advanceTimersByTimeAsync(5_000 + SCENE_SHADER_WARM_TIMEOUT_MS + 1_000);
        await settled;
        expect((outcome() as Error).message).toBe(
          'Material textures did not become ready before the loading deadline. Still waiting for 1: texture "data:EnvironmentBRDFTexture2".',
        );
      } finally {
        clock.mockRestore();
        vi.useRealTimers();
      }
    });
  });

  it("does not evict shared GPU textures on restore or retain disposed handle callbacks", () => {
    const engine = sharedEngine();
    const { handle: first } = editorHandle(engine);
    const { handle: live } = editorHandle(engine);
    const shared = resourceCacheForEngine(engine).acquireTexture("shared", engine, new Uint8Array([1, 2, 3, 4]));
    const logs: string[] = [];
    const unsubscribe = engineCommandBus.subscribe((command) => {
      if (command.type === "log") logs.push(command.message);
    });
    first.dispose();
    engine.onContextLostObservable.notifyObservers(engine);
    engine.onContextRestoredObservable.notifyObservers(engine);
    expect(shared.resource.getInternalTexture()).not.toBeNull();
    expect(live.scene.isDisposed).toBe(false);
    expect(logs.filter((message) => /context restored/i.test(message))).toHaveLength(1);
    shared.release();
    unsubscribe();
  });

  it("scopes editor Drop requests to one viewport and unregisters on disposal", () => {
    const engine = sharedEngine();
    const make = (editorViewportId: string, floorY: number) => {
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true, editorViewportId });
      handles.push(handle);
      handle.loadScene({ ...createDefaultScene(), actors: [
        createActor("selected", "Selected", { transform: { position: [0, 1000, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [createMeshComponent("mesh", "box")] }),
        createActor("floor", "Floor", { transform: { position: [0, floorY, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [createMeshComponent("floor-mesh", "box", "simple")] }),
      ] });
      return handle;
    };
    const scene = make("scene-viewport", 0);
    const prefab = make("prefab-viewport", 300);
    expect(requestEditorDrop("scene-viewport", ["selected"])[0]?.position).toEqual([0, 150, 0]);
    expect(requestEditorDrop("prefab-viewport", ["selected"])[0]?.position).toEqual([0, 450, 0]);
    expect(requestEditorDrop("scene-viewport", ["selected"], 850)).toEqual([]);
    expect(requestEditorDrop("scene-viewport", ["selected"], 860)[0]?.position).toEqual([0, 150, 0]);
    expect(requestEditorDrop("prefab-viewport", ["selected"], 550)).toEqual([]);
    expect(requestEditorDrop("prefab-viewport", ["selected"], 560)[0]?.position).toEqual([0, 450, 0]);
    expect(scene.editor!.sync.meshForActor("selected")!.position.y).toBe(1000);
    prefab.dispose(); handles.pop();
    expect(requestEditorDrop("prefab-viewport", ["selected"])).toEqual([]);
  });

  it("does not plant document authored lights from play-mode loadScene", () => {
    const { handle } = playHandle(sharedEngine());
    const scene = createDefaultScene();
    handle.loadScene({
      ...scene,
      actors: [
        createActor("lamp", "Lamp", {
          components: [
            {
              id: "lamp-light",
              classId: "LightComponent",
              properties: { lightKind: "point", intensity: 1 },
            },
          ],
        }),
      ],
    });
    expect(handle.scene.getLightByName("authoredLight:lamp")).toBeNull();
    expect(
      handle.scene.meshes.filter((mesh) => mesh.name.startsWith("editorActor:")),
    ).toHaveLength(0);
  });

  it("applies authored exponential fog and environment from play-mode loadScene", () => {
    const { handle } = playHandle(sharedEngine());
    const scene = createDefaultScene();
    handle.loadScene({
      ...scene,
      settings: {
        ...scene.settings,
        environmentColor: [0.1, 0.2, 0.3],
        fogEnabled: true,
        fogMode: "exponentialSquared",
        fogColor: [0.4, 0.5, 0.6],
        fogDensity: 0.03,
        fogStart: 2,
        fogEnd: 40,
      },
    });
    expect(handle.scene.clearColor.r).toBeCloseTo(0.1);
    expect(handle.scene.clearColor.g).toBeCloseTo(0.2);
    expect(handle.scene.clearColor.b).toBeCloseTo(0.3);
    expect(handle.scene.fogEnabled).toBe(true);
    expect(handle.scene.fogMode).toBe(Scene.FOGMODE_EXP2);
    expect(handle.scene.fogDensity).toBe(0.03);
    expect(handle.scene.fogStart).toBe(2);
    expect(handle.scene.fogEnd).toBe(40);
  });

  it("does not seed the default scene actors into a Play scene", () => {
    const { handle } = playHandle(sharedEngine());
    const actorMeshes = handle.scene.meshes.filter((mesh) =>
      mesh.name.startsWith("editorActor:"),
    );
    expect(actorMeshes).toHaveLength(0);
    expect(handle.scene.getMeshByName(editorMeshName("actor-1"))).toBeNull();
  });

  it("seeds no default scene into an editor view: it shows only the scene it loads", () => {
    const { handle } = editorHandle(sharedEngine());
    expect(handle.scene.getMeshByName(editorMeshName("actor-1"))).toBeNull();
    expect(handle.scene.getMeshByName(editorMeshName("actor-skybox"))).toBeNull();
    handle.loadScene(createDefaultScene());
    expect(handle.scene.getMeshByName(editorMeshName("actor-1"))).not.toBeNull();
  });

  it("lights an isolated prefab preview through PBR and Unlit mode changes", () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      editor: true,
      previewLighting: true,
    });
    handles.push(handle);
    const data = createDefaultScene();
    data.actors = [
      createActor("prefab", "Prefab", {
        components: [createMeshComponent("mesh", "box")],
      }),
    ];
    handle.loadScene(data);
    expect(
      handle.scene.lights.some((light) => light.isEnabled() && light.intensity > 0),
    ).toBe(true);
    const lights = [...handle.scene.lights];
    const defaultUnlit = () => (handle.scene.defaultMaterial as NodeMaterial).attachedBlocks
      .find((block): block is HapticLightingBlock => block instanceof HapticLightingBlock)?.unlit;
    handle.editor!.setViewportShadingMode("unlit");
    expect(handle.scene.lightsEnabled).toBe(false);
    expect(defaultUnlit()).toBe(true);
    handle.loadScene(data);
    handle.editor!.setViewportShadingMode("pbr");
    expect(handle.scene.lightsEnabled).toBe(true);
    expect(defaultUnlit()).toBe(false);
    expect(handle.scene.lights).toEqual(lights);
    expect(data.actors).toHaveLength(1);
  });

  it("registerView clears the overlay canvas before copying", () => {
    const engine = sharedEngine();
    const registerView = vi.spyOn(engine, "registerView");
    const { canvas } = playHandle(engine);
    expect(registerView).toHaveBeenCalledWith(canvas, undefined, true);
  });

  it.each([
    ["returns no 2d context", () => null],
    ["has no getContext", undefined],
  ])("skips registerView when the view canvas %s", (_case, getContext) => {
    const engine = sharedEngine();
    const canvas = new FakeCanvas();
    canvas.getContext = getContext as unknown as typeof canvas.getContext;
    const registerView = vi.spyOn(engine, "registerView");
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      editor: true,
    });
    handles.push(handle);
    expect(registerView).not.toHaveBeenCalled();
  });

  it("whenEditorModelsReady waits for Play GLB instantiations", async () => {
    const { handle } = playHandle(sharedEngine());
    handle.setMeshAssets({
      modelBytes: new Map([["hero", encodeTriangleGlb()]]),
    });
    handle.applyCommand({
      type: "assignMesh",
      slotId: 2,
      meshKind: "box",
      meshAssetGuid: "hero",
    });
    expect(handle.modelLoadCount()).toBeGreaterThan(0);
    const root = handle.scene.getMeshByName("actor-2");
    await handle.whenEditorModelsReady();
    expect(visualMeshes(root!).length).toBeGreaterThan(0);
  });

  it("keeps failed Play GLB imports unready until the failed assignment is replaced", async () => {
    const { handle } = playHandle(sharedEngine());
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    handle.setMeshAssets({ modelBytes: new Map([
      ["broken", encodeGlbJsonBin({ asset: { version: "99.0" } }, new Uint8Array())],
      ["hero", encodeTriangleGlb()],
    ]) });
    try {
      handle.applyCommand({ type: "assignMesh", slotId: 2, meshKind: "box", meshAssetGuid: "broken" });
      // Delivery does not await model promises. A later waiter must still see
      // the real loader failure, with no unhandled fire-and-forget rejection.
      await new Promise((resolve) => setTimeout(resolve, 0));
      await expect(handle.whenEditorModelsReady()).rejects.toThrow();
      await expect(handle.whenEditorModelsReady()).rejects.toThrow();
      expect(visualMeshes(handle.scene.getMeshByName("actor-2")!)).toHaveLength(0);
      handle.applyCommand({ type: "assignMesh", slotId: 2, meshKind: "box", meshAssetGuid: "hero" });
      await handle.whenEditorModelsReady();
      expect(visualMeshes(handle.scene.getMeshByName("actor-2")!)).toHaveLength(1);
    } finally { warn.mockRestore(); }
  });

  it("draws the Model an actor is given in place of the one it had", async () => {
    const { handle } = playHandle(sharedEngine());
    handle.setMeshAssets({ modelBytes: new Map([["hero", encodeTriangleGlb()], ["ball", encodeUvSphereGlb()]]) });
    for (const meshAssetGuid of ["hero", "ball"]) {
      handle.applyCommand({ type: "assignMesh", slotId: 2, actorGuid: "actor", meshAssetGuid, meshKind: null });
      await handle.whenEditorModelsReady();
    }
    expect(visualMeshes(handle.scene.getMeshByName("actor-2")!)).toHaveLength(1);
  });

  it("dispose stops the same render loop callback it registered", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const stopRenderLoop = vi.spyOn(engine, "stopRenderLoop");
    const { handle } = playHandle(engine);
    expect(runRenderLoop).toHaveBeenCalled();
    const callback = runRenderLoop.mock.calls[0]?.[0];
    handle.dispose();
    handles.pop();
    expect(stopRenderLoop).toHaveBeenCalledWith(callback);
  });

  it("snapshots _drawCalls after scene.render instead of reading unset engine.drawCalls", async () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    const callback = runRenderLoop.mock.calls[0]?.[0];
    expect(callback).toBeTypeOf("function");
    expect((engine as { drawCalls?: number }).drawCalls).toBeUndefined();
    expect(handle.drawCalls()).toBe(0);

    vi.spyOn(handle.scene, "render").mockImplementation(() => {
      engine._drawCalls.addCount(2, false);
    });
    callback!();
    expect(handle.drawCalls()).toBe(2);
    // Drawn outside every pass: `other`.
    expect(handle.renderDiagnostics().drawPasses).toEqual({ ...emptyDrawPasses(), other: 2 });

    vi.spyOn(handle.scene, "render").mockImplementation(() => {
      withDrawPass(engine, "mirrors", () => engine._drawCalls.addCount(1, false));
    });
    callback!();
    expect(handle.drawCalls()).toBe(1);
    // Each frame's own draws, by the pass that drew them.
    expect(handle.renderDiagnostics().drawPasses).toEqual({ ...emptyDrawPasses(), mirrors: 1 });
  });

  it("reports how the Scene Layers of its last drawn frame drew", async () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    const callback = runRenderLoop.mock.calls[0]![0]!;
    const none = { single: 0, material: 0, transform: 0, vertexColor: 0, other: 0, unmatched: 0 };
    expect(handle.renderDiagnostics().layerBatches).toEqual({ visuals: 0, draws: 0, batches: 0, batched: 0, uncovered: 0, alone: none });
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    const layer = handle.sceneLayerScenes().find((entry) => entry.layerId === "hud")!.scene;
    const visual = MeshBuilder.CreatePlane("visual", { size: 1 }, layer).subMeshes[0]!;
    // The layer's passes, as its batcher draws them: `passes` of one visual each.
    let passes = 1;
    const pass = () => sceneDrawBatcher(layer)!.draw([visual], 1, true, () => {});
    const layers = vi.spyOn(SceneLayerCompositor.prototype, "render").mockImplementation(() => {
      for (let index = 0; index < passes; index += 1) pass();
    });
    try {
      // A batched pass drawn outside the view's layers is none of its Scene Layers'.
      vi.spyOn(handle.scene, "render").mockImplementation(() => { pass(); });
      callback();
      const first = handle.renderDiagnostics().layerBatches!;
      expect(first).toEqual({ visuals: 1, draws: 1, batches: 0, batched: 0, uncovered: 0, alone: { ...none, single: 1 } });
      // Each drawn frame's own counts; what a reader holds stays as read.
      passes = 2;
      callback();
      expect(handle.renderDiagnostics().layerBatches).toEqual({ visuals: 2, draws: 2, batches: 0, batched: 0, uncovered: 0, alone: { ...none, single: 2 } });
      expect(first.visuals).toBe(1);
      passes = 0;
      callback();
      expect(handle.renderDiagnostics().layerBatches).toEqual({ visuals: 0, draws: 0, batches: 0, batched: 0, uncovered: 0, alone: none });
    } finally {
      layers.mockRestore();
    }
  });

  it("does its Scene Layers' uploads before the world draws, and reports its last drawn frame's layer work", async () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    const callback = runRenderLoop.mock.calls[0]![0]!;
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    const order: string[] = [];
    const before = vi.spyOn(SceneLayerCompositor.prototype, "beforeWorld").mockImplementation(function (this: SceneLayerCompositor) {
      order.push("layers before the world");
      this.frameStats.beforeWorld.uploads = 2;
    });
    const layers = vi.spyOn(SceneLayerCompositor.prototype, "render").mockImplementation(function (this: SceneLayerCompositor) {
      order.push("layers");
      Object.assign(this.frameStats, { scenes: 1, clears: 1, depthClears: 1, targetSwitches: 0, uploads: 0 });
    });
    try {
      vi.spyOn(handle.scene, "render").mockImplementation(() => { order.push("world"); });
      callback();
      expect(order).toEqual(["layers before the world", "world", "layers"]);
      const first = handle.renderDiagnostics().layerFrame!;
      expect(first).toMatchObject({ scenes: 1, clears: 1, depthClears: 1, targetSwitches: 0, uploads: 0, beforeWorld: { uploads: 2 } });
      // Hidden layers do no work, before the world or after it, and report none.
      handle.applyCommand({ type: "setSceneLayersDebug", enabled: false });
      order.length = 0;
      callback();
      expect(order).toEqual(["world"]);
      expect(handle.renderDiagnostics().layerFrame).toMatchObject({ scenes: 0, beforeWorld: { uploads: 0 } });
      // What a reader holds stays as read.
      expect(first.beforeWorld.uploads).toBe(2);
    } finally {
      before.mockRestore();
      layers.mockRestore();
    }
  });

  it("reports the programs its Engine holds, every view's among them", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    const held = Object.keys((engine as unknown as { _compiledEffects: object })._compiledEffects).length;
    const programs = handle.renderDiagnostics().programs!;
    expect(held).toBeGreaterThan(0);
    expect(programs.programs).toBe(held);
    // Each is either never drawn or counted to the pass that first drew it.
    expect(programs.neverDrawn + Object.values(programs.passes).reduce((sum, count) => sum + count, 0)).toBe(held);
  });

  it("honors live Play frame caps without adding render cost to the interval", async () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
      frameCap: 30,
    });
    handles.push(handle);
    await handle.prewarmSceneMaterials();
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const renderLoop = runRenderLoop.mock.calls[0]![0];
    let renders = 0;
    // Keep Babylon rendering real; only model its elapsed CPU cost.
    handle.scene.onAfterRenderObservable.add(() => {
      renders += 1;
      now += 4;
    });
    for (const [second, cap] of [30, 60, 15, 30].entries()) {
      // The first second must use the configured cap before any live change.
      if (second > 0) handle.scheduler.setFrameCap(cap);
      const before = renders;
      for (let frame = 0; frame < 60; frame += 1) {
        now = second * 1000 + frame * (1000 / 60);
        renderLoop();
      }
      expect(renders - before).toBe(cap);
    }
  });

  it("re-attaches the gizmo to the live mesh after setMeshAssets rebuilds", () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      editor: true,
    });
    handles.push(handle);
    handle.loadScene({ ...createDefaultScene(), actors: [
      createActor("actor-1", "Hero", { components: [{ id: "body", classId: "SpriteComponent", properties: { assetGuid: "hero" } }] }),
    ] });
    const editor = handle.editor;
    expect(editor).not.toBeNull();
    editor!.gizmos.setTool("translate");
    editor!.setSelectedActors(["actor-1"]);
    const selected = editor!.sync.meshForActor("actor-1");
    expect(editor!.gizmos.attachedMesh()).toBe(selected);

    handle.setMeshAssets({ spritePayloads: new Map([["hero", createDefaultSpritePayload()]]) });
    const live = editor!.sync.meshForActor("actor-1");
    expect(live).not.toBeNull();
    expect(live!.isDisposed()).toBe(false);
    expect(editor!.gizmos.attachedMesh()).toBe(live);
    expect(selected!.isDisposed()).toBe(true);
  });

  it("uses an overlay transform box instead of TRS gizmos when requested", () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      editor: true,
      overlayTransformBox: true,
    });
    handles.push(handle);
    handle.loadScene({
      ...createDefaultScene("2d"),
      actors: [createActor("banner", "Banner")],
    });
    handle.editor!.setSelectedActors(["banner"]);
    expect(handle.editor!.gizmos.attachedMesh()).not.toBeNull();
    expect(handle.editor!.gizmos.positionGizmo.attachedMesh).toBeNull();
    expect(handle.editor!.gizmos.rotationGizmo.attachedMesh).toBeNull();
    expect(handle.editor!.gizmos.scaleGizmo.attachedMesh).toBeNull();
  });

  it("keeps world 2D on axis gizmos when overlayTransformBox is off", () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      editor: true,
      viewportMode: "2d",
    });
    handles.push(handle);
    handle.loadScene({
      ...createDefaultScene("2d"),
      actors: [createActor("sprite", "Sprite")],
    });
    handle.editor!.gizmos.setTool("translate");
    handle.editor!.setSelectedActors(["sprite"]);
    expect(handle.editor!.gizmos.positionGizmo.attachedMesh).toBe(
      handle.editor!.gizmos.attachedMesh(),
    );
    expect(handle.editor!.gizmos.positionGizmo.zGizmo.isEnabled).toBe(false);
  });

  it("attaches the gizmo to a Model actor whose placeholder is unpickable", async () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      editor: true,
    });
    handles.push(handle);
    const mesh = createMeshComponent("mesh", "box");
    mesh.properties.assetGuid = "hero";
    handle.setMeshAssets({
      modelBytes: new Map([["hero", encodeTriangleGlb()]]),
    });
    handle.loadScene({
      ...createDefaultScene(),
      actors: [createActor("hero", "Hero", { components: [mesh] })],
    });
    await handle.whenEditorModelsReady();
    const root = handle.editor!.sync.meshForActor("hero");
    expect(root?.isPickable).toBe(false);
    handle.editor!.gizmos.setTool("translate");
    handle.editor!.setSelectedActors(["hero"]);
    expect(handle.editor!.gizmos.attachedMesh()).toBe(root);
  });

  it("does not attach the gizmo to a locked Model actor", async () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      editor: true,
    });
    handles.push(handle);
    const mesh = createMeshComponent("mesh", "box");
    mesh.properties.assetGuid = "hero";
    handle.setMeshAssets({
      modelBytes: new Map([["hero", encodeTriangleGlb()]]),
    });
    handle.loadScene({
      ...createDefaultScene(),
      actors: [
        createActor("hero", "Hero", { locked: true, components: [mesh] }),
      ],
    });
    await handle.whenEditorModelsReady();
    handle.editor!.gizmos.setTool("translate");
    handle.editor!.setSelectedActors(["hero"]);
    expect(handle.editor!.gizmos.attachedMesh()).toBeNull();
  });

  it("gives a selected actor no gizmo while the Scene is read-only, and one again after", () => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: sharedEngine(), editor: true });
    handles.push(handle);
    handle.loadScene({ ...createDefaultScene(), actors: [createActor("crate", "Crate", { components: [createMeshComponent("mesh", "box")] })] });
    const editor = handle.editor!;
    editor.gizmos.setTool("translate");
    editor.setSelectedActors(["crate"]);
    const mesh = editor.sync.meshForActor("crate");
    expect(editor.gizmos.attachedMesh()).toBe(mesh);
    editor.setReadOnly(true);
    expect(editor.gizmos.attachedMesh()).toBeNull();
    // Selecting it again changes nothing.
    editor.setSelectedActors([]);
    editor.setSelectedActors(["crate"]);
    expect(editor.gizmos.attachedMesh()).toBeNull();
    editor.setReadOnly(false);
    expect(editor.gizmos.attachedMesh()).toBe(mesh);
  });

  it.each(["pbr", "cel"] as const)("outlines an actor apart from the ones attached to it, two levels deep, in the %s render mode", (mode) => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: sharedEngine(), editor: true });
    handles.push(handle);
    handle.setRenderSettings(normalizeRenderSettings({ mode }));
    const parts = (...ids: string[]) => ({ components: ids.map((id) => createMeshComponent(id, "box")) });
    handle.loadScene({ ...createDefaultScene(), actors: [
      createActor("truck", "Truck", parts("cab", "bed")),
      createActor("trailer", "Trailer", { parentId: "truck", ...parts("frame", "hitch") }),
      createActor("crate", "Crate", { parentId: "trailer", ...parts("box", "lid") }),
    ] });
    handle.editor!.setSelectedActors(["truck", "trailer", "crate"]);
    const outlined = ["truck", "trailer", "crate"].map((id) => handle.editor!.sync.visualMeshesForActor(id));
    expect(outlined.map((meshes) => meshes.map((mesh) => mesh.name))).toEqual([
      ["editorActor:truck|cab", "editorActor:truck|bed"],
      ["editorActor:trailer|frame", "editorActor:trailer|hitch"],
      ["editorActor:crate|box", "editorActor:crate|lid"],
    ]);
    const owner = SharedOutlineOwner.forScene(handle.scene);
    const identities = outlined.map((meshes) => new Set(meshes.map((mesh) => owner.identityFor(mesh))));
    expect(identities.map((set) => set.size)).toEqual([1, 1, 1]);
    expect(new Set(identities.flatMap((set) => [...set])).size).toBe(3);
  });

  it.each([1, 2])("carries the actors attached to the one the gizmo drags along with it, each of %i meshes, before the drop", (meshes) => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: sharedEngine(), editor: true });
    handles.push(handle);
    const parts = (id: string) => ({ components: Array.from({ length: meshes }, (_, index) => createMeshComponent(`${id}-${index}`, "box")) });
    handle.loadScene({ ...createDefaultScene(), actors: [
      createActor("truck", "Truck", parts("truck")),
      createActor("trailer", "Trailer", { parentId: "truck", ...parts("trailer") }),
      createActor("crate", "Crate", { parentId: "trailer", ...parts("crate") }),
    ] });
    const editor = handle.editor!;
    editor.gizmos.setTool("translate");
    editor.setSelectedActors(["truck"]);
    /** Where each actor's first mesh is drawn, as the next frame computes it. */
    const drawnAt = () => {
      handle.scene.incrementRenderId();
      return ["truck", "trailer", "crate"].map((id) => editor.sync.visualMeshesForActor(id)[0]!.computeWorldMatrix().getTranslation().x);
    };
    const drag = editor.gizmos.positionGizmo.xGizmo.dragBehavior;
    const at = { dragPlanePoint: Vector3.Zero(), pointerId: 1, pointerInfo: null };
    drag.onDragStartObservable.notifyObservers(at);
    drag.onDragObservable.notifyObservers({ ...at, delta: new Vector3(500, 0, 0), dragPlaneNormal: Vector3.Forward(), dragDistance: 500 });
    expect(drawnAt()).toEqual([500, 500, 500]);
    drag.onDragEndObservable.notifyObservers(at);
    expect(drawnAt()).toEqual([500, 500, 500]);
    // At rest again: static actors' matrices are kept, not computed every frame.
    expect(["truck", "trailer", "crate"].map((id) => editor.sync.meshForActor(id)!.isWorldMatrixFrozen)).toEqual([true, true, true]);
  });

  it("prepares Scene resizing without clearing its last visible drawing buffer", () => {
    const canvas = new FakeCanvas();
    canvas.width = 256;
    canvas.height = 256;
    canvas.clientWidth = 800;
    canvas.clientHeight = 360;
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, {
      sharedEngine: sharedEngine(),
      editor: true,
    });
    handles.push(handle);
    handle.resize();
    expect(canvas.width).toBe(256);
    expect(canvas.height).toBe(256);
  });

  it("holds an unready steady-state editor frame without copying or counting it and resumes automatically", async () => {
    const engine = sharedEngine();
    const source = new FakeCanvas() as unknown as HTMLCanvasElement;
    vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(source);
    const canvas = new FakeCanvas();
    const copy = vi.fn();
    vi.spyOn(canvas, "getContext").mockReturnValue({ clearRect() {}, drawImage: copy });
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(handle);
    const performanceSamples: RenderPerformanceSample[] = [];
    const releasePerformance = handle.observePerformance((sample) => performanceSamples.push(sample));
    await handle.prewarmSceneMaterials();
    const frame = () => { engine.beginFrame(); renderViews(engine); engine.endFrame(); };
    frame();
    expect(handle.scheduler.stats().renderedFrames).toBe(1);
    let ready = false;
    handle.scene.addIsReadyCheck({ isReady: () => ready });
    markSceneReadinessDirty(handle.scene);
    frame();
    frame();
    expect(copy).toHaveBeenCalledTimes(1);
    expect(handle.scheduler.stats().renderedFrames).toBe(1);
    expect(handle.renderDiagnostics().presentation).toMatchObject({ drawn: 1, copied: 1, held: 2 });
    expect(performanceSamples).toHaveLength(1);
    ready = true;
    frame();
    expect(copy).toHaveBeenCalledTimes(2);
    expect(handle.scheduler.stats().renderedFrames).toBe(2);
    expect(performanceSamples).toHaveLength(2);
    expect(performanceSamples[1]!.completedAtMs).toBeGreaterThanOrEqual(performanceSamples[0]!.completedAtMs);
    releasePerformance();
    frame();
    expect(performanceSamples).toHaveLength(2);
  });

  it("retains prepared rendering and material ownership through transform commits and equivalent asset refreshes", async () => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: sharedEngine(), editor: true });
    handles.push(handle);
    const mesh = createMeshComponent("mesh", "box");
    const data = { ...createDefaultScene(), actors: [createActor("a", "A", { components: [mesh] })] };
    handle.setMaterialDocuments(new Map());
    handle.loadScene(data);
    await handle.prewarmSceneMaterials();
    const renderers = [...handle.scene.objectRenderers];
    expect(renderers.length).toBeGreaterThan(0);
    const visual = handle.editor!.sync.meshForActor("a")!;
    const material = visual.material;
    const next = structuredClone(data);
    next.actors[0]!.transform.position = [3, 2, 1];
    handle.loadScene(next);
    handle.setMaterialDocuments(new Map());
    expect(handle.scene.objectRenderers).toEqual(renderers);
    expect(handle.editor!.sync.meshForActor("a")).toBe(visual);
    expect(visual.material).toBe(material);
    expect(visual.position.asArray()).toEqual([3, 2, 1]);
  });

  it("retries a layer's first-frame copy when an unready world holds the composite", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    const frame = () => { engine.beginFrame(); renderViews(engine); engine.endFrame(); };
    await handle.prewarmSceneMaterials();
    frame();
    handle.applyCommand({ type: "sceneLayerLoading", layerId: "overlay", layerLoadId: 1, assetGuid: "overlay" });
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "overlay", assetGuid: "overlay", zOrder: 1, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    const owner = { layerId: "overlay", layerLoadId: 1 };
    await handle.prewarmSceneMaterials(owner);
    let worldReady = false;
    handle.scene.addIsReadyCheck({ isReady: () => worldReady });
    markSceneReadinessDirty(handle.scene);
    handle.setPaused(true);
    let presented = false;
    const fences: Array<() => void> = [];
    const submitted = vi.spyOn(presentation, "submitPresentedFrame").mockImplementation((_engine, draw) => {
      draw();
      let reject!: (error: Error) => void;
      const completed = new Promise<void>((resolve, fail) => { fences.push(resolve); reject = fail; });
      return { completed, cancel: () => reject(new Error("Discarded candidate")), fenceWaiting: () => false };
    });
    const pending = handle.presentFirstFrame(owner).then(() => { presented = true; });
    const copied = handle.renderDiagnostics().presentation!.copied;
    frame();
    await Promise.resolve();
    expect(presented).toBe(false);
    expect(handle.renderDiagnostics().presentation!.copied).toBe(copied);
    worldReady = true;
    frame();
    await Promise.resolve();
    expect(submitted).toHaveBeenCalledTimes(2);
    expect(presented).toBe(false);
    fences[1]!();
    await pending;
    expect(presented).toBe(true);
    expect(handle.renderDiagnostics().presentation!.copied).toBe(copied + 1);
    submitted.mockRestore();
  });

  it("reports hidden pre-snapshot visuals and their published world positions", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
    });
    handles.push(handle);
    for (const [slotId, meshKind] of [[0, "box"], [1, "sphere"]] as const) {
      handle.applyCommand({
        type: "assignMesh",
        slotId,
        meshKind,
        meshAssetGuid: null,
      });
    }
    expect(handle.playVisualStates().every((visual) => !visual.visible)).toBe(true);

    const snapshot = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(snapshot, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 2,
      scriptMs: 0,
      physicsMs: 0,
    });
    for (const [index, slotId, x] of [[0, 0, -3], [1, 1, 3]] as const) {
      writeActorSlot(snapshot, index, {
        slotId,
        position: { x, y: 1, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
        flags: 1,
      });
    }
    handle.pushSnapshot(snapshot);
    runRenderLoop.mock.calls[0]?.[0]?.();
    expect(handle.playVisualStates()).toEqual([
      expect.objectContaining({
        slotId: 0,
        name: "actor-0",
        visible: true,
        position: [-3, 1, 0],
        worldMatrixPosition: [-3, 1, 0],
      }),
      expect.objectContaining({
        slotId: 1,
        name: "actor-1",
        visible: true,
        position: [3, 1, 0],
        worldMatrixPosition: [3, 1, 0],
      }),
    ]);
  });

  it("exposes snapshot actor orientation for spatial audio cones", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
    });
    handles.push(handle);
    const snapshot = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(snapshot, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      scriptMs: 0,
      physicsMs: 0,
    });
    writeActorSlot(snapshot, 0, {
      slotId: 0,
      position: { x: 2, y: 3, z: 4 },
      rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
      scale: { x: 1, y: 1, z: 1 },
      flags: 1,
    });
    handle.pushSnapshot(snapshot);
    runRenderLoop.mock.calls[0]?.[0]?.();
    const pose = handle.lastActorPositions()[0];
    expect(pose).toMatchObject({ slotId: 0, x: 2, y: 3, z: 4 });
    expect(pose?.qx).toBeCloseTo(0, 5);
    expect(pose?.qy).toBeCloseTo(Math.SQRT1_2, 5);
    expect(pose?.qz).toBeCloseTo(0, 5);
    expect(pose?.qw).toBeCloseTo(Math.SQRT1_2, 5);
  });

  function actorSnapshot(frameId: number, x: number): Float32Array {
    const snapshot = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(snapshot, {
      frameId,
      tickIndex: frameId,
      actorCount: 1,
      scriptMs: 0,
      physicsMs: 0,
    });
    writeActorSlot(snapshot, 0, {
      slotId: 0,
      position: { x, y: 1, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
      flags: SNAPSHOT_FLAG_VISIBLE,
    });
    return snapshot;
  }

  it("applies each sampled snapshot once per frame for a registered Play view", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    const renderLoop = runRenderLoop.mock.calls[0]![0]!;
    // Babylon's frame: begin-frame admission prepares the view, the view render
    // loop prepares it again, then end-frame observers restore admission.
    const frame = () => {
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderLoop();
      engine.onEndFrameObservable.notifyObservers(engine);
    };
    const apply = vi.spyOn(snapshotApply, "applySnapshotToScene");
    try {
      handle.applyCommand({
        type: "assignMesh",
        slotId: 0,
        meshKind: "box",
        meshAssetGuid: null,
      });
      handle.pushSnapshot(actorSnapshot(1, 0));
      frame();
      expect(apply).toHaveBeenCalledTimes(1);
      frame();
      expect(apply).toHaveBeenCalledTimes(1);

      handle.pushSnapshot(actorSnapshot(2, 4));
      frame();
      expect(apply).toHaveBeenCalledTimes(2);
      expect(handle.lastActorPositions()[0]?.x).toBe(4);

      // A binding-mutating command invalidates the applied identity even when
      // the sampled snapshot is unchanged.
      handle.applyCommand({
        type: "assignMesh",
        slotId: 1,
        meshKind: "sphere",
        meshAssetGuid: null,
      });
      frame();
      expect(apply).toHaveBeenCalledTimes(3);
    } finally {
      apply.mockRestore();
    }
  });

  it("moves an actor between its tick poses on the frames between them, and holds the newest pose while paused", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    const renderLoop = runRenderLoop.mock.calls[0]![0]!;
    const tickMs = 1000 / 60;
    const epoch = 1_732_000_000_000;
    let frameMs = epoch;
    const clock = vi.spyOn(frameClock, "frameEpochMs").mockImplementation(() => frameMs);
    handles.push({ dispose: () => clock.mockRestore() });
    const frame = (at: number) => {
      frameMs = at;
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderLoop();
      engine.onEndFrameObservable.notifyObservers(engine);
      return handle.playVisualStates()[0]!.position[0];
    };
    const posed = (frameId: number, x: number) => {
      const snapshot = actorSnapshot(frameId, x);
      writeSnapshotHeader(snapshot, { frameId, tickIndex: frameId, actorCount: 1, scriptMs: 0, physicsMs: 0, poseTimeMs: epoch + frameId * tickMs });
      return snapshot;
    };
    handle.applyCommand({ type: "assignMesh", slotId: 0, meshKind: "box", meshAssetGuid: null });
    // 60 Hz ticks drawn at 120 Hz: every other frame brings a pose 0.1 m on; the frames between show the midpoint.
    const shown: number[] = [];
    for (let tick = 1; tick <= 16; tick++) {
      handle.pushSnapshot(posed(tick, tick * 0.1));
      shown.push(frame(epoch + tick * tickMs + 1), frame(epoch + tick * tickMs + 1 + tickMs / 2));
    }
    // After the first frames, while the delay grows to the half tick the beat needs, every frame moves the same.
    const settled = shown.slice(24);
    for (let index = 1; index < settled.length; index++) expect(settled[index]! - settled[index - 1]!).toBeCloseTo(0.05, 5);
    handle.setPaused(true);
    handle.pushSnapshot(posed(17, 1.7));
    handle.scheduler.requestPausedFrame();
    expect(frame(epoch + 17 * tickMs + 1)).toBeCloseTo(1.7, 6);
  });

  /** A Play view on a NullEngine whose frames run the Engine's frame observers and render loop at a chosen time. */
  function gameFrameView() {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    const renderLoop = runRenderLoop.mock.calls[0]![0]!;
    const tickMs = 1000 / 60;
    const epoch = 1_732_000_000_000;
    let frameMs = epoch;
    const epochClock = vi.spyOn(frameClock, "frameEpochMs").mockImplementation(() => frameMs);
    const pageClock = vi.spyOn(frameClock, "frameClockMs").mockImplementation(() => frameMs - epoch);
    handles.push({ dispose: () => { epochClock.mockRestore(); pageClock.mockRestore(); } });
    const frame = (at: number) => {
      frameMs = at;
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderLoop();
      engine.onEndFrameObservable.notifyObservers(engine);
      return handle.playVisualStates()[0]!.position[0];
    };
    const posed = (frameId: number, x: number) => {
      const snapshot = actorSnapshot(frameId, x);
      writeSnapshotHeader(snapshot, { frameId, tickIndex: frameId, actorCount: 1, scriptMs: 0, physicsMs: 0, poseTimeMs: epoch + frameId * tickMs });
      return snapshot;
    };
    handle.applyCommand({ type: "assignMesh", slotId: 0, meshKind: "box", meshAssetGuid: null });
    return { handle, frame, posed, tickMs, epoch };
  }

  it("shows a paired frame's newest pose as it is, and falls back to interpolating between poses when pairing breaks", () => {
    const { handle, frame, posed, tickMs, epoch } = gameFrameView();
    let paired = true;
    const source: GameFrameSource = { beforeSample() {}, afterSample() {}, paired: () => paired, resetClock() {}, gatesSharedPoses: false };
    handle.attachGameFrames(source);
    // 60 Hz logic drawn at 120 Hz, the pose arriving a quarter frame late: paired frames show each pose as it is,
    // the frame it arrives on, with no presentation delay and nothing between poses.
    const shown: number[] = [];
    for (let tick = 1; tick <= 16; tick++) {
      handle.pushSnapshot(posed(tick, tick * 0.1));
      shown.push(frame(epoch + tick * tickMs + tickMs / 4), frame(epoch + tick * tickMs + tickMs * 0.75));
    }
    for (let tick = 1; tick <= 16; tick++) {
      expect(shown[(tick - 1) * 2]).toBeCloseTo(tick * 0.1, 6);
      expect(shown[(tick - 1) * 2 + 1]).toBeCloseTo(tick * 0.1, 6);
    }
    // Pairing breaks (logic below the display rate): frames between poses interpolate again, by the presentation clock.
    paired = false;
    const unpaired: number[] = [];
    for (let tick = 17; tick <= 40; tick++) {
      handle.pushSnapshot(posed(tick, tick * 0.1));
      unpaired.push(frame(epoch + tick * tickMs + 1), frame(epoch + tick * tickMs + 1 + tickMs / 2));
    }
    const between = unpaired.slice(24).filter((x) => Math.abs(x * 10 - Math.round(x * 10)) > 0.2);
    expect(between.length).toBeGreaterThan(8);
    const settled = unpaired.slice(24);
    for (let index = 1; index < settled.length; index++) expect(settled[index]! - settled[index - 1]!).toBeCloseTo(0.05, 5);
    // Paired again: the next frame draws the newest pose, not the point between poses the last frame drew.
    paired = true;
    expect(frame(epoch + 40 * tickMs + 1 + tickMs * 0.75)).toBeCloseTo(4, 6);
  });

  it("runs an in-process game frame before the frame samples and signals a worker frame after it, once per tick", () => {
    const { handle, frame, posed, tickMs, epoch } = gameFrameView();
    const order: string[] = [];
    let logicFrame = 0;
    const source: GameFrameSource = {
      // An in-process runtime: its frame's pose is pushed before the view samples.
      beforeSample: (now) => {
        logicFrame++;
        order.push(`logic ${logicFrame} at ${Math.round(now)}`);
        handle.pushSnapshot(posed(logicFrame, logicFrame));
      },
      afterSample: () => order.push(`signal, showing ${handle.playVisualStates()[0]!.position[0]}`),
      paired: () => true,
      resetClock() {},
      gatesSharedPoses: false,
    };
    handle.attachGameFrames(source);
    const shown = [1, 2, 3].map((n) => frame(epoch + n * tickMs));
    // Each frame shows the logic it ran itself: zero frames of latency.
    expect(shown).toEqual([1, 2, 3]);
    expect(order).toEqual(["logic 1 at 17", "signal, showing 1", "logic 2 at 33", "signal, showing 2", "logic 3 at 50", "signal, showing 3"]);
    handle.attachGameFrames(null);
    frame(epoch + 4 * tickMs);
    expect(order).toHaveLength(6);
  });

  it("holds a shared-memory pose newer than the last answered frame until a later frame", () => {
    const { handle, frame, epoch, tickMs } = gameFrameView();
    const pair = SeqLockSnapshotPair.create(8, 1);
    handle.applyCommand({ type: "snapshotLayout", capacity: 8, generation: 1, shared: pair.sharedBuffers()! });
    handle.applyCommand({ type: "assignMesh", slotId: 0, meshKind: "box", meshAssetGuid: null });
    handle.attachGameFrames({ beforeSample() {}, afterSample() {}, paired: () => true, resetClock() {}, gatesSharedPoses: true });
    const publish = (frameId: number, x: number) => {
      const buffer = pair.beginWrite();
      writeSnapshotHeader(buffer, { frameId, tickIndex: frameId, actorCount: 1, scriptMs: 0, physicsMs: 0, layoutGeneration: 1, poseTimeMs: epoch + frameId * tickMs });
      writeActorSlot(buffer, 0, { slotId: 0, position: { x, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE });
      pair.publish();
    };
    publish(1, 1);
    handle.releaseSnapshotFrame(1);
    expect(frame(epoch + tickMs)).toBe(1);
    // The worker wrote frame 2's pose before its answer reached the page: the frame keeps showing frame 1.
    publish(2, 2);
    expect(frame(epoch + 2 * tickMs)).toBe(1);
    handle.releaseSnapshotFrame(2);
    expect(frame(epoch + 3 * tickMs)).toBe(2);
    // A pose published outside a frame (a Step) shows once its notice releases it.
    publish(3, 3);
    handle.notifySharedSnapshot!(3);
    expect(frame(epoch + 4 * tickMs)).toBe(3);
  });

  it("moves the main Scene's Layer Camera between its tick poses at the time the frame shows the actors", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    const renderLoop = runRenderLoop.mock.calls[0]![0]!;
    const tickMs = 1000 / 60;
    const epoch = 1_732_000_000_000;
    let frameMs = epoch;
    const clock = vi.spyOn(frameClock, "frameEpochMs").mockImplementation(() => frameMs);
    handles.push({ dispose: () => clock.mockRestore() });
    const frame = (at: number) => {
      frameMs = at;
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderLoop();
      engine.onEndFrameObservable.notifyObservers(engine);
      return { camera: handle.scene.activeCamera!.position.x, actor: handle.playVisualStates()[0]!.position[0] };
    };
    handle.applyCommand({ type: "assignMesh", slotId: 0, meshKind: "box", meshAssetGuid: null });
    // A 2D follow camera: each tick moves the actor and the camera 0.1 on, both at that tick's pose time.
    const shown: Array<{ camera: number; actor: number }> = [];
    for (let tick = 1; tick <= 16; tick++) {
      const poseTimeMs = epoch + tick * tickMs;
      const snapshot = actorSnapshot(tick, tick * 0.1);
      writeSnapshotHeader(snapshot, { frameId: tick, tickIndex: tick, actorCount: 1, scriptMs: 0, physicsMs: 0, poseTimeMs });
      handle.pushSnapshot(snapshot);
      handle.applyCommand({ type: "sceneCamera", camera: { x: tick * 0.1, y: 0, rotation: 0, zoom: 1 }, bounds: { width: 16, height: 9 }, poseTimeMs });
      shown.push(frame(poseTimeMs + 1), frame(poseTimeMs + 1 + tickMs / 2));
    }
    expect(handle.scene.activeCamera!.name).toBe("playLayerCamera");
    // Once the delay settles, the camera stays exactly on the actor it follows, frame after frame, half a tick apart.
    for (const { camera, actor } of shown.slice(24)) expect(camera).toBeCloseTo(actor, 5);
    const settled = shown.slice(24).map(({ camera }) => camera);
    for (let index = 1; index < settled.length; index++) expect(settled[index]! - settled[index - 1]!).toBeCloseTo(0.05, 5);
  });

  it.each([59.94, 90, 120, 144])("advances the water clock evenly at %s Hz from 60 Hz ticks, and holds it while paused", (displayHz) => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    const renderLoop = runRenderLoop.mock.calls[0]![0]!;
    const tickMs = 1000 / 60;
    const frameMs = 1000 / displayHz;
    const epoch = 1_732_000_000_000;
    let now = epoch;
    const clock = vi.spyOn(frameClock, "frameEpochMs").mockImplementation(() => now);
    handles.push({ dispose: () => clock.mockRestore() });
    handle.applyCommand({ type: "assignMesh", slotId: 0, meshKind: "box", meshAssetGuid: null });
    let pushed = 0;
    const times: number[] = [];
    const draw = (frame: number, ticking = true) => {
      now = epoch + frame * frameMs;
      // Each tick's pose and water time are readable 1 ms after the time the tick stands for.
      while (ticking && epoch + (pushed + 1) * tickMs + 1 <= now) {
        pushed++;
        const snapshot = actorSnapshot(pushed, pushed * 0.1);
        writeSnapshotHeader(snapshot, { frameId: pushed, tickIndex: pushed, actorCount: 1, scriptMs: 0, physicsMs: 0, poseTimeMs: epoch + pushed * tickMs });
        handle.pushSnapshot(snapshot);
        handle.applyCommand({ type: "waterTime", seconds: (pushed * tickMs) / 1000, frameId: pushed });
      }
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderLoop();
      engine.onEndFrameObservable.notifyObservers(engine);
      return sceneWaterTime(handle.scene);
    };
    for (let frame = 1; frame <= displayHz * 2; frame++) times.push(draw(frame));
    // Water time is simulated time: once the delay settles, each frame advances it by the frame's own interval.
    const steps = times.slice(Math.round(displayHz)).map((time, index, all) => index === 0 ? null : (time - all[index - 1]!) / (frameMs / 1000)).slice(1);
    for (const step of steps) expect(step!).toBeGreaterThan(0.97);
    for (const step of steps) expect(step!).toBeLessThan(1.03);
    handle.setPaused(true);
    const held = [draw(displayHz * 2 + 1, false), draw(displayHz * 2 + 2, false), draw(displayHz * 2 + 3, false)];
    expect(new Set(held).size).toBe(1);
  });

  it("marks the session trail when its graphics context is lost and restored, and as it is disposed", () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    resetSessionTrail();
    engine.onContextLostObservable.notifyObservers(engine);
    engine.onContextRestoredObservable.notifyObservers(engine);
    handle.dispose();
    const stages = sessionTrail().map((mark) => mark.stage);
    expect(stages.slice(0, 3)).toEqual(["play: graphics context lost", "play: graphics context restored", "play: disposing"]);
    expect(stages).toContain("play: disposed");
    resetSessionTrail();
  });

  describe("a slot id an actor takes after another left it", () => {
    // A tick's commands and its snapshot are separate deliveries: a frame can draw between them, and it applies the
    // snapshot of the tick before, which knows nothing of those commands.
    function play() {
      const engine = sharedEngine();
      const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
      const { handle } = playHandle(engine);
      const renderLoop = runRenderLoop.mock.calls[0]![0]!;
      const frame = () => {
        engine.onBeginFrameObservable.notifyObservers(engine);
        renderLoop();
        engine.onEndFrameObservable.notifyObservers(engine);
      };
      return { handle, frame };
    }

    /** A snapshot that poses `slots` at x = `frameId`. */
    function posing(frameId: number, slots: number[], flags = SNAPSHOT_FLAG_VISIBLE): Float32Array {
      const snapshot = new Float32Array(snapshotFloatCount(8));
      writeSnapshotHeader(snapshot, { frameId, tickIndex: frameId, actorCount: slots.length, scriptMs: 0, physicsMs: 0 });
      slots.forEach((slotId, row) => writeActorSlot(snapshot, row, {
        slotId, position: { x: frameId, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags,
      }));
      return snapshot;
    }

    it("keeps a Scene Layer actor's visual when frames draw before the snapshots of the ticks that freed and reused its slot", () => {
      const { handle, frame } = play();
      handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
      const layer = handle.sceneLayerScenes()[0]!.scene;
      const inLayer = SNAPSHOT_FLAG_VISIBLE | SNAPSHOT_FLAG_OVERLAY;
      const spawnCard = (actorGuid: string) => {
        handle.applyCommand({ type: "spawn", slotId: 3, actorGuid, classId: "SceneLayerActor", sceneLayerId: "hud" });
        handle.applyCommand({ type: "assignMesh", slotId: 3, meshAssetGuid: null, meshKind: "2dtexture", actorGuid });
      };
      spawnCard("card-a");
      handle.pushSnapshot(posing(1, [3], inLayer));
      frame();
      expect(layer.getMeshByName("actor-3")!.isVisible).toBe(true);

      // Tick 2: card A leaves, and a frame draws before the tick's snapshot arrives.
      handle.applyCommand({ type: "despawn", slotId: 3, actorGuid: "card-a" });
      frame();
      expect(layer.getMeshByName("actor-3")).toBeNull();
      handle.pushSnapshot(posing(2, [], inLayer));
      frame();

      // Tick 3: card B takes the slot, and again a frame draws first.
      spawnCard("card-b");
      const card = layer.getMeshByName("actor-3")!;
      frame();
      expect(card.isDisposed()).toBe(false);
      expect(card.isVisible).toBe(false);
      handle.pushSnapshot(posing(3, [3], inLayer));
      frame();
      expect(layer.getMeshByName("actor-3")).toBe(card);
      expect(card.isVisible).toBe(true);
      expect(card.position.x).toBe(3);
    });

    it("keeps a world actor's visual when its slot was freed the tick before", () => {
      const { handle, frame } = play();
      const spawn = (actorGuid: string, meshKind: string) => {
        handle.applyCommand({ type: "spawn", slotId: 4, actorGuid, classId: "Actor" });
        handle.applyCommand({ type: "assignMesh", slotId: 4, meshAssetGuid: null, meshKind, actorGuid });
      };
      spawn("crate", "box");
      handle.pushSnapshot(posing(1, [4]));
      frame();

      // Tick 2: the crate leaves, and a frame draws before the tick's snapshot arrives.
      handle.applyCommand({ type: "despawn", slotId: 4, actorGuid: "crate" });
      frame();
      expect(handle.scene.getMeshByName("actor-4")).toBeNull();

      // That snapshot arrives with tick 3's commands right behind it: no frame applies it before the ball exists.
      handle.pushSnapshot(posing(2, []));
      spawn("ball", "sphere");
      const ball = handle.scene.getMeshByName("actor-4")!;
      // The crate's row never counted for the slot, so the ball waits hidden for a snapshot of its own.
      expect(ball.isVisible).toBe(false);
      frame();
      expect(ball.isDisposed()).toBe(false);
      handle.pushSnapshot(posing(3, [4]));
      frame();
      expect(handle.scene.getMeshByName("actor-4")).toBe(ball);
      expect(ball.isVisible).toBe(true);
      expect(ball.position.x).toBe(3);
    });

    it.each(["2dtexture", "box"])("keeps a %s when a snapshot written before its slot was freed is received after that", (meshKind) => {
      const { handle, frame } = play();
      const inLayer = meshKind === "2dtexture";
      if (inLayer) handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
      const drawn = () => (inLayer ? handle.sceneLayerScenes()[0]!.scene : handle.scene).getMeshByName("actor-3");
      const spawn = (actorGuid: string) => {
        handle.applyCommand({ type: "spawn", slotId: 3, actorGuid, classId: "SceneLayerActor", ...(inLayer ? { sceneLayerId: "hud" } : {}) });
        handle.applyCommand({ type: "assignMesh", slotId: 3, meshAssetGuid: null, meshKind, actorGuid });
      };
      // As the game worker does it: ticks write poses, and a post copies the last one written, however old.
      const written = SeqLockSnapshotPair.create(256);
      const write = (slots: number[]) => {
        written.beginWrite().set(posing(written.publishedSerial() + 1, slots, SNAPSHOT_FLAG_VISIBLE | (inLayer ? SNAPSHOT_FLAG_OVERLAY : 0)));
        writeSnapshotDirtyMeta(written.writerDirtyView()!, written.publishedSerial() + 1, SNAPSHOT_DIRTY_FLAG_TRACKED | SNAPSHOT_DIRTY_FLAG_FULL, slots.length, true);
        written.publish();
      };
      const post = () => {
        const copy = new Float32Array(written.floatCount);
        written.tryRead(copy);
        return copy;
      };
      write([3]);
      spawn("a");
      handle.pushSnapshot(post());
      frame();
      expect(drawn()!.isVisible).toBe(true);
      // A tap removes the actor between two ticks, and a post held back until now follows it.
      handle.applyCommand({ type: "despawn", slotId: 3, actorGuid: "a", serial: 1 });
      handle.pushSnapshot(post());
      frame();
      expect(drawn()).toBeNull();
      // The next tick's pose is without it. Another tap adds one that takes the slot before that pose is posted.
      write([]);
      spawn("b");
      const visual = drawn()!;
      handle.pushSnapshot(post());
      frame();
      expect(drawn()).toBe(visual);
      expect(visual.isVisible).toBe(false);
      write([3]);
      handle.pushSnapshot(post());
      frame();
      expect(drawn()).toBe(visual);
      expect(visual.isVisible).toBe(true);
    });

    it("does not take a buffer the sampler ignores for the despawn tick's snapshot", () => {
      const { handle, frame } = play();
      handle.applyCommand({ type: "spawn", slotId: 4, actorGuid: "crate", classId: "Actor" });
      handle.applyCommand({ type: "assignMesh", slotId: 4, meshAssetGuid: null, meshKind: "box", actorGuid: "crate" });
      handle.pushSnapshot(posing(1, [4]));
      frame();
      handle.applyCommand({ type: "despawn", slotId: 4, actorGuid: "crate" });
      // An unpublished spare: the view still holds the snapshot that lists the crate.
      handle.pushSnapshot(new Float32Array(snapshotFloatCount(8)));
      frame();
      expect(handle.scene.getMeshByName("actor-4")).toBeNull();
    });
  });

  it("moves a bone-attached camera with its bone on running frames that bring no new pose, without re-applying the snapshot", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    const renderLoop = runRenderLoop.mock.calls[0]![0]!;
    const frame = () => {
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderLoop();
      engine.onEndFrameObservable.notifyObservers(engine);
    };
    const apply = vi.spyOn(snapshotApply, "applySnapshotToScene");
    try {
      handle.applyCommand({ type: "assignMesh", slotId: 0, meshKind: "box", meshAssetGuid: null });
      handle.applyCommand({
        type: "assignMesh", slotId: 1, meshKind: "camera", meshAssetGuid: null,
        camera: { projectionMode: "perspective", fieldOfView: 60 },
      });
      // The runtime possesses the Scene's Default Camera when it starts.
      handle.applyCommand({ type: "possessCamera", slotId: 1 });
      // The host animates this joint between poses, as Babylon does a model's bones.
      const head = new TransformNode("Head", handle.scene);
      head.parent = handle.scene.getMeshByName("actor-0")!;
      head.position.y = 2;
      handle.applyCommand({ type: "attachToBone", slotId: 1, targetSlotId: 0, boneName: "Head" });
      const snapshot = new Float32Array(snapshotFloatCount(8));
      writeSnapshotHeader(snapshot, { frameId: 1, tickIndex: 1, actorCount: 2, scriptMs: 0, physicsMs: 0 });
      for (const slotId of [0, 1]) {
        writeActorSlot(snapshot, slotId, {
          slotId, position: { x: 10, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 },
          flags: SNAPSHOT_FLAG_VISIBLE,
        });
      }
      handle.pushSnapshot(snapshot);
      frame();
      const camera = handle.scene.getCameraByName(`${AUTHORED_CAMERA_PREFIX}1`)!;
      expect(handle.scene.activeCamera).toBe(camera);
      expect(camera.position.asArray()).toEqual([10, 2, 0]);
      head.position.y = 5;
      frame();
      expect(camera.position.asArray()).toEqual([10, 5, 0]);
      expect(apply).toHaveBeenCalledTimes(1);
      // A paused session's frames apply nothing: the camera holds until the next pose.
      handle.setGameTimePaused(true);
      head.position.y = 7;
      frame();
      expect(camera.position.asArray()).toEqual([10, 5, 0]);
    } finally {
      apply.mockRestore();
    }
  });

  it("publishes actor positions as each snapshot lands, not only when it is applied", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    const renderLoop = runRenderLoop.mock.calls[0]![0]!;
    handle.pushSnapshot(actorSnapshot(1, 3));
    expect(handle.lastActorPositions()[0]).toMatchObject({ slotId: 0, x: 3, y: 1 });
    renderLoop();
    expect(handle.lastActorPositions()[0]?.x).toBe(3);
    handle.pushSnapshot(actorSnapshot(2, 8));
    expect(handle.lastActorPositions()[0]?.x).toBe(8);
    renderLoop();
    expect(handle.lastActorPositions()[0]?.x).toBe(8);
  });

  it("decodes no actor rows for snapshots that are superseded before a frame or a read samples them", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    const renderLoop = runRenderLoop.mock.calls[0]![0]!;
    const sample = vi.spyOn(SnapshotSampler.prototype, "sample");
    try {
      // Several snapshots land between two frames (a slow frame, a sim catching up): only the last is ever drawn.
      handle.pushSnapshot(actorSnapshot(1, 3));
      handle.pushSnapshot(actorSnapshot(2, 5));
      handle.pushSnapshot(actorSnapshot(3, 8));
      expect(sample).not.toHaveBeenCalled();
      renderLoop();
      expect(handle.lastActorPositions()[0]?.x).toBe(8);
    } finally {
      sample.mockRestore();
    }
  });

  it("applies component motion against the same snapshot without recreating the actor visual", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    const renderLoop = runRenderLoop.mock.calls[0]![0]!;
    const frame = () => {
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderLoop();
      engine.onEndFrameObservable.notifyObservers(engine);
    };
    handle.applyCommand({ type: "assignMesh", slotId: 0, primaryComponentId: "visual", meshKind: "box", meshAssetGuid: null });
    handle.pushSnapshot(actorSnapshot(1, 4));
    frame();
    const mesh = handle.scene.getMeshByName("actor-0")!;
    const material = mesh.material;
    handle.applyCommand({ type: "setComponentTransforms", slotId: 0, parts: [{ componentId: "visual", transform: {
      position: { x: 3, y: 2, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 2, y: 2, z: 2 },
    } }] });
    frame();
    expect(handle.scene.getMeshByName("actor-0")).toBe(mesh);
    expect(mesh.getAbsolutePosition().asArray()).toEqual([7, 3, 0]);
    expect(mesh.getWorldMatrix().getRow(0)!.asArray()).toEqual([2, 0, 0, 0]);
    expect(mesh.material).toBe(material);
    frame();
    expect(mesh.getAbsolutePosition().asArray()).toEqual([7, 3, 0]);
  });

  it("restores an already-blocked material dirty mechanism after snapshot apply", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    handle.scene.blockMaterialDirtyMechanism = true;
    handle.pushSnapshot(actorSnapshot(1, 0));
    engine.onBeginFrameObservable.notifyObservers(engine);
    runRenderLoop.mock.calls[0]?.[0]?.();
    engine.onEndFrameObservable.notifyObservers(engine);
    expect(handle.scene.blockMaterialDirtyMechanism).toBe(true);
  });

  it("syncs the audio listener once per applied snapshot even when the frame cap skips the render", async () => {
    const { AudioService } = await import("./audio-service");
    const { FakeAudioPlaybackBackend } = await import("./audio-playback-backend");
    const listener = vi.spyOn(AudioService.prototype, "syncListener");
    try {
      const engine = sharedEngine();
      const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
      const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
      const handle = createEngine(canvas, {
        sharedEngine: engine,
        playMode: true,
        frameCap: 1,
        audioBackend: new FakeAudioPlaybackBackend(),
      });
      handles.push(handle);
      await handle.prewarmSceneMaterials();
      const renderLoop = runRenderLoop.mock.calls[0]![0]!;
      const frame = () => {
        engine.onBeginFrameObservable.notifyObservers(engine);
        renderLoop();
        engine.onEndFrameObservable.notifyObservers(engine);
      };
      handle.applyCommand({ type: "sceneCamera", camera: { x: 3, y: -1, rotation: 0, zoom: 1 }, bounds: { width: 16, height: 9 }, poseTimeMs: 0 });
      handle.pushSnapshot(actorSnapshot(1, 0));
      engine.onBeginFrameObservable.notifyObservers(engine);
      await handle.prewarmSceneMaterials();
      frame();
      expect(listener).toHaveBeenCalledTimes(1);
      // The Layer Camera in view hears from its centre on the XY plane, not from 500 units in front of it.
      expect(listener.mock.calls[0]![0]).toMatchObject({ x: 3, y: -1, z: 0 });
      expect(handle.scheduler.stats().renderedFrames).toBe(1);

      // The 1 fps cap refuses the next draw, but the applied snapshot still
      // owns audio: one listener sync for the newly pushed snapshot.
      handle.pushSnapshot(actorSnapshot(2, 4));
      frame();
      expect(handle.scheduler.stats().renderedFrames).toBe(1);
      expect(listener).toHaveBeenCalledTimes(2);
    } finally {
      listener.mockRestore();
    }
  });

  it("reports shared-engine GPU attribution and null gpuMs with two registered Play views", async () => {
    const engine = sharedEngine();
    const first = playHandle(engine);
    const second = playHandle(engine);
    await first.handle.prewarmSceneMaterials();
    await second.handle.prewarmSceneMaterials();
    // A Play handle disables sibling views on construction so the overlay owns
    // the framebuffer; re-enable the first to model two live Play clients.
    first.handle.setRegisterViewEnabled(true);
    first.handle.pushSnapshot(actorSnapshot(1, 0));
    engine.onBeginFrameObservable.notifyObservers(engine);
    await first.handle.prewarmSceneMaterials();
    renderViews(engine);
    engine.onEndFrameObservable.notifyObservers(engine);
    // Model a timer-capable driver for attribution only; NullEngine supplies no
    // GPU sample, and these diagnostics must not attribute a shared frame to one view.
    Object.assign(engine.getCaps(), { timerQuery: {} });
    const diagnostics = first.handle.renderDiagnostics();
    expect(diagnostics.gpuAttribution).toBe("shared-engine");
    expect(diagnostics.gpuMs).toBeNull();
    expect(diagnostics.pressure?.gpuMs).toBeNull();
    expect(diagnostics.pressure?.cpuMs).toBeGreaterThanOrEqual(0);
  });

  it("feeds cpuMs-only pressure samples for free-running editor views", async () => {
    const engine = sharedEngine();
    const { handle } = editorHandle(engine);
    await handle.prewarmSceneMaterials();
    const renderLoop = () => renderViews(engine);
    engine.onBeginFrameObservable.notifyObservers(engine);
    renderLoop();
    engine.onEndFrameObservable.notifyObservers(engine);
    engine.onBeginFrameObservable.notifyObservers(engine);
    renderLoop();
    engine.onEndFrameObservable.notifyObservers(engine);
    const pressure = handle.renderDiagnostics().pressure;
    expect(pressure?.cpuMs).toBeGreaterThanOrEqual(0);
    // Editor viewports are free-running: presented-frame intervals measure
    // host event-loop contention, not frame cost, and are not reported.
    expect(pressure?.presentationMs).toBeNull();
    expect(pressure?.gpuMs).toBeNull();
  });

  it("rebinds editor MeshComponent materials after setMaterialDocuments", () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      editor: true,
    });
    handles.push(handle);
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.materialGuid = "mat-1";
    handle.loadScene({
      ...createDefaultScene(),
      actors: [createActor("a", "A", { components: [mesh] })],
    });
    const visual = handle.editor!.sync.meshForActor("a");
    expect(visual).not.toBeNull();
    expect(visual?.material?.name ?? "").not.toContain("mat-1");

    handle.setMaterialDocuments(
      new Map([["mat-1", createDefaultMaterialDocument()]]),
    );
    expect(handle.editor!.sync.meshForActor("a")).toBe(visual);
    expect(visual?.material?.name).toContain("mat-1");
  });

  it("coalesces setMaterialDocuments, setMeshAssets, and loadScene into one apply inside batchEditorApply", () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      editor: true,
    });
    handles.push(handle);
    const mesh = createMeshComponent("c1", "box");
    const initialScene = {
      ...createDefaultScene(),
      actors: [createActor("a", "A", { components: [mesh] })],
    };
    handle.loadScene(initialScene);
    const applySpy = vi.spyOn(handle.editor!.sync, "apply");
    const matDoc = createDefaultMaterialDocument();
    const updatedMesh = createMeshComponent("c1", "box");
    updatedMesh.properties.materialGuid = "mat-batched";
    const nextScene = {
      ...createDefaultScene(),
      actors: [createActor("a", "A", { components: [updatedMesh] })],
    };

    handle.batchEditorApply!(() => {
      handle.setMaterialDocuments(new Map([["mat-batched", matDoc]]));
      handle.setMeshAssets({ pixelsPerUnit: 64 });
      handle.loadScene(nextScene);
    });

    expect(applySpy).toHaveBeenCalledTimes(1);
    expect(handle.editor!.sync.meshForActor("a")?.material?.name).toContain("mat-batched");
    // Re-sending the exact same MaterialDocument reference skips re-applying.
    applySpy.mockClear();
    handle.setMaterialDocuments(new Map([["mat-batched", matDoc]]));
    expect(applySpy).not.toHaveBeenCalled();
  });

  it("syncEditorPlayState unpauses, resizes, and invalidates when Play ends", () => {
    const engine = sharedEngine();
    const resize = vi.spyOn(engine, "resize");
    const { handle } = editorHandle(engine);
    handle.setPaused(true);
    handle.scheduler.noteRendered();
    expect(handle.scheduler.shouldRender()).toBe(false);

    syncEditorPlayState(handle, false);

    expect(handle.scheduler.shouldRender()).toBe(true);
    expect(resize).toHaveBeenCalled();
  });

  it("frees the editor view's render targets while Play covers it, and prepares them again when Play ends", async () => {
    const engine = sharedEngine();
    engine.getCaps().maxMSAASamples = 4;
    const { handle } = editorHandle(engine);
    await handle.prewarmSceneMaterials();
    // The world view's multisampled scene colour: Play's targets come on top of it on the shared Engine.
    const held = () => managedRenderReservations(engine).categoryBytes.sceneColor;
    expect(held()).toBeGreaterThan(0);
    syncEditorPlayState(handle, true);
    expect(held()).toBe(0);
    syncEditorPlayState(handle, false);
    const frame = () => { engine.beginFrame(); renderViews(engine); engine.endFrame(); };
    await vi.waitFor(() => { frame(); expect(held()).toBeGreaterThan(0); }, { timeout: 5_000 });
  });

  it("disables the Scene registerView while overlay Play owns the framebuffer", () => {
    const engine = sharedEngine();
    const { handle: editor, canvas: editorCanvas } = editorHandle(engine);
    const { handle: hidden, canvas: hiddenCanvas } = editorHandle(engine);
    hidden.setRegisterViewEnabled(false);
    const playCanvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const play = createEngine(playCanvas, {
      sharedEngine: engine,
      playMode: true,
    });

    const editorView = engine.views.find((view) => view.target === editorCanvas);
    const hiddenView = engine.views.find((view) => view.target === hiddenCanvas);
    const playView = engine.views.find((view) => view.target === playCanvas);
    expect(editorView?.enabled).toBe(false);
    expect(playView?.enabled).toBe(true);

    play.dispose();
    syncEditorPlayState(editor, false);
    expect(editorView?.enabled).toBe(true);
    // A view that was already off before Play (a hidden tab) stays off.
    expect(hiddenView?.enabled).toBe(false);
  });

  it("does not setSize from a disabled Scene view while Play is open", () => {
    const engine = sharedEngine();
    const { handle, canvas } = editorHandle(engine);
    Object.assign(canvas, { clientWidth: 640, clientHeight: 360 });
    syncEditorPlayState(handle, true);
    const setSize = vi.spyOn(engine, "setSize");
    handle.resize();
    expect(setSize).not.toHaveBeenCalled();
  });

  it("uses authored environmentColor as the Play clear color", () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      playMode: true,
      environmentColor: [0.2, 0.4, 0.6],
    });
    handles.push(handle);
    expect(handle.scene.clearColor.r).toBeCloseTo(0.2);
    expect(handle.scene.clearColor.g).toBeCloseTo(0.4);
    expect(handle.scene.clearColor.b).toBeCloseTo(0.6);
    expect(handle.scene.clearColor.a).toBe(1);
  });

  it("asks for a frame of a paused game once its graphics context is restored: the canvas came back empty", () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    const requested = () => handle.renderDiagnostics().frameAdmission!.pausedFrameRequested;
    handle.setGameTimePaused(true);
    engine.onContextLostObservable.notifyObservers(engine);
    expect(requested()).toBe(false);
    engine.onContextRestoredObservable.notifyObservers(engine);
    expect(requested()).toBe(true);
  });

  it("keeps drawing a paused game after a context restore until what comes back over several frames is shown", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    await handle.prewarmSceneMaterials();
    let now = performance.now();
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const drawn = () => handle.renderDiagnostics().presentation!.drawn;
    /** The frames drawn while `ms` pass, 100 ms apart. */
    const frames = async (ms: number) => {
      const before = drawn();
      for (let passed = 0; passed < ms; passed += 100) {
        now += 100;
        engine.beginFrame(); renderViews(engine); engine.endFrame();
        // The restored world prepares its graph between frames.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      return drawn() - before;
    };
    const restore = async () => {
      engine.onContextLostObservable.notifyObservers(engine);
      engine.onContextRestoredObservable.notifyObservers(engine);
      for (let index = 0; index < 50 && !(await frames(100)); index++);
    };
    await frames(300);
    handle.setGameTimePaused(true);
    expect(await frames(1000)).toBe(0);
    await restore();
    // A layer's graph or a probe's capture may not be back in the first frame: the paused game draws on, then rests again.
    expect(await frames(4000)).toBe(40);
    // A program still links, so what it draws is still missing: the wait starts again from it.
    const caps = vi.spyOn(engine, "getCaps").mockReturnValue({ ...engine.getCaps(), parallelShaderCompile: {} as never });
    const effects = (engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects;
    effects.linking = { isReady: () => false, getCompilationError: () => "", dispose() {} };
    expect(await frames(3000)).toBe(30);
    delete effects.linking;
    expect(await frames(4000)).toBe(40);
    await frames(1500);
    expect(await frames(1000)).toBe(0);
    caps.mockRestore();
    // A game paused while a restored context still settles draws on too.
    handle.setGameTimePaused(false);
    await restore();
    handle.setGameTimePaused(true);
    expect(await frames(1000)).toBe(10);
    // On a slow device one of the first restored frames alone takes longer than the whole wait: it draws on all the same.
    await restore();
    now += 6000;
    expect(await frames(4000)).toBe(40);
    await frames(1500);
    expect(await frames(1000)).toBe(0);
  });

  it("keeps the scaling level across a WebGL context restore", () => {
    const engine = sharedEngine();
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
      hardwareScalingLevel: 1,
    });
    handles.push(handle);
    const logs: string[] = [];
    const unsubscribe = engineCommandBus.subscribe((command) => {
      if (command.type === "log") logs.push(command.message);
    });
    handle.scaling.configureQuality({ scale: 0.8 });
    expect(handle.scaling.getLevel()).toBe(1.25);
    engine.onContextLostObservable.notifyObservers(engine);
    engine.onContextRestoredObservable.notifyObservers(engine);
    expect(handle.scaling.getLevel()).toBe(1.25);
    expect(logs.some((message) => /context lost/i.test(message))).toBe(true);
    expect(logs.some((message) => /context restored/i.test(message))).toBe(
      true,
    );
    unsubscribe();
  });

  it("applies Engine Settings hardware scaling to the shared Engine", () => {
    const engine = sharedEngine();
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
      hardwareScalingLevel: 1.5,
    });
    handles.push(handle);
    expect(handle.scaling.getLevel()).toBe(1.5);
  });

  it.each([false, true])("keeps post-process materials and passes after asynchronous readiness (Play: %s)", async (playMode) => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: sharedEngine(),
      playMode,
      editor: !playMode,
      materialDocuments: new Map([
        ["pp", createDefaultMaterialDocument("Scene Color", "postProcess")],
      ]),
    });
    try {
      handle.setPostProcessStack([
        { id: "pass-1", materialGuid: "pp", enabled: true },
        { id: "pass-2", materialGuid: "pp", enabled: true },
      ]);
      const created = captureGraphPasses();
      await handle.prewarmSceneMaterials();
      const material = handle.scene.getMaterialByName("material:pp");
      expect(material).toBeInstanceOf(NodeMaterial);
      expect(handle.postProcessPassCount()).toBe(2);
      const passes = [...created];

      await prewarmMaterial(material as NodeMaterial, null);
      // Two independent pass materials intentionally share this display name.
      expect(handle.scene.materials).toContain(material);
      expect(created).toEqual(passes);
      expect(handle.postProcessPassCount()).toBe(2);

      handle.setPostProcessStack([]);
      await handle.prewarmSceneMaterials();
      expect(handle.postProcessPassCount()).toBe(0);
      expect(handle.scene.getMaterialByName("material:pp")).toBeNull();
    } finally {
      handle.dispose();
    }
  });

  it("routes editor, Play and Scene Layer post effects through their coordinators", async () => {
    const attach = vi.spyOn(SceneRenderCoordinator.prototype, "attachPostProcess");
    const options = { sharedEngine: sharedEngine(), materialDocuments: new Map([["pp", createDefaultMaterialDocument("Scene Color", "postProcess")]]), postProcessStack: [{ id: "pass", materialGuid: "pp", enabled: true }] };
    const editor = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { ...options, editor: true });
    handles.push(editor);
    editor.setPostProcessStack(options.postProcessStack);
    await editor.prewarmSceneMaterials();
    expect(attach.mock.calls.some(([value]) => value.scene === editor.scene && value.camera === editor.scene.activeCamera)).toBe(true);
    expect(editor.postProcessPassCount()).toBe(1);
    const play = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { ...options, playMode: true });
    handles.push(play);
    expect(attach.mock.calls.some(([value]) => value.scene === play.scene && value.camera === play.scene.activeCamera)).toBe(true);
    play.applyCommand({ type: "sceneLayerCreate", layerId: "overlay", assetGuid: "overlay", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    play.applyCommand({ type: "sceneLayerPostProcess", postProcessStack: options.postProcessStack });
    const layer = play.sceneLayerScenes()[0]!.scene;
    // The passes run once over every layer, in a Scene of their own; no layer's renderer attaches them.
    const passes = sceneLayerPassScene(options.sharedEngine);
    expect(attach.mock.calls.some(([value]) => value.scene === passes && value.camera === passes.activeCamera)).toBe(true);
    expect(attach.mock.calls.some(([value]) => value.scene === layer)).toBe(false);
  });

  it("runs the Scene Layer post effects at full resolution whatever the Post-Processing tier", () => {
    const attach = vi.spyOn(SceneRenderCoordinator.prototype, "attachPostProcess");
    const stack = [{ id: "pass", materialGuid: "pp", enabled: true }];
    const engine = sharedEngine();
    const play = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine, playMode: true, postProcessStack: stack,
      materialDocuments: new Map([["pp", createDefaultMaterialDocument("Scene Color", "postProcess")]]),
    });
    handles.push(play);
    // The first override only establishes the quality baseline.
    play.setLocalQualityOverrides({ postprocessing: { resolutionScale: 0.5 } });
    play.setLocalQualityOverrides({ postprocessing: { resolutionScale: 0.25 } });
    play.applyCommand({ type: "sceneLayerCreate", layerId: "overlay", assetGuid: "overlay", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    play.applyCommand({ type: "sceneLayerPostProcess", postProcessStack: stack });
    const layer = sceneLayerPassScene(engine);
    const scales = (scene: Scene) => attach.mock.calls.filter(([value]) => value.scene === scene).map(([value]) => value.resolutionScale);
    expect(scales(play.scene).at(-1)).toBe(0.25);
    expect(scales(layer)).toEqual([1]);
    // A tier change rebuilds the world's stack and leaves the layer's alone.
    play.setLocalQualityOverrides({ postprocessing: { resolutionScale: 0.5 } });
    expect(scales(play.scene).at(-1)).toBe(0.5);
    expect(scales(layer)).toEqual([1]);
  });

  it("keeps the editor's prepared post-process stack across an edit that leaves it alone", () => {
    const attach = vi.spyOn(SceneRenderCoordinator.prototype, "attachPostProcess");
    const stack = [{ id: "pass", materialGuid: "pp", enabled: true }];
    const editor = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: sharedEngine(),
      editor: true,
      materialDocuments: new Map([["pp", createDefaultMaterialDocument("Scene Color", "postProcess")]]),
      postProcessStack: stack,
    });
    handles.push(editor);
    const base = createDefaultScene();
    const scene = (postProcessStack = stack, range = 8) => ({
      ...base,
      settings: { ...base.settings, postProcessStack },
      actors: [...base.actors, createActor("lamp", "Lamp", {
        components: [{ id: "light", classId: "LightComponent", properties: { lightKind: "point", range } }],
      })],
    });
    const attaches = () => attach.mock.calls.filter(([value]) => value.scene === editor.scene).length;
    editor.loadScene(scene(), { sceneAssetGuid: "scene" });
    const attached = attaches();
    expect(attached).toBeGreaterThan(0);

    // Re-attaching releases the prepared FrameGraph, whose rebuild holds the viewport for seconds.
    editor.loadScene(scene(stack, 12), { sceneAssetGuid: "scene" });
    editor.loadScene(scene(stack, 20), { sceneAssetGuid: "scene" });
    expect(attaches()).toBe(attached);

    // A changed stack, or a different scene, still attaches it afresh.
    editor.loadScene(scene([{ ...stack[0]!, enabled: false }]), { sceneAssetGuid: "scene" });
    expect(attaches()).toBe(attached + 1);
    editor.loadScene(scene(), { sceneAssetGuid: "scene" });
    expect(attaches()).toBe(attached + 2);
    editor.loadScene(scene(), { sceneAssetGuid: "another scene" });
    expect(attaches()).toBe(attached + 3);
  });

  it("keeps the prepared post-process stack across an edit when the Scene's Asset GUID resolved after the blocking load", async () => {
    const attach = vi.spyOn(SceneRenderCoordinator.prototype, "attachPostProcess");
    const stack = [{ id: "pass", materialGuid: "pp", enabled: true }];
    const editor = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: sharedEngine(),
      editor: true,
      materialDocuments: new Map([["pp", createDefaultMaterialDocument("Scene Color", "postProcess")]]),
      postProcessStack: stack,
    });
    handles.push(editor);
    const base = createDefaultScene();
    const scene = (properties: Record<string, unknown>) => ({
      ...base,
      settings: { ...base.settings, postProcessStack: stack },
      actors: [...base.actors, createActor("lamp", "Lamp", {
        components: [{ id: "light", classId: "LightComponent", properties: { lightKind: "point", ...properties } }],
      })],
    });
    const attaches = () => attach.mock.calls.filter(([value]) => value.scene === editor.scene).length;
    // The viewport's blocking load can run before the registry has indexed the Scene.
    await editor.loadSceneAsync(scene({ range: 8 }), { signal: new AbortController().signal });
    const attached = attaches();
    expect(attached).toBeGreaterThan(0);

    editor.loadScene(scene({ range: 12 }), { sceneAssetGuid: "scene" });
    editor.loadScene(scene({ range: 12, enabled: false }), { sceneAssetGuid: "scene" });
    expect(attaches()).toBe(attached);
    // Once known, the Asset GUID identifies the Scene again.
    editor.loadScene(scene({ range: 12 }), { sceneAssetGuid: "another scene" });
    expect(attaches()).toBe(attached + 1);
  });

  it("applies light value edits in place without re-probing readiness, but re-probes when a light stops or starts illuminating", async () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(handle);
    const base = createDefaultScene();
    const scene = (properties: Record<string, unknown> = {}) => ({
      ...base,
      actors: [...base.actors, createActor("box", "Box", { components: [createMeshComponent("box-mesh", "box")] }),
        createActor("lamp", "Lamp", { components: [{ id: "lamp-light", classId: "LightComponent", properties: {
          lightKind: "point", enabled: true, castShadows: false, color: [1, 1, 1], intensity: 2, range: 8, ...properties,
        } }] })],
    });
    const frame = () => { engine.beginFrame(); renderViews(engine); engine.endFrame(); };
    const probes = () => handle.renderDiagnostics().rendererWork!.strictReadinessChecks;
    const lamp = () => handle.scene.getLightByName("authoredLight:lamp") as PointLight;
    const settle = async () => {
      for (let attempt = 0; attempt < 8; attempt++) {
        const before = probes();
        frame();
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (probes() === before && attempt > 0) return;
      }
    };
    handle.loadScene(scene(), { sceneAssetGuid: "scene" });
    await handle.prewarmSceneMaterials();
    await settle();
    const steady = probes();

    // A drag of Range, Intensity or Color changes uniforms only: no variant to compile or re-admit.
    for (const range of [12, 6, 14]) {
      handle.loadScene(scene({ range, intensity: range / 4, color: [range / 20, 0.5, 0.25] }), { sceneAssetGuid: "scene" });
      frame();
      frame();
      expect(lamp().range).toBe(range);
      expect(lamp().intensity).toBe(range / 4);
      expect(lamp().diffuse.r).toBeCloseTo(range / 20);
    }
    expect(probes()).toBe(steady);

    // A light that stops illuminating changes which lights the materials compile for.
    handle.loadScene(scene({ intensity: 0 }), { sceneAssetGuid: "scene" });
    await settle();
    expect(lamp().isEnabled(false)).toBe(false);
    const dimmed = probes();
    expect(dimmed).toBeGreaterThan(steady);
    handle.loadScene(scene({ intensity: 1 }), { sceneAssetGuid: "scene" });
    await settle();
    expect(lamp().isEnabled(false)).toBe(true);
    expect(probes()).toBeGreaterThan(dimmed);

    // Properties that choose shader variants or shadow ownership are not value edits.
    const lit = probes();
    handle.loadScene(scene({ enabled: false }), { sceneAssetGuid: "scene" });
    await settle();
    expect(probes()).toBeGreaterThan(lit);
  });

  it("restarts an outstanding presentation when a light is edited, as for any other document edit", async () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(handle);
    const base = createDefaultScene();
    const scene = (range: number) => ({
      ...base,
      actors: [...base.actors, createActor("lamp", "Lamp", { components: [{ id: "lamp-light", classId: "LightComponent", properties: { lightKind: "point", range } }] })],
    });
    handle.loadScene(scene(8), { sceneAssetGuid: "scene" });
    const presented = handle.presentFirstFrame();
    const outcome = expect(presented).rejects.toThrow("superseded");
    handle.loadScene(scene(12), { sceneAssetGuid: "scene" });
    await outcome;
  });

  it("keeps shared Scene and cache resources alive until graph retirement settles after Stop", async () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    handles.push(handle);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const retire = SceneRenderCoordinator.prototype.retire;
    vi.spyOn(SceneRenderCoordinator.prototype, "retire").mockImplementation(function (this: SceneRenderCoordinator) {
      return retire.call(this).then(() => held);
    });
    const retireTextures = vi.spyOn(handle.resourceCache, "dispose");
    const stopped = vi.spyOn(engine, "stopRenderLoop");
    handle.dispose();
    expect(stopped).toHaveBeenCalled();
    expect(handle.scene.isDisposed).toBe(false);
    expect(engine.isDisposed).toBe(false);
    expect(retireTextures).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => { expect(handle.scene.isDisposed).toBe(true); });
    expect(retireTextures).toHaveBeenCalledOnce();
    expect(engine.isDisposed).toBe(false);
  });

  it("keeps shared Scene and MaterialLibrary owners until a held native release confirms", async () => {
    const engine = sharedEngine();
    const document = createDefaultMaterialDocument("Blur", "postProcess");
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      editor: true,
      materialDocuments: new Map([["pp", document]]),
    });
    handles.push(handle);
    // Editor handles seed the default scene, which owns the post-process stack.
    handle.setPostProcessStack([{ id: "pass", materialGuid: "pp", enabled: true }]);
    const passes = captureGraphPasses();
    await handle.prewarmSceneMaterials();
    const pass = passes.at(-1)!;
    expect(pass).toBeInstanceOf(OwnedPostProcess);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(pass, "isReleased", "get").mockReturnValue(false);
    vi.spyOn(pass, "whenReleased").mockReturnValue(held);
    const disposeLibrary = vi.spyOn(MaterialLibrary.prototype, "dispose");
    const stopped = vi.spyOn(engine, "stopRenderLoop");
    handle.dispose();
    expect(stopped).toHaveBeenCalled();
    expect(handle.scene.isDisposed).toBe(false);
    expect(disposeLibrary).not.toHaveBeenCalled();
    release();
    await handle.whenReleased();
    await vi.waitFor(() => { expect(handle.scene.isDisposed).toBe(true); });
    expect(disposeLibrary).toHaveBeenCalled();
    expect(engine.isDisposed).toBe(false);
  });

  it("stops the camera preview timer and Play cursor at dispose while shared native release is held", async () => {
    const engine = sharedEngine();
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const whenReleased = vi.spyOn(SceneRenderCoordinator.prototype, "whenReleased").mockReturnValue(held);
    const previewRenders = vi.spyOn(RenderTargetTexture.prototype, "render");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    try {
      const editor = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
      handles.push(editor);
      const camera = createActor("cam", "Camera", {
        components: [{ id: "camera", classId: "CameraComponent", properties: { fieldOfView: 60 } }],
      });
      editor.editor!.syncSelectionDebug({ sceneData: { ...createDefaultScene(), actors: [camera] }, selectedActorIds: [camera.id] });
      previewRenders.mockClear();
      vi.advanceTimersByTime(1000 / DEFAULT_CAMERA_PREVIEW_FRAME_RATE);
      expect(previewRenders).toHaveBeenCalledOnce();
      const playCanvas = new FakeCanvas();
      const play = createEngine(playCanvas as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
      handles.push(play);
      expect(playCanvas.style.cursor).toBe("none");
      editor.dispose();
      play.dispose();
      previewRenders.mockClear();
      vi.advanceTimersByTime(3000);
      expect(previewRenders).not.toHaveBeenCalled();
      expect(playCanvas.style.cursor).toBe("");
      expect(editor.scene.isDisposed).toBe(false);
    } finally {
      vi.useRealTimers();
      previewRenders.mockRestore();
      whenReleased.mockRestore();
      release();
    }
  });

  it("takes no camera preview passes while a game pauses the editor Engine, and resumes after", () => {
    const engine = sharedEngine();
    const previewRenders = vi.spyOn(RenderTargetTexture.prototype, "render");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    try {
      const editor = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
      handles.push(editor);
      const camera = createActor("cam", "Camera", {
        components: [{ id: "camera", classId: "CameraComponent", properties: { fieldOfView: 60 } }],
      });
      editor.editor!.syncSelectionDebug({ sceneData: { ...createDefaultScene(), actors: [camera] }, selectedActorIds: [camera.id] });
      syncEditorPlayState(editor, true);
      previewRenders.mockClear();
      vi.advanceTimersByTime(3000);
      expect(previewRenders).not.toHaveBeenCalled();
      syncEditorPlayState(editor, false);
      vi.advanceTimersByTime(1000 / DEFAULT_CAMERA_PREVIEW_FRAME_RATE);
      expect(previewRenders).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      previewRenders.mockRestore();
    }
  });

  it("sizes a selected Render Target Capture preview from the installed target assets", () => {
    const engine = sharedEngine();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    // The preview RTT is not in the scene's texture list: read it from the draw that refreshes it.
    const previewRenders = vi.spyOn(RenderTargetTexture.prototype, "render");
    try {
      const editor = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
      handles.push(editor);
      const target = (width: number, height: number) =>
        new Map([["target", { mode: "SceneColor" as const, width, height }]]);
      editor.setMeshAssets({ renderTargets: target(16, 8) });
      const capture = createActor("rt", "Render Target Capture", {
        components: [{
          id: "capture",
          classId: "RenderTargetCaptureComponent",
          properties: { ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: "target" },
        }],
      });
      editor.editor!.syncSelectionDebug({ sceneData: { ...createDefaultScene(), actors: [capture] }, selectedActorIds: [capture.id] });
      const preview = () => (previewRenders.mock.contexts.at(-1) as RenderTargetTexture).getSize();
      expect(preview()).toEqual({ width: 320, height: 160 });
      editor.setMeshAssets({ renderTargets: target(8, 16) });
      expect(preview()).toEqual({ width: 90, height: 180 });
    } finally {
      previewRenders.mockRestore();
      vi.useRealTimers();
    }
  });

  it("re-lists the camera preview's meshes after a batched setMeshAssets rebuilds them", () => {
    const engine = sharedEngine();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    // The preview RTT is not in the scene's texture list: read it from the draw that refreshes it.
    const previewRenders = vi.spyOn(RenderTargetTexture.prototype, "render");
    try {
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
      handles.push(handle);
      const camera = createActor("cam", "Camera", {
        components: [{ id: "camera", classId: "CameraComponent", properties: { fieldOfView: 60 } }],
      });
      const hero = createActor("a", "A", { components: [{ id: "c1", classId: "SpriteComponent", properties: { assetGuid: "hero" } }] });
      const sceneData = { ...createDefaultScene(), actors: [camera, hero] };
      handle.loadScene(sceneData);
      handle.editor!.syncSelectionDebug({ sceneData, selectedActorIds: [camera.id] });
      const preview = previewRenders.mock.contexts.at(-1) as RenderTargetTexture;
      const previous = handle.editor!.sync.meshForActor("a")!;
      expect(preview.renderList).toContain(previous);

      // An install rebuilds the actors that draw its Sprite; inside the batch the rebuild waits for the batch's apply.
      handle.batchEditorApply!(() => {
        handle.setMeshAssets({ spritePayloads: new Map([["hero", createDefaultSpritePayload()]]) });
      });

      const rebuilt = handle.editor!.sync.meshForActor("a")!;
      expect(previous.isDisposed()).toBe(true);
      expect(rebuilt.isDisposed()).toBe(false);
      expect(preview.renderList).toContain(rebuilt);
      expect(preview.renderList!.filter((mesh) => mesh.isDisposed())).toEqual([]);
    } finally {
      previewRenders.mockRestore();
      vi.useRealTimers();
    }
  });

  it("re-lists the camera preview's meshes after a loadScene rebuilds them", () => {
    const engine = sharedEngine();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    // The preview RTT is not in the scene's texture list: read it from the draw that refreshes it.
    const previewRenders = vi.spyOn(RenderTargetTexture.prototype, "render");
    try {
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
      handles.push(handle);
      const camera = createActor("cam", "Camera", {
        components: [{ id: "camera", classId: "CameraComponent", properties: { fieldOfView: 60 } }],
      });
      const withMesh = (meshKind: string) =>
        ({ ...createDefaultScene(), actors: [camera, createActor("a", "A", { components: [createMeshComponent("c1", meshKind)] })] });
      const sceneData = withMesh("box");
      handle.loadScene(sceneData);
      // The editor re-syncs the selection for a new scene before its apply reaches the viewport.
      handle.editor!.syncSelectionDebug({ sceneData, selectedActorIds: [camera.id] });
      const preview = previewRenders.mock.contexts.at(-1) as RenderTargetTexture;
      const previous = handle.editor!.sync.meshForActor("a")!;
      expect(preview.renderList).toContain(previous);

      handle.loadScene(withMesh("sphere"));

      const rebuilt = handle.editor!.sync.meshForActor("a")!;
      expect(previous.isDisposed()).toBe(true);
      expect(rebuilt.isDisposed()).toBe(false);
      expect(preview.renderList).toContain(rebuilt);
      expect(preview.renderList!.filter((mesh) => mesh.isDisposed())).toEqual([]);
    } finally {
      previewRenders.mockRestore();
      vi.useRealTimers();
    }
  });

  it("re-lists the camera preview's meshes on its next draw after a live Tilemap edit rebuilds them", async () => {
    const engine = sharedEngine();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    // The preview RTT is not in the scene's texture list: read it from the draw that refreshes it.
    const previewRenders = vi.spyOn(RenderTargetTexture.prototype, "render");
    try {
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
      handles.push(handle);
      // No atlas image: the Tileset draws one placeholder colour per tile. Chunks of 2x2 cells.
      const tileset = normalizeTilesetPayload({ textureGuid: null, atlasWidth: 32, atlasHeight: 16, tileWidth: 16, tileHeight: 16 });
      const tilemap = setTile({ ...createDefaultTilemapPayload(), chunkSize: 2, tilesets: [{ guid: "tileset", firstGid: 1, tileCount: 2 }] },
        "layer-1", 0, 0, 1);
      handle.setMeshAssets({ tilemaps: new Map([["tilemap", tilemap]]), tilesets: new Map([["tileset", tileset]]) });
      const camera = createActor("cam", "Camera", {
        components: [{ id: "camera", classId: "CameraComponent", properties: { fieldOfView: 60 } }],
      });
      const ground = createActor("ground", "Ground", {
        components: [{ id: "tilemap-component", classId: "TilemapComponent", properties: { assetGuid: "tilemap" } }],
      });
      const sceneData = { ...createDefaultScene(), actors: [camera, ground] };
      handle.loadScene(sceneData);
      handle.editor!.syncSelectionDebug({ sceneData, selectedActorIds: [camera.id] });
      const preview = previewRenders.mock.contexts.at(-1) as RenderTargetTexture;
      const root = handle.editor!.sync.meshForActor("ground")!;
      const chunk = root.getChildMeshes()[0]!;
      expect(preview.renderList).toContain(chunk);
      const nextDraw = () => vi.advanceTimersByTime(1000 / DEFAULT_CAMERA_PREVIEW_FRAME_RATE);

      // A painted cell rebuilds its chunk mesh at once; nothing calls refreshRenderTargets.
      const painted = setTile(tilemap, "layer-1", 1, 0, 2);
      handle.setLiveTilemap("tilemap", painted, "open:1");
      const repainted = root.getChildMeshes()[0]!;
      expect(chunk.isDisposed()).toBe(true);
      nextDraw();
      expect(preview.renderList).toContain(repainted);
      expect(preview.renderList!.filter((mesh) => mesh.isDisposed())).toEqual([]);

      // Hiding the layer rebuilds the actor's whole visual once its models settle.
      handle.setLiveTilemap("tilemap", { ...painted, layers: painted.layers.map((layer) => ({ ...layer, visible: false })) }, "open:2");
      await handle.whenEditorModelsReady();
      const rebuilt = handle.editor!.sync.meshForActor("ground")!;
      expect(rebuilt).not.toBe(root);
      expect(root.isDisposed()).toBe(true);
      nextDraw();
      expect(preview.renderList).toContain(rebuilt);
      expect(preview.renderList!.filter((mesh) => mesh.isDisposed())).toEqual([]);
    } finally {
      previewRenders.mockRestore();
      vi.useRealTimers();
    }
  });

  it("awaits a rendering-quality replaced post-process generation at shared teardown", async () => {
    const engine = sharedEngine();
    const document = createDefaultMaterialDocument("Blur", "postProcess");
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      editor: true,
      materialDocuments: new Map([["pp", document]]),
    });
    handles.push(handle);
    handle.setPostProcessStack([{ id: "pass", materialGuid: "pp", enabled: true }]);
    const passes = captureGraphPasses();
    await handle.prewarmSceneMaterials();
    const retired = passes.at(-1)!;
    expect(retired).toBeInstanceOf(OwnedPostProcess);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(retired, "isReleased", "get").mockReturnValue(false);
    vi.spyOn(retired, "whenReleased").mockReturnValue(held);
    // A postprocessing resolutionScale change rebuilds the stack generation;
    // the first override only establishes the quality baseline.
    handle.setLocalQualityOverrides({ postprocessing: { resolutionScale: 0.5 } });
    handle.setLocalQualityOverrides({ postprocessing: { resolutionScale: 0.25 } });
    await handle.prewarmSceneMaterials();
    expect(handle.postProcessPassCount()).toBe(1);
    expect(passes.at(-1)).not.toBe(retired);
    handle.dispose();
    expect(handle.scene.isDisposed).toBe(false);
    release();
    await handle.whenReleased();
    await vi.waitFor(() => { expect(handle.scene.isDisposed).toBe(true); });
    expect(engine.isDisposed).toBe(false);
  });

  it("quarantines shared Scene owners when actual release never confirms", async () => {
    const engine = sharedEngine();
    const document = createDefaultMaterialDocument("Blur", "postProcess");
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      editor: true,
      materialDocuments: new Map([["pp", document]]),
    });
    handles.push(handle);
    handle.setPostProcessStack([{ id: "pass", materialGuid: "pp", enabled: true }]);
    const passes = captureGraphPasses();
    await handle.prewarmSceneMaterials();
    const pass = passes.at(-1)!;
    expect(pass).toBeInstanceOf(OwnedPostProcess);
    vi.spyOn(pass, "isReleased", "get").mockReturnValue(false);
    vi.spyOn(pass, "whenReleased").mockRejectedValue(new Error("Native release never confirmed."));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    handle.dispose();
    await expect(handle.whenReleased()).rejects.toThrow();
    expect(handle.scene.isDisposed).toBe(false);
    expect(
      warn.mock.calls.filter(([message]) => String(message).includes("quarantined")),
    ).toHaveLength(1);
    expect(engine.isDisposed).toBe(false);
  });

  it("disposes shared Scene owners after actual release when the bounded report is uncertain", async () => {
    const engine = sharedEngine();
    const document = createDefaultMaterialDocument("Blur", "postProcess");
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      editor: true,
      materialDocuments: new Map([["pp", document]]),
    });
    handles.push(handle);
    handle.setPostProcessStack([{ id: "pass", materialGuid: "pp", enabled: true }]);
    const passes = captureGraphPasses();
    await handle.prewarmSceneMaterials();
    const pass = passes.at(-1)!;
    expect(pass).toBeInstanceOf(OwnedPostProcess);
    // An uncertain bounded report warns but never authorizes or blocks
    // disposal: the confirmed actual release still permits it.
    vi.spyOn(pass, "whenDisposed").mockRejectedValue(new Error("Bounded cleanup report timed out."));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // The spy keeps what earlier tests' views said: count this view's reports alone.
    warn.mockClear();
    handle.dispose();
    expect(handle.scene.isDisposed).toBe(false);
    await handle.whenReleased();
    await vi.waitFor(() => { expect(handle.scene.isDisposed).toBe(true); });
    // The report settles apart from the release it says nothing about.
    await vi.waitFor(() => { expect(warn.mock.calls.filter(([message]) => String(message).includes("uncertain"))).toHaveLength(1); });
    expect(engine.isDisposed).toBe(false);
  });

  it("routes current-owner entry writes into independent instances and replays disabled passes after rebuild", async () => {
    const engine = sharedEngine();
    const document = createDefaultMaterialDocument("Gain", "postProcess");
    document.nodes.push(
      { id: "gain", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Gain", value: [0.5] } },
      { id: "multiply", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} },
    );
    document.edges = document.edges.filter((edge) => edge.id !== "e-scene-output");
    document.edges.push(
      { id: "color", sourceNodeId: "sceneColor", sourcePinId: "color", targetNodeId: "multiply", targetPinId: "a" },
      { id: "gain", sourceNodeId: "gain", sourcePinId: "out", targetNodeId: "multiply", targetPinId: "b" },
      { id: "out", sourceNodeId: "multiply", sourcePinId: "out", targetNodeId: "output", targetPinId: "color" },
    );
    const authored = [
      { id: "first", materialGuid: "gain", enabled: true, parameters: { Gain: { kind: "float" as const, value: 0.25 } } },
      { id: "second", materialGuid: "gain", enabled: true },
      { id: "disabled", materialGuid: "gain", enabled: false },
    ];
    const before = structuredClone({ document, authored });
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine, playMode: true, materialDocuments: new Map([["gain", document]]), postProcessStack: authored,
    });
    handles.push(handle);
    const draw = () => renderViews(engine);
    const values = (scene: Scene) => scene.materials.filter((material): material is NodeMaterial => material instanceof NodeMaterial && material.name === "material:gain")
      .map((material) => (material.getBlockByName(nodeBlockName(document, "gain")) as InputBlock).value);
    const worldOwner = { kind: "scene" as const, sceneAssetGuid: "world", sceneLoadId: 1 };
    const write = (owner: Extract<import("@haptic/bridge").CommandMessage, { type: "setPostProcessMaterialParameter" }>["owner"], entryId: string, value: number) =>
      handle.applyCommand({ type: "setPostProcessMaterialParameter", owner, entryId, materialAssetGuid: "gain", parameterName: "Gain", parameter: { kind: "float", value } });
    handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "world", sceneLoadId: 1 });
    write(worldOwner, "first", 0.7);
    await handle.prewarmSceneMaterials();
    expect(values(handle.scene)).toEqual([0.25, 0.5]);
    const present = async (owner?: { layerId: string; layerLoadId: number }) => {
      await handle.prewarmSceneMaterials(owner);
      let presented = false;
      const frame = handle.presentFirstFrame(owner).then(() => { presented = true; });
      await vi.waitFor(() => {
        draw(); engine.onEndFrameObservable.notifyObservers(engine);
        expect(presented).toBe(true);
      });
      await frame;
    };
    await present();
    // Its game begins, so the view goes on drawing.
    const pose = new Float32Array(snapshotFloatCount(4));
    writeSnapshotHeader(pose, { frameId: 1, tickIndex: 1, actorCount: 0, scriptMs: 0, physicsMs: 0 });
    handle.pushSnapshot(pose);
    handle.applyCommand({ type: "sceneBegan", sceneAssetGuid: "world", sceneLoadId: 1 });
    write(worldOwner, "first", 0.7); write(worldOwner, "disabled", 0.9);
    expect(values(handle.scene)).toEqual([0.7, 0.5]);
    handle.setPostProcessStack(authored.map((entry) => ({ ...entry, enabled: true })));
    await handle.prewarmSceneMaterials();
    expect(values(handle.scene)).toEqual([0.7, 0.5, 0.9]);
    handle.setPostProcessingEnabled(false); expect(values(handle.scene)).toEqual([]);
    handle.setPostProcessingEnabled(true); await handle.prewarmSceneMaterials(); expect(values(handle.scene)).toEqual([0.7, 0.5, 0.9]);
    handle.applyCommand({ type: "sceneLayerLoading", layerId: "overlay", layerLoadId: 1, assetGuid: "overlay-asset" });
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "overlay", assetGuid: "overlay-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    handle.applyCommand({ type: "sceneLayerPostProcess", postProcessStack: authored });
    const layer = sceneLayerPassScene(engine);
    // The Scene Layer stack outlives layers and Scenes: a write names only its pass.
    const layersOwner = { kind: "sceneLayers" as const };
    write(layersOwner, "first", 0.6); await handle.prewarmSceneMaterials({ layerId: "overlay", layerLoadId: 1 }); expect(values(layer)).toEqual([0.6, 0.5]);
    await present({ layerId: "overlay", layerLoadId: 1 });
    write(layersOwner, "disabled", 0.8);
    handle.applyCommand({ type: "sceneLayerPostProcess", postProcessStack: authored.map((entry) => ({ ...entry, enabled: true })) });
    await handle.prewarmSceneMaterials({ layerId: "overlay", layerLoadId: 1 });
    expect(values(layer)).toEqual([0.6, 0.5, 0.8]); expect(values(handle.scene)).toEqual([0.7, 0.5, 0.9]);
    write({ ...worldOwner, sceneLoadId: 0 }, "first", 0.1);
    write(layersOwner, "missing", 0.1);
    expect(values(layer)).toEqual([0.6, 0.5, 0.8]); expect(values(handle.scene)).toEqual([0.7, 0.5, 0.9]);
    handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "world", sceneLoadId: 2 });
    const reloaded = createDefaultScene(); reloaded.settings.postProcessStack = authored;
    handle.loadScene(reloaded); write(worldOwner, "first", 0.1);
    await handle.prewarmSceneMaterials();
    expect(values(handle.scene)).toEqual([0.25, 0.5]);
    await present();
    write({ ...worldOwner, sceneLoadId: 2 }, "first", 0.7);
    expect(values(handle.scene)).toEqual([0.7, 0.5]);
    handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "world", sceneLoadId: 3 });
    handle.loadScene(reloaded);
    await handle.prewarmSceneMaterials();
    expect(values(handle.scene)).toEqual([0.25, 0.5]);
    handle.applyCommand({ type: "sceneLayerRemove", layerId: "overlay" }); write(layersOwner, "first", 0.1);
    expect(handle.sceneLayerScenes()).toEqual([]);
    expect(values(layer)).toEqual([0.1, 0.5, 0.8]);
    expect({ document, authored }).toEqual(before);
  });

  it("puts a Render Target Texture a script sets on a Texture Parameter of a surface, a Scene Layer and a post-process pass", async () => {
    const engine = sharedEngine();
    const screen = (domain?: "postProcess") => {
      const document = createDefaultMaterialDocument("Screen", domain);
      document.nodes.push(
        { id: "image", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Image", textureGuid: "wood" } },
        { id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: {} },
      );
      const [pin, target] = domain ? ["rgba", "color"] : ["rgb", "emissive"];
      document.edges = document.edges.filter((edge) => edge.id !== "e-scene-output");
      document.edges.push(
        { id: "image-sample", sourceNodeId: "image", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" },
        { id: "sample-output", sourceNodeId: "sample", sourcePinId: pin!, targetNodeId: "output", targetPinId: target! },
      );
      return document;
    };
    const stack = [{ id: "pass", materialGuid: "grade", enabled: true }];
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine, playMode: true, materialDocuments: new Map([["screen", screen()], ["grade", screen("postProcess")]]), postProcessStack: stack,
      textureBytes: new Map([["wood", encodeRgbaPng(1, 1, new Uint8Array([90, 60, 30, 255]))], ["steel", encodeRgbaPng(1, 1, new Uint8Array([90, 90, 90, 255]))], ["sky", buildFloatDdsCubeFixture()]]),
      renderTargets: new Map([["camera", { mode: "SceneColor" as const, width: 16, height: 8 }]]),
      renderTargetTextures: new Map([["feed", { renderTargetGuid: "camera" }]]),
    });
    handles.push(handle);
    handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "world", sceneLoadId: 1 });
    // The world is presented first: a write before that names a Scene still loading.
    await handle.prewarmSceneMaterials();
    let presented = false;
    const frame = handle.presentFirstFrame().then(() => { presented = true; });
    await vi.waitFor(() => {
      renderViews(engine); engine.onEndFrameObservable.notifyObservers(engine);
      expect(presented).toBe(true);
    });
    await frame;
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    for (const slotId of [3, 4]) {
      handle.applyCommand({ type: "spawn", slotId, actorGuid: `screen-${slotId}`, classId: "Actor", ...(slotId === 4 ? { sceneLayerId: "hud" } : {}) });
      handle.applyCommand({ type: "assignMesh", slotId, meshKind: "box", meshAssetGuid: null, primaryComponentId: "mesh" });
      handle.applyCommand({ type: "assignMaterial", slotId, componentId: "mesh", materialAssetGuid: "screen" });
    }
    const settle = async () => { await handle.whenEditorModelsReady(); await handle.prewarmSceneMaterials(); };
    const samples = (material: { getActiveTextures(): { name: string }[] }) => [...new Set(material.getActiveTextures().map((texture) => texture.name))];
    const layer = handle.sceneLayerScenes().find((entry) => entry.layerId === "hud")!.scene;
    const surfaces = () => [[handle.scene, 3], [layer, 4]].map(([scene, slotId]) => samples(visualMeshes((scene as Scene).getMeshByName(`actor-${slotId}`)!)[0]!.material!));
    const pass = () => samples(handle.scene.materials.find((material) => material.name === "material:grade")!);
    const show = async (textureAssetGuid: string) => {
      const write = { parameterName: "Image", parameter: { kind: "texture" as const, textureAssetGuid } };
      for (const slotId of [3, 4]) handle.applyCommand({ type: "setMaterialParameter", slotId, componentId: "mesh", materialAssetGuid: "screen", ...write });
      handle.applyCommand({ type: "setPostProcessMaterialParameter", owner: { kind: "scene", sceneAssetGuid: "world", sceneLoadId: 1 }, entryId: "pass", materialAssetGuid: "grade", ...write });
      await settle();
    };
    await settle();
    // Where each of the three samples a texture; a pass names the one it drew too, until it draws again.
    const shown = (name: string) => [...surfaces(), pass()].map((names) => names.includes(name));
    const [wood] = surfaces()[0]!;
    expect(shown(wood!)).toEqual([true, true, true]);
    // A Texture asset, as before.
    await show("steel");
    const [steel] = surfaces()[0]!;
    expect(steel).not.toBe(wood);
    expect(shown(steel!)).toEqual([true, true, true]);
    const feed = "renderTargetTexture:feed";
    expect(shown(feed)).toEqual([false, false, false]);
    await show("feed");
    expect(shown(feed)).toEqual([true, true, true]);
    expect(surfaces()).toEqual([[feed], [feed]]);
    // One that no asset has leaves what is shown, and so does a cube.
    for (const other of ["ghost", "sky"]) {
      await show(other);
      expect(shown(feed)).toEqual([true, true, true]);
      expect(surfaces()).toEqual([[feed], [feed]]);
    }
    await show("wood");
    expect(shown(wood!)).toEqual([true, true, true]);
    expect(surfaces()).toEqual([[wood], [wood]]);
  });

  it("puts a cube a script sets on a Cube Texture Parameter, and leaves the cube there when it sets a picture or nothing that exists", async () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "createPrefilteredCubeTexture").mockImplementation((url) => {
      const texture = engine.createTexture(url, false, false, null);
      texture.isCube = true;
      return texture;
    });
    const document = createDefaultMaterialDocument("Glass"), position = { x: 0, y: 0 };
    document.shadingModel = "unlit";
    document.nodes.push({ id: "sky", type: "param.textureCube", position, properties: { name: "Sky", textureGuid: "day" } }, { id: "sample", type: "texture.sampleCube", position, properties: { "default:direction": [0, 1, 0] } });
    document.edges.push({ id: "sky-sample", sourceNodeId: "sky", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" }, { id: "sample-output", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "emissive" });
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine, playMode: true, materialDocuments: new Map([["glass", document]]),
      textureBytes: new Map([["day", buildFloatDdsCubeFixture()], ["night", buildFloatDdsCubeFixture({ size: 4 })], ["wood", encodeRgbaPng(1, 1, new Uint8Array([90, 60, 30, 255]))]]),
    });
    handles.push(handle);
    handle.applyCommand({ type: "spawn", slotId: 3, actorGuid: "window", classId: "Actor" });
    handle.applyCommand({ type: "assignMesh", slotId: 3, meshKind: "box", meshAssetGuid: null, primaryComponentId: "mesh" });
    handle.applyCommand({ type: "assignMaterial", slotId: 3, componentId: "mesh", materialAssetGuid: "glass" });
    const shown = async () => {
      await handle.whenEditorModelsReady();
      await handle.prewarmSceneMaterials();
      const textures = visualMeshes(handle.scene.getMeshByName("actor-3")!)[0]!.material!.getActiveTextures();
      expect(textures.map(({ isCube }) => isCube)).toEqual([true]);
      return textures[0];
    };
    const set = (textureAssetGuid: string) => handle.applyCommand({ type: "setMaterialParameter", slotId: 3, componentId: "mesh", materialAssetGuid: "glass", parameterName: "Sky", parameter: { kind: "texture", textureAssetGuid } });
    const day = await shown();
    // Before the actor has a Material of its own, and after.
    set("wood");
    expect(await shown()).toBe(day);
    set("night");
    const night = await shown();
    expect(night).not.toBe(day);
    for (const guid of ["wood", "ghost"]) {
      set(guid);
      expect(await shown()).toBe(night);
    }
    set("day");
    expect(await shown()).toBe(day);
  });

  it("attaches an authored post-process stack when the local gate is on", async () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      playMode: true,
      postProcessingEnabled: true,
      postProcessStack: [{ id: "pass", materialGuid: "pp", enabled: true, order: 0 }],
      materialDocuments: new Map([
        ["pp", createDefaultMaterialDocument("Blur", "postProcess")],
      ]),
    });
    handles.push(handle);
    await handle.prewarmSceneMaterials();
    expect(handle.postProcessPassCount()).toBeGreaterThan(0);
  });

  it("keeps world post-process on the world camera when a SceneLayer is created", async () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      playMode: true,
      postProcessingEnabled: true,
      postProcessStack: [{ id: "pass", materialGuid: "pp", enabled: true, order: 0 }],
      materialDocuments: new Map([
        ["pp", createDefaultMaterialDocument("Blur", "postProcess")],
      ]),
    });
    handles.push(handle);
    await handle.prewarmSceneMaterials();
    const worldPasses = handle.postProcessPassCount();
    expect(worldPasses).toBeGreaterThan(0);
    handle.applyCommand({
      type: "sceneLayerCreate",
      layerId: "hud",
      assetGuid: "hud-asset",
      zOrder: 1,
      ownerSceneGuid: null,
      canvas: layerCanvas(32, 18),
    });
    expect(handle.postProcessPassCount()).toBe(worldPasses);
    const overlay = handle.sceneLayerScenes()[0];
    expect(overlay?.scene).not.toBe(handle.scene);
    expect(overlay?.scene.autoClear).toBe(false);
    expect(overlay?.scene.lightsEnabled).toBe(false);
  });

  it("parents overlay spawn meshes into the SceneLayer scene and draws by z-order", async () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
    });
    handles.push(handle);
    handle.setPaused(true);
    handle.applyCommand({
      type: "sceneLayerCreate",
      layerId: "back",
      assetGuid: "hud",
      zOrder: 0,
      ownerSceneGuid: null,
      canvas: layerCanvas(32, 18),
    });
    handle.applyCommand({
      type: "sceneLayerCreate",
      layerId: "front",
      assetGuid: "hud",
      zOrder: 3,
      ownerSceneGuid: null,
      canvas: layerCanvas(32, 18),
    });
    handle.applyCommand({
      type: "spawn",
      slotId: 4,
      actorGuid: "banner",
      classId: "SceneLayerActor",
      sceneLayerId: "front",
    });
    handle.applyCommand({
      type: "assignMesh",
      slotId: 4,
      meshAssetGuid: null,
      meshKind: "2dtexture",
    });
    const front = handle.sceneLayerScenes().find((layer) => layer.layerId === "front");
    expect(front?.scene.getMeshByName("actor-4")).not.toBeNull();
    expect(handle.scene.getMeshByName("actor-4")).toBeNull();
    await prewarmSceneMaterials(front!.scene);

    const order: string[] = [];
    handle.scene.onAfterRenderObservable.add(() => {
      order.push("world");
    });
    for (const layer of handle.sceneLayerScenes()) {
      layer.scene.onAfterRenderObservable.add(() => {
        order.push(layer.layerId);
      });
    }
    handle.setPaused(false);
    // Each Scene draws once its FrameGraph is prepared; frames before that are skipped.
    for (let frame = 0; frame < 30 && order.length < 3; frame += 1) {
      order.length = 0;
      runRenderLoop.mock.calls[0]?.[0]?.();
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    }
    expect(order).toEqual(["world", "back", "front"]);
  });

  it("retains rich-text reveal and style commands while its overlay scene is not created yet", () => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: sharedEngine(), playMode: true,
    });
    handles.push(handle);
    handle.applyCommand({ type: "spawn", slotId: 4, actorGuid: "label", classId: "SceneLayerActor", sceneLayerId: "late" });
    handle.applyCommand({ type: "assignMesh", slotId: 4, primaryComponentId: "rich", meshKind: "2drichtext", meshAssetGuid: null,
      text2d: parseText2DProperties({ text: "AB", appearModes: ["fade"], appearTransition: "linear", appearInterval: 0, appearProgress: 0 }, { rich: true }) });
    handle.applyCommand({ type: "setText2DAppear", slotId: 4, componentId: "rich", progress: 0.5 });
    handle.applyCommand({ type: "setText2DAppear", slotId: 4, componentId: "wrong", progress: 1 });
    handle.applyCommand({ type: "setOverlayVisualStyle", slotId: 4, componentId: "rich", style: { opacity: 0.4, tint: [0.2, 0.5, 1, 0.5] } });
    handle.applyCommand({ type: "setOverlayVisualStyle", slotId: 4, componentId: "wrong", style: { opacity: 0, tint: [0, 0, 0, 0] } });
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "late", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    const layer = handle.sceneLayerScenes()[0]!.scene;
    const root = layer.getMeshByName("actor-4")!;
    expect(root.getChildMeshes().map((glyph) => glyph.visibility)).toEqual([0.5, 0.5]);
    expect(root.getChildMeshes().map((glyph) => overlayVisualStyle(glyph))).toEqual([
      { opacity: 0.4, tint: [0.2, 0.5, 1, 0.5] },
      { opacity: 0.4, tint: [0.2, 0.5, 1, 0.5] },
    ]);
    expect(handle.scene.getMeshByName("actor-4")).toBeNull();
  });

  const overlaySpawn = { type: "spawn", slotId: 4, actorGuid: "banner", classId: "SceneLayerActor", sceneLayerId: "front" } as const;
  const overlayCreate = (ownerSceneGuid: string | null = null) =>
    ({ type: "sceneLayerCreate", layerId: "front", assetGuid: "hud", zOrder: 3, ownerSceneGuid, canvas: layerCanvas(32, 18) }) as const;
  const overlayAssign = (meshKind: string) => ({ type: "assignMesh", slotId: 4, meshAssetGuid: null, meshKind }) as const;

  it.each([
    { meshKind: "2dtexture", order: "spawn before assign" },
    { meshKind: "2dtexture", order: "assign before spawn" },
    { meshKind: "2djoystick", order: "assign before spawn" },
    { meshKind: "sprite", order: "assign before spawn" },
  ])("holds overlay $meshKind off the world until its layer scene exists ($order)", ({ meshKind, order }) => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: sharedEngine(),
      playMode: true,
    });
    handles.push(handle);
    const commands = order === "spawn before assign"
      ? [overlaySpawn, overlayAssign(meshKind)]
      : [overlayAssign(meshKind), overlaySpawn];
    for (const command of commands) {
      handle.applyCommand(command);
      expect(handle.scene.getMeshByName("actor-4")).toBeNull();
    }
    expect(handle.sceneLayerScenes()).toHaveLength(0);
    handle.applyCommand(overlayCreate());
    const front = handle.sceneLayerScenes().find((layer) => layer.layerId === "front");
    expect(front?.scene.getMeshByName("actor-4")).not.toBeNull();
    expect(handle.scene.getMeshByName("actor-4")).toBeNull();
  });

  it.each([
    { meshKind: "sprite", ownerSceneGuid: "world-a", spawn: true },
    { meshKind: "sprite", ownerSceneGuid: null, spawn: true },
    { meshKind: "box", ownerSceneGuid: null, spawn: false },
    { meshKind: "2dtexture", ownerSceneGuid: null, spawn: false },
  ])("parents layer-tagged $meshKind assignMesh into an existing overlay scene (owner $ownerSceneGuid, spawn $spawn)", ({ meshKind, ownerSceneGuid, spawn }) => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: sharedEngine(),
      playMode: true,
    });
    handles.push(handle);
    handle.applyCommand(overlayCreate(ownerSceneGuid));
    if (spawn) handle.applyCommand(overlaySpawn);
    handle.applyCommand({ ...overlayAssign(meshKind), actorGuid: "banner", sceneLayerId: "front" });
    const overlay = handle.sceneLayerScenes().find((layer) => layer.layerId === "front");
    expect(overlay?.scene.getMeshByName("actor-4")).not.toBeNull();
    expect(handle.scene.getMeshByName("actor-4")).toBeNull();
  });
  it("draws batched world sprites as quads of their own while Simulation Edit's tools or worlddebug spritebatching off want meshes", () => {
    const engine = sharedEngine();
    engine.getCaps().instancedArrays = true;
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    handles.push(handle);
    handle.setMeshAssets({
      textureBytes: new Map([["hero", encodeRgbaPng(2, 2, new Uint8Array(16).fill(200))]]),
      spritePayloads: new Map([["hero-sprite", { ...createDefaultSpritePayload(), textureGuid: "hero" }]]),
    });
    const sprite = (slotId: number) => {
      handle.applyCommand({ type: "spawn", slotId, actorGuid: `hero-${slotId}`, classId: "Actor" });
      handle.applyCommand({ type: "assignMesh", slotId, meshAssetGuid: "hero-sprite", meshKind: "sprite", castShadows: false });
      return handle.scene.getMeshByName(`actor-${slotId}`)!;
    };
    const first = sprite(1);
    expect(isBatchedSpriteRoot(first)).toBe(true);
    expect(first.isPickable).toBe(false);

    handle.applyCommand({ type: "setWorldDebug", part: "spritebatching", enabled: false });
    expect(isBatchedSpriteRoot(first)).toBe(false);
    expect(isSpriteQuad(first)).toBe(true);
    expect(first.isPickable).toBe(true);
    expect(handle.renderDiagnostics().settings?.["world.debug"]).toBe("spritebatching");
    expect(isBatchedSpriteRoot(sprite(2))).toBe(false);

    expect(handle.renderDiagnostics().settings?.["gpu.debug"]).toBe("none");
    handle.applyCommand({ type: "setGpuDebug", part: "mergedcompose", enabled: false });
    expect(handle.renderDiagnostics().settings?.["gpu.debug"]).toBe("mergedcompose");
    handle.applyCommand({ type: "setGpuDebug", part: "mergedcompose", enabled: true });
    expect(handle.renderDiagnostics().settings?.["gpu.debug"]).toBe("none");

    handle.applyCommand({ type: "setWorldDebug", part: "spritebatching", enabled: true });
    const third = sprite(3);
    expect(isBatchedSpriteRoot(third)).toBe(true);
    expect(handle.renderDiagnostics().worldSprites).not.toBeNull();

    // The transform tools pick and outline meshes: in Simulation Edit every sprite draws as one.
    const tools = handle.attachRuntimeTransformTools({ onPick: () => {}, onTransform: async () => {} });
    tools.setEnabled(true);
    expect(isBatchedSpriteRoot(third)).toBe(true);
    handle.setSimulationEditMode(true);
    expect(isBatchedSpriteRoot(third)).toBe(false);
    expect(third.isPickable).toBe(true);
    expect(isBatchedSpriteRoot(sprite(4))).toBe(false);
    handle.setSimulationEditMode(false);
    expect(isBatchedSpriteRoot(sprite(5))).toBe(true);
    tools.dispose();
  });

  it("picks the actor under a tap in Simulation Edit, leaving Play's meshes unpickable", async () => {
    const engine = sharedEngine();
    engine.getCaps().instancedArrays = true;
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    handles.push(handle);
    const actor = (slotId: number, meshKind: string) => {
      handle.applyCommand({ type: "spawn", slotId, actorGuid: `actor-guid-${slotId}`, classId: "Actor" });
      handle.applyCommand({ type: "assignMesh", slotId, meshAssetGuid: null, meshKind, castShadows: false });
    };
    actor(1, "skybox");
    actor(2, "box");
    actor(3, "box");
    const buf = new Float32Array(snapshotFloatCount(3));
    writeSnapshotHeader(buf, { frameId: 1, tickIndex: 1, actorCount: 3, scriptMs: 0, physicsMs: 0 });
    [0, 30, 40].forEach((z, index) => writeActorSlot(buf, index, {
      slotId: index + 1, position: { x: 0, y: 0, z }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: 1,
    }));
    handle.pushSnapshot(buf);
    // A mesh shows, and can be picked, once a frame finds its Material ready.
    await vi.waitFor(() => {
      runRenderLoop.mock.calls[0]?.[0]?.();
      expect(isRevealPending(handle.scene.getMeshByName("actor-2:drawn")!)).toBe(false);
    });
    expect(handle.scene.getMeshByName("actor-1")!.isVisible).toBe(true);
    const picks: unknown[] = [];
    // A tap that no longer counts answers undefined.
    const onPick = (tapped: Promise<unknown>) => { void tapped.then((picked) => { if (picked !== undefined) picks.push(picked); }); };
    const tools = handle.attachRuntimeTransformTools({ onPick, onTransform: async () => {} });
    tools.setEnabled(true);
    const tap = (x: number, y: number, pointerId: number) => {
      canvas.emit("pointerdown", pointerAt(x, y, { pointerId }));
      canvas.emit("pointerup", pointerAt(x, y, { pointerId }));
    };
    tap(128, 128, 1);
    expect(picks).toEqual([]);

    handle.setSimulationEditMode(true);
    const camera = handle.scene.activeCamera as import("@babylonjs/core/Cameras/freeCamera").FreeCamera;
    camera.position.set(0, 0, 0);
    camera.setTarget(new Vector3(0, 0, 1));
    // Its clip planes were fitted to the view it started from.
    camera.minZ = 1;
    camera.maxZ = 1000;
    tap(128, 128, 2);
    await vi.waitFor(() => expect(picks).toEqual([{ actorGuid: "actor-guid-2", slotId: 2 }]));
    // Beside the boxes only the sky is drawn, which is no actor to select.
    tap(4, 4, 3);
    await vi.waitFor(() => expect(picks).toEqual([{ actorGuid: "actor-guid-2", slotId: 2 }, null]));

    // The pick waits for the pass that draws it: a later tap's answer is the one that selects.
    tap(4, 4, 4);
    tap(128, 128, 5);
    await vi.waitFor(() => expect(picks).toHaveLength(3));
    expect(picks[2]).toEqual({ actorGuid: "actor-guid-2", slotId: 2 });

    // Back in Game before it answers, a tap selects nothing.
    tap(128, 128, 6);
    handle.setSimulationEditMode(false);
    tap(128, 128, 7);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(picks).toHaveLength(3);
    expect(handle.scene.meshes.filter((mesh) => /^actor-\d/.test(mesh.name) && mesh.isPickable)).toEqual([]);
    tools.dispose();
  });

  it("plants sprite assignMesh on the world after a world spawn", () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      playMode: true,
    });
    handles.push(handle);
    handle.applyCommand({
      type: "assignMesh",
      slotId: 2,
      meshAssetGuid: null,
      meshKind: "sprite",
    });
    expect(handle.scene.getMeshByName("actor-2")).toBeNull();
    handle.applyCommand({
      type: "spawn",
      slotId: 2,
      actorGuid: "hero",
      classId: "Actor",
    });
    expect(handle.scene.getMeshByName("actor-2")).not.toBeNull();
    expect(handle.sceneLayerScenes()).toHaveLength(0);
  });

  it("keeps overlay HUD ortho and NDC stable when the world perspective camera moves", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
    });
    handles.push(handle);
    handle.applyCommand({
      type: "sceneLayerCreate",
      layerId: "hud",
      assetGuid: "hud",
      zOrder: 0,
      ownerSceneGuid: "world-a",
      canvas: layerCanvas(32, 18),
    });
    handle.applyCommand({
      type: "spawn",
      slotId: 3,
      actorGuid: "banner",
      classId: "SceneLayerActor",
      sceneLayerId: "hud",
    });
    handle.applyCommand({
      type: "assignMesh",
      slotId: 3,
      meshAssetGuid: null,
      meshKind: "2dtexture",
      actorGuid: "banner",
      sceneLayerId: "hud",
    });
    const overlay = handle.sceneLayerScenes().find((layer) => layer.layerId === "hud");
    const overlayScene = overlay?.scene;
    const overlayCam = overlayScene?.activeCamera as UniversalCamera | null;
    const mesh = overlayScene?.getMeshByName("actor-3");
    expect(overlayCam?.mode).toBe(Camera.ORTHOGRAPHIC_CAMERA);
    expect(mesh).not.toBeNull();
    expect(handle.scene.getMeshByName("actor-3")).toBeNull();

    const worldCam = handle.scene.activeCamera as UniversalCamera;
    worldCam.mode = Camera.PERSPECTIVE_CAMERA;
    worldCam.fov = 0.9;
    worldCam.position.set(0, 1, -8);
    mesh!.position.set(1.25, 0.4, 0);
    mesh!.computeWorldMatrix(true);
    overlayScene!.updateTransformMatrix();
    const viewport = overlayCam!.viewport.toGlobal(
      engine.getRenderWidth(),
      engine.getRenderHeight(),
    );
    const project = () =>
      Vector3.Project(
        mesh!.getAbsolutePosition(),
        Matrix.Identity(),
        overlayScene!.getTransformMatrix(),
        viewport,
      );
    const before = project();

    worldCam.position.x += 10;
    worldCam.rotation.y += 0.6;
    worldCam.fov = 1.35;
    handle.scene.updateTransformMatrix();
    runRenderLoop.mock.calls[0]?.[0]?.();
    overlayScene!.updateTransformMatrix();
    const after = project();
    expect(overlayScene?.activeCamera).toBe(overlayCam);
    expect(overlayCam?.mode).toBe(Camera.ORTHOGRAPHIC_CAMERA);
    expect(overlayCam?.position.z).toBeCloseTo(-10);
    expect(handle.scene.getMeshByName("actor-3")).toBeNull();
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("attaches the authored stack when postProcessingEnabled is omitted", async () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      playMode: true,
      postProcessStack: [{ id: "pass", materialGuid: "pp", enabled: true, order: 0 }],
      materialDocuments: new Map([
        ["pp", createDefaultMaterialDocument("Blur", "postProcess")],
      ]),
    });
    handles.push(handle);
    // Play routes the stack through the render coordinator; passes/tasks are
    // instantiated once preparation selects the graph or native path.
    await handle.prewarmSceneMaterials();
    expect(handle.postProcessPassCount()).toBeGreaterThan(0);
  });

  it("skips the authored stack when the local gate is off, then restores it", async () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      playMode: true,
      postProcessingEnabled: false,
      postProcessStack: [{ id: "pass", materialGuid: "pp", enabled: true, order: 0 }],
      materialDocuments: new Map([
        ["pp", createDefaultMaterialDocument("Blur", "postProcess")],
      ]),
    });
    handles.push(handle);
    await handle.prewarmSceneMaterials();
    expect(handle.postProcessPassCount()).toBe(0);
    handle.setPostProcessingEnabled(true);
    await handle.prewarmSceneMaterials();
    expect(handle.postProcessPassCount()).toBeGreaterThan(0);
    handle.setPostProcessingEnabled(false);
    expect(handle.postProcessPassCount()).toBe(0);
  });

  it("applies project effects after the editor coordinator prepares its FrameGraph", async () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(handle);
    // The viewport applies settings through the before-render quality pass;
    // the first pass only records the baseline key, matching a rendered frame
    // before Project Settings commits.
    handle.scene.onBeforeRenderObservable.notifyObservers(handle.scene);
    handle.setRenderSettings(normalizeRenderSettings({
      effects: {
        ...DEFAULT_RENDER_EFFECTS,
        bloom: { enabled: true, threshold: 0.9, weight: 0.5, kernel: 32, scale: 0.5 },
      },
    }));
    handle.scene.onBeforeRenderObservable.notifyObservers(handle.scene);
    await handle.prewarmSceneMaterials();
    // Display Space bloom alone: its blurs, then its merge as a pass of its own.
    expect(handle.renderTaskNames()).toEqual(expect.arrayContaining(["Scene Effects Bloom", "Scene Effects Bloom Merge"]));
    expect(handle.postProcessPassCount()).toBe(2);
  });

  it("keeps overlay 2DMaterial assignMaterial as an overlay unlit compile of a User Interface Material", () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      playMode: true,
      materialDocuments: new Map([["mat-1", createDefaultMaterialDocument("Material", "ui")]]),
    });
    handles.push(handle);
    handle.applyCommand({
      type: "sceneLayerCreate",
      layerId: "hud",
      assetGuid: "hud",
      zOrder: 0,
      ownerSceneGuid: null,
      canvas: layerCanvas(32, 18),
    });
    handle.applyCommand({
      type: "spawn",
      slotId: 4,
      actorGuid: "banner",
      classId: "SceneLayerActor",
      sceneLayerId: "hud",
    });
    handle.applyCommand({
      type: "assignMesh",
      slotId: 4,
      meshAssetGuid: "mat-1",
      meshKind: "2dmaterial",
      actorGuid: "banner",
      sceneLayerId: "hud",
    });
    handle.applyCommand({
      type: "assignMaterial",
      slotId: 4,
      materialAssetGuid: "mat-1",
    });
    const overlay = handle.sceneLayerScenes().find((layer) => layer.layerId === "hud");
    const mesh = overlay?.scene.getMeshByName("actor-4");
    expect(mesh).not.toBeNull();
    expect(handle.scene.getMeshByName("actor-4")).toBeNull();
    expect(mesh?.material?.name).toContain(":unlit");
    expect(handle.playMeshMaterialNames()).toEqual(
      expect.arrayContaining([expect.stringContaining(":unlit")]),
    );
  });

  it("resolves assignMaterial through the scene-local material library", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
      materialDocuments: new Map([["mat-1", createDefaultMaterialDocument()]]),
    });
    handles.push(handle);
    const callback = runRenderLoop.mock.calls[0]?.[0];
    handle.applyCommand({
      type: "assignMesh",
      slotId: 1,
      meshKind: "box",
      meshAssetGuid: null,
    });
    const buf = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(buf, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      scriptMs: 0,
      physicsMs: 0,
    });
    writeActorSlot(buf, 0, {
      slotId: 1,
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
      flags: 1,
    });
    handle.pushSnapshot(buf);
    callback?.();
    handle.applyCommand({
      type: "assignMaterial",
      slotId: 1,
      materialAssetGuid: "mat-1",
    });
    const mesh = handle.scene.getMeshByName("actor-1");
    expect(mesh?.material?.name).toContain("mat-1");
    expect(handle.assignedMaterialGuids()).toEqual(["mat-1"]);
    expect(handle.playMeshMaterialNames()).toEqual(
      expect.arrayContaining([expect.stringContaining("mat-1")]),
    );
  });

  it("records a mesh material after a possessing Default Camera is assigned", () => {
    const { handle } = playHandle(sharedEngine());
    handle.applyCommand({
      type: "assignMesh",
      slotId: 0,
      meshKind: "box",
      meshAssetGuid: null,
    });
    handle.applyCommand({
      type: "assignMesh",
      slotId: 1,
      meshKind: "camera",
      meshAssetGuid: null,
      camera: {
        projectionMode: "perspective",
        fieldOfView: 60,
      },
    });
    handle.applyCommand({ type: "possessCamera", slotId: 1 });
    handle.applyCommand({
      type: "assignMesh",
      slotId: 2,
      meshKind: "box",
      meshAssetGuid: null,
    });
    handle.applyCommand({
      type: "assignMaterial",
      slotId: 2,
      materialAssetGuid: "mat-rock",
    });
    expect(handle.assignedMaterialGuids()).toEqual(["mat-rock"]);
  });

  it("keeps assigned materials when an unpublished snapshot arrives before the first tick", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
    });
    handles.push(handle);
    const callback = runRenderLoop.mock.calls[0]?.[0];
    handle.applyCommand({
      type: "assignMesh",
      slotId: 0,
      meshKind: "box",
      meshAssetGuid: null,
    });
    handle.applyCommand({
      type: "assignMesh",
      slotId: 1,
      meshKind: "camera",
      meshAssetGuid: null,
      camera: {
        projectionMode: "perspective",
        fieldOfView: 60,
      },
    });
    handle.applyCommand({ type: "possessCamera", slotId: 1 });
    handle.applyCommand({
      type: "assignMesh",
      slotId: 2,
      meshKind: "box",
      meshAssetGuid: null,
    });
    handle.applyCommand({
      type: "assignMaterial",
      slotId: 2,
      materialAssetGuid: "mat-rock",
    });
    handle.pushSnapshot(new Float32Array(snapshotFloatCount(8)));
    callback?.();
    expect(handle.assignedMaterialGuids()).toEqual(["mat-rock"]);

    const live = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(live, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 3,
      scriptMs: 0,
      physicsMs: 0,
    });
    for (const slotId of [0, 1, 2]) {
      writeActorSlot(live, slotId, {
        slotId,
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
        flags: 1,
      });
    }
    handle.pushSnapshot(live);
    callback?.();
    expect(handle.assignedMaterialGuids()).toEqual(["mat-rock"]);
  });

  it("draws the post-process stack from the Layer Camera, then from a possessed camera", async () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
      postProcessStack: [{ id: "pass", materialGuid: "pp", enabled: true, order: 0 }],
      materialDocuments: new Map([
        ["pp", createDefaultMaterialDocument("Blur", "postProcess")],
      ]),
    });
    handles.push(handle);
    await handle.prewarmSceneMaterials();
    expect(handle.scene.activeCamera?.name).toBe("playLayerCamera");
    expect(handle.postProcessPassCount()).toBeGreaterThan(0);

    handle.applyCommand({
      type: "assignMesh",
      slotId: 1,
      meshKind: "camera",
      meshAssetGuid: null,
      camera: { projectionMode: "perspective" },
    });
    handle.applyCommand({ type: "possessCamera", slotId: 1 });
    const buf = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(buf, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      scriptMs: 0,
      physicsMs: 0,
    });
    writeActorSlot(buf, 0, {
      slotId: 1,
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
      flags: 1,
    });
    handle.pushSnapshot(buf);
    runRenderLoop.mock.calls[0]?.[0]?.();
    await handle.prewarmSceneMaterials();

    const authored = handle.scene.activeCamera;
    expect(authored?.name).toBe("authoredCamera:1");
    expect(handle.postProcessPassCount()).toBeGreaterThan(0);
  });

  it("blends the view between possessed cameras of one projection, then views through the new camera", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    let now = 1000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
      handles.push(handle);
      const frame = runRenderLoop.mock.calls[0]?.[0];
      const buf = new Float32Array(snapshotFloatCount(8));
      writeSnapshotHeader(buf, { frameId: 1, tickIndex: 1, actorCount: 2, scriptMs: 0, physicsMs: 0 });
      for (const [index, slotId] of [1, 2].entries()) {
        handle.applyCommand({ type: "assignMesh", slotId, meshKind: "camera", meshAssetGuid: null, camera: { projectionMode: "perspective" } });
        writeActorSlot(buf, index, { slotId, position: { x: slotId * 4, y: 3, z: -6 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: 1 });
      }
      handle.pushSnapshot(buf);
      frame?.();
      // The orthographic Layer Camera cannot ease into a perspective camera: that possession cuts.
      handle.applyCommand({ type: "possessCamera", slotId: 1, blend: { seconds: 0.5, curve: "linear" } });
      expect(handle.scene.activeCamera?.name).toBe("authoredCamera:1");

      handle.applyCommand({ type: "possessCamera", slotId: 2, blend: { seconds: 0.5, curve: "linear" } });
      expect(handle.scene.activeCamera?.name).toBe("playViewBlend");
      frame?.();
      now += 350;
      frame?.();
      expect(handle.scene.activeCamera?.name).toBe("playViewBlend");
      expect(handle.scene.activeCamera!.position.x).toBeGreaterThan(4);
      expect(handle.scene.activeCamera!.position.x).toBeLessThan(8);
      now += 400;
      frame?.();
      expect(handle.scene.activeCamera?.name).toBe("authoredCamera:2");
      expect(handle.scene.getCameraByName("playViewBlend")).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  it("blends the view along a custom easing curve the runtime's command sent", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    let now = 1000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
      handles.push(handle);
      const frame = runRenderLoop.mock.calls[0]?.[0];
      const buf = new Float32Array(snapshotFloatCount(8));
      writeSnapshotHeader(buf, { frameId: 1, tickIndex: 1, actorCount: 2, scriptMs: 0, physicsMs: 0 });
      for (const [index, slotId] of [1, 2].entries()) {
        handle.applyCommand({ type: "assignMesh", slotId, meshKind: "camera", meshAssetGuid: null, camera: { projectionMode: "perspective" } });
        writeActorSlot(buf, index, { slotId, position: { x: slotId * 4, y: 3, z: -6 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: 1 });
      }
      handle.pushSnapshot(buf);
      frame?.();
      handle.applyCommand({ type: "possessCamera", slotId: 1 });
      // Holds at the start until the very end: the view stays at camera 1 (x 4) part way, where Linear would have moved.
      handle.applyCommand({ type: "setCustomEasingCurves", curves: { Hold: Array.from({ length: 129 }, () => 0) } });
      handle.applyCommand({ type: "possessCamera", slotId: 2, blend: { seconds: 0.5, curve: "class:Hold" } });
      expect(handle.scene.activeCamera?.name).toBe("playViewBlend");
      frame?.();
      now += 250;
      frame?.();
      expect(handle.scene.activeCamera!.position.x).toBeCloseTo(4, 6);
      now += 300;
      frame?.();
      expect(handle.scene.activeCamera?.name).toBe("authoredCamera:2");
    } finally {
      clock.mockRestore();
      setCustomEasingCurves({});
    }
  });

  it("shakes the camera in view while the scene draws and restores it after", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    handles.push(handle);
    const frame = runRenderLoop.mock.calls[0]?.[0];
    handle.applyCommand({ type: "assignMesh", slotId: 1, meshKind: "camera", meshAssetGuid: null, camera: { projectionMode: "perspective" } });
    const buf = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(buf, { frameId: 1, tickIndex: 1, actorCount: 1, scriptMs: 0, physicsMs: 0 });
    writeActorSlot(buf, 0, { slotId: 1, position: { x: 0, y: 3, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: 1 });
    handle.pushSnapshot(buf);
    handle.applyCommand({ type: "possessCamera", slotId: 1 });
    frame?.();
    const scene = handle.scene;
    const camera = scene.activeCamera!;
    expect(camera.name).toBe("authoredCamera:1");
    const rest = camera.position.y;
    // The draw's before- and after-render observers bracket the shake.
    const draw = () => {
      scene.onBeforeRenderObservable.notifyObservers(scene);
      const during = camera.position.y;
      scene.onAfterRenderObservable.notifyObservers(scene);
      return during;
    };
    handle.applyCommand({ type: "setCameraShake", sceneLayerId: null, offset: { x: 0, y: 0.5, z: 0, pitch: 0, yaw: 0, roll: 0, fov: 0 } });
    expect(draw()).toBeCloseTo(rest + 0.5, 6);
    expect(camera.position.y).toBe(rest);
    handle.applyCommand({ type: "setCameraShake", sceneLayerId: null, offset: null });
    expect(draw()).toBe(rest);
  });

  it("keeps the post-process stack on the Layer Camera after the possessed camera despawns", async () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
      postProcessStack: [{ id: "pass", materialGuid: "pp", enabled: true, order: 0 }],
      materialDocuments: new Map([
        ["pp", createDefaultMaterialDocument("Blur", "postProcess")],
      ]),
    });
    handles.push(handle);
    const callback = runRenderLoop.mock.calls[0]?.[0];
    handle.applyCommand({
      type: "assignMesh",
      slotId: 1,
      meshKind: "camera",
      meshAssetGuid: null,
      camera: { projectionMode: "perspective" },
    });
    handle.applyCommand({ type: "possessCamera", slotId: 1 });
    const spawn = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(spawn, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      scriptMs: 0,
      physicsMs: 0,
    });
    writeActorSlot(spawn, 0, {
      slotId: 1,
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
      flags: 1,
    });
    handle.pushSnapshot(spawn);
    callback?.();
    await handle.prewarmSceneMaterials();
    expect(handle.scene.activeCamera?.name).toBe("authoredCamera:1");
    expect(handle.postProcessPassCount()).toBeGreaterThan(0);

    const empty = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(empty, {
      frameId: 2,
      tickIndex: 2,
      actorCount: 0,
      scriptMs: 0,
      physicsMs: 0,
    });
    handle.pushSnapshot(empty);
    callback?.();

    await handle.prewarmSceneMaterials();
    const layerCamera = handle.scene.getCameraByName("playLayerCamera");
    expect(handle.scene.activeCamera).toBe(layerCamera);
    expect(layerCamera?.isDisposed()).toBe(false);
    expect(handle.postProcessPassCount()).toBeGreaterThan(0);
  });

  it("routes playSound through an injected audio backend after unlock", async () => {
    const { createDefaultAudioPayload } = await import("@haptic/assets");
    const { FakeAudioPlaybackBackend } = await import("./audio-playback-backend");
    const backend = new FakeAudioPlaybackBackend();
    const engine = sharedEngine();
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
      audioBackend: backend,
      audioBytes: new Map([["jump", new Uint8Array([1, 2, 3, 4])]]),
      audioLibrary: {
        mixerGuid: null,
        mixers: new Map(),
        channels: new Map(),
        audio: new Map([
          ["jump", { ...createDefaultAudioPayload(), volume: 0.5 }],
        ]),
        attenuations: new Map(),
      },
    });
    handles.push(handle);
    handle.applyCommand({
      type: "playSound",
      assetGuid: "jump",
      volume: 0.5,
      frameId: 1,
      voiceId: "v1",
    });
    expect(backend.plays).toHaveLength(0);
    await handle.unlockAudio();
    expect(backend.plays).toEqual([
      expect.objectContaining({ assetGuid: "jump", gain: 0.25, voiceId: "v1" }),
    ]);
    handle.dispose();
  });

  function publishedSlotSnapshot(slotId: number, tickIndex = 1): Float32Array {
    const buf = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(buf, {
      frameId: tickIndex,
      tickIndex,
      actorCount: 1,
      scriptMs: 0,
      physicsMs: 0,
    });
    writeActorSlot(buf, 0, {
      slotId,
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
      flags: SNAPSHOT_FLAG_VISIBLE,
    });
    return buf;
  }

  it("frames a Fullscreen Scene Layer in design pixels of a 640 x 360 pixel-art output, extended or not", () => {
    const sizes: Array<{ outputWidth: number; outputHeight: number }> = [];
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: sharedEngine(), playMode: true, pixelsPerUnit: 100,
      renderSettings: normalizeRenderSettings({ customResolution: true, width: 640, height: 360, blackBars: false, upscaling: "pixelated" }),
      onSceneLayerResize: (size) => sizes.push(size),
    });
    handles.push(handle);
    handle.setSize(640, 360);
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null,
      canvas: {
        design: { sizeMode: "fullscreen", customSizePx: { width: 400, height: 300 }, rootAnchor: "center", scaling: "fitToScreen" },
        rect: { width: 640, height: 360, center: [0, 0] },
      } });
    const camera = () => handle.sceneLayerScenes().find((layer) => layer.layerId === "hud")!.scene.activeCamera!;
    // 360 layer units (design pixels) over 360 framebuffer rows, whatever the world's Pixels per Unit: a 12 px font is 12 rows tall.
    expect(camera().orthoTop).toBeCloseTo(180);
    expect(camera().orthoRight).toBeCloseTo(320);
    expect(sizes.at(-1)).toMatchObject({ outputWidth: 640, outputHeight: 360 });
    // Pixelated without Black Bars extends a 1300 x 800 window's framebuffer to 650 x 400 design pixels.
    handle.setSize(650, 400);
    expect(camera().orthoTop).toBeCloseTo(200);
    expect(camera().orthoRight).toBeCloseTo(325);
    expect(sizes.at(-1)).toMatchObject({ outputWidth: 650, outputHeight: 400 });
  });

  it("keeps FSR off while the session's output is Upscaling Pixelated, and follows a live output change", () => {
    const effects = { ...DEFAULT_RENDER_EFFECTS, upscaling: { enabled: true, renderScale: 0.67, sharpness: 0.2 } };
    const pixelated = { customResolution: true, width: 640, height: 360, blackBars: true, upscaling: "pixelated" as const, effects };
    const upscale = (scene: Scene) => sceneRenderingSettings(scene).effectsPlan?.upscale != null;
    const fixed = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: sharedEngine(), playMode: true, renderSettings: normalizeRenderSettings(pixelated),
    });
    handles.push(fixed);
    expect(upscale(fixed.scene)).toBe(false);
    const engine = sharedEngine();
    const loop = vi.spyOn(engine, "runRenderLoop");
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine, playMode: true, renderSettings: normalizeRenderSettings({ ...pixelated, upscaling: "smooth" }),
    });
    handles.push(handle);
    expect(upscale(handle.scene)).toBe(true);
    const output = (upscaling: "smooth" | "pixelated", revision: number): CommandMessage => ({
      type: "setScalability",
      transaction: { revision, settings: { render: normalizeRenderSettings({ ...pixelated, upscaling }), frameCap: 60 }, overrides: {} },
    });
    // Transactions apply at the next frame boundary.
    handle.applyCommand(output("pixelated", 1));
    loop.mock.calls[0]![0]();
    expect(upscale(handle.scene)).toBe(false);
  });

  it("pixel-matches orthographic cameras over the extended output with Pixel-Perfect Mode and Nearest Texture Filtering", () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine, playMode: true, pixelsPerUnit: 100, pixelPerfect: true, nearestTextures: true,
      renderSettings: normalizeRenderSettings({ customResolution: true, width: 640, height: 360, blackBars: false, upscaling: "pixelated" }),
    });
    handles.push(handle);
    // A 21:9 window: the framebuffer extends the design size to 854 x 360 design pixels.
    handle.setSize(854, 360);
    const layerCamera = handle.scene.getCameraByName("playLayerCamera")!;
    // The default 16 x 9 Layer Camera is nearest three texels per design pixel: 854 x 360 pixels show 25.62 x 10.8 units.
    handle.applyCommand({ type: "sceneCamera", camera: { x: 0, y: 0, rotation: 0, zoom: 1 }, bounds: { width: 16, height: 9 }, poseTimeMs: 0 });
    expect([layerCamera.orthoTop, layerCamera.orthoRight]).toEqual([expect.closeTo(5.4, 9), expect.closeTo(12.81, 9)]);
    // Zoom 2.8 on a 6.4 x 3.6 frame rounds to three design pixels per texel.
    handle.applyCommand({ type: "sceneCamera", camera: { x: 0, y: 0, rotation: 0, zoom: 2.8 }, bounds: { width: 6.4, height: 3.6 }, poseTimeMs: 0 });
    expect([layerCamera.orthoTop, layerCamera.orthoRight]).toEqual([expect.closeTo(0.6, 9), expect.closeTo(854 / 600, 9)]);
    handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "cam", classId: "Actor" });
    handle.applyCommand({ type: "assignMesh", slotId: 1, meshKind: "camera", meshAssetGuid: null, camera: { projectionMode: "orthographic", orthographicSize: 1 } });
    handle.applyCommand({ type: "possessCamera", slotId: 1 });
    const camera = handle.scene.activeCamera!;
    // Orthographic Size 1 frames 2 of the design's 3.6 units: two design pixels per texel.
    expect([camera.orthoTop, camera.orthoRight]).toEqual([expect.closeTo(0.9, 9), expect.closeTo(2.135, 9)]);
    // Without Nearest Texture Filtering the authored size frames the view again.
    setNearestTextures(engine, false);
    expect(camera.orthoTop).toBeCloseTo(1, 9);
  });

  it("views through the Scene's Layer Camera until a camera is possessed, and moves it on sceneCamera", () => {
    const { handle } = playHandle(sharedEngine());
    const layerCamera = handle.scene.getCameraByName("playLayerCamera");
    expect(handle.scene.activeCamera).toBe(layerCamera);
    handle.applyCommand({ type: "sceneCamera", camera: { x: 3, y: -1, rotation: 0, zoom: 2 }, bounds: { width: 20, height: 10 }, poseTimeMs: 0 });
    expect(layerCamera?.position.asArray()).toEqual([3, -1, -50_000]);
    expect(layerCamera?.orthoTop).toBeCloseTo(2.5);
    handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "cam", classId: "Actor" });
    handle.applyCommand({ type: "assignMesh", slotId: 1, meshKind: "camera", meshAssetGuid: null, camera: { projectionMode: "perspective" } });
    expect(handle.scene.activeCamera).toBe(layerCamera);
    handle.applyCommand({ type: "possessCamera", slotId: 1 });
    expect(handle.scene.activeCamera?.name).toBe("authoredCamera:1");
    handle.applyCommand({ type: "possessCamera", slotId: null });
    expect(handle.scene.activeCamera).toBe(layerCamera);
  });

  it("drops the previous Scene's possession on play loadScene and lets the destination's win", () => {
    const { handle } = playHandle(sharedEngine());
    handle.applyCommand({
      type: "spawn",
      slotId: 1,
      actorGuid: "cam-a",
      classId: "Actor",
    });
    handle.applyCommand({
      type: "assignMesh",
      slotId: 1,
      meshKind: "camera",
      meshAssetGuid: null,
      camera: {
        projectionMode: "perspective",
        fieldOfView: 60,
      },
    });
    handle.applyCommand({ type: "possessCamera", slotId: 1 });
    expect(handle.scene.activeCamera?.name).toBe("authoredCamera:1");

    handle.loadScene(createDefaultScene());
    expect(handle.scene.activeCamera?.name).toBe("playLayerCamera");
    handle.applyCommand({
      type: "spawn",
      slotId: 2,
      actorGuid: "cam-b",
      classId: "Actor",
    });
    handle.applyCommand({
      type: "assignMesh",
      slotId: 2,
      meshKind: "camera",
      meshAssetGuid: null,
      camera: {
        projectionMode: "perspective",
        fieldOfView: 60,
      },
    });
    handle.applyCommand({ type: "possessCamera", slotId: 2 });
    expect(handle.scene.activeCamera?.name).toBe("authoredCamera:2");
    expect(handle.scene.getCameraByName("authoredCamera:1")).toBeFalsy();
  });

  it("keeps destination possess when a stale pre-swap snapshot renders", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
    });
    handles.push(handle);
    const callback = runRenderLoop.mock.calls[0]?.[0];

    handle.applyCommand({
      type: "spawn",
      slotId: 1,
      actorGuid: "cam-a",
      classId: "Actor",
    });
    handle.applyCommand({
      type: "assignMesh",
      slotId: 1,
      meshKind: "camera",
      meshAssetGuid: null,
      camera: {
        projectionMode: "perspective",
        fieldOfView: 60,
      },
    });
    handle.applyCommand({ type: "possessCamera", slotId: 1 });
    handle.pushSnapshot(publishedSlotSnapshot(1, 1));
    callback?.();
    expect(handle.scene.activeCamera?.name).toBe("authoredCamera:1");

    handle.loadScene(createDefaultScene());
    handle.applyCommand({
      type: "spawn",
      slotId: 2,
      actorGuid: "cam-b",
      classId: "Actor",
    });
    handle.applyCommand({
      type: "assignMesh",
      slotId: 2,
      meshKind: "camera",
      meshAssetGuid: null,
      camera: {
        projectionMode: "perspective",
        fieldOfView: 60,
      },
    });
    handle.applyCommand({ type: "possessCamera", slotId: 2 });
    expect(handle.scene.activeCamera?.name).toBe("authoredCamera:2");

    callback?.();
    expect(handle.scene.activeCamera?.name).toBe("authoredCamera:2");
    expect(handle.scene.getCameraByName("authoredCamera:2")).toBeTruthy();
  });

  it("applies setFreeCam without pausing and restores on possessCamera", () => {
    const { handle } = playHandle(sharedEngine());
    const defaultCam = handle.scene.activeCamera;
    expect(handle.isFreeCamEnabled()).toBe(false);
    handle.applyCommand({ type: "setFreeCam", enabled: true });
    expect(handle.isFreeCamEnabled()).toBe(true);
    expect(handle.scene.activeCamera?.name).toBe("playFreeCam");
    expect(handle.scene.activeCamera).not.toBe(defaultCam);
    handle.applyCommand({
      type: "assignMesh",
      slotId: 1,
      meshKind: "camera",
      meshAssetGuid: null,
      camera: {
        projectionMode: "perspective",
        fieldOfView: 60,
      },
    });
    handle.applyCommand({ type: "possessCamera", slotId: 1 });
    expect(handle.isFreeCamEnabled()).toBe(false);
    expect(handle.scene.activeCamera?.name).not.toBe("playFreeCam");
    handle.applyCommand({ type: "setFreeCam", enabled: true });
    expect(handle.isFreeCamEnabled()).toBe(true);
    handle.loadScene(createDefaultScene());
    expect(handle.isFreeCamEnabled()).toBe(false);
  });

  it("steers the free camera while it is enabled", () => {
    const { handle } = playHandle(sharedEngine());
    handle.applyCommand({ type: "setFreeCam", enabled: true });
    const start = handle.scene.activeCamera!.position.clone();
    handle.steerPlayFreeCam?.(1, 0);
    expect(
      handle.scene.activeCamera!.position.equalsWithEpsilon(start, 1e-4),
    ).toBe(false);
  });

  it("leaves a free cam drag that starts on a blocking HUD button to the button", () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    const events: string[] = [];
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true,
      onSceneLayerPointer: event => events.push(event.event) });
    handles.push(handle);
    spawnOverlayButton(handle, () => runRenderLoop.mock.calls[0]?.[0]?.(), "hud", layerCanvas(900, 900));
    handle.applyCommand({ type: "setFreeCam", enabled: true });
    const camera = handle.scene.activeCamera as UniversalCamera;
    const rotation = () => JSON.stringify([camera.rotation.asArray(), camera.rotationQuaternion?.asArray() ?? null]);
    const start = rotation();
    canvas.emit("pointerdown", pointerAt(128, 128));
    canvas.emit("pointermove", pointerAt(160, 150));
    canvas.emit("pointerup", pointerAt(160, 150));
    expect(events).toContain("onPressStart");
    expect(rotation()).toBe(start);
    canvas.emit("pointerdown", pointerAt(16, 16, { pointerId: 2 }));
    canvas.emit("pointermove", pointerAt(48, 40, { pointerId: 2 }));
    canvas.emit("pointerup", pointerAt(48, 40, { pointerId: 2 }));
    expect(rotation()).not.toBe(start);
  });

  it("applies setScalability quality on Play views only, not the editor viewport", () => {
    const playEngine = sharedEngine();
    const playLoop = vi.spyOn(playEngine, "runRenderLoop");
    const play = playHandle(playEngine);
    const editorEngine = sharedEngine();
    const editorLoop = vi.spyOn(editorEngine, "runRenderLoop");
    const editor = editorHandle(editorEngine);
    const command = scalabilityCommand({ quality: { resolution: { scale: 0.5 } } });
    play.handle.applyCommand(command);
    editor.handle.applyCommand(command);
    // Transactions apply at the next frame boundary of the owning view.
    playLoop.mock.calls[0]![0]();
    editorLoop.mock.calls[0]![0]();
    expect(play.handle.scaling.getLevel()).toBe(2);
    expect(editor.handle.scaling.getLevel()).toBe(1);
  });

  it("hears a sound of the 2D Scene that plays on X and Y alone, and of a 3D one by its true distance", async () => {
    const { createDefaultAudioPayload } = await import("@haptic/assets");
    const { FakeAudioPlaybackBackend } = await import("./audio-playback-backend");
    const backend = new FakeAudioPlaybackBackend();
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      playMode: true,
      audioBackend: backend,
      audioBytes: new Map([["hum", new Uint8Array([1, 2, 3, 4])]]),
      audioLibrary: {
        mixerGuid: null,
        mixers: new Map(),
        channels: new Map(),
        audio: new Map([["hum", { ...createDefaultAudioPayload(), soundAttenuationGuid: "near" }]]),
        attenuations: new Map([["near", {
          innerRadius: 0, maxRadius: 10_000, falloff: "linear", falloffCurveGuid: null, customCurve: null,
          spatialisation: "equalPower", cone: null, doppler: null,
        }]]),
      },
    });
    handles.push(handle);
    await handle.unlockAudio();
    const presentSlotAt = (frameId: number, z: number) => {
      const buf = new Float32Array(snapshotFloatCount(8));
      writeSnapshotHeader(buf, { frameId, tickIndex: frameId, actorCount: 1, scriptMs: 0, physicsMs: 0 });
      writeActorSlot(buf, 0, {
        slotId: 1, position: { x: 5_000, y: 0, z }, rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE,
      });
      handle.pushSnapshot(buf);
      runRenderLoop.mock.calls[0]![0]();
    };
    const environment = (viewportMode: "2d" | "3d") => handle.applySceneEnvironment({ ...createDefaultScene(), viewportMode });
    environment("2d");
    handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "speaker", classId: "Actor" });
    handle.applyCommand({ type: "playSound", assetGuid: "hum", volume: 1, frameId: 1, voiceId: "v1", emitterActorGuid: "speaker" });
    const heard = () => backend.attenuations.get("v1");
    await vi.waitFor(() => { presentSlotAt(1, 0); expect(heard()).toBeGreaterThan(0); });
    const near = heard();
    presentSlotAt(2, 7_000);
    expect(heard()).toBe(near);
    environment("3d");
    presentSlotAt(3, 7_000);
    expect(heard()).toBeLessThan(near!);
  });

  it("holds a spatial voice still after its emitter despawns and another actor reuses the slot", async () => {
    const { createDefaultAudioPayload } = await import("@haptic/assets");
    const { FakeAudioPlaybackBackend } = await import("./audio-playback-backend");
    const backend = new FakeAudioPlaybackBackend();
    // The Fake keeps the reused pose row by reference; record each placement.
    const placed: number[] = [];
    vi.spyOn(backend, "setVoicePose").mockImplementation((_voiceId, pose) => { placed.push(pose.x); return true; });
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      playMode: true,
      audioBackend: backend,
      audioBytes: new Map([["hum", new Uint8Array([1, 2, 3, 4])]]),
      audioLibrary: {
        mixerGuid: null,
        mixers: new Map(),
        channels: new Map(),
        audio: new Map([["hum", { ...createDefaultAudioPayload(), soundAttenuationGuid: "near" }]]),
        attenuations: new Map([["near", {
          innerRadius: 1, maxRadius: 50, falloff: "linear", falloffCurveGuid: null, customCurve: null,
          spatialisation: "equalPower", cone: null, doppler: null,
        }]]),
      },
    });
    handles.push(handle);
    await handle.unlockAudio();
    const presentSlotAt = (frameId: number, x: number) => {
      const buf = new Float32Array(snapshotFloatCount(8));
      writeSnapshotHeader(buf, { frameId, tickIndex: frameId, actorCount: 1, scriptMs: 0, physicsMs: 0 });
      writeActorSlot(buf, 0, {
        slotId: 1, position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE,
      });
      handle.pushSnapshot(buf);
      runRenderLoop.mock.calls[0]![0]();
    };
    handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "speaker", classId: "Actor" });
    handle.applyCommand({ type: "playSound", assetGuid: "hum", volume: 1, frameId: 1, voiceId: "v1", emitterActorGuid: "speaker" });
    await vi.waitFor(() => {
      presentSlotAt(1, 10);
      expect(placed.at(-1)).toBe(10);
    });
    handle.applyCommand({ type: "despawn", slotId: 1, actorGuid: "speaker" });
    handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "successor", classId: "Actor" });
    presentSlotAt(2, 30);
    expect(placed).not.toContain(30);
    expect(placed.at(-1)).toBe(10);
  });

  it("places a moved spatial voice once per applied snapshot and does not rewrite a still listener", async () => {
    const { createDefaultAudioPayload } = await import("@haptic/assets");
    const { FakeAudioPlaybackBackend } = await import("./audio-playback-backend");
    const backend = new FakeAudioPlaybackBackend();
    const placed: number[] = [];
    vi.spyOn(backend, "setVoicePose").mockImplementation((_voiceId, pose) => { placed.push(pose.x); return true; });
    const listenerMoves = vi.spyOn(backend, "setListenerPose");
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      playMode: true,
      audioBackend: backend,
      audioBytes: new Map([["hum", new Uint8Array([1, 2, 3, 4])]]),
      audioLibrary: {
        mixerGuid: null,
        mixers: new Map(),
        channels: new Map(),
        audio: new Map([["hum", { ...createDefaultAudioPayload(), soundAttenuationGuid: "near" }]]),
        attenuations: new Map([["near", {
          innerRadius: 1, maxRadius: 50, falloff: "linear", falloffCurveGuid: null, customCurve: null,
          spatialisation: "equalPower", cone: null, doppler: null,
        }]]),
      },
    });
    handles.push(handle);
    await handle.unlockAudio();
    const presentSlotAt = (frameId: number, x: number) => {
      const buf = new Float32Array(snapshotFloatCount(8));
      writeSnapshotHeader(buf, { frameId, tickIndex: frameId, actorCount: 1, scriptMs: 0, physicsMs: 0 });
      writeActorSlot(buf, 0, {
        slotId: 1, position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE,
      });
      handle.pushSnapshot(buf);
      runRenderLoop.mock.calls[0]![0]();
    };
    handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "speaker", classId: "Actor" });
    handle.applyCommand({ type: "playSound", assetGuid: "hum", volume: 1, frameId: 1, voiceId: "v1", emitterActorGuid: "speaker" });
    await vi.waitFor(() => {
      presentSlotAt(1, 10);
      expect(placed.at(-1)).toBe(10);
    });
    const placedBefore = placed.length;
    const movesBefore = listenerMoves.mock.calls.length;
    presentSlotAt(2, 12);
    expect(placed.slice(placedBefore)).toEqual([12]);
    // The camera, and so the listener, held its pose between the two snapshots.
    expect(listenerMoves.mock.calls.length - movesBefore).toBe(0);
  });

  it("poses only the actors voices emit from, and places a voice starting on another actor at once", async () => {
    const { createDefaultAudioPayload } = await import("@haptic/assets");
    const { FakeAudioPlaybackBackend } = await import("./audio-playback-backend");
    const backend = new FakeAudioPlaybackBackend();
    const placed: number[] = [];
    vi.spyOn(backend, "setVoicePose").mockImplementation((_voiceId, pose) => { placed.push(pose.x); return true; });
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      playMode: true,
      audioBackend: backend,
      audioBytes: new Map([["hum", new Uint8Array([1, 2, 3, 4])]]),
      audioLibrary: {
        mixerGuid: null,
        mixers: new Map(),
        channels: new Map(),
        audio: new Map([["hum", { ...createDefaultAudioPayload(), soundAttenuationGuid: "near" }]]),
        attenuations: new Map([["near", {
          innerRadius: 1, maxRadius: 50, falloff: "linear", falloffCurveGuid: null, customCurve: null,
          spatialisation: "equalPower", cone: null, doppler: null,
        }]]),
      },
    });
    handles.push(handle);
    await handle.unlockAudio();
    // Slots 1..3 stand at x = 10, 20, 30.
    const present = (frameId: number) => {
      const buf = new Float32Array(snapshotFloatCount(8));
      writeSnapshotHeader(buf, { frameId, tickIndex: frameId, actorCount: 3, scriptMs: 0, physicsMs: 0 });
      for (const slotId of [1, 2, 3]) {
        writeActorSlot(buf, slotId - 1, {
          slotId, position: { x: slotId * 10, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE,
        });
      }
      handle.pushSnapshot(buf);
      runRenderLoop.mock.calls[0]![0]();
    };
    for (const [slotId, actorGuid] of [[1, "speaker"], [2, "walker"], [3, "bystander"]] as const) {
      handle.applyCommand({ type: "spawn", slotId, actorGuid, classId: "Actor" });
    }
    handle.applyCommand({ type: "playSound", assetGuid: "hum", volume: 1, frameId: 1, voiceId: "v1", emitterActorGuid: "speaker" });
    await vi.waitFor(() => {
      present(1);
      expect(placed.at(-1)).toBe(10);
    });
    present(2);
    expect(placed).not.toContain(20);
    expect(placed).not.toContain(30);

    // The walker is not posed by any snapshot yet, yet its voice is placed as it starts.
    handle.applyCommand({ type: "playSound", assetGuid: "hum", volume: 1, frameId: 2, voiceId: "v2", emitterActorGuid: "walker" });
    await vi.waitFor(() => expect(placed).toContain(20));
    expect(placed).not.toContain(30);
  });

  it("syncs the Fake audio listener to the possessed camera world pose", async () => {
    const { FakeAudioPlaybackBackend } = await import("./audio-playback-backend");
    const backend = new FakeAudioPlaybackBackend();
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
      audioBackend: backend,
    });
    handles.push(handle);
    handle.applyCommand({
      type: "assignMesh",
      slotId: 1,
      meshKind: "camera",
      meshAssetGuid: null,
      camera: {
        projectionMode: "perspective",
        fieldOfView: 60,
      },
    });
    handle.applyCommand({ type: "possessCamera", slotId: 1 });
    const buf = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(buf, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      scriptMs: 0,
      physicsMs: 0,
    });
    writeActorSlot(buf, 0, {
      slotId: 1,
      position: { x: 10, y: 4, z: -6 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
      flags: 1,
    });
    handle.pushSnapshot(buf);
    runRenderLoop.mock.calls[0]?.[0]?.();
    const fallback = handle.scene.getCameraByName("camera");
    expect(handle.scene.activeCamera?.name).toBe("authoredCamera:1");
    expect(backend.listener.x).toBeCloseTo(10, 5);
    expect(backend.listener.y).toBeCloseTo(4, 5);
    expect(backend.listener.z).toBeCloseTo(-6, 5);
    expect(fallback?.globalPosition.x ?? 0).not.toBeCloseTo(10, 0);
    handle.setSimulationEditMode(true);
    handle.steerPlayFreeCam(5, 2);
    const editingCamera = handle.scene.activeCamera;
    expect(editingCamera?.name).toBe("playFreeCam");
    // Gameplay may possess another camera while Edit keeps the viewport camera.
    handle.applyCommand({ type: "possessCamera", slotId: 1 });
    expect(handle.scene.activeCamera).toBe(editingCamera);
    writeSnapshotHeader(buf, { frameId: 2, tickIndex: 2, actorCount: 1, scriptMs: 0, physicsMs: 0 });
    handle.pushSnapshot(buf);
    runRenderLoop.mock.calls[0]?.[0]?.();
    expect(backend.listener.x).toBeCloseTo(10, 5);
    expect(backend.listener.y).toBeCloseTo(4, 5);
    expect(backend.listener.z).toBeCloseTo(-6, 5);
    expect(editingCamera?.globalPosition.equalsWithEpsilon(new Vector3(10, 4, -6))).toBe(false);
    handle.setSimulationEditMode(false);
    expect(handle.scene.activeCamera?.name).toBe("authoredCamera:1");
    handle.dispose();
  });

  it("neither registers nor unregisters a view when present is rtt", () => {
    const engine = sharedEngine();
    const registerView = vi.spyOn(engine, "registerView");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      editor: true,
      present: "rtt",
    });
    expect(registerView).not.toHaveBeenCalled();
    expect(handle.engine).toBe(engine);
    expect(handle.editor).not.toBeNull();
    const unRegisterView = vi.spyOn(engine, "unRegisterView");
    handle.dispose();
    expect(unRegisterView).not.toHaveBeenCalled();
  });

  it("compiles nothing in a repeat Play that the first Play compiled, across Stop and the editor's reload", async () => {
    const engine = sharedEngine();
    const materialDocuments = new Map([["sparks", createDefaultMaterialDocument("Sparks", "particle")]]);
    const particleLibrary = {
      emitters: new Map([["emitter", { kind: "basic" as const, payload: normalizeParticleEmitterPayload({ render: { materialGuid: "sparks" } }) }]]),
      systems: new Map([["system", { ...createDefaultParticleSystemPayload(), emitterGuids: ["emitter"] }]]),
    };
    const present = async (handle: ReturnType<typeof createEngine>) => {
      await handle.prewarmSceneMaterials();
      let done = false;
      const presented = handle.presentFirstFrame().then(() => { done = true; });
      // An editor view first draws its starting state, unpresented; a later frame presents.
      for (let attempt = 0; attempt < 10 && !done; attempt++) {
        renderViews(engine);
        engine.onEndFrameObservable.notifyObservers(engine);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      await presented;
    };
    /** The programs `run` compiles: Effects the Engine returns that its cache did not hold. */
    const compiledBy = async (run: () => Promise<void>) => {
      let compiled = 0;
      const stop = countEffectCompiles(engine, ({ requested }) => { compiled = requested; });
      await run();
      stop();
      return compiled;
    };
    const editorView = async () => {
      const editor = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
      await present(editor);
      return editor;
    };
    /** Play with a particle emitter the editor's view does not draw, its program named by its Material's build. */
    const play = async () => {
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true, materialDocuments, particleLibrary });
      handle.applyCommand({ type: "spawn", slotId: 1, actorGuid: "sparks", classId: "Actor" });
      handle.applyCommand({ type: "assignParticle", slotId: 1, actorGuid: "sparks", componentId: "particle", particleSystemGuid: "system" });
      try {
        const wrappers = () => Object.values((handle.scene.particleSystems[0] as unknown as { _customWrappers?: Record<number, { effect: Effect | null }> })?._customWrappers ?? {});
        await vi.waitFor(() => expect(wrappers().some((wrapper) => wrapper?.effect)).toBe(true), { timeout: 10_000 });
      } finally {
        handle.dispose();
      }
      await handle.whenReleased();
    };
    (await editorView()).dispose();
    expect(await compiledBy(play)).toBeGreaterThan(0);
    // The editor's view reloads and presents, which ends the closed Play's bridge.
    const editor = await editorView();
    handles.push(editor);
    editor.dispose();
    expect(await compiledBy(play)).toBe(0);
  }, 30_000);

  it("uses one Engine for editor viewport, Prefab rtt, and Play overlay", () => {
    const engine = sharedEngine();
    const editorCanvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const prefabCanvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const playCanvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const editor = createEngine(editorCanvas, {
      sharedEngine: engine,
      editor: true,
    });
    const prefab = createEngine(prefabCanvas, {
      sharedEngine: engine,
      editor: true,
      present: "rtt",
    });
    const play = createEngine(playCanvas, {
      sharedEngine: engine,
      playMode: true,
    });
    handles.push(editor, prefab, play);
    expect(editor.engine).toBe(engine);
    expect(prefab.engine).toBe(engine);
    expect(play.engine).toBe(engine);
    expect(prefab.scene).not.toBe(editor.scene);
    expect(prefab.scene).not.toBe(play.scene);
    expect(editor.scene).not.toBe(play.scene);
    expect(resourceCacheForEngine(engine)).toBe(
      resourceCacheForEngine(editor.engine),
    );
    expect(resourceCacheForEngine(play.engine)).toBe(
      resourceCacheForEngine(editor.engine),
    );
  });

  it("returns glTF and KTX2 decoding to workers after the page's last Play view stops", () => {
    const engine = sharedEngine();
    const editor = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(editor);
    const ktx2Workers = KhronosTextureContainer2.DefaultNumWorkers;
    expect(ktx2Workers).toBeGreaterThan(0);
    // Decoder statics are page-global, so a Play view on another Engine holds them too.
    const first = playHandle(engine).handle;
    const second = playHandle(sharedEngine()).handle;
    expect(DracoDecoder.DefaultConfiguration.numWorkers).toBe(0);
    expect(KhronosTextureContainer2.DefaultNumWorkers).toBe(0);
    // A Scene or Prefab view mounted during Play keeps Play's decoding.
    const remounted = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(remounted);
    expect(DracoDecoder.DefaultConfiguration.numWorkers).toBe(0);
    expect(KhronosTextureContainer2.DefaultNumWorkers).toBe(0);
    first.dispose();
    expect(DracoDecoder.DefaultConfiguration.numWorkers).toBe(0);
    second.dispose();
    // Undefined lets Babylon choose its default worker pool size.
    expect(DracoDecoder.DefaultConfiguration.numWorkers).toBeUndefined();
    expect(KhronosTextureContainer2.DefaultNumWorkers).toBe(ktx2Workers);
  });

  it("keeps glTF and KTX2 decoding on workers for a Play view in a page whose workers load the decoders", () => {
    const engine = sharedEngine();
    const ktx2Workers = KhronosTextureContainer2.DefaultNumWorkers;
    const play = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true, workerDecoders: true });
    handles.push(play);
    expect(DracoDecoder.DefaultConfiguration.numWorkers).toBeUndefined();
    expect(KhronosTextureContainer2.DefaultNumWorkers).toBe(ktx2Workers);
  });

  it("returns decoding to workers when Play construction rolls back", () => {
    const failure = new Error("Play view canvas is unavailable.");
    // Fail before the view reaches its Engine, right after the Play decoder setup.
    const canvas = new FakeCanvas();
    vi.spyOn(canvas, "getContext").mockImplementation(() => { throw failure; });
    expect(() => createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: sharedEngine(), playMode: true })).toThrow(failure);
    expect(DracoDecoder.DefaultConfiguration.numWorkers).toBeUndefined();
  });

  it("Play overlay dispose leaves the shared ResourceCache live for the editor", () => {
    const engine = sharedEngine();
    const editor = createEngine(
      new FakeCanvas() as unknown as HTMLCanvasElement,
      { sharedEngine: engine, editor: true },
    );
    handles.push(editor);
    const play = createEngine(
      new FakeCanvas() as unknown as HTMLCanvasElement,
      { sharedEngine: engine, playMode: true },
    );
    expect(play.resourceCache).not.toBeNull();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    editor.setMeshAssets({
      textureBytes: new Map([["tex-shared", bytes]]),
    });
    const firstLease = editor.resourceCache.acquireTexture("tex-shared", engine, bytes);
    const first = firstLease.resource;
    const disposeCache = vi.spyOn(ResourceCache.prototype, "dispose");
    play.dispose();
    expect(disposeCache).not.toHaveBeenCalled();
    const secondLease = editor.resourceCache.acquireTexture("tex-shared", engine, bytes);
    const second = secondLease.resource;
    expect(second).toBe(first);
    expect(isDisposedGpuTexture(first)).toBe(false);
  });

  it("Play overlay dispose leaves the editor skybox cubemap live", () => {
    const engine = sharedEngine();
    const editor = createEngine(
      new FakeCanvas() as unknown as HTMLCanvasElement,
      { sharedEngine: engine, editor: true },
    );
    handles.push(editor);
    const document = createDefaultScene();
    Object.assign(document.actors.find((actor) => actor.id === "actor-skybox")!.components[0]!.properties, { sky: "cubemap" });
    editor.loadScene(document);
    editor.setMeshAssets({
      resourceCache: editor.resourceCache,
      textureBytes: new Map([["tex-albedo", new Uint8Array([1, 2, 3, 4])]]),
    });
    const editorSky = editor.scene.getMeshByName(editorMeshName("actor-skybox"));
    const cube = (editorSky?.material as PBRMaterial | null)?.reflectionTexture;
    expect(cube).toBeTruthy();
    const play = createEngine(
      new FakeCanvas() as unknown as HTMLCanvasElement,
      { sharedEngine: engine, playMode: true },
    );
    play.applyCommand({
      type: "assignMesh",
      slotId: 3,
      meshAssetGuid: null,
      meshKind: "skybox",
      skybox: parseSkyboxProperties({ sky: "cubemap", size: 1000 }),
    });
    play.dispose();
    expect(isDisposedGpuTexture(cube!)).toBe(false);
    expect(cube!.getInternalTexture()).not.toBeNull();
  });

  it("does not dispose the shared Engine when Prefab rtt handle disposes", () => {
    const engine = sharedEngine();
    const disposeEngine = vi.spyOn(engine, "dispose");
    const handle = createEngine(
      new FakeCanvas() as unknown as HTMLCanvasElement,
      { sharedEngine: engine, editor: true, present: "rtt" },
    );
    handle.dispose();
    expect(disposeEngine).not.toHaveBeenCalled();
    expect(engine.getLoadedTexturesCache()).toBeDefined();
  });

  it("renders Prefab into camera.outputRenderTarget instead of the default framebuffer", () => {
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      editor: true,
      present: "rtt",
    });
    handles.push(handle);
    const camera = handle.scene.activeCamera;
    expect(camera).not.toBeNull();
    runRenderLoop.mock.calls[0]?.[0]?.();
    expect(camera?.outputRenderTarget).not.toBeNull();
  });

  it("does not call engine.resize from Prefab rtt present", () => {
    const engine = sharedEngine();
    const resize = vi.spyOn(engine, "resize");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      editor: true,
      present: "rtt",
    });
    handles.push(handle);
    resize.mockClear();
    handle.resize();
    expect(resize).not.toHaveBeenCalled();
    expect(canvas.width).toBe(256);
    expect(canvas.height).toBe(256);
  });

  it("forwards Prefab RTT canvas pointers into the scene for gizmo drags", () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(800);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(400);
    const canvas = new FakeCanvas();
    canvas.clientWidth = 200;
    canvas.clientHeight = 100;
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      editor: true,
      present: "rtt",
    });
    handles.push(handle);
    const down = vi.spyOn(handle.scene, "simulatePointerDown");
    canvas.emit("pointerdown", {
      pointerId: 3,
      clientX: 100,
      clientY: 50,
    });
    expect(handle.scene.pointerX).toBeCloseTo(400);
    expect(handle.scene.pointerY).toBeCloseTo(200);
    expect(down).toHaveBeenCalled();
  });

  it("forwards Scene shared-view canvas pointers into the scene for gizmo drags", () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(800);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(400);
    const canvas = new FakeCanvas();
    canvas.clientWidth = 200;
    canvas.clientHeight = 100;
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      editor: true,
    });
    handles.push(handle);
    const down = vi.spyOn(handle.scene, "simulatePointerDown");
    canvas.emit("pointerdown", {
      pointerId: 3,
      clientX: 100,
      clientY: 50,
    });
    expect(handle.scene.pointerX).toBeCloseTo(400);
    expect(handle.scene.pointerY).toBeCloseTo(200);
    expect(down).toHaveBeenCalled();
  });

  it("keeps editor fog volumes in sync through hide, undo, and scene replacement", () => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: sharedEngine(), editor: true });
    handles.push(handle);
    const actor = createActor("fog-bank", "Fog Bank", { components: [{ id: "fog", classId: "FogVolumeComponent", properties: {} }] });
    const data = { ...createDefaultScene(), actors: [actor] };
    handle.loadScene(data);
    expect(hasFogVolumes(handle.scene)).toBe(true);
    expect(sceneRenderingSettings(handle.scene).effectsPlan?.volumetricLighting?.density).toBe(0);
    handle.loadScene({ ...data, actors: [{ ...actor, visible: false }] });
    expect(hasFogVolumes(handle.scene)).toBe(false);
    handle.loadScene(data);
    expect(hasFogVolumes(handle.scene)).toBe(true);
    handle.loadScene({ ...data, actors: [] });
    expect(hasFogVolumes(handle.scene)).toBe(false);
    expect(sceneRenderingSettings(handle.scene).effectsPlan).toBeNull();
  });

  it("retains editor passes while tuning fog and still reconciles guides, demand and other scene edits", async () => {
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: sharedEngine(), editor: true,
      materialDocuments: new Map([["pp", createDefaultMaterialDocument("Scene Color", "postProcess")]]),
    });
    handles.push(handle);
    let data = createDefaultScene();
    data.settings.postProcessStack = [{ id: "pass", materialGuid: "pp", enabled: true }];
    data.actors = [createActor("fog-bank", "Fog Bank", { components: [{
      id: "fog", classId: "FogVolumeComponent", properties: { density: 0.1, edgeFalloff: 0.2 },
    }] })];
    handle.loadScene(data);
    const created = captureGraphPasses();
    await handle.prewarmSceneMaterials();
    expect(handle.postProcessPassCount()).toBe(1);
    const passes = [...created];
    const guideName = editorComponentMeshName("fog-bank", "fog");
    const guide = handle.scene.getMeshByName(guideName)!;
    const probe = new UniversalCamera("fog-probe", new Vector3(0, 0, -15), handle.scene);
    probe.setTarget(Vector3.Zero());
    for (const properties of [{ density: 0.3 }, { edgeFalloff: 0.6 }]) {
      data = structuredClone(data);
      Object.assign(data.actors[0]!.components[0]!.properties, properties);
      handle.loadScene(data);
      expect(handle.scene.getMeshByName(guideName)).toBe(guide);
      expect(handle.postProcessPassCount()).toBe(1);
      expect(created).toEqual(passes);
      expect(selectFogVolumes(handle.scene, probe)[0]?.properties).toMatchObject(properties);
    }
    data = structuredClone(data);
    Object.assign(data.actors[0]!.components[0]!.properties, { shape: "sphere", size: [4, 6, 8] });
    handle.loadScene(data);
    const reshaped = handle.scene.getMeshByName(guideName)!;
    expect(reshaped).not.toBe(guide);
    expect(guide.isDisposed()).toBe(true);
    expect(reshaped.getBoundingInfo().boundingBox.maximum.y).toBeCloseTo(3);
    expect(selectFogVolumes(handle.scene, probe)[0]?.properties).toMatchObject({ shape: "sphere", size: [4, 6, 8] });
    data = structuredClone(data);
    data.actors[0]!.components[0]!.properties.enabled = false;
    handle.loadScene(data);
    expect(hasFogVolumes(handle.scene)).toBe(false);
    expect(sceneRenderingSettings(handle.scene).effectsPlan?.volumetricLighting ?? null).toBeNull();
    expect(handle.scene.getMeshByName(guideName)).toBe(reshaped);
    data = structuredClone(data);
    Object.assign(data.actors[0]!.components[0]!.properties, { enabled: true, density: 0 });
    handle.loadScene(data);
    expect(hasFogVolumes(handle.scene)).toBe(false);
    expect(sceneRenderingSettings(handle.scene).effectsPlan?.volumetricLighting ?? null).toBeNull();
    // The incremental classifier must not swallow simultaneous stack changes.
    data = structuredClone(data);
    data.actors[0]!.components[0]!.properties.density = 0.3;
    data.settings.postProcessStack = [];
    handle.loadScene(data);
    expect(hasFogVolumes(handle.scene)).toBe(true);
    expect(handle.postProcessPassCount()).toBe(0);
  });

  it("retains Play fog volumes across visual replacement and releases their pass on removal", () => {
    const engine = sharedEngine();
    const loop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = playHandle(engine);
    const camera = new UniversalCamera("fog-probe", new Vector3(0, 0, -15), handle.scene);
    camera.setTarget(Vector3.Zero());
    const volumes = fogVolumeBindings([{ id: "fog", classId: "FogVolumeComponent", properties: {} }]);
    handle.applyCommand({ type: "setFogVolumes", slotId: 4, actorId: "mist", volumes });
    expect(hasFogVolumes(handle.scene)).toBe(false);
    const assign = { type: "assignMesh" as const, slotId: 4, actorGuid: "mist", meshAssetGuid: null, meshKind: null };
    handle.applyCommand(assign);
    expect(selectFogVolumes(handle.scene, camera)).toHaveLength(1);
    expect(sceneRenderingSettings(handle.scene).effectsPlan?.volumetricLighting?.density).toBe(0);
    handle.applyCommand({ ...assign, meshKind: "box" });
    expect(selectFogVolumes(handle.scene, camera)).toHaveLength(1);
    setSceneEffectsEnabled(handle.scene, false);
    expect(sceneRenderingSettings(handle.scene).effectsPlan).toBeNull();
    setSceneEffectsEnabled(handle.scene, true);
    expect(sceneRenderingSettings(handle.scene).effectsPlan?.volumetricLighting).not.toBeNull();
    handle.applyCommand({ type: "setFogVolumes", slotId: 4, actorId: "mist", volumes: [] });
    expect(hasFogVolumes(handle.scene)).toBe(false);
    handle.applyCommand({ type: "setFogVolumes", slotId: 4, actorId: "mist", volumes });
    expect(hasFogVolumes(handle.scene)).toBe(true);
    const hidden = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(hidden, { frameId: 1, tickIndex: 1, actorCount: 1, scriptMs: 0, physicsMs: 0 });
    writeActorSlot(hidden, 0, { slotId: 4, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 }, flags: 0 });
    handle.pushSnapshot(hidden);
    loop.mock.calls[0]![0]!();
    expect(hasFogVolumes(handle.scene)).toBe(false);
    handle.applyCommand({ type: "setFogVolumes", slotId: 4, actorId: "mist", volumes: [] });
    handle.applyCommand({ type: "setFogVolumes", slotId: 4, actorId: "mist", volumes });
    loop.mock.calls[0]![0]!();
    expect(hasFogVolumes(handle.scene)).toBe(false);
    handle.applyCommand({ type: "despawn", slotId: 4, actorGuid: "mist" });
    expect(hasFogVolumes(handle.scene)).toBe(false);
    expect(sceneRenderingSettings(handle.scene).effectsPlan).toBeNull();
  });

  describe("an actor Set Actor Hidden in Game hides", () => {
    /** Actors 1 and 2 as the runtime publishes them: every row at first, then only the rows that changed, each twice. */
    function hideable() {
      const engine = sharedEngine();
      const loop = vi.spyOn(engine, "runRenderLoop");
      const { handle } = playHandle(engine);
      const pair = SeqLockSnapshotPair.create(256);
      const rows = [1, 2].map((slotId) => ({ slotId, x: slotId * 100, visible: true, dirty: 0 }));
      let serial = 0;
      const publish = () => {
        serial += 1;
        const full = serial <= 2;
        const buffer = pair.beginWrite(), dirty = pair.writerDirtyView()!;
        writeSnapshotDirtyMeta(dirty, serial, SNAPSHOT_DIRTY_FLAG_TRACKED | (full ? SNAPSHOT_DIRTY_FLAG_FULL : 0), rows.length, true);
        rows.forEach((row, index) => {
          if (!full && row.dirty-- <= 0) return;
          writeActorSlot(buffer, index, { slotId: row.slotId, position: { x: row.x, y: 0, z: 500 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
            scale: { x: 1, y: 1, z: 1 }, flags: row.visible ? SNAPSHOT_FLAG_VISIBLE : 0 });
          if (!full) markSnapshotDirtyRow(dirty, index);
        });
        writeSnapshotHeader(buffer, { frameId: serial, tickIndex: serial, actorCount: rows.length, scriptMs: 0, physicsMs: 0 });
        pair.publish();
        const copy = new Float32Array(pair.floatCount);
        pair.tryRead(copy);
        handle.pushSnapshot(copy);
        engine.onBeginFrameObservable.notifyObservers(engine);
        loop.mock.calls[0]![0]!();
        engine.onEndFrameObservable.notifyObservers(engine);
      };
      const spawn = () => {
        for (const slotId of [1, 2]) handle.applyCommand({ type: "assignMesh", slotId, actorGuid: `actor-${slotId}`, meshAssetGuid: null, meshKind: "box" });
        for (let tick = 0; tick < 3; tick++) publish();
      };
      return {
        engine, handle, spawn,
        show: (visible: boolean) => { Object.assign(rows[0]!, { visible, dirty: 2 }); publish(); publish(); },
        /** Ticks in which only the other actor changes. */
        others: () => { for (let tick = 0; tick < 3; tick++) { Object.assign(rows[1]!, { x: rows[1]!.x + 1, dirty: 2 }); publish(); } },
      };
    }

    it("turns its lights off, whatever changes on them, until it shows again", () => {
      const { handle, spawn, show, others } = hideable();
      spawn();
      const part = { meshAssetGuid: null, position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] };
      const light = (intensity: number) => handle.applyCommand({ type: "assignMesh", slotId: 1, actorGuid: "actor-1", meshAssetGuid: null, meshKind: "box", parts: [
        { ...part, componentId: "torch", meshKind: "box" },
        { ...part, componentId: "flame", meshKind: "light:point", light: { color: [1, 1, 1], intensity, enabled: true, range: 1000 } },
      ] });
      const panel = (width: number) => handle.applyCommand({ type: "setAreaLights", slotId: 1,
        lights: areaRectLightBindings([{ id: "panel", classId: "AreaRectLightComponent", properties: { width } }]) });
      light(5);
      panel(100);
      others();
      const lights = () => ["authoredLight:1", "playAreaLight:1:panel"].map((name) => handle.scene.getLightByName(name)!);
      const lit = () => lights().map((entry) => entry.isEnabled());
      expect(lit()).toEqual([true, true]);
      show(false);
      expect(lit()).toEqual([false, false]);
      light(8);
      panel(200);
      others();
      expect(lit()).toEqual([false, false]);
      show(true);
      expect(lit()).toEqual([true, true]);
      expect(lights()[0]!.intensity).toBe(8);
    });

    it("shows none of the decals and fog volumes it gains before it shows again", () => {
      const { handle, spawn, show, others } = hideable();
      spawn();
      show(false);
      others();
      handle.applyCommand({ type: "setDecals", slotId: 1, actorId: "actor-1", decals: decalBindings([{ id: "mark", classId: "DecalComponent", properties: { materialGuid: "mark" } }]) });
      handle.applyCommand({ type: "setFogVolumes", slotId: 1, actorId: "actor-1", volumes: fogVolumeBindings([{ id: "fog", classId: "FogVolumeComponent", properties: {} }]) });
      others();
      const shown = () => [decalPass.sceneDecalHost(handle.scene).owners.get("actor-1")!.visible, hasFogVolumes(handle.scene, "actor-1")];
      expect(shown()).toEqual([false, false]);
      show(true);
      expect(shown()).toEqual([true, true]);
    });

    it.each(["world", "screen"] as const)("hides its Layer Component in %s Space", (space) => {
      const { engine, handle, spawn, show } = hideable();
      // Every view draws, as on a GPU; a null engine has no context to build a target's mip chain in.
      const spies = [
        vi.spyOn(SceneRenderCoordinator.prototype, "render").mockReturnValue({ path: "frameGraph", rendered: true, readyForPresentation: true }),
        vi.spyOn(engine as unknown as { generateMipmaps: (texture: unknown) => void }, "generateMipmaps").mockImplementation(() => {}),
      ];
      handles.push({ dispose: () => { for (const spy of spies) spy.mockRestore(); } });
      const shows = vi.spyOn(SceneLayerCompositor.prototype, "beforeWorld");
      handles.push({ dispose: () => shows.mockRestore() });
      const { layerActorClassId: _class, layerAssetGuid: _asset, ...display } = parseLayerComponentProperties({ space, drawSize: [300, 100] });
      void _class; void _asset;
      handle.applyCommand({ type: "sceneLayerCreate", layerId: "sign", assetGuid: "sign", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(300, 100),
        host: { ...display, componentId: "screen", ownerActorGuid: "actor-1", ownerSlotId: 1, visible: true } });
      spawn();
      handle.applyCommand({ type: "assignMesh", slotId: 1, actorGuid: "actor-1", meshAssetGuid: null, meshKind: "layercomponent", primaryComponentId: "screen" });
      const compositor = () => shows.mock.contexts.at(-1) as SceneLayerCompositor;
      const shown = () => space === "world"
        ? handle.scene.getMeshByName("layerComponentQuad:sign")!.isEnabled()
        : compositor().sortedLayers().some((layer) => layer.layerId === "sign");
      show(true);
      expect(shown()).toBe(true);
      show(false);
      expect(shown()).toBe(false);
      show(true);
      expect(shown()).toBe(true);
    });
  });

  it("keeps Shading Mode 2D surfaces lit when the hosts apply the Scene's environment after a load that may spawn a 2D Light", () => {
    const lit = (spawnableLights: Map<string, { kind: string; properties: object }>) => {
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: sharedEngine(), playMode: true, spawnableLights });
      handles.push(handle);
      // No placed 2D Light: only a Class the game may spawn carries one. Hosts load, then apply the environment.
      const document = createDefaultScene("2d");
      handle.loadScene(document);
      const atLoad = scene2DLighting(handle.scene);
      handle.applySceneEnvironment(document);
      return [atLoad, scene2DLighting(handle.scene)];
    };
    expect(lit(new Map([["Torch|flame", { kind: "2d", properties: {} }]]))).toEqual([true, true]);
    expect(lit(new Map([["Lamp|bulb", { kind: "point", properties: {} }]]))).toEqual([false, false]);
  });

  it("answers which meshes belong to actors that never move, with or without a Reflection Probe in the Scene", () => {
    const { handle } = playHandle(sharedEngine());
    const mesh = (id: string) => ({ id, classId: "MeshComponent", properties: {} });
    // A plain actor of still components never moves; a body that is not static can.
    handle.applySceneEnvironment({
      ...createDefaultScene(),
      actors: [
        createActor("wall", "Wall", { components: [mesh("wall-mesh")] }),
        createActor("crate", "Crate", { components: [mesh("crate-mesh"), { id: "crate-body", classId: "RigidBodyComponent", properties: { motionType: "dynamic" } }] }),
      ],
    });
    for (const [slotId, actorGuid] of [[4, "wall"], [5, "crate"], [6, "spawned"]] as const) {
      handle.applyCommand({ type: "spawn", slotId, actorGuid, classId: "Actor" });
      handle.applyCommand({ type: "assignMesh", slotId, actorGuid, meshAssetGuid: null, meshKind: "box" });
    }
    const isStatic = (slotId: number) => isSceneStaticMesh(handle.scene, handle.scene.getMeshByName(`actor-${slotId}`)!);
    // A Mirror that draws only the actors that move leaves the wall to its probe or the sky; an actor the authored
    // Scene does not name (a spawned one) may move.
    expect([isStatic(4), isStatic(5), isStatic(6)]).toEqual([true, false, false]);
    expect(findSceneReflectionProbes(handle.scene)).toBeUndefined();
    // Later frames: a still frame answers alike, and an actor spawned since is placed by its slot in the next frame.
    handle.scene.incrementRenderId();
    expect([isStatic(4), isStatic(5), isStatic(6)]).toEqual([true, false, false]);
    handle.applyCommand({ type: "spawn", slotId: 7, actorGuid: "wall", classId: "Actor" });
    handle.applyCommand({ type: "assignMesh", slotId: 7, actorGuid: "wall", meshAssetGuid: null, meshKind: "box" });
    handle.scene.incrementRenderId();
    expect([isStatic(4), isStatic(7)]).toEqual([true, true]);
  });

  /** Play with two static actors: a door in slot 4 and a wall in slot 5. */
  const doorAndWall = (wall: Pick<ActorSlot, "position" | "rotation" | "scale"> = { position: { x: 200, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }) => {
    const engine = sharedEngine(), { handle } = playHandle(engine);
    const scene = () => handle.applySceneEnvironment({ ...createDefaultScene(), actors: ["door", "wall"].map((id) =>
      createActor(id, id, { classId: "MeshActor", components: [{ id: `${id}-mesh`, classId: "MeshComponent", properties: {} }] })) });
    scene();
    for (const [slotId, actorGuid] of [[4, "door"], [5, "wall"]] as const) {
      handle.applyCommand({ type: "spawn", slotId, actorGuid, classId: "MeshActor" });
      handle.applyCommand({ type: "assignMesh", slotId, actorGuid, meshAssetGuid: null, meshKind: "box" });
    }
    let frameId = 0;
    /** Shows a frame with the door at `x`. */
    const show = (x: number) => {
      const snapshot = new Float32Array(snapshotFloatCount(8));
      frameId += 1;
      writeSnapshotHeader(snapshot, { frameId, tickIndex: frameId, actorCount: 2, scriptMs: 0, physicsMs: 0 });
      writeActorSlot(snapshot, 0, { slotId: 4, flags: SNAPSHOT_FLAG_VISIBLE, position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
      writeActorSlot(snapshot, 1, { slotId: 5, flags: SNAPSHOT_FLAG_VISIBLE, ...wall });
      handle.pushSnapshot(snapshot);
      engine._renderFrame();
      handle.scene.incrementRenderId();
    };
    /** Whether a Mirror leaves the door and the wall out of it, asked after a frame with the door at each `x` in turn. */
    const still = (...doorAt: number[]) => doorAt.map((x) => {
      show(x);
      return [4, 5].map((slotId) => isSceneStaticMesh(handle.scene, handle.scene.getMeshByName(`actor-${slotId}`)!));
    });
    return { show, still, scene };
  };

  it("draws a static actor live in a Moving Actors Mirror from when a script moved it", () => {
    const { still } = doorAndWall();
    expect(still(0, 0)).toEqual([[true, true], [true, true]]);
    // It moves, and stays an actor that moves once it stands again.
    expect(still(80, 80, 0)).toEqual([[false, true], [false, true], [false, true]]);
  });

  it("draws a static actor that a script moved before the Moving Actors Mirror was first looked at", () => {
    const { show, still } = doorAndWall();
    // No Mirror asks while the door opens: the first one that does finds it open and at rest.
    show(0);
    show(80);
    expect(still(80)).toEqual([[false, true]]);
  });

  it.each([["near the world's origin", 0], ["20 km from it", 2_000_000]])("leaves a static actor that stands where no 32-bit number falls out of a Moving Actors Mirror, %s", (_where, far) => {
    const turn = Math.PI / 7;
    const { still } = doorAndWall({ position: { x: far + 12.3, y: 0.1, z: -far - 7.7 }, rotation: { x: 0, y: Math.sin(turn), z: 0, w: Math.cos(turn) }, scale: { x: 1.1, y: 0.7, z: 1 / 3 } });
    expect(still(12.3, 12.3, 12.3)).toEqual([[true, true], [true, true], [true, true]]);
    // A tenth of a millimetre is a move.
    expect(still(12.31)).toEqual([[false, true]]);
  });

  it("asks anew which actors are static when the Scene changes", () => {
    const { show, still, scene } = doorAndWall();
    show(0);
    show(80);
    scene();
    expect(still(80, 0)).toEqual([[true, true], [false, true]]);
  });

  it("forgets a despawned actor's reflection probes before another actor reuses its slot", () => {
    const { handle } = playHandle(sharedEngine());
    const probes = reflectionProbeBindings([{ id: "probe", classId: REFLECTION_PROBE_CLASS_ID, properties: {} }]);
    const probeActors = () => findSceneReflectionProbes(handle.scene)?.diagnostics().map((probe) => probe.actorId) ?? [];
    handle.applyCommand({ type: "setReflectionProbes", slotId: 7, actorId: "lamp", probes });
    handle.applyCommand({ type: "assignMesh", slotId: 7, actorGuid: "lamp", meshAssetGuid: null, meshKind: null });
    expect(probeActors()).toEqual(["lamp"]);
    handle.applyCommand({ type: "despawn", slotId: 7, actorGuid: "lamp" });
    expect(probeActors()).toEqual([]);
    // The runtime sends no empty probe list for a new actor without probes.
    handle.applyCommand({ type: "assignMesh", slotId: 7, actorGuid: "crate", meshAssetGuid: null, meshKind: null });
    expect(probeActors()).toEqual([]);
  });

  it("waits for shared fog rendering preparation without letting one canceled stream fail its sibling", async () => {
    const { handle } = playHandle(sharedEngine());
    const volumes = fogVolumeBindings([{ id: "fog", classId: "FogVolumeComponent", properties: {} }]);
    for (const [slotId, actorGuid] of [[4, "left"], [5, "right"]] as const) {
      handle.applyCommand({ type: "sceneStreamLoading", actorGuid, streamLoadId: 1 });
      handle.applyCommand({ type: "spawn", slotId, actorGuid: `${actorGuid}-fog`, classId: "Actor",
        sceneStreamActorGuid: actorGuid, streamLoadId: 1 });
      handle.applyCommand({ type: "assignMesh", slotId, actorGuid: `${actorGuid}-fog`, meshAssetGuid: null, meshKind: null });
      handle.applyCommand({ type: "setFogVolumes", slotId, actorId: `${actorGuid}-fog`, volumes });
    }
    expect(hasFogVolumes(handle.scene)).toBe(false);
    expect(sceneRenderingSettings(handle.scene).effectsPlan).toBeNull();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let reached!: () => void;
    const bothWaiting = new Promise<void>((resolve) => { reached = resolve; });
    const prepare = SceneRenderCoordinator.prototype.prepare;
    let shared: ReturnType<typeof prepare> | undefined;
    let waiters = 0;
    // Hold the renderer-owned asynchronous boundary, then use the real graph.
    // Its first caller must not lend a per-stream cancellation to shared work.
    const preparing = vi.spyOn(SceneRenderCoordinator.prototype, "prepare").mockImplementation(function (this: SceneRenderCoordinator, assertCurrent = () => {}) {
      shared ??= gate.then(() => prepare.call(this, assertCurrent));
      if (++waiters === 2) reached();
      return shared.then((result) => { assertCurrent(); return result; });
    });
    const leftAbort = new AbortController();
    const left = handle.prepareSceneStream([4], leftAbort.signal, undefined, { actorGuid: "left", streamLoadId: 1 });
    const leftRejected = expect(left).rejects.toThrow("cancel left");
    let rightReady = false;
    const right = handle.prepareSceneStream([5], new AbortController().signal, undefined, { actorGuid: "right", streamLoadId: 1 })
      .then(() => { rightReady = true; });
    try {
      await bothWaiting;
      expect(rightReady).toBe(false);
      leftAbort.abort(new Error("cancel left"));
      handle.applyCommand({ type: "sceneStreamRemoved", actorGuid: "left", streamLoadId: 1 });
      handle.applyCommand({ type: "despawn", slotId: 4, actorGuid: "left-fog" });
      await leftRejected;
      expect(hasFogVolumes(handle.scene, "left-fog")).toBe(false);
      expect(hasFogVolumes(handle.scene, "right-fog")).toBe(true);
      expect(rightReady).toBe(false);
      release();
      await right;
      expect(rightReady).toBe(true);
      handle.applyCommand({ type: "sceneStreamRemoved", actorGuid: "right", streamLoadId: 1 });
      handle.applyCommand({ type: "despawn", slotId: 5, actorGuid: "right-fog" });
      expect(hasFogVolumes(handle.scene)).toBe(false);
      expect(sceneRenderingSettings(handle.scene).effectsPlan).toBeNull();
    } finally {
      leftAbort.abort(new Error("cancel left"));
      release();
      preparing.mockRestore();
      await Promise.allSettled([left, leftRejected, right]);
    }
  });

  it("streams a Scene in while its actors get another Model, and without the ones destroyed meanwhile", async () => {
    const { handle } = playHandle(sharedEngine());
    handle.setMeshAssets({ modelBytes: new Map([["hero", encodeTriangleGlb()], ["ball", encodeUvSphereGlb()]]) });
    const stream = { actorGuid: "stream", streamLoadId: 1 };
    handle.applyCommand({ type: "sceneStreamLoading", ...stream });
    const assign = (slotId: number, meshAssetGuid: string) =>
      handle.applyCommand({ type: "assignMesh", slotId, actorGuid: `actor ${slotId}`, meshAssetGuid, meshKind: null });
    for (const slotId of [4, 5, 6]) {
      handle.applyCommand({ type: "spawn", slotId, actorGuid: `actor ${slotId}`, classId: "Actor", sceneStreamActorGuid: "stream", streamLoadId: 1 });
      assign(slotId, "hero");
    }
    // Once the first Model has loaded.
    const change = vi.fn().mockImplementationOnce(() => {
      assign(4, "ball");
      handle.applyCommand({ type: "despawn", slotId: 5, actorGuid: "actor 5" });
      // Another Scene, still loading, has the destroyed actor's slot by now.
      handle.applyCommand({ type: "sceneStreamLoading", actorGuid: "other stream", streamLoadId: 2 });
      handle.applyCommand({ type: "spawn", slotId: 5, actorGuid: "other", classId: "Actor", sceneStreamActorGuid: "other stream", streamLoadId: 2 });
      handle.applyCommand({ type: "assignMesh", slotId: 5, actorGuid: "other", meshAssetGuid: "ball", meshKind: null });
    });
    await handle.prepareSceneStream([4, 5, 6], new AbortController().signal, change, stream);
    const root = (slotId: number) => handle.scene.getMeshByName(`actor-${slotId}`)!;
    const shown = () => [4, 5, 6].map((slotId) => root(slotId).isEnabled());
    // Its actors show from their first tick, not while their Begin Play is still to come.
    expect(shown()).toEqual([false, false, false]);
    handle.applyCommand({ type: "sceneStreamBegan", ...stream });
    expect(shown()).toEqual([true, false, true]);
    // The sphere, not the triangle.
    expect(visualMeshes(root(4)).map((mesh) => mesh.getTotalVertices() > 3)).toEqual([true]);
  });

  it("admits streamed capture producers only when ready and restores the loaded sibling on unload", async () => {
    const engine = sharedEngine();
    const allocate = engine.createRenderTargetTexture.bind(engine);
    vi.spyOn(engine, "createRenderTargetTexture").mockImplementation((size, options) => {
      const target = allocate(size, options);
      target.texture!.format = Constants.TEXTUREFORMAT_RGBA;
      return target;
    });
    const { handle } = playHandle(engine);
    handle.setMeshAssets({ renderTargets: new Map([["target", { mode: "SceneColor", width: 16, height: 8 }]]) });
    const settings = { ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: "target" };
    handle.applyCommand({ type: "sceneStreamLoading", actorGuid: "stream", streamLoadId: 1 });
    for (const [slotId, actorGuid] of [[4, "pending"], [5, "loaded"]] as const) {
      handle.applyCommand({ type: "spawn", slotId, actorGuid, classId: "RenderTargetCapture",
        ...(slotId === 4 ? { sceneStreamActorGuid: "stream", streamLoadId: 1 } : {}) });
      handle.applyCommand({ type: "assignMesh", slotId, actorGuid, meshAssetGuid: null, meshKind: "renderTargetCapture" });
      handle.applyCommand({ type: "configureRenderTargetCapture", slotId, actorGuid, settings });
    }
    const captures = sceneRenderTargetCaptures(handle.scene);
    const owners: string[] = [];
    const ready = vi.spyOn(RenderTargetTexture.prototype, "isReadyForRendering").mockReturnValue(true);
    const draw = vi.spyOn(RenderTargetTexture.prototype, "render").mockImplementation(function (this: RenderTargetTexture) {
      owners.push(this.activeCamera!.name);
    });
    // The pass that stores a colour capture's image compiles in a browser: here it is ready.
    const stored = [vi.spyOn(DisplayConversion.prototype, "ready").mockReturnValue(true), vi.spyOn(DisplayConversion.prototype, "draw").mockImplementation(() => {})];
    try {
      captures.render();
      expect(owners).toEqual(["renderTargetCapture:loaded"]);
      await handle.prepareSceneStream([4], new AbortController().signal, undefined, { actorGuid: "stream", streamLoadId: 1 });
      captures.render();
      expect(owners.at(-1)).toBe("renderTargetCapture:pending");
      handle.applyCommand({ type: "sceneStreamRemoved", actorGuid: "stream", streamLoadId: 1 });
      handle.applyCommand({ type: "despawn", slotId: 4, actorGuid: "pending" });
      captures.render();
      expect(owners.at(-1)).toBe("renderTargetCapture:loaded");
    } finally { ready.mockRestore(); draw.mockRestore(); for (const spy of stored) spy.mockRestore(); }
  });

  it.each([["Play", true, 1], ["the editor viewport", false, 0]] as const)("holds a capture to its Update Rate in %s only", (_view, play, skipped) => {
    const engine = sharedEngine();
    const allocate = engine.createRenderTargetTexture.bind(engine);
    vi.spyOn(engine, "createRenderTargetTexture").mockImplementation((size, options) => {
      const target = allocate(size, options);
      target.texture!.format = Constants.TEXTUREFORMAT_RGBA;
      return target;
    });
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement,
      play ? { sharedEngine: engine, playMode: true } : { sharedEngine: engine, editor: true });
    handles.push(handle);
    const captures = sceneRenderTargetCaptures(handle.scene);
    captures.setAssets(new Map([["target", { mode: "SceneColor", width: 16, height: 8 }]]));
    const lens = MeshBuilder.CreateBox("lens", { size: 0.1 }, handle.scene);
    captures.configure("lens", { ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: "target", updateRate: "every2ndFrame" }, () => lens);
    const spies = [vi.spyOn(RenderTargetTexture.prototype, "isReadyForRendering").mockReturnValue(true),
      vi.spyOn(RenderTargetTexture.prototype, "render").mockImplementation(() => {}),
      vi.spyOn(DisplayConversion.prototype, "ready").mockReturnValue(true), vi.spyOn(DisplayConversion.prototype, "draw").mockImplementation(() => {})];
    try {
      // Frames 1 to 4: the first image, then the capture's phase falls on the even frames.
      const counter = handle.scene as unknown as { _frameId: number };
      counter._frameId = 0;
      for (let i = 0; i < 4; i++) {
        counter._frameId += 1;
        captures.render();
      }
      expect(captures.diagnostics()[0]).toMatchObject({ draws: 4 - skipped, rateSkips: skipped });
    } finally { for (const spy of spies) spy.mockRestore(); }
  });

  it("refreshes spawned area lights when prepared assets arrive or disappear without another actor command", async () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    const lights = areaRectLightBindings([{ id: "emitter", classId: "AreaRectLightComponent", properties: { textureGuid: "texture" } }]);
    handle.applyCommand({ type: "setAreaLights", slotId: 4, lights });
    const light = handle.scene.getLightByName("playAreaLight:4:emitter")!;
    expect(light.isEnabled()).toBe(false);
    const pixels = await decodeAreaEmission(await encodeAreaEmission(new Uint8Array(AREA_EMISSION_EDGE ** 2 * 4).fill(170), "a".repeat(64)));
    const areaEmissions = new Map([["texture", pixels]]);
    handle.setMeshAssets({ areaEmissions });
    expect(light.isEnabled()).toBe(true);
    expect(light.metadata.areaLight.error).toBeNull();
    const uploaded = [...engine.getLoadedTexturesCache()];
    handle.setMeshAssets({ areaEmissions });
    expect(engine.getLoadedTexturesCache()).toEqual(uploaded);
    handle.setMeshAssets({ areaEmissions: new Map() });
    expect(light.isEnabled()).toBe(false);
    expect(light.metadata.areaLight.error).toContain("Prepare Emission");
    handle.setMeshAssets({ areaEmissions });
    expect(handle.scene.getLightByName(light.name)).toBe(light);
    expect(light.isEnabled()).toBe(true);
    handle.applyCommand({ type: "setAreaLights", slotId: 4, lights: [] });
    expect(handle.scene.getLightByName(light.name)).toBeNull();
  });

  it("hydrates outline commands before meshes arrive and retains actor styles across visual replacement until despawn", async () => {
    const attach = SceneRenderCoordinator.prototype.attachSharedOutline;
    let view: SharedOutlineView | undefined;
    const observing = vi.spyOn(SceneRenderCoordinator.prototype, "attachSharedOutline").mockImplementation(function (this: SceneRenderCoordinator, value: SharedOutlineView) {
      view = value; return attach.call(this, value);
    });
    try {
      const { handle } = playHandle(sharedEngine());
      const outlines = outlineBindings("hero", [{ id: "ink", classId: "OutlineComponent", properties: { color: [1, 0, 0], width: 3 } }]);
      handle.applyCommand({ type: "setActorOutlines", slotId: 4, actorId: "hero", outlines });
      expect(view!.active).toBe(false);
      const assign = { type: "assignMesh" as const, slotId: 4, actorGuid: "hero", meshAssetGuid: null, meshKind: "box" };
      handle.applyCommand(assign);
      const previous = view!.contributions.get("component:hero:ink")!.targets[0]!.meshes[0]!;
      handle.applyCommand({ ...assign, meshKind: "sphere" });
      let replacement = view!.contributions.get("component:hero:ink")!;
      expect(previous.isDisposed()).toBe(true);
      expect(replacement.targets[0]!.meshes[0]).not.toBe(previous);
      expect(replacement).toMatchObject({ color: [1, 0, 0], width: 3 });
      expect(view!.contributions.has("selection")).toBe(false);
      handle.setMeshAssets({ modelBytes: new Map([
        ["model-a", encodeTriangleGlb()], ["model-b", encodeTriangleGlb()],
      ]) });
      for (const assetGuid of ["model-a", "model-b"]) {
        const predecessor = replacement.targets[0]!.meshes[0]!;
        handle.applyCommand({ ...assign, meshAssetGuid: assetGuid });
        await handle.whenEditorModelsReady();
        replacement = view!.contributions.get("component:hero:ink")!;
        expect(predecessor.isDisposed()).toBe(true);
        expect(replacement.targets[0]!.meshes).toHaveLength(1);
        expect(replacement.targets[0]!.meshes[0]!.getTotalVertices()).toBe(3);
        expect(replacement).toMatchObject({ color: [1, 0, 0], width: 3 });
      }
      const predecessor = replacement.targets[0]!.meshes[0]!;
      handle.applyCommand({ ...assign, parts: ["model-a", "model-b"].map((guid, index): NonNullable<snapshotApply.AssignMeshCommand["parts"]>[number] => ({
        componentId: `part-${index}`, parentId: null, meshKind: "box", meshAssetGuid: guid,
        position: [index * 2, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
      })) });
      await handle.whenEditorModelsReady();
      replacement = view!.contributions.get("component:hero:ink")!;
      expect(predecessor.isDisposed()).toBe(true);
      expect(replacement.targets[0]!.meshes.map((mesh) => mesh.getTotalVertices())).toEqual([3, 3]);
      expect(replacement).toMatchObject({ color: [1, 0, 0], width: 3 });
      handle.applyCommand({ type: "setActorOutlines", slotId: 5, actorId: "child", outlines: outlineBindings("child", [{ id: "ink", classId: "OutlineComponent", properties: {} }]) });
      handle.applyCommand({ ...assign, slotId: 5, actorGuid: "child" });
      const child = view!.contributions.get("component:child:ink")!.targets[0]!.meshes[0]!;
      child.parent = replacement.targets[0]!.meshes[0]!;
      handle.applyCommand({ type: "setActorOutlines", slotId: 4, actorId: "hero", outlines });
      expect(view!.contributions.get("component:hero:ink")!.targets[0]!.meshes).not.toContain(child);
      child.parent = null;
      handle.applyCommand({ type: "despawn", slotId: 4, actorGuid: "hero" });
      expect(view!.contributions.has("component:child:ink")).toBe(true);
      handle.applyCommand({ type: "despawn", slotId: 5, actorGuid: "child" });
      expect(view!.active).toBe(false);
    } finally { observing.mockRestore(); }
  });

  it("publishes the outlines a snapshot changes once, not once per actor", () => {
    const attach = SceneRenderCoordinator.prototype.attachSharedOutline;
    let view: SharedOutlineView | undefined;
    const observing = vi.spyOn(SceneRenderCoordinator.prototype, "attachSharedOutline").mockImplementation(function (this: SceneRenderCoordinator, value: SharedOutlineView) {
      if (value.key === "authored-world") view = value;
      return attach.call(this, value);
    });
    try {
      const engine = sharedEngine();
      const { handle } = playHandle(engine);
      const pose = (slots: readonly number[], frameId: number) => {
        const snapshot = new Float32Array(snapshotFloatCount(8));
        writeSnapshotHeader(snapshot, { frameId, tickIndex: frameId, actorCount: slots.length, scriptMs: 0, physicsMs: 0 });
        slots.forEach((slotId, index) => writeActorSlot(snapshot, index, { slotId, position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE }));
        handle.pushSnapshot(snapshot);
        engine.beginFrame(); renderViews(engine); engine.endFrame();
      };
      for (const slotId of [1, 2, 3]) {
        const actorGuid = `hero-${slotId}`;
        handle.applyCommand({ type: "spawn", slotId, actorGuid, classId: "Actor" });
        handle.applyCommand({ type: "setActorOutlines", slotId, actorId: actorGuid,
          outlines: outlineBindings(actorGuid, [{ id: "ink", classId: "OutlineComponent", properties: {} }]) });
        handle.applyCommand({ type: "assignMesh", slotId, actorGuid, meshAssetGuid: null, meshKind: "box" });
      }
      pose([1, 2, 3], 1);
      expect(view!.contributions.size).toBe(3);
      const revision = view!.revision;
      // A snapshot without them retires all three: one publish, where one per actor would take three.
      pose([], 2);
      expect(view!.active).toBe(false);
      expect(view!.revision).toBe(revision + 1);
    } finally { observing.mockRestore(); }
  });

  it("applies render scale to a locked Play framebuffer without replacing its authored size", () => {
    const engine = sharedEngine();
    // NullEngine hardcodes a scaling level of one; supply the browser boundary.
    let hardwareScaling = 1;
    vi.spyOn(engine, "getHardwareScalingLevel").mockImplementation(() => hardwareScaling);
    vi.spyOn(engine, "setHardwareScalingLevel").mockImplementation((level) => { hardwareScaling = level; });
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, { sharedEngine: engine, playMode: true });
    handles.push(handle);
    handle.setSize(800, 450);
    const size = vi.spyOn(engine, "setSize");
    const view = engine.views!.find((entry) => entry.target === canvas)!;
    handle.scaling.configureQuality({ scale: 0.5 });
    view.customResize!(canvas);
    expect(size).toHaveBeenLastCalledWith(400, 225);
    expect([canvas.width, canvas.height]).toEqual([256, 256]);
    handle.scaling.configureQuality({ scale: 1 });
    view.customResize!(canvas);
    expect(size).toHaveBeenLastCalledWith(800, 450);
    expect([canvas.width, canvas.height]).toEqual([256, 256]);
  });

  it("sizes the shared Play framebuffer from the overlay canvas instead of engine.resize", () => {
    const engine = sharedEngine();
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    Object.assign(canvas, {
      clientWidth: 800,
      clientHeight: 450,
      width: 300,
      height: 150,
    });
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      playMode: true,
    });
    handles.push(handle);
    const resize = vi.spyOn(engine, "resize");
    const setSize = vi.spyOn(engine, "setSize");
    handle.resize();
    expect(resize).not.toHaveBeenCalled();
    expect(setSize).toHaveBeenCalledWith(800, 450);
    expect(canvas.width).toBe(300);
    expect(canvas.height).toBe(150);
  });

  it("keeps Play's backbuffer at device pixels while Scene Layers show and scales only the world inside its graph", () => {
    const engine = sharedEngine();
    let hardwareScaling = 1;
    vi.spyOn(engine, "getHardwareScalingLevel").mockImplementation(() => hardwareScaling);
    vi.spyOn(engine, "setHardwareScalingLevel").mockImplementation((level) => { hardwareScaling = level; });
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    Object.assign(canvas, { clientWidth: 400, clientHeight: 300, ownerDocument: { defaultView: { devicePixelRatio: 2 } } });
    // NullEngine reports its constructor size; model the backbuffer setSize writes.
    let width = 256, height = 256;
    vi.spyOn(engine, "getRenderWidth").mockImplementation(() => width);
    vi.spyOn(engine, "getRenderHeight").mockImplementation(() => height);
    const setSize = vi.spyOn(engine, "setSize").mockImplementation((nextWidth, nextHeight) => {
      const changed = nextWidth !== width || nextHeight !== height;
      width = nextWidth; height = nextHeight;
      return changed;
    });
    const handle = createEngine(canvas, { sharedEngine: engine, playMode: true });
    handles.push(handle);
    const world = () => { const { width, height } = handle.renderDiagnostics(); return [width, height]; };
    handle.setLocalQualityOverrides({ resolution: { scale: 0.5 } });
    handle.resize();
    // No layer: the backbuffer is the world's size, as in the editor.
    expect(setSize).toHaveBeenLastCalledWith(200, 150);
    expect(hardwareScaling).toBe(2);
    expect(sceneOutputScale(handle.scene)).toBe(1);
    expect(world()).toEqual([200, 150]);
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    handle.resize();
    expect(setSize).toHaveBeenLastCalledWith(800, 600);
    expect(hardwareScaling).toBe(0.5);
    expect(world()).toEqual([200, 150]);
    // A level change scales the world alone.
    handle.scaling.configureQuality({ scale: 0.4 });
    expect(world()).toEqual([160, 120]);
    expect(hardwareScaling).toBe(0.5);
    handle.resize();
    expect(setSize).toHaveBeenLastCalledWith(800, 600);
    expect(handle.renderDiagnostics().scalingLevel).toBe(2.5);
    handle.applyCommand({ type: "sceneLayerRemove", layerId: "hud" });
    handle.resize();
    expect(setSize).toHaveBeenLastCalledWith(160, 120);
    expect(hardwareScaling).toBe(2.5);
    expect(sceneOutputScale(handle.scene)).toBe(1);
  });

  it("keeps Play's backbuffer at device pixels while its world draws as Pixel Art, and the world's scale as what the plain view draws", () => {
    const engine = sharedEngine();
    let hardwareScaling = 1;
    vi.spyOn(engine, "getHardwareScalingLevel").mockImplementation(() => hardwareScaling);
    vi.spyOn(engine, "setHardwareScalingLevel").mockImplementation((level) => { hardwareScaling = level; });
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    Object.assign(canvas, { clientWidth: 400, clientHeight: 300, ownerDocument: { defaultView: { devicePixelRatio: 2 } } });
    let width = 256, height = 256;
    vi.spyOn(engine, "getRenderWidth").mockImplementation(() => width);
    vi.spyOn(engine, "getRenderHeight").mockImplementation(() => height);
    const setSize = vi.spyOn(engine, "setSize").mockImplementation((nextWidth, nextHeight) => {
      const changed = nextWidth !== width || nextHeight !== height;
      width = nextWidth; height = nextHeight;
      return changed;
    });
    const render = (enabled: boolean) => normalizeRenderSettings({ pixelArt: normalizePixelArtSettings({ enabled, height: 100 }) });
    const loop = vi.spyOn(engine, "runRenderLoop");
    const handle = createEngine(canvas, { sharedEngine: engine, playMode: true, renderSettings: render(true) });
    handles.push(handle);
    handle.setLocalQualityOverrides({ resolution: { scale: 0.5 } });
    handle.resize();
    // No Scene Layer, and still the device's pixels: a game pixel is a whole number of them.
    expect(setSize).toHaveBeenLastCalledWith(800, 600);
    expect(hardwareScaling).toBe(0.5);
    // The same view without the mode draws CSS pixels at Resolution Scale 0.5, a quarter of the backbuffer a side:
    // the picture's samples stay within that.
    expect(sceneOutputScale(handle.scene)).toBe(0.25);
    // A session that turns the mode off draws the world's size again, as any Play does.
    handle.applyCommand({ type: "setScalability", transaction: { revision: 1, settings: { render: render(false), frameCap: 60 }, overrides: { pixelArt: { enabled: false } } } });
    // Transactions apply at the next frame boundary.
    loop.mock.calls[0]![0]();
    handle.resize();
    expect(setSize).toHaveBeenLastCalledWith(200, 150);
    expect(hardwareScaling).toBe(2);
    expect(sceneOutputScale(handle.scene)).toBe(1);
  });

  it.each([
    ["smoothly", "", false], ["smoothly, and lays it out again as the mode stops", "", true],
    ["with hard pixels itself", "pixelated", false], ["with hard pixels itself, and lays it out again as the mode stops", "pixelated", true],
  ] as const)("fits a locked size drawn as Pixel Art with hard pixels, and gives its host's fitting back when the mode stops: a host that fits %s", (_name, own, again) => {
    const engine = sharedEngine();
    vi.spyOn(engine, "setSize").mockImplementation(() => true);
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    // As a browser's inline style: a plain write replaces the declaration, its importance included.
    const fit = { value: "", priority: "" };
    Object.assign(canvas.style, {
      setProperty: (_name: string, value: string, priority = "") => { fit.value = value; fit.priority = priority; },
      getPropertyValue: () => fit.value,
      getPropertyPriority: () => fit.priority,
      removeProperty: () => { fit.value = ""; fit.priority = ""; },
    });
    const host = () => { fit.value = own; fit.priority = ""; };
    const render = (enabled: boolean) => normalizeRenderSettings({
      customResolution: true, width: 640, height: 360, blackBars: true, pixelArt: normalizePixelArtSettings({ enabled, height: 90 }),
    });
    const loop = vi.spyOn(engine, "runRenderLoop");
    const handle = createEngine(canvas, { sharedEngine: engine, playMode: true, renderSettings: render(true) });
    handles.push(handle);
    // Unlocked, the view fills its box: nothing is fitted, and the host's value stands.
    host();
    handle.resize();
    expect(fit).toEqual({ value: own, priority: "" });
    // Black Bars lock the design size, which the host fits into its box.
    handle.setSize(640, 360);
    expect(fit).toEqual({ value: "pixelated", priority: "important" });
    // The host lays the canvas out again: its value is taken over at the next sync.
    host();
    handle.setSize(640, 360);
    expect(fit).toEqual({ value: "pixelated", priority: "important" });
    // The session turns the mode off: the host's own fitting is back, whether or not it wrote it again meanwhile.
    handle.applyCommand({ type: "setScalability", transaction: { revision: 1, settings: { render: render(false), frameCap: 60 }, overrides: { pixelArt: { enabled: false } } } });
    loop.mock.calls[0]![0]();
    if (again) host();
    handle.setSize(640, 360);
    expect(fit).toEqual({ value: own, priority: "" });
  });

  it("leaves the fitting of a locked size to its host while Pixel Art is left out for lack of render memory", () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "setSize").mockImplementation(() => true);
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const fit = { value: "", priority: "" };
    Object.assign(canvas.style, {
      setProperty: (_name: string, value: string, priority = "") => { fit.value = value; fit.priority = priority; },
      getPropertyValue: () => fit.value,
      getPropertyPriority: () => fit.priority,
      removeProperty: () => { fit.value = ""; fit.priority = ""; },
    });
    const handle = createEngine(canvas, { sharedEngine: engine, playMode: true, renderSettings: normalizeRenderSettings({
      customResolution: true, width: 640, height: 360, blackBars: true, pixelArt: normalizePixelArtSettings({ enabled: true, height: 90 }),
    }) });
    handles.push(handle);
    handle.setSize(640, 360);
    expect(fit).toEqual({ value: "pixelated", priority: "important" });
    // The view's graph found no room for the picture: it draws its samples smoothly enlarged, and the host's smooth
    // fitting stands, so no frame shows a smooth picture stretched hard.
    recordShortfalls(handle.scene, [{ features: ["pixelArt"], bytes: 172_800, free: 0 }]);
    handle.setSize(640, 360);
    expect(fit).toEqual({ value: "", priority: "" });
    // Room again (a lower level, a smaller window): the picture draws, fitted hard.
    recordShortfalls(handle.scene, []);
    handle.setSize(640, 360);
    expect(fit).toEqual({ value: "pixelated", priority: "important" });
  });

  it("draws the world alone at the size Black Bars show it, with and without Scene Layers, and measures everything in the design size", () => {
    const engine = sharedEngine();
    let hardwareScaling = 1, width = 256, height = 256;
    vi.spyOn(engine, "getHardwareScalingLevel").mockImplementation(() => hardwareScaling);
    vi.spyOn(engine, "setHardwareScalingLevel").mockImplementation((level) => { hardwareScaling = level; });
    vi.spyOn(engine, "getRenderWidth").mockImplementation(() => width);
    vi.spyOn(engine, "getRenderHeight").mockImplementation(() => height);
    const setSize = vi.spyOn(engine, "setSize").mockImplementation((nextWidth, nextHeight) => {
      const changed = nextWidth !== width || nextHeight !== height;
      width = nextWidth; height = nextHeight;
      return changed;
    });
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    Object.assign(canvas, { clientWidth: 693, clientHeight: 390, ownerDocument: { defaultView: { devicePixelRatio: 3 } } });
    const outputs: Array<{ outputWidth: number; outputHeight: number }> = [];
    const handle = createEngine(canvas, {
      sharedEngine: engine, playMode: true, onSceneLayerResize: (size) => outputs.push(size),
      renderSettings: normalizeRenderSettings({ customResolution: true, width: 1920, height: 1080, blackBars: true }),
    });
    handles.push(handle);
    const world = () => { const { width, height } = handle.renderDiagnostics(); return [width, height]; };
    handle.scaling.configureQuality({ scale: 0.85 });
    handle.setSize(1920, 1080, 1, 390 / 1080);
    expect(setSize).toHaveBeenLastCalledWith(576, 324);
    expect(world()).toEqual([576, 324]);
    // Picking maps the canvas onto the design size through the Engine's level.
    expect(width * hardwareScaling).toBeCloseTo(1920);
    expect(handle.renderDiagnostics().scalingLevel).toBeCloseTo(1 / 0.85);
    // Scene Layers draw at the whole design size; only the world's size is cut.
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    handle.setSize(1920, 1080, 1, 390 / 1080);
    expect(setSize).toHaveBeenLastCalledWith(1920, 1080);
    expect(hardwareScaling).toBe(1);
    expect(world()).toEqual([576, 324]);
    expect(outputs.at(-1)).toMatchObject({ outputWidth: 1920, outputHeight: 1080 });
    // Shown whole (a larger window), the design size at the Resolution Scale again.
    handle.setSize(1920, 1080);
    expect(world()).toEqual([1632, 918]);
  });

  it.each([
    // Native Resolution Scene Layers: the host passes x4 for 320 x 180 in a 1280 x 720 box.
    ["on", 4, [1280, 720], 0.25, true],
    // Off (the host passes no scale): exactly as before, the backbuffer and the world are the locked size.
    ["off", undefined, [320, 180], 1, false],
  ] as const)("locks Play's pixelated output with Scene Layers at device pixels only with Native Resolution Scene Layers %s", (_name, scale, backbuffer, outputScale, nearest) => {
    const engine = sharedEngine();
    let hardwareScaling = 1;
    vi.spyOn(engine, "getHardwareScalingLevel").mockImplementation(() => hardwareScaling);
    vi.spyOn(engine, "setHardwareScalingLevel").mockImplementation((level) => { hardwareScaling = level; });
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    Object.assign(canvas, { clientWidth: 1280, clientHeight: 720, ownerDocument: { defaultView: { devicePixelRatio: 1 } } });
    let width = 256, height = 256;
    vi.spyOn(engine, "getRenderWidth").mockImplementation(() => width);
    vi.spyOn(engine, "getRenderHeight").mockImplementation(() => height);
    const setSize = vi.spyOn(engine, "setSize").mockImplementation((nextWidth, nextHeight) => {
      const changed = nextWidth !== width || nextHeight !== height;
      width = nextWidth; height = nextHeight;
      return changed;
    });
    const handle = createEngine(canvas, {
      sharedEngine: engine, playMode: true,
      renderSettings: normalizeRenderSettings({ customResolution: true, width: 320, height: 180, blackBars: true, upscaling: "pixelated", nativeResolutionSceneLayers: scale !== undefined }),
    });
    handles.push(handle);
    const world = () => { const { width, height } = handle.renderDiagnostics(); return [width, height]; };
    handle.setSize(320, 180, scale);
    // No layer: nothing needs device pixels, so the backbuffer is the locked size either way.
    expect(setSize).toHaveBeenLastCalledWith(320, 180);
    expect(sceneOutputScale(handle.scene)).toBe(1);
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud-asset", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    // Its bitmap 2D Text rasterises at the locked multiple from its first build, before it composites; off, as before.
    const layerScene = handle.sceneLayerScenes().find((layer) => layer.layerId === "hud")!.scene;
    expect(bitmapGlyphRasterScale(layerScene)).toBe(scale ?? bitmapGlyphRasterScale());
    // Enlarged with the world's pixels, it keeps its edges hard.
    expect(overlayHardCutouts(layerScene)).toBe(scale === undefined);
    handle.setSize(320, 180, scale);
    expect(setSize).toHaveBeenLastCalledWith(...backbuffer);
    expect(hardwareScaling).toBe(1);
    // The world keeps the locked size exactly, enlarged nearest-neighbour only with the setting.
    expect(sceneOutputScale(handle.scene)).toBe(outputScale);
    expect(world()).toEqual([320, 180]);
    expect(sceneOutputNearest(handle.scene)).toBe(nearest);
    // Its last layer gone, the backbuffer is the locked size again.
    handle.applyCommand({ type: "sceneLayerRemove", layerId: "hud" });
    handle.setSize(320, 180, scale);
    expect(setSize).toHaveBeenLastCalledWith(320, 180);
    expect(sceneOutputScale(handle.scene)).toBe(1);
    expect(sceneOutputNearest(handle.scene)).toBe(false);
  });

  it("draws a Scene Layer's editor view at device pixels and full quality whatever the tier and the Engine's scaling", () => {
    const engine = sharedEngine();
    Object.assign(engine.getCaps(), { maxAnisotropy: 16 });
    // Another editor view left the Engine-wide level at half resolution.
    let hardwareScaling = 2;
    vi.spyOn(engine, "getHardwareScalingLevel").mockImplementation(() => hardwareScaling);
    vi.spyOn(engine, "setHardwareScalingLevel").mockImplementation((level) => { hardwareScaling = level; });
    const setSize = vi.spyOn(engine, "setSize");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    Object.assign(canvas, { clientWidth: 400, clientHeight: 300, ownerDocument: { defaultView: { devicePixelRatio: 2 } } });
    const handle = createEngine(canvas, { sharedEngine: engine, editor: true, fullQuality: true });
    handles.push(handle);
    handle.setLocalQualityOverrides({ resolution: { scale: 0.5 }, textures: { anisotropy: 2 }, geometry: { autoLod: true } });
    handle.resize();
    expect(setSize).toHaveBeenLastCalledWith(800, 600);
    expect(hardwareScaling).toBe(2);
    expect(engine.views!.find((view) => view.target === canvas)!.customResize).toBeTypeOf("function");
    const texture = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, handle.scene);
    expect(texture.anisotropicFilteringLevel).toBe(16);
    expect(sceneRenderingSettings(handle.scene)).toMatchObject({ textureAnisotropy: 16, autoLod: false });
    // An ordinary editor view keeps following the Engine-wide level and the tier.
    const plain = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(plain);
    plain.setLocalQualityOverrides({ textures: { anisotropy: 2 } });
    expect(RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, plain.scene).anisotropicFilteringLevel).toBe(2);
  });

  it("plans none of the world's effects or Anti-Aliasing for a Scene Layer's editor view, as Play draws a layer, while an ordinary editor view plans them", () => {
    const engine = sharedEngine();
    Object.assign(engine.getCaps(), { texelFetch: true, maxMSAASamples: 4 });
    const project = {
      effects: {
        ...DEFAULT_RENDER_EFFECTS,
        colorPipeline: { mode: "sceneLinear" as const },
        vignette: { ...DEFAULT_RENDER_EFFECTS.vignette, enabled: true },
        upscaling: { ...DEFAULT_RENDER_EFFECTS.upscaling, enabled: true, renderScale: 0.8 },
        ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true },
        reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true },
        volumetricLighting: { ...DEFAULT_RENDER_EFFECTS.volumetricLighting, enabled: true },
        bloom: { ...DEFAULT_RENDER_EFFECTS.bloom, enabled: true },
      },
    };
    const view = (fullQuality: boolean) => {
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true, fullQuality });
      handles.push(handle);
      handle.setRenderSettings(normalizeRenderSettings(project));
      setSceneReflectiveMaterials(handle.scene);
      updateSceneRenderingSettings(handle.scene, undefined, undefined, { screenShadows: "high" });
      return handle.scene;
    };
    const world = view(false);
    expect(sceneRenderingSettings(world).effectsPlan).toMatchObject({
      ambientOcclusion: { enabled: true }, reflections: { enabled: true }, screenShadows: "high",
      bloom: { enabled: true }, imageProcessing: { sceneLinear: true, vignette: { enabled: true } }, upscale: { enabled: true },
    });
    expect(sceneMultisampleCount(world)).toBeGreaterThan(1);
    const layer = view(true);
    expect(sceneRenderingSettings(layer).effectsPlan).toBeNull();
    expect(sceneMultisampleCount(layer)).toBe(1);
    // A later project update reaches it no more than the first.
    updateSceneRenderingSettings(layer, project);
    expect(sceneRenderingSettings(layer).effectsPlan).toBeNull();
  });

  it("draws a Pixel-Perfect 2D editor view at device pixels, at its own level, in whole device pixels per texel", () => {
    const engine = sharedEngine();
    // Engine Settings' level 1 maps CSS pixels to the backbuffer, as every editor view starts.
    let hardwareScaling = 1;
    vi.spyOn(engine, "getHardwareScalingLevel").mockImplementation(() => hardwareScaling);
    vi.spyOn(engine, "setHardwareScalingLevel").mockImplementation((level) => { hardwareScaling = level; });
    const setSize = vi.spyOn(engine, "setSize");
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    Object.assign(canvas, { clientWidth: 400, clientHeight: 300, style: {}, ownerDocument: { defaultView: { devicePixelRatio: 2 } } });
    const handle = createEngine(canvas, { sharedEngine: engine, editor: true, viewportMode: "2d" });
    handles.push(handle);
    const view = () => engine.views!.find((entry) => entry.target === canvas)!;
    handle.resize();
    expect(setSize).toHaveBeenLastCalledWith(400, 300);
    expect(view().customResize).toBeUndefined();
    handle.editor!.setPixelPerfect({ pixelsPerUnit: 100 });
    expect(setSize).toHaveBeenLastCalledWith(800, 600);
    expect(view().customResize).toBeTypeOf("function");
    expect(canvas.style.imageRendering).toBe("pixelated");
    expect(hardwareScaling).toBe(1);
    // One texel per CSS pixel is two device pixels: 600 rows show 3 world units.
    expect(handle.editor!.camera.pixelsPerTexel()).toBe(2);
    expect(handle.editor!.camera.orthoHalfHeight()).toBe(1.5);
    handle.editor!.setPixelPerfect(null);
    expect(setSize).toHaveBeenLastCalledWith(400, 300);
    expect(view().customResize).toBeUndefined();
    expect(canvas.style.imageRendering).toBe("");
  });

  it("sizes a shared editor framebuffer from the viewport canvas instead of engine.resize", () => {
    const engine = sharedEngine();
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    Object.assign(canvas, {
      clientWidth: 640,
      clientHeight: 360,
      width: 100,
      height: 50,
    });
    const handle = createEngine(canvas, {
      sharedEngine: engine,
      editor: true,
    });
    handles.push(handle);
    const resize = vi.spyOn(engine, "resize");
    const setSize = vi.spyOn(engine, "setSize");
    handle.resize();
    expect(resize).not.toHaveBeenCalled();
    expect(setSize).toHaveBeenCalledWith(640, 360);
  });

  it("still sizes a shared view with setSize when the canvas cannot host a 2d blit", () => {
    const engine = sharedEngine();
    const canvas = new FakeCanvas();
    canvas.getContext = () => null;
    Object.assign(canvas, {
      clientWidth: 512,
      clientHeight: 288,
      width: 64,
      height: 32,
    });
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      editor: true,
    });
    handles.push(handle);
    const resize = vi.spyOn(engine, "resize");
    const setSize = vi.spyOn(engine, "setSize");
    handle.resize();
    expect(resize).not.toHaveBeenCalled();
    expect(setSize).toHaveBeenCalledWith(512, 288);
    handle.setSize(800, 450);
    expect(canvas.width).toBe(800);
    expect(canvas.height).toBe(450);
  });

  it.each(["CSS", "locked"] as const)("retains the last visible Play frame through a loading %s resize and replaces it only with an admitted frame", async (sizing) => {
    const engine = sharedEngine();
    const pixels = () => {
      const surface = Object.assign(new FakeCanvas(), { pixel: 0 });
      let width = surface.width, height = surface.height;
      Object.defineProperties(surface, {
        width: { get: () => width, set: (next: number) => { width = next; surface.pixel = 0; } },
        height: { get: () => height, set: (next: number) => { height = next; surface.pixel = 0; } },
      });
      surface.getContext = () => ({ clearRect: () => { surface.pixel = 0; }, drawImage: (source: typeof surface) => { surface.pixel = source.pixel; } });
      return surface;
    };
    const source = pixels(), canvas = pixels();
    vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(source as unknown as HTMLCanvasElement);
    vi.spyOn(engine, "setSize").mockImplementation((width, height) => {
      if (source.width !== width) source.width = width;
      if (source.height !== height) source.height = height;
      return true;
    });
    vi.spyOn(engine, "getRenderWidth").mockImplementation(() => source.width);
    vi.spyOn(engine, "getRenderHeight").mockImplementation(() => source.height);
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    handles.push(handle);
    let color = 0xff8040;
    handle.scene.onAfterRenderObservable.add(() => { source.pixel = color; });
    await handle.prewarmSceneMaterials();
    let now = performance.now();
    const time = vi.spyOn(performance, "now").mockImplementation(() => now);
    const frame = () => { now += 1000; engine.beginFrame(); renderViews(engine); engine.endFrame(); };
    try {
      // A frame that first admits a lighting allocation is skipped while the graph re-prepares.
      for (let attempt = 0; attempt < 20 && canvas.pixel !== color; attempt += 1) {
        frame();
        if (canvas.pixel !== color) await handle.prewarmSceneMaterials();
      }
      expect(canvas.pixel).toBe(color);
      handle.applyCommand({ type: "sceneLoading", sceneAssetGuid: "next", sceneLoadId: 2 });
      if (sizing === "CSS") { canvas.clientWidth = 512; canvas.clientHeight = 288; handle.resize(); }
      else handle.setSize(512, 288);
      frame();
      expect(canvas.pixel).toBe(color);
      expect([canvas.width, canvas.height]).toEqual([256, 256]);
      color = 0x40a0ff;
      await handle.prewarmSceneMaterials();
      const presented = handle.presentFirstFrame();
      frame();
      await presented;
      expect(canvas.pixel).toBe(color);
      expect([canvas.width, canvas.height]).toEqual([512, 288]);
      frame();
      expect([canvas.width, canvas.height]).toEqual([512, 288]);
    } finally { time.mockRestore(); }
  });

  it("shares depth across Play rendering groups so debug is not an underlay", () => {
    const { handle } = playHandle(sharedEngine());
    const worldClear = handle.scene.getAutoClearDepthStencilSetup(1);
    expect(worldClear.autoClear).toBe(false);
  });

  it("expires Play duration-0 debug draw when the next snapshot tick arrives", () => {
    const { handle } = playHandle(sharedEngine());
    handle.applyCommand({
      type: "debugDraw",
      kind: "line",
      duration: 0,
      color: { x: 1, y: 1, z: 1, w: 1 },
      frameId: 1,
      start: { x: 0, y: 0, z: 0 },
      end: { x: 1, y: 0, z: 0 },
    });
    const snapshot = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(snapshot, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 0,
      scriptMs: 0,
      physicsMs: 0,
    });
    handle.pushSnapshot(snapshot);
    handle.scene.render();
    handle.scene.render();
    handle.scene.render();
    expect(
      handle.scene.meshes.some((mesh) => mesh.name.startsWith("playDebugDraw:")),
    ).toBe(true);
    writeSnapshotHeader(snapshot, {
      frameId: 2,
      tickIndex: 2,
      actorCount: 0,
      scriptMs: 0,
      physicsMs: 0,
    });
    handle.pushSnapshot(snapshot);
    expect(
      handle.scene.meshes.some((mesh) => mesh.name.startsWith("playDebugDraw:") && mesh.isEnabled()),
    ).toBe(false);
  });

  it("keeps a possessed camera active after a perspective-to-ortho switch and refreshes ortho on setSize", () => {
    const engine = sharedEngine();
    const { handle } = playHandle(engine);
    handle.applyCommand({
      type: "assignMesh",
      slotId: 1,
      meshKind: "camera",
      meshAssetGuid: null,
      camera: {
        projectionMode: "perspective",
        fieldOfView: 60,
        orthographicSize: 5,
      },
    });
    handle.applyCommand({ type: "possessCamera", slotId: 1 });
    const camera = handle.scene.getCameraByName(
      "authoredCamera:1",
    ) as UniversalCamera;
    expect(handle.scene.activeCamera).toBe(camera);
    handle.applyCommand({
      type: "assignMesh",
      slotId: 1,
      meshKind: "camera",
      meshAssetGuid: null,
      camera: {
        projectionMode: "orthographic",
        fieldOfView: 60,
        orthographicSize: 5,
      },
    });
    expect(handle.scene.activeCamera).toBe(camera);
    expect(camera.mode).toBe(Camera.ORTHOGRAPHIC_CAMERA);
    expect(
      camera.getProjectionMatrix(true).m.every((value) => Number.isFinite(value)),
    ).toBe(true);
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(800);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(600);
    handle.setSize(800, 600);
    expect(camera.orthoLeft).toBeCloseTo(-5 * (4 / 3));
    expect(camera.orthoRight).toBeCloseTo(5 * (4 / 3));
    expect(handle.scene.activeCamera).toBe(camera);
  });

  it("emits 2DButton onClick from touch down/up and pointercancel, and ends hover when the touch leaves", () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    const events: Array<{ event: string; actorGuid: string }> = [];
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      playMode: true,
      onSceneLayerPointer: (event) => {
        events.push({ event: event.event, actorGuid: event.actorGuid });
      },
    });
    handles.push(handle);
    spawnOverlayButton(handle, () => runRenderLoop.mock.calls[0]?.[0]?.());

    canvas.emit("pointerdown", pointerAt(128, 128));
    expect(canvas.capturedPointers).toEqual([1]);
    expect(canvas.prevented).toBeGreaterThan(0);
    canvas.emit("pointerup", pointerAt(128, 128));
    expect(events).toEqual(
      expect.arrayContaining([
        { event: "onPressStart", actorGuid: "btn" },
        { event: "onClick", actorGuid: "btn" },
      ]),
    );
    events.length = 0;
    // A lifted touch leaves the canvas, so the button stops being hovered.
    canvas.emit("pointerleave", pointerAt(128, 128));
    expect(events).toEqual([{ event: "onMouseLeave", actorGuid: "btn" }]);

    events.length = 0;
    canvas.emit("pointerdown", pointerAt(128, 128, { pointerId: 2 }));
    canvas.emit("pointercancel", pointerAt(128, 128, { pointerId: 2 }));
    expect(events).toEqual(
      expect.arrayContaining([
        { event: "onPressEnd", actorGuid: "btn" },
        { event: "onClick", actorGuid: "btn" },
      ]),
    );

    const beforeTouch = canvas.prevented;
    canvas.emit("touchstart", {});
    canvas.emit("touchmove", {});
    expect(canvas.prevented).toBe(beforeTouch + 2);
  });

  it("hits a 2D Button authored in layer pixels at those canvas pixels, and nothing past its edge", () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    const events: string[] = [];
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, {
      sharedEngine: engine, playMode: true, onSceneLayerPointer: (event) => events.push(`${event.event}:${event.actorGuid}`),
    });
    handles.push(handle);
    // A 256 × 256 px canvas on a 256 × 256 output: one layer unit is one output pixel. The button is 60 px square (scale
    // 0.6 of the 100 px surface, wider than the 44 px touch minimum) centred at layer (64, 32): output pixel (192, 96).
    spawnOverlayButton(handle, () => runRenderLoop.mock.calls[0]?.[0]?.(), "hud", layerCanvas(256, 256), { x: 64, y: 32, scale: 0.6 });
    const press = (x: number, y: number, pointerId: number) => {
      canvas.emit("pointerdown", pointerAt(x, y, { pointerId }));
      canvas.emit("pointerup", pointerAt(x, y, { pointerId }));
    };
    press(192 + 25, 96 - 25, 1);
    expect(events).toEqual(expect.arrayContaining(["onPressStart:btn", "onClick:btn"]));
    events.length = 0;
    press(192 + 36, 96, 2);
    press(192, 96 + 36, 3);
    press(192 - 36, 96 - 36, 4);
    expect(events.filter((event) => event.startsWith("onPressStart") || event.startsWith("onClick"))).toEqual([]);
  });

  it("cancels held SceneLayer input on Edit and requires a fresh game gesture after return", () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const renderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    const events: string[] = [], scrolls: unknown[] = [];
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true,
      onSceneLayerPointer: event => events.push(event.event), onSceneLayerScroll: event => scrolls.push(event) });
    handles.push(handle);
    spawnOverlayButton(handle, () => renderLoop.mock.calls[0]?.[0]?.(), "hud", layerCanvas(900, 900));
    handle.applyCommand({ type: "sceneLayerLayout", layerId: "hud", entries: [{ actorId: "scroll", componentId: "viewport", slotId: 2,
      rect: { x: 0, y: 0, width: 900, height: 900 }, clip: null, scrollAncestors: [], scroll: { x: 0, y: 0, maxX: 0, maxY: 2000,
        axis: "vertical", viewport: { x: 0, y: 0, width: 900, height: 900 }, scaleX: 1, scaleY: 1 } }] });
    canvas.emit("pointerdown", pointerAt(128, 128));
    expect(events).toContain("onPressStart");
    handle.setSimulationEditMode(true);
    expect(events).toContain("onPressEnd");
    expect(events).toContain("onMouseLeave");
    expect(events).not.toContain("onClick");
    expect(handle.isFreeCamEnabled()).toBe(true);
    const count = events.length;
    canvas.emit("pointermove", pointerAt(128, 100));
    canvas.emit("pointerup", pointerAt(128, 128));
    canvas.emit("wheel", { clientX: 128, clientY: 128, deltaX: 0, deltaY: 32, deltaMode: 0 });
    expect(events).toHaveLength(count);
    expect(scrolls).toEqual([]);
    canvas.emit("pointerdown", pointerAt(128, 128, { pointerId: 2 }));
    handle.setSimulationEditMode(false);
    canvas.emit("pointerup", pointerAt(128, 128, { pointerId: 2 }));
    expect(events).not.toContain("onClick");
    handle.setGameInputEnabled(false);
    handle.setSimulationEditMode(true);
    handle.setSimulationEditMode(false);
    canvas.emit("pointerdown", pointerAt(128, 128, { pointerId: 3 }));
    canvas.emit("pointerup", pointerAt(128, 128, { pointerId: 3 }));
    expect(events).not.toContain("onClick");
    handle.setGameInputEnabled(true);
    canvas.emit("pointerdown", pointerAt(128, 128, { pointerId: 4 }));
    canvas.emit("pointerup", pointerAt(128, 128, { pointerId: 4 }));
    expect(events.filter(event => event === "onClick")).toHaveLength(1);
  });

  it("scrolls a horizontal overlay box with a trackpad swipe and with a vertical wheel", () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    const scrolls: Array<{ deltaX: number }> = [];
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true, onSceneLayerScroll: event => scrolls.push(event) });
    handles.push(handle);
    spawnOverlayButton(handle, () => runRenderLoop.mock.calls[0]?.[0]?.(), "hud", layerCanvas(900, 900));
    handle.applyCommand({ type: "sceneLayerLayout", layerId: "hud", entries: [{ actorId: "strip", componentId: "viewport", slotId: 2, rect: { x: 0, y: 0, width: 900, height: 900 }, clip: null, scrollAncestors: [], scroll: { x: 0, y: 0, maxX: 2000, maxY: 0, axis: "horizontal", viewport: { x: 0, y: 0, width: 900, height: 900 }, scaleX: 2, scaleY: 2 } }] });
    canvas.emit("wheel", { clientX: 128, clientY: 128, deltaX: 32, deltaY: 0, deltaMode: 0 });
    canvas.emit("wheel", { clientX: 128, clientY: 128, deltaX: 0, deltaY: 32, deltaMode: 0 });
    // A mostly vertical wheel with horizontal jitter scrolls by its dominant axis.
    canvas.emit("wheel", { clientX: 128, clientY: 128, deltaX: 1, deltaY: 32, deltaMode: 0 });
    expect(scrolls.map(scroll => scroll.deltaX)).toEqual([expect.closeTo(56.25), expect.closeTo(56.25), expect.closeTo(56.25)]);
  });

  it("scrolls nested overlay content with wheel and cancels button activation after touch dragging", () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    const events: string[] = [], scrolls: Array<{ deltaY: number }> = [];
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true, onSceneLayerPointer: event => events.push(event.event), onSceneLayerScroll: event => scrolls.push(event) });
    handles.push(handle);
    spawnOverlayButton(handle, () => runRenderLoop.mock.calls[0]?.[0]?.(), "hud", layerCanvas(900, 900));
    handle.applyCommand({ type: "sceneLayerLayout", layerId: "hud", entries: [{ actorId: "scroll", componentId: "viewport", slotId: 2, rect: { x: 0, y: 0, width: 900, height: 900 }, clip: null, scrollAncestors: [], scroll: { x: 0, y: 0, maxX: 0, maxY: 2000, axis: "vertical", viewport: { x: 0, y: 0, width: 900, height: 900 }, scaleX: 2, scaleY: 2 } }] });
    canvas.emit("wheel", { clientX: 128, clientY: 128, deltaX: 0, deltaY: 32, deltaMode: 0 });
    expect(scrolls[0]?.deltaY).toBeCloseTo(56.25);
    canvas.emit("pointerdown", pointerAt(128, 128));
    canvas.emit("pointermove", pointerAt(128, 100));
    canvas.emit("pointerup", pointerAt(128, 128));
    expect(events).toContain("onPressStart");
    expect(events).toContain("onPressEnd");
    expect(events).not.toContain("onClick");
    expect(scrolls.at(-1)?.deltaY).toBeCloseTo(49.21875);
    handle.applyCommand({ type: "sceneLayerCreate", layerId: "modal", assetGuid: "modal-asset", zOrder: 10, ownerSceneGuid: null, canvas: layerCanvas(900, 900) });
    const modalScene = handle.sceneLayerScenes().find(layer => layer.layerId === "modal")!.scene;
    const blocker = MeshBuilder.CreatePlane("modal-blocker", { size: 400 }, modalScene);
    blocker.metadata = { overlayActorGuid: "modal", overlayHitTest: "block" };
    blocker.computeWorldMatrix(true);
    const count = scrolls.length;
    canvas.emit("wheel", { clientX: 128, clientY: 128, deltaX: 0, deltaY: 32, deltaMode: 0 });
    expect(scrolls).toHaveLength(count);
    // Set Scene Layer Z-Order: under the HUD, the modal no longer blocks it; back on top, it does again.
    handle.applyCommand({ type: "sceneLayerZOrder", layerId: "modal", zOrder: -1 });
    canvas.emit("wheel", { clientX: 128, clientY: 128, deltaX: 0, deltaY: 32, deltaMode: 0 });
    expect(scrolls).toHaveLength(count + 1);
    handle.applyCommand({ type: "sceneLayerZOrder", layerId: "modal", zOrder: 10 });
    canvas.emit("wheel", { clientX: 128, clientY: 128, deltaX: 0, deltaY: 32, deltaMode: 0 });
    expect(scrolls).toHaveLength(count + 1);
    blocker.metadata.overlayHitTest = "ignore";
    canvas.emit("wheel", { clientX: 128, clientY: 128, deltaX: 0, deltaY: 32, deltaMode: 0 });
    expect(scrolls).toHaveLength(count + 2);
    handle.dispose();
    expect(canvas.listeners.get("wheel")?.size ?? 0).toBe(0);
    canvas.emit("wheel", { clientX: 128, clientY: 128, deltaX: 0, deltaY: 32, deltaMode: 0 });
    expect(scrolls).toHaveLength(count + 2);
  });

  it("scrolls overlay content through a turned and zoomed Scene Layer camera", () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    const scrolls: Array<{ deltaX: number; deltaY: number }> = [];
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true, onSceneLayerScroll: event => scrolls.push(event) });
    handles.push(handle);
    spawnOverlayButton(handle, () => runRenderLoop.mock.calls[0]?.[0]?.(), "hud", layerCanvas(900, 900));
    handle.applyCommand({ type: "sceneLayerLayout", layerId: "hud", entries: [{ actorId: "scroll", componentId: "viewport", slotId: 2, rect: { x: 0, y: 0, width: 900, height: 900 }, clip: null, scrollAncestors: [], scroll: { x: 0, y: 0, maxX: 0, maxY: 2000, axis: "vertical", viewport: { x: 0, y: 0, width: 900, height: 900 }, scaleX: 2, scaleY: 2 } }] });
    handle.applyCommand({ type: "sceneLayerCamera", layerId: "hud", camera: { x: 0, y: 0, rotation: 90, zoom: 2 } });
    // Zoom 2 halves the layer units per pixel; the wheel scrolls along the box's own axis.
    canvas.emit("wheel", { clientX: 128, clientY: 128, deltaX: 0, deltaY: 32, deltaMode: 0 });
    expect(scrolls[0]?.deltaY).toBeCloseTo(28.125);
    // Turned 90° counter-clockwise, a drag to the left of the screen moves the finger down the layer.
    canvas.emit("pointerdown", pointerAt(128, 128));
    canvas.emit("pointermove", pointerAt(100, 128));
    canvas.emit("pointerup", pointerAt(100, 128));
    expect(scrolls.at(-1)?.deltaX).toBeCloseTo(0);
    expect(scrolls.at(-1)?.deltaY).toBeCloseTo(-24.609375);
  });

  it.each([
    { classId: "2DCheckboxComponent", pointerType: "touch" },
    { classId: "2DToggleComponent", pointerType: "pen" },
    { classId: "2DRadioButtonComponent", pointerType: "touch" },
    { classId: "2DDropdownComponent", pointerType: "pen" },
    { classId: "2DNumericInputComponent", pointerType: "touch" },
  ])("transfers a $pointerType drag on $classId to its scroll container while preserving taps", ({ classId, pointerType }) => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    const controls: Array<{ action: string }> = [], scrolls: Array<{ deltaY: number }> = [];
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true,
      onSceneLayerControl: event => controls.push(event), onSceneLayerScroll: event => scrolls.push(event) });
    handles.push(handle);
    spawnOverlayButton(handle, () => runRenderLoop.mock.calls[0]?.[0]?.(), "hud", layerCanvas(900, 900));
    handle.applyCommand({ type: "assignMesh", slotId: 1, actorGuid: "btn", sceneLayerId: "hud", meshKind: "2dcontrol", meshAssetGuid: null, hitTest: "block",
      parts: [{ componentId: "control", meshKind: "2dcontrol", meshAssetGuid: null, parentId: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
        uiControl: { classId, properties: parseUIControl2DProperties(classId, { width: 400, height: 200, options: ["First", "Second"] }) } }] });
    runRenderLoop.mock.calls[0]?.[0]?.();
    handle.applyCommand({ type: "sceneLayerLayout", layerId: "hud", entries: [{ actorId: "scroll", componentId: "viewport", slotId: 2,
      rect: { x: 0, y: 0, width: 900, height: 900 }, clip: null, scrollAncestors: [], scroll: { x: 0, y: 0, maxX: 0, maxY: 2000, axis: "vertical",
        viewport: { x: 0, y: 0, width: 900, height: 900 }, scaleX: 2, scaleY: 2 } }] });
    const x = classId === "2DNumericInputComponent" ? 175 : 128;
    const y = 120;
    canvas.emit("pointerdown", pointerAt(x, y, { pointerType }));
    canvas.emit("pointermove", pointerAt(x, y - 4, { pointerType }));
    expect(scrolls).toEqual([]);
    // Game input capture must not see a pointer the control, then the scroll drag, holds.
    expect(handle.ownsGamePointer(1)).toBe(true);
    canvas.emit("pointermove", pointerAt(x, y - 28, { pointerType }));
    expect(handle.ownsGamePointer(1)).toBe(true);
    canvas.emit("pointerup", pointerAt(x, y, { pointerType }));
    expect(handle.ownsGamePointer(1)).toBe(false);
    expect(scrolls).toHaveLength(1);
    expect(scrolls[0]?.deltaY).toBeCloseTo(49.21875);
    expect(controls.filter(event => event.action === "change" || event.action === "commit")).toEqual([]);
    const controlScene = handle.sceneLayerScenes().find(layer => layer.layerId === "hud")!.scene;
    const visual = uiControl2DMesh(controlScene.getMeshByName("actor-1|control")!)!;
    expect(visual.expanded).toBe(false);
    canvas.emit("pointerdown", pointerAt(x, y, { pointerType, pointerId: 2 }));
    canvas.emit("pointermove", pointerAt(x, y - 4, { pointerType, pointerId: 2 }));
    canvas.emit("pointerup", pointerAt(x, y - 4, { pointerType, pointerId: 2 }));
    expect(scrolls).toHaveLength(1);
    if (classId === "2DDropdownComponent") expect(visual.expanded).toBe(true);
    else expect(controls.filter(event => event.action === "change")).toHaveLength(1);
  });

  it.each(["2DTextInputComponent", "2DNumericInputComponent"])("focuses a tapped %s without a text editor on a canvas outside a document", classId => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    const actions: string[] = [];
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true, onSceneLayerControl: event => actions.push(event.action) });
    handles.push(handle);
    spawnOverlayButton(handle, () => runRenderLoop.mock.calls[0]?.[0]?.(), "hud", layerCanvas(900, 900));
    handle.applyCommand({ type: "assignMesh", slotId: 1, actorGuid: "btn", sceneLayerId: "hud", meshKind: "2dcontrol", meshAssetGuid: null, hitTest: "block",
      parts: [{ componentId: "control", meshKind: "2dcontrol", meshAssetGuid: null, parentId: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
        uiControl: { classId, properties: parseUIControl2DProperties(classId, { width: 400, height: 200 }) } }] });
    runRenderLoop.mock.calls[0]?.[0]?.();
    canvas.emit("pointerdown", pointerAt(128, 128));
    canvas.emit("pointerup", pointerAt(128, 128));
    expect(actions).toEqual(["focus"]);
    expect(handle.ownsGamePointer(1)).toBe(false);
    const visual = uiControl2DMesh(handle.sceneLayerScenes().find(layer => layer.layerId === "hud")!.scene.getMeshByName("actor-1|control")!)!;
    expect(visual.focused).toBe(true);
    handle.applyCommand({ type: "setUIControl2D", slotId: 1, componentId: "control", focusRefused: true, uiControl: { classId, properties: visual.properties } });
    expect(visual.focused).toBe(false);
  });

  it("reports a SceneLayer joystick's finger as owned until it lifts, and leaves other fingers to the game", () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    const axes = new Map<string, number>();
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true,
      onTouchAxis: (controlId, value) => axes.set(controlId, value) });
    handles.push(handle);
    spawnOverlayButton(handle, () => runRenderLoop.mock.calls[0]?.[0]?.(), "hud", layerCanvas(900, 900));
    handle.applyCommand({ type: "assignMesh", slotId: 1, actorGuid: "btn", sceneLayerId: "hud", meshKind: "2djoystick", meshAssetGuid: null, hitTest: "block",
      parts: [{ componentId: "stick", meshKind: "2djoystick", meshAssetGuid: null, parentId: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
        joystick: parseJoystick2DProperties({ radius: 200, joystickRadius: 100, deadZone: 0 }) }] });
    runRenderLoop.mock.calls[0]?.[0]?.();
    canvas.emit("pointerdown", pointerAt(128, 128));
    canvas.emit("pointermove", pointerAt(150, 128));
    expect(axes.get("joystick-x")).toBeGreaterThan(0);
    expect(handle.ownsGamePointer(1)).toBe(true);
    canvas.emit("pointerdown", pointerAt(4, 4, { pointerId: 2 }));
    expect(handle.ownsGamePointer(2)).toBe(false);
    canvas.emit("pointerup", pointerAt(150, 128));
    expect(handle.ownsGamePointer(1)).toBe(false);
  });

  it.each(["2DSliderComponent", "2DRangeSliderComponent"])("keeps a touch drag on %s instead of scrolling its container", classId => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    const controls: Array<{ action: string }> = [], scrolls: unknown[] = [];
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true,
      onSceneLayerControl: event => controls.push(event), onSceneLayerScroll: event => scrolls.push(event) });
    handles.push(handle);
    spawnOverlayButton(handle, () => runRenderLoop.mock.calls[0]?.[0]?.(), "hud", layerCanvas(900, 900));
    handle.applyCommand({ type: "assignMesh", slotId: 1, actorGuid: "btn", sceneLayerId: "hud", meshKind: "2dcontrol", meshAssetGuid: null, hitTest: "block",
      parts: [{ componentId: "control", meshKind: "2dcontrol", meshAssetGuid: null, parentId: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
        uiControl: { classId, properties: parseUIControl2DProperties(classId, { width: 400, height: 200 }) } }] });
    runRenderLoop.mock.calls[0]?.[0]?.();
    handle.applyCommand({ type: "sceneLayerLayout", layerId: "hud", entries: [{ actorId: "scroll", componentId: "viewport", slotId: 2,
      rect: { x: 0, y: 0, width: 9, height: 9 }, clip: null, scrollAncestors: [], scroll: { x: 0, y: 0, maxX: 0, maxY: 20, axis: "vertical", viewport: { x: 0, y: 0, width: 9, height: 9 }, scaleX: 1, scaleY: 1 } }] });
    canvas.emit("pointerdown", pointerAt(128, 128));
    canvas.emit("pointermove", pointerAt(160, 96));
    canvas.emit("pointerup", pointerAt(160, 96));
    expect(scrolls).toEqual([]);
    expect(controls.filter(event => event.action === "change").length).toBeGreaterThan(0);
    expect(controls.filter(event => event.action === "commit")).toHaveLength(1);
  });

  it("clicks a 2DButton through the touchMinTargetPx floor without growing the mesh", () => {
    const engine = sharedEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(256);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(256);
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const canvas = new FakeCanvas();
    const events: string[] = [];
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      playMode: true,
      touchMinTargetPx: 44,
      onSceneLayerPointer: (event) => {
        events.push(event.event);
      },
    });
    handles.push(handle);
    spawnOverlayButton(handle, () => runRenderLoop.mock.calls[0]?.[0]?.(), "hud", layerCanvas(900, 900));
    const mesh = handle.sceneLayerScenes()[0]?.scene.getMeshByName("actor-1");
    mesh?.refreshBoundingInfo(false, false);
    const extent = mesh?.getBoundingInfo().boundingBox.extendSize;
    // A 2D Button at scale 1 is the 100-pixel square.
    expect(extent?.x).toBeCloseTo(50);

    // The 100 px plane in a 900 px canvas is ~14 CSS px from center; 16 px misses the visual but sits
    // inside the 44 px screen-space floor.
    canvas.emit("pointerdown", pointerAt(128 + 16, 128));
    canvas.emit("pointerup", pointerAt(128 + 16, 128));
    expect(events).toContain("onClick");
  });

  it("ignores setScalability on non-Play handles", () => {
    const engine = sharedEngine();
    const loop = vi.spyOn(engine, "runRenderLoop");
    const { handle } = editorHandle(engine);
    handle.applyCommand(scalabilityCommand({ mode: "cel" }));
    loop.mock.calls[0]![0]();
    expect(sceneRenderingSettings(handle.scene).mode).toBe("pbr");
  });

  it("hides the Play cursor by default and shows it on setCursorVisible", () => {
    const canvas = new FakeCanvas();
    const handle = createEngine(canvas as unknown as HTMLCanvasElement, {
      sharedEngine: sharedEngine(),
      playMode: true,
    });
    handles.push(handle);
    expect(canvas.style.cursor).toBe("none");
    handle.applyCommand({
      type: "setCursorVisible",
      visible: true,
      frameId: 1,
    });
    expect(canvas.style.cursor).toBe("default");
    handle.applyCommand({
      type: "setCursorVisible",
      visible: false,
      frameId: 2,
    });
    expect(canvas.style.cursor).toBe("none");
  });
});

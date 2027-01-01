import { Constants } from "@babylonjs/core/Engines/constants";
import type { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { GPUParticleSystem } from "@babylonjs/core/Particles/gpuParticleSystem";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialModes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialModes";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  normalizeParticleEmitterPayload,
  type ParticleLibrary,
  type ParticleLibraryEmitter,
} from "@haptic/assets";
import { PARTICLE_CPU_CAPACITY_BUDGET, PARTICLE_UPDATE_SPEED, UNITS_PER_METRE } from "@haptic/core";
import { createDefaultParticleGraphDocument, type ParticleGraphDocument } from "@haptic/particle-graph";
import { createTestEngine } from "./test-support/test-engine";
import { ParticleService, particleStats, type ParticleMaterialOwner, type ParticleServiceDiagnostic } from "./particle-service";
import type { ResourceLease } from "./resource-cache";
import { admittedSceneParticles, createSceneStreamAdmission } from "./scene-stream-admission";
import { createSnapshotSceneBinding } from "./snapshot-apply";
import { participatesInShadows } from "./shadow-mesh-policy";
import { SCENE_PREPARATION_CEILING_MS, SCENE_SHADER_WARM_TIMEOUT_MS, SCENE_THREAD_HELD_BUDGET_MS } from "./stall-deadline";
import { installTimerClock } from "./virtual-clock-test-fixtures";

/** A Basic emitter using the "mat" Material unless the payload names another. */
function basic(payload: { render?: Record<string, unknown> } & Record<string, unknown> = {}): ParticleLibraryEmitter {
  return { kind: "basic", payload: normalizeParticleEmitterPayload({ ...payload, render: { materialGuid: "mat", ...payload.render } }) };
}

/** The default Particle Graph using the "mat" Material unless another (or none) is given. */
function graph(materialGuid: string | null = "mat", edit?: (document: ParticleGraphDocument) => void): ParticleLibraryEmitter {
  const document = createDefaultParticleGraphDocument();
  document.materialGuid = materialGuid;
  edit?.(document);
  return { kind: "graph", document };
}

function library(emitters: Record<string, ParticleLibraryEmitter>, slots: string[] = Object.keys(emitters)): ParticleLibrary {
  return {
    emitters: new Map(Object.entries(emitters)),
    systems: new Map([["sys-1", { emitterGuids: slots, space: "world", previewSkybox: true }]]),
  };
}

/** Particle-domain stand-in: binding completes without compiling a shader. */
function particleMaterial(scene: Scene): NodeMaterial {
  const material = new NodeMaterial("particle", scene);
  material.mode = NodeMaterialModes.Particle;
  material.createEffectForParticles = () => {};
  return material;
}

describe("ParticleService", () => {
  const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
    [];

  afterEach(() => {
    while (handles.length > 0) {
      const handle = handles.pop();
      handle?.scene.dispose();
      handle?.engine.dispose();
    }
    vi.restoreAllMocks();
  });

  function host(options: {
    /** `released` settles when that lease is released, as MaterialLibrary cancels a still-preparing Material. */
    ready?: (guid: string, released: Promise<void>) => Promise<void> | undefined;
    sceneForSlot?: (slotId: number) => Scene | null;
    slotHidden?: (slotId: number) => boolean;
    statsScope?: "global" | "local";
    sortingLayers?: () => readonly string[] | undefined;
    /** Transform-feedback caps: GPU slots are built, but NullEngine never draws them. */
    gpu?: boolean;
    programsDrawn?: (system: unknown) => boolean;
    assetName?: (guid: string) => string | undefined;
    /** Which generation of a Material a lease is of (default 0). */
    generation?: () => number;
  } = {}) {
    const handle = createTestEngine();
    handles.push(handle);
    // The stand-in Material compiles nothing: a bound system is as ready to draw as a compiled one. A case about
    // systems that are not ready yet sets these spies' answers itself.
    vi.spyOn(ParticleSystem.prototype, "isReady").mockReturnValue(true);
    vi.spyOn(GPUParticleSystem.prototype, "isReady").mockReturnValue(true);
    if (options.gpu) vi.spyOn(handle.engine, "getCaps").mockReturnValue({ ...handle.engine.getCaps(), supportTransformFeedbacks: true });
    const emitterMesh = MeshBuilder.CreateBox("emitter", { size: 0.1 }, handle.scene);
    const leases = { acquired: 0, released: 0 };
    /** Material guids in the order their Materials were bound to a system. */
    const bound: string[] = [];
    const diagnostics: ParticleServiceDiagnostic[] = [];
    const acquireMaterial = (guid: string, owner: ParticleMaterialOwner): ResourceLease<NodeMaterial> | null => {
      if (!guid.startsWith("mat")) return null;
      const resource = particleMaterial(owner.scene);
      resource.createEffectForParticles = () => { bound.push(guid); };
      leases.acquired += 1;
      let onRelease!: () => void;
      const released = new Promise<void>((resolve) => { onRelease = resolve; });
      return { key: `${owner.instanceKey}:${guid}:${options.generation?.() ?? 0}`, resource, ready: options.ready?.(guid, released),
        release: () => { leases.released += 1; onRelease(); resource.dispose(); } };
    };
    const service = new ParticleService({
      scene: handle.scene,
      gpuSupported: options.gpu ?? false,
      acquireMaterial,
      resolveEmitter: (slotId) => (slotId === 1 ? emitterMesh : null),
      sceneForSlot: options.sceneForSlot,
      slotHidden: options.slotHidden,
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
      statsScope: options.statsScope,
      sortingLayers: options.sortingLayers,
      programsDrawn: options.programsDrawn,
      assetName: options.assetName,
    });
    const assign = (slotId = 1, play = true) => service.handleCommand({ type: "assignParticle", slotId, actorGuid: "fx",
      componentId: "particle-1", particleSystemGuid: "sys-1", play });
    /** One rendered frame for the service's per-frame work (NullEngine never simulates). */
    const frame = () => {
      handle.scene.onBeforeRenderObservable.notifyObservers(handle.scene);
      handle.scene.onAfterRenderObservable.notifyObservers(handle.scene);
    };
    const state = () => service.playbackState("fx", "particle-1");
    return { ...handle, service, emitterMesh, leases, bound, diagnostics, assign, frame, state };
  }

  const started = (system: unknown) => (system as ParticleSystem | undefined)?.isStarted() === true;

  it("prepares a streamed particle without stalling or starting in the parent scene before publication", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const { scene, service, emitterMesh, assign } = host({ ready: () => pending });
    const binding = createSnapshotSceneBinding();
    const admission = createSceneStreamAdmission(scene, binding);
    admission.receive({ type: "sceneStreamLoading", actorGuid: "stream", streamLoadId: 1 });
    admission.receive({ type: "spawn", actorGuid: "fx", classId: "Actor", slotId: 1,
      sceneStreamActorGuid: "stream", streamLoadId: 1 });
    binding.meshes.set(1, emitterMesh);
    service.setLibrary(library({ "em-1": basic() }));
    assign();
    const system = scene.particleSystems[0] as ParticleSystem;
    expect(admittedSceneParticles(scene)).toEqual([]);
    expect(service.pendingSlotPreparation(new Set([1]))).toHaveLength(1);
    expect(system.isStarted()).toBe(false);
    finish();
    await vi.waitFor(() => expect(service.playbackState("fx", "particle-1")).toBe("playing"));
    expect(system.isStarted()).toBe(false);
    admission.publish([1], { actorGuid: "stream", streamLoadId: 1 });
    service.startPreparedSlots([1]);
    expect(system.isStarted()).toBe(true);
    service.dispose(); admission.clear();
  });

  it("constructs a CPU ParticleSystem, applies billboard quads, and starts on play once its Material binds", async () => {
    const { scene, service, assign } = host();
    service.setLibrary(library({ "em-1": basic({ emitter: { capacity: 128 } }) }));
    assign();
    expect(scene.particleSystems).toHaveLength(1);
    const system = scene.particleSystems[0] as ParticleSystem;
    expect(system).toBeInstanceOf(ParticleSystem);
    expect(system.getCapacity()).toBe(128);
    expect(system.isBillboardBased).toBe(true);
    expect(system.billboardMode).toBe(ParticleSystem.BILLBOARDMODE_ALL);
    expect(system.blendMode).toBe(ParticleSystem.BLENDMODE_ONEONE);
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    expect(service.stats()).toEqual({ systems: 1, playing: 1, gpu: false, gpuSystems: 0, graphSystems: 0 });
    service.dispose();
    expect(scene.particleSystems).toHaveLength(0);
    expect(service.stats().systems).toBe(0);
  });

  it("keeps the visible Play emitter undrawable, unpickable and out of shadows", () => {
    const { scene, service, assign } = host();
    service.setLibrary(library({ "em-1": basic() }));
    assign();
    const emitter = scene.particleSystems[0]!.emitter as Mesh;
    // FrameGraph Cull Objects keeps only these meshes, and particles draw only beside their emitter.
    expect(emitter.isEnabled() && emitter.isVisible && emitter.visibility > 0 && emitter.alwaysSelectAsActiveMesh).toBe(true);
    expect(emitter.getTotalVertices()).toBe(0);
    expect(emitter.subMeshes ?? []).toHaveLength(0);
    expect(emitter.isPickable).toBe(false);
    // A visible caster without static geometry would refresh shadow maps every frame.
    expect(participatesInShadows(emitter)).toBe(false);
    service.dispose();
  });

  it("caps CPU fallback capacity at 512", () => {
    const { scene, service, assign } = host();
    service.setLibrary(library({ "em-1": basic({ emitter: { capacity: 4096 } }) }));
    assign();
    expect(scene.particleSystems[0]!.getCapacity()).toBe(PARTICLE_CPU_CAPACITY_BUDGET);
    service.dispose();
  });

  it("skips a slot without a usable Material, naming the emitter, and keeps playing the others", async () => {
    const { scene, service, diagnostics, assign } = host({ assetName: (guid) => (guid === "unset" ? "Sparks" : undefined) });
    service.setLibrary(library({
      unset: basic({ render: { materialGuid: null } }),
      missing: basic({ render: { materialGuid: "gone" } }),
      "em-1": basic(),
    }));
    expect(() => assign()).not.toThrow();
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: "particle.missing_material", assetGuid: "unset", message: expect.stringMatching(/^Particle Emitter "Sparks" has no Material/) }),
      expect.objectContaining({ code: "particle.missing_material", assetGuid: "missing", message: expect.stringMatching(/^A Particle Emitter has no particle Material/) }),
    ]);
    expect(scene.particleSystems).toHaveLength(1);
    await vi.waitFor(() => expect(started(scene.particleSystems[0])).toBe(true));
    expect(service.stats()).toMatchObject({ systems: 1, playing: 1 });
    service.dispose();
  });

  it.each([null, "unavailable"])("allows streamed preparation when the only slot's Material is %s", (materialGuid) => {
    const { scene, service, diagnostics, assign, state } = host();
    service.setLibrary(library({ "em-1": basic({ render: { materialGuid } }) }));
    assign();
    expect(scene.particleSystems).toHaveLength(0);
    expect(service.stats().systems).toBe(0);
    expect(state()).toBe("failed");
    expect(service.pendingSlotPreparation(new Set([1]))).toEqual([]);
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["particle.missing_material"]);
    service.dispose();
  });

  it.each([false, true])("retires the slot whose Material fails to compile (surviving slot: %s)", async (hasSurvivor) => {
    const { scene, service, diagnostics, leases, assign, state } = host({
      ready: (guid) => guid === "mat-broken" ? Promise.reject(new Error("controlled compile failure")) : undefined,
    });
    service.setLibrary(library({ broken: basic({ render: { materialGuid: "mat-broken" } }), "em-1": basic() },
      hasSurvivor ? ["broken", "em-1"] : ["broken"]));
    assign();
    await vi.waitFor(() => expect(diagnostics).toEqual([
      { code: "particle.apply_failed", assetGuid: "broken", message: "A particle emitter could not start: controlled compile failure. Check its Material, or reopen it." },
    ]));
    if (hasSurvivor) {
      await vi.waitFor(() => expect(started(scene.particleSystems[0])).toBe(true));
      expect(scene.particleSystems).toHaveLength(1);
      expect(service.stats()).toMatchObject({ systems: 1, playing: 1 });
    } else {
      expect(state()).toBe("failed");
      expect(scene.particleSystems).toHaveLength(0);
    }
    expect(() => service.pendingSlotPreparation(new Set([1]))).toThrow("failed to load");
    expect(leases.released).toBe(1);
    service.dispose();
    expect(leases.released).toBe(leases.acquired);
  });

  it("stops with stop() and disposes on resetSession so GPU leftovers cannot linger", async () => {
    const { scene, service, assign } = host();
    service.setLibrary(library({ "em-1": basic() }));
    assign();
    const system = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    service.handleCommand({ type: "setParticlePlaying", actorGuid: "fx", componentId: "particle-1", playing: false });
    expect(service.stats().playing).toBe(0);
    expect(scene.particleSystems).toHaveLength(1);
    service.handleCommand({ type: "setParticlePlaying", actorGuid: "fx", playing: true });
    expect(service.stats().playing).toBe(1);
    // The draining run overlaps as a ghost next to the new one; resetSession takes both.
    expect(scene.particleSystems).toHaveLength(2);
    expect(scene.particleSystems[0]).toBe(system);
    await vi.waitFor(() => expect(started(scene.particleSystems[1])).toBe(true));
    service.resetSession();
    expect(scene.particleSystems).toHaveLength(0);
    expect(service.stats().playing).toBe(0);
  });

  it("starts one Babylon system per Particle Emitter slot", () => {
    const { scene, service, assign } = host();
    service.setLibrary(library({ "em-1": basic(), "em-2": basic({ render: { blendMode: "standard" } }) }));
    assign();
    expect(scene.particleSystems).toHaveLength(2);
    expect(service.stats().systems).toBe(2);
    service.dispose();
  });

  it("disposes live systems when assignParticle clears the guid", () => {
    const { scene, service, assign } = host();
    service.setLibrary(library({ "em-1": basic() }));
    assign();
    service.handleCommand({ type: "assignParticle", slotId: 1, actorGuid: "fx", componentId: "particle-1", particleSystemGuid: null });
    expect(scene.particleSystems).toHaveLength(0);
    service.dispose();
  });

  it("diagnoses unknown Particle System and Emitter assets", () => {
    const { scene, service, diagnostics } = host();
    service.setLibrary(library({}, ["missing"]));
    service.handleCommand({ type: "assignParticle", slotId: 1, actorGuid: "fx", componentId: "particle-1", particleSystemGuid: "missing-sys", play: true });
    service.handleCommand({ type: "assignParticle", slotId: 1, actorGuid: "fx", componentId: "particle-1", particleSystemGuid: "sys-1", play: true });
    expect(scene.particleSystems).toHaveLength(0);
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: "particle.unknown_system", assetGuid: "missing-sys" }),
      expect.objectContaining({ code: "particle.unknown_emitter", assetGuid: "missing" }),
    ]);
    service.dispose();
  });

  it("assigns without starting when play is false, then parents onto bindSlot", async () => {
    const { scene, service, emitterMesh, assign } = host();
    service.setLibrary(library({ "em-1": basic() }));
    assign(2, false);
    const system = scene.particleSystems[0] as ParticleSystem;
    await Promise.resolve();
    expect(service.stats().playing).toBe(0);
    expect(system.isStarted()).toBe(false);
    service.bindSlot(2, emitterMesh);
    expect((system.emitter as { parent?: unknown }).parent).toBe(emitterMesh);
    service.dispose();
  });

  it("maps ParticleComponent sorting layer onto renderingGroupId", () => {
    const { scene, service } = host();
    service.setLibrary(library({ "em-1": basic() }));
    service.handleCommand({ type: "assignParticle", slotId: 1, actorGuid: "fx", componentId: "particle-1", particleSystemGuid: "sys-1",
      play: true, sortingLayer: "UI", orderInLayer: 3 });
    expect(scene.particleSystems[0]!.renderingGroupId).toBe(3);
    service.dispose();
  });

  it("draws ParticleComponents in the project's sorting layer and order", () => {
    const { scene, service } = host({ sortingLayers: () => ["Default", "Characters"] });
    service.setLibrary(library({ "em-1": basic() }));
    const assign = (componentId: string, sortingLayer: string, orderInLayer: number) =>
      service.handleCommand({ type: "assignParticle", slotId: 1, actorGuid: "fx", componentId, particleSystemGuid: "sys-1",
        play: true, sortingLayer, orderInLayer });
    assign("characters", "Characters", 0);
    assign("default", "Default", 9);
    const emitters = scene.particleSystems.map((system) => (system.emitter as { name: string }).name);
    expect(emitters).toEqual(["particleEmitter:fx:default", "particleEmitter:fx:characters"]);
    service.dispose();
  });

  it("hosts overlay-slot particles on the overlay scene, not the world scene", async () => {
    let overlay: Scene | null = null;
    const { scene, service, engine } = host({ sceneForSlot: (slotId) => (slotId === 4 ? overlay : null) });
    overlay = new Scene(engine);
    const emitterMesh = MeshBuilder.CreateBox("overlay-emitter", { size: 0.1 }, overlay);
    service.bindSlot(4, emitterMesh);
    service.setLibrary(library({ "em-1": basic() }));
    service.handleCommand({ type: "assignParticle", slotId: 4, actorGuid: "fx", componentId: "particle-1", particleSystemGuid: "sys-1", play: true });
    expect(overlay.particleSystems).toHaveLength(1);
    expect(scene.particleSystems).toHaveLength(0);
    const emitter = overlay.particleSystems[0]!.emitter as Mesh;
    expect(emitter.getScene()).toBe(overlay);
    expect(scene.getMeshByName(emitter.name)).toBeNull();
    await vi.waitFor(() => expect(started(overlay!.particleSystems[0])).toBe(true));
    service.dispose();
    overlay.dispose();
  });

  it("applies value edits in place without restarting the running system", async () => {
    const { scene, service, assign } = host();
    service.updateLibrary(library({ "em-1": basic() }));
    assign();
    const system = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    const start = vi.spyOn(system, "start");
    const edit = service.updateLibrary(library({ "em-1": basic({ spawn: { rate: { mode: "constant", value: 45 } } }) }));
    expect(edit.tier).toBe("live");
    expect(scene.particleSystems).toEqual([system]);
    expect(system.emitRate).toBe(45);
    expect(start).not.toHaveBeenCalled();
    service.dispose();
  });

  it("keeps a paused preview frozen through live edits", async () => {
    const { scene, service, assign } = host();
    service.updateLibrary(library({ "em-1": basic() }));
    service.setPaused(true);
    assign();
    const system = scene.particleSystems[0] as ParticleSystem;
    service.updateLibrary(library({ "em-1": basic({ initialize: { speed: { mode: "constant", value: 4 } } }) }));
    expect(system.updateSpeed).toBe(0);
    service.setPaused(false);
    expect(system.updateSpeed).toBe(PARTICLE_UPDATE_SPEED);
    service.dispose();
  });

  it("preserves queued manual CPU emissions and live particles during a paused redraw", async () => {
    const { scene, service, assign, frame } = host();
    service.setLibrary(library({ "em-1": basic() }));
    assign();
    const system = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    system.manualEmitCount = 3;
    system.animate(true);
    expect(system.getActiveCount()).toBe(3);
    service.setPaused(true);
    system.manualEmitCount = 2;
    system.animate(true);
    frame();
    expect(system.getActiveCount()).toBe(3);
    expect(system.manualEmitCount).toBe(2);
    service.setPaused(false);
    system.animate(true);
    expect(system.getActiveCount()).toBe(5);
    expect(system.manualEmitCount).toBe(0);
    service.dispose();
  });

  it("draws a paused Play load's unstarted systems in the starting-state frame, then leaves them unstarted", async () => {
    const { scene, service, assign } = host();
    service.setLibrary(library({ "em-1": basic() }));
    // Play's load: the service is paused until gameplay, so its systems wait to start.
    service.setPaused(true);
    assign();
    expect(service.holdsPlayingComponents()).toBe(true);
    const system = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(service.playbackState("fx", "particle-1")).toBe("playing"));
    expect(system.isStarted()).toBe(false);
    // The stand-in Material compiles nothing: the system is as ready as a compiled one.
    vi.spyOn(system, "isReady").mockReturnValue(true);
    const drawing = service.drawingUnstartedSystems(() => ({
      started: system.isStarted(), paused: system.paused, speed: system.updateSpeed, particles: system.getActiveCount(),
    }));
    // It draws in that frame, at zero speed, with the one particle a CPU system needs to draw its program...
    expect(drawing).toEqual({ started: true, paused: false, speed: 0, particles: 1 });
    // ...and is left as the load had it: unstarted, paused, empty, without a queued emission.
    expect([system.isStarted(), system.paused, system.getActiveCount(), system.manualEmitCount, system.updateSpeed]).toEqual([false, true, 0, -1, 0]);
    service.setPaused(false);
    expect(system.isStarted()).toBe(true);
    expect(system.updateSpeed).toBe(PARTICLE_UPDATE_SPEED);
    service.dispose();
  });

  /** What a system's simulation holds: start, pause, speeds, queued emission, live particles, emission time and buffers. */
  const simulation = (system: ParticleSystem | GPUParticleSystem) => {
    const internals = system as unknown as Record<string, unknown>;
    return {
      started: system.isStarted(), stopped: (system as unknown as { _stopped: boolean })._stopped, paused: system.paused, speed: system.updateSpeed,
      prewarm: system.preWarmCycles, emit: system.manualEmitCount, active: system.getActiveCount(),
      frame: internals._actualFrame, ...(system instanceof GPUParticleSystem
        ? { accumulated: internals._accumulatedCount, write: internals._writePointer, source: internals._sourceBuffer ?? null, target: internals._targetBuffer ?? null }
        : { excess: internals._newPartsExcess, particles: (internals._particles as unknown[]).length }),
    };
  };

  it("leaves a CPU and a GPU system the starting-state frame drew as they were", async () => {
    for (const gpu of [false, true]) {
      const { scene, service, assign } = host({ gpu });
      service.setLibrary(library({ "em-1": basic({ emitter: { prewarm: 1 } }) }));
      service.setPaused(true);
      assign();
      await vi.waitFor(() => expect(service.playbackState("fx", "particle-1")).toBe("playing"));
      const system = scene.particleSystems[0] as ParticleSystem | GPUParticleSystem;
      expect(system instanceof GPUParticleSystem).toBe(gpu);
      vi.spyOn(system, "isReady").mockReturnValue(true);
      const before = simulation(system);
      let during: ReturnType<typeof simulation> | undefined;
      service.drawingUnstartedSystems(() => { during = simulation(system); });
      // It drew started at zero speed, without prewarm...
      expect(during).toMatchObject({ started: true, paused: false, speed: 0, prewarm: 0 });
      // ...and its simulation is the load's again: unstarted, no particles, no emission time or buffers.
      expect(simulation(system)).toEqual(before);
      service.dispose();
    }
  });

  it("draws nothing differently for systems already started: a paused Simulation's particles stay as they are", async () => {
    const { scene, service, assign } = host();
    service.setLibrary(library({ "em-1": basic() }));
    assign();
    const system = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    system.manualEmitCount = 3;
    system.animate(true);
    service.setPaused(true);
    const before = simulation(system);
    scene.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -5), scene);
    service.drawingUnstartedSystems(() => { scene.render(); });
    expect(simulation(system)).toEqual(before);
    expect(before).toMatchObject({ started: true, paused: true, active: 3 });
    service.dispose();
  });

  it("prepares the systems a spawn may play for the starting-state draw, then retires them keeping their programs", async () => {
    const { scene, service, assign, diagnostics } = host({ programsDrawn: () => true });
    // The stand-in Material compiles nothing: systems are as ready as compiled ones.
    vi.spyOn(ParticleSystem.prototype, "isReady").mockReturnValue(true);
    service.setLibrary({
      emitters: new Map([["em-1", basic()], ["em-2", basic({ render: { materialGuid: "missing" } })], ["em-3", basic()]]),
      systems: new Map([
        ["sys-1", { emitterGuids: ["em-1"], space: "world", previewSkybox: true }],
        ["sys-2", { emitterGuids: ["em-3", "em-2"], space: "world", previewSkybox: true }],
      ]),
    });
    service.setPaused(true);
    assign();
    service.prepareSpawnableSystems();
    // The scene's component plays sys-1; sys-2, which only a spawn may play, is prepared too, out of the stats.
    expect(scene.particleSystems).toHaveLength(2);
    expect(service.stats().systems).toBe(1);
    expect(service.holdsPlayingComponents()).toBe(true);
    await vi.waitFor(() => expect(service.spawnableSystemsPending()).toBe(false));
    // Its skipped slot reports only when a component plays it.
    expect(diagnostics).toEqual([]);
    const [, warm] = scene.particleSystems as ParticleSystem[];
    expect(service.drawingUnstartedSystems(() => warm!.isStarted())).toBe(true);
    // Gameplay never starts it; the release retires it and keeps its programs compiled.
    const program = { _refCount: 1, dispose: vi.fn() };
    (warm as unknown as { _drawWrappers: unknown[][] })._drawWrappers = [[{ effect: program, dispose: () => {} }]];
    service.setPaused(false);
    expect(warm!.isStarted()).toBe(false);
    service.releaseSpawnableSystems();
    expect(scene.particleSystems).toHaveLength(1);
    expect(program._refCount).toBe(2);
    // A spawn of it right after the load starts at once.
    service.handleCommand({ type: "assignParticle", slotId: 1, actorGuid: "spawned", componentId: "particle-1", particleSystemGuid: "sys-2", play: true });
    await vi.waitFor(() => expect(service.playbackState("spawned", "particle-1")).toBe("playing"));
    expect((scene.particleSystems.at(-1) as ParticleSystem).isStarted()).toBe(true);
    service.resetSession();
    expect(program.dispose).toHaveBeenCalledTimes(1);
    service.dispose();
  });

  it("asks the starting-state draw again for a spawnable system that became ready after it drew", async () => {
    const { scene, service, assign } = host({ programsDrawn: () => true });
    const ready = vi.spyOn(ParticleSystem.prototype, "isReady").mockReturnValue(false);
    service.setLibrary({
      emitters: new Map([["em-1", basic()]]),
      systems: new Map([
        ["sys-1", { emitterGuids: ["em-1"], space: "world", previewSkybox: true }],
        ["sys-2", { emitterGuids: ["em-1"], space: "world", previewSkybox: true }],
      ]),
    });
    service.setPaused(true);
    assign();
    // The scene's component plays sys-1; sys-2 is prepared for a spawn.
    service.prepareSpawnableSystems();
    await vi.waitFor(() => expect(scene.particleSystems).toHaveLength(2));
    // The first draw finds it compiling: it waits, and nothing is undrawn yet.
    service.drawingUnstartedSystems(() => {});
    expect([service.spawnableSystemsPending(), service.spawnableSystemsUndrawn()]).toEqual([true, false]);
    // Ready now, it needs a draw of its own...
    ready.mockReturnValue(true);
    await vi.waitFor(() => expect(service.spawnableSystemsPending()).toBe(false));
    expect(service.spawnableSystemsUndrawn()).toBe(true);
    // ...and once one drew it, none.
    service.drawingUnstartedSystems(() => {});
    expect(service.spawnableSystemsUndrawn()).toBe(false);
    service.dispose();
  });

  describe("a latent preparation's systems (Spawn Actor's preload, a Class load)", () => {
    /** Systems a frame draws: the ones started while it draws (NullEngine draws nothing, so the test records them). */
    function recordDraws(scene: Scene, drawn: Set<unknown>) {
      scene.onBeforeRenderObservable.add(() => { for (const system of scene.particleSystems) if (system.isStarted()) drawn.add(system); });
    }
    /** A program for `system` to draw with, its Material's (Babylon keeps it in the system's custom wrappers). */
    function program(system: unknown) {
      const effect = { _refCount: 1, dispose: vi.fn() };
      (system as { _customWrappers: Record<number, { effect: unknown }> })._customWrappers = { 0: { effect } };
      return effect;
    }
    const systems = (guids: string[]) => new Map(guids.map((guid) => [guid, { emitterGuids: ["em-1"], space: "world" as const, previewSkybox: true }]));

    it("prepares the systems it adds unstarted, draws one a frame within the first-draw budget, and resolves once each drew, keeping its programs", async () => {
      const drawn = new Set<unknown>();
      const { scene, service, frame } = host({ programsDrawn: (system) => drawn.has(system) });
      recordDraws(scene, drawn);
      service.setLibrary({ emitters: new Map([["em-1", basic()]]), systems: systems(["held", "played", "added-1", "added-2"]) });
      service.handleCommand({ type: "assignParticle", slotId: 1, actorGuid: "fx", componentId: "particle-1", particleSystemGuid: "played", play: true });
      await vi.waitFor(() => expect(scene.particleSystems[0]!.isStarted()).toBe(true));
      drawn.add(scene.particleSystems[0]);
      let resolved = false;
      // "held" was in the library before the preparation, "played" a component plays: only the two it adds prepare.
      void service.warmSpawnableSystems({}, ["held", "played", "added-1", "added-2"], new Set(["played", "added-1", "added-2"]))
        .then(() => { resolved = true; });
      const warm = scene.particleSystems.slice(1) as ParticleSystem[];
      expect(warm.map((system) => system.name)).toEqual(["particle:particle-service:spawnable:added-1:0", "particle:particle-service:spawnable:added-2:0"]);
      // Each on an emitter of its own, at effect scale 0 (its particles have no size), so the frames it draws in show
      // nothing of it.
      expect(warm.map((system) => (system.emitter as Mesh).name)).toEqual(["particleEmitter:particle-service:spawnable:added-1", "particleEmitter:particle-service:spawnable:added-2"]);
      expect(warm.map((system) => [system.minScaleX, system.maxScaleX, system.minScaleY, system.maxScaleY])).toEqual([[0, 0, 0, 0], [0, 0, 0, 0]]);
      expect(service.stats().systems).toBe(1);
      await vi.waitFor(() => expect(service.spawnableSystemsPending()).toBe(false));
      const programs = warm.map(program);
      frame();
      // The frame's one first draw: the first system drew, unstarted, and is retired keeping its program.
      expect([drawn.has(warm[0]), drawn.has(warm[1]), warm[0]!.isStarted(), scene.particleSystems.includes(warm[0]!)]).toEqual([true, false, false, false]);
      await Promise.resolve();
      expect(resolved).toBe(false);
      frame();
      await vi.waitFor(() => expect(resolved).toBe(true));
      expect(scene.particleSystems).toHaveLength(1);
      expect(programs.map((effect) => effect._refCount)).toEqual([2, 2]);
      service.dispose();
    });

    it("keeps a system's programs while any preparation or the scene load holds it, and releases them with the last", async () => {
      const drawn = new Set<unknown>();
      const { scene, service, frame } = host({ programsDrawn: (system) => drawn.has(system) });
      recordDraws(scene, drawn);
      service.setLibrary({ emitters: new Map([["em-1", basic()]]), systems: systems(["added"]) });
      const first = {};
      const second = {};
      const warmed = service.warmSpawnableSystems(first, ["added"], new Set(["added"]));
      const [system] = scene.particleSystems;
      const effect = program(system);
      // Prepared, the frame draws it: a frame before that draws nothing, and the preparation would wait out its stall bound.
      await vi.waitFor(() => expect(service.spawnableSystemsPending()).toBe(false));
      frame();
      await warmed;
      // A later preparation of the same sources holds it too, preparing nothing again; so does the next scene load.
      await service.warmSpawnableSystems(second, ["added"], new Set());
      service.prepareSpawnableSystems();
      expect(scene.particleSystems).toHaveLength(0);
      service.releaseWarmSystems(first);
      service.prepareSpawnableSystems();
      service.releaseWarmSystems(second);
      expect(effect.dispose).not.toHaveBeenCalled();
      // A load of a scene without it lets go of the last hold.
      service.setLibrary({ emitters: new Map([["em-1", basic()]]), systems: new Map() });
      service.prepareSpawnableSystems();
      expect(effect.dispose).toHaveBeenCalledTimes(1);
      service.dispose();
    });

    it("retires a system still preparing when its preparation is released, and resolves its wait", async () => {
      const { scene, service, leases } = host({ ready: () => new Promise(() => {}) });
      service.setLibrary({ emitters: new Map([["em-1", basic()]]), systems: systems(["added"]) });
      const owner = {};
      const warmed = service.warmSpawnableSystems(owner, ["added"], new Set(["added"]));
      expect(scene.particleSystems).toHaveLength(1);
      service.releaseWarmSystems(owner);
      await warmed;
      expect([scene.particleSystems.length, leases.released, (scene as unknown as { _isReadyChecks: unknown[] })._isReadyChecks.length]).toEqual([0, 1, 0]);
      service.dispose();
    });
  });

  it("starts systems whose programs never drew one per frame, and drawn ones at once", async () => {
    const drawn = new Set<unknown>();
    const { scene, service, frame } = host({ programsDrawn: (system) => drawn.has(system) });
    service.setLibrary(library({ "em-1": basic() }));
    service.setPaused(true);
    for (const actor of ["a", "b", "c"])
      service.handleCommand({ type: "assignParticle", slotId: 1, actorGuid: actor, componentId: "particle-1", particleSystemGuid: "sys-1", play: true });
    await vi.waitFor(() => expect(["a", "b", "c"].map((actor) => service.playbackState(actor, "particle-1"))).toEqual(["playing", "playing", "playing"]));
    const systems = scene.particleSystems as ParticleSystem[];
    const started = () => systems.filter((system) => system.isStarted()).length;
    service.setPaused(false);
    expect(started()).toBe(1);
    frame();
    expect(started()).toBe(2);
    frame();
    expect(started()).toBe(3);
    // Programs that have drawn need no budget.
    service.setPaused(true);
    for (const actor of ["d", "e"])
      service.handleCommand({ type: "assignParticle", slotId: 1, actorGuid: actor, componentId: "particle-1", particleSystemGuid: "sys-1", play: true });
    await vi.waitFor(() => expect(service.playbackState("e", "particle-1")).toBe("playing"));
    for (const system of scene.particleSystems) drawn.add(system);
    service.setPaused(false);
    expect(scene.particleSystems.filter((system) => system.isStarted())).toHaveLength(5);
    service.dispose();
  });

  it("re-prepares the bundle for a Capacity edit and keeps its play state", async () => {
    const { scene, service, leases, assign } = host();
    service.updateLibrary(library({ "em-1": basic() }));
    assign();
    const first = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(first.isStarted()).toBe(true));
    expect(service.updateLibrary(library({ "em-1": basic({ emitter: { capacity: 64 } }) })).tier).toBe("rebuild");
    const rebuilt = scene.particleSystems[0] as ParticleSystem;
    expect(scene.particleSystems).toHaveLength(1);
    expect(rebuilt).not.toBe(first);
    expect(rebuilt.getCapacity()).toBe(64);
    expect(leases.released).toBe(1);
    await vi.waitFor(() => expect(rebuilt.isStarted()).toBe(true));
    service.dispose();
  });

  it("re-prepares a skipped slot once its emitter gains a Material", async () => {
    const { scene, service, assign } = host();
    service.updateLibrary(library({ "em-1": basic({ render: { materialGuid: null } }) }));
    assign();
    expect(scene.particleSystems).toHaveLength(0);
    expect(service.updateLibrary(library({ "em-1": basic({ render: { materialGuid: null } }) })).tier).toBe("none");
    expect(service.updateLibrary(library({ "em-1": basic() })).tier).toBe("rebuild");
    expect(scene.particleSystems).toHaveLength(1);
    await vi.waitFor(() => expect(started(scene.particleSystems[0])).toBe(true));
    service.dispose();
  });

  it("reports a value edit on a skipped slot as a rebuild without applying it", async () => {
    const { scene, service, assign } = host();
    const rate = { spawn: { rate: { mode: "constant", value: 45 } } };
    const skipped = { render: { materialGuid: null } };
    service.updateLibrary(library({ "em-1": basic(), skipped: basic(skipped) }));
    assign();
    const system = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    // Only the service knows the slot was skipped, so the preview debounces this edit.
    expect(service.libraryChangeTier(library({ "em-1": basic(), skipped: basic({ ...skipped, ...rate }) }))).toBe("rebuild");
    expect(service.libraryChangeTier(library({ "em-1": basic(rate), skipped: basic(skipped) }))).toBe("live");
    expect(service.libraryChangeTier(library({ "em-1": basic(), skipped: basic(skipped) }, ["em-1"]))).toBe("rebuild");
    expect(scene.particleSystems).toEqual([system]);
    expect(system.emitRate).not.toBe(45);
    service.dispose();
  });

  it("holds a prewarming GPU emitter's bursts until its first draw", async () => {
    const { scene, service, assign, frame } = host({ gpu: true });
    service.setLibrary(library({ "em-1": basic({ emitter: { prewarm: 1 }, spawn: { rate: { mode: "constant", value: 0 },
      bursts: { enabled: true, entries: [{ time: 0, count: 8, cycles: 1, interval: 0.5 }] } } }) }));
    assign();
    const system = scene.particleSystems[0]!;
    expect(service.stats().gpuSystems).toBe(1);
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    // GPU prewarm runs inside the first ready render and would emit a queued burst there.
    frame();
    frame();
    expect(system.manualEmitCount).toBe(-1);
    system.onBeforeDrawParticlesObservable.notifyObservers(null);
    frame();
    expect(system.manualEmitCount).toBe(8);
    service.dispose();
  });

  it("ages a hidden GPU emitter's particles without the draws that step it", async () => {
    let hidden = false;
    const { scene, service, assign, frame, state } = host({ gpu: true, slotHidden: () => hidden });
    service.setLibrary(library({ "em-1": basic({ initialize: { lifetime: { mode: "constant", value: 0.5 } } }) }));
    assign();
    const system = scene.particleSystems[0] as GPUParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    const cleared = vi.spyOn(system, "reset").mockImplementation(() => {});
    const run = (frames: number) => { for (let i = 0; i < frames; i += 1) { frame(); system.animate(); } };
    // Hidden for a sixth of a second: what was out is still alive and shows again.
    hidden = true;
    run(10);
    hidden = false;
    run(1);
    expect([cleared.mock.calls.length, system.manualEmitCount]).toEqual([0, -1]);
    // Hidden for a second, past every particle's life.
    hidden = true;
    run(60);
    expect([cleared.mock.calls.length, system.manualEmitCount]).toEqual([0, 0]);
    hidden = false;
    run(1);
    expect([cleared.mock.calls.length, system.manualEmitCount]).toEqual([1, -1]);
    // Stopped while hidden, it still drains and ends.
    hidden = true;
    service.handleCommand({ type: "setParticlePlaying", actorGuid: "fx", playing: false });
    run(60);
    expect([scene.particleSystems.length, state()]).toEqual([0, "ready-stopped"]);
    service.dispose();
  });

  it("drains a GPU emitter stopped while paused before it started", async () => {
    const { scene, service, assign, frame, state } = host({ gpu: true });
    service.setLibrary(library({ "em-1": basic() }));
    service.setPaused(true);
    assign();
    await vi.waitFor(() => expect(state()).toBe("playing"));
    service.handleCommand({ type: "setParticlePlaying", actorGuid: "fx", playing: false });
    // A claimed GPU ring reports full capacity and an unstarted system never draws.
    frame();
    expect(scene.particleSystems).toHaveLength(0);
    expect(state()).toBe("ready-stopped");
    service.dispose();
  });

  it("keeps preview stats out of the Play stats hook", () => {
    Object.assign(particleStats, { systems: 0, playing: 0, gpu: false, gpuSystems: 0, graphSystems: 0 });
    const { service, assign } = host({ statsScope: "local" });
    service.setLibrary(library({ "em-1": basic() }));
    assign();
    expect(service.stats().systems).toBe(1);
    expect(particleStats.systems).toBe(0);
    expect(service.previewStats()).toMatchObject({ capacity: 256, backend: "cpu", approximate: false });
    service.dispose();
  });
  it("plays a GPU Basic slot beside a CPU Particle Graph slot in one System", async () => {
    const { scene, service, assign } = host({ gpu: true });
    service.setLibrary(library({ "em-1": basic(), "fx-graph": graph() }));
    assign();
    const [basicSystem, graphSystem] = scene.particleSystems;
    expect(basicSystem).toBeInstanceOf(GPUParticleSystem);
    expect(graphSystem).toBeInstanceOf(ParticleSystem);
    expect(graphSystem).not.toBeInstanceOf(GPUParticleSystem);
    await vi.waitFor(() => expect(started(graphSystem)).toBe(true));
    expect(service.stats()).toEqual({ systems: 2, playing: 1, gpu: true, gpuSystems: 1, graphSystems: 1 });
    expect(service.previewStats()).toMatchObject({ backend: "mixed", approximate: true });
    service.dispose();
    expect(scene.particleSystems).toHaveLength(0);
    expect(service.stats()).toMatchObject({ systems: 0, gpuSystems: 0, graphSystems: 0 });
  });

  it("skips an invalid or Material-less Particle Graph slot and plays the others", async () => {
    const { scene, service, diagnostics, leases, assign } = host();
    service.setLibrary(library({
      broken: graph("mat", (document) => document.nodes.push({ id: "bogus", type: "bogus.node", position: { x: 0, y: 0 }, properties: {} })),
      bare: graph(null),
      "em-1": basic(),
    }));
    assign();
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: "particle.graph_invalid", assetGuid: "broken", nodeId: "bogus", message: expect.stringMatching(/1 error/) }),
      expect.objectContaining({ code: "particle.missing_material", assetGuid: "bare", message: expect.stringMatching(/Particle Graph has no Material/) }),
    ]);
    // Neither skipped graph acquired a Material or built a system.
    expect(leases.acquired).toBe(1);
    expect(scene.particleSystems).toHaveLength(1);
    await vi.waitFor(() => expect(started(scene.particleSystems[0])).toBe(true));
    service.dispose();
  });

  it("rebuilds only the edited Particle Graph slot and keeps the Basic slot running", async () => {
    const { scene, service, leases, assign } = host();
    service.updateLibrary(library({ "em-1": basic(), "fx-graph": graph() }));
    assign();
    const [basicSystem, graphSystem] = scene.particleSystems as ParticleSystem[];
    await vi.waitFor(() => expect(started(graphSystem) && started(basicSystem)).toBe(true));
    const basicStart = vi.spyOn(basicSystem!, "start");
    const faster = graph("mat", (document) => {
      document.nodes = document.nodes.map((entry) => entry.id === "output" ? { ...entry, properties: { "default:emitRate": [60] } } : entry);
    });
    expect(service.updateLibrary(library({ "em-1": basic(), "fx-graph": faster })).tier).toBe("rebuild");
    expect(scene.particleSystems).toHaveLength(2);
    expect(scene.particleSystems).toContain(basicSystem);
    expect(scene.particleSystems).not.toContain(graphSystem);
    const rebuilt = scene.particleSystems.find((system) => system !== basicSystem) as ParticleSystem;
    expect(rebuilt.emitRate).toBe(60);
    await vi.waitFor(() => expect(started(rebuilt)).toBe(true));
    expect(basicStart).not.toHaveBeenCalled();
    expect(leases).toEqual({ acquired: 3, released: 1 });
    service.dispose();
    expect(leases.released).toBe(leases.acquired);
  });

  it("ignores Particle Graph node moves and renames", async () => {
    const { scene, service, assign } = host();
    service.updateLibrary(library({ "fx-graph": graph() }));
    assign();
    const system = scene.particleSystems[0];
    const moved = graph("mat", (document) => {
      document.name = "Renamed";
      document.nodes = document.nodes.map((entry) => ({ ...entry, position: { x: entry.position.x + 40, y: entry.position.y - 25 } }));
    });
    expect(service.libraryChangeTier(library({ "fx-graph": moved }))).toBe("none");
    expect(service.updateLibrary(library({ "fx-graph": moved })).tier).toBe("none");
    expect(scene.particleSystems).toEqual([system]);
    service.dispose();
  });

  it("rebinds a Particle Graph's new Material on the running system", async () => {
    const { scene, service, leases, bound, assign } = host();
    service.updateLibrary(library({ "fx-graph": graph("mat") }));
    assign();
    const system = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(started(system)).toBe(true));
    const start = vi.spyOn(system, "start");
    expect(service.updateLibrary(library({ "fx-graph": graph("mat-2") })).tier).toBe("live");
    expect(scene.particleSystems).toEqual([system]);
    // The old Material draws until the new one is bound, then its lease is released.
    await vi.waitFor(() => expect(leases.released).toBe(1));
    expect(bound).toEqual(["mat", "mat-2"]);
    expect(leases.acquired).toBe(2);
    expect(start).not.toHaveBeenCalled();
    expect(system.isStarted()).toBe(true);
    service.dispose();
    expect(leases.released).toBe(2);
  });

  it("gives running emitters of both kinds another level's Material, one a call, once its programs have drawn beside them", async () => {
    let generation = 0;
    const drawn = new Set<unknown>();
    const { scene, service, leases, bound, assign, frame } = host({ generation: () => generation, programsDrawn: (system) => drawn.has(system) });
    scene.onBeforeRenderObservable.add(() => { for (const system of scene.particleSystems) if (system.isStarted()) drawn.add(system); });
    service.updateLibrary(library({ "fx-graph": graph("mat"), "em-1": basic() }));
    assign();
    const systems = [...scene.particleSystems] as ParticleSystem[];
    await vi.waitFor(() => { frame(); expect(systems.every(started)).toBe(true); });
    expect(service.refreshMaterials("low")).toBe(false);
    generation = 1;
    const starts = systems.map((system) => vi.spyOn(system, "start")), count = bound.length, kept = leases.acquired - leases.released;
    // Asked again each frame, as the engine does: nothing running changes before the hidden systems have drawn.
    expect(service.refreshMaterials("low")).toBe(true);
    const hidden = scene.particleSystems.filter((system) => !systems.includes(system as ParticleSystem));
    expect(hidden).toHaveLength(2);
    expect(service.refreshMaterials("low")).toBe(true);
    expect(scene.particleSystems).toHaveLength(4);
    await vi.waitFor(() => expect(service.spawnableSystemsPending()).toBe(false));
    expect(service.refreshMaterials("low")).toBe(true);
    expect(systems.every(started)).toBe(true);
    expect(bound).toHaveLength(count + 2);
    for (let drawing = 0; drawing < 2; drawing++) frame();
    expect(hidden.every((system) => drawn.has(system))).toBe(true);
    expect(scene.particleSystems).toEqual(systems);
    // Then the running ones, one a call, going on as they were.
    expect(service.refreshMaterials("low")).toBe(true);
    expect(service.refreshMaterials("low")).toBe(true);
    expect(service.refreshMaterials("low")).toBe(false);
    await vi.waitFor(() => expect(bound).toHaveLength(count + 4));
    await vi.waitFor(() => expect(leases.acquired - leases.released).toBe(kept));
    for (const start of starts) expect(start).not.toHaveBeenCalled();
    service.dispose();
    expect(leases.released).toBe(leases.acquired);
  });

  it("gives emitters that have not started yet another level's Material at once", async () => {
    let generation = 0;
    const { scene, service, leases, bound, assign } = host({ generation: () => generation });
    service.updateLibrary(library({ "fx-graph": graph("mat"), "em-1": basic() }));
    service.setPaused(true);
    assign();
    const systems = [...scene.particleSystems] as ParticleSystem[];
    await vi.waitFor(() => expect(bound).toHaveLength(2));
    expect(systems.some(started)).toBe(false);
    generation = 1;
    expect(service.refreshMaterials("low")).toBe(false);
    expect(scene.particleSystems).toEqual(systems);
    await vi.waitFor(() => expect(bound).toHaveLength(4));
    await vi.waitFor(() => expect(leases.acquired - leases.released).toBe(2));
    service.setPaused(false);
    await vi.waitFor(() => expect(systems.every(started)).toBe(true));
    service.dispose();
    expect(leases.released).toBe(leases.acquired);
  });

  it("draws a running system with the Material it has until another's Textures have loaded, which are black before", async () => {
    const loads = new Map<string, () => void>();
    const { service, leases, bound, assign, scene } = host({ ready: (guid) => guid === "mat" ? undefined : new Promise<void>((resolve) => { loads.set(guid, resolve); }) });
    const source = (materialGuid: string) => library({ "fx-graph": graph(materialGuid) });
    service.updateLibrary(source("mat"));
    assign();
    await vi.waitFor(() => expect(started(scene.particleSystems[0])).toBe(true));
    const [system] = scene.particleSystems, drawn = () => [...new Set(bound)];
    service.updateLibrary(source("mat-slow"));
    await new Promise((resolve) => setTimeout(resolve));
    expect([drawn(), leases.released, started(system)]).toEqual([["mat"], 0, true]);
    // A third before the second is there: that one is never drawn, and the first stays until the third is.
    service.updateLibrary(source("mat-third"));
    loads.get("mat-slow")!();
    await new Promise((resolve) => setTimeout(resolve));
    expect([drawn(), leases.released]).toEqual([["mat"], 0]);
    loads.get("mat-third")!();
    await vi.waitFor(() => expect(leases.released).toBe(2));
    expect([drawn(), scene.particleSystems]).toEqual([["mat", "mat-third"], [system]]);
    // One that goes while its next Material loads gives back both.
    service.updateLibrary(source("mat-late"));
    service.handleCommand({ type: "despawn", slotId: 1, actorGuid: "fx" });
    loads.get("mat-late")!();
    await vi.waitFor(() => expect(leases.released).toBe(leases.acquired));
    expect(drawn()).toEqual(["mat", "mat-third"]);
    service.dispose();
  });

  it("keeps the drawn Material leased until the rebind that supersedes a pending one binds", async () => {
    const { scene, service, leases, bound, assign } = host();
    service.updateLibrary(library({ "fx-graph": graph("mat") }));
    assign();
    const system = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(started(system)).toBe(true));
    const releasedAtBind = new Map<string, number>();
    const push = bound.push.bind(bound);
    bound.push = (...guids: string[]) => { for (const guid of guids) releasedAtBind.set(guid, leases.released); return push(...guids); };
    // The second edit supersedes the first one's bind before its Material is built.
    service.updateLibrary(library({ "fx-graph": graph("mat-2") }));
    service.updateLibrary(library({ "fx-graph": graph("mat-3") }));
    await vi.waitFor(() => expect(leases.released).toBe(2));
    expect([...bound]).toEqual(["mat", "mat-3"]);
    // "mat" was still drawing when "mat-3" bound: no lease went before it.
    expect(releasedAtBind.get("mat-3")).toBe(0);
    service.dispose();
    expect(leases.released).toBe(3);
  });

  it("keeps a rebound Particle Graph slot when the replaced Material's preparation is cancelled", async () => {
    const { scene, service, leases, diagnostics, assign, state } = host({
      ready: (guid, released) => guid === "mat"
        ? released.then(() => { throw new Error("Material preparation was cancelled"); })
        : undefined,
    });
    service.updateLibrary(library({ "fx-graph": graph("mat") }));
    assign();
    const system = scene.particleSystems[0] as ParticleSystem;
    expect(state()).toBe("preparing");
    expect(service.updateLibrary(library({ "fx-graph": graph("mat-2") })).tier).toBe("live");
    await vi.waitFor(() => expect(leases.released).toBe(1));
    await vi.waitFor(() => expect(started(system)).toBe(true));
    expect(scene.particleSystems).toEqual([system]);
    expect(state()).toBe("playing");
    expect(diagnostics).toEqual([]);
    service.dispose();
  });

  it("freezes a paused Particle Graph's per-frame updates and prewarms it on resume", async () => {
    // Update Angle = Angle + 0.1 changes every simulated frame, whatever the update speed.
    const spinning = graph("mat", (document) => {
      document.settings.prewarm = 1;
      document.edges = document.edges.filter((edge) => edge.id !== "e-velocity-color");
      document.nodes.push(
        { id: "spin", type: "update.angle", position: { x: 0, y: 0 }, properties: {} },
        { id: "angle", type: "input.contextual.angle", position: { x: 0, y: 0 }, properties: {} },
        { id: "add", type: "math.add", position: { x: 0, y: 0 }, properties: { "default:b": [0.1] } },
      );
      document.edges.push(
        { id: "a", sourceNodeId: "velocity", sourcePinId: "out", targetNodeId: "spin", targetPinId: "particle" },
        { id: "b", sourceNodeId: "spin", sourcePinId: "out", targetNodeId: "updateColor", targetPinId: "particle" },
        { id: "c", sourceNodeId: "angle", sourcePinId: "out", targetNodeId: "add", targetPinId: "a" },
        { id: "d", sourceNodeId: "add", sourcePinId: "out", targetNodeId: "spin", targetPinId: "angle" },
      );
    });
    const { scene, service, diagnostics, assign, state } = host();
    service.setLibrary(library({ "fx-graph": spinning }));
    service.setPaused(true);
    assign();
    expect(diagnostics).toEqual([]);
    const system = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(state()).toBe("playing"));
    service.setPaused(false);
    // Pre Warm ran inside the resumed start.
    expect(system.particles.length).toBeGreaterThan(0);
    const angles = () => system.particles.map((particle) => particle.angle);
    service.setPaused(true);
    const frozen = angles();
    for (let step = 0; step < 10; step += 1) system.animate(true);
    expect(angles()).toEqual(frozen);
    service.setPaused(false);
    system.animate(true);
    expect(angles()).not.toEqual(frozen);
    service.dispose();
  });

  // Where shader links are synchronous (SwiftShader) one link keeps the thread for seconds, and a
  // plain timer armed before it fires only after it, ahead of the Material's own continuation.
  describe("preparation bound while synchronous shader links hold the thread", () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    /** A preparation waiting on a Material that `finish()` readies, on a virtual clock. */
    function preparing() {
      const clock = installTimerClock();
      const startedAt = performance.now();
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => { finish = resolve; });
      const made = host({ ready: () => pending });
      made.service.setLibrary(library({ "em-1": basic() }));
      made.assign();
      expect(made.state()).toBe("preparing");
      const effects = (made.engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects;
      let linked = 0;
      return {
        ...made,
        clock,
        finish,
        elapsed: () => performance.now() - startedAt,
        /** A synchronous call held the thread: time passes, and the timers that fell due in it fire when it ends. */
        hold: async (ms: number) => { clock.hold(ms); await vi.advanceTimersByTimeAsync(ms); },
        /** One more shader variant finished linking on the Engine. */
        link: () => { effects[`linked-${linked++}`] = { isReady: () => true, getCompilationError: () => "" }; },
      };
    }

    it("keeps preparing after a link held the thread past the bound, and plays once the Material is ready", async () => {
      const { hold, clock, finish, state, diagnostics, service, scene } = preparing();
      await hold(5_000);
      expect(state()).toBe("preparing");
      expect(diagnostics).toEqual([]);
      finish();
      await clock.run(32);
      expect(state()).toBe("playing");
      expect(diagnostics).toEqual([]);
      expect(scene.particleSystems).toHaveLength(1);
      service.dispose();
    });

    it("keeps preparing while links shorter than a held thread keep finishing shaders", async () => {
      const { clock, link, finish, elapsed, state, diagnostics, service } = preparing();
      for (let seconds = 0; seconds < 20; seconds += 3) {
        await clock.run(3_000);
        link();
        expect(state()).toBe("preparing");
      }
      expect(elapsed()).toBeGreaterThan(4 * SCENE_SHADER_WARM_TIMEOUT_MS);
      finish();
      await clock.run(32);
      expect(state()).toBe("playing");
      expect(diagnostics).toEqual([]);
      service.dispose();
    });

    it("fails a preparation that is stuck at the bound, naming the slots and the shader state", async () => {
      const { clock, elapsed, state, diagnostics, scene } = preparing();
      await clock.run(SCENE_SHADER_WARM_TIMEOUT_MS - 100);
      expect(state()).toBe("preparing");
      await clock.run(200);
      expect(state()).toBe("failed");
      expect(elapsed()).toBeLessThanOrEqual(SCENE_SHADER_WARM_TIMEOUT_MS + 100);
      expect(diagnostics).toEqual([{ code: "particle.apply_failed", assetGuid: "sys-1",
        message: expect.stringMatching(/^A Particle System could not start: Particle preparation timed out \(slots not ready: 1 of 1\)\. Shaders: 0 compiled while waiting, 0 still compiling, \d+ on the Engine/) }]);
      expect(scene.particleSystems).toHaveLength(0);
    });

    it("charges a stuck preparation only for the time the thread was not held", async () => {
      const { hold, clock, elapsed, state, diagnostics } = preparing();
      await hold(5_000);
      await clock.run(SCENE_SHADER_WARM_TIMEOUT_MS - 100);
      expect(state()).toBe("preparing");
      await clock.run(200);
      expect(state()).toBe("failed");
      expect(elapsed()).toBeLessThanOrEqual(5_000 + SCENE_SHADER_WARM_TIMEOUT_MS + 100);
      expect(diagnostics).toHaveLength(1);
    });

    it("stops crediting held time once its budget is spent", async () => {
      const { hold, elapsed, state, diagnostics } = preparing();
      const held = 10_000;
      for (let holds = 0; holds < 20 && state() === "preparing"; holds += 1) await hold(held);
      expect(state()).toBe("failed");
      expect(elapsed()).toBeGreaterThan(SCENE_THREAD_HELD_BUDGET_MS);
      expect(elapsed()).toBeLessThanOrEqual(SCENE_SHADER_WARM_TIMEOUT_MS + SCENE_THREAD_HELD_BUDGET_MS + held);
      expect(diagnostics).toHaveLength(1);
    });

    it("fails a preparation that keeps linking shaders but never readies, at the preparation ceiling", async () => {
      const { clock, link, elapsed, state, diagnostics } = preparing();
      while (state() === "preparing" && elapsed() < SCENE_PREPARATION_CEILING_MS + 10_000) {
        await clock.run(3_000);
        link();
      }
      expect(state()).toBe("failed");
      expect(elapsed()).toBeGreaterThan(SCENE_PREPARATION_CEILING_MS - SCENE_SHADER_WARM_TIMEOUT_MS);
      expect(elapsed()).toBeLessThanOrEqual(SCENE_PREPARATION_CEILING_MS + SCENE_SHADER_WARM_TIMEOUT_MS);
      expect(diagnostics).toEqual([expect.objectContaining({ code: "particle.apply_failed",
        message: expect.stringMatching(/timed out.*Shaders: \d+ compiled while waiting/) })]);
    });

    it("stops watching once the Material is ready, so a long wait afterwards never fails the playing system", async () => {
      const { clock, finish, state, diagnostics, service } = preparing();
      finish();
      await clock.run(32);
      expect(state()).toBe("playing");
      await clock.run(2 * SCENE_SHADER_WARM_TIMEOUT_MS);
      expect(state()).toBe("playing");
      expect(diagnostics).toEqual([]);
      service.dispose();
    });
  });

  describe("Emit Particle Burst", () => {
    const burst = (count: number, slot?: number, componentId?: string) => ({ type: "emitParticleBurst" as const, actorGuid: "fx",
      count, ...(slot !== undefined ? { slot } : {}), ...(componentId ? { componentId } : {}) });
    const quiet = { spawn: { rate: { mode: "constant", value: 0 } } };

    it.each([false, true])("queues a Basic burst after a frame and gives rate emission back (GPU %s)", async (gpu) => {
      const { scene, service, assign, frame } = host({ gpu });
      service.setLibrary(library({ "em-1": basic({ emitter: { capacity: 64 }, spawn: { rate: { mode: "constant", value: 60 } } }) }));
      assign();
      const system = scene.particleSystems[0] as ParticleSystem | GPUParticleSystem;
      expect(system instanceof GPUParticleSystem).toBe(gpu);
      await vi.waitFor(() => expect(system.isStarted()).toBe(true));
      service.handleCommand(burst(10));
      expect(system.manualEmitCount).toBe(-1);
      frame();
      // The burst frame skips its own rate emission (60 /s for 1/60 s), so one particle is added back.
      expect(system.manualEmitCount).toBe(10 + 1);
      // Babylon consumes the count and leaves 0, which would mute rate emission for good.
      system.manualEmitCount = 0;
      frame();
      expect(system.manualEmitCount).toBe(-1);
      // A burst larger than the running capacity is capped at it.
      service.handleCommand(burst(1000));
      frame();
      expect(system.manualEmitCount).toBe(64 + 1);
    });

    // [Duration, seconds a frame, Time of the last burst]: frames longer than the whole run, a burst within its last frame.
    it.each([false, true].flatMap((gpu) => ([[0.05, 0.1, 0], [0.1, 0.12, 0.05], [0.05, 0.02, 0.03], [1, 1 / 60, 0.99]] as const).map((run) => [gpu, ...run] as const)))(
      "emits every burst due within a Once run before it stops (GPU %s, Duration %s, frame %s, Time %s)", async (gpu, duration, seconds, last) => {
        const { scene, service, assign, frame } = host({ gpu });
        service.setLibrary(library({ "em-1": basic({ emitter: { loop: "once", duration }, spawn: { rate: { mode: "constant", value: 0 },
          bursts: { enabled: true, entries: [{ time: 0, count: 10 }, { time: last, count: 7 }] } } }) }));
        scene.getAnimationRatio = () => seconds * 60;
        assign();
        const system = scene.particleSystems[0] as ParticleSystem | GPUParticleSystem;
        await vi.waitFor(() => expect(system.isStarted()).toBe(true));
        let frameId = 1, born = 0, frames = 0;
        scene.getFrameId = () => frameId;
        const stopped = vi.fn();
        system.onStoppedObservable.add(stopped);
        // A step as Babylon takes it: a system that stopped in this frame's animate draws no new GPU particles.
        const draw = scene.onBeforeRenderObservable.add(() => {
          frameId += 1;
          const count = Math.max(system.manualEmitCount, 0);
          system.animate();
          if (gpu) system.manualEmitCount = system.manualEmitCount > -1 ? 0 : -1;
          if (!gpu || !stopped.mock.calls.length) born += count;
        });
        for (; !stopped.mock.calls.length && frames < 200; frames += 1) frame();
        scene.onBeforeRenderObservable.remove(draw);
        expect(born).toBe(17);
        // It stops as its Duration ends, or in the frame after one that still had a burst to emit.
        expect(frames).toBeLessThanOrEqual(Math.ceil(duration / seconds) + 1);
      });

    // A run of three frames with bursts due in its first and its last, hidden from its first, second or last frame on.
    it.each([false, true].flatMap((gpu) => [1, 2, 3].map((from) => [gpu, from] as const)))(
      "emits nothing of a Once run while it is hidden, and ends it on time (GPU %s, hidden from frame %s)", async (gpu, from) => {
        let hidden = false;
        const { scene, service, assign, frame, state } = host({ gpu, slotHidden: () => hidden });
        service.setLibrary(library({ "em-1": basic({ emitter: { loop: "once", duration: 0.25 }, initialize: { lifetime: { mode: "constant", value: 9 } },
          spawn: { rate: { mode: "constant", value: 60 }, bursts: { enabled: true, entries: [{ time: 0, count: 10 }, { time: 0.2, count: 7 }] } } }) }));
        scene.getAnimationRatio = () => 6;
        assign();
        const system = scene.particleSystems[0] as ParticleSystem | GPUParticleSystem;
        await vi.waitFor(() => expect(system.isStarted()).toBe(true));
        let frameId = 1;
        scene.getFrameId = () => frameId;
        const unseen: { waiting: number; born: number }[] = [], stopped = vi.fn();
        system.onStoppedObservable.add(stopped);
        const draw = scene.onBeforeRenderObservable.add(() => {
          frameId += 1;
          const waiting = system.manualEmitCount, out = system.getActiveCount();
          // Babylon steps a hidden emitter's system too; a GPU one takes its count only when it is drawn.
          system.animate();
          if (hidden) unseen.push({ waiting, born: system.getActiveCount() - out });
          else if (gpu) system.manualEmitCount = waiting > -1 ? 0 : -1;
        });
        for (let at = 1; at <= 3; at += 1) {
          hidden = at >= from;
          expect(stopped).not.toHaveBeenCalled();
          frame();
        }
        scene.onBeforeRenderObservable.remove(draw);
        // A waiting count of -1 would emit at the Spawn Rate.
        expect(unseen).toEqual(Array.from({ length: 4 - from }, () => ({ waiting: 0, born: 0 })));
        expect(stopped).toHaveBeenCalledTimes(1);
        expect(["draining", "ready-stopped"]).toContain(state());
      });

    it("bursts a Particle Graph slot through the same manual emission and resumes its Emit Rate", async () => {
      const { scene, service, assign, frame } = host();
      service.setLibrary(library({ graph: graph() }));
      assign();
      const system = scene.particleSystems[0] as ParticleSystem;
      await vi.waitFor(() => expect(system.isStarted()).toBe(true));
      service.handleCommand(burst(20));
      frame();
      // The default graph's Emit Rate is 30 /s: the skipped frame adds back Math.round(0.5) particles.
      expect(system.manualEmitCount).toBe(20 + 1);
      const before = system.getActiveCount();
      system.animate(true);
      expect(system.getActiveCount() - before).toBe(21);
      expect(system.manualEmitCount).toBe(0);
      frame();
      expect(system.manualEmitCount).toBe(-1);
      // Rate emission runs again: 30 /s over one second.
      const settled = system.getActiveCount();
      for (let i = 0; i < 60; i += 1) system.animate(true);
      expect(system.getActiveCount() - settled).toBeGreaterThan(20);
    });

    it("keeps the bursts asked for while it prepares to play, and drops them with a Stop", async () => {
      const { scene, service, assign, frame, diagnostics } = host();
      service.setLibrary(library({ a: basic(quiet), b: basic(quiet) }));
      assign();
      expect(service.playbackState("fx", "particle-1")).toBe("preparing");
      service.handleCommand(burst(4, 1));
      service.handleCommand(burst(3));
      const [first, second] = scene.particleSystems as ParticleSystem[];
      await vi.waitFor(() => expect(second!.isStarted()).toBe(true));
      frame();
      expect([first!.manualEmitCount, second!.manualEmitCount]).toEqual([3, 7]);
      expect(diagnostics).toEqual([]);

      service.handleCommand({ type: "setParticlePlaying", actorGuid: "fx", playing: true, restart: true });
      service.handleCommand(burst(5));
      service.handleCommand({ type: "setParticlePlaying", actorGuid: "fx", playing: false });
      service.handleCommand({ type: "setParticlePlaying", actorGuid: "fx", playing: true });
      await vi.waitFor(() => expect((scene.particleSystems[1] as ParticleSystem | undefined)?.isStarted()).toBe(true));
      frame();
      expect((scene.particleSystems as ParticleSystem[]).map((system) => system.manualEmitCount)).toEqual([-1, -1]);
    });

    it("targets one emitter slot, or every slot with -1", async () => {
      const { scene, service, assign, frame } = host();
      service.setLibrary(library({ a: basic(quiet), b: basic(quiet) }));
      assign();
      const [first, second] = scene.particleSystems as ParticleSystem[];
      await vi.waitFor(() => expect(second!.isStarted()).toBe(true));
      service.handleCommand(burst(4, 1));
      frame();
      expect([first!.manualEmitCount, second!.manualEmitCount]).toEqual([-1, 4]);
      first!.manualEmitCount = -1;
      second!.manualEmitCount = -1;
      service.handleCommand(burst(3, -1));
      service.handleCommand(burst(2, 7));
      frame();
      expect([first!.manualEmitCount, second!.manualEmitCount]).toEqual([3, 3]);
    });

    it("never starts a system: a component that is not playing ignores the burst with a debug-level note", async () => {
      const { scene, service, assign, frame, diagnostics } = host();
      service.setLibrary(library({ "em-1": basic(quiet) }));
      assign(1, false);
      const system = scene.particleSystems[0] as ParticleSystem;
      await vi.waitFor(() => expect(service.playbackState("fx", "particle-1")).toBe("ready-stopped"));
      service.handleCommand(burst(5));
      service.handleCommand(burst(5, undefined, "other"));
      frame();
      expect(system.isStarted()).toBe(false);
      expect(system.manualEmitCount).toBe(-1);
      expect(diagnostics.map((entry) => [entry.code, entry.severity])).toEqual([
        ["particle.burst_not_playing", "verbose"], ["particle.burst_not_playing", "verbose"],
      ]);
      // A draining bundle no longer emits either.
      service.handleCommand({ type: "setParticlePlaying", actorGuid: "fx", playing: true });
      await vi.waitFor(() => expect(system.isStarted()).toBe(true));
      service.handleCommand({ type: "setParticlePlaying", actorGuid: "fx", playing: false });
      service.handleCommand(burst(5));
      frame();
      expect(system.manualEmitCount).toBe(0);
    });
  });

  describe("parameters", () => {
    const assign = (parameters?: Record<string, number[]>) => ({ type: "assignParticle" as const, slotId: 1, actorGuid: "fx",
      componentId: "particle-1", particleSystemGuid: "sys-1", play: true, ...(parameters ? { parameters } : {}) });
    const set = (name: string, value: number[] | null) => ({ type: "setParticleParameter" as const, actorGuid: "fx", name, value });
    /** The default graph with Update Size = Intensity spliced into its spine. */
    const sizedGraph = graph("mat", (document) => {
      document.parameters = [{ id: "p1", name: "Intensity", type: "float", defaultValue: [0.5] }];
      document.nodes.push(
        { id: "intensity", type: "input.parameter", position: { x: 0, y: 0 }, properties: { parameterId: "p1", valueType: "float" } },
        { id: "size", type: "update.size", position: { x: 0, y: 0 }, properties: {} },
      );
      document.edges = document.edges.filter((edge) => edge.id !== "e-velocity-color");
      document.edges.push(
        { id: "e-velocity-size", sourceNodeId: "velocity", sourcePinId: "out", targetNodeId: "size", targetPinId: "particle" },
        { id: "e-size-color", sourceNodeId: "size", sourcePinId: "out", targetNodeId: "updateColor", targetPinId: "particle" },
        { id: "e-intensity-size", sourceNodeId: "intensity", sourcePinId: "out", targetNodeId: "size", targetPinId: "size" },
      );
    });
    const withDefaults = (base: ParticleLibrary, parameterDefaults: Record<string, number[]>): ParticleLibrary => ({
      ...base, systems: new Map([["sys-1", { ...base.systems.get("sys-1")!, parameterDefaults }]]),
    });
    const sizeAfterStep = (system: ParticleSystem) => {
      system.animate(true);
      return system.particles[0]?.size;
    };

    it("feeds a graph its component value, then on clearing the System default, before the next render", async () => {
      const { scene, service, frame } = host();
      service.setLibrary(withDefaults(library({ graph: sizedGraph }), { Intensity: [0.75] }));
      service.handleCommand(assign({ Intensity: [2] }));
      const system = scene.particleSystems[0] as ParticleSystem;
      await vi.waitFor(() => expect(system.isStarted()).toBe(true));
      for (let i = 0; i < 10; i += 1) system.animate(true);
      expect(sizeAfterStep(system)).toBeCloseTo(2, 6);
      service.handleCommand(set("Intensity", [3]));
      expect(sizeAfterStep(system)).toBeCloseTo(2, 6);
      frame();
      expect(sizeAfterStep(system)).toBeCloseTo(3, 6);
      service.handleCommand(set("Intensity", null));
      frame();
      expect(sizeAfterStep(system)).toBeCloseTo(0.75, 6);
    });

    it("keeps a value set while the bundle still prepares", async () => {
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => { finish = resolve; });
      const { scene, service, frame } = host({ ready: () => pending });
      service.setLibrary(library({ graph: sizedGraph }));
      service.handleCommand(assign());
      service.handleCommand(set("Intensity", [4]));
      frame();
      finish();
      const system = scene.particleSystems[0] as ParticleSystem;
      await vi.waitFor(() => expect(system.isStarted()).toBe(true));
      for (let i = 0; i < 10; i += 1) system.animate(true);
      expect(sizeAfterStep(system)).toBeCloseTo(4, 6);
    });

    const boundEmitter = basic({
      emitter: { capacity: 64 },
      spawn: { rate: { mode: "constant", value: 10 } },
      initialize: { lifetime: { mode: "constant", value: 2 }, speed: { mode: "constant", value: 4 }, size: { mode: "constant", value: 0.5 },
        color: { mode: "constant", color: [1, 1, 1, 1] } },
      forces: { gravity: { enabled: true, acceleration: [0, -9.81, 0] } },
      bindings: [
        { target: "spawn.rateScale", parameterName: "Rate" },
        { target: "init.lifetimeScale", parameterName: "Life" },
        { target: "init.speedScale", parameterName: "Speed" },
        { target: "init.sizeScale", parameterName: "Size" },
        { target: "init.colorTint", parameterName: "Tint" },
        { target: "forces.gravity", parameterName: "Gravity" },
      ],
    });

    it.each([false, true])("drives every Basic target from its parameters (GPU %s)", async (gpu) => {
      const { scene, service, frame } = host({ gpu });
      service.setLibrary(library({ "em-1": boundEmitter }));
      service.handleCommand(assign({ Rate: [3], Life: [0.5], Speed: [2], Size: [4], Tint: [1, 0, 0, 0.5], Gravity: [0, 0, -2] }));
      const system = scene.particleSystems[0] as ParticleSystem | GPUParticleSystem;
      expect(system instanceof GPUParticleSystem).toBe(gpu);
      const read = () => ({ rate: system.emitRate, life: [system.minLifeTime, system.maxLifeTime], speed: system.minEmitPower,
        size: system.maxSize, gravity: system.gravity.asArray(), color: system.getColorGradients()![0]!.color1.asArray() });
      expect(read()).toEqual({ rate: 30, life: [1, 1], speed: 8, size: 2, gravity: [0, 0, -2], color: [1, 0, 0, 0.5] });
      service.handleCommand(set("Speed", [0.5]));
      service.handleCommand(set("Tint", null));
      frame();
      expect(read()).toMatchObject({ speed: 2, color: [1, 1, 1, 1] });
    });

    it("rewrites a GPU system's gradient textures only when a tint changes, once per frame", async () => {
      const { scene, service, frame } = host({ gpu: true });
      service.setLibrary(library({ "em-1": boundEmitter }));
      service.handleCommand(assign());
      const system = scene.particleSystems[0] as GPUParticleSystem;
      const refresh = vi.spyOn(system as unknown as { refreshGradientTextures: () => void }, "refreshGradientTextures");
      for (let i = 0; i < 5; i += 1) {
        service.handleCommand(set("Rate", [i]));
        frame();
      }
      expect(refresh).not.toHaveBeenCalled();
      service.handleCommand(set("Tint", [0, 1, 0, 1]));
      service.handleCommand(set("Tint", [0, 0, 1, 1]));
      frame();
      expect(refresh).toHaveBeenCalledTimes(1);
      service.handleCommand(set("Tint", [0, 0, 1, 1]));
      frame();
      frame();
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(system.getColorGradients()![0]!.color1.asArray()).toEqual([0, 0, 1, 1]);
    });

    it("bakes a GPU system's colours above 1 as they are, not wrapped round in bytes, and bytes again once none is", async () => {
      const { scene, engine, service, frame } = host({ gpu: true });
      const baked: Array<{ type: number | undefined; red: number; green: number }> = [];
      const note = (data: unknown, type?: number) => {
        if (data instanceof Uint8Array || data instanceof Float32Array) baked.push({ type, red: data[0]!, green: data[1]! });
      };
      service.setLibrary(library({ "em-1": basic({ initialize: { color: { mode: "constant", color: [1, 0.5, 1, 1] } }, bindings: [{ target: "init.colorTint", parameterName: "Tint" }] }) }));
      const make = vi.spyOn(engine, "createRawTexture"), rewrite = vi.spyOn(engine, "updateRawTexture");
      service.handleCommand(assign());
      const system = scene.particleSystems[0] as GPUParticleSystem, texture = () => (system as unknown as { _colorGradientsTexture: RawTexture })._colorGradientsTexture;
      const reset = vi.spyOn(system, "reset");
      const tint = (value: number[]) => {
        make.mockClear();
        rewrite.mockClear();
        service.handleCommand(set("Tint", value));
        frame();
        for (const call of make.mock.calls) note(call[0], call[8]);
        for (const call of rewrite.mock.calls) note(call[1], call[5]);
        return { ...baked.pop()!, float: texture().textureType === Constants.TEXTURETYPE_FLOAT };
      };
      expect(tint([1, 0.5, 1, 1])).toMatchObject({ red: 255, green: 63, float: false });
      expect(tint([1.01, 1.01, 1, 1])).toMatchObject({ red: expect.closeTo(1.01, 5), green: expect.closeTo(0.505, 5), float: true });
      expect(tint([4, 1, 1, 1])).toMatchObject({ red: 4, green: 0.5, float: true });
      expect(tint([0.5, 1, 1, 1])).toMatchObject({ red: 127, green: 127, float: false });
      // The particles on screen stay.
      expect(reset).not.toHaveBeenCalled();
    });

    it("reports a parameter whose type differs between slots and keeps the later slot on its own default", async () => {
      const { scene, service, diagnostics } = host();
      const tintGraph = graph("mat", (document) => {
        Object.assign(document, sizedGraph.kind === "graph" ? structuredClone(sizedGraph.document) : {});
        document.parameters = [{ id: "p1", name: "Speed", type: "float", defaultValue: [0.5] }];
      });
      // The graph declares Speed first as a Float; a colour binding named Speed in slot 2 conflicts.
      const conflicting = basic({ bindings: [{ target: "init.colorTint", parameterName: "Speed" }] });
      service.setLibrary(library({ graph: tintGraph, "em-1": conflicting }));
      service.handleCommand(assign({ Speed: [9] }));
      expect(diagnostics.filter((entry) => entry.code === "particle.parameter_type_conflict")).toEqual([
        expect.objectContaining({ assetGuid: "sys-1", message: expect.stringContaining("slot 2") }),
      ]);
      const basicSystem = scene.particleSystems[1] as ParticleSystem;
      expect(basicSystem.getColorGradients()![0]!.color1.asArray()).toEqual([1, 1, 1, 1]);
    });

    it("applies an edited System default or binding live, keeping the running systems", async () => {
      const { scene, service } = host();
      const base = library({ "em-1": boundEmitter, graph: sizedGraph });
      service.setLibrary(base);
      service.handleCommand(assign());
      const [basicSystem, graphSystem] = scene.particleSystems as ParticleSystem[];
      await vi.waitFor(() => expect(graphSystem!.isStarted()).toBe(true));
      expect(service.updateLibrary(withDefaults(base, { Speed: [3], Intensity: [1.25] }))).toEqual({ tier: "live" });
      expect(scene.particleSystems).toEqual([basicSystem, graphSystem]);
      expect(basicSystem!.minEmitPower).toBe(12);
      for (let i = 0; i < 10; i += 1) graphSystem!.animate(true);
      expect(sizeAfterStep(graphSystem!)).toBeCloseTo(1.25, 6);
      // Renaming the graph parameter keeps its blocks: the default now reaches it under the new name.
      const renamed = graph("mat", (document) => {
        Object.assign(document, sizedGraph.kind === "graph" ? structuredClone(sizedGraph.document) : {});
        document.parameters = [{ id: "p1", name: "Heat", type: "float", defaultValue: [0.5] }];
      });
      expect(service.updateLibrary(withDefaults(library({ "em-1": boundEmitter, graph: renamed }), { Heat: [2] }))).toEqual({ tier: "live" });
      expect(scene.particleSystems).toEqual([basicSystem, graphSystem]);
      expect(sizeAfterStep(graphSystem!)).toBeCloseTo(2, 6);
    });
  });

  describe("effect scale (actor scale)", () => {
    /** World lengths are in engine units; the values below are written in metres. */
    const M = UNITS_PER_METRE;
    /** Box spawn, fixed speed, a size range, a size curve, Speed Limit and Gravity: every value the effect scale touches. */
    const scaled = (size: Record<string, unknown> = { mode: "range", min: 0.5 * M, max: 1 * M }) => basic({
      emitter: { capacity: 64 },
      spawn: { rate: { mode: "constant", value: 60 } },
      shape: { kind: "box", min: [-1 * M, 0, -1 * M], max: [1 * M, 0, 1 * M], direction1: [0, 1, 0], direction2: [0, 1, 0] },
      initialize: { lifetime: { mode: "constant", value: 2 }, speed: { mode: "constant", value: 3 * M }, size,
        scale: { enabled: true, x: { mode: "constant", value: 1.5 }, y: { mode: "range", min: 0.5, max: 2 } } },
      overLife: { speedLimit: { enabled: true, limit: { mode: "constant", value: 4 * M }, damping: 0.5 } },
      forces: { gravity: { enabled: true, acceleration: [0, -10 * M, 0] } },
    });
    const spaced = (base: ParticleLibrary, space: "world" | "local"): ParticleLibrary => ({
      ...base, systems: new Map([["sys-1", { ...base.systems.get("sys-1")!, space }]]),
    });
    type Native = ParticleSystem | GPUParticleSystem;
    const native = (system: Native) => ({
      size: [system.minSize, system.maxSize],
      scale: [system.minScaleX, system.maxScaleX, system.minScaleY, system.maxScaleY],
      sizeCurve: (system.getSizeGradients() ?? []).map((key) => [key.gradient, key.factor1]),
      speedLimit: (system.getLimitVelocityGradients() ?? []).map((key) => key.factor1),
      speed: [system.minEmitPower, system.maxEmitPower],
      gravity: system.gravity.asArray(),
    });
    const authored = { size: [0.5 * M, 1 * M], scale: [1.5, 1.5, 0.5, 2], sizeCurve: [], speedLimit: [4 * M], speed: [3 * M, 3 * M], gravity: [0, -10 * M, 0] };
    /** Whether `scaled` is `factor` × `unit` within float rounding, relative to the value's size. */
    const enlarged = (scaled: number, unit: number, factor: number) => Math.abs(scaled - unit * factor) <= 1e-9 * Math.max(M, Math.abs(unit * factor));

    it.each([false, true])("writes a World Space slot under an actor scaled 2 at twice the size, Gravity and Speed Limit, nothing else (GPU %s)", (gpu) => {
      const { scene, service, emitterMesh, assign } = host({ gpu });
      emitterMesh.scaling.setAll(2);
      service.setLibrary(library({ "em-1": scaled() }));
      assign();
      const system = scene.particleSystems[0] as Native;
      expect(system instanceof GPUParticleSystem).toBe(gpu);
      // Size, Gravity and Speed Limit double; speed and the shape stay authored, since Babylon's emitter matrix scales the
      // shape and the start direction (Speed) already.
      expect(native(system)).toEqual({ ...authored, scale: [3, 3, 1, 4], speedLimit: [8 * M], gravity: [0, -20 * M, 0] });
      expect(system.particleEmitterType).toMatchObject({ minEmitBox: { x: -1 * M, y: 0, z: -1 * M }, maxEmitBox: { x: 1 * M, y: 0, z: 1 * M } });
    });

    it("scales the size curve with the particle and shape and speed exactly once on the CPU", async () => {
      const { scene, service, emitterMesh, assign } = host();
      emitterMesh.scaling.setAll(2);
      const curve = scaled({ mode: "curve", keys: [{ t: 0, value: 1 * M }, { t: 1, value: 3 * M }] });
      if (curve.kind === "basic") {
        // Without forces, each particle keeps its start velocity.
        curve.payload.forces.gravity.enabled = false;
        curve.payload.overLife.speedLimit.enabled = false;
      }
      service.setLibrary(library({ "em-1": curve }));
      assign();
      const system = scene.particleSystems[0] as ParticleSystem;
      // The curve keys stay authored; Scale X and Y double every size the curve gives.
      expect(native(system)).toMatchObject({ sizeCurve: [[0, 1 * M], [1, 3 * M]], scale: [3, 3, 1, 4], speedLimit: [] });
      await vi.waitFor(() => expect(system.isStarted()).toBe(true));
      system.animate(true);
      for (let i = 0; i < 20; i += 1) system.animate(true);
      expect(system.particles.length).toBeGreaterThan(5);
      // Born in the box scaled to ±2 on X and Z, moving up at twice the speed: scaled once, by Babylon's emitter matrix.
      const reach = Math.max(...system.particles.map((particle) => Math.max(Math.abs(particle.position.x), Math.abs(particle.position.z))));
      expect(reach).toBeGreaterThan(1 * M);
      expect(reach).toBeLessThanOrEqual(2 * M * (1 + 1e-9));
      for (const particle of system.particles) {
        expect(particle.scale.x).toBe(3);
        expect(enlarged(particle.direction.length(), 3 * M, 2)).toBe(true);
      }
    });

    it.each([false, true])("keeps Speed Limit and Gravity authored in Local Space, where the emitter matrix scales both (Local Gravity %s)", (local) => {
      const { scene, service, emitterMesh, assign } = host();
      emitterMesh.scaling.setAll(2);
      const emitter = scaled();
      if (emitter.kind === "basic") emitter.payload.forces.gravity.local = local;
      service.setLibrary(spaced(library({ "em-1": emitter }), "local"));
      assign();
      expect(native(scene.particleSystems[0] as ParticleSystem)).toEqual({ ...authored, scale: [3, 3, 1, 4] });
    });

    it.each([false, true])("turns a Local Space slot's Gravity against its actor, and a Local Gravity edit applies to live particles (GPU %s)", (gpu) => {
      const { scene, service, emitterMesh, assign } = host({ gpu });
      emitterMesh.rotation.z = Math.PI / 2;
      const emitter = (local: boolean) => {
        const next = scaled();
        if (next.kind === "basic") next.payload.forces.gravity.local = local;
        return spaced(library({ "em-1": next }), "local");
      };
      service.setLibrary(emitter(false));
      assign();
      const system = scene.particleSystems[0] as Native;
      // The world's down seen by an actor whose Y points along the world's -X.
      expect(system.gravity.equalsWithEpsilon(new Vector3(-10 * M, 0, 0), 1e-6)).toBe(true);
      service.updateLibrary(emitter(true));
      expect(scene.particleSystems[0]).toBe(system);
      expect(system.gravity.asArray()).toEqual([0, -10 * M, 0]);
    });

    it("leaves every native value authored at scale 1, also when rotation makes the decomposed scale inexact", () => {
      const { scene, service, emitterMesh, assign } = host({ gpu: true });
      emitterMesh.rotation.set(0.3, 1.1, -0.7);
      service.setLibrary(library({ "em-1": scaled() }));
      assign();
      expect(native(scene.particleSystems[0] as Native)).toEqual(authored);
    });

    it.each([
      ["non-uniform 2 × 4 × 1 sizes by the geometric mean", [2, 4, 1], 2],
      ["a negative axis counts by magnitude", [-2, 2, 2], 2],
      ["zero draws nothing", [0, 3, 3], 0],
    ])("%s", (_name, scaling, factor) => {
      const { scene, service, emitterMesh, assign } = host();
      emitterMesh.scaling.fromArray(scaling as number[]);
      service.setLibrary(library({ "em-1": scaled() }));
      assign();
      const values = native(scene.particleSystems[0] as ParticleSystem);
      expect(values.scale).toEqual([1.5, 1.5, 0.5, 2].map((value) => value * (factor as number)));
      expect(values.speedLimit).toEqual([4 * M * (factor as number)]);
      expect(values.gravity).toEqual([0 * (factor as number), -10 * M * (factor as number), 0 * (factor as number)]);
    });

    /** `scaled()` with a Speed curve times a Speed Over Life curve: the plan's velocity gradient is their product. */
    const speedCurve = () => {
      const emitter = scaled();
      if (emitter.kind !== "basic") throw new Error("Expected a Basic emitter.");
      const payload = structuredClone(emitter.payload);
      payload.initialize.speed = { mode: "curve", keys: [{ t: 0, value: 4 * M }, { t: 0.5, value: 1 * M }, { t: 1, value: 2 * M }] };
      payload.overLife.velocity = { enabled: true, multiplier: { mode: "curve", keys: [{ t: 0, value: 1 }, { t: 1, value: 0.25 }] } };
      return { kind: "basic" as const, payload };
    };
    it.each([
      ["world", "constant Speed"], ["local", "constant Speed"], ["world", "a Speed curve with Speed Over Life"], ["local", "a Speed curve with Speed Over Life"],
    ] as const)("plays an exact enlargement on the CPU in %s Space with %s: every position at x2 is twice the x1 position", async (space, speed) => {
      const emitter = speed === "constant Speed" ? scaled() : speedCurve();
      if (speed !== "constant Speed" && emitter.kind === "basic") {
        // The curve reaches Babylon as a velocity gradient: unitless factors on the emitted direction.
        expect(emitter.payload.overLife.velocity.enabled).toBe(true);
      }
      /** Positions about the emitter after 10, 30 and 60 seeded steps at actor scale `scale`. */
      const run = async (scale: number) => {
        const { scene, service, emitterMesh, assign } = host();
        emitterMesh.scaling.setAll(scale);
        service.setLibrary(spaced(library({ "em-1": emitter }), space));
        assign();
        const system = scene.particleSystems[0] as ParticleSystem;
        if (speed !== "constant Speed") expect(system.getVelocityGradients()?.length).toBeGreaterThan(1);
        await vi.waitFor(() => expect(system.isStarted()).toBe(true));
        let seed = 7;
        const random = vi.spyOn(Math, "random").mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
        const snapshots: number[][][] = [];
        try {
          for (let frame = 1; frame <= 60; frame += 1) {
            system.animate(true);
            if (frame === 10 || frame === 30 || frame === 60) snapshots.push(system.particles.map((particle) => particle.position.asArray()));
          }
        } finally {
          random.mockRestore();
        }
        return snapshots;
      };
      const unit = await run(1);
      const doubled = await run(2);
      expect(unit.map((positions) => positions.length)).toEqual(doubled.map((positions) => positions.length));
      expect(unit[2]!.length).toBeGreaterThan(10);
      // Particles have moved, and at constant Speed gravity has bent the paths below the emitter by the last checkpoint
      // (the Speed curve's slowing gradient keeps them above it for this long).
      expect(Math.max(...unit[2]!.map((position) => position[1]!))).toBeGreaterThan(0.25 * M);
      if (speed === "constant Speed") expect(Math.min(...unit[2]!.map((position) => position[1]!))).toBeLessThan(0);
      unit.forEach((positions, checkpoint) => positions.forEach((position, index) => {
        expect(doubled[checkpoint]![index]!.every((value, axis) => enlarged(value, position[axis]!, 2))).toBe(true);
      }));
    });

    it("applies a scale change while playing from the next frame, without refreshing GPU gradients when only the size changes", () => {
      const { scene, service, emitterMesh, assign, frame } = host({ gpu: true });
      service.setLibrary(library({ "em-1": basic({ initialize: { size: { mode: "curve", keys: [{ t: 0, value: 1 * M }, { t: 1, value: 2 * M }] } } }) }));
      assign();
      const system = scene.particleSystems[0] as GPUParticleSystem;
      const refresh = vi.spyOn(system as unknown as { refreshGradientTextures: () => void }, "refreshGradientTextures");
      frame();
      emitterMesh.scaling.setAll(3);
      emitterMesh.computeWorldMatrix(true);
      // A new render id, as each rendered frame has: the emitter node recomputes its world matrix.
      scene.incrementRenderId();
      for (let i = 0; i < 3; i += 1) frame();
      expect([system.minScaleX, system.maxScaleX, system.minScaleY, system.maxScaleY]).toEqual([3, 3, 3, 3]);
      expect(system.getSizeGradients()!.map((key) => key.factor1)).toEqual([1 * M, 2 * M]);
      expect(refresh).not.toHaveBeenCalled();
    });

    it("refreshes a World Space Speed Limit's GPU gradient once per scale change", () => {
      const { scene, service, emitterMesh, assign, frame } = host({ gpu: true });
      service.setLibrary(library({ "em-1": scaled() }));
      assign();
      const system = scene.particleSystems[0] as GPUParticleSystem;
      const refresh = vi.spyOn(system as unknown as { refreshGradientTextures: () => void }, "refreshGradientTextures");
      emitterMesh.scaling.setAll(2);
      emitterMesh.computeWorldMatrix(true);
      // A new render id, as each rendered frame has: the emitter node recomputes its world matrix.
      scene.incrementRenderId();
      frame();
      frame();
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(native(system)).toMatchObject({ scale: [3, 3, 1, 4], speedLimit: [8 * M] });
    });

    it("draws a Particle Graph's particles at their birth scale, keeping the graph's own sizes authored", async () => {
      const { scene, service, emitterMesh, assign, frame } = host();
      emitterMesh.scaling.setAll(2);
      service.setLibrary(library({ graph: graph() }));
      assign();
      const system = scene.particleSystems[0] as ParticleSystem;
      await vi.waitFor(() => expect(system.isStarted()).toBe(true));
      const internals = system as unknown as {
        _appendParticleVertex: (index: number, particle: unknown, x: number, y: number) => void;
        _vertexData: Float32Array; _vertexBufferSize: number;
      };
      const drawnSize = (particle: (typeof system.particles)[number]) => {
        internals._appendParticleVertex(0, particle, 0, 0);
        return [internals._vertexData[8], internals._vertexData[9]];
      };
      for (let i = 0; i < 30 && !system.particles.length; i += 1) system.animate(true);
      const first = system.particles[0]!;
      const authoredSize = [first.scale.x * first.size, first.scale.y * first.size];
      expect(authoredSize[0]).toBeGreaterThan(0);
      expect(drawnSize(first)).toEqual(authoredSize.map((value) => expect.closeTo(value * 2, 6)));
      // Scale 3 from the next frame: new particles are born at 3, live ones keep 2.
      emitterMesh.scaling.setAll(3);
      emitterMesh.computeWorldMatrix(true);
      // A new render id, as each rendered frame has: the emitter node recomputes its world matrix.
      scene.incrementRenderId();
      frame();
      for (let i = 0; i < 30; i += 1) system.animate(true);
      const born = system.particles[system.particles.length - 1]!;
      expect(born).not.toBe(first);
      expect(drawnSize(born)).toEqual([born.scale.x * born.size, born.scale.y * born.size].map((value) => expect.closeTo(value * 3, 6)));
      if (system.particles.includes(first)) {
        expect(drawnSize(first)).toEqual([first.scale.x * first.size, first.scale.y * first.size].map((value) => expect.closeTo(value * 2, 6)));
      }
    });

    it("draws a rebuilt and a restarted Particle Graph slot at the actor's scale", async () => {
      const { scene, service, emitterMesh, assign } = host();
      emitterMesh.scaling.setAll(2);
      service.setLibrary(library({ graph: graph() }));
      assign();
      const drawnScale = async () => {
        const system = scene.particleSystems[scene.particleSystems.length - 1] as ParticleSystem;
        await vi.waitFor(() => expect(system.isStarted()).toBe(true));
        for (let i = 0; i < 30 && !system.particles.length; i += 1) system.animate(true);
        const particle = system.particles[0]!;
        const internals = system as unknown as { _appendParticleVertex: (index: number, particle: unknown, x: number, y: number) => void; _vertexData: Float32Array };
        internals._appendParticleVertex(0, particle, 0, 0);
        return internals._vertexData[8]! / (particle.scale.x * particle.size);
      };
      expect(await drawnScale()).toBeCloseTo(2, 5);
      // A compile-key change rebuilds only the graph slot on a new system.
      const before = scene.particleSystems[0];
      expect(service.updateLibrary(library({ graph: graph("mat", (document) => { document.settings.capacity = 300; }) })).tier).toBe("rebuild");
      expect(scene.particleSystems).not.toContain(before);
      expect(await drawnScale()).toBeCloseTo(2, 5);
      const rebuilt = scene.particleSystems[0];
      service.handleCommand({ type: "setParticlePlaying", actorGuid: "fx", componentId: "particle-1", playing: true, restart: true });
      expect(scene.particleSystems).not.toContain(rebuilt);
      expect(await drawnScale()).toBeCloseTo(2, 5);
    });

    it("keeps a Retrigger Overlap ghost's Basic values at the scale it was played at", async () => {
      const { scene, service, emitterMesh, assign, frame } = host();
      const once = basic({ emitter: { loop: "once", duration: 1 } });
      service.setLibrary(library({ "em-1": once }));
      emitterMesh.scaling.setAll(2);
      assign();
      const first = scene.particleSystems[0] as ParticleSystem;
      await vi.waitFor(() => expect(service.playbackState("fx", "particle-1")).toBe("playing"));
      emitterMesh.scaling.setAll(4);
      emitterMesh.computeWorldMatrix(true);
      // A new render id, as each rendered frame has: the emitter node recomputes its world matrix.
      scene.incrementRenderId();
      assign();
      frame();
      const second = scene.particleSystems.find((system) => system !== first) as ParticleSystem;
      expect(first.minScaleX).toBe(2);
      expect(second.minScaleX).toBe(4);
    });
  });
});


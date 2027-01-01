import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import "@babylonjs/core/Meshes/instancedMesh";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialModes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialModes";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { normalizeParticleEmitterPayload, type ParticleLibrary, type ParticleLibraryEmitter } from "@haptic/assets";
import { createDefaultParticleGraphDocument, withParticleSpawnPreset, type ParticleGraphDocument } from "@haptic/particle-graph";
import { PARTICLE_UPDATE_SPEED } from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { ParticleService, type ParticlePlaybackEndedReport } from "./particle-service";
import { participatesInShadows } from "./shadow-mesh-policy";

const cleanups: Array<() => void> = [];
// The stand-in Materials compile nothing and NullEngine never readies a readiness texture: a bound system is as ready
// to draw as a compiled one (a system starts once it is ready). A case about systems that are not ready yet sets this
// spy's answer itself.
beforeEach(() => { vi.spyOn(ParticleSystem.prototype, "isReady").mockReturnValue(true); });
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
  vi.restoreAllMocks();
});

const basic = (payload: Record<string, unknown> = {}) =>
  ({ kind: "basic" as const, payload: normalizeParticleEmitterPayload({ ...payload, render: { materialGuid: "material" } }) });

function libraryOf(emitters: Record<string, Record<string, unknown>> = { emitter: {} }): ParticleLibrary {
  return {
    emitters: new Map(Object.entries(emitters).map(([guid, payload]) => [guid, basic(payload)])),
    systems: new Map([["system", { emitterGuids: Object.keys(emitters), space: "world" as const, previewSkybox: true }]]),
  };
}

/** The default Particle Graph with a Material, edited by `edit`. */
function graphLibrary(edit?: (document: ParticleGraphDocument) => void): ParticleLibrary {
  const document = createDefaultParticleGraphDocument();
  document.materialGuid = "material";
  edit?.(document);
  const emitter: ParticleLibraryEmitter = { kind: "graph", document };
  return {
    emitters: new Map([["graph", emitter]]),
    systems: new Map([["system", { emitterGuids: ["graph"], space: "world" as const, previewSkybox: true }]]),
  };
}

/** Material leases whose readiness the test controls; `complete()` settles every pending lease. */
function fixture(pending = false, sceneForSlot?: (slot: number) => Scene | null, upload?: Promise<void> | (() => Promise<void> | undefined),
  statsScope: "global" | "local" = "global", slotHidden?: (slot: number) => boolean) {
  const host = createTestEngine();
  const release = vi.fn();
  let acquisitions = 0;
  const waiting: Array<() => void> = [];
  const diagnostics: Array<{ code: string }> = [];
  const ended: ParticlePlaybackEndedReport[] = [];
  const service = new ParticleService({ scene: host.scene, gpuSupported: false, sceneForSlot, statsScope, slotHidden,
    onPlaybackEnded: (report) => ended.push(report),
    acquireMaterial: (_guid, owner) => {
      acquisitions += 1;
      const resource = new NodeMaterial("controlled particle material", owner.scene);
      resource.mode = NodeMaterialModes.Particle;
      resource.createEffectForParticles = () => {};
      const ready = upload
        ? typeof upload === "function" ? upload() : upload
        : pending ? new Promise<void>((resolve) => waiting.push(resolve)) : undefined;
      return { key: "material:1", resource, ready, release: () => { release(); resource.dispose(); } };
    },
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
  });
  service.setLibrary(libraryOf());
  const assign = () => service.handleCommand({ type: "assignParticle", actorGuid: "actor", componentId: "particle", slotId: 1, particleSystemGuid: "system", play: true });
  const play = (playing: boolean) => service.handleCommand({ type: "setParticlePlaying", actorGuid: "actor", componentId: "particle", playing });
  /** One rendered frame for the service's per-frame work (NullEngine never simulates). */
  const frame = () => { host.scene.onBeforeRenderObservable.notifyObservers(host.scene); host.scene.onAfterRenderObservable.notifyObservers(host.scene); };
  const state = () => service.playbackState("actor", "particle");
  cleanups.push(() => { service.dispose(); host.scene.dispose(); host.engine.dispose(); });
  return { ...host, service, release, diagnostics, ended, assign, play, frame, state,
    acquisitions: () => acquisitions,
    complete: async () => { for (const resolve of waiting.splice(0)) resolve(); await new Promise((settled) => setTimeout(settled, 0)); } };
}

/** Advance native CPU simulation by `frames` × 1/60 s (the readiness texture never readies on NullEngine). */
function simulate(systems: readonly unknown[], frames: number): void {
  for (let i = 0; i < frames; i += 1) for (const system of systems) (system as ParticleSystem).animate(true);
}

/** Particles born in each of `frames` whole frames: the service's work before the draw, a step, its work after it. */
function births(scene: Scene, system: ParticleSystem, frames: number): number[] {
  return Array.from({ length: frames }, () => {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    const before = system.getActiveCount();
    system.animate(true);
    const born = system.getActiveCount() - before;
    scene.onAfterRenderObservable.notifyObservers(scene);
    return born;
  });
}

describe("particle incarnation and playback ownership", () => {
  it("cancels a delayed start on Stop and releases its lease", async () => {
    const f = fixture(true);
    f.assign();
    const old = f.scene.particleSystems[0] as ParticleSystem;
    const start = vi.spyOn(old, "start");
    f.play(false);
    await f.complete();
    expect(start).not.toHaveBeenCalled();
    expect(f.service.stats().playing).toBe(0);
    expect(f.release).toHaveBeenCalledTimes(1);
  });

  it("makes callbacks from a replaced same-key component inert", async () => {
    const f = fixture(true);
    f.assign();
    const old = f.scene.particleSystems[0] as ParticleSystem;
    const oldStart = vi.spyOn(old, "start");
    f.assign();
    const replacement = f.scene.particleSystems[0] as ParticleSystem;
    const start = vi.spyOn(replacement, "start");
    await f.complete();
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(oldStart).not.toHaveBeenCalled();
    expect(f.scene.particleSystems).toEqual([replacement]);
  });

  it("coalesces pending Play and leaves an already playing system untouched", async () => {
    const f = fixture(true);
    f.assign();
    const native = f.scene.particleSystems[0] as ParticleSystem;
    const start = vi.spyOn(native, "start");
    const reset = vi.spyOn(native, "reset");
    for (let i = 0; i < 100; i += 1) f.play(true);
    await f.complete();
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 100; i += 1) f.play(true);
    expect(start).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
    expect(f.release).not.toHaveBeenCalled();
  });

  it("keeps a synchronous start observer's Stop as the desired state", async () => {
    const f = fixture(true);
    f.assign();
    const observed = vi.fn(() => {
      expect(f.service.stats().playing).toBe(1);
      f.play(false);
    });
    f.scene.particleSystems[0]!.onStartedObservable.addOnce(observed);
    await f.complete();
    await vi.waitFor(() => expect(observed).toHaveBeenCalledOnce());
    expect(f.service.stats().playing).toBe(0);
  });

  it("keeps assignments and restarted runs frozen when prepared while paused", async () => {
    const f = fixture();
    f.service.setPaused(true);
    f.assign();
    const first = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(f.state()).toBe("playing"));
    const advance = (system: ParticleSystem) => {
      system.emitRate = 100;
      // Public prewarm stepping uses the same native CPU simulation without a GPU draw.
      for (let i = 0; i < 10; i += 1) system.animate(true);
    };
    advance(first);
    expect(first.getActiveCount()).toBe(0);
    f.service.setPaused(false);
    const preparedSpeed = first.updateSpeed;
    advance(first);
    expect(first.getActiveCount()).toBeGreaterThan(0);
    f.service.setPaused(true);
    f.play(false);
    f.play(true);
    // The drained-out first run overlaps as a ghost; the new run is the last system.
    const restarted = f.scene.particleSystems.at(-1) as ParticleSystem;
    expect(restarted).not.toBe(first);
    await vi.waitFor(() => expect(f.state()).toBe("playing"));
    advance(restarted);
    expect(restarted.getActiveCount()).toBe(0);
    f.service.setPaused(false);
    expect(restarted.updateSpeed).toBe(preparedSpeed);
    advance(restarted);
    expect(restarted.getActiveCount()).toBeGreaterThan(0);
  });

  it("keeps Pre Warm for a run prepared while paused", async () => {
    const f = fixture();
    f.service.setLibrary(libraryOf({ warm: { emitter: { prewarm: 1 }, spawn: { rate: { mode: "constant", value: 60 } },
      initialize: { lifetime: { mode: "constant", value: 2 } } } }));
    f.service.setPaused(true);
    f.assign();
    const system = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(f.state()).toBe("playing"));
    f.service.setPaused(false);
    // CPU prewarm runs inside start(): one second at 60 /s is in place before any frame.
    expect(system.getActiveCount()).toBeGreaterThan(50);
  });

  it("holds Pre Warm until the actor is placed, then runs it there with the parameters written meanwhile", async () => {
    const start = async (slotPosed?: (slot: number) => boolean) => {
      const host = createTestEngine();
      const owner = MeshBuilder.CreateBox("owner", {}, host.scene);
      const service = new ParticleService({ scene: host.scene, gpuSupported: false, slotPosed, resolveEmitter: () => owner,
        acquireMaterial: (_guid, lease) => {
          const resource = new NodeMaterial("prewarm test material", lease.scene);
          resource.mode = NodeMaterialModes.Particle;
          resource.createEffectForParticles = () => {};
          return { key: "material:1", resource, release: () => resource.dispose() };
        } });
      cleanups.push(() => { service.dispose(); host.scene.dispose(); host.engine.dispose(); });
      service.setLibrary(libraryOf({ campfire: { emitter: { prewarm: 1 }, spawn: { rate: { mode: "constant", value: 20 } },
        initialize: { lifetime: { mode: "constant", value: 2 } }, bindings: [{ target: "spawn.rateScale", parameterName: "Rate" }] } }));
      service.handleCommand({ type: "assignParticle", actorGuid: "actor", componentId: "particle", slotId: 1, particleSystemGuid: "system", play: true });
      await new Promise((settled) => setTimeout(settled, 0));
      const system = host.scene.particleSystems[0] as ParticleSystem;
      const frame = () => { host.scene.onBeforeRenderObservable.notifyObservers(host.scene); host.scene.onAfterRenderObservable.notifyObservers(host.scene); };
      return { service, owner, system, frame };
    };
    // A preview places nothing: its effect starts without a word about poses.
    expect((await start()).system.isStarted()).toBe(true);

    let placed = false;
    const f = await start(() => placed);
    for (let i = 0; i < 5; i += 1) f.frame();
    expect(f.system.isStarted()).toBe(false);
    f.owner.position.x = 5_000;
    f.owner.scaling.setAll(3);
    f.service.handleCommand({ type: "setParticleParameter", actorGuid: "actor", componentId: "particle", name: "Rate", value: [3] });
    placed = true;
    f.frame();
    expect(f.system.isStarted()).toBe(true);
    // One second at 3 × 20 a second.
    expect(Math.abs(f.system.getActiveCount() - 60)).toBeLessThanOrEqual(2);
    for (const particle of f.system.particles) expect(Math.abs(particle.position.x - 5_000)).toBeLessThan(2_000);
    expect([f.system.minScaleX, f.system.particles[0]!.scale.x]).toEqual([3, 3]);

    // Stopped or removed while it waits, it never starts.
    for (const end of [
      (service: ParticleService) => service.handleCommand({ type: "setParticlePlaying", actorGuid: "actor", componentId: "particle", playing: false }),
      (service: ParticleService) => service.handleCommand({ type: "despawn", slotId: 1, actorGuid: "actor" }),
    ]) {
      placed = false;
      const waiting = await start(() => placed);
      end(waiting.service);
      placed = true;
      for (let i = 0; i < 3; i += 1) waiting.frame();
      expect(waiting.system.isStarted()).toBe(false);
      expect(waiting.service.stats().systems).toBe(0);
      expect(waiting.service.needsFrames()).toBe(false);
    }
  });

  it("ignores an old Material rejection after a same-key successor starts", async () => {
    let reject!: (error: unknown) => void;
    const firstUpload = new Promise<void>((_resolve, fail) => { reject = fail; });
    let acquisitions = 0;
    const f = fixture(false, undefined, () => ++acquisitions === 1 ? firstUpload : undefined);
    f.assign();
    f.assign();
    const successor = f.scene.particleSystems[0]!;
    await vi.waitFor(() => expect(successor.isStarted()).toBe(true));
    reject(new Error("late old generation failure"));
    await Promise.resolve();
    expect(f.scene.particleSystems).toEqual([successor]);
    expect(f.diagnostics).toEqual([]);
    expect(f.release).toHaveBeenCalledTimes(1);
  });

  it("keeps an unavailable SceneLayer assignment pending in its intended owner", () => {
    const f = fixture(false, () => null);
    f.assign();
    expect(f.scene.particleSystems).toHaveLength(0);
    expect(f.scene.meshes.filter((mesh) => mesh.name.startsWith("particleEmitter:"))).toHaveLength(0);
  });

  it("selects GPU support from the owning engine even when another engine was created last", () => {
    const first = createTestEngine();
    const caps = first.engine.getCaps();
    vi.spyOn(first.engine, "getCaps").mockReturnValue({ ...caps, supportTransformFeedbacks: true });
    const second = new NullEngine();
    const service = new ParticleService({ scene: first.scene });
    cleanups.push(() => { service.dispose(); second.dispose(); first.scene.dispose(); first.engine.dispose(); });
    expect(service.stats().gpu).toBe(true);
  });

  it.each(["despawn", "reset", "layer-remove", "scene-dispose", "dispose"] as const)("cancels pending starts on %s", async (boundary) => {
    const f = fixture(true);
    f.assign();
    const old = f.scene.particleSystems[0] as ParticleSystem;
    const start = vi.spyOn(old, "start");
    if (boundary === "despawn") f.service.handleCommand({ type: "despawn", slotId: 1, actorGuid: "actor" });
    else if (boundary === "reset") f.service.resetSession();
    else if (boundary === "layer-remove") f.service.retireSlots((slot) => slot === 1);
    else if (boundary === "scene-dispose") f.scene.dispose();
    else f.service.dispose();
    await f.complete();
    expect(start).not.toHaveBeenCalled();
    expect(f.release).toHaveBeenCalledTimes(1);
    expect(f.service.stats().systems).toBe(0);
  });

  it("releases failed Material preparations and removes their custom scene-readiness checks", async () => {
    let reject!: (error: unknown) => void;
    const upload = new Promise<void>((_resolve, fail) => { reject = fail; });
    const f = fixture(false, undefined, upload);
    const add = vi.spyOn(f.scene, "addIsReadyCheck");
    const remove = vi.spyOn(f.scene, "removeIsReadyCheck");
    f.assign();
    reject(new Error("controlled compile failure"));
    await vi.waitFor(() => expect(f.diagnostics).toEqual([{ code: "particle.apply_failed", message: "A particle emitter could not start: controlled compile failure. Check its Material, or reopen it.", assetGuid: "emitter" }]));
    expect(f.scene.particleSystems).toHaveLength(0);
    expect(f.release).toHaveBeenCalledTimes(1);
    expect(remove.mock.calls.map(([check]) => check)).toEqual(add.mock.calls.map(([check]) => check));
    expect(f.service.stats().systems).toBe(0);
  });

  it("creates a missing owner when available and rebuilds instead of reparenting across scenes", () => {
    let intended: Scene | null = null;
    const f = fixture(false, () => intended);
    f.assign();
    const overlay = new Scene(f.engine);
    const parent = MeshBuilder.CreateBox("overlay-parent", {}, overlay);
    cleanups.push(() => overlay.dispose());
    intended = overlay;
    f.service.bindSlot(1, parent);
    const first = overlay.particleSystems[0]!;
    expect(first.emitter).toMatchObject({ parent });
    expect(first.getScene()).toBe(overlay);
    intended = f.scene;
    f.service.bindSlot(1, null);
    expect(overlay.particleSystems).toHaveLength(0);
    expect(f.scene.particleSystems).toHaveLength(1);
    expect(f.scene.particleSystems[0]).not.toBe(first);
    expect(f.release).toHaveBeenCalledTimes(1);
  });

  it("returns native systems, readiness textures, emitter geometry, observers and leases to the warmed baseline", async () => {
    const f = fixture();
    const before = { meshes: f.scene.meshes.length, geometry: f.scene.geometries.length, textures: f.scene.textures.length,
      before: f.scene.onBeforeRenderObservable.observers.length, after: f.scene.onAfterRenderObservable.observers.length };
    for (let i = 0; i < 200; i += 1) { f.assign(); f.service.resetSession(); }
    await vi.waitFor(() => expect(f.scene.onBeforeRenderObservable.observers.length).toBe(before.before));
    expect(f.scene.onAfterRenderObservable.observers.length).toBe(before.after);
    expect(f.scene.meshes).toHaveLength(before.meshes);
    expect(f.scene.geometries).toHaveLength(before.geometry);
    expect(f.scene.textures).toHaveLength(before.textures);
    expect(f.scene.particleSystems).toHaveLength(0);
    expect(f.acquisitions()).toBe(200);
    expect(f.release).toHaveBeenCalledTimes(200);
  });
});

describe("per-emitter lifecycle", () => {
  it("keeps the bundle playing while a looping slot runs after a Once slot finishes", async () => {
    const f = fixture();
    f.service.setLibrary(libraryOf({ flash: { emitter: { loop: "once", duration: 0.25 } }, smoke: {} }));
    f.assign();
    const [flash, smoke] = f.scene.particleSystems as ParticleSystem[];
    const flashStopped = vi.fn();
    const smokeStopped = vi.fn();
    flash!.onStoppedObservable.add(flashStopped);
    smoke!.onStoppedObservable.add(smokeStopped);
    await vi.waitFor(() => expect(smoke!.isStarted()).toBe(true));
    simulate([flash, smoke], 20);
    f.frame();
    expect(flashStopped).toHaveBeenCalledOnce();
    expect(smokeStopped).not.toHaveBeenCalled();
    expect(f.service.stats()).toMatchObject({ systems: 2, playing: 1 });
  });

  it("queues bursts after a rendered frame, restores rate emission, and keeps a drain muted", async () => {
    const f = fixture();
    f.service.setLibrary(libraryOf({ burst: { spawn: { rate: { mode: "constant", value: 0 },
      bursts: { enabled: true, entries: [{ time: 0, count: 8, cycles: 1, interval: 0.5 }] } } } }));
    f.assign();
    const system = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    f.frame();
    expect(system.manualEmitCount).toBe(8);
    simulate([system], 1);
    expect(system.getActiveCount()).toBe(8);
    f.frame();
    expect(system.manualEmitCount).toBe(-1);
    f.play(false);
    f.frame();
    f.frame();
    expect(system.manualEmitCount).toBe(0);
    expect(f.service.stats()).toMatchObject({ systems: 1, playing: 0 });
  });

  it("drains a System whose Once slots have all finished", async () => {
    const f = fixture();
    f.service.setLibrary(libraryOf({
      short: { emitter: { loop: "once", duration: 0.25 } },
      long: { emitter: { loop: "once", duration: 0.5 } },
    }));
    f.assign();
    const systems = [...f.scene.particleSystems] as ParticleSystem[];
    await vi.waitFor(() => expect(systems.every((system) => system.isStarted())).toBe(true));
    simulate(systems, 20);
    f.frame();
    expect(f.service.stats().playing).toBe(1);
    // Past the longer Duration plus the 1.2 s lifetime bound, every particle has died.
    simulate(systems, 120);
    f.frame();
    expect(f.scene.particleSystems).toHaveLength(0);
    expect(f.service.stats()).toMatchObject({ systems: 0, playing: 0 });
    // Released, not failed: the next Play prepares a new run.
    expect(f.state()).toBe("ready-stopped");
  });

  it("needs Scene frames while a run prepares, emits or drains, and not while paused or finished", async () => {
    const f = fixture(true);
    f.service.setLibrary(libraryOf({ flash: { emitter: { loop: "once", duration: 0.25 } } }));
    expect(f.service.needsFrames()).toBe(false);
    f.assign();
    expect(f.state()).toBe("preparing");
    expect(f.service.needsFrames()).toBe(true);

    await f.complete();
    await vi.waitFor(() => expect(f.state()).toBe("playing"));
    const system = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    // A freshly started emitter has no particles yet, but it still needs the render that creates them.
    expect(system.getActiveCount()).toBe(0);
    expect(f.service.needsFrames()).toBe(true);

    f.service.setPaused(true);
    expect(f.service.needsFrames()).toBe(false);
    f.service.setPaused(false);
    expect(f.service.needsFrames()).toBe(true);

    simulate([system], 150);
    f.frame();
    expect(f.state()).toBe("ready-stopped");
    expect(f.service.needsFrames()).toBe(false);
  });
});

describe("Particle Graph slot lifecycle", () => {
  it("never starts a graph slot whose Material readies after Stop", async () => {
    const f = fixture(true);
    f.service.setLibrary(graphLibrary());
    f.assign();
    const native = f.scene.particleSystems[0] as ParticleSystem;
    const start = vi.spyOn(native, "start");
    f.play(false);
    expect(f.scene.particleSystems).toHaveLength(0);
    await f.complete();
    expect(start).not.toHaveBeenCalled();
    expect(f.release).toHaveBeenCalledTimes(1);
    expect(f.service.stats()).toMatchObject({ systems: 0, graphSystems: 0 });
  });

  it("returns graph systems, their readiness textures, observers and leases to the baseline over 100 cycles", async () => {
    const f = fixture();
    f.service.setLibrary(graphLibrary());
    const before = { meshes: f.scene.meshes.length, textures: f.scene.textures.length, systems: f.scene.particleSystems.length,
      before: f.scene.onBeforeRenderObservable.observers.length, after: f.scene.onAfterRenderObservable.observers.length };
    for (let i = 0; i < 100; i += 1) {
      f.assign();
      expect(f.service.stats().graphSystems).toBe(1);
      f.service.resetSession();
    }
    await vi.waitFor(() => expect(f.scene.onBeforeRenderObservable.observers.length).toBe(before.before));
    expect(f.scene.onAfterRenderObservable.observers.length).toBe(before.after);
    expect(f.scene.meshes).toHaveLength(before.meshes);
    expect(f.scene.textures).toHaveLength(before.textures);
    expect(f.scene.particleSystems).toHaveLength(before.systems);
    expect(f.acquisitions()).toBe(100);
    expect(f.release).toHaveBeenCalledTimes(100);
  });

  it("drains a finished Once graph slot to its last live particle, then releases it", async () => {
    const f = fixture();
    f.service.setLibrary(graphLibrary((document) => {
      document.settings = { ...document.settings, loop: "once", duration: 0.25 };
      document.nodes = document.nodes.map((entry) => entry.id === "create" ? { ...entry, properties: { ...entry.properties, "default:lifetime": [0.5] } } : entry);
    }));
    f.assign();
    const system = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    simulate([system], 20);
    f.frame();
    // Stopped natively at 0.25 s, with particles still alive: the bundle is draining.
    expect(f.state()).toBe("draining");
    expect(f.scene.particleSystems).toEqual([system]);
    simulate([system], 40);
    f.frame();
    expect(f.scene.particleSystems).toHaveLength(0);
    expect(f.state()).toBe("ready-stopped");
    expect(f.release).toHaveBeenCalledTimes(1);
  });
});

describe("playback ended reports", () => {
  const assign = (generation: number, particleSystemGuid = "system") => ({ type: "assignParticle" as const, actorGuid: "actor",
    componentId: "particle", slotId: 1, particleSystemGuid, play: true, generation });
  const play = (playing: boolean, generation?: number) => ({ type: "setParticlePlaying" as const, actorGuid: "actor",
    componentId: "particle", playing, ...(generation !== undefined ? { generation } : {}) });
  const report = (generation: number, reason: ParticlePlaybackEndedReport["reason"]) =>
    ({ actorGuid: "actor", componentId: "particle", generation, reason });

  it("reports a finished Once system once, after its drain, with the generation of its Play", async () => {
    const f = fixture();
    f.service.setLibrary(libraryOf({ flash: { emitter: { loop: "once", duration: 0.25 } } }));
    f.service.handleCommand(assign(7));
    const system = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    simulate([system], 20);
    f.frame();
    expect(f.state()).toBe("draining");
    expect(f.ended).toEqual([]);
    simulate([system], 120);
    f.frame();
    f.frame();
    expect(f.state()).toBe("ready-stopped");
    expect(f.ended).toEqual([report(7, "finished")]);

    // Play again: the next finish reports the new generation.
    f.service.handleCommand(play(true, 8));
    const replay = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(replay.isStarted()).toBe(true));
    simulate([replay], 150);
    f.frame();
    expect(f.ended).toEqual([report(7, "finished"), report(8, "finished")]);
  });

  it("reports Stop as stopped once the drain ends, with the latest Play's generation", async () => {
    const f = fixture();
    f.service.handleCommand(assign(1));
    const system = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    // Play while playing changes nothing native but names the generation the end reports.
    f.service.handleCommand(play(true, 2));
    simulate([system], 10);
    f.service.handleCommand(play(false));
    f.frame();
    expect(f.state()).toBe("draining");
    expect(f.ended).toEqual([]);
    simulate([system], 120);
    f.frame();
    expect(f.ended).toEqual([report(2, "stopped")]);
  });

  it("starts a spawned one-shot once its programs are ready, plays it whole and reports it finished only after", async () => {
    // Its Material bound, its programs still link: Babylon draws nothing for it meanwhile, and a steady frame does not
    // wait for it, so its clock must not run either.
    const f = fixture();
    const ready = vi.spyOn(ParticleSystem.prototype, "isReady").mockReturnValue(false);
    f.service.setLibrary(libraryOf({ flash: { emitter: { loop: "once", duration: 0.25 } } }));
    f.service.handleCommand(assign(1));
    const system = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(f.state()).toBe("playing"));
    for (let frame = 0; frame < 30; frame += 1) {
      simulate([system], 1);
      f.frame();
    }
    expect([system.isStarted(), f.ended]).toEqual([false, []]);
    ready.mockReturnValue(true);
    f.frame();
    expect(system.isStarted()).toBe(true);
    // A quarter of a second of emission, then the drain: it ends after it ran, not while it waited.
    simulate([system], 10);
    f.frame();
    expect([f.state(), f.ended]).toEqual(["playing", []]);
    simulate([system], 150);
    f.frame();
    f.frame();
    expect(f.ended).toEqual([report(1, "finished")]);
  });

  it("starts a one-shot's bursts and Spawn Rate curve with its first frame, however long its programs took", async () => {
    const f = fixture();
    const ready = vi.spyOn(ParticleSystem.prototype, "isReady").mockReturnValue(false);
    const long = { lifetime: { mode: "constant", value: 9 } };
    f.service.setLibrary(libraryOf({
      bursts: { emitter: { loop: "once", duration: 0.5 }, initialize: long, spawn: { rate: { mode: "constant", value: 0 },
        bursts: { enabled: true, entries: [{ time: 0, count: 10 }, { time: 0.1, count: 20 }] } } },
      ramp: { emitter: { loop: "once", duration: 0.5 }, initialize: long, spawn: { rate: { mode: "curve", keys: [{ t: 0, value: 0 }, { t: 1, value: 600 }] } } },
    }));
    f.assign();
    const [bursts, ramp] = f.scene.particleSystems as ParticleSystem[];
    await vi.waitFor(() => expect(f.state()).toBe("playing"));
    births(f.scene, bursts!, 60);
    expect([bursts!.manualEmitCount, ramp!.emitRate]).toEqual([-1, 0]);
    ready.mockReturnValue(true);
    const born = births(f.scene, bursts!, 12);
    // Each burst comes out in the frame after its Time.
    expect(born.flatMap((count, frame) => (count ? [[frame, count]] : []))).toEqual([[1, 10], [7, 20]]);
    // 12 of the ramp's 30 frames.
    expect(ramp!.emitRate).toBeCloseTo(600 * 12 / 30, 3);
  });

  it("cancels a spawned effect whose actor is destroyed before its programs are ready, leaving nothing behind", async () => {
    const f = fixture();
    vi.spyOn(ParticleSystem.prototype, "isReady").mockReturnValue(false);
    const checks = (f.scene as unknown as { _isReadyChecks: unknown[] })._isReadyChecks;
    f.service.handleCommand(assign(1));
    const system = f.scene.particleSystems[0] as ParticleSystem;
    const start = vi.spyOn(system, "start");
    await vi.waitFor(() => expect(f.state()).toBe("playing"));
    f.frame();
    f.service.handleCommand({ type: "despawn", slotId: 1, actorGuid: "actor" });
    vi.spyOn(ParticleSystem.prototype, "isReady").mockReturnValue(true);
    for (let frame = 0; frame < 3; frame += 1) f.frame();
    expect({ started: start.mock.calls.length, systems: f.scene.particleSystems.length, released: f.release.mock.calls.length,
      checks: checks.length, ended: f.ended, needsFrames: f.service.needsFrames() })
      .toEqual({ started: 0, systems: 0, released: 1, checks: 0, ended: [], needsFrames: false });
  });

  it("reports Stop before preparation finished as stopped, and a bundle with no playable slot as failed", async () => {
    const pending = fixture(true);
    pending.service.handleCommand(assign(3));
    pending.service.handleCommand(play(false));
    expect(pending.ended).toEqual([report(3, "stopped")]);
    // A second Stop on a stopped component reports nothing.
    pending.service.handleCommand(play(false));
    expect(pending.ended).toHaveLength(1);

    const empty = fixture();
    empty.service.setLibrary({ emitters: new Map(), systems: new Map([["system", { emitterGuids: ["missing"], space: "world", previewSkybox: true }]]) });
    empty.service.handleCommand(assign(4));
    expect(empty.state()).toBe("failed");
    // An unknown Particle System never gets an entry but still ends the Play.
    empty.service.handleCommand({ ...assign(5, "unknown"), componentId: "other" });
    expect(empty.ended).toEqual([report(4, "failed"), { ...report(5, "failed"), componentId: "other" }]);
    // Stop on the failed bundle does not report again.
    empty.service.handleCommand(play(false));
    expect(empty.ended).toHaveLength(2);
  });

  it("plays a component whose last Play failed again, and reports every Play that fails", async () => {
    let compiles: () => Promise<void> = () => Promise.reject(new Error("the driver stalled"));
    const f = fixture(false, undefined, () => compiles());
    f.service.handleCommand(assign(1));
    await vi.waitFor(() => expect(f.ended).toEqual([report(1, "failed")]));
    f.service.handleCommand(play(true, 2));
    await vi.waitFor(() => expect(f.ended).toEqual([report(1, "failed"), report(2, "failed")]));
    expect(f.state()).toBe("failed");
    compiles = () => Promise.resolve();
    f.service.handleCommand(play(true, 3));
    await vi.waitFor(() => expect(f.state()).toBe("playing"));
    expect(f.ended).toHaveLength(2);
  });

  it("asks the library again on each Play of a component whose Particle System it lacked", async () => {
    const f = fixture();
    f.service.handleCommand(assign(1, "later"));
    f.service.handleCommand(play(true, 2));
    expect(f.ended).toEqual([report(1, "failed"), report(2, "failed")]);
    const library = libraryOf();
    f.service.setLibrary({ ...library, systems: new Map([["later", library.systems.get("system")!]]) });
    f.service.handleCommand(play(true, 3));
    await vi.waitFor(() => expect(f.state()).toBe("playing"));
    // Its actor gone, nothing is left to play.
    f.service.handleCommand(assign(4, "unknown"));
    f.service.handleCommand({ type: "despawn", slotId: 1, actorGuid: "actor" });
    f.service.handleCommand(play(true, 5));
    expect(f.ended.map((entry) => entry.generation)).toEqual([1, 2, 4]);
  });

  it("never reports for previews, Play's load warm-up, retire or despawn", async () => {
    const preview = fixture(false, undefined, undefined, "local");
    preview.service.setLibrary(libraryOf({ flash: { emitter: { loop: "once", duration: 0.25 } } }));
    preview.service.handleCommand(assign(1));
    const system = preview.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    simulate([system], 150);
    preview.frame();
    expect(preview.state()).toBe("ready-stopped");
    expect(preview.ended).toEqual([]);

    const play = fixture();
    // A spawnable System without a playable slot fails at the load, silently.
    play.service.setLibrary({ emitters: new Map(), systems: new Map([["system", { emitterGuids: ["missing"], space: "world", previewSkybox: true }]]) });
    play.service.prepareSpawnableSystems();
    play.service.releaseSpawnableSystems();
    play.service.setLibrary(libraryOf());
    play.service.handleCommand(assign(2));
    play.service.handleCommand({ ...assign(3), particleSystemGuid: null });
    play.service.handleCommand(assign(4));
    play.service.handleCommand({ type: "despawn", slotId: 1, actorGuid: "actor" });
    play.service.handleCommand(assign(5));
    play.service.resetSession();
    expect(play.ended).toEqual([]);
  });
});

describe("a hidden effect", () => {
  const assign = { type: "assignParticle" as const, actorGuid: "actor", componentId: "particle", slotId: 1, particleSystemGuid: "system", play: true, generation: 1 };
  async function hideable(payload: Record<string, unknown>, by: "actor" | "component" = "actor") {
    let hidden = false;
    const f = fixture(false, undefined, undefined, "global", () => hidden);
    f.service.setLibrary(libraryOf({ smoke: payload }));
    f.service.handleCommand(assign);
    const system = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    const run = (frames: number) => { for (let i = 0; i < frames; i += 1) { f.frame(); simulate([system], 1); } };
    const hide = (value: boolean) => {
      if (by === "actor") hidden = value;
      else f.service.handleCommand({ type: "setParticleHidden", slotId: 1, actorGuid: "actor", componentId: "particle", hidden: value });
    };
    return { ...f, system, run, hide };
  }

  it.each(["actor", "component"] as const)("draws and emits nothing until its %s shows, while the particles already out die", async (by) => {
    const f = await hideable({ spawn: { rate: { mode: "constant", value: 60 } }, initialize: { lifetime: { mode: "constant", value: 1 } } }, by);
    // The view's cull drops the particles of a hidden emitter.
    const drawn = () => (f.system.emitter as Mesh).isVisible;
    f.run(30);
    const out = f.system.getActiveCount();
    expect([drawn(), out > 20]).toEqual([true, true]);
    f.hide(true);
    f.run(1);
    const hiddenAt = f.system.getActiveCount();
    f.service.handleCommand({ type: "emitParticleBurst", actorGuid: "actor", count: 100 });
    f.run(15);
    expect([drawn(), f.system.getActiveCount()]).toEqual([false, hiddenAt]);
    f.run(60);
    expect([f.system.getActiveCount(), f.state(), f.ended]).toEqual([0, "playing", []]);
    f.hide(false);
    f.run(20);
    expect([drawn(), f.system.getActiveCount() > 10, f.system.getActiveCount() < 30]).toEqual([true, true, true]);
  });

  // Hidden for less and for longer than its particles live, and with a wait to become ready first, as for an actor's
  // first pose. A GPU system pre-warms in its first draw, so it does the same.
  it.each((["Basic Emitter", "Particle Graph"] as const).flatMap((kind) => ([[5, 2], [90, 0]] as const).map((run) => [kind, ...run] as const)))(
    "starts a %s hidden for its first %i frames, %i of them not ready, with its Pre Warm once it shows", async (kind, frames, unready) => {
      if (unready) vi.spyOn(ParticleSystem.prototype, "isReady").mockReturnValue(false);
      let hidden = true;
      const f = fixture(false, undefined, undefined, "global", () => hidden);
      f.service.setLibrary(kind === "Particle Graph" ? graphLibrary((document) => { document.settings.prewarm = 1; })
        : libraryOf({ campfire: { emitter: { prewarm: 1 }, spawn: { rate: { mode: "constant", value: 30 } }, initialize: { lifetime: { mode: "constant", value: 1 } } } }));
      f.service.handleCommand(assign);
      await new Promise((settled) => setTimeout(settled, 0));
      const system = f.scene.particleSystems[0] as ParticleSystem;
      for (let i = 0; i < frames; i += 1) {
        if (i === unready) vi.spyOn(ParticleSystem.prototype, "isReady").mockReturnValue(true);
        f.frame();
        simulate([system], 1);
      }
      expect([system.getActiveCount(), f.state()]).toEqual([0, "playing"]);
      hidden = false;
      f.frame();
      expect(system.getActiveCount()).toBeGreaterThan(15);
      const again = vi.spyOn(system, "start");
      f.frame();
      expect(again).not.toHaveBeenCalled();
    });

  it("starts from being shown, asked for by no frame before, when its Pre Warm waits for that", async () => {
    let hidden = true;
    const f = fixture(false, undefined, undefined, "global", () => hidden);
    f.service.setLibrary(libraryOf({ campfire: { emitter: { prewarm: 1 }, spawn: { rate: { mode: "constant", value: 30 } }, initialize: { lifetime: { mode: "constant", value: 1 } } } }));
    f.service.handleCommand(assign);
    await new Promise((settled) => setTimeout(settled, 0));
    f.frame();
    const service = f.service as unknown as { startWaitingSystems(): void };
    expect(allocatedBytesPerCall(() => service.startWaitingSystems())).toBeLessThan(8);
    hidden = false;
    f.frame();
    expect(f.scene.particleSystems[0]!.isStarted()).toBe(true);
  });

  it("starts an effect that is shown again before a frame found it hidden", async () => {
    let hidden = true;
    const f = fixture(false, undefined, undefined, "global", () => hidden);
    f.service.setLibrary(libraryOf({ campfire: { emitter: { prewarm: 1 } } }));
    f.service.handleCommand(assign);
    await new Promise((settled) => setTimeout(settled, 0));
    expect(f.state()).toBe("playing");
    hidden = false;
    f.frame();
    expect(f.scene.particleSystems[0]!.isStarted()).toBe(true);
  });

  it("ends and reports a one-shot that runs out unseen", async () => {
    const f = await hideable({ emitter: { loop: "once", duration: 0.25 }, initialize: { lifetime: { mode: "constant", value: 0.5 } } });
    f.hide(true);
    f.run(60);
    expect(f.state()).toBe("ready-stopped");
    expect(f.ended).toEqual([{ actorGuid: "actor", componentId: "particle", generation: 1, reason: "finished" }]);
  });
});

describe("simulation time scale", () => {
  const once = (duration: number) => libraryOf({ flash: { emitter: { loop: "once", duration }, spawn: { rate: { mode: "constant", value: 30 } },
    initialize: { lifetime: { mode: "constant", value: 0.1 } } } });

  it.each([[1, 120], [0.5, 240]] as const)("at %s finishes a 2 s Once System after %i frames", async (scale, frames) => {
    const f = fixture();
    f.service.setLibrary(once(2));
    f.service.handleCommand({ type: "setSimulationTimeScale", scale });
    f.assign();
    const system = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    simulate([system], frames - 2);
    f.frame();
    expect(f.state()).toBe("playing");
    simulate([system], 4);
    f.frame();
    expect(f.state()).toBe("draining");
  });

  it("keeps a burst schedule's relative timing on the scaled clock", async () => {
    const f = fixture();
    f.service.setLibrary(libraryOf({ burst: { spawn: { rate: { mode: "constant", value: 0 },
      bursts: { enabled: true, entries: [{ time: 0.5, count: 8, cycles: 1, interval: 1 }] } } } }));
    f.service.handleCommand({ type: "setSimulationTimeScale", scale: 0.5 });
    f.assign();
    const system = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    // Each rendered frame advances the emission clock by half of 1/60 s: the 0.5 s burst waits 60 frames.
    for (let frame = 0; frame < 59; frame += 1) f.frame();
    expect(system.manualEmitCount).toBe(-1);
    f.frame();
    f.frame();
    expect(system.manualEmitCount).toBe(8);
  });

  it("holds systems at scale 0 like pause, without pausing, and restores the authored speed", async () => {
    const f = fixture();
    f.assign();
    const system = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    const authored = system.updateSpeed;
    f.service.handleCommand({ type: "setSimulationTimeScale", scale: 0 });
    expect(system.updateSpeed).toBe(0);
    expect(system.paused).toBe(true);
    expect(f.service.needsFrames()).toBe(false);
    // Pause and unpause while at scale 0 keeps the systems held.
    f.service.setPaused(true);
    f.service.setPaused(false);
    expect(system.paused).toBe(true);
    f.service.handleCommand({ type: "setSimulationTimeScale", scale: 2 });
    expect(system.paused).toBe(false);
    expect(system.updateSpeed).toBeCloseTo(authored * 2, 12);
    // A scale set while paused applies on resume.
    f.service.setPaused(true);
    f.service.handleCommand({ type: "setSimulationTimeScale", scale: 0.5 });
    expect(system.updateSpeed).toBe(0);
    f.service.setPaused(false);
    expect(system.updateSpeed).toBeCloseTo(authored * 0.5, 12);
  });

  it("starts a run prepared at scale 0 when time resumes, with its full Pre Warm", async () => {
    const f = fixture();
    f.service.setLibrary(libraryOf({ warm: { emitter: { prewarm: 1 }, spawn: { rate: { mode: "constant", value: 60 } },
      initialize: { lifetime: { mode: "constant", value: 2 } } } }));
    f.service.handleCommand({ type: "setSimulationTimeScale", scale: 0 });
    f.assign();
    const system = f.scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(f.state()).toBe("playing"));
    expect(system.isStarted()).toBe(false);
    f.service.handleCommand({ type: "setSimulationTimeScale", scale: 0.25 });
    expect(system.isStarted()).toBe(true);
    // One authored second at 60 /s, not a quarter of it.
    expect(system.getActiveCount()).toBeGreaterThan(50);
    expect(system.updateSpeed).toBeCloseTo(PARTICLE_UPDATE_SPEED * 0.25, 12);
  });

  it.each([["input.system.time", 0.5], ["input.system.deltaTime", 1 / 120]] as const)(
    "slows a Particle Graph's %s with the scale", async (source, expected) => {
      const f = fixture();
      // Update Size reads the system value, spliced into the default graph's spine.
      f.service.setLibrary(graphLibrary((document) => {
        document.nodes.push(
          { id: "clock", type: source, position: { x: 0, y: 0 }, properties: {} },
          { id: "size", type: "update.size", position: { x: 0, y: 0 }, properties: {} },
        );
        document.edges = document.edges.filter((edge) => edge.id !== "e-velocity-color");
        document.edges.push(
          { id: "e-velocity-size", sourceNodeId: "velocity", sourcePinId: "out", targetNodeId: "size", targetPinId: "particle" },
          { id: "e-size-color", sourceNodeId: "size", sourcePinId: "out", targetNodeId: "updateColor", targetPinId: "particle" },
          { id: "e-clock-size", sourceNodeId: "clock", sourcePinId: "out", targetNodeId: "size", targetPinId: "size" },
        );
      }));
      f.service.handleCommand({ type: "setSimulationTimeScale", scale: 0.5 });
      f.assign();
      const system = f.scene.particleSystems[0] as ParticleSystem;
      await vi.waitFor(() => expect(system.isStarted()).toBe(true));
      simulate([system], 60);
      // 60 frames at half speed: half a second of Time, 1/120 s of Delta Time per frame.
      expect(system.particles.length).toBeGreaterThan(0);
      expect(system.particles[0]!.size).toBeCloseTo(expected, 3);
    });
});

describe("retrigger", () => {
  const assign = (retrigger?: "overlap" | "restart") => ({ type: "assignParticle" as const, actorGuid: "actor", componentId: "particle",
    slotId: 1, particleSystemGuid: "system", play: true, generation: 1, ...(retrigger ? { retrigger } : {}) });
  let generation = 1;
  const play = (restart = false) => ({ type: "setParticlePlaying" as const, actorGuid: "actor", componentId: "particle", playing: true,
    generation: ++generation, ...(restart ? { restart: true } : {}) });
  /** A one-shot that emits for 2 s; its particles live 2 s. */
  const oneShot = () => libraryOf({ flash: { emitter: { loop: "once", duration: 2 }, spawn: { rate: { mode: "constant", value: 30 } },
    initialize: { lifetime: { mode: "constant", value: 2 } } } });
  const startedSystem = async (f: ReturnType<typeof fixture>) => {
    const system = f.scene.particleSystems.at(-1) as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    simulate([system], 10);
    return system;
  };

  it("runs a ghost at the session time scale and holds it at scale 0", async () => {
    const f = fixture();
    f.service.setLibrary(oneShot());
    f.service.handleCommand(assign());
    const first = await startedSystem(f);
    const authored = first.updateSpeed;
    f.service.handleCommand(play());
    const second = await startedSystem(f);
    expect(f.scene.particleSystems).toEqual([first, second]);
    f.service.handleCommand({ type: "setSimulationTimeScale", scale: 0.5 });
    for (const system of [first, second]) expect(system.updateSpeed).toBeCloseTo(authored * 0.5, 12);
    f.service.handleCommand({ type: "setSimulationTimeScale", scale: 0 });
    expect(first.updateSpeed).toBe(0);
    expect(first.paused).toBe(true);
    f.service.handleCommand({ type: "setSimulationTimeScale", scale: 1 });
    expect(first.updateSpeed).toBeCloseTo(authored, 12);
    expect(first.paused).toBe(false);
  });

  it("keeps earlier one-shot runs on screen as ghosts on rapid Play, up to three, and cuts the oldest", async () => {
    const f = fixture();
    f.service.setLibrary(oneShot());
    f.service.handleCommand(assign());
    const runs = [await startedSystem(f)];
    for (let i = 0; i < 5; i += 1) {
      f.service.handleCommand(play());
      runs.push(await startedSystem(f));
    }
    // The current run plus the three newest ghosts; each ghost stopped emitting but keeps its particles.
    const kept = runs.slice(-4);
    expect(f.scene.particleSystems).toEqual(kept);
    for (const ghost of kept.slice(0, 3)) {
      expect((ghost as unknown as { _stopped: boolean })._stopped).toBe(true);
      expect(ghost.getActiveCount()).toBeGreaterThan(0);
    }
    expect((kept[3] as unknown as { _stopped: boolean })._stopped).toBe(false);
    expect(runs.slice(0, 2).every((cut) => !f.scene.particleSystems.includes(cut))).toBe(true);
    expect(f.service.stats()).toMatchObject({ systems: 4, playing: 1 });
    expect(f.state()).toBe("playing");
    // A ghost drains on its own and never reports; only the current run's end does.
    simulate(kept.slice(0, 3), 150);
    f.frame();
    expect(f.scene.particleSystems).toEqual([kept[3]]);
    expect(f.service.stats().systems).toBe(1);
    expect(f.ended).toEqual([]);
    // Pause holds ghosts too, and retire takes them with the bundle.
    f.service.handleCommand(play());
    const ghost = runs.at(-1)!;
    await startedSystem(f);
    f.service.setPaused(true);
    expect([ghost.updateSpeed, ghost.paused]).toEqual([0, true]);
    f.service.handleCommand({ type: "assignParticle", actorGuid: "actor", componentId: "particle", slotId: 1, particleSystemGuid: null });
    expect(f.scene.particleSystems).toEqual([]);
    expect(f.service.stats().systems).toBe(0);
  });

  it("leaves a looping run playing on Play, and overlaps a run that is draining", async () => {
    const f = fixture();
    f.service.handleCommand(assign());
    const looping = await startedSystem(f);
    f.service.handleCommand(play());
    expect(f.scene.particleSystems).toEqual([looping]);
    expect(looping.isStarted()).toBe(true);
    f.service.handleCommand({ type: "setParticlePlaying", actorGuid: "actor", componentId: "particle", playing: false });
    expect(f.state()).toBe("draining");
    f.service.handleCommand(play());
    const next = await startedSystem(f);
    expect(f.scene.particleSystems).toEqual([looping, next]);
    expect(f.service.stats().systems).toBe(2);
  });

  it("cuts what is on screen and starts again in Restart mode", async () => {
    const f = fixture();
    f.service.setLibrary(oneShot());
    f.service.handleCommand(assign("restart"));
    const first = await startedSystem(f);
    f.service.handleCommand(play());
    const second = await startedSystem(f);
    expect(f.scene.particleSystems).toEqual([second]);
    expect(first.getActiveCount()).toBe(0);
    // While it drains, Play cuts it too.
    f.service.handleCommand({ type: "setParticlePlaying", actorGuid: "actor", componentId: "particle", playing: false });
    f.service.handleCommand(play());
    const third = await startedSystem(f);
    expect(f.scene.particleSystems).toEqual([third]);
    expect(f.service.stats().systems).toBe(1);
  });

  it("restarts a looping run that is already playing, and cuts its ghosts, for Restart Particles", async () => {
    const f = fixture();
    f.service.setLibrary(libraryOf({ flash: { emitter: { loop: "once", duration: 2 } }, smoke: {} }));
    f.service.handleCommand(assign());
    const [flash, smoke] = f.scene.particleSystems as ParticleSystem[];
    await vi.waitFor(() => expect(smoke!.isStarted()).toBe(true));
    // A mixed bundle loops: Play keeps it.
    f.service.handleCommand(play());
    expect(f.scene.particleSystems).toEqual([flash, smoke]);
    f.service.handleCommand({ type: "setParticlePlaying", actorGuid: "actor", componentId: "particle", playing: false });
    f.service.handleCommand(play());
    await vi.waitFor(() => expect(f.state()).toBe("playing"));
    expect(f.scene.particleSystems).toHaveLength(4);
    f.service.handleCommand(play(true));
    await vi.waitFor(() => expect(f.state()).toBe("playing"));
    const restarted = [...f.scene.particleSystems] as ParticleSystem[];
    expect(restarted).toHaveLength(2);
    expect(restarted.some((system) => system === flash || system === smoke)).toBe(false);
    await vi.waitFor(() => expect(restarted.every((system) => system.isStarted())).toBe(true));
  });
});

describe("Noise Textures", () => {
  function noiseService(acquireTexture?: (guid: string) => { resource: unknown; key: string; ready?: Promise<void>; release(): void } | null) {
    const host = createTestEngine();
    const diagnostics: Array<{ code: string; assetGuid?: string }> = [];
    const service = new ParticleService({ scene: host.scene, gpuSupported: false,
      acquireMaterial: (_guid, owner) => {
        const resource = new NodeMaterial("noise test material", owner.scene);
        resource.mode = NodeMaterialModes.Particle;
        resource.createEffectForParticles = () => {};
        return { key: "material:1", resource, release: () => resource.dispose() };
      },
      ...(acquireTexture ? { acquireTexture: acquireTexture as never } : {}),
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic) });
    cleanups.push(() => { service.dispose(); host.scene.dispose(); host.engine.dispose(); });
    service.setLibrary(graphLibrary((document) => {
      document.nodes.push({ id: "noise", type: "update.noise", position: { x: 0, y: 0 }, properties: { textureGuid: "tex" } });
      document.edges = document.edges.filter((edge) => edge.id !== "e-velocity-color");
      document.edges.push(
        { id: "e-velocity-noise", sourceNodeId: "velocity", sourcePinId: "out", targetNodeId: "noise", targetPinId: "particle" },
        { id: "e-noise-color", sourceNodeId: "noise", sourcePinId: "out", targetNodeId: "updateColor", targetPinId: "particle" },
      );
    }));
    service.handleCommand({ type: "assignParticle", actorGuid: "actor", componentId: "particle", slotId: 1, particleSystemGuid: "system", play: true });
    return { service, diagnostics, scene: host.scene };
  }

  it("falls back to the built-in noise with a warning when the Texture cannot be acquired", () => {
    const { diagnostics } = noiseService();
    expect(diagnostics).toContainEqual(expect.objectContaining({ code: "particle.noise_texture_unavailable", assetGuid: "tex" }));
  });

  it("reads a Texture back once, after it is ready, and releases it", async () => {
    const release = vi.fn();
    const readPixels = vi.fn(async () => new Uint8Array(4 * 4 * 4).fill(255));
    const acquire = vi.fn(() => ({ key: "texture:tex", resource: { readPixels, getSize: () => ({ width: 4, height: 4 }) },
      ready: Promise.resolve(), release }));
    const { diagnostics } = noiseService(acquire);
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
    expect(acquire).toHaveBeenCalledTimes(1);
    expect(readPixels).toHaveBeenCalledTimes(1);
    expect(diagnostics.filter((entry) => entry.code === "particle.noise_texture_unavailable")).toEqual([]);
  });
});

describe("Mesh Shapes", () => {
  type Geometry = { positions: number[]; indices: number[] };
  function meshService(properties: Record<string, unknown>, options: {
    acquireModelGeometry?: (guid: string) => Promise<Geometry | null> | null;
    owner?: boolean | ((scene: Scene) => Mesh);
  } = {}) {
    const host = createTestEngine();
    const diagnostics: Array<{ code: string; assetGuid?: string }> = [];
    // The owning actor: a 20 m box, so particles born on it are far from the emitter.
    const owner = typeof options.owner === "function" ? options.owner(host.scene)
      : options.owner ? MeshBuilder.CreateBox("owner", { size: 2000 }, host.scene) : null;
    const service = new ParticleService({ scene: host.scene, gpuSupported: false,
      acquireMaterial: (_guid, lease) => {
        const resource = new NodeMaterial("mesh shape test material", lease.scene);
        resource.mode = NodeMaterialModes.Particle;
        resource.createEffectForParticles = () => {};
        return { key: "material:1", resource, release: () => resource.dispose() };
      },
      ...(options.acquireModelGeometry ? { acquireModelGeometry: options.acquireModelGeometry } : {}),
      ...(owner ? { resolveEmitter: () => owner } : {}),
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic) });
    cleanups.push(() => { service.dispose(); host.scene.dispose(); host.engine.dispose(); });
    service.setLibrary(graphLibrary((document) => {
      const shape = document.nodes.find((node) => node.id === "shape")!;
      shape.type = "shape.mesh";
      shape.properties = { source: "ownerMesh", modelGuid: null, useMeshNormals: true, useMeshColor: false, ...properties };
    }));
    service.handleCommand({ type: "assignParticle", actorGuid: "actor", componentId: "particle", slotId: 1, particleSystemGuid: "system", play: true });
    return { diagnostics, scene: host.scene };
  }
  /** Simulates a second and returns how far from the emitter the youngest particles are. */
  async function spawnDistances(scene: Scene): Promise<number[]> {
    const system = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(system.isStarted()).toBe(true));
    simulate([system], 60);
    return system.particles.filter((particle) => particle.age < 0.1).map((particle) => particle.position.length());
  }

  it("reports a Model it cannot load, once, and spawns at the emitter", async () => {
    const unavailable = meshService({ source: "model", modelGuid: "model-1" });
    expect(unavailable.diagnostics).toContainEqual(expect.objectContaining({ code: "particle.mesh_missing", assetGuid: "model-1" }));
    const empty = meshService({ source: "model", modelGuid: "model-2" }, { acquireModelGeometry: async () => null });
    const distances = await spawnDistances(empty.scene);
    expect(empty.diagnostics.filter((entry) => entry.code === "particle.mesh_missing")).toEqual([
      expect.objectContaining({ assetGuid: "model-2" }),
    ]);
    expect(distances.length).toBeGreaterThan(0);
    // The youngest particles have moved less than 2 m from the emitter.
    for (const distance of distances) expect(distance).toBeLessThan(200);
  });

  it("loads a Model's triangles once and spawns on them", async () => {
    // One triangle 10 m above the emitter.
    const acquire = vi.fn(async () => ({ positions: [0, 1000, 0, 100, 1000, 0, 0, 1000, 100], indices: [0, 1, 2] }));
    const { scene, diagnostics } = meshService({ source: "model", modelGuid: "model-1" }, { acquireModelGeometry: acquire });
    const distances = await spawnDistances(scene);
    expect(acquire).toHaveBeenCalledTimes(1);
    expect(acquire).toHaveBeenCalledWith("model-1");
    expect(distances.length).toBeGreaterThan(0);
    for (const distance of distances) expect(distance).toBeGreaterThan(800);
    expect(diagnostics.filter((entry) => entry.code === "particle.mesh_missing")).toEqual([]);
  });

  it("spawns on the owning actor's mesh", async () => {
    const { scene } = meshService({}, { owner: true });
    const distances = await spawnDistances(scene);
    expect(distances.length).toBeGreaterThan(0);
    // On the box's faces, 10 m from its centre or more.
    for (const distance of distances) expect(distance).toBeGreaterThan(800);
  });

  it("spawns on a pooled mesh of the actor, past its origin and helpers", async () => {
    const { scene, diagnostics } = meshService({}, { owner: (ownerScene) => {
      // A multi-component actor: a geometry-less origin, a collider outline, and its 20 m box drawn as a pool instance.
      const origin = new Mesh("actor-1", ownerScene);
      origin.metadata = { playActorOrigin: true };
      const outline = MeshBuilder.CreateBox("actor-1|collider", { size: 100 }, ownerScene);
      outline.metadata = { editorColliderVisual: true };
      outline.parent = origin;
      const leaf = MeshBuilder.CreateBox("instanceSource:box", { size: 2000 }, ownerScene).createInstance("actor-1|box:pooled");
      leaf.parent = origin;
      return origin;
    } });
    const distances = await spawnDistances(scene);
    expect(distances.length).toBeGreaterThan(0);
    for (const distance of distances) expect(distance).toBeGreaterThan(800);
    expect(diagnostics.filter((entry) => entry.code === "particle.mesh_missing")).toEqual([]);
  });
});

describe("Spawn Emitter", () => {
  /** A one-shot spark: 0.2 s of 30 /s, 0.1 s particles. */
  const spark = basic({ emitter: { loop: "once", duration: 0.2, capacity: 16 }, spawn: { rate: { mode: "constant", value: 30 } },
    initialize: { lifetime: { mode: "constant", value: 0.1 } } });
  /** The default graph with an always-firing Spawn Emitter spliced into its spine. */
  const firing = (properties: Record<string, unknown>) => (document: ParticleGraphDocument) => {
    document.nodes.push(
      { id: "spawn", type: "trigger.spawn", position: { x: 0, y: 0 }, properties: { emitterGuid: "spark", limit: 8, minInterval: 0, inheritVelocity: false, ...properties } },
      { id: "one", type: "const.float", position: { x: 0, y: 0 }, properties: { value: [1] } },
    );
    document.edges = document.edges.filter((edge) => edge.id !== "e-velocity-color");
    document.edges.push(
      { id: "e-velocity-spawn", sourceNodeId: "velocity", sourcePinId: "out", targetNodeId: "spawn", targetPinId: "particle" },
      { id: "e-spawn-color", sourceNodeId: "spawn", sourcePinId: "out", targetNodeId: "updateColor", targetPinId: "particle" },
      { id: "e-one-spawn", sourceNodeId: "one", sourcePinId: "out", targetNodeId: "spawn", targetPinId: "condition" },
    );
  };
  /** With `shared`, one Material per guid and instance key, held while any lease of it is, as the Material library keeps them. */
  function spawnService(edit: (document: ParticleGraphDocument) => void, extra: Record<string, ParticleLibraryEmitter> = { spark }, shared = false,
    moved: () => Scene | null = () => null) {
    const host = createTestEngine();
    const diagnostics: Array<{ code: string; assetGuid?: string }> = [];
    const leases: string[] = [];
    let held = 0;
    const materials = new Map<string, { resource: NodeMaterial; holders: number }>();
    const service = new ParticleService({ scene: host.scene, gpuSupported: false, sceneForSlot: () => moved() ?? host.scene,
      acquireMaterial: (guid, owner) => {
        const key = `${guid}|${owner.instanceKey}`;
        leases.push(key);
        let entry = shared ? materials.get(key) : undefined;
        if (!entry) {
          const resource = new NodeMaterial("spawn test material", owner.scene);
          resource.mode = NodeMaterialModes.Particle;
          resource.createEffectForParticles = () => {};
          entry = { resource, holders: 0 };
          if (shared) materials.set(key, entry);
        }
        const lent = entry;
        lent.holders += 1;
        held += 1;
        let released = false;
        return { key: `material:${key}`, resource: lent.resource, release: () => {
          if (released) return;
          released = true;
          held -= 1;
          lent.holders -= 1;
          if (lent.holders > 0) return;
          materials.delete(key);
          lent.resource.dispose();
        } };
      },
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic) });
    cleanups.push(() => { service.dispose(); host.scene.dispose(); host.engine.dispose(); });
    const library = graphLibrary(edit);
    service.setLibrary({ ...library, emitters: new Map([...library.emitters, ...Object.entries(extra)]) });
    service.handleCommand({ type: "assignParticle", actorGuid: "actor", componentId: "particle", slotId: 1, particleSystemGuid: "system", play: true });
    const frame = () => { host.scene.onBeforeRenderObservable.notifyObservers(host.scene); host.scene.onAfterRenderObservable.notifyObservers(host.scene); };
    return { service, scene: host.scene, diagnostics, leases, frame, held: () => held };
  }
  const spawnedNodes = (scene: Scene) => scene.meshes.filter((mesh) => mesh.name.startsWith("particleSpawn:"));
  /** Renders `frames` frames: simulation, then the service's after-render work, then microtasks. */
  async function run(scene: Scene, frame: () => void, frames: number) {
    for (let i = 0; i < frames; i += 1) {
      simulate(scene.particleSystems, 1);
      frame();
      await new Promise((settled) => setTimeout(settled, 0));
    }
  }
  /** Renders frames until `done` (at most two seconds of them). */
  async function until(scene: Scene, frame: () => void, done: () => boolean) {
    for (let i = 0; i < 120 && !done(); i += 1) await run(scene, frame, 1);
    expect(done()).toBe(true);
  }

  it("plays the Emitter at the particle after the frame, within Limit, counted in the stats and held by one Material", async () => {
    const { service, scene, frame, leases } = spawnService(firing({ limit: 2 }));
    const parent = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(parent.isStarted()).toBe(true));
    // The slot's Material, and the spark's, held while the slot plays.
    expect(leases).toHaveLength(2);
    simulate([parent], 5);
    expect(spawnedNodes(scene)).toHaveLength(0);
    frame();
    expect(spawnedNodes(scene)).toHaveLength(2);
    // Like a slot's emitter, a spawned one's geometry-less anchor stays out of shadows: as a caster it would refresh
    // the shadow maps every frame it lives.
    expect(spawnedNodes(scene).map(participatesInShadows)).toEqual([false, false]);
    expect(scene.particleSystems).toHaveLength(3);
    expect(service.stats().systems).toBe(3);
    expect(leases).toHaveLength(4);
    await until(scene, frame, () => scene.particleSystems.slice(1).every((system) => system.isStarted()));
    // Limit 2 holds while both play.
    expect(spawnedNodes(scene)).toHaveLength(2);
  });

  it("emits a spawned Emitter's burst when one frame is longer than its Duration", async () => {
    const flash = basic({ emitter: { loop: "once", duration: 0.05 }, initialize: { lifetime: { mode: "constant", value: 9 } },
      spawn: { rate: { mode: "constant", value: 0 }, bursts: { enabled: true, entries: [{ time: 0, count: 12 }] } } });
    const { scene, frame } = spawnService(firing({ limit: 1 }), { spark: flash });
    await vi.waitFor(() => expect(scene.particleSystems[0]!.isStarted()).toBe(true));
    scene.getAnimationRatio = () => 6;
    const spawned = () => scene.particleSystems[1] as ParticleSystem | undefined;
    await until(scene, frame, () => (spawned()?.getActiveCount() ?? 0) > 0);
    expect(spawned()!.getActiveCount()).toBe(12);
    await until(scene, frame, () => spawned()!.isStopping());
  });

  it("emits none of a spawned Emitter's burst once its component is hidden", async () => {
    const flash = basic({ emitter: { loop: "once", duration: 0.5 }, initialize: { lifetime: { mode: "constant", value: 9 } },
      spawn: { rate: { mode: "constant", value: 0 }, bursts: { enabled: true, entries: [{ time: 0, count: 12 }] } } });
    const { service, scene, frame } = spawnService(firing({ limit: 1 }), { spark: flash });
    await vi.waitFor(() => expect(scene.particleSystems[0]!.isStarted()).toBe(true));
    const spawned = () => scene.particleSystems[1] as ParticleSystem | undefined;
    // Its burst waits for the frame that hides it.
    await until(scene, frame, () => (spawned()?.manualEmitCount ?? 0) > 0);
    service.handleCommand({ type: "setParticleHidden", slotId: 1, actorGuid: "actor", componentId: "particle", hidden: true });
    expect(births(scene, spawned()!, 5)).toEqual([0, 0, 0, 0, 0]);
  });

  it("plays a spawned Emitter at the scale of the slot that spawned it", async () => {
    const { scene, frame } = spawnService(firing({ limit: 1 }));
    const parent = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(parent.isStarted()).toBe(true));
    const emitterNode = scene.meshes.find((mesh) => mesh.name.startsWith("particleEmitter:"))!;
    emitterNode.scaling.set(2, -2, 2);
    // A new render id, as each rendered frame has: the slot's node recomputes its world matrix in the frame's pass.
    scene.incrementRenderId();
    simulate([parent], 5);
    frame();
    const [node] = spawnedNodes(scene);
    expect(node!.scaling.asArray()).toEqual([2, 2, 2]);
    const spawned = scene.particleSystems[1] as ParticleSystem;
    // The spark's Scale X and Y (1) double with it.
    expect([spawned.minScaleX, spawned.maxScaleX, spawned.minScaleY, spawned.maxScaleY]).toEqual([2, 2, 2, 2]);
  });

  it("binds each spawn's Material at once once the trigger has warmed it: no readiness check joins the Scene for a spawn", async () => {
    const { scene, frame } = spawnService(firing({ limit: 2 }), { spark }, true);
    const parent = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(parent.isStarted()).toBe(true));
    const checks = vi.spyOn(scene, "addIsReadyCheck");
    simulate([parent], 5);
    frame();
    expect(scene.particleSystems).toHaveLength(3);
    await until(scene, frame, () => scene.particleSystems.slice(1).every((system) => system.isStarted()));
    expect(checks).not.toHaveBeenCalled();
  });

  it("waits Min Interval of simulated time, runs one Duration, drains and is disposed", async () => {
    const { service, scene, frame } = spawnService(firing({ minInterval: 60 }));
    const parent = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(parent.isStarted()).toBe(true));
    await until(scene, frame, () => spawnedNodes(scene).length === 1);
    const instance = scene.particleSystems[1] as ParticleSystem;
    await until(scene, frame, () => instance.isStarted());
    await run(scene, frame, 30);
    // 0.2 s of emission and 0.1 s particles: gone after 0.5 s, and Min Interval allows no other.
    expect(spawnedNodes(scene)).toHaveLength(0);
    expect(scene.particleSystems).toEqual([parent]);
    expect(service.stats().systems).toBe(1);
  });

  it("gives a spawned Particle Graph and a spawned Basic emitter the component's and the System's parameter values", async () => {
    const pulse = createDefaultParticleGraphDocument();
    pulse.materialGuid = "material";
    pulse.settings = { ...pulse.settings, loop: "once", duration: 1 };
    pulse.parameters = [{ id: "speed", name: "Speed", type: "float", defaultValue: [1] }, { id: "life", name: "Life", type: "float", defaultValue: [1] }];
    for (const [id, pin] of [["speed", "emitPower"], ["life", "lifetime"]] as const) {
      pulse.nodes.push({ id, type: "input.parameter", position: { x: 0, y: 0 }, properties: { parameterId: id, valueType: "float" } });
      pulse.edges.push({ id: `e-${id}`, sourceNodeId: id, sourcePinId: "out", targetNodeId: "create", targetPinId: pin });
    }
    for (const [emitter, read] of [
      [{ kind: "graph", document: pulse } as ParticleLibraryEmitter, (system: ParticleSystem) => { const [particle] = system.particles; return [particle!.direction.length(), particle!.lifeTime]; }],
      [basic({ emitter: { loop: "once", duration: 1, capacity: 16 }, spawn: { rate: { mode: "constant", value: 60 } }, initialize: { lifetime: { mode: "constant", value: 1 } },
        bindings: [{ target: "init.lifetimeScale", parameterName: "Life", defaultValue: [1] }] }), (system: ParticleSystem) => [250, system.particles[0]!.lifeTime]],
    ] as const) {
      const { service, scene, frame } = spawnService(firing({ limit: 1 }), { spark: emitter as ParticleLibraryEmitter });
      const first = scene.particleSystems[0] as ParticleSystem;
      await vi.waitFor(() => expect(first.isStarted()).toBe(true));
      service.handleCommand({ type: "setParticleParameter", actorGuid: "actor", componentId: "particle", name: "Speed", value: [250] });
      service.handleCommand({ type: "setParticleParameter", actorGuid: "actor", componentId: "particle", name: "Life", value: [3] });
      const parent = scene.particleSystems[0] as ParticleSystem;
      await until(scene, frame, () => scene.particleSystems.some((system) => system !== parent && (system as ParticleSystem).particles.length > 0));
      const [speed, life] = read(scene.particleSystems.find((system) => system !== parent) as ParticleSystem);
      expect(speed).toBeCloseTo(250, 3);
      expect(life).toBeCloseTo(3, 5);
    }
  });

  it("moves a spawn with Inherit Velocity", async () => {
    const { scene, frame } = spawnService(firing({ inheritVelocity: true, minInterval: 60 }));
    const parent = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(parent.isStarted()).toBe(true));
    await until(scene, frame, () => spawnedNodes(scene).length === 1);
    const [node] = spawnedNodes(scene);
    const start = node!.position.clone();
    await run(scene, frame, 5);
    expect(node!.position.subtract(start).length()).toBeGreaterThan(0);
    expect(scene.particleSystems.length).toBe(2);
  });

  it("stops at two levels below the effect when a graph spawns itself, and cuts every spawn on retire", async () => {
    const { scene, frame, diagnostics, service } = spawnService(firing({ emitterGuid: "graph", limit: 1, minInterval: 60 }), {});
    const parent = scene.particleSystems[0] as ParticleSystem;
    await vi.waitFor(() => expect(parent.isStarted()).toBe(true));
    await until(scene, frame, () => spawnedNodes(scene).length === 2);
    await run(scene, frame, 6);
    // The effect, its spawn, and that spawn's spawn; the third level spawns nothing.
    expect(spawnedNodes(scene)).toHaveLength(2);
    expect(diagnostics).toContainEqual(expect.objectContaining({ code: "particle.spawn_depth", assetGuid: "graph" }));
    service.handleCommand({ type: "assignParticle", actorGuid: "actor", componentId: "particle", slotId: 1, particleSystemGuid: null });
    expect(spawnedNodes(scene)).toHaveLength(0);
    expect(scene.particleSystems).toEqual([]);
  });

  /** Rockets: a one-shot graph of a few particles in 0.13 s, each dying after 0.5 s and spawning a spark there. */
  const rockets = (properties: Record<string, unknown> = {}) => (document: ParticleGraphDocument) => {
    firing({ limit: 64, ...properties })(document);
    Object.assign(document, withParticleSpawnPreset(document, "spawn", "death"));
    document.settings = { ...document.settings, loop: "once", duration: 0.13 };
    const create = document.nodes.find((node) => node.id === "create")!;
    create.properties = { ...create.properties, "default:emitRate": [30], "default:lifetime": [0.5] };
  };
  /** The rockets, a count of every spark they spawn, and their component's commands. */
  function launch(properties?: Record<string, unknown>, moved?: () => Scene | null) {
    const f = spawnService(rockets(properties), { spark }, false, moved);
    const sparks = new Set<unknown>();
    f.scene.onNewMeshAddedObservable.add((mesh) => { if (mesh.name.startsWith("particleSpawn:")) sparks.add(mesh); });
    const target = { actorGuid: "actor", componentId: "particle" };
    return { ...f, sparks, state: () => f.service.playbackState("actor", "particle"),
      run: (frames: number) => run(f.scene, f.frame, frames),
      play: (playing: boolean) => f.service.handleCommand({ type: "setParticlePlaying", ...target, playing }),
      assign: (guid: string | null) => f.service.handleCommand({ type: "assignParticle", ...target, slotId: 1, particleSystemGuid: guid, play: true }),
      /** What a visual change on the actor does: its new visual root is bound to the slot. */
      changeVisual: () => f.service.bindSlot(1, MeshBuilder.CreateBox("visual", {}, f.scene)) };
  }

  it("spawns for every particle that dies after the emitter stopped, the last one included", async () => {
    const f = launch();
    await f.run(20);
    expect(f.state()).toBe("draining");
    const flying = (f.scene.particleSystems[0] as ParticleSystem).getActiveCount();
    expect(flying).toBeGreaterThan(1);
    expect(f.sparks.size).toBe(0);
    await f.run(40);
    expect(f.sparks.size).toBe(flying);
  });

  it("goes on spawning for the particles of a run that a new Play overlaps", async () => {
    const alone = launch();
    await alone.run(120);
    expect(alone.sparks.size).toBeGreaterThan(1);
    expect(alone.held()).toBe(0);
    // Played again while the first rockets fly, after the emitter stopped and while it still runs.
    for (const frames of [20, 6]) {
      const f = launch();
      await f.run(frames);
      const first = f.scene.particleSystems[0] as ParticleSystem;
      const flying = first.getActiveCount();
      expect(flying).toBeGreaterThan(1);
      f.play(true);
      expect(first.isStopping() || !first.isAlive()).toBe(true);
      await f.run(120);
      expect(f.sparks.size).toBe(flying + alone.sparks.size);
      expect(f.scene.particleSystems).toEqual([]);
      expect(f.held()).toBe(0);
    }
  });

  it("spaces spawns by Min Interval on the clock of the particles still alive once the emitter has stopped", async () => {
    // Particles die 1/30 s apart, all of them after the emitter stopped: 0.05 s lets every second one spawn.
    const every = launch();
    await every.run(120);
    const spaced = launch({ minInterval: 0.05 });
    await spaced.run(120);
    expect(spaced.sparks.size).toBe(Math.ceil(every.sparks.size / 2));
    const once = launch({ minInterval: 60 });
    await once.run(120);
    expect(once.sparks.size).toBe(1);
  });

  it("leaves the sparks of a finished effect, and does not build it again, when its actor's visual changes", async () => {
    const f = launch();
    // Sparks play 0.2 s, then fade for 0.1 s.
    await until(f.scene, f.frame, () => f.state() === "ready-stopped" && f.sparks.size > 0);
    const playing = [...f.scene.particleSystems];
    const leased = f.leases.length;
    expect(playing.length).toBeGreaterThan(0);
    f.changeVisual();
    f.changeVisual();
    expect(f.scene.particleSystems).toEqual(playing);
    expect(f.leases).toHaveLength(leased);
    expect(f.state()).toBe("ready-stopped");
    await f.run(60);
    expect(f.scene.particleSystems).toEqual([]);
    expect(f.held()).toBe(0);
    // It still plays again.
    f.play(true);
    await f.run(20);
    expect(f.state()).toBe("draining");
  });

  it("keeps the overlapped run of a stopped effect when its actor's visual changes", async () => {
    const f = launch();
    await f.run(20);
    const flying = f.scene.particleSystems[0]!;
    f.play(true);
    f.play(false);
    f.changeVisual();
    expect(f.scene.particleSystems).toContain(flying);
  });

  it("cuts a finished effect's sparks when its actor moves to another Scene, and plays there on the next Play", async () => {
    let intended: Scene | null = null;
    const f = launch({}, () => intended);
    await until(f.scene, f.frame, () => f.state() === "ready-stopped" && f.sparks.size > 0);
    const overlay = new Scene(f.scene.getEngine());
    cleanups.push(() => overlay.dispose());
    intended = overlay;
    f.service.bindSlot(1, null);
    expect(f.scene.particleSystems).toEqual([]);
    expect(overlay.particleSystems).toEqual([]);
    expect(f.held()).toBe(0);
    f.play(true);
    expect(overlay.particleSystems).toHaveLength(1);
    f.service.bindSlot(1, null);
    expect(overlay.particleSystems).toHaveLength(1);
  });

  it("ends and reports a draining run whose actor moves to another Scene, without building it there", async () => {
    let intended: Scene | null = null;
    const f = fixture(false, () => intended ?? f.scene);
    f.assign();
    await vi.waitFor(() => expect((f.scene.particleSystems[0] as ParticleSystem).isStarted()).toBe(true));
    simulate(f.scene.particleSystems, 30);
    f.play(false);
    expect(f.state()).toBe("draining");
    const overlay = new Scene(f.engine);
    cleanups.push(() => overlay.dispose());
    intended = overlay;
    f.service.bindSlot(1, null);
    expect([...f.scene.particleSystems, ...overlay.particleSystems]).toEqual([]);
    expect(f.ended).toEqual([expect.objectContaining({ reason: "stopped" })]);
  });

  it("does not build a failed effect again, or report it again, when its actor's visual changes", () => {
    const f = fixture();
    f.service.setLibrary({ emitters: new Map(), systems: new Map([["system", { emitterGuids: ["gone"], space: "world" as const, previewSkybox: true }]]) });
    f.assign();
    expect(f.state()).toBe("failed");
    f.service.bindSlot(1, null);
    f.service.bindSlot(1, null);
    expect(f.ended).toHaveLength(1);
    expect(f.diagnostics).toHaveLength(1);
  });

  /** An effect's life: how to bring it to each state, and the systems it then holds. */
  const states: Record<string, (f: ReturnType<typeof launch>) => Promise<void>> = {
    preparing: async (f) => { expect(f.state()).toBe("preparing"); },
    playing: async (f) => { await f.run(6); expect(f.state()).toBe("playing"); },
    draining: async (f) => { await f.run(20); expect(f.state()).toBe("draining"); },
    finished: async (f) => { await until(f.scene, f.frame, () => f.state() === "ready-stopped" && f.scene.particleSystems.length > 0); },
    overlapped: async (f) => { await f.run(20); f.play(true); await f.run(6); expect(f.state()).toBe("playing"); expect(f.scene.particleSystems.length).toBeGreaterThan(1); },
  };
  const actions: Record<string, (f: ReturnType<typeof launch>, move: () => Scene) => Promise<void> | void> = {
    reassign: (f) => { f.assign("system"); },
    play: (f) => { f.play(true); },
    stop: (f) => { f.play(false); },
    "a hidden second": async (f) => {
      f.service.handleCommand({ type: "setParticleHidden", slotId: 1, actorGuid: "actor", componentId: "particle", hidden: true });
      await f.run(60);
      f.service.handleCommand({ type: "setParticleHidden", slotId: 1, actorGuid: "actor", componentId: "particle", hidden: false });
    },
    "a new visual": (f) => { f.changeVisual(); },
    "a Scene change": (f, move) => { move(); f.service.bindSlot(1, null); },
    despawn: (f) => { f.service.handleCommand({ type: "despawn", slotId: 1, actorGuid: "actor" }); },
  };
  it.each(Object.keys(states).flatMap((state) => Object.keys(actions).map((action) => [state, action] as const)))(
    "leaves no system, node or Material lease behind of a %s effect once it has ended after %s", async (state, action) => {
      let intended: Scene | null = null;
      const f = launch({}, () => intended);
      await states[state]!(f);
      let overlay: Scene | null = null;
      await actions[action]!(f, () => {
        overlay = intended = new Scene(f.scene.getEngine());
        cleanups.push(() => overlay!.dispose());
        return overlay;
      });
      const scenes = () => (overlay ? [f.scene, overlay] : [f.scene]);
      if (action === "despawn") expect([f.held(), f.scene.particleSystems.length]).toEqual([0, 0]);
      for (let frames = 0; frames < 200; frames += 1) for (const scene of scenes()) {
        await run(scene, () => { scene.onBeforeRenderObservable.notifyObservers(scene); scene.onAfterRenderObservable.notifyObservers(scene); }, 1);
      }
      expect(scenes().flatMap((scene) => scene.particleSystems)).toEqual([]);
      expect(scenes().flatMap((scene) => scene.meshes).filter((mesh) => mesh.name.startsWith("particle"))).toEqual([]);
      expect(f.held()).toBe(0);
      expect(f.service.needsFrames()).toBe(false);
    });
});

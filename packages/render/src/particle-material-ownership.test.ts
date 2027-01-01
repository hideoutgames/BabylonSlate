import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { Scene } from "@babylonjs/core/scene";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeParticleEmitterPayload } from "@haptic/assets";
import { createDefaultMaterialDocument } from "@haptic/shader-graph";
import { createTestEngine } from "./test-support/test-engine";
import { isMaterialFallback } from "./material-fallback";
import { MaterialLibrary } from "./material-library";
import { acquireParticleMaterial } from "./particle-material";
import { ParticleService, type ParticleMaterialOwner } from "./particle-service";
import type { ResourceLease } from "./resource-cache";

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()?.(); vi.restoreAllMocks(); });

const emitter = { kind: "basic" as const, payload: normalizeParticleEmitterPayload({ render: { materialGuid: "graph" } }) };
const system = (guid: string) => ({ emitterGuids: [guid], space: "world" as const, previewSkybox: true });

describe("scene and emitter material ownership", () => {
  it.each([{ reverse: false, splitScene: false }, { reverse: true, splitScene: false }, { reverse: false, splitScene: true }, { reverse: true, splitScene: true }])("leases each emitter's Material in its owning scene, one Material per scene that outlives a released holder ($reverse/$splitScene)", async ({ reverse, splitScene }) => {
    const host = createTestEngine();
    const overlay = new Scene(host.engine);
    const blueScene = splitScene ? overlay : host.scene;
    const library = new MaterialLibrary();
    const document = createDefaultMaterialDocument("Shared graph", "particle");
    const materials: Array<{ lease: ResourceLease<NodeMaterial>; owner: ParticleMaterialOwner }> = [];
    let owners = 0;
    const service = new ParticleService({ scene: host.scene, gpuSupported: false,
      sceneForSlot: (slot) => slot === 2 ? blueScene : host.scene,
      acquireMaterial: (guid, owner) => {
        const lease = acquireParticleMaterial(library, guid, document, owner)!;
        materials.push({ lease, owner });
        owners += 1;
        return { ...lease, release: () => { owners -= 1; lease.release(); } };
      },
    });
    cleanups.push(() => { service.dispose(); library.dispose(); overlay.dispose(); host.scene.dispose(); host.engine.dispose(); });
    service.setLibrary({ emitters: new Map([["red", emitter], ["blue", emitter]]),
      systems: new Map(["red", "blue"].map((guid) => [guid, system(guid)])) });
    for (const guid of reverse ? ["blue", "red"] : ["red", "blue"]) {
      service.handleCommand({ type: "assignParticle",
        slotId: guid === "red" ? 1 : 2, actorGuid: guid, componentId: "particle", particleSystemGuid: guid });
    }
    const systems = [...new Set([...host.scene.particleSystems, ...blueScene.particleSystems])] as ParticleSystem[];
    expect(systems).toHaveLength(2);
    // Bound: both play (NullEngine never readies a system's readiness texture, so neither starts to draw).
    await vi.waitFor(() => { for (const guid of ["red", "blue"]) expect(service.playbackState(guid, "particle")).toBe("playing"); });
    expect(materials).toHaveLength(2);
    // Particle Material parameters are not driven per system: the emitters of one scene share its Material.
    expect(materials[0]!.lease.resource === materials[1]!.lease.resource).toBe(!splitScene);
    for (const { lease, owner } of materials) expect(lease.resource.getScene()).toBe(owner.scene);
    const blue = blueScene.particleSystems.find((native) => native.name.includes("blue"))!;
    const blueMaterial = materials.find(({ owner }) => owner.scene === blueScene)!.lease.resource;
    service.handleCommand({ type: "despawn", slotId: 1, actorGuid: "red" });
    expect(owners).toBe(1);
    expect(host.scene.particleSystems).toHaveLength(splitScene ? 0 : 1);
    expect(blueScene.particleSystems).toEqual([blue]);
    // Red's release leaves the Material blue still draws with.
    expect(blueScene.materials).toContain(blueMaterial);
    service.dispose();
    expect(owners).toBe(0);
    expect(blueScene.materials).not.toContain(blueMaterial);
  });

  it("builds a spawned effect's Material once for every spawn, and disposes it when the last spawn goes", async () => {
    const host = createTestEngine();
    const library = new MaterialLibrary();
    const document = createDefaultMaterialDocument("Pickup flash", "particle");
    const service = new ParticleService({ scene: host.scene, gpuSupported: false,
      acquireMaterial: (guid, owner) => acquireParticleMaterial(library, guid, document, owner) });
    cleanups.push(() => { service.dispose(); library.dispose(); host.scene.dispose(); host.engine.dispose(); });
    service.setLibrary({ emitters: new Map([["flash", emitter]]), systems: new Map([["flash", system("flash")]]) });
    const builds = vi.spyOn(NodeMaterial.prototype, "build");
    const particleMaterials = () => host.scene.materials.filter((material) => material.name.startsWith("material:"));
    // Spawn Particles at Location: each spawn is a new actor with one Play on Start component, the previous ones still playing.
    for (const [slot, actor] of ["a", "b", "c"].entries()) {
      service.handleCommand({ type: "assignParticle", slotId: slot + 1, actorGuid: actor, componentId: "particle", particleSystemGuid: "flash" });
      await vi.waitFor(() => expect(service.playbackState(actor, "particle")).toBe("playing"));
    }
    expect(host.scene.particleSystems).toHaveLength(3);
    expect(builds).toHaveBeenCalledTimes(1);
    expect(particleMaterials()).toHaveLength(1);
    const [material] = particleMaterials();
    // Each actor is destroyed once its effect ends; the Material goes with the last.
    for (const [slot, actor] of ["a", "b"].entries()) service.handleCommand({ type: "despawn", slotId: slot + 1, actorGuid: actor });
    expect(particleMaterials()).toEqual([material]);
    service.handleCommand({ type: "despawn", slotId: 3, actorGuid: "c" });
    expect(particleMaterials()).toEqual([]);
  });

  it("starts no effect before the Textures of its Material have loaded, whether the Scene begins with it or it is spawned later", async () => {
    const host = createTestEngine();
    const loads: (() => void)[] = [];
    const texture = new Texture(null, host.scene);
    const library = new MaterialLibrary({ acquireTexture: () => ({ key: "flame", resource: texture, ready: new Promise<void>((resolve) => { loads.push(resolve); }), release: () => {} }) });
    const document = createDefaultMaterialDocument("Flame", "particle"), position = { x: 0, y: 0 };
    document.nodes.push({ id: "read", type: "texture.sample", position, properties: { textureGuid: "flame" } });
    document.edges = [...document.edges.filter(({ targetPinId }) => targetPinId !== "color"), { id: "shown", sourceNodeId: "read", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "color" }];
    const service = new ParticleService({ scene: host.scene, gpuSupported: false,
      acquireMaterial: (guid, owner) => acquireParticleMaterial(library, guid, document, owner) });
    cleanups.push(() => { service.dispose(); library.dispose(); host.scene.dispose(); host.engine.dispose(); });
    vi.spyOn(ParticleSystem.prototype, "isReady").mockReturnValue(true);
    service.setLibrary({ emitters: new Map([["flash", emitter]]), systems: new Map([["flash", system("flash")]]) });
    for (const [slot, actor] of ["first", "later"].entries()) {
      service.handleCommand({ type: "assignParticle", slotId: slot + 1, actorGuid: actor, componentId: "particle", particleSystemGuid: "flash" });
      // The graph is built long before.
      await new Promise((resolve) => setTimeout(resolve, 20));
      const started = (host.scene.particleSystems[slot] as ParticleSystem).isStarted();
      // The second finds the Material of the first, with its Textures.
      expect(started).toBe(actor === "later");
      for (const load of loads.splice(0)) load();
      await vi.waitFor(() => expect((host.scene.particleSystems[slot] as ParticleSystem).isStarted()).toBe(true));
    }
  });

  it.each(["at once", "while it prepares"] as const)("plays with the checkerboard when its Material turns out not to compile %s", async (found) => {
    const host = createTestEngine();
    const library = new MaterialLibrary();
    const document = createDefaultMaterialDocument("Broken graph", "particle");
    const broken = { ...document, nodes: [...document.nodes, { id: "bogus", type: "math.doesNotExist", position: { x: 0, y: 0 }, properties: {} }] };
    const released = vi.fn();
    const service = new ParticleService({ scene: host.scene, gpuSupported: false,
      acquireMaterial: (guid, owner) => {
        if (found === "at once") return acquireParticleMaterial(library, guid, broken, owner);
        const lease = acquireParticleMaterial(library, guid, document, owner)!;
        return { ...lease, ready: Promise.reject(new Error("Fragment GLSL, line 1: syntax error")),
          fallback: () => acquireParticleMaterial(library, guid, broken, owner), release: () => { released(); lease.release(); } };
      } });
    cleanups.push(() => { service.dispose(); library.dispose(); host.scene.dispose(); host.engine.dispose(); });
    service.setLibrary({ emitters: new Map([["emitter", emitter]]), systems: new Map([["system", system("emitter")]]) });
    service.handleCommand({ type: "assignParticle", actorGuid: "actor", componentId: "particle", slotId: 1, particleSystemGuid: "system" });
    await vi.waitFor(() => expect(service.playbackState("actor", "particle")).toBe("playing"));
    const drawn = host.scene.materials.filter((material) => material.metadata?.materialDomain === "particle");
    expect(drawn.map(isMaterialFallback)).toEqual([true]);
    expect(released).toHaveBeenCalledTimes(found === "at once" ? 0 : 1);
  });

  it("Stop before material completion cancels publication and removes every readiness check", async () => {
    const host = createTestEngine();
    const library = new MaterialLibrary();
    const document = createDefaultMaterialDocument("Delayed graph", "particle");
    let complete!: () => void;
    const delay = new Promise<void>((resolve) => { complete = resolve; });
    const release = vi.fn();
    const add = vi.spyOn(host.scene, "addIsReadyCheck");
    const remove = vi.spyOn(host.scene, "removeIsReadyCheck");
    const service = new ParticleService({ scene: host.scene, gpuSupported: false,
      acquireMaterial: (guid, owner) => {
        const lease = acquireParticleMaterial(library, guid, document, owner)!;
        return { ...lease, ready: Promise.all([lease.ready, delay]).then(() => {}), release: () => { release(); lease.release(); } };
      },
    });
    cleanups.push(() => { service.dispose(); library.dispose(); host.scene.dispose(); host.engine.dispose(); });
    service.setLibrary({ emitters: new Map([["emitter", emitter]]), systems: new Map([["system", system("emitter")]]) });
    service.handleCommand({ type: "assignParticle", actorGuid: "actor", componentId: "particle", slotId: 1, particleSystemGuid: "system" });
    const old = host.scene.particleSystems[0] as ParticleSystem;
    const start = vi.spyOn(old, "start");
    service.handleCommand({ type: "setParticlePlaying", actorGuid: "actor", playing: false });
    complete();
    await delay;
    await Promise.resolve();
    expect(start).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
    expect(host.scene.particleSystems).toHaveLength(0);
    expect(new Set(remove.mock.calls.map(([check]) => check))).toEqual(new Set(add.mock.calls.map(([check]) => check)));
  });
});

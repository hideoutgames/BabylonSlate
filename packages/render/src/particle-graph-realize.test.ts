import { GPUParticleSystem } from "@babylonjs/core/Particles/gpuParticleSystem";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { UpdateSizeBlock } from "@babylonjs/core/Particles/Node/Blocks/Update/updateSizeBlock";
import { NodeParticleConnectionPoint } from "@babylonjs/core/Particles/Node/nodeParticleBlockConnectionPoint";
import { ParticleInputBlock } from "@babylonjs/core/Particles/Node/Blocks/particleInputBlock";
import { NodeParticleBlockConnectionPointTypes } from "@babylonjs/core/Particles/Node/Enums/nodeParticleBlockConnectionPointTypes";
import type { Particle } from "@babylonjs/core/Particles/particle";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PARTICLE_UPDATE_SPEED, UNITS_PER_METRE, type ParticleSpace } from "@haptic/core";
import {
  PARTICLE_CATALOG,
  createDefaultParticleGraphDocument,
  lowerParticleGraphDocument,
  newParticleNodeProperties,
  particleNodeDefinitionFor,
  resizeParticleValue,
  type ParticleBuildPlan,
  type ParticleGraphDocument,
  type ParticleGraphNode,
  type ParticleGraphSettings,
  type ParticleNumericType,
} from "@haptic/particle-graph";
import { createTestEngine } from "./test-support/test-engine";
import { PARTICLE_BLOCK_ADAPTERS, type ParticleBlockAdapter } from "./particle-graph-blocks";
import { realizeParticleGraph, type RealizeParticleGraphResult } from "./particle-graph-realize";
import { PARTICLE_MAX_EMITTED_STATEMENTS } from "./particle-update-compiler";
import { GlobalParameterSession, type GlobalParameterValueSource } from "./global-parameter-values";
import type { ParticleSpawnSink } from "./particle-spawn";
import { animatedSpriteCell } from "./particle-sprite-sheet";
import { installParticleGraphEffectScale } from "./particle-effect-scale";

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()?.(); });

function host(): { scene: Scene; emitter: Mesh } {
  const handle = createTestEngine();
  cleanups.push(() => { handle.scene.dispose(); handle.engine.dispose(); });
  return { scene: handle.scene, emitter: MeshBuilder.CreateBox("emitter", { size: 0.01 }, handle.scene) };
}

function node(id: string, type: string, properties: Record<string, unknown> = {}): ParticleGraphNode {
  return { id, type, position: { x: 0, y: 0 }, properties: { ...newParticleNodeProperties(type), ...properties } };
}

function edge(sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) {
  return { id: `${sourceNodeId}.${sourcePinId}->${targetNodeId}.${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId };
}

/** The default graph with `nodes` spliced into the spine after Apply Velocity and `edges` added. */
function withSpine(spine: ParticleGraphNode[], extra: ParticleGraphNode[] = [], edges: ReturnType<typeof edge>[] = []): ParticleGraphDocument {
  const doc = createDefaultParticleGraphDocument();
  doc.edges = doc.edges.filter((entry) => entry.id !== "e-velocity-color");
  let previous = "velocity";
  for (const entry of spine) {
    doc.edges.push(edge(previous, "out", entry.id, "particle"));
    previous = entry.id;
  }
  doc.edges.push(edge(previous, "out", "updateColor", "particle"), ...edges);
  doc.nodes.push(...spine, ...extra);
  return doc;
}

function planOf(doc: ParticleGraphDocument, settings: Partial<ParticleGraphSettings> = {}): ParticleBuildPlan {
  const lowered = lowerParticleGraphDocument({ ...doc, settings: { ...doc.settings, ...settings } });
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  return lowered.plan;
}

function realize(plan: ParticleBuildPlan, space: ParticleSpace = "world", adapters?: Record<string, ParticleBlockAdapter>,
  globalParameters?: GlobalParameterValueSource, compileUpdate = true) {
  const { scene, emitter } = host();
  const result = realizeParticleGraph(plan, { scene, name: "graph", emitter, space, adapters, compileUpdate,
    ...(globalParameters ? { globalParameters } : {}) });
  return { scene, emitter, result };
}

function built(result: RealizeParticleGraphResult) {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  cleanups.push(() => result.set.dispose());
  return result;
}

/** One 1/60 s CPU step (NullEngine's readiness texture never becomes ready, so render never simulates). */
function step(system: ParticleSystem, frames = 1): void {
  for (let i = 0; i < frames; i += 1) system.animate(true);
}

describe("realizeParticleGraph", () => {
  it.each([["world", false], ["local", false], ["local", true]] as const)("plays a Gravity graph under an actor scaled 2 as an exact enlargement in %s Space (Local Gravity %s)", (space, local) => {
    const M = UNITS_PER_METRE;
    const plan = planOf(withSpine([node("gravity", "force.gravity", { local, "default:acceleration": [0, -9.81 * M, 0] })]));
    /** Positions about the emitter after 10, 30 and 60 seeded steps at emitter scale `scale`. */
    const run = (scale: number) => {
      const { emitter, result } = realize(plan, space);
      const { system } = built(result);
      // The world's Gravity carries its own effect-scale multiplier; Local Gravity is scaled by the emitter matrix.
      expect(result.ok && result.effectScaleBlocks.length).toBe(local ? 0 : 1);
      emitter.scaling.setAll(scale);
      emitter.computeWorldMatrix(true);
      installParticleGraphEffectScale(system, scale, result.ok ? result.effectScaleBlocks : []);
      let seed = 11;
      const random = vi.spyOn(Math, "random").mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
      const snapshots: number[][][] = [];
      try {
        system.start(0);
        for (let frame = 1; frame <= 60; frame += 1) {
          step(system);
          if (frame === 10 || frame === 30 || frame === 60) snapshots.push(system.particles.map((particle) => particle.position.asArray()));
        }
      } finally {
        random.mockRestore();
      }
      return snapshots;
    };
    const unit = run(1);
    const doubled = run(2);
    expect(unit.map((positions) => positions.length)).toEqual(doubled.map((positions) => positions.length));
    expect(unit[2]!.length).toBeGreaterThan(5);
    unit.forEach((positions, checkpoint) => positions.forEach((position, index) => {
      // Relative to the value's size: positions are in engine units (centimetres).
      expect(doubled[checkpoint]![index]!.every((value, axis) => Math.abs(value - 2 * position[axis]!) <= 1e-9 * Math.max(M, Math.abs(2 * position[axis]!)))).toBe(true);
    }));
  });

  it("builds the default graph into a CPU system in seconds that owns its readiness texture", async () => {
    const { emitter, result } = realize(planOf(createDefaultParticleGraphDocument()));
    const { system } = built(result);
    expect(system).toBeInstanceOf(ParticleSystem);
    expect(system).not.toBeInstanceOf(GPUParticleSystem);
    expect(system.updateSpeed).toBe(PARTICLE_UPDATE_SPEED);
    expect(system.emitter).toBe(emitter);
    expect(system.particleTexture?.name).toBe("haptic:particleReadiness");
    expect(system.isReady()).toBe(false);
    // The readiness texture is the only thing NullEngine keeps from becoming ready.
    system.particleTexture!.isReady = () => true;
    await vi.waitFor(() => expect(system.isReady()).toBe(true));
    // Default emit rate 30 /s: half a second of simulation spawns about 15 particles.
    system.start(0);
    step(system, 30);
    expect(system.getActiveCount()).toBeGreaterThanOrEqual(13);
    expect(system.getActiveCount()).toBeLessThanOrEqual(15);
  });

  it("fades the default graph from Create Particle's Color instead of white", () => {
    const doc = createDefaultParticleGraphDocument();
    doc.nodes = doc.nodes.map((entry) => entry.id === "create"
      ? { ...entry, properties: { ...entry.properties, "default:color": [0, 0, 1, 1] } } : entry);
    const { system } = built(realize(planOf(doc)).result);
    system.start(0);
    step(system, 10);
    // The oldest particle is about a tenth through its 1.5 s life: blue scaled by the white-to-black Gradient.
    const [red, green, blue, alpha] = system.particles[0]!.color.asArray();
    expect([red, green]).toEqual([0, 0]);
    expect(blue).toBeGreaterThan(0.8);
    expect(blue).toBeLessThan(1);
    expect(alpha).toBeCloseTo(blue!, 6);
  });

  it("adds exactly its own readiness texture and releases every system and texture with the set", () => {
    const { scene, emitter } = host();
    const baseline = { textures: scene.textures.length, systems: scene.particleSystems.length };
    const result = realizeParticleGraph(planOf(createDefaultParticleGraphDocument()), { scene, name: "graph", emitter, space: "world" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    // The empty texture source block created no texture of its own.
    expect(scene.textures.slice(baseline.textures)).toEqual([result.system.particleTexture]);
    expect(scene.particleSystems.length).toBe(baseline.systems + 1);
    result.set.dispose();
    expect(scene.textures.length).toBe(baseline.textures);
    expect(scene.particleSystems.length).toBe(baseline.systems);
  });

  it("maps blend, billboard, loop, pre warm and capacity onto Babylon's named constants", () => {
    const doc = createDefaultParticleGraphDocument();
    const once = built(realize(planOf(doc, { blendMode: "subtract", billboard: "stretched", loop: "once", duration: 1.5, prewarm: 2, capacity: 1000 })).result).system;
    expect(once.blendMode).toBe(ParticleSystem.BLENDMODE_SUBTRACT);
    expect(once.billboardMode).toBe(ParticleSystem.BILLBOARDMODE_STRETCHED);
    expect(once.isBillboardBased).toBe(true);
    expect(once.targetStopDuration).toBe(1.5);
    // Pre Warm applies to Infinite emitters only; graph capacity is not capped at 512.
    expect(once.preWarmCycles).toBe(0);
    expect(once.getCapacity()).toBe(1000);
    const looping = built(realize(planOf(doc, { blendMode: "standard", billboard: "y", prewarm: 1 })).result).system;
    expect(looping.blendMode).toBe(ParticleSystem.BLENDMODE_STANDARD);
    expect(looping.billboardMode).toBe(ParticleSystem.BILLBOARDMODE_Y);
    expect(looping.targetStopDuration).toBe(0);
    expect(looping.preWarmCycles * looping.preWarmStepOffset * looping.updateSpeed).toBeCloseTo(1);
  });

  it("builds a value node shared by two consumers once", () => {
    const doc = withSpine([node("size", "update.size")], [node("random", "random.range", { "default:min": [0.2], "default:max": [0.4] })],
      [edge("random", "out", "size", "size"), edge("random", "out", "create", "size")]);
    let builds = 0;
    const counting: ParticleBlockAdapter = (context) => {
      const realization = PARTICLE_BLOCK_ADAPTERS["random.range"]!(context);
      realization.blocks[0]!.onBuildObservable.add(() => { builds += 1; });
      return realization;
    };
    built(realize(planOf(doc), "world", { "random.range": counting }).result);
    expect(builds).toBe(1);
  });

  it("anchors a failed block build to its node and leaves no system or texture behind", () => {
    const doc = withSpine([node("size", "update.size", { "default:size": [0.5] })]);
    class RejectingSizeBlock extends UpdateSizeBlock {
      override _build(): void {
        // Babylon throws plain strings.
        throw "size block rejected the build";
      }
    }
    const rejecting: ParticleBlockAdapter = ({ name }) => {
      const block = new RejectingSizeBlock(name);
      return { blocks: [block], inputs: { particle: block.particle, size: block.size }, outputs: { out: block.output } };
    };
    const { scene, emitter } = host();
    const baseline = { textures: scene.textures.length, systems: scene.particleSystems.length };
    const result = realizeParticleGraph(planOf(doc), { scene, name: "graph", emitter, space: "world", adapters: { "update.size": rejecting } });
    expect(result).toEqual({ ok: false, diagnostics: [
      { code: "particle.compile.buildFailed", nodeId: "size", message: "\"Update Size\" failed to build: size block rejected the build. Check its values, or replace it." },
    ] });
    // Create Particle had already added its system when the Size block threw.
    expect(scene.particleSystems.length).toBe(baseline.systems);
    expect(scene.textures.length).toBe(baseline.textures);
  });

  it("reports a connection Babylon rejects at the node and pin without building", () => {
    const plan = planOf(createDefaultParticleGraphDocument());
    // The IR never emits this: Normalized Age (Float) straight into Update Color's Color4 port.
    const operations = plan.operations.map((operation) => operation.id !== "updateColor" ? operation : {
      ...operation, inputs: { ...operation.inputs, color: { kind: "operation" as const, operationId: "normalizedAge", pinId: "out" } },
    });
    const { scene, result } = realize({ ...plan, operations });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.diagnostics).toEqual([
      expect.objectContaining({ code: "particle.compile.typeMismatch", nodeId: "updateColor", pinId: "color" }),
    ]);
    expect(scene.particleSystems).toHaveLength(0);
  });

  it("splats a Float into Color and vector inputs the way Babylon adapts it", () => {
    const doc = withSpine([node("steer", "update.direction")], [
      node("gray", "const.float", { value: [0.25] }),
      node("vector", "const.vec3", { value: [1, 2, 3] }),
      node("mix", "math.lerp", { "default:alpha": [0.5] }),
    ], [
      edge("gray", "out", "mix", "a"), edge("vector", "out", "mix", "b"), edge("mix", "out", "steer", "direction"),
    ]);
    // Float straight into Update Color's Color, in place of the default Initial Color × Gradient.
    doc.edges = [
      ...doc.edges.filter((entry) => entry.targetNodeId !== "updateColor" || entry.targetPinId !== "color"),
      edge("gray", "out", "updateColor", "color"),
    ];
    const { system } = built(realize(planOf(doc)).result);
    system.start(0);
    step(system, 10);
    const particle = system.particles[0]!;
    // Babylon's `adapt` splats into every channel, alpha included.
    expect(particle.color.asArray()).toEqual([0.25, 0.25, 0.25, 0.25]);
    const direction = particle.direction.asArray();
    [0.625, 1.125, 1.625].forEach((value, index) => expect(direction[index]).toBeCloseTo(value, 6));
  });

  it.each([["local", 5], ["world", 0]] as const)("moves %s-space particles by %d when the emitter moves 5 along X", (space, shift) => {
    const doc = createDefaultParticleGraphDocument();
    // Motionless particles that live longer than the test.
    doc.nodes = doc.nodes.map((entry) => entry.id === "create" ? { ...entry, properties: { ...entry.properties, "default:lifetime": [10], "default:emitPower": [0] } } : entry);
    const { emitter, result } = realize(planOf(doc), space);
    const { system } = built(result);
    system.start(0);
    step(system, 20);
    const before = system.particles.map((particle) => particle.position.x);
    expect(before.length).toBeGreaterThan(0);
    emitter.position.x = 5;
    emitter.computeWorldMatrix(true);
    step(system, 1);
    // The particles spawned before the move follow the emitter only in Local space.
    before.forEach((x, index) => expect(system.particles[index]!.position.x - x).toBeCloseTo(shift, 3));
  });

  it.each([
    ["math.sinDegrees", 90, 1],
    ["math.cosDegrees", 60, 0.5],
    ["math.tanDegrees", 45, 1],
    ["math.asinDegrees", 0.5, 30],
    ["math.acosDegrees", 0.5, 60],
    ["math.atanDegrees", 1, 45],
    ["math.sin", Math.PI / 2, 1],
  ] as const)("%s of %s sizes particles %s", (type, input, expected) => {
    const doc = withSpine([node("size", "update.size")], [node("trig", type, { "default:value": [input] })],
      [edge("trig", "out", "size", "size")]);
    const { system } = built(realize(planOf(doc)).result);
    system.start(0);
    step(system, 5);
    expect(system.particles.length).toBeGreaterThan(0);
    expect(system.particles[0]!.size).toBeCloseTo(expected, 6);
  });

  it("turns particles by degree-unit angles and reads their angle back in degrees", () => {
    const doc = withSpine([node("turn", "update.angleDegrees", { "default:angle": [90] }), node("size", "update.size")],
      [node("angle", "input.contextual.angleDegrees")], [edge("angle", "out", "size", "size")]);
    // Create Particle's own angle in degrees: 45° at birth, then Update Angle (Degrees) sets 90°.
    doc.nodes = doc.nodes.map((entry) => entry.id === "create"
      ? { ...entry, properties: { ...entry.properties, angleUnit: "degrees", "default:angle": [45] } } : entry);
    const { system } = built(realize(planOf(doc)).result);
    system.start(0);
    step(system, 5);
    const particle = system.particles[0]!;
    expect(particle.angle).toBeCloseTo(Math.PI / 2, 6);
    // Size reads Angle (Degrees) after the update.
    expect(particle.size).toBeCloseTo(90, 4);

    const birth = withSpine([node("size", "update.size")], [node("angle", "input.contextual.angleDegrees")],
      [edge("angle", "out", "size", "size")]);
    birth.nodes = birth.nodes.map((entry) => entry.id === "create"
      ? { ...entry, properties: { ...entry.properties, angleUnit: "degrees", "default:angle": [45] } } : entry);
    const born = built(realize(planOf(birth)).result).system;
    born.start(0);
    step(born, 5);
    expect(born.particles[0]!.angle).toBeCloseTo(Math.PI / 4, 6);
    expect(born.particles[0]!.size).toBeCloseTo(45, 4);
  });

  it("keeps a Local Variable's first read for each particle's life, or one value per frame in Loop scope", () => {
    const graph = (scope: "particle" | "loop") => withSpine([node("size", "update.size")], [
      node("random", "random.range", { valueType: "float", lock: "everyRead", "default:min": [0], "default:max": [1] }),
      node("keep", "utility.localVariable", { scope }),
    ], [edge("random", "out", "keep", "value"), edge("keep", "out", "size", "size")]);
    // Particles born this frame have not run Update yet.
    const sizes = (system: ParticleSystem) => new Map(system.particles.filter((particle) => particle.age > 1 / 30)
      .map((particle) => [particle.id, particle.size]));

    const perParticle = built(realize(planOf(graph("particle"))).result).system;
    perParticle.start(0);
    step(perParticle, 10);
    const before = sizes(perParticle);
    expect(before.size).toBeGreaterThan(2);
    // Distinct per particle, and unchanged frame after frame.
    expect(new Set(before.values()).size).toBeGreaterThan(1);
    step(perParticle, 5);
    for (const [id, size] of sizes(perParticle)) if (before.has(id)) expect(size).toBe(before.get(id));

    const perFrame = built(realize(planOf(graph("loop"))).result).system;
    perFrame.start(0);
    const scene = perFrame.getScene()! as unknown as { _frameId: number };
    const frame = () => { scene._frameId += 1; step(perFrame); };
    for (let index = 0; index < 10; index += 1) frame();
    const shared = new Set(sizes(perFrame).values());
    expect(sizes(perFrame).size).toBeGreaterThan(2);
    expect(shared.size).toBe(1);
    const seen = new Set(shared);
    for (let index = 0; index < 5; index += 1) {
      frame();
      const values = new Set(sizes(perFrame).values());
      expect(values.size).toBe(1);
      seen.add([...values][0]!);
    }
    // A new frame reads a new value.
    expect(seen.size).toBeGreaterThan(1);
  });

  it("blends two directions with Normalized Lerp and returns a unit vector", () => {
    const doc = withSpine([node("size", "update.size")], [
      node("blend", "math.nlerp", { "default:a": [1, 0, 0], "default:b": [0, 1, 0], "default:alpha": [0.5] }),
      node("split", "vector.split"),
    ], [edge("blend", "out", "split", "value"), edge("split", "x", "size", "size")]);
    const { system } = built(realize(planOf(doc)).result);
    system.start(0);
    step(system, 5);
    expect(system.particles.length).toBeGreaterThan(0);
    expect(system.particles[0]!.size).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it("pulls particles toward the Attractor by Strength over metres squared plus one, in metres per second", () => {
    // 1 km away along X, far enough that where a particle spawns in the emitter's 50 cm sphere does not change the
    // pull: a Strength of 1,000,001 pulls at 1,000,001 / (1000² + 1) = 1 m/s², 100 cm/s² in world units.
    const doc = withSpine([node("pull", "force.attractor", { "default:position": [100_000, 0, 0], "default:strength": [1_000_001] })]);
    const { system } = built(realize(planOf(doc)).result);
    system.start(0);
    step(system, 5);
    const particle = system.particles[0]!;
    const before = particle.direction.clone();
    step(system, 1);
    const pulled = particle.direction.subtract(before);
    // One frame of a second's pull, toward +X (within the few percent the particle's own travel changes the distance).
    expect(pulled.x / (100 / 60)).toBeCloseTo(1, 1);
    expect(Math.abs(pulled.y)).toBeLessThan(0.01);
    expect(Math.abs(pulled.z)).toBeLessThan(0.01);
  });

  /** Runs `spine` between Create Particle (at `power`, long-lived) and Emitter Output under an emitter turned and moved. */
  const underTurnedEmitter = (space: ParticleSpace, spine: ParticleGraphNode[], options: {
    power?: number; frames?: number; edges?: ReturnType<typeof edge>[]; extra?: ParticleGraphNode[]; spawn?: ParticleSpawnSink;
  } = {}) => {
    const { scene, emitter } = host();
    emitter.rotation.set(0.4, 0.3, Math.PI / 2);
    emitter.position.set(500, 200, -300);
    emitter.computeWorldMatrix(true);
    const camera = new FreeCamera("camera", new Vector3(0, 0, -1000), scene);
    scene.activeCamera = camera;
    const nodes = [node("create", "particle.create", { "default:lifetime": [9], "default:emitPower": [options.power ?? 100] }), ...spine, node("output", "particle.output")];
    const doc: ParticleGraphDocument = { ...createDefaultParticleGraphDocument(), nodes: [...nodes, ...options.extra ?? []],
      edges: [...nodes.slice(1).map((entry, index) => edge(nodes[index]!.id, "out", entry.id, "particle")), ...options.edges ?? []] };
    const { system } = built(realizeParticleGraph(planOf(doc), { scene, name: "graph", emitter, space, ...(options.spawn ? { spawn: () => options.spawn! } : {}) }));
    system.start(0);
    step(system, options.frames ?? 30);
    expect(system.particles.length).toBeGreaterThan(5);
    return { system, camera, world: emitter.getWorldMatrix() };
  };

  it.each((["shape.sphere", "shape.cone", "shape.cylinder"] as const).flatMap((shape) => [[shape, "world"], [shape, "local"]] as const))(
    "launches %s particles straight outward under a turned emitter in %s Space", (shape, space) => {
      const { system, world } = underTurnedEmitter(space, [node("shape", shape)]);
      const inverse = Matrix.Invert(world);
      for (const particle of system.particles) {
        // Where it was born in the emitter's own space: nothing moves it here.
        const outward = Vector3.TransformCoordinates(particle.position, inverse);
        if (shape === "shape.cylinder") outward.y = 0;
        const direction = space === "local" ? particle.direction : Vector3.TransformNormal(particle.direction, inverse);
        expect(Vector3.Dot(outward.normalize(), direction.normalizeToNew())).toBeGreaterThan(0.9999);
      }
    });

  /** The mean of the directions `count` or more particles launch in, each of length 1. */
  const meanLaunch = (shape: ParticleGraphNode) => {
    const nodes = [node("create", "particle.create", { "default:lifetime": [9], "default:emitPower": [1] }), shape, node("output", "particle.output", { "default:emitRate": [2000] })];
    const doc: ParticleGraphDocument = { ...createDefaultParticleGraphDocument(), nodes, edges: [edge("create", "out", shape.id, "particle"), edge(shape.id, "out", "output", "particle")] };
    const { system } = built(realize(planOf(doc, { capacity: 4096 })).result);
    system.start(0);
    step(system, 60);
    expect(system.particles.length).toBeGreaterThan(1900);
    for (const particle of system.particles) expect(particle.direction.length()).toBeCloseTo(1, 6);
    return { mean: system.particles.reduce((sum, particle) => sum.addInPlace(particle.direction), new Vector3()).scaleInPlace(1 / system.particles.length), system };
  };

  it("scatters Sphere and Cone launches to every side alike", () => {
    // 2,000 even directions average within about 0.05 of nothing; toward +X, +Y and +Z alone they averaged 0.33 on each.
    const sphere = meanLaunch(node("shape", "shape.sphere", { "default:directionRandomizer": [1] })).mean;
    expect(sphere.length()).toBeLessThan(0.08);
    const cone = meanLaunch(node("shape", "shape.cone", { "default:directionRandomizer": [1] })).mean;
    expect(Math.hypot(cone.x, cone.z)).toBeLessThan(0.08);
  });

  it("launches particles in every direction from a Sphere Shape of Radius 0, within the half of a hemispheric one", () => {
    expect(meanLaunch(node("shape", "shape.sphere", { "default:radius": [0] })).mean.length()).toBeLessThan(0.08);
    const { mean, system } = meanLaunch(node("shape", "shape.sphere", { "default:radius": [0], hemisphere: true }));
    expect(mean.y).toBeCloseTo(0.5, 1);
    for (const particle of system.particles) expect(particle.direction.y).toBeGreaterThanOrEqual(0);
  });

  it.each([
    ["particle.create", "size"], ["particle.create", "lifetime"], ["shape.sphere", "radius"], ["shape.sphere", "radiusRange"], ["shape.sphere", "directionRandomizer"],
    ["shape.cone", "radius"], ["shape.cone", "angle"], ["shape.cone", "radiusRange"], ["shape.cone", "heightRange"], ["shape.cone", "directionRandomizer"],
    ["shape.cylinder", "radius"], ["shape.cylinder", "height"], ["shape.cylinder", "radiusRange"], ["shape.cylinder", "directionRandomizer"],
  ] as const)("holds a value wired into %s's %s to the pin's range, and an invalid one to its lowest", (type, pinId) => {
    const pin = particleNodeDefinitionFor({ type, properties: { angleUnit: "degrees" } })!.inputs.find((entry) => entry.id === pinId)!;
    const shape = type === "particle.create" ? "shape.sphere" : type;
    /** The particles of a seeded second with the pin at `value`, wired or typed. */
    const run = (value: number, wired: boolean) => {
      const authored = (nodeType: string, properties: Record<string, unknown>) =>
        nodeType === type && !wired ? { ...properties, [`default:${pinId}`]: [value] } : properties;
      const nodes = [node("create", "particle.create", authored("particle.create", { "default:lifetime": [0.5] })), node("shape", shape, authored(shape, {})),
        node("move", "update.basicPosition"), node("output", "particle.output")];
      // The square root of a negative number is not a number.
      const source = Number.isNaN(value) ? [node("minus", "const.float", { value: [-1] }), node("source", "math.sqrt")] : [node("source", "const.float", { value: [value] })];
      const doc: ParticleGraphDocument = { ...createDefaultParticleGraphDocument(), nodes: [...nodes, ...(wired ? source : [])],
        edges: [...nodes.slice(1).map((entry, index) => edge(nodes[index]!.id, "out", entry.id, "particle")),
          ...(wired ? [edge("source", "out", type === "particle.create" ? "create" : "shape", pinId)] : []), ...(wired && Number.isNaN(value) ? [edge("minus", "out", "source", "value")] : [])] };
      let seed = 7;
      const random = vi.spyOn(Math, "random").mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
      try {
        const { system } = built(realize(planOf(doc)).result);
        system.start(0);
        step(system, 60);
        return system.particles.map((particle) => [...particle.position.asArray(), ...particle.direction.asArray(), particle.size, particle.lifeTime]);
      } finally {
        random.mockRestore();
      }
    };
    const lowest = run(pin.min!, false);
    expect(lowest.flat().every(Number.isFinite)).toBe(true);
    expect(run(Number.NaN, true)).toEqual(lowest);
    expect(run(pin.min! - 5, true)).toEqual(lowest);
    if (pin.max !== undefined) expect(run(pin.max + 5, true)).toEqual(run(pin.max, false));
  });

  it("keeps a Per Particle Random's value for the particle's life in an Update node, and rolls an Every Read one each frame", () => {
    for (const [lock, rate, lifetime] of [["perParticle", 30, 9], ["perParticle", 3, 0.3], ["everyRead", 30, 9]] as const) {
      const doc = withSpine([node("size", "update.size")], [node("random", "random.range", { lock })], [edge("random", "out", "size", "size")]);
      doc.nodes = doc.nodes.map((entry) => entry.id === "create" ? { ...entry, properties: { ...entry.properties, "default:lifetime": [lifetime] } }
        : entry.id === "output" ? { ...entry, properties: { "default:emitRate": [rate] } } : entry);
      const { system } = built(realize(planOf(doc)).result);
      system.start(0);
      /** Every size each particle, by Babylon's id for one life, was drawn with. */
      const seen = new Map<number, Set<number>>();
      for (let frame = 0; frame < 90; frame += 1) {
        step(system);
        for (const particle of system.particles) if (particle.age > 0) seen.set(particle.id, (seen.get(particle.id) ?? new Set()).add(particle.size));
      }
      const lives = [...seen.values()];
      expect(lives.length).toBeGreaterThan(3);
      if (lock === "perParticle") {
        for (const sizes of lives) expect(sizes.size).toBe(1);
        expect(new Set(lives.map((sizes) => [...sizes][0])).size).toBe(lives.length);
      } else expect(lives[0]!.size).toBeGreaterThan(80);
    }
  });

  it.each(["world", "local"] as const)("hands Spawn Emitter each particle's world position and velocity in %s Space", (space) => {
    const fired: { position: Vector3; velocity: Vector3 }[] = [];
    const { system, world } = underTurnedEmitter(space, [node("shape", "shape.point"), node("move", "update.basicPosition"),
      node("spawn", "trigger.spawn", { emitterGuid: "spark", "default:condition": [1] })],
    { spawn: { fire: (position, velocity) => fired.push({ position: position.clone(), velocity: velocity.clone() }) } });
    // The last update fired once for every particle that was alive in it, oldest first.
    const last = fired.slice(-system.particles.filter((particle) => particle.age > 0).length);
    last.forEach(({ position, velocity }, index) => {
      const particle = system.particles[index]!;
      const expected = space === "local" ? Vector3.TransformNormal(particle.direction, world) : particle.direction;
      expect(Vector3.Distance(position, particle.position)).toBeLessThan(0.01);
      expect(Vector3.Distance(velocity, expected)).toBeLessThan(0.01);
    });
    expect(last.length).toBeGreaterThan(3);
  });

  it.each([true, false])("falls down the world in Local Space as the actor turns, or down the actor with Local Gravity (compiled: %s)", (compileUpdate) => {
    for (const [space, local] of [["local", false], ["local", true], ["world", false], ["world", true]] as const) {
      const doc = createDefaultParticleGraphDocument();
      doc.nodes = doc.nodes.map((entry) => entry.id === "create" ? { ...entry, properties: { ...entry.properties, "default:lifetime": [10] } } : entry);
      const gravity = node("gravity", "force.gravity", { local, "default:acceleration": [0, -981, 0] });
      doc.nodes.push(gravity);
      doc.edges = doc.edges.map((entry) => entry.id === "e-velocity-color" ? { ...entry, targetNodeId: "gravity", targetPinId: "particle" } : entry);
      doc.edges.push(edge("gravity", "out", "updateColor", "particle"));
      const { emitter, result } = realize(planOf(doc), space, undefined, undefined, compileUpdate);
      const { system } = built(result);
      system.start(0);
      // On its side for half a second, then upside down: gained speed per second, in the world as the actor stands.
      for (const angle of [Math.PI / 2, Math.PI]) {
        emitter.rotation.z = angle;
        const world = emitter.computeWorldMatrix(true);
        step(system, 5);
        const kept = system.particles.map((particle) => ({ particle, direction: particle.direction.clone() }));
        expect(kept.length).toBeGreaterThan(0);
        step(system, 30);
        const down = space === "local" && local ? Vector3.TransformNormal(new Vector3(0, -981, 0), world) : new Vector3(0, -981, 0);
        for (const { particle, direction } of kept) {
          const gained = particle.direction.subtract(direction).scaleInPlace(2);
          expect((space === "local" ? Vector3.TransformNormal(gained, world) : gained).equalsWithEpsilon(down, 1e-3)).toBe(true);
        }
      }
    }
  });

  it.each(["world", "local"] as const)("pulls particles toward the Attractor's world point under a turned emitter in %s Space", (space) => {
    const point = new Vector3(500, 200, 99_700);
    const { system } = underTurnedEmitter(space, [node("shape", "shape.point"),
      node("pull", "force.attractor", { "default:position": point.asArray(), "default:strength": [1_000_001] }), node("move", "update.basicPosition")], { power: 0, frames: 60 });
    // 1 km away at that Strength: 100 cm/s², about 48 cm in the oldest particle's 58 frames.
    const moved = system.particles[0]!.position.subtract(new Vector3(500, 200, -300));
    expect(moved.z).toBeGreaterThan(40);
    expect(Math.hypot(moved.x, moved.y)).toBeLessThan(0.1);
  });

  it("reads the Attractor's inputs for the particle it pulls, with no update before it", () => {
    // Pulled toward its own position: not at all. Toward another particle's: some way.
    const { system } = underTurnedEmitter("world", [node("shape", "shape.sphere"), node("pull", "force.attractor", { "default:strength": [1000] })],
      { power: 0, extra: [node("own", "input.contextual.position")], edges: [edge("own", "out", "pull", "position")] });
    for (const particle of system.particles) expect(particle.direction.length()).toBe(0);
  });

  it.each(["world", "local"] as const)("turns Align Angle's particles along their travel on screen under a turned emitter in %s Space", (space) => {
    const { system, camera } = underTurnedEmitter(space, [node("shape", "shape.point"), node("align", "update.alignAngle", { alignment: 0 }), node("move", "update.basicPosition")]);
    const particle = system.particles[0]!;
    const travel = Vector3.TransformNormal(particle.position.subtract(new Vector3(500, 200, -300)), camera.getViewMatrix());
    expect(Math.cos(particle.angle - Math.atan2(travel.y, travel.x))).toBeCloseTo(1, 5);
  });

  it("draws a newborn as its update nodes make it, before any step of its life", () => {
    const { system, camera } = underTurnedEmitter("world", [node("shape", "shape.cone"), node("align", "update.alignAngle", { alignment: 0 }),
      node("tint", "update.color"), node("move", "update.basicPosition")], { frames: 30,
      extra: [node("age", "input.contextual.normalizedAge"), node("gradient", "gradient.sample", { stops: [{ position: 0, value: [0, 1, 0, 1] }, { position: 1, value: [1, 0, 0, 1] }] })],
      edges: [edge("age", "out", "gradient", "ratio"), edge("gradient", "out", "tint", "color")] });
    const newborns: Particle[] = [];
    for (let frame = 0; frame < 4 && !newborns.length; frame += 1) {
      step(system);
      newborns.push(...system.particles.filter((particle) => particle.age === 0));
    }
    expect(newborns.length).toBeGreaterThan(0);
    for (const particle of newborns) {
      const travel = Vector3.TransformNormal(particle.direction, camera.getViewMatrix());
      expect(Math.cos(particle.angle - Math.atan2(travel.y, travel.x))).toBeCloseTo(1, 5);
      expect(particle.color.asArray()).toEqual([0, 1, 0, 1]);
    }
  });

  it.each(["world", "local"] as const)("steps a newborn's life from its birth, no update counted twice, in %s Space", (space) => {
    const fired: number[] = [];
    // Each update multiplies Size by 1.5 and Direction by 0.5 whatever its seconds, and On Spawn's condition holds at birth.
    const { system, world } = underTurnedEmitter(space, [node("shape", "shape.point"), node("grow", "update.size"), node("slow", "update.direction"), node("move", "update.basicPosition"),
      node("spawn", "trigger.spawn", { emitterGuid: "spark" })], { frames: 60, power: 60,
      extra: [node("size", "input.contextual.size"), node("larger", "math.multiply", { "default:b": [1.5] }), node("direction", "input.contextual.direction"), node("slower", "math.multiply", { "default:b": [0.5] }),
        node("age", "input.contextual.age"), node("delta", "input.system.deltaTime"), node("first", "logic.condition", { test: "lessOrEqual" })],
      edges: [edge("size", "out", "larger", "a"), edge("larger", "out", "grow", "size"), edge("direction", "out", "slower", "a"), edge("slower", "out", "slow", "direction"),
        edge("age", "out", "first", "a"), edge("delta", "out", "first", "b"), edge("first", "out", "spawn", "condition")],
      spawn: { fire: (_position, _velocity, now) => fired.push(now) } });
    expect((system as unknown as { _actualFrame: number })._actualFrame).toBeCloseTo(1, 9);
    const stepped = system.particles.filter((particle) => particle.age > 0);
    expect(fired).toHaveLength(stepped.length);
    const up = Vector3.TransformNormal(Vector3.Up(), world);
    for (const particle of stepped.filter((entry) => entry.age < 0.2)) {
      const steps = Math.round(particle.age * 60);
      expect(particle.age).toBeCloseTo(steps / 60, 9);
      expect(particle.size / 1.5 ** steps).toBeCloseTo(100, 6);
      expect(particle.direction.length()).toBeCloseTo(60 * 0.5 ** steps, 6);
      // 60 cm/s over sixtieths of a second, halved before each: 0.5 + 0.25 + ...
      const travelled = particle.position.subtract(new Vector3(500, 200, -300));
      expect(Vector3.Distance(travelled, up.scale(1 - 0.5 ** steps))).toBeLessThan(1e-3);
    }
  });

  it("draws a newborn as it was born where an update divides by Delta Time, which is 0 in its first frame", () => {
    const { system } = underTurnedEmitter("world", [node("shape", "shape.point"), node("size", "update.size"), node("turn", "update.angle"), node("push", "update.position")], { frames: 60, power: 60,
      extra: [node("delta", "input.system.deltaTime"), node("rate", "math.divide", { "default:a": [2] }), node("none", "math.divide", { "default:a": [0] }),
        node("at", "input.contextual.position"), node("far", "math.divide")],
      edges: [edge("delta", "out", "rate", "b"), edge("rate", "out", "size", "size"), edge("delta", "out", "none", "b"), edge("none", "out", "turn", "angle"),
        edge("at", "out", "far", "a"), edge("delta", "out", "far", "b"), edge("far", "out", "push", "position")] });
    const born = () => system.particles.filter((particle) => particle.age === 0);
    for (let frame = 0; frame < 60 && !born().length; frame += 1) step(system);
    const newborns = born();
    expect(newborns.length).toBeGreaterThan(0);
    for (const particle of newborns) {
      expect([particle.size, particle.angle]).toEqual([100, 0]);
      expect(particle.position.equalsWithEpsilon(new Vector3(500, 200, -300), 1e-9)).toBe(true);
    }
    // Its first real step has seconds to divide by.
    for (const particle of system.particles.filter((entry) => entry.age > 0)) expect(particle.size).toBeCloseTo(120, 6);
  });

  it("counts a negative or invalid Emit Rate as 0, so the rate that follows emits at once", () => {
    const born = (rate: ParticleGraphNode[], edges: ReturnType<typeof edge>[]) => {
      const doc = withSpine([], [node("time", "input.system.time"), node("shifted", "math.subtract", { "default:b": [0.99] }), ...rate], [
        edge("time", "out", "shifted", "a"), ...edges]);
      doc.nodes = doc.nodes.map((entry) => (entry.id === "create" ? { ...entry, properties: { ...entry.properties, "default:lifetime": [9] } } : entry));
      const { system } = built(realize(planOf(doc)).result);
      system.start(0);
      step(system, 59);
      expect(system.particles.length).toBe(0);
      step(system, 60);
      return system.particles.length;
    };
    // -30 a second for a second, then 30.
    expect(born([node("sign", "math.sign"), node("rate", "math.multiply", { "default:b": [30] })],
      [edge("shifted", "out", "sign", "value"), edge("sign", "out", "rate", "a"), edge("rate", "out", "output", "emitRate")])).toBeGreaterThanOrEqual(29);
    // The square root of a negative number, then up to 25.5 a second (17 in the first second).
    expect(born([node("root", "math.sqrt"), node("rate", "math.multiply", { "default:b": [25.5] })],
      [edge("shifted", "out", "root", "value"), edge("root", "out", "rate", "a"), edge("rate", "out", "output", "emitRate")])).toBeGreaterThanOrEqual(16);
  });

  it("pushes particles with the Noise node's pixels every frame, and not at all until it has them", () => {
    const doc = withSpine([node("noise", "update.noise", { "default:strength": [6, 6, 6] })]);
    let pixels: { width: number; height: number; data: Uint8Array } | null = null;
    const { scene, emitter } = host();
    const result = realizeParticleGraph(planOf(doc), { scene, name: "graph", emitter, space: "world",
      noise: (textureGuid) => { expect(textureGuid).toBeNull(); return { pixels: () => pixels }; } });
    const { system } = built(result);
    system.start(0);
    step(system, 5);
    const particle = system.particles[0]!;
    const before = particle.direction.clone();
    step(system, 1);
    // No pixels yet: the direction is untouched.
    expect(particle.direction.equalsWithEpsilon(before, 1e-9)).toBe(true);
    // All red: every axis gets the full Strength, scaled by this frame's seconds.
    pixels = { width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) };
    step(system, 1);
    const pushed = particle.direction.subtract(before);
    expect(pushed.x).toBeCloseTo(6 / 60, 6);
    expect(pushed.y).toBeCloseTo(6 / 60, 6);
    expect(pushed.z).toBeCloseTo(6 / 60, 6);
  });

  it("spawns Mesh Shape particles on the source's triangles, along the normal and in its colour, and at the emitter without one", () => {
    // One triangle at height 2, facing up, coloured red.
    const triangle = { positions: [0, 2, 0, 1, 2, 0, 0, 2, 1], indices: [0, 1, 2], normals: [0, 1, 0, 0, 1, 0, 0, 1, 0],
      colors: [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1] };
    let geometry: typeof triangle | null = null;
    const doc = withSpine([], [], []);
    const shape = doc.nodes.find((entry) => entry.id === "shape")!;
    shape.type = "shape.mesh";
    shape.properties = { source: "ownerMesh", modelGuid: null, useMeshNormals: true, useMeshColor: true };
    const { scene, emitter } = host();
    const result = realizeParticleGraph(planOf(doc), { scene, name: "graph", emitter, space: "world",
      meshShape: (properties) => { expect(properties.source).toBe("ownerMesh"); return { geometry: () => geometry }; } });
    const { system } = built(result);
    system.start(0);
    step(system, 3);
    // Without geometry, at the emitter.
    const early = system.particles[0]!;
    expect(early.position.length()).toBeLessThan(0.5);
    geometry = triangle;
    step(system, 10);
    const late = system.particles.filter((particle) => particle.age < 0.1);
    expect(late.length).toBeGreaterThan(0);
    for (const particle of late) {
      // The default graph's Update Color scales the Initial Color by a gradient.
      expect(particle.initialColor.r).toBeCloseTo(1, 6);
      expect(particle.initialColor.g).toBeCloseTo(0, 6);
      expect(particle.direction.normalizeToNew().y).toBeCloseTo(1, 6);
      expect(particle.position.x).toBeGreaterThanOrEqual(-1e-6);
      expect(particle.position.z).toBeGreaterThanOrEqual(-1e-6);
      expect(particle.position.x + particle.position.z).toBeLessThanOrEqual(1 + 0.5);
    }
  });

  it("returns each parameter's blocks, whose value the running system reads without a rebuild, downstream math and Emit Rate included", () => {
    const doc = withSpine([node("size", "update.size")], [
      { id: "scale", type: "input.parameter", position: { x: 0, y: 0 }, properties: { parameterId: "p-scale", valueType: "float" } },
      { id: "rate", type: "input.parameter", position: { x: 0, y: 0 }, properties: { parameterId: "p-rate", valueType: "float" } },
      node("double", "math.multiply", { "default:b": [2] }),
    ], [edge("scale", "out", "double", "a"), edge("double", "out", "size", "size"), edge("rate", "out", "output", "emitRate")]);
    doc.parameters = [
      { id: "p-scale", name: "Scale", type: "float", defaultValue: [0.25] },
      { id: "p-rate", name: "Rate", type: "float", defaultValue: [0] },
    ];
    const { result } = realize(planOf(doc));
    const { system, parameterBlocks } = built(result) as Extract<RealizeParticleGraphResult, { ok: true }>;
    expect([...parameterBlocks.keys()].sort()).toEqual(["p-rate", "p-scale"]);
    system.start(0);
    step(system, 30);
    // Emit Rate 0: nothing yet.
    expect(system.getActiveCount()).toBe(0);
    parameterBlocks.get("p-rate")![0]!.value = 60;
    step(system, 30);
    expect(system.getActiveCount()).toBeGreaterThan(20);
    expect(system.particles[0]!.size).toBeCloseTo(0.5, 6);
    // A new value reaches particles through Multiply on the next frame.
    parameterBlocks.get("p-scale")![0]!.value = 1.5;
    step(system, 1);
    expect(system.particles[0]!.size).toBeCloseTo(3, 6);
  });

  it("reads a Global Parameter from its source and follows each change without a rebuild", () => {
    const doc = withSpine([node("size", "update.size")], [
      { id: "global", type: "global.parameter", position: { x: 0, y: 0 }, properties: { collectionGuid: "fx", parameterId: "scale", valueType: "float" } },
    ], [edge("global", "out", "size", "size")]);
    const defaults: GlobalParameterValueSource = {
      revision: 0,
      value: (collectionGuid, parameterId) => (collectionGuid === "fx" && parameterId === "scale" ? [0.25] : null),
      subscribe: () => () => undefined,
    };
    const session = new GlobalParameterSession(defaults);
    const { result } = realize(planOf(doc), "world", undefined, session);
    const { system } = built(result);
    system.start(0);
    step(system, 30);
    expect(system.getActiveCount()).toBeGreaterThan(0);
    expect(system.particles[0]!.size).toBeCloseTo(0.25, 6);
    session.set("fx", "scale", [2]);
    step(system, 1);
    expect(system.particles[0]!.size).toBeCloseTo(2, 6);
    // Dropping the session's value returns every particle to the default.
    session.set("fx", "scale", null);
    step(system, 1);
    expect(system.particles[0]!.size).toBeCloseTo(0.25, 6);
  });

  it("turns on Babylon's animation sheet for a Sprite Sheet and steps each particle's cell with Animate Sprite Sheet", () => {
    const settings = { columns: 2, rows: 2, startCell: 1, endCell: 3, framesPerSecond: 10, loop: true, randomStartCell: false };
    const { system } = built(realize(planOf(withSpine([node("sheet", "sprite.setup", settings), node("animate", "update.basicSprite")]))).result);
    expect((system as unknown as { _isAnimationSheetEnabled: boolean })._isAnimationSheetEnabled).toBe(true);
    // Babylon sizes a cell in texels of particleTexture, the 1 × 1 readiness texture.
    expect([system.spriteCellWidth, system.spriteCellHeight]).toEqual([0.5, 0.5]);
    expect(system.particleTexture!.getSize()).toEqual({ width: 1, height: 1 });
    const defines: string[] = [];
    system.fillDefines(defines, system.blendMode, false);
    expect(defines).toContain("#define ANIMATESHEET");
    system.start(0);
    step(system, 40);
    // Born on Start Cell, then 10 cells a second through End Cell and round again.
    const updated = system.particles.filter((particle) => particle.age > 1 / 30);
    expect(updated.length).toBeGreaterThan(5);
    for (const particle of updated) expect(particle.cellIndex).toBe(animatedSpriteCell(settings, 1, particle.age));
    expect(new Set(updated.map((particle) => particle.cellIndex)).size).toBe(3);
    for (const particle of system.particles.filter((entry) => entry.age === 0)) expect(particle.cellIndex).toBe(1);
  });

  it("starts particles on random cells, sets cells from Update Sprite Cell within the sheet, and needs a Sprite Sheet", () => {
    const sheet = (properties: Record<string, unknown>) => node("sheet", "sprite.setup", { columns: 2, rows: 2, startCell: 1, endCell: 3, ...properties });
    const random = built(realize(planOf(withSpine([sheet({ randomStartCell: true, framesPerSecond: 0 }), node("animate", "update.basicSprite")]))).result).system;
    // Babylon draws each start cell from Math.random: a fixed, evenly spread sequence makes every cell certain to
    // appear, where real randomness leaves one out of a small live set now and then.
    let draw = 0;
    const spread = vi.spyOn(Math, "random").mockImplementation(() => ((draw++ * 7) % 16) / 16);
    try {
      random.start(0);
      step(random, 40);
    } finally {
      spread.mockRestore();
    }
    const cells = new Set(random.particles.map((particle) => particle.cellIndex));
    expect([...cells].sort()).toEqual([1, 2, 3]);

    const cellOf = (value: number) => {
      const { system } = built(realize(planOf(withSpine([sheet({}), node("cell", "update.spriteCell", { "default:cell": [value] })]))).result);
      system.start(0);
      step(system, 10);
      return [...new Set(system.particles.filter((particle) => particle.age > 1 / 30).map((particle) => particle.cellIndex))];
    };
    expect(cellOf(2.7)).toEqual([2]);
    expect(cellOf(9)).toEqual([3]);
    expect(cellOf(-4)).toEqual([0]);

    // Without a Sprite Sheet the sheet stays off and Animate Sprite Sheet changes nothing.
    const { system: bare } = built(realize(planOf(withSpine([node("animate", "update.basicSprite")]))).result);
    expect((bare as unknown as { _isAnimationSheetEnabled: boolean })._isAnimationSheetEnabled).toBe(false);
    bare.start(0);
    step(bare, 10);
    expect(new Set(bare.particles.map((particle) => particle.cellIndex))).toEqual(new Set([0]));
  });

  it("keeps each particle's Noise push, start cell and Local Variable for its whole life, whichever particles die around it", () => {
    const doc = withSpine([
      node("noise", "update.noise", { "default:strength": [600, 600, 600] }),
      node("sheet", "sprite.setup", { columns: 8, rows: 8, startCell: 0, endCell: 63, framesPerSecond: 10, loop: true, randomStartCell: true }),
      node("animate", "update.basicSprite"),
      node("size", "update.size"),
    ], [
      node("random", "random.range", { valueType: "float", lock: "everyRead", "default:min": [0], "default:max": [1] }),
      node("keep", "utility.localVariable", { scope: "particle" }),
    ], [edge("random", "out", "keep", "value"), edge("keep", "out", "size", "size")]);
    /** Two bursts of 12 with a step in between: every particle by its order of birth, with what the nodes gave it, after each step. */
    const run = (dies: (born: number) => boolean) => {
      let seed = 1;
      const random = vi.spyOn(Math, "random").mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
      try {
        const { system } = built(realize(planOf(doc)).result);
        system.start(0);
        let first: number | null = null;
        const steps: Array<Map<number, { cell: number; size: number; direction: number[] }>> = [];
        for (let frame = 0; frame < 16; frame += 1) {
          system.manualEmitCount = frame === 0 || frame === 8 ? 12 : 0;
          step(system);
          first ??= Math.min(...system.particles.map((particle) => particle.id));
          // No particle dies in the step that first updates a newborn, so both runs draw their randoms in one order.
          for (const particle of system.particles) particle.lifeTime = dies(particle.id - first) ? 4.5 / 60 : 10;
          steps.push(new Map(system.particles.map((particle) => [particle.id - first!,
            { cell: particle.cellIndex, size: particle.size, direction: particle.direction.asArray() }])));
        }
        return steps;
      } finally {
        random.mockRestore();
      }
    };
    const undisturbed = run(() => false);
    // The first, one in the middle, and others whose object a survivor or a newborn takes over.
    const withDeaths = run((born) => born % 3 === 0);
    expect(undisturbed.at(-1)!.size).toBe(24);
    expect([...withDeaths.at(-1)!.keys()].sort((a, b) => a - b)).toEqual([...Array(24).keys()].filter((born) => born % 3 !== 0));
    // The nodes gave the particles values of their own to lose.
    for (const value of ["cell", "size"] as const) expect(new Set([...undisturbed.at(-1)!.values()].map((entry) => entry[value])).size).toBeGreaterThan(10);
    expect(new Set([...undisturbed.at(-1)!.values()].map((entry) => entry.direction[0])).size).toBe(24);
    withDeaths.forEach((particles, frame) => {
      for (const [born, values] of particles) expect({ frame, born, ...values }).toEqual({ frame, born, ...undisturbed[frame]!.get(born) });
    });
  });

  it("hands Spawn Emitter's sink the firing particle's world position, velocity and the simulated seconds", () => {
    const fires: Array<{ position: number[]; velocity: number[]; now: number }> = [];
    const sink = { fire: (position: { asArray(): number[] }, velocity: { asArray(): number[] }, now: number) =>
      fires.push({ position: position.asArray(), velocity: velocity.asArray(), now }) };
    const graph = (wired: boolean, properties: Record<string, unknown> = {}) => withSpine([node("spawn", "trigger.spawn", { emitterGuid: "spark", ...properties })],
      wired ? [node("one", "const.float", { value: [1] })] : [], wired ? [edge("one", "out", "spawn", "condition")] : []);
    const seen: Array<Record<string, unknown>> = [];
    const run = (doc: ParticleGraphDocument, space: ParticleSpace) => {
      const { scene, emitter } = host();
      // 5 m along X: particles fire within 2 m of it.
      emitter.position.set(500, 0, 0);
      emitter.computeWorldMatrix(true);
      const result = realizeParticleGraph(planOf(doc), { scene, name: "graph", emitter, space,
        spawn: (properties) => { seen.push(properties); return sink as never; } });
      const { system } = built(result);
      system.start(0);
      step(system, 10);
      return system;
    };
    // Condition 0 (unwired) never fires.
    run(graph(false), "world");
    expect(fires).toEqual([]);
    expect(seen[0]).toMatchObject({ emitterGuid: "spark", limit: 8 });
    // Not 0: every updated particle, every frame, in world space with the system's own clock.
    const world = run(graph(true), "world");
    expect(fires.length).toBeGreaterThan(5);
    expect(fires.at(-1)!.now).toBeCloseTo((world as unknown as { _actualFrame: number })._actualFrame, 9);
    for (const fire of fires) expect(fire.position[0]).toBeGreaterThan(300);
    // Local Space particles are carried to world space.
    fires.length = 0;
    run(graph(true), "local");
    expect(fires.length).toBeGreaterThan(5);
    for (const fire of fires) expect(fire.position[0]).toBeGreaterThan(300);
  });

  it("counts the simulated seconds a Spawn Emitter tells its sink through Pre Warm, slower time, gaps, pause and the drain", () => {
    let now = Number.NaN;
    const doc = withSpine([node("spawn", "trigger.spawn", { emitterGuid: "spark" })], [node("one", "const.float", { value: [1] })],
      [edge("one", "out", "spawn", "condition")]);
    const { scene, emitter } = host();
    const { system } = built(realizeParticleGraph(planOf(doc, { prewarm: 1 }), { scene, name: "graph", emitter, space: "world",
      spawn: () => ({ fire: (_position, _velocity, seconds) => { now = seconds; } }) }));
    system.start(0);
    expect(now).toBeCloseTo(1, 6);
    // From here each step is 1/60 s at full speed.
    system.preWarmStepOffset = 1 / 60 / system.updateSpeed;
    step(system, 6);
    expect(now).toBeCloseTo(1.1, 6);
    system.updateSpeed /= 2;
    step(system, 12);
    expect(now).toBeCloseTo(1.2, 6);
    system.updateSpeed *= 2;
    system.paused = true;
    step(system, 60);
    system.paused = false;
    // Two seconds without a birth: the last 1.5 s particle dies, and nothing is there to fire.
    system.manualEmitCount = 0;
    step(system, 120);
    expect(system.particles).toEqual([]);
    expect(now).toBeLessThan(2.8);
    system.manualEmitCount = 1;
    step(system, 6);
    expect(now).toBeCloseTo(3.3, 6);
    system.stop();
    step(system, 30);
    expect(now).toBeCloseTo(3.8, 6);
  });

  it("emits fractional and computed Emit Rates", () => {
    const slow = createDefaultParticleGraphDocument();
    slow.nodes = slow.nodes.map((entry) => entry.id === "output" ? { ...entry, properties: { "default:emitRate": [0.5] } }
      : entry.id === "create" ? { ...entry, properties: { ...entry.properties, "default:lifetime": [10] } } : entry);
    const fractional = built(realize(planOf(slow)).result).system;
    fractional.start(0);
    // 0.5 /s for about 4 s; Babylon carries the fraction between frames.
    step(fractional, 246);
    expect(fractional.getActiveCount()).toBeGreaterThanOrEqual(1);
    expect(fractional.getActiveCount()).toBeLessThanOrEqual(2);

    const computed = createDefaultParticleGraphDocument();
    computed.nodes.push(node("time", "input.system.time"), node("rate", "math.multiply", { "default:b": [60] }));
    computed.edges.push(edge("time", "out", "rate", "a"), edge("rate", "out", "output", "emitRate"));
    const ramp = built(realize(planOf(computed)).result).system;
    ramp.start(0);
    step(ramp, 60);
    // Rate 60 × Time over the first second: about 30 particles.
    expect(ramp.getActiveCount()).toBeGreaterThan(20);
    expect(ramp.getActiveCount()).toBeLessThan(40);
  });
});

/** Update node consuming a value of `type`, spliced into the spine. */
const CONSUMERS: Readonly<Record<ParticleNumericType, { type: string; pin: string }>> = {
  float: { type: "update.size", pin: "size" },
  vec2: { type: "update.scale", pin: "scale" },
  vec3: { type: "update.direction", pin: "direction" },
  color: { type: "update.color", pin: "color" },
};

/** The default graph plus `type`: spine nodes join the spine, value nodes feed an update node. */
function graphWith(type: string): ParticleGraphDocument {
  const subject = node("subject", type, type === "input.parameter" ? { parameterId: "p" }
    : type === "global.parameter" ? { collectionGuid: "fx", parameterId: "p", valueType: "float" } : {});
  const definition = particleNodeDefinitionFor(subject)!;
  // Required value pins without a wire get an authored default.
  for (const pin of definition.inputs) {
    if (!pin.required || pin.type.kind === "particle") continue;
    const kind: ParticleNumericType = pin.type.kind === "generic" ? pin.type.fallback ?? "float"
      : pin.type.kind === "wildcard" ? "float" : pin.type.kind;
    subject.properties[`default:${pin.id}`] = resizeParticleValue([0.5], kind);
  }
  if (definition.role === "shape" || definition.role === "update") return withSpine([subject]);
  const output = definition.outputs[0]!;
  const kind: ParticleNumericType = output.type.kind === "particle" ? "float"
    : output.type.kind === "generic" ? output.type.fallback ?? "float"
    : output.type.kind === "wildcard" ? "float" : output.type.kind;
  const consumer = CONSUMERS[kind];
  const doc = withSpine([node("consumer", consumer.type)], [subject], [edge("subject", output.id, "consumer", consumer.pin)]);
  // A Parameter node needs its parameter declared.
  if (type === "input.parameter") doc.parameters = [{ id: "p", name: "Value", type: "float", defaultValue: [0.5] }];
  return doc;
}

describe("Particle Graph catalog", () => {
  // A Reroute is collapsed before lowering, so it never reaches a block.
  const types = PARTICLE_CATALOG.filter((definition) => !definition.terminal && definition.role !== "create" && definition.type !== "utility.reroute")
    .map((definition) => definition.type);

  it.each(types)("builds and simulates %s", (type) => {
    const { result } = realize(planOf(graphWith(type)));
    const { system } = built(result);
    system.start(0);
    expect(() => step(system, 20)).not.toThrow();
    expect(system.getActiveCount()).toBeGreaterThan(0);
  });

  it.each(types)("pins %s's port types to what Babylon resolves, and simulates exactly as unpinned ports do", (type) => {
    const resolve = Object.getOwnPropertyDescriptor(NodeParticleConnectionPoint.prototype, "type")!.get!;
    const simulate = (unpin: boolean) => {
      // Babylon's own closures on both sides: they are what read the port types per particle.
      const built_ = built(realize(planOf(graphWith(type)), "world", undefined, undefined, false).result);
      const ports = built_.set.attachedBlocks.flatMap((block) => [...block.inputs, ...block.outputs]);
      for (const port of ports) {
        expect(Object.hasOwn(port, "type")).toBe(true);
        expect(port.type).toBe(resolve.call(port));
        if (unpin) Reflect.deleteProperty(port, "type");
      }
      // The same random sequence for both runs.
      let seed = 12345;
      const random = vi.spyOn(Math, "random").mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
      try {
        built_.system.start(0);
        step(built_.system, 20);
      } finally {
        random.mockRestore();
      }
      const particles = (built_.system as unknown as { _particles: Particle[] })._particles;
      return particles.map((p) => [p.position.asArray(), p.direction.asArray(), p.color.asArray(), p.size, p.angle,
        p.scale.asArray(), p.age, p.lifeTime, p.cellIndex]);
    };
    const pinned = simulate(false);
    expect(pinned.length).toBeGreaterThan(0);
    expect(pinned).toEqual(simulate(true));
  });

  it.each(types)("simulates %s through its particles' deaths exactly as Babylon's own update closures do", (type) => {
    const compiled = seededRun(built(realize(planOf(graphWith(type))).result).system, 150);
    const babylon = seededRun(built(realize(planOf(graphWith(type)), "world", undefined, undefined, false).result).system, 150);
    expect(babylon.deaths).toBeGreaterThan(0);
    expect(compiled.particles.length).toBeGreaterThan(0);
    expect(compiled).toEqual(babylon);
  });
});

/**
 * `frames` seeded 1/60 s steps from a fresh start: every live particle's state, the random generator's final state
 * (a read made more or fewer times than Babylon makes it changes it) and how many particles died.
 */
function seededRun(system: ParticleSystem, frames: number, between?: { at: number; write: () => void }) {
  let seed = 12345;
  let deaths = 0;
  const owner = system as unknown as { recycleParticle: (particle: Particle) => void };
  const recycle = owner.recycleParticle;
  owner.recycleParticle = (particle) => { deaths += 1; recycle(particle); };
  const random = vi.spyOn(Math, "random").mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
  try {
    system.start(0);
    for (let frame = 0; frame < frames; frame++) {
      if (frame === between?.at) between.write();
      step(system);
    }
  } finally {
    random.mockRestore();
  }
  return {
    particles: (system as unknown as { _particles: Particle[] })._particles.map((p) => [p.position.asArray(), p.direction.asArray(),
      p.color.asArray(), p.size, p.angle, p.scale.asArray(), p.age, p.lifeTime, p.cellIndex]),
    seed,
    deaths,
  };
}

const NUMERIC_TYPES: readonly ParticleNumericType[] = ["float", "vec2", "vec3", "color"];

/**
 * Every value node at every type it can take (each type a generic pin group accepts, or its Value Type), with every
 * input wired from a constant of the type it then has: what a typed graph builds, Clamp bounds and Lerp gradients wired.
 */
function typedValueGraphs(): [string, ParticleNumericType][] {
  const cases: [string, ParticleNumericType][] = [];
  for (const definition of PARTICLE_CATALOG) {
    if (definition.terminal || definition.role !== "value" || definition.type.endsWith(".parameter")) continue;
    const properties = newParticleNodeProperties(definition.type);
    const group = definition.inputs.map((pin) => pin.type).find((pinType) => pinType.kind === "generic");
    const accepts = group?.kind === "generic" ? group.accepts ?? NUMERIC_TYPES : null;
    // A group whose fallback is not Float (Normalized Lerp) never takes Float.
    const takesFloat = group?.kind === "generic" && (group.fallback ?? "float") === "float";
    const kinds = "valueType" in properties ? NUMERIC_TYPES
      : accepts ? NUMERIC_TYPES.filter((kind) => (kind === "float" ? takesFloat : accepts.includes(kind))) : [];
    for (const kind of kinds) cases.push([definition.type, kind]);
  }
  return cases;
}

function typedValueGraph(type: string, kind: ParticleNumericType): ParticleGraphDocument {
  const properties = newParticleNodeProperties(type);
  if ("valueType" in properties) properties.valueType = kind;
  if (type === "gradient.sample") {
    properties.stops = [0, 0.6, 1].map((position, index) => ({ position, value: resizeParticleValue([0.2 + 0.35 * index], kind) }));
  }
  const subject = node("subject", type, properties);
  const definition = particleNodeDefinitionFor(subject)!;
  const extra: ParticleGraphNode[] = [subject];
  const edges: ReturnType<typeof edge>[] = [];
  definition.inputs.forEach((pin, index) => {
    if (pin.type.kind === "particle") return;
    const pinKind: ParticleNumericType = pin.type.kind === "generic" || pin.type.kind === "wildcard" ? kind : pin.type.kind;
    const id = `c-${pin.id}`;
    // Distinct values in (0, 1): a valid Lerp gradient, Clamp bounds that bite, no division by zero.
    extra.push(node(id, `const.${pinKind}`, { value: resizeParticleValue([0.15 + 0.2 * (index % 4)], pinKind) }));
    edges.push(edge(id, "out", "subject", pin.id));
  });
  const output = definition.outputs[0]!;
  const outKind: ParticleNumericType = output.type.kind === "generic" ? kind : output.type.kind as ParticleNumericType;
  const consumer = CONSUMERS[outKind];
  return withSpine([node("consumer", consumer.type)], extra, [...edges, edge("subject", output.id, "consumer", consumer.pin)]);
}

describe("Particle Graph update compilation", () => {
  it.each(typedValueGraphs())("simulates %s at %s, every input wired, exactly as Babylon's own update closures do", (type, kind) => {
    const compiled = seededRun(built(realize(planOf(typedValueGraph(type, kind))).result).system, 150);
    const babylon = seededRun(built(realize(planOf(typedValueGraph(type, kind)), "world", undefined, undefined, false).result).system, 150);
    expect(babylon.deaths).toBeGreaterThan(0);
    expect(compiled).toEqual(babylon);
  });

  type Queue = { process: { name: string }; nextItem: Queue | null };
  const processNames = (system: ParticleSystem) => {
    const names: string[] = [];
    for (let item = (system as unknown as { _updateQueueStart: Queue | null })._updateQueueStart; item; item = item.nextItem) names.push(item.process.name);
    return names;
  };

  it("replaces the processes of the update blocks it compiles and keeps Babylon's for the rest", () => {
    // The default graph: Apply Velocity (Babylon's, kept) then Update Color (compiled).
    expect(processNames(built(realize(planOf(createDefaultParticleGraphDocument())).result).system)).toEqual(["processPosition", ""]);
    expect(processNames(built(realize(planOf(createDefaultParticleGraphDocument()), "world", undefined, undefined, false).result).system))
      .toEqual(["processPosition", "processColor"]);
  });

  /** `levels` Adds each reading the one below twice, from `source`, into Update Size: 2^levels reads of it by pulling. */
  const diamond = (levels: number, source: ParticleGraphNode) => {
    const extra = [source];
    const edges: ReturnType<typeof edge>[] = [];
    let previous = source.id;
    for (let level = 0; level < levels; level++) {
      extra.push(node(`sum${level}`, "math.add"));
      edges.push(edge(previous, "out", `sum${level}`, "a"), edge(previous, "out", `sum${level}`, "b"));
      previous = `sum${level}`;
    }
    return withSpine([node("size", "update.size")], extra, [...edges, edge(previous, "out", "size", "size")]);
  };
  const sizeProcess = (system: ParticleSystem) => {
    let item = (system as unknown as { _updateQueueStart: Queue | null })._updateQueueStart;
    // Apply Velocity, then Update Size.
    item = item!.nextItem;
    return item!.process as unknown as (...args: unknown[]) => void;
  };

  it("evaluates a value read along many paths once per update, as Babylon's closures value it", () => {
    const doc = diamond(10, node("age", "input.contextual.normalizedAge"));
    const compiled = built(realize(planOf(doc)).result).system;
    // A thousand reads by pulling; one evaluation per level here.
    expect(sizeProcess(compiled).name).toBe("");
    expect(sizeProcess(compiled).toString().split("\n").length).toBeLessThan(80);
    const babylon = seededRun(built(realize(planOf(doc), "world", undefined, undefined, false).result).system, 150);
    expect(babylon.deaths).toBeGreaterThan(0);
    expect(seededRun(compiled, 150)).toEqual(babylon);
    // Babylon's side pulls the value a thousand times a particle: a second and a half under coverage on a quiet machine, over five on a busy runner.
  }, 30_000);

  it("keeps Babylon's update, with a warning, for reads too many to generate", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // A Random rolled on every read is read along every path: 2^13 reads, more statements than one update holds.
      expect(2 ** 13).toBeGreaterThan(PARTICLE_MAX_EMITTED_STATEMENTS);
      const doc = diamond(13, node("roll", "random.range", { lock: "everyRead" }));
      const { system } = built(realize(planOf(doc)).result);
      expect(sizeProcess(system).name).toBe("processSize");
      expect(warn).toHaveBeenCalledOnce();
      expect(String(warn.mock.calls[0]![0])).toContain(`${PARTICLE_MAX_EMITTED_STATEMENTS} statements`);
      system.start(0);
      step(system, 20);
      expect(system.getActiveCount()).toBeGreaterThan(0);
    } finally {
      warn.mockRestore();
    }
  });

  it("truncates Math only to an Int result: an Int times a vector or a Float keeps its value", () => {
    // Babylon makes no Int constants from a graph; this one does, as a Babylon block that outputs an Int would.
    const int: ParticleBlockAdapter = ({ name }) => {
      const block = new ParticleInputBlock(name, NodeParticleBlockConnectionPointTypes.Int);
      block.value = 2;
      return { blocks: [block], inputs: {}, outputs: { out: block.output } };
    };
    const doc = withSpine([node("direction", "update.direction"), node("size", "update.size")], [
      node("two", "const.float"),
      node("heading", "const.vec3", { value: [0.5, 1.5, -2.5] }),
      node("half", "const.float"),
      node("toward", "math.multiply"),
      node("scaled", "math.multiply"),
    ], [
      edge("two", "out", "toward", "a"), edge("heading", "out", "toward", "b"), edge("toward", "out", "direction", "direction"),
      edge("two", "out", "scaled", "a"), edge("half", "out", "scaled", "b"), edge("scaled", "out", "size", "size"),
    ]);
    // "two" is the Int; "half" keeps the Float constant adapter with its value.
    doc.nodes.find((entry) => entry.id === "half")!.properties.value = [0.75];
    const adapters = { "const.float": (context: Parameters<ParticleBlockAdapter>[0]) =>
      context.operation.id === "two" ? int(context) : PARTICLE_BLOCK_ADAPTERS["const.float"]!(context) };
    const { system } = built(realize(planOf(doc), "world", adapters).result);
    system.start(0);
    step(system, 20);
    // Those born on the last step have not run the update yet.
    const updated = (system as unknown as { _particles: Particle[] })._particles.filter((particle) => particle.age > 0.05);
    expect(updated.length).toBeGreaterThan(0);
    for (const particle of updated) {
      expect(particle.direction.asArray()).toEqual([1, 3, -5]);
      expect(particle.size).toBe(1.5);
    }
  });

  it("simulates a Local Space graph exactly as Babylon's own update closures do", () => {
    const doc = withSpine([node("gravity", "force.gravity", { "default:acceleration": [0, -2, 0.5] })]);
    const compiled = seededRun(built(realize(planOf(doc), "local").result).system, 150);
    const babylon = seededRun(built(realize(planOf(doc), "local", undefined, undefined, false).result).system, 150);
    expect(babylon.deaths).toBeGreaterThan(0);
    expect(compiled).toEqual(babylon);
  });

  it("applies a parameter written while the system runs on the next step, as Babylon's closures do", () => {
    const doc = withSpine([node("size", "update.size"), node("gravity", "force.gravity")], [
      { id: "scale", type: "input.parameter", position: { x: 0, y: 0 }, properties: { parameterId: "p-scale", valueType: "float" } },
      node("double", "math.multiply", { "default:b": [2] }),
      { id: "lift", type: "input.parameter", position: { x: 0, y: 0 }, properties: { parameterId: "p-lift", valueType: "vec3" } },
    ], [edge("scale", "out", "double", "a"), edge("double", "out", "size", "size"), edge("lift", "out", "gravity", "acceleration")]);
    doc.parameters = [
      { id: "p-scale", name: "Scale", type: "float", defaultValue: [0.25] },
      { id: "p-lift", name: "Lift", type: "vec3", defaultValue: [0, 1, 0] },
    ];
    const run = (compileUpdate: boolean) => {
      const { system, parameterBlocks } = built(realize(planOf(doc), "world", undefined, undefined, compileUpdate).result) as
        Extract<RealizeParticleGraphResult, { ok: true }>;
      return seededRun(system, 41, { at: 40, write: () => {
        parameterBlocks.get("p-scale")![0]!.value = 1.5;
        parameterBlocks.get("p-lift")![0]!.value = new Vector3(0, -3, 1);
      } });
    };
    const compiled = run(true);
    // The particles alive before the write took the new Scale on the step after it (those born on that step have not run
    // the update yet).
    expect(compiled.particles.length).toBeGreaterThan(0);
    expect(compiled.particles.filter((particle) => particle[3] === 3).length).toBeGreaterThan(0);
    expect(compiled).toEqual(run(false));
  });
});

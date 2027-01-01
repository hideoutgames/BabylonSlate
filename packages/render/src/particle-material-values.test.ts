import type { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Particle } from "@babylonjs/core/Particles/particle";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { gpuRenderParticlesVertexShader } from "@babylonjs/core/Shaders/gpuRenderParticles.vertex";
import { gpuUpdateParticlesVertexShader } from "@babylonjs/core/Shaders/gpuUpdateParticles.vertex";
import { particlesVertexShader } from "@babylonjs/core/Shaders/particles.vertex";
import type { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeParticleEmitterPayload, resolveBasicEmitterPlan } from "@haptic/assets";
import { createDefaultParticleGraphDocument, lowerParticleGraphDocument } from "@haptic/particle-graph";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { compileMaterialPlan } from "./material-compiler";
import { cpuParticleValuesShader, gpuParticleSeedShader, gpuParticleValuesShader } from "./particle-material-values";
import { realizeParticleGraph } from "./particle-graph-realize";
import { applyBasicEmitterPlan, bindParticleMaterial } from "./particle-system-factory";
import { createTestEngine } from "./test-support/test-engine";

const cleanup: (() => void)[] = [];
afterEach(() => { for (const dispose of cleanup.splice(0).reverse()) dispose(); vi.restoreAllMocks(); });

async function host() {
  const { scene, engine } = createTestEngine();
  cleanup.push(() => engine.dispose(), () => scene.dispose());
  /** A Particle Material that shows `type`, or the emitter's color without one. */
  const material = async (type?: string, options: { particlePreview?: boolean } = {}) => {
    const doc = createDefaultMaterialDocument("Particle", "particle");
    if (type) {
      doc.nodes.push({ id: "read", type, position: { x: 0, y: 0 }, properties: {} });
      doc.edges = [{ id: "shown", sourceNodeId: "read", sourcePinId: { "input.particleSpeed": "speed", "input.particleRelativeTime": "time" }[type] ?? "param1", targetNodeId: "output", targetPinId: "color" }];
    }
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: type ?? "plain", ...options });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    expect(await compiled.ready).toEqual([]);
    return compiled.material;
  };
  return { scene, engine, material };
}
const buffers = (system: ParticleSystem) => system.vertexBuffers as Record<string, VertexBuffer>;
const MOTION = "hapticParticleMotion";
/** The test Engine draws no instances: each particle is written once a corner. */
const CORNERS = 4;

describe("particle values for a Material", () => {
  it("adapts both of Babylon's vertex programs", () => {
    for (const adapted of [cpuParticleValuesShader(particlesVertexShader.shader), gpuParticleValuesShader(gpuRenderParticlesVertexShader.shader)]) {
      for (const varying of ["vHapticParticlePlace", "vHapticParticleVelocity", "vHapticParticleSize"]) expect(adapted.split(`${varying}=`)).toHaveLength(2);
    }
    // Babylon names the direction on the GPU for stretched billboards alone.
    expect(gpuParticleValuesShader(gpuRenderParticlesVertexShader.shader)).toContain("attribute vec3 direction;\n#ifdef BILLBOARDSTRETCHED\n#endif");
  });

  it("moves a GPU particle's seed on at its birth alone, where Babylon keeps one for each place in its buffer", () => {
    const [birth, life] = gpuParticleSeedShader(gpuUpdateParticlesVertexShader.shader).split("} else {float directionScale");
    expect(birth).toContain("outSeed=vec4(hapticSeed>>8u)/16777216.0;");
    expect(life).toContain("outLife=life;outSeed=seed;");
    expect(life).not.toContain("hapticSeed");
  });

  it("gives a system the second buffer and vertex program only while its Material reads a value", async () => {
    const { scene, material } = await host();
    const system = new ParticleSystem("sparks", 16, scene);
    const plain = await material(), reading = await material("input.particleRelativeTime");
    await bindParticleMaterial(system, plain);
    expect([system.vertexShaderName, buffers(system)[MOTION]]).toEqual(["particles", undefined]);
    await bindParticleMaterial(system, reading);
    const given = buffers(system)[MOTION]!;
    expect(system.vertexShaderName).toBe("hapticParticles");
    expect(system.getCustomEffect(0)!.getAttributesNames()).toContain(MOTION);
    await bindParticleMaterial(system, plain);
    expect([system.vertexShaderName, buffers(system)[MOTION]]).toEqual(["particles", undefined]);
    expect(given.getWrapperBuffer().getBuffer()).toBeNull();
    expect(system.getCustomEffect(0)!.getAttributesNames()).not.toContain(MOTION);
  });

  it("tells a CPU particle's velocity in the world as it really moves, and its relative time", async () => {
    const { scene, engine, material } = await host();
    scene.getAnimationRatio = () => 6;
    const emitter = MeshBuilder.CreateBox("emitter", {}, scene);
    emitter.rotation.z = Math.PI / 2;
    emitter.scaling.setAll(3);
    emitter.computeWorldMatrix(true);
    const system = new ParticleSystem("sparks", 4, scene);
    Object.assign(system, { emitter, isLocal: true, emitRate: 0, manualEmitCount: 2, minLifeTime: 2, maxLifeTime: 2, minEmitPower: 10, maxEmitPower: 10, updateSpeed: 1 / 60 });
    system.createPointEmitter(Vector3.Up(), Vector3.Up());
    system.addVelocityGradient(0, 2);
    system.addVelocityGradient(1, 1);
    system.addDragGradient(0, 0);
    system.addDragGradient(1, 0.5);
    await bindParticleMaterial(system, await material());
    vi.spyOn(system, "isReady").mockReturnValue(true);
    let frame = 100;
    vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
    const step = () => { frame += 1; system.animate(); };
    system.start(0);
    for (let steps = 0; steps < 5; steps += 1) step();
    // A system at rest writes no particle again: those alive get their values as the Material comes.
    const told = vi.spyOn(engine, "updateDynamicVertexBuffer");
    await bindParticleMaterial(system, await material("input.particleSpeed"));
    const values = () => (told.mock.lastCall![1] as Float32Array);
    const [first] = system.particles as Particle[];
    const ratio = first!.age / 2, speed = 10 * 3 * (2 - ratio) * (1 - ratio / 2);
    expect(ratio).toBeCloseTo(0.2, 5);
    for (const at of [0, CORNERS * 4]) expect([...values().subarray(at, at + 4)].map((value) => Number(value.toFixed(3)))).toEqual([-Number(speed.toFixed(3)), 0, 0, 0.2]);
    const before = first!.position.clone();
    step();
    const moved = first!.position.subtract(before).scale(1 / 0.1);
    expect(values()[0]).toBeCloseTo(moved.x, 3);
    expect(values()[3]).toBeCloseTo(0.25, 5);
  });

  /** Lets `system` step once a call, as its frames do. */
  const stepper = (scene: Scene, system: ParticleSystem) => {
    let frame = 100;
    vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
    vi.spyOn(system, "isReady").mockReturnValue(true);
    return () => { frame += 1; system.animate(); };
  };
  const DYNAMIC = "hapticParticleDynamic";

  it("gives each CPU particle the emitter's Dynamic Parameters: a constant, a number it keeps, and one over its life", async () => {
    const { scene, engine, material } = await host();
    scene.getAnimationRatio = () => 6;
    const planFor = (param1: number, enabled = true) => resolveBasicEmitterPlan(normalizeParticleEmitterPayload({
      spawn: { rate: { mode: "constant", value: 0 } }, initialize: { lifetime: { mode: "constant", value: 1 } },
      overLife: { dynamicParameters: { enabled, param1: { mode: "constant", value: param1 }, param2: { mode: "range", min: 10, max: 20 }, param3: { mode: "curve", keys: [{ t: 0, value: 0 }, { t: 0.2, value: 4 }, { t: 1, value: 0 }] } } },
    }), { backend: "cpu", space: "world" });
    const system = new ParticleSystem("sparks", 8, scene);
    Object.assign(system, { emitter: Vector3.Zero(), manualEmitCount: 8 });
    applyBasicEmitterPlan(system, planFor(3), "create");
    await bindParticleMaterial(system, await material("input.dynamicParameter"));
    expect(system.getCustomEffect(0)!.defines).toContain("#define HAPTIC_PARTICLE_DYNAMIC");
    expect(system.getCustomEffect(0)!.getAttributesNames()).toContain(DYNAMIC);
    const told = vi.spyOn(engine, "updateDynamicVertexBuffer"), step = stepper(scene, system);
    const values = (parameter: number) => Array.from({ length: 8 }, (_, particle) => (told.mock.lastCall![1] as Float32Array)[particle * CORNERS * 8 + 4 + parameter]!);
    system.start(0);
    step();
    step();
    const kept = values(1);
    expect(values(0)).toEqual(Array(8).fill(3));
    expect(Math.min(...kept)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...kept)).toBeLessThan(20);
    expect(new Set(kept).size).toBe(8);
    expect(values(2)[0]).toBeCloseTo(2, 5);
    expect(values(3)).toEqual(Array(8).fill(1));
    // An edit reaches particles that fly.
    applyBasicEmitterPlan(system, planFor(7), "live");
    step();
    step();
    expect(values(0)).toEqual(Array(8).fill(7));
    expect(values(1)).toEqual(kept);
    expect(values(2)[0]).toBeCloseTo(3.5, 5);
  });

  it("calls no function of its own for a CPU particle's Dynamic Parameters, which it writes in every frame", async () => {
    const { scene, material } = await host();
    const plan = resolveBasicEmitterPlan(normalizeParticleEmitterPayload({ overLife: { dynamicParameters: { enabled: true, param2: { mode: "range", min: 0, max: 1 } } } }), { backend: "cpu", space: "world" });
    const system = new ParticleSystem("sparks", 8, scene);
    Object.assign(system, { emitter: Vector3.Zero(), manualEmitCount: 8 });
    applyBasicEmitterPlan(system, plan, "create");
    await bindParticleMaterial(system, await material("input.dynamicParameter"));
    const step = stepper(scene, system);
    const walked = (["forEach", "map", "entries"] as const).map((method) => vi.spyOn(plan.dynamicParameters!, method));
    system.start(0);
    step();
    step();
    expect(system.particles).toHaveLength(8);
    for (const method of walked) expect(method).not.toHaveBeenCalled();
    // Nor does a birth make an object to keep its random number in.
    for (const particle of system.particles) expect(particle.metadata).toBeTypeOf("number");
  });

  it("leaves a Material its own Default Value where the emitter sets no Dynamic Parameters", async () => {
    const { scene, material } = await host();
    const system = new ParticleSystem("sparks", 8, scene);
    await bindParticleMaterial(system, await material("input.dynamicParameter"));
    expect(system.getCustomEffect(0)!.defines).not.toContain("HAPTIC_PARTICLE_DYNAMIC");
    expect(buffers(system)[DYNAMIC]).toBeUndefined();
  });

  it("gives a graph's particles what Update Dynamic Parameters sets, from their first picture on", async () => {
    const { scene, engine, material } = await host();
    scene.getAnimationRatio = () => 6;
    const doc = createDefaultParticleGraphDocument("Graph");
    doc.nodes.push({ id: "age", type: "input.contextual.normalizedAge", position: { x: 0, y: 0 }, properties: {} },
      { id: "dynamic", type: "update.dynamicParameters", position: { x: 0, y: 0 }, properties: { "default:param2": [5] } });
    const output = doc.edges.find((edge) => edge.targetNodeId === "output" && edge.targetPinId === "particle")!;
    doc.edges = doc.edges.filter((edge) => edge !== output);
    doc.edges.push({ ...output, id: "into", targetNodeId: "dynamic" }, { id: "on", sourceNodeId: "dynamic", sourcePinId: "out", targetNodeId: "output", targetPinId: "particle" },
      { id: "aged", sourceNodeId: "age", sourcePinId: "out", targetNodeId: "dynamic", targetPinId: "param1" });
    Object.assign(doc.nodes.find((node) => node.id === "create")!.properties, { "default:lifetime": [1] });
    const lowered = lowerParticleGraphDocument(doc);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const realized = realizeParticleGraph(lowered.plan, { scene, name: "graph", emitter: MeshBuilder.CreateBox("emitter", {}, scene), space: "world" });
    if (!realized.ok) throw new Error(JSON.stringify(realized.diagnostics));
    const { system } = realized;
    Object.assign(system, { manualEmitCount: 1 });
    await bindParticleMaterial(system, await material("input.dynamicParameter"));
    const told = vi.spyOn(engine, "updateDynamicVertexBuffer"), step = stepper(scene, system);
    const values = () => [...(told.mock.lastCall![1] as Float32Array).subarray(4, 8)].map((value) => Number(value.toFixed(4)));
    system.start(0);
    step();
    expect(values()).toEqual([0, 5, 1, 1]);
    step();
    step();
    expect(values()).toEqual([0.2, 5, 1, 1]);
  });

  it("shows 0 in a preview, which has no particles", async () => {
    const { material } = await host();
    expect((await material("input.particleSpeed")).compiledShaders).toContain("vHapticParticleVelocity");
    expect((await material("input.particleSpeed", { particlePreview: true })).compiledShaders).not.toContain("vHapticParticle");
  });
});

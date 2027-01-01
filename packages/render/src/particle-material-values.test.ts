import type { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Particle } from "@babylonjs/core/Particles/particle";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { gpuRenderParticlesVertexShader } from "@babylonjs/core/Shaders/gpuRenderParticles.vertex";
import { particlesVertexShader } from "@babylonjs/core/Shaders/particles.vertex";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { compileMaterialPlan } from "./material-compiler";
import { cpuParticleValuesShader, gpuParticleValuesShader } from "./particle-material-values";
import { bindParticleMaterial } from "./particle-system-factory";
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
      doc.edges = [{ id: "shown", sourceNodeId: "read", sourcePinId: type === "input.particleSpeed" ? "speed" : "time", targetNodeId: "output", targetPinId: "color" }];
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

describe("particle values for a Material", () => {
  it("adapts both of Babylon's vertex programs", () => {
    for (const adapted of [cpuParticleValuesShader(particlesVertexShader.shader), gpuParticleValuesShader(gpuRenderParticlesVertexShader.shader)]) {
      for (const varying of ["vHapticParticlePlace", "vHapticParticleVelocity", "vHapticParticleSize"]) expect(adapted.split(`${varying}=`)).toHaveLength(2);
    }
    // Babylon names the direction on the GPU for stretched billboards alone.
    expect(gpuParticleValuesShader(gpuRenderParticlesVertexShader.shader)).toContain("attribute vec3 direction;\n#ifdef BILLBOARDSTRETCHED\n#endif");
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
    for (const at of [0, 4]) expect([...values().subarray(at, at + 4)].map((value) => Number(value.toFixed(3)))).toEqual([-Number(speed.toFixed(3)), 0, 0, 0.2]);
    const before = first!.position.clone();
    step();
    const moved = first!.position.subtract(before).scale(1 / 0.1);
    expect(values()[0]).toBeCloseTo(moved.x, 3);
    expect(values()[3]).toBeCloseTo(0.25, 5);
  });

  it("shows 0 in a preview, which has no particles", async () => {
    const { material } = await host();
    expect((await material("input.particleSpeed")).compiledShaders).toContain("vHapticParticleVelocity");
    expect((await material("input.particleSpeed", { particlePreview: true })).compiledShaders).not.toContain("vHapticParticle");
  });
});

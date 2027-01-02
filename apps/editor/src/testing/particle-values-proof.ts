/**
 * Test-build-only reader of what Material nodes say of the particle they draw: one particle of a Basic emitter flies, its
 * running system changes from Material to Material, and each value is read back from the particle's middle. What it should
 * be is told by the particle's own record before and after a step of the simulation.
 */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Particle } from "@babylonjs/core/Particles/particle";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene } from "@babylonjs/core/scene";
import { normalizeParticleEmitterPayload, resolveBasicEmitterPlan, sampleScalarCurve } from "@haptic/assets";
import { applyBasicEmitterPlan, bindParticleMaterial, compileMaterialPlan, createBabylonParticleSystem } from "@haptic/render";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey, newCustomGlslProperties } from "@haptic/shader-graph";
import { readParticles, withGpuScene, type ParticleBufferInternals } from "./particle-launch-proof";
import { acquireProofCube, PROOF_CUBE } from "./proof-cube";
import "@haptic/render/babylon-registrations";

const SIZE = 64;

export interface ParticleValuesCase {
  gpu: boolean;
  space: "world" | "local";
  /** Where the emitter stands, with Large World Rendering on. */
  far?: readonly [number, number, number];
  billboard?: "all" | "y" | "stretched";
  /** How far the emitter is turned about X as well (radians), which sends the particle away from the camera. */
  turn?: number;
  /** Emitter settings beside those of the one particle. */
  payload?: Record<string, unknown>;
}
/** A node, its pin, and the two ends of what it may give. */
const READS = [
  ["input.particlePosition", "position", -200, 200], ["input.particleDirection", "direction", -1, 1], ["input.particleSpeed", "speed", 0, 400],
  ["input.particleRelativeTime", "time", 0, 1], ["input.particleSize", "size", 0, 200],
  // Param 1 to 3, then Param 4.
  ["input.dynamicParameter", "params", -2, 2], ["input.dynamicParameter", "param4", -2, 2],
  ["texture.size", "texelSize", 0, 1],
  ["texture.sampleCube", "rgb", 0, 8],
] as const;
/** What the Material reads of an emitter that sets no Dynamic Parameters. */
const DEFAULTS = [0.25, -0.5, 1, 1.5];
export type ParticleValues = Record<(typeof READS)[number][1], number[]>;
type Record_ = { position: Vector3; age: number; life: number; size: [number, number]; randoms: number[] };

function materialFor(scene: Scene, type: string, pin: string, low: number, high: number, origin: readonly number[]) {
  const doc = createDefaultMaterialDocument("Value", "particle");
  const add = (id: string, nodeType: string, pins: Record<string, number[]> = {}) => doc.nodes.push({
    id, type: nodeType, position: { x: 0, y: 0 }, properties: Object.fromEntries(Object.entries(pins).map(([key, value]) => [nodeType.startsWith("const.") ? key : materialPinDefaultPropertyKey(key), value])),
  });
  const wire = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
    doc.edges.push({ id: `${sourceNodeId}-${targetNodeId}.${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
  if (type) {
    doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
    add("read", type, type === "input.dynamicParameter" ? { default: DEFAULTS } : {});
    add("shown", "math.remap", { fromMin: [low], fromMax: [high] });
    if (type === "texture.sampleCube") {
      const read = doc.nodes.find((node) => node.id === "read")!;
      read.properties = { textureGuid: PROOF_CUBE, [materialPinDefaultPropertyKey("direction")]: [0, 1, 0], [materialPinDefaultPropertyKey("lod")]: [2] };
    }
    if (type === "texture.size") {
      doc.nodes.push({ id: "map", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Map", textureGuid: "map" } });
      wire("map", "out", "read", "texture");
    }
    if (pin === "position") {
      add("origin", "const.vec3", { value: [...origin] });
      add("from", "math.subtract");
      wire("read", pin, "from", "a");
      wire("origin", "out", "from", "b");
      wire("from", "out", "shown", "value");
    } else if (pin === "speed") {
      // Custom GLSL has the compiler link the Material with a particle of its own first.
      doc.nodes.push({ id: "code", type: "custom.glsl", position: { x: 0, y: 0 }, properties: newCustomGlslProperties() });
      wire("read", pin, "code", "a");
      wire("code", "out", "shown", "value");
    } else if (pin === "params") {
      add("all", "vector.combine");
      wire("read", "param1", "all", "x");
      wire("read", "param2", "all", "y");
      wire("read", "param3", "all", "z");
      wire("all", "xyz", "shown", "value");
    } else wire("read", pin, "shown", "value");
    // A Vector3 is an opaque color; a Float would be the opacity too.
    if (pin === "size" || pin === "texelSize") {
      add("three", "vector.append", { b: [0] });
      wire("shown", "out", "three", "a");
    } else if (pin === "speed" || pin === "time" || pin === "param4") {
      add("white", "const.vec3", { value: [1, 1, 1] });
      add("three", "math.multiply");
      wire("white", "out", "three", "a");
      wire("shown", "out", "three", "b");
    }
    wire(pin === "position" || pin === "direction" || pin === "params" || pin === "rgb" ? "shown" : "three", "out", "output", "color");
  }
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  // The cube loads from its bytes after it is asked for. A particle system draws without waiting for its Material's
  // textures, so what reads a pixel here waits for the cube itself: a slower machine drew it empty, which is black.
  const loads: Promise<void>[] = [];
  const resolveTexture = (guid: string) => {
    if (guid !== PROOF_CUBE) return RawTexture.CreateRGBATexture(new Uint8Array(4 * 4 * 2), 4, 2, scene);
    const lease = acquireProofCube(scene.getEngine() as Engine);
    loads.push(loaded(lease.resource, lease.ready));
    return lease.resource;
  };
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: type || "plain", resolveTexture });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  const ready = compiled.ready.then(async (problems) => { await Promise.all(loads); return problems; });
  return { material: compiled.material, ready };
}

/** Resolves once a texture can be sampled: after what its lease waits for, and then when the texture itself says so. */
async function loaded(texture: { isReady(): boolean }, ready: Promise<void> | undefined) {
  await ready;
  for (const deadline = performance.now() + 30_000; !texture.isReady();) {
    if (performance.now() > deadline) throw new Error("The cube never loaded.");
    await new Promise<void>((resolve) => setTimeout(resolve, 4));
  }
}

/** A system whose Param 1 is a Random Range, and how to read the number behind it for each of its particles. */
async function randomsSystem(scene: Scene, engine: Engine, gpu: boolean, lifetime: number, rate = 16) {
  const plan = resolveBasicEmitterPlan(normalizeParticleEmitterPayload({
    emitter: { capacity: 16 }, spawn: { rate: { mode: "constant", value: rate } }, initialize: { lifetime: { mode: "constant", value: lifetime } },
    overLife: { dynamicParameters: { enabled: true, param1: { mode: "range", min: 0, max: 1 } } },
  }), { backend: gpu ? "transformFeedback" : "cpu", space: "world" });
  const system = createBabylonParticleSystem("randoms", scene, plan.capacity, gpu);
  system.emitter = MeshBuilder.CreateBox("emitter", {}, scene);
  applyBasicEmitterPlan(system, plan, "create");
  const compiled = materialFor(scene, "input.dynamicParameter", "params", -2, 2, []);
  await compiled.ready;
  await bindParticleMaterial(system, compiled.material);
  const numbers = () => {
    if (!gpu) return (system as unknown as { particles: Particle[] }).particles.map(({ metadata }) => Number(metadata) * 127.1 % 1);
    const { data, stride } = readParticles(engine, system as unknown as ParticleBufferInternals, plan.capacity);
    return Array.from({ length: plan.capacity }, (_, slot) => data[slot * stride + 8]! * 127.1 % 1);
  };
  system.start(0);
  return { system, numbers };
}

/** The random numbers of the particles that are born one after the other in the first place of a GPU emitter's buffer. */
export function runFirstPlaceProof(): Promise<number[]> {
  return withGpuScene(async (scene, engine, simulate) => {
    // As many a step (a twelfth of a second) as there are places: the first has a new particle in each.
    const { system, numbers } = await randomsSystem(scene, engine, true, 0.05, 192), met: number[] = [];
    for (let frame = 0; frame < 60; frame++) {
      await simulate(system, 1);
      const [first] = numbers();
      if (first !== met.at(-1)) met.push(first!);
    }
    return met;
  });
}

/** What a GPU emitter with a Random Range everywhere gives a particle at its birth. */
export const BIRTH_VALUES = ["Lifetime", "Size", "Scale X", "Scale Y", "Start Rotation", "Speed", "place X", "place Y", "direction", "color", "Rotation Speed"] as const;

/**
 * Births of a GPU emitter that fills its Capacity of 16 in one step, four times over, by generation and place in the
 * buffer. Two starts, each from the same first random numbers.
 */
export function runParticleBirthsProof(): Promise<number[][][][]> {
  return withGpuScene(async (scene, engine, simulate) => {
    const range = (min: number, max: number) => ({ mode: "range", min, max });
    const plan = resolveBasicEmitterPlan(normalizeParticleEmitterPayload({
      emitter: { capacity: 16 }, spawn: { rate: { mode: "constant", value: 0 } },
      shape: { kind: "box", min: [-100, -100, -100], max: [100, 100, 100], direction1: [-1, 0.5, -1], direction2: [1, 1, 1] },
      initialize: { lifetime: range(5, 9), speed: range(50, 150), size: range(10, 40), scale: { enabled: true, x: range(1, 2), y: range(1, 2) }, rotation: { enabled: true, start: range(-3, 3), speed: range(-2, 2) },
        color: { mode: "range", min: [0, 0, 0, 1], max: [1, 1, 1, 1] } },
    }), { backend: "transformFeedback", space: "world" });
    const start = async () => {
      const system = createBabylonParticleSystem("births", scene, plan.capacity, true);
      system.emitter = MeshBuilder.CreateBox("emitter", {}, scene);
      applyBasicEmitterPlan(system, plan, "create");
      const compiled = materialFor(scene, "", "", 0, 1, []);
      await compiled.ready;
      await bindParticleMaterial(system, compiled.material);
      // The first numbers of the emitter's places, which Babylon draws as it lays its buffers out.
      const random = Math.random;
      let drawn = 0;
      Math.random = () => (drawn = (drawn + 0.6180339887) % 1);
      const generations: number[][][] = [];
      try {
        system.start(0);
        for (let generation = 0; generation < 4; generation++) {
          system.manualEmitCount = plan.capacity;
          let data: Float32Array, stride: number;
          // All of them are born in one step, in which their age is 0.
          do {
            await simulate(system, 1);
            ({ data, stride } = readParticles(engine, system as unknown as ParticleBufferInternals, plan.capacity));
          } while (Array.from({ length: plan.capacity }, (_, slot) => slot * stride).some((at) => data[at + 3] !== 0 || data[at + 7] === 0));
          generations.push(Array.from({ length: plan.capacity }, (_, slot) => {
            const particle = data.subarray(slot * stride, (slot + 1) * stride), velocity = Vector3.FromArray(particle, 12);
            return [particle[7]!, particle[4]!, particle[5]!, particle[6]!, particle[15]!, velocity.length(), particle[0]!, particle[1]!, Math.atan2(velocity.x, velocity.z), particle[8]!, particle[16]!];
          }));
        }
      } finally { Math.random = random; }
      system.dispose();
      return generations;
    };
    // The Engine's own table of random numbers is made with its first emitter.
    await start();
    return [await start(), await start()];
  });
}

/**
 * The random number behind a Random Range of Param 1 for every particle of an emitter that fills its Capacity of 16 in a
 * second, a step later for those same particles, and a second later, when each has had a successor.
 */
export function runParticleRandomsProof({ gpu }: { gpu: boolean }): Promise<Record<"born" | "flying" | "successors", number[]>> {
  return withGpuScene(async (scene, engine, simulate) => {
    const { system, numbers } = await randomsSystem(scene, engine, gpu, 0.99);
    await simulate(system, 12);
    const born = numbers();
    // The oldest dies as its successor comes: the others fly on.
    await simulate(system, 1);
    const flying = numbers();
    await simulate(system, 12);
    return { born, flying, successors: numbers() };
  });
}

/** What each node gives (`drawn`) and what the particle's record says (`told`), places from the emitter. */
export async function runParticleValuesProof({ gpu, space, far, billboard = "all", turn = 0, payload = {} }: ParticleValuesCase): Promise<{ drawn: ParticleValues; told: ParticleValues; glError: number }> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, useLargeWorldRendering: !!far, useHighPrecisionMatrix: true });
  engine.setSize(SIZE, SIZE);
  const scene = new Scene(engine);
  try {
    scene.clearColor.set(0, 0, 0, 1);
    // The particle stays in the picture for every read: two frames each.
    scene.getAnimationRatio = () => 4;
    const origin = Vector3.FromArray(far ?? [0, 0, 0]);
    const camera = new FreeCamera("camera", origin.add(new Vector3(0, 0, -1000)), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = camera.orthoBottom = -200;
    camera.orthoRight = camera.orthoTop = 200;
    const emitter = MeshBuilder.CreateBox("emitter", { size: 0.01 }, scene);
    emitter.position.copyFrom(origin);
    emitter.rotation.set(turn, 0, -Math.PI / 3);
    emitter.scaling.setAll(2);
    const initialize = { lifetime: { mode: "constant", value: 4 }, speed: { mode: "constant", value: 60 }, size: { mode: "constant", value: 20 },
      scale: { enabled: true, x: { mode: "constant", value: 3 }, y: { mode: "constant", value: 4 } } };
    const plan = resolveBasicEmitterPlan(normalizeParticleEmitterPayload({
      emitter: { capacity: 16 }, spawn: { rate: { mode: "constant", value: 1 } }, shape: { kind: "point" }, render: { blendMode: "standard", billboard }, initialize, ...payload,
    }), { backend: gpu ? "transformFeedback" : "cpu", space });
    const system = createBabylonParticleSystem("values", scene, plan.capacity, gpu);
    system.emitter = emitter;
    applyBasicEmitterPlan(system, plan, "create");
    system.emitRate = 0;
    system.manualEmitCount = 1;
    const world = emitter.computeWorldMatrix(true);
    const record = (): Record_ => {
      if (!gpu) {
        const { position, age, lifeTime, size, scale, metadata } = (system as unknown as { particles: Particle[] }).particles[0]!;
        return { position: position.clone(), age, life: lifeTime, size: [size * scale.x, size * scale.y],
          randoms: [127.1, 1031.7, 2749.3, 7919.9].map((share) => Number(metadata) * share % 1) };
      }
      const { data, stride } = readParticles(engine, system as unknown as ParticleBufferInternals, plan.capacity);
      for (let at = 0; at < data.length; at += stride) {
        const life = data[at + 7]!, position = Vector3.FromArray(data, at);
        if (life > 0) return { position: space === "local" ? Vector3.TransformCoordinates(position, world) : position, age: data[at + 3]!, life, size: [data[at + 4]! * data[at + 5]!, data[at + 4]! * data[at + 6]!],
          randoms: [8, 9, 10, 11].map((seed) => data[at + seed]! * 127.1 % 1) };
      }
      throw new Error("The emitter has no particle.");
    };
    const frames = async (wanted: number) => {
      const deadline = performance.now() + 30_000;
      for (let drawn = 0; drawn < wanted;) {
        const ready = system.isReady();
        scene.render();
        if (ready) drawn += 1;
        if (performance.now() > deadline) throw new Error("The particle never drew.");
        if (drawn < wanted) await new Promise<void>((resolve) => setTimeout(resolve, 4));
      }
    };
    const plain = materialFor(scene, "", "", 0, 1, []);
    await plain.ready;
    await bindParticleMaterial(system, plain.material);
    system.start(0);
    await frames(4);
    const drawn = {} as ParticleValues, told = {} as ParticleValues;
    for (const [type, pin, low, high] of READS) {
      const compiled = materialFor(scene, type, pin, low, high, origin.asArray());
      const problems = await compiled.ready;
      if (problems.length) throw new Error(JSON.stringify(problems));
      await bindParticleMaterial(system, compiled.material);
      await frames(1);
      const before = record();
      await frames(1);
      // What it moved by, and what gravity then added for the next step.
      const after = record(), seconds = after.age - before.age;
      const velocity = after.position.subtract(before.position).scaleInPlace(1 / seconds).addInPlace(Vector3.FromArray(plan.gravity).scale(seconds));
      // The camera looks along Z at 400 by 400 about the emitter.
      const gl = engine._gl as WebGL2RenderingContext, bytes = new Uint8Array(4), pixel = (place: number) => Math.floor((place + 200) / 400 * SIZE);
      gl.readPixels(pixel(after.position.x - origin.x), pixel(after.position.y - origin.y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      // A Particle Output writes display color, encoded by a power of 2.2.
      drawn[pin] = Array.from(bytes.subarray(0, pin === "size" || pin === "texelSize" ? 2 : 3), (byte) => low + (byte / 255) ** 2.2 * (high - low));
      const speed = velocity.length(), parameters = plan.dynamicParameters?.map(({ keys, spread }, index) => sampleScalarCurve(keys, after.age / after.life) + (spread && spread * after.randoms[index]!)) ?? DEFAULTS;
      told[pin] = { position: after.position.subtract(origin).asArray(), direction: velocity.scale(1 / Math.max(speed, 1e-6)).asArray(), speed: [speed, speed, speed],
        time: [1, 1, 1].map(() => after.age / after.life), size: after.size as number[], texelSize: [1 / 4, 1 / 2], rgb: [3, 2, 0.25], params: parameters.slice(0, 3), param4: [3, 3, 3].map((index) => parameters[index]!) }[pin];
    }
    return { drawn, told, glError: engine._gl.getError() };
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

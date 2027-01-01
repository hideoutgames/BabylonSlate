/**
 * Test-build-only proofs of what Babylon's patched GPU simulation gives, read back from its own buffer. Launch
 * directions: each radial shape with its random numbers as they come, or all forced to 1, where a Radius Range or
 * Height Range of 1 puts every particle exactly at the shape's centre or tip. Gravity: the speed particles gain in the
 * world while their Local Space actor stands on its side, then upside down. Facing: the pixels a Local Space particle
 * covers, on the GPU and the CPU, under an actor far from the world's origin and turned.
 */
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import { Scene } from "@babylonjs/core/scene";
import { normalizeParticleEmitterPayload, resolveBasicEmitterPlan } from "@haptic/assets";
import { applyBasicEmitterPlan, createBabylonParticleSystem } from "@haptic/render";
import "@haptic/render/babylon-registrations";

const CAPACITY = 4096;
/** Far more than any shape's size, so a position after a step tells the launch direction. */
const SPEED = 100_000;

export type ParticleLaunchOptions = { kind: "sphere" | "hemisphere" | "cone"; randomizer: number; randomsAtOne?: boolean };

/** A GPU system's feedback buffer. */
export type ParticleBufferInternals = {
  _targetBuffer: { getBuffer(): { underlyingResource: WebGLBuffer } };
  _attributesStrideSize: number;
};
type Internals = ParticleBufferInternals & { _randomTexture2: RawTexture };

/** One particle's floats: position, age, size (3), lifetime, seed (4), direction (3). A slot never emitted has no lifetime. */
export function readParticles(engine: Engine, system: ParticleBufferInternals, capacity = CAPACITY): { data: Float32Array; stride: number; glError: number } {
  const gl = engine._gl as WebGL2RenderingContext;
  const stride = system._attributesStrideSize;
  const data = new Float32Array(capacity * stride);
  gl.bindBuffer(gl.COPY_READ_BUFFER, system._targetBuffer.getBuffer().underlyingResource);
  gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, data);
  gl.bindBuffer(gl.COPY_READ_BUFFER, null);
  return { data, stride, glError: gl.getError() };
}

/** A scene that simulates `frames` twelfths of a second of a GPU system at a time, once the system is ready. */
export async function withGpuScene<T>(run: (scene: Scene, engine: Engine, simulate: (system: IParticleSystem, frames: number) => Promise<void>) => Promise<T>, size = 32): Promise<T> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false);
  const scene = new Scene(engine);
  try {
    const camera = new FreeCamera("camera", new Vector3(0, 0, -5000), scene);
    camera.maxZ = 100_000;
    scene.getAnimationRatio = () => 5;
    return await run(scene, engine, async (system, wanted) => {
      const deadline = performance.now() + 30_000;
      for (let frames = 0; frames < wanted;) {
        scene.render();
        if (system.isReady()) frames += 1;
        if (performance.now() > deadline) throw new Error("The particles never simulated.");
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
    });
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

export function runParticleLaunchProof({ kind, randomizer, randomsAtOne }: ParticleLaunchOptions) {
  return withGpuScene(async (scene, engine, simulate) => {
    const plan = resolveBasicEmitterPlan(normalizeParticleEmitterPayload({
      emitter: { capacity: CAPACITY }, spawn: { rate: { mode: "constant", value: 4000 } },
      shape: { kind, radius: 50, ...(kind === "hemisphere" ? { randomizer } : { direction: { mode: "radial", randomizer } }) },
      initialize: { lifetime: { mode: "constant", value: 9 }, speed: { mode: "constant", value: SPEED } },
    }), { backend: "transformFeedback", space: "world" });
    const system = createBabylonParticleSystem("launch", scene, CAPACITY, true);
    const internals = system as unknown as Internals;
    system.emitter = MeshBuilder.CreateBox("emitter", {}, scene);
    applyBasicEmitterPlan(system, plan, "create");
    if (randomsAtOne) {
      internals._randomTexture2.dispose();
      internals._randomTexture2 = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene, false, false);
    }
    system.start(0);
    // Long enough to fill the buffer.
    await simulate(system, 12);
    const { data, stride, glError } = readParticles(engine, internals);
    let count = 0, invalid = 0, speed = 0;
    const sum = [0, 0, 0];
    for (let at = 0; at < data.length; at += stride) {
      const [x, y, z, age] = data.subarray(at, at + 4) as unknown as number[], lifetime = data[at + 7];
      if (!(age! > 0 && age! < lifetime!)) continue;
      count += 1;
      const distance = Math.hypot(x!, y!, z!);
      if (!data.subarray(at, at + stride).every(Number.isFinite) || distance < 1) {
        invalid += 1;
        continue;
      }
      speed += Math.hypot(data[at + 12]!, data[at + 13]!, data[at + 14]!) / SPEED;
      [x!, y!, z!].forEach((value, axis) => { sum[axis]! += value / distance; });
    }
    return { count, invalid, speed: speed / Math.max(1, count - invalid), mean: sum.map((value) => value / Math.max(1, count - invalid)), glError };
  });
}

/** Mean speed gained per second, in the world, over half a second with the actor on its side, then half upside down. */
export function runParticleGravityProof({ space, local }: { space: "world" | "local"; local: boolean }) {
  return withGpuScene(async (scene, engine, simulate) => {
    const plan = resolveBasicEmitterPlan(normalizeParticleEmitterPayload({
      emitter: { capacity: CAPACITY }, spawn: { rate: { mode: "constant", value: 1000 } },
      initialize: { lifetime: { mode: "constant", value: 9 } },
      forces: { gravity: { enabled: true, acceleration: [0, -981, 0], local } },
    }), { backend: "transformFeedback", space });
    const system = createBabylonParticleSystem("gravity", scene, CAPACITY, true);
    const internals = system as unknown as Internals;
    const emitter = MeshBuilder.CreateBox("emitter", {}, scene);
    system.emitter = emitter;
    applyBasicEmitterPlan(system, plan, "create");
    system.start(0);
    const gained: { count: number; acceleration: number[] }[] = [];
    for (const angle of [Math.PI / 2, Math.PI]) {
      emitter.rotation.z = angle;
      const world = emitter.computeWorldMatrix(true);
      await simulate(system, 6);
      const before = readParticles(engine, internals).data;
      await simulate(system, 6);
      const { data, stride } = readParticles(engine, internals);
      const sum = Vector3.Zero();
      let count = 0;
      for (let at = 0; at < data.length; at += stride) {
        const seconds = data[at + 3]! - before[at + 3]!;
        if (!(before[at + 7]! > 0 && before[at + 3]! > 0 && seconds > 0)) continue;
        count += 1;
        const change = Vector3.FromArray(data, at + 12).subtractInPlace(Vector3.FromArray(before, at + 12)).scaleInPlace(1 / seconds);
        sum.addInPlace(space === "local" ? Vector3.TransformNormal(change, world) : change);
      }
      gained.push({ count, acceleration: sum.scaleInPlace(1 / Math.max(1, count)).asArray() });
    }
    return gained;
  });
}

export type ParticleFacingOptions = { gpu: boolean; billboard: "y" | "stretched"; x: number; turned: boolean };

/** Width and height, in pixels, of what one 50 by 300 particle covers 1000 in front of the camera, going up its actor. */
export function runParticleFacingProof({ gpu, billboard, x, turned }: ParticleFacingOptions) {
  const size = 200;
  return withGpuScene(async (scene, engine, simulate) => {
    scene.clearColor.set(0, 0, 0, 1);
    const at = new Vector3(x, 0, 0), camera = scene.activeCamera as FreeCamera;
    camera.position.set(x, 0, -1000);
    camera.setTarget(at);
    const plan = resolveBasicEmitterPlan(normalizeParticleEmitterPayload({
      emitter: { capacity: 16 }, spawn: { rate: { mode: "constant", value: 12 } }, shape: { kind: "point" }, render: { blendMode: "standard", billboard },
      initialize: { lifetime: { mode: "constant", value: 60 }, speed: { mode: "constant", value: 1 }, size: { mode: "constant", value: 50 },
        color: { mode: "constant", color: [1, 1, 1, 1] }, scale: { enabled: true, x: { mode: "constant", value: 1 }, y: { mode: "constant", value: 6 } } },
    }), { backend: gpu ? "transformFeedback" : "cpu", space: "local" });
    const system = createBabylonParticleSystem("facing", scene, plan.capacity, gpu);
    const emitter = MeshBuilder.CreateBox("emitter", { size: 0.01 }, scene);
    emitter.position.copyFrom(at);
    emitter.rotation.z = turned ? Math.PI / 2 : 0;
    system.emitter = emitter;
    applyBasicEmitterPlan(system, plan, "create");
    system.start(0);
    await simulate(system, 4);
    scene.render();
    const gl = engine._gl as WebGL2RenderingContext, pixels = new Uint8Array(size * size * 4);
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const columns = new Set<number>(), rows = new Set<number>();
    for (let at = 0; at < size * size; at += 1) if (pixels[at * 4]! > 127) {
      columns.add(at % size);
      rows.add(Math.floor(at / size));
    }
    return { width: columns.size, height: rows.size, glError: gl.getError() };
  }, size);
}

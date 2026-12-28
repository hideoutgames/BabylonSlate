/**
 * Test-build-only proof of the launch directions Babylon's patched GPU emitters give, read back from the simulation's
 * own buffer: each radial shape with its random numbers as they come, or all forced to 1, where a Radius Range or
 * Height Range of 1 puts every particle exactly at the shape's centre or tip.
 */
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { normalizeParticleEmitterPayload, resolveBasicEmitterPlan } from "@haptic/assets";
import { applyBasicEmitterPlan, createBabylonParticleSystem } from "@haptic/render";
import "@haptic/render/babylon-registrations";

const CAPACITY = 4096;
/** Far more than any shape's size, so a position after a step tells the launch direction. */
const SPEED = 100_000;

export type ParticleLaunchOptions = { kind: "sphere" | "hemisphere" | "cone"; randomizer: number; randomsAtOne?: boolean };

/** The GPU system as this proof reads it: its random table and its feedback buffer. */
type Internals = {
  _randomTexture2: RawTexture;
  _targetBuffer: { getBuffer(): { underlyingResource: WebGLBuffer } };
  _attributesStrideSize: number;
};

export async function runParticleLaunchProof({ kind, randomizer, randomsAtOne }: ParticleLaunchOptions) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false);
  const scene = new Scene(engine);
  try {
    const camera = new FreeCamera("camera", new Vector3(0, 0, -5000), scene);
    camera.maxZ = 100_000;
    // Twelve frames of a twelfth of a second: long enough to fill the buffer.
    scene.getAnimationRatio = () => 5;
    const emitter = MeshBuilder.CreateBox("emitter", {}, scene);
    const plan = resolveBasicEmitterPlan(normalizeParticleEmitterPayload({
      emitter: { capacity: CAPACITY }, spawn: { rate: { mode: "constant", value: 4000 } },
      shape: { kind, radius: 50, ...(kind === "hemisphere" ? { randomizer } : { direction: { mode: "radial", randomizer } }) },
      initialize: { lifetime: { mode: "constant", value: 9 }, speed: { mode: "constant", value: SPEED } },
    }), { backend: "transformFeedback", space: "world" });
    const system = createBabylonParticleSystem("launch", scene, CAPACITY, true);
    const internals = system as unknown as Internals;
    system.emitter = emitter;
    applyBasicEmitterPlan(system, plan, "create");
    if (randomsAtOne) {
      internals._randomTexture2.dispose();
      internals._randomTexture2 = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene, false, false);
    }
    system.start(0);
    const deadline = performance.now() + 30_000;
    for (let frames = 0; frames < 12;) {
      scene.render();
      if (system.isReady()) frames += 1;
      if (performance.now() > deadline) throw new Error(`The ${kind} never simulated.`);
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
    }
    const gl = engine._gl as WebGL2RenderingContext;
    const stride = internals._attributesStrideSize;
    const data = new Float32Array(CAPACITY * stride);
    gl.bindBuffer(gl.COPY_READ_BUFFER, internals._targetBuffer.getBuffer().underlyingResource);
    gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, data);
    gl.bindBuffer(gl.COPY_READ_BUFFER, null);
    let count = 0, invalid = 0, speed = 0;
    const sum = [0, 0, 0];
    for (let at = 0; at < data.length; at += stride) {
      // Position, age, size (3), lifetime, seed (4), direction (3): a slot never emitted has no lifetime.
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
    return { count, invalid, speed: speed / Math.max(1, count - invalid), mean: sum.map((value) => value / Math.max(1, count - invalid)), glError: gl.getError() };
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

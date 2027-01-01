import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { Effect } from "@babylonjs/core/Materials/effect";
import { GPUParticleSystem } from "@babylonjs/core/Particles/gpuParticleSystem";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialModes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialModes";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Particle } from "@babylonjs/core/Particles/particle";
import type { Scene } from "@babylonjs/core/scene";
import { gpuRenderParticlesVertexShader } from "@babylonjs/core/Shaders/gpuRenderParticles.vertex";
import { gpuUpdateParticlesVertexShader } from "@babylonjs/core/Shaders/gpuUpdateParticles.vertex";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultMaterialDocument } from "@haptic/shader-graph";
import {
  normalizeParticleEmitterPayload,
  resolveBasicEmitterPlan,
  type ParticleBlendMode,
} from "@haptic/assets";
import { UNITS_PER_METRE as M, type ParticleBillboardMode } from "@haptic/core";
import { MaterialLibrary, materialUnavailable } from "./material-library";
import { createTestEngine } from "./test-support/test-engine";
import {
  applyBasicEmitterPlan,
  bindParticleMaterial,
  createBabylonParticleSystem,
  gpuParticlesSupported,
  particleLifetimeBound,
  prewarmParticleMaterial,
  stepGpuParticles,
} from "./particle-system-factory";
import { onSceneReadinessDirty } from "./scene-readiness-signal";
import { SCENE_SHADER_WARM_TIMEOUT_MS } from "./stall-deadline";
import { installTimerClock } from "./virtual-clock-test-fixtures";

// Pass-through unless a test sets `build`: stands in for a Material build that takes as long as the test needs.
const prewarm = vi.hoisted(() => ({ build: null as (() => Promise<void>) | null }));
vi.mock("./material-compiler", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./material-compiler")>();
  return { ...actual, prewarmMaterial: (...args: Parameters<typeof actual.prewarmMaterial>) => prewarm.build?.() ?? actual.prewarmMaterial(...args) };
});

describe("particle-system-factory", () => {
  const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
    [];

  afterEach(() => {
    vi.restoreAllMocks();
    while (handles.length > 0) {
      const handle = handles.pop();
      handle?.scene.dispose();
      handle?.engine.dispose();
    }
  });

  function host() {
    const handle = createTestEngine();
    handles.push(handle);
    return handle;
  }

  /** A started CPU system at the origin with the Basic plan applied. */
  function cpuSystem(scene: Scene, payload: Record<string, unknown>): ParticleSystem {
    const plan = resolveBasicEmitterPlan(normalizeParticleEmitterPayload(payload), { backend: "cpu", space: "world" });
    const system = createBabylonParticleSystem("basic", scene, plan.capacity, false) as ParticleSystem;
    system.emitter = Vector3.Zero();
    applyBasicEmitterPlan(system, plan, "create");
    system.start(0);
    return system;
  }

  /**
   * NullEngine never readies the readiness texture, so step the native CPU simulation
   * through its prewarm path: one step is updateSpeed × preWarmStepOffset (1) = 1/60 s.
   */
  function step(system: ParticleSystem, frames: number): void {
    for (let frame = 0; frame < frames; frame += 1) system.animate(true);
  }

  const still = { speed: { mode: "constant", value: 0 } };

  it.each(["sphere", "hemisphere", "cone"] as const)("launches a CPU %s emitter's particles outward under a turned emitter, scattered to every side alike", (kind) => {
    const { scene } = host();
    const emitter = MeshBuilder.CreateBox("emitter", {}, scene);
    emitter.rotation.set(0.4, 0.3, Math.PI / 2);
    emitter.position.set(5000, 200, -300);
    const world = emitter.computeWorldMatrix(true), inverse = Matrix.Invert(world);
    const launch = (randomizer: number) => {
      const system = cpuSystem(scene, { emitter: { capacity: 4096 }, spawn: { rate: { mode: "constant", value: 2000 } },
        shape: { kind, radius: 50, ...(kind === "hemisphere" ? { randomizer } : { direction: { mode: "radial", randomizer } }) },
        initialize: { lifetime: { mode: "constant", value: 9 }, speed: { mode: "constant", value: 0 } } });
      system.emitter = emitter;
      const emitterType = system.particleEmitterType;
      const born = Array.from({ length: 2000 }, () => {
        const particle = { position: new Vector3() } as Particle, direction = new Vector3();
        emitterType.startPositionFunction(world, particle.position, particle, false);
        emitterType.startDirectionFunction(world, direction, particle, false, inverse);
        return { outward: Vector3.TransformCoordinates(particle.position, inverse).normalize(), direction: Vector3.TransformNormal(direction, inverse).normalize() };
      });
      system.dispose();
      return born;
    };
    for (const { outward, direction } of launch(0)) expect(Vector3.Dot(outward, direction)).toBeGreaterThan(0.999);
    const mean = launch(1).reduce((sum, { direction }) => sum.addInPlace(direction), new Vector3()).scaleInPlace(1 / 2000);
    expect(Math.hypot(mean.x, mean.z)).toBeLessThan(0.08);
    if (kind === "sphere") expect(Math.abs(mean.y)).toBeLessThan(0.08);
  });

  // Upstream adds random numbers from 0 to 1 to a position in world units: only toward +X, +Y and +Z, and next to nothing
  // on a shape some centimetres wide.
  it("rests on the patched GPU emitters, which scatter the unit direction outward to every side alike", () => {
    const source = gpuUpdateParticlesVertexShader.shader;
    const scatter = "+directionRandomizer*(2.0*randoms3-1.0)";
    // From the unit vector each builds, never the position, which is exactly zero at a shape's centre.
    for (const outward of ["hemisphereDirection=vec3(randX,abs(randY),randZ)", "newDirection=normalize(vec3(randX,randY,randZ)", "newDirection=normalize(coneOutward"]) {
      expect(source.split(outward + scatter).length - 1, outward).toBe(1);
    }
    expect(source).toContain("vec3 coneOutward=length(newPosition)>0.0 ? normalize(newPosition) : vec3(0.,1.0,0.);");
    expect(source).not.toContain("newPosition+directionRandomizer");
  });

  it("builds a CPU ParticleSystem when GPU is not requested", () => {
    const { scene } = host();
    const system = createBabylonParticleSystem("cpu", scene, 64, false);
    expect(system).toBeInstanceOf(ParticleSystem);
    expect(system.getCapacity()).toBe(64);
  });

  it("does not claim GPU support when the caller opts out", () => {
    expect(gpuParticlesSupported(host().scene.getEngine(), false)).toBe(false);
  });

  it("claims the whole GPU slot ring at construction and after reset", () => {
    const { scene, engine } = host();
    vi.spyOn(engine, "getCaps").mockReturnValue({ ...engine.getCaps(), supportTransformFeedbacks: true });
    const system = createBabylonParticleSystem("ring", scene, 64, true);
    // Overlapping bursts would otherwise overwrite live particles in a ring sized by rate × lifetime.
    expect(system.getActiveCount()).toBe(64);
    system.reset();
    expect(system.getActiveCount()).toBe(64);
    system.dispose();
  });

  it("steps a GPU system once per scene frame however many views draw it", () => {
    const { scene, engine } = host();
    vi.spyOn(engine, "getCaps").mockReturnValue({ ...engine.getCaps(), supportTransformFeedbacks: true });
    const system = createBabylonParticleSystem("views", scene, 64, true) as GPUParticleSystem;
    system.emitter = Vector3.Zero();
    system.start();
    // Stand in for the GPU boundaries: readiness, buffer setup, the update pass and the draw.
    const gpu = GPUParticleSystem.prototype as unknown as Record<"_initialize" | "_update" | "_render", () => unknown>;
    vi.spyOn(system, "isReady").mockReturnValue(true);
    vi.spyOn(gpu, "_initialize").mockImplementation(() => {});
    vi.spyOn(gpu, "_render").mockReturnValue(0);
    const update = vi.spyOn(gpu, "_update").mockImplementation(() => {});
    const frame = () => {
      (scene as unknown as { _frameId: number })._frameId += 1;
      // A capture's pass, then the scene view's: each graph pass has its own render id.
      scene.incrementRenderId();
      system.render();
      scene.incrementRenderId();
      system.render();
    };
    frame();
    expect(update).toHaveBeenCalledTimes(1);
    frame();
    frame();
    expect(update).toHaveBeenCalledTimes(3);
    expect(system.paused).toBe(false);
    system.dispose();
  });

  it("steps the GPU systems a view will draw before its passes, whose draws then only show them", () => {
    const { scene, engine } = host();
    vi.spyOn(engine, "getCaps").mockReturnValue({ ...engine.getCaps(), supportTransformFeedbacks: true });
    const gpu = GPUParticleSystem.prototype as unknown as Record<"_initialize" | "_update" | "_render" | "isReady", () => unknown>;
    vi.spyOn(gpu, "isReady").mockReturnValue(true);
    vi.spyOn(gpu, "_initialize").mockImplementation(() => {});
    const calls: string[] = [];
    vi.spyOn(gpu, "_update").mockImplementation(function (this: unknown) { calls.push(`step ${(this as GPUParticleSystem).name}`); });
    vi.spyOn(gpu, "_render").mockImplementation(function (this: unknown) { calls.push(`draw ${(this as GPUParticleSystem).name}`); return 0; });
    const camera = new FreeCamera("camera", Vector3.Zero(), scene);
    const system = (name: string) => {
      const made = createBabylonParticleSystem(name, scene, 16, true) as GPUParticleSystem;
      made.emitter = Vector3.Zero();
      // What the paused draw of a stepped frame needs: the buffers a real step lays out.
      Object.assign(made, { _sourceBuffer: {}, _targetBuffer: {} });
      made.start();
      return made;
    };
    const first = system("first"), second = system("second"), masked = system("masked"), culled = system("culled"), paused = system("paused");
    masked.layerMask = 0;
    const listed = MeshBuilder.CreateBox("listed", {}, scene), emitter = MeshBuilder.CreateBox("culled", {}, scene);
    // Babylon draws a system in a pass that lists its emitter, or whose emitter is a point.
    second.emitter = listed;
    culled.emitter = emitter;
    paused.paused = true;
    const frame = () => {
      calls.length = 0;
      (scene as unknown as { _frameId: number })._frameId += 1;
      scene.incrementRenderId();
      // The views' passes follow under the render id the step was taken in, or a later one.
      stepGpuParticles(scene, camera, [listed]);
      stepGpuParticles(scene, camera, [listed]);
      for (const drawn of [first, second]) drawn.render();
      scene.incrementRenderId();
      first.render();
      return [...calls];
    };
    const expected = ["step first", "step second", "draw first", "draw second", "draw first"];
    expect(frame()).toEqual(expected);
    expect(frame()).toEqual(expected);
    // Another view that draws the one this view left out steps it with that draw.
    calls.length = 0;
    culled.render();
    expect(calls).toEqual(["step culled", "draw culled"]);
    scene.particlesEnabled = false;
    (scene as unknown as { _frameId: number })._frameId += 1;
    calls.length = 0;
    stepGpuParticles(scene, camera, [listed]);
    expect(calls).toEqual([]);
  });

  it("releases every index buffer a GPU system created when it is disposed", () => {
    const { scene, engine } = host();
    vi.spyOn(engine, "getCaps").mockReturnValue({ ...engine.getCaps(), supportTransformFeedbacks: true });
    const created: unknown[] = [];
    const createIndexBuffer = engine.createIndexBuffer.bind(engine);
    vi.spyOn(engine, "createIndexBuffer").mockImplementation((...args: Parameters<typeof engine.createIndexBuffer>) => {
      const buffer = createIndexBuffer(...args);
      created.push(buffer);
      return buffer;
    });
    const released = new Set<unknown>();
    const release = engine._releaseBuffer.bind(engine);
    vi.spyOn(engine, "_releaseBuffer").mockImplementation((buffer) => { released.add(buffer); return release(buffer); });
    const system = createBabylonParticleSystem("released", scene, 16, true);
    expect(created.length).toBeGreaterThan(0);
    system.dispose();
    expect(created.filter((buffer) => !released.has(buffer))).toEqual([]);
  });

  it("draws nothing while paused after a reset released its buffers, until an ordinary frame lays them out again", () => {
    const { scene, engine } = host();
    vi.spyOn(engine, "getCaps").mockReturnValue({ ...engine.getCaps(), supportTransformFeedbacks: true });
    const system = createBabylonParticleSystem("paused reset", scene, 64, true) as GPUParticleSystem;
    system.emitter = Vector3.Zero();
    system.start();
    vi.spyOn(system, "isReady").mockReturnValue(true);
    // NullEngine has no vertex arrays; WebGL binds a draw's vertex buffers by attribute name, the first "position", so
    // binding none throws "Cannot read properties of undefined (reading 'position')".
    const native = engine as unknown as Record<"recordVertexArrayObject" | "bindVertexArrayObject" | "releaseVertexArrayObject" | "bindArrayBuffer", () => unknown>;
    native.recordVertexArrayObject = () => ({});
    native.bindVertexArrayObject = () => {};
    native.releaseVertexArrayObject = () => {};
    native.bindArrayBuffer = () => {};
    // The simulation pass (transform feedback) and the draw's uniforms are not what this covers; the draw binds the
    // target buffer's vertex arrays through Babylon's WebGL2 platform, as `_render` does.
    const gpu = GPUParticleSystem.prototype as unknown as { _update: () => void; _render: () => number };
    vi.spyOn(gpu, "_update").mockImplementation(() => {});
    vi.spyOn(gpu, "_render").mockImplementation(function (this: GPUParticleSystem) {
      const own = this as unknown as { _platform: { bindDrawBuffers(index: number, effect: object, indexBuffer: null): void }; _targetIndex: number };
      own._platform.bindDrawBuffers(own._targetIndex, {}, null);
      return 1;
    });
    vi.spyOn(engine, "bindBuffers").mockImplementation((vertexBuffers) => {
      if (!vertexBuffers) throw new TypeError("Cannot read properties of undefined (reading 'position')");
    });
    const frame = () => {
      (scene as unknown as { _frameId: number })._frameId += 1;
      scene.incrementRenderId();
      return system.render();
    };
    frame();
    // What Play's starting-state draw (`drawingUnstartedSystems`) and a live gradient edit do, then a paused frame: a
    // compile hold, a paused Simulation, the editor world kept paused under Play.
    system.reset();
    system.paused = true;
    expect(() => frame()).not.toThrow();
    // Running again lays the buffers out anew and draws.
    system.paused = false;
    expect(() => frame()).not.toThrow();
    const buffers = system as unknown as { _sourceBuffer: unknown; _targetBuffer: unknown };
    expect(buffers._sourceBuffer).toBeTruthy();
    expect(buffers._targetBuffer).toBeTruthy();
    system.dispose();
  });

  it("gives each system its own readiness texture and releases it with the system", () => {
    const { scene } = host();
    const baseline = scene.textures.length;
    const first = createBabylonParticleSystem("first", scene, 16, false);
    const second = createBabylonParticleSystem("second", scene, 16, false);
    expect(first.particleTexture).toBeTruthy();
    expect(first.particleTexture).not.toBe(second.particleTexture);
    first.dispose();
    second.dispose();
    expect(scene.textures).toHaveLength(baseline);
  });

  it.each([
    ["additive", ParticleSystem.BLENDMODE_ONEONE],
    ["standard", ParticleSystem.BLENDMODE_STANDARD],
    ["add", ParticleSystem.BLENDMODE_ADD],
    ["multiply", ParticleSystem.BLENDMODE_MULTIPLY],
    ["subtract", ParticleSystem.BLENDMODE_SUBTRACT],
  ] as Array<[ParticleBlendMode, number]>)("draws Blend Mode %s with Babylon's named constant", (blendMode, constant) => {
    const { scene } = host();
    const system = cpuSystem(scene, { render: { blendMode } });
    expect(system.blendMode).toBe(constant);
  });

  it.each([
    ["all", "#define BILLBOARDMODE_ALL"],
    ["y", "#define BILLBOARDY"],
    ["stretched", "#define BILLBOARDSTRETCHED"],
  ] as Array<[ParticleBillboardMode, string]>)("draws Billboard %s through Babylon's matching billboard shader path", (billboard, define) => {
    const { scene } = host();
    const system = cpuSystem(scene, { render: { billboard } });
    const defines: string[] = [];
    system.fillDefines(defines, system.blendMode, false);
    expect(defines.filter((entry) => entry.includes("BILLBOARD"))).toEqual(["#define BILLBOARD", define]);
  });

  it("measures rate and lifetime in seconds", () => {
    const { scene } = host();
    const system = cpuSystem(scene, {
      spawn: { rate: { mode: "constant", value: 60 } },
      initialize: { ...still, lifetime: { mode: "constant", value: 0.5 } },
    });
    step(system, 60);
    expect(system.getActiveCount()).toBeGreaterThanOrEqual(27);
    expect(system.getActiveCount()).toBeLessThanOrEqual(33);
  });

  it("stops a Once emitter after its Duration in seconds", () => {
    const { scene } = host();
    const system = cpuSystem(scene, { emitter: { loop: "once", duration: 0.5 } });
    const stopped = vi.fn();
    system.onStoppedObservable.add(stopped);
    step(system, 29);
    expect(stopped).not.toHaveBeenCalled();
    step(system, 2);
    expect(stopped).toHaveBeenCalledOnce();
  });

  it("starts and emits a looping emitter with Spawn Rate and Lifetime curves", () => {
    const { scene } = host();
    const system = cpuSystem(scene, {
      spawn: { rate: { mode: "curve", keys: [{ t: 0, value: 120 }, { t: 1, value: 0 }] } },
      initialize: { lifetime: { mode: "curve", keys: [{ t: 0, value: 1 }, { t: 1, value: 2 }] } },
    });
    expect(system.isStarted()).toBe(true);
    step(system, 10);
    expect(system.getActiveCount()).toBeGreaterThan(0);
  });

  it("keeps Constant size and Constant or Random Range colour for each particle's whole life", () => {
    const { scene } = host();
    const constant = cpuSystem(scene, {
      spawn: { rate: { mode: "constant", value: 600 } },
      initialize: { ...still, size: { mode: "constant", value: 2 }, color: { mode: "constant", color: [1, 0, 0, 1] } },
    });
    const range = cpuSystem(scene, {
      spawn: { rate: { mode: "constant", value: 600 } },
      initialize: { ...still, color: { mode: "range", min: [1, 0, 0, 1], max: [0, 0, 1, 1] } },
    });
    step(constant, 5);
    step(range, 1);
    const born = new Map(range.particles.map((particle) => [particle, particle.color.clone()]));
    step(constant, 20);
    step(range, 20);
    expect(constant.particles.length).toBeGreaterThan(0);
    for (const particle of constant.particles) {
      expect(particle.size).toBe(2);
      expect(particle.color.equalsWithEpsilon(new Color4(1, 0, 0, 1), 1e-6)).toBe(true);
    }
    expect(born.size).toBeGreaterThan(0);
    for (const [particle, color] of born) {
      expect(particle.color.equalsWithEpsilon(color, 1e-6)).toBe(true);
      expect(particle.color.r + particle.color.b).toBeCloseTo(1);
    }
  });

  it("falls down the world in Local Space as the actor turns, or down the actor with Local Gravity", () => {
    for (const [space, local] of [["local", false], ["local", true], ["world", false], ["world", true]] as const) {
      const { scene } = host();
      const emitter = MeshBuilder.CreateBox("emitter", {}, scene);
      const plan = resolveBasicEmitterPlan(normalizeParticleEmitterPayload({
        spawn: { rate: { mode: "constant", value: 60 } }, initialize: { lifetime: { mode: "constant", value: 9 } },
        forces: { gravity: { enabled: true, acceleration: [0, -981, 0], local } },
      }), { backend: "cpu", space });
      const system = createBabylonParticleSystem("basic", scene, plan.capacity, false) as ParticleSystem;
      system.emitter = emitter;
      applyBasicEmitterPlan(system, plan, "create");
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

  it("draws a CPU Stretched particle along its way through the world when its Local Space actor is turned", () => {
    for (const space of ["local", "world"] as const) {
      const { scene } = host();
      const emitter = MeshBuilder.CreateBox("emitter", {}, scene);
      // On its side: what goes up the actor goes along the world's -X.
      emitter.rotation.z = Math.PI / 2;
      emitter.computeWorldMatrix(true);
      const plan = resolveBasicEmitterPlan(normalizeParticleEmitterPayload({
        shape: { kind: "point" }, spawn: { rate: { mode: "constant", value: 60 } }, render: { billboard: "stretched" },
        initialize: { lifetime: { mode: "constant", value: 9 }, speed: { mode: "constant", value: 100 } },
      }), { backend: "cpu", space });
      const system = createBabylonParticleSystem("basic", scene, plan.capacity, false) as ParticleSystem;
      system.emitter = emitter;
      applyBasicEmitterPlan(system, plan, "create");
      system.start(0);
      step(system, 2);
      const drawn = system as unknown as { _vertexData: Float32Array; _appendParticleVertices(offset: number, particle: Particle): void };
      drawn._appendParticleVertices(0, system.particles[0]!);
      // The direction follows position, color, angle and size.
      expect(Vector3.FromArray(drawn._vertexData, 10).equalsWithEpsilon(new Vector3(-100, 0, 0), 1e-3), space).toBe(true);
    }
  });

  // Upstream takes a Local Space particle's position and direction as the world's: its quad faces as if the emitter
  // stood unturned at the world's origin.
  it("rests on the patched GPU program, which faces Y Axis and Stretched quads from where a Local Space particle is", () => {
    const source = gpuRenderParticlesVertexShader.shader;
    expect(source).toContain("vec3 yaxis=particleBasePosition()-eyePosition;");
    expect(source).toContain("vec3 toCamera=particleBasePosition()-eyePosition;");
    expect(source).toContain("return mat3(emitterWM)*direction;");
    expect(source).toContain("vec3 stretchDirection=particleWorldDirection();");
  });

  it("spawns Hemisphere particles on the upper half of the authored radius", () => {
    const { scene } = host();
    const system = cpuSystem(scene, {
      spawn: { rate: { mode: "constant", value: 600 } },
      shape: { kind: "hemisphere", radius: 2, radiusRange: 1, randomizer: 0 },
      initialize: still,
    });
    step(system, 10);
    const distances = system.particles.map((particle) => particle.position.length());
    expect(distances.length).toBeGreaterThan(20);
    for (const particle of system.particles) expect(particle.position.y).toBeGreaterThanOrEqual(0);
    expect(Math.max(...distances)).toBeGreaterThan(1);
    expect(Math.max(...distances)).toBeLessThanOrEqual(2 + 1e-6);
  });

  it("emits a Spawn Point Only cone from its apex and a Directed cone between its directions", () => {
    const { scene } = host();
    const apex = cpuSystem(scene, {
      spawn: { rate: { mode: "constant", value: 600 } },
      shape: { kind: "cone", radius: 1, angle: Math.PI / 3, emitFromSpawnPointOnly: true },
      initialize: still,
    });
    const directed = cpuSystem(scene, {
      spawn: { rate: { mode: "constant", value: 600 } },
      shape: { kind: "cone", radius: 1, direction: { mode: "directed", direction1: [1, 0, 0], direction2: [1, 0.5, 0] } },
      initialize: { speed: { mode: "constant", value: 1 } },
    });
    step(apex, 5);
    step(directed, 5);
    expect(apex.particles.length).toBeGreaterThan(0);
    for (const particle of apex.particles) expect(particle.position.length()).toBeLessThan(1e-3);
    expect(directed.particles.length).toBeGreaterThan(0);
    for (const { direction } of directed.particles) {
      expect(direction.x).toBeCloseTo(1);
      expect(direction.y).toBeGreaterThanOrEqual(0);
      expect(direction.y).toBeLessThanOrEqual(0.5);
      expect(direction.z).toBeCloseTo(0);
    }
  });

  describe("Speed curve", () => {
    const curved = {
      initialize: { speed: { mode: "curve", keys: [{ t: 0, value: 2 * M }, { t: 0.5, value: 6 * M }, { t: 1, value: M }] } },
    };
    const plan = (payload: Record<string, unknown>, backend: "cpu" | "transformFeedback") =>
      resolveBasicEmitterPlan(normalizeParticleEmitterPayload(payload), { backend, space: "world" });
    const velocity = (system: { getVelocityGradients(): { gradient: number; factor1: number }[] | null }) =>
      (system.getVelocityGradients() ?? []).map(({ gradient, factor1 }) => [gradient, factor1]);

    for (const gpu of [false, true]) {
      it(`sets emit power and velocity gradient on ${gpu ? "GPU" : "CPU"}, and removes the gradient when Speed leaves Curve`, () => {
        const { scene, engine } = host();
        if (gpu) vi.spyOn(engine, "getCaps").mockReturnValue({ ...engine.getCaps(), supportTransformFeedbacks: true });
        const backend = gpu ? "transformFeedback" : "cpu";
        const system = createBabylonParticleSystem("speed", scene, 64, gpu);
        expect(system instanceof GPUParticleSystem).toBe(gpu);
        applyBasicEmitterPlan(system, plan(curved, backend), "create");
        expect([system.minEmitPower, system.maxEmitPower]).toEqual([2 * M, 2 * M]);
        expect(velocity(system)).toEqual([[0, 1], [0.5, 3], [1, 0.5]]);
        applyBasicEmitterPlan(system, plan({ initialize: { speed: { mode: "constant", value: 4 * M } } }, backend), "respawn");
        expect([system.minEmitPower, system.maxEmitPower]).toEqual([4 * M, 4 * M]);
        expect(velocity(system)).toEqual([]);
        system.dispose();
      });
    }

    it("moves a CPU particle at the curve's speed at each age", () => {
      const { scene } = host();
      const system = cpuSystem(scene, {
        spawn: { rate: { mode: "constant", value: 60 } },
        shape: { kind: "point", direction1: [0, 1, 0], direction2: [0, 1, 0] },
        initialize: { lifetime: { mode: "constant", value: 1 }, speed: { mode: "curve", keys: [{ t: 0, value: 0 }, { t: 1, value: 6 * M }] } },
      });
      step(system, 30);
      const oldest = system.particles.reduce((a, b) => (a.age > b.age ? a : b));
      // y = ∫ 6 m/s × a da = 3a² m; one 1/60 s step at 6 m/s bounds the sampling error.
      expect(Math.abs(oldest.position.y - 3 * M * oldest.age ** 2)).toBeLessThan(0.1 * M);
    });

    it("moves CPU particles identically under a constant Speed and a flat Speed curve of the same value", () => {
      const run = (speed: unknown) => {
        let seed = 7;
        const random = vi.spyOn(Math, "random").mockImplementation(() => {
          seed = (seed * 16807) % 2147483647;
          return seed / 2147483647;
        });
        const { scene } = host();
        const system = cpuSystem(scene, {
          spawn: { rate: { mode: "constant", value: 120 } },
          initialize: { speed },
          overLife: { drag: { enabled: true, amount: { mode: "constant", value: 0.2 } } },
          forces: { gravity: { enabled: true, acceleration: [0, -9.81 * M, 0] } },
        });
        step(system, 45);
        random.mockRestore();
        return system.particles.map((particle) => particle.position.asArray());
      };
      const constant = run({ mode: "constant", value: 3 * M });
      expect(constant.length).toBeGreaterThan(20);
      expect(run({ mode: "curve", keys: [{ t: 0, value: 3 * M }, { t: 1, value: 3 * M }] })).toEqual(constant);
    });
  });

  it("waits for actual compiled particle source before creating effects", async () => {
    const { scene } = host();
    const library = new MaterialLibrary();
    const acquired = library.acquire(scene, "particle-source", createDefaultMaterialDocument("Sparks", "particle"));
    if (materialUnavailable(acquired)) throw new Error("Particle fixture must compile");
    const registered = vi.spyOn(Effect, "RegisterShader");
    const effectCreation = vi.spyOn(acquired.material, "createEffectForParticles");
    const system = createBabylonParticleSystem("compiled", scene, 16, false);
    void bindParticleMaterial(system, acquired.material);
    expect(effectCreation).not.toHaveBeenCalled();
    await acquired.ready;
    await vi.waitFor(() => expect(effectCreation).toHaveBeenCalledOnce());
    expect(registered.mock.calls.length).toBeGreaterThan(0);
    // Empty registration makes Babylon fall back to fetching a generated .fx URL.
    for (const [, source] of registered.mock.calls) expect(source).toContain("void main");
    for (const blend of [ParticleSystem.BLENDMODE_ONEONE, ParticleSystem.BLENDMODE_MULTIPLY]) {
      await vi.waitFor(() => expect(system.getCustomEffect(blend)?.fragmentSourceCode).toContain("void main"));
    }
    system.dispose();
    library.dispose();
  });

  it("binds a Material whose build has completed at once, with no readiness check or mark for the bind", async () => {
    const { scene } = host();
    const library = new MaterialLibrary();
    const acquired = library.acquire(scene, "particle-source", createDefaultMaterialDocument("Sparks", "particle"));
    if (materialUnavailable(acquired)) throw new Error("Particle fixture must compile");
    const effectCreation = vi.spyOn(acquired.material, "createEffectForParticles");
    const checks = vi.spyOn(scene, "addIsReadyCheck");
    const reasons: string[] = [];
    const stop = onSceneReadinessDirty(scene, (reason) => reasons.push(reason));
    // A spawn trigger warms its Material before the first spawn.
    const warmed = prewarmParticleMaterial(acquired.material);
    // Not yet built: the bind waits for the build behind a readiness check, and marks its start and end.
    const early = createBabylonParticleSystem("early", scene, 16, false);
    const pending = bindParticleMaterial(early, acquired.material);
    expect(effectCreation).not.toHaveBeenCalled();
    await warmed;
    await pending;
    expect(effectCreation).toHaveBeenCalledWith(early);
    expect(checks).toHaveBeenCalledOnce();
    expect(reasons).toEqual(["particleBind", "particleCancel"]);
    // Built: each later bind creates the system's effects before it returns, and holds or marks nothing.
    for (const name of ["spawned", "another"]) {
      const system = createBabylonParticleSystem(name, scene, 16, false);
      const bound = bindParticleMaterial(system, acquired.material);
      expect(effectCreation).toHaveBeenLastCalledWith(system);
      await expect(bound).resolves.toBeUndefined();
      system.dispose();
    }
    expect(effectCreation).toHaveBeenCalledTimes(3);
    expect(checks).toHaveBeenCalledOnce();
    expect(reasons).toEqual(["particleBind", "particleCancel"]);
    stop();
    early.dispose();
    library.dispose();
  });

  it("rejects the bind of a built Material whose effects cannot be created, holding no readiness check", async () => {
    const { scene } = host();
    const material = new NodeMaterial("built", scene);
    material.mode = NodeMaterialModes.Particle;
    material.createEffectForParticles = () => { throw new Error("controlled effect failure"); };
    await prewarmParticleMaterial(material);
    const system = createBabylonParticleSystem("failed", scene, 16, false);
    const checks = vi.spyOn(scene, "addIsReadyCheck");
    await expect(bindParticleMaterial(system, material)).rejects.toThrow("controlled effect failure");
    expect(checks).not.toHaveBeenCalled();
    system.dispose();
  });

  it("does not bind an obsolete material after replacement or system disposal", async () => {
    const { scene } = host();
    const library = new MaterialLibrary();
    const first = library.acquire(scene, "first", createDefaultMaterialDocument("First", "particle"));
    const second = library.acquire(scene, "second", createDefaultMaterialDocument("Second", "particle"));
    if (materialUnavailable(first) || materialUnavailable(second)) throw new Error("Particle fixtures must compile");
    const oldEffect = vi.spyOn(first.material, "createEffectForParticles");
    const newEffect = vi.spyOn(second.material, "createEffectForParticles");
    const live = createBabylonParticleSystem("live", scene, 16, false);
    const removed = createBabylonParticleSystem("removed", scene, 16, false);
    void bindParticleMaterial(live, first.material);
    void bindParticleMaterial(live, second.material);
    void bindParticleMaterial(removed, first.material);
    removed.dispose();
    await Promise.all([first.ready, second.ready]);
    await vi.waitFor(() => expect(newEffect).toHaveBeenCalledOnce());
    expect(newEffect).toHaveBeenCalledWith(live);
    expect(oldEffect).not.toHaveBeenCalled();
    live.dispose();
    library.dispose();
  });

  it("bounds absolute lifetime gradients even when base lifetime is less than one", () => {
    const { scene } = host();
    const system = createBabylonParticleSystem("gradient", scene, 16, false);
    system.minLifeTime = 0.1;
    system.maxLifeTime = 0.2;
    system.addLifeTimeGradient(0, 1.5, 2);
    system.addLifeTimeGradient(1, 0.5);
    expect(particleLifetimeBound(system)).toBe(2);
    system.dispose();
  });

  it("removes the custom readiness check when effect preparation fails", async () => {
    const { scene } = host();
    const system = createBabylonParticleSystem("failed", scene, 16, false);
    const material = new NodeMaterial("failed material", scene);
    material.mode = NodeMaterialModes.Particle;
    material.createEffectForParticles = () => { throw new Error("controlled effect failure"); };
    const add = vi.spyOn(scene, "addIsReadyCheck");
    const remove = vi.spyOn(scene, "removeIsReadyCheck");
    await expect(bindParticleMaterial(system, material)).rejects.toThrow("controlled effect failure");
    expect(remove).toHaveBeenCalledWith(add.mock.calls[0]![0]);
    system.dispose();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  describe("a CPU system's wait for Babylon's default particle sources", () => {
    const waits = (system: unknown) => (system as { _shadersLoaded: boolean })._shadersLoaded === false;
    /** A particle Material whose effect creation is a no-op, and a system Babylon's own import never releases. */
    function fixture() {
      const { scene } = host();
      vi.spyOn(ParticleSystem.prototype as unknown as { _initShaderSourceAsync: () => Promise<void> }, "_initShaderSourceAsync")
        .mockResolvedValue();
      const material = new NodeMaterial("sparks", scene);
      material.mode = NodeMaterialModes.Particle;
      const created = vi.fn();
      material.createEffectForParticles = created;
      return { scene, material, created };
    }

    it("starts with every system Babylon makes, until a later task", () => {
      const { scene } = host();
      const system = new ParticleSystem("fresh", 16, scene);
      // The 9.40 layout `adoptLoadedParticleShaders` reads.
      expect(waits(system)).toBe(true);
      system.dispose();
    });

    it("ends as the system's Material binds, once the sources are loaded", async () => {
      await Promise.all([import("@babylonjs/core/Shaders/particles.vertex"), import("@babylonjs/core/Shaders/particles.fragment")]);
      const { scene, material, created } = fixture();
      const system = createBabylonParticleSystem("spawned", scene, 16, false);
      // Before the Material's effect exists a ready system would compile Babylon's default particle program.
      created.mockImplementation(() => { expect(waits(system)).toBe(true); });
      expect(waits(system)).toBe(true);
      await bindParticleMaterial(system, material);
      expect(created).toHaveBeenCalledOnce();
      expect(waits(system)).toBe(false);
      system.dispose();
    });

    it("lasts while a source is not loaded", async () => {
      await Promise.all([import("@babylonjs/core/Shaders/particles.vertex"), import("@babylonjs/core/Shaders/particles.fragment")]);
      const { scene, material } = fixture();
      const store = ShaderStore.ShadersStore;
      for (const name of ["particlesVertexShader", "particlesPixelShader"] as const) {
        const source = store[name]!;
        delete store[name];
        try {
          const system = createBabylonParticleSystem("early", scene, 16, false);
          await bindParticleMaterial(system, material);
          expect(waits(system)).toBe(true);
          system.dispose();
        } finally {
          store[name] = source;
        }
      }
    });

    it("leaves a GPU system as Babylon made it", async () => {
      const { scene, material } = fixture();
      const system = createBabylonParticleSystem("gpu", scene, 16, true);
      const before = (system as unknown as { _shadersLoaded?: boolean })._shadersLoaded;
      await bindParticleMaterial(system, material);
      expect((system as unknown as { _shadersLoaded?: boolean })._shadersLoaded).toBe(before);
      system.dispose();
    });
  });

  // The Material's build (a Custom GLSL particle Material links a probe effect before it is built) can outlast the
  // bound while synchronous shader links keep the thread; the bound must not charge that time.
  describe("while the Material's build outlasts synchronous shader links", () => {
    afterEach(() => {
      prewarm.build = null;
      vi.useRealTimers();
    });

    /** A bind whose Material build `finish()` completes, on a virtual clock. */
    async function binding() {
      const clock = installTimerClock();
      const { scene } = host();
      const system = createBabylonParticleSystem("slow", scene, 16, false);
      const material = new NodeMaterial("slow material", scene);
      material.mode = NodeMaterialModes.Particle;
      const createEffect = vi.fn();
      material.createEffectForParticles = createEffect;
      let finish!: () => void;
      const build = new Promise<void>((resolve) => { finish = resolve; });
      prewarm.build = () => build;
      // Timers the Scene and the system start for themselves are not the bind's.
      await clock.run(64);
      const timers = vi.getTimerCount();
      const startedAt = performance.now();
      let outcome: "pending" | "bound" | Error = "pending";
      void bindParticleMaterial(system, material).then(() => { outcome = "bound"; }, (error: Error) => { outcome = error; });
      return {
        clock, system, createEffect, finish, timers,
        outcome: () => outcome,
        elapsed: () => performance.now() - startedAt,
        /** A synchronous call held the thread: time passes, and the timers that fell due in it fire when it ends. */
        hold: async (ms: number) => { clock.hold(ms); await vi.advanceTimersByTimeAsync(ms); },
      };
    }

    it("binds once the build completes after a link held the thread past the bound", async () => {
      const { clock, system, createEffect, finish, outcome, hold } = await binding();
      await hold(5_000);
      expect(outcome()).toBe("pending");
      finish();
      await clock.run(32);
      expect(outcome()).toBe("bound");
      expect(createEffect).toHaveBeenCalledWith(system);
    });

    it("rejects a build that never completes at the bound, with the shader state", async () => {
      const { clock, outcome, elapsed, createEffect } = await binding();
      await clock.run(SCENE_SHADER_WARM_TIMEOUT_MS - 100);
      expect(outcome()).toBe("pending");
      await clock.run(200);
      expect(outcome()).toBeInstanceOf(Error);
      expect((outcome() as Error).message).toMatch(/^Particle material preparation timed out\. Shaders: 0 compiled while waiting, 0 still compiling, \d+ on the Engine/);
      expect(elapsed()).toBeLessThanOrEqual(SCENE_SHADER_WARM_TIMEOUT_MS + 100);
      expect(createEffect).not.toHaveBeenCalled();
    });

    it("stops watching once the bind completes", async () => {
      const { clock, finish, outcome, timers } = await binding();
      finish();
      await clock.run(32);
      expect(outcome()).toBe("bound");
      expect(vi.getTimerCount()).toBe(timers);
    });

    it("stops watching when the system is disposed first", async () => {
      const { clock, system, outcome, timers } = await binding();
      system.dispose();
      await clock.run(32);
      expect(outcome()).toBe("bound");
      expect(vi.getTimerCount()).toBe(timers);
    });
  });
});

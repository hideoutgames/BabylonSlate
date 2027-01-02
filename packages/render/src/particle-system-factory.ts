import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { NodeMaterialModes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialModes";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { GradientHelper, type ColorGradient, type FactorGradient } from "@babylonjs/core/Misc/gradients";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import { GPUParticleSystem } from "@babylonjs/core/Particles/gpuParticleSystem";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import type { Scene } from "@babylonjs/core/scene";
import type { DataBuffer } from "@babylonjs/core/Buffers/dataBuffer";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { launchBasicEmitterOutward } from "./particle-radial-shape";
import { engineSolidTexture, registerEngineSharedTextures } from "./engine-shared-textures";
import { sharedTextureView } from "./resource-cache";
// GPUParticleSystem looks its WebGL2 simulation up by class name.
import "@babylonjs/core/Particles/webgl2ParticleSystem";
import type {
  BasicEmitterPlan,
  BasicPlanFactorKey,
  ParticleColorTuple,
  ParticleEmitterShape,
  ParticleSimBackend,
  ParticleVec3Tuple,
} from "@haptic/assets";
import { prewarmMaterial } from "./material-compiler";
import { applyBasicGravity, turnWorldGravity } from "./particle-world-gravity";
import { faceParticlesToView } from "./particle-facing";
import { isDisposedNodeMaterial } from "./gpu-resource-live";
import { prepareNodeMaterialParticleBindings, syncParticleBlendProgram } from "./node-material-particles";
import { drawNumbersAtBirth } from "./particle-births";
import { provideParticleValues, setParticleDynamics } from "./particle-material-values";
import { particleReads } from "./particle-read-blocks";
import { creatingParticleTextures } from "./particle-own-textures";
import { PARTICLE_BILLBOARD_MODES, PARTICLE_BLEND_MODES } from "./particle-render-modes";
import { markSceneReadinessDirty } from "./scene-perf";
import type { SceneReadinessScope } from "./scene-readiness-signal";
import { DriverCompileWatch, renewOnCompileProgress } from "./driver-compile";
import { createHeldThreadBound, SCENE_SHADER_WARM_TIMEOUT_MS } from "./stall-deadline";
import { toleratedInSteadyFrames } from "./variant-swaps";

export function gpuParticlesSupported(engine: AbstractEngine, requested = true): boolean {
  const caps = engine.getCaps();
  return requested && caps.supportTransformFeedbacks === true;
}

/** The simulation Babylon runs a GPU system with on this engine, or the CPU fallback. */
export function particleSimBackend(engine: AbstractEngine, requested = true): ParticleSimBackend {
  if (!gpuParticlesSupported(engine, requested)) return "cpu";
  return "transformFeedback";
}

/**
 * Babylon readiness only: CPU and GPU `isReady()` require a ready `particleTexture`.
 * The particle Material draws the look, so no shader samples it. Owned by the one system
 * it is assigned to and released by that system's default `dispose()`.
 */
export function createParticleReadinessTexture(scene: Scene): BaseTexture {
  // A view of the Engine's one white texel: its disposal gives back its reference, never the texel.
  return creatingParticleTextures(scene, () => sharedTextureView(
    engineSolidTexture(scene.getEngine(), [255, 255, 255, 255], Constants.TEXTURE_NEAREST_SAMPLINGMODE, (engine) =>
      RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, engine, false, false, Constants.TEXTURE_NEAREST_SAMPLINGMODE)),
    scene, "haptic:particleReadiness"));
}

/** GPU particle random data, per Engine: two `GPU_RANDOM_TEXELS` by 1 tables of four random floats a texel. */
const randomTables = new WeakMap<AbstractEngine, { tables: [RawTexture, RawTexture]; size: number }>();
/** Babylon 9.40 sizes each system's tables to the device's largest texture; one Engine-wide pair of this size serves all. */
const GPU_RANDOM_TEXELS = 8192;

function engineRandomTables(engine: AbstractEngine): { tables: [RawTexture, RawTexture]; size: number } {
  const existing = randomTables.get(engine);
  if (existing) return existing;
  const size = Math.min(engine.getCaps().maxTextureSize, GPU_RANDOM_TEXELS);
  const table = (name: string) => {
    const data = new Float32Array(size * 4);
    for (let index = 0; index < data.length; index++) data[index] = Math.random();
    const texture = new RawTexture(data, size, 1, Constants.TEXTUREFORMAT_RGBA, engine, false, false,
      Constants.TEXTURE_NEAREST_SAMPLINGMODE, Constants.TEXTURETYPE_FLOAT);
    texture.name = name;
    texture.wrapU = texture.wrapV = Constants.TEXTURE_WRAP_ADDRESSMODE;
    return texture;
  };
  const created: { tables: [RawTexture, RawTexture]; size: number } = { tables: [table("haptic:gpuParticleRandom1"), table("haptic:gpuParticleRandom2")], size };
  randomTables.set(engine, created);
  registerEngineSharedTextures(engine, () => created.tables);
  engine.onDisposeObservable.addOnce(() => {
    for (const texture of created.tables) texture.dispose();
    randomTables.delete(engine);
  });
  return created;
}

/** Babylon 9.40 GPU particle random tables (`gpuParticleSystem.pure.js` constructor, update uniform `randomTextureSize`). */
type GpuRandomInternals = {
  _randomTexture: BaseTexture | null;
  _randomTexture2: BaseTexture | null;
  _randomTextureSize: number;
};

/** Babylon 9.40 GPU internals behind the ring claim and in-place gradient edits. */
/** What Babylon 9.40's GPU system bakes its colour over life into. */
type GpuColorInternals = {
  _colorGradients: ColorGradient[] | null;
  _colorGradientsTexture: RawTexture | null;
  _hasColorGradientColor2: boolean;
  _rawTextureWidth: number;
  _createColorGradientTexture: () => void;
  _rebakeColorGradientTexture: () => boolean;
};

/** Whether a colour lies outside what 8 bits a channel hold: a Color Tint above 1, which glows. */
const outsideBytes = (gradients: readonly ColorGradient[] | null): boolean => !!gradients?.some(({ color1, color2 }) =>
  [color1, color2].some((color) => color && [color.r, color.g, color.b, color.a].some((channel) => channel < 0 || channel > 1)));

/** The colour over life as Babylon bakes it, a row for each of the two colours a range has, unclamped. */
function brightColorRows(system: GpuColorInternals, rows: number): Float32Array {
  const width = system._rawTextureWidth, data = new Float32Array(width * 4 * rows), color = new Color4();
  for (let row = 0; row < rows; row += 1) for (let x = 0; x < width; x += 1) {
    GradientHelper.GetCurrentGradient(x / width, system._colorGradients!, (from, to, share) => {
      const [a, b] = [from, to].map((gradient) => { const key = gradient as ColorGradient; return row && key.color2 || key.color1; });
      Color4.LerpToRef(a!, b!, share, color);
    });
    color.toArray(data, (row * width + x) * 4);
  }
  return data;
}

/**
 * Bakes the colours of a GPU system that holds one above 1 into a float texture. Babylon bakes every colour into bytes,
 * where 1.01 wraps round to nearly 0; the CPU path keeps them, and brighter than white they glow.
 */
function keepBrightColors(system: GpuColorInternals, scene: Scene): void {
  const create = system._createColorGradientTexture.bind(system), rebake = system._rebakeColorGradientTexture.bind(system);
  const rows = () => system._hasColorGradientColor2 ? 2 : 1;
  system._createColorGradientTexture = () => {
    if (system._colorGradientsTexture || !outsideBytes(system._colorGradients)) return create();
    const texture = system._colorGradientsTexture = new RawTexture(brightColorRows(system, rows()), system._rawTextureWidth, rows(),
      Constants.TEXTUREFORMAT_RGBA, scene, false, false, Constants.TEXTURE_NEAREST_SAMPLINGMODE, Constants.TEXTURETYPE_FLOAT);
    texture.name = "colorGradients";
  };
  system._rebakeColorGradientTexture = () => {
    const texture = system._colorGradientsTexture, bright = outsideBytes(system._colorGradients);
    // Another kind of texture: Babylon lets this one go and the next bake makes it.
    if (texture && bright !== (texture.textureType === Constants.TEXTURETYPE_FLOAT)) return false;
    if (!texture || !bright) return rebake();
    if (texture.getSize().height !== rows()) return false;
    texture.update(brightColorRows(system, rows()));
    return true;
  };
}

type GpuInternals = {
  _currentActiveCount: number;
  _writePointer: number;
  _refreshColorGradient: (reorder?: boolean) => void;
  _refreshFactorGradient: (gradients: FactorGradient[] | null, textureName: string) => void;
};
const GPU_INTERNAL_TYPES: Readonly<Record<keyof GpuInternals, string>> = {
  _currentActiveCount: "number",
  _writePointer: "number",
  _refreshColorGradient: "function",
  _refreshFactorGradient: "function",
};

/** Babylon 9.40's instanced wireframe index buffer, which its `dispose()` does not release. */
type GpuLinesInternals = { _linesIndexBufferUseInstancing: DataBuffer | null };

/** Babylon 9.40 ping-pong buffers the next draw reads; `_initialize` lays them out again when they are null. */
type GpuBufferInternals = { _sourceBuffer: unknown; _targetBuffer: unknown };

/** Throws on any other layout, so a Babylon upgrade fails the slot instead of recycling live particles. */
function gpuInternals(system: GPUParticleSystem): GpuInternals {
  const view = system as unknown as Record<string, unknown>;
  for (const [member, type] of Object.entries(GPU_INTERNAL_TYPES)) {
    if (typeof view[member] !== type) throw new Error("Unsupported Babylon GPU particle layout.");
  }
  return system as unknown as GpuInternals;
}

type FactorGradientFamily = {
  key: Exclude<keyof BasicEmitterPlan["gradients"], "color">;
  texture: string;
  list: (system: IParticleSystem) => FactorGradient[] | null;
  add: (system: IParticleSystem, key: BasicPlanFactorKey) => void;
  remove: (system: IParticleSystem, gradient: number) => void;
};

/** Every factor gradient a Basic plan sets; each replaces its fixed counterpart in Babylon. */
const FACTOR_GRADIENTS: readonly FactorGradientFamily[] = [
  { key: "size", texture: "_sizeGradientsTexture", list: (system) => system.getSizeGradients(),
    add: (system, key) => system.addSizeGradient(key.t, key.factor), remove: (system, t) => system.removeSizeGradient(t) },
  { key: "angularSpeed", texture: "_angularSpeedGradientsTexture", list: (system) => system.getAngularSpeedGradients(),
    add: (system, key) => system.addAngularSpeedGradient(key.t, key.factor), remove: (system, t) => system.removeAngularSpeedGradient(t) },
  { key: "velocity", texture: "_velocityGradientsTexture", list: (system) => system.getVelocityGradients(),
    add: (system, key) => system.addVelocityGradient(key.t, key.factor), remove: (system, t) => system.removeVelocityGradient(t) },
  { key: "limitVelocity", texture: "_limitVelocityGradientsTexture", list: (system) => system.getLimitVelocityGradients(),
    add: (system, key) => system.addLimitVelocityGradient(key.t, key.factor), remove: (system, t) => system.removeLimitVelocityGradient(t) },
  { key: "drag", texture: "_dragGradientsTexture", list: (system) => system.getDragGradients(),
    add: (system, key) => system.addDragGradient(key.t, key.factor), remove: (system, t) => system.removeDragGradient(t) },
];

/**
 * GPU system with emit-rate control that claims its whole slot ring. Babylon sizes the
 * ring from rate × lifetime and wraps the write pointer over live particles when bursts
 * overlap; claiming `capacity` slots fixes the modulus, so the oldest particle is
 * recycled only after `capacity` newer emissions (the CPU fallback drops new particles
 * instead). Never-emitted slots have zero size and draw nothing.
 */
class OwnedGPUParticleSystem extends GPUParticleSystem {
  simulationDelta = 0;
  /** Scene frame of the last simulation step; -1 before the first. */
  private steppedFrame = -1;

  constructor(name: string, capacity: number, scene: Scene) {
    // One-texel tables of its own, replaced at once by views of the Engine's: each birth reads the random data where its
    // own numbers say (`gpuParticleBirthShader`), so systems need not each upload 2 x 128 KiB of it.
    super(name, { capacity, emitRateControl: true, randomTextureSize: 1 }, scene);
    drawNumbersAtBirth();
    try {
      gpuInternals(this)._currentActiveCount = capacity;
      const random = engineRandomTables(scene.getEngine());
      const own = this as unknown as GpuRandomInternals;
      own._randomTexture?.dispose();
      own._randomTexture2?.dispose();
      own._randomTexture = sharedTextureView(random.tables[0], scene, "GPUParticleSystem_random1");
      own._randomTexture2 = sharedTextureView(random.tables[1], scene, "GPUParticleSystem_random2");
      own._randomTextureSize = random.size;
      keepBrightColors(this as unknown as GpuColorInternals, scene);
    } catch (error) {
      // The base constructor already joined the scene and allocated its textures.
      this.dispose();
      throw error;
    }
  }

  /** Babylon 9.40 bakes the tables its programs read (gradients, a mesh shape's) here, as they are first needed. */
  override _recreateUpdateEffect(): ReturnType<GPUParticleSystem["_recreateUpdateEffect"]> {
    const scene = this.getScene();
    return scene ? creatingParticleTextures(scene, () => super._recreateUpdateEffect()) : super._recreateUpdateEffect();
  }

  /** Babylon 9.40's animate clock, including prewarm. */
  override animate(preWarm = false): void {
    turnWorldGravity(this);
    super.animate(preWarm);
    this.simulationDelta = this.updateSpeed *
      (preWarm ? this.preWarmStepOffset : this.getScene()?.getAnimationRatio() || 1);
  }

  /**
   * One simulation step per scene frame, however many views draw the system.
   * Babylon 9.40 steps on every draw with a new render id or camera, and a
   * Render Target Capture draws in the scene view's frame: later draws in that
   * frame show the stepped buffers (the `paused` draw path).
   */
  override render(preWarm = false, forceUpdateOnly = false): number {
    const scene = this.getScene();
    if (preWarm || forceUpdateOnly || this.paused || !scene) return super.render(preWarm, forceUpdateOnly);
    const frame = scene.getFrameId();
    if (frame === this.steppedFrame) {
      this.paused = true;
      try { return super.render(); } finally { this.paused = false; }
    }
    const internals = this as unknown as { _currentRenderId: number };
    const renderId = internals._currentRenderId;
    const drawn = super.render();
    // Babylon records the render id once readiness and its per-draw guard admit the step.
    if (internals._currentRenderId !== renderId) this.steppedFrame = frame;
    return drawn;
  }

  /** Takes this frame's simulation step without drawing, unless a draw of the frame took it (`stepGpuParticles`). */
  step(): void {
    const frame = this.getScene()!.getFrameId();
    if (this.paused || frame === this.steppedFrame) return;
    const internals = this as unknown as { _currentRenderId: number };
    const renderId = internals._currentRenderId;
    super.render(false, true);
    if (internals._currentRenderId === renderId) return;
    this.steppedFrame = frame;
    // The step is no draw: the first one of the frame may carry this render id.
    internals._currentRenderId = renderId;
  }

  /**
   * Babylon 9.40 creates the instanced wireframe index buffer with the system (and again on a context restore) and
   * never releases it: without this every GPU system a Play built kept one index buffer for the Engine's life.
   */
  override dispose(disposeTexture = true): void {
    const lines = this as unknown as GpuLinesInternals;
    const buffer = lines._linesIndexBufferUseInstancing;
    super.dispose(disposeTexture);
    if (buffer && lines._linesIndexBufferUseInstancing === buffer) {
      this.getScene()?.getEngine()._releaseBuffer(buffer);
      lines._linesIndexBufferUseInstancing = null;
    }
  }

  /**
   * `reset()` zeroes the ring; claim it again. Babylon 9.40's reset also releases the particle buffers and the
   * platform's vertex arrays but keeps its source and target buffers, which the patched paused-draw guard reads as
   * laid out: a paused frame before the next running one (a compile hold, a paused Simulation, the editor world paused
   * under Play) would bind the released target's missing vertex arrays and throw ("reading 'position'"). Clearing them
   * makes that frame draw nothing until a running frame lays the buffers out again (`_initialize`).
   */
  override reset(): void {
    super.reset();
    gpuInternals(this)._currentActiveCount = this.getCapacity();
    const buffers = this as unknown as GpuBufferInternals;
    buffers._sourceBuffer = null;
    buffers._targetBuffer = null;
  }

  /**
   * Rebake gradient textures after their keys were edited in place. Babylon 9.40 rebakes
   * an existing texture in place; unlike its public `forceRefreshGradients()`, which
   * resets on a structural change, this never resets, so live particles survive.
   */
  refreshGradientTextures(): void {
    const internals = gpuInternals(this);
    internals._refreshColorGradient();
    for (const family of FACTOR_GRADIENTS) internals._refreshFactorGradient(family.list(this), family.texture);
    this._recreateUpdateEffect();
  }
}

/**
 * Takes the frame's simulation step of every GPU system `camera`'s view draws, before its passes: each is a transform
 * feedback draw, which Babylon issues between the systems' own draws. In the middle of the object pass, that can end the
 * pass on a tile-based GPU, which then stores and loads its multisampled targets again for every system (over ANGLE's
 * Metal backend the pass's timer query fell a hundredfold once the steps left it). The draws show the stepped buffers, as a second draw of a frame does. A system the view does not draw is not
 * stepped: `listed` is the view's list, and Babylon draws a system only with its emitter in it (`_renderParticles`).
 */
export function stepGpuParticles(scene: Scene, camera: Camera, listed: readonly AbstractMesh[] | null): void {
  if (!scene.particlesEnabled || !listed || scene.particleSystems.length === 0) return;
  const emitters = new Set<unknown>();
  const drawn: OwnedGPUParticleSystem[] = [];
  for (const system of scene.particleSystems) {
    if (!(system instanceof OwnedGPUParticleSystem) || !system.isStarted() || !system.emitter || (camera.layerMask & system.layerMask) === 0) continue;
    drawn.push(system);
    emitters.add(system.emitter);
  }
  if (!drawn.length) return;
  const shown = new Set<unknown>();
  for (const mesh of listed) if (emitters.has(mesh)) shown.add(mesh);
  for (const system of drawn) if (!(system.emitter as { position?: unknown }).position || shown.has(system.emitter)) system.step();
}

/** Read on the draw observable, after Babylon has submitted this GPU update. */
export function particleSimulationDelta(system: IParticleSystem): number {
  return system instanceof OwnedGPUParticleSystem ? system.simulationDelta : 0;
}

/** Historical maxima also cover particles emitted before a lifetime edit. */
export function particleLifetimeBound(system: IParticleSystem): number {
  let lifetime = Math.max(system.minLifeTime, system.maxLifeTime);
  for (const gradient of system.getLifeTimeGradients() ?? []) {
    // Babylon's GPU update shaders use these values as absolute lifetimes.
    lifetime = Math.max(lifetime, gradient.factor1, gradient.factor2 ?? gradient.factor1);
  }
  if (!Number.isFinite(lifetime) || lifetime < 0) throw new Error("Particle lifetime must be finite and nonnegative.");
  return lifetime;
}

/** The CPU fallback of a Basic emitter. */
class OwnedCpuParticleSystem extends ParticleSystem {
  override animate(preWarm = false): void {
    turnWorldGravity(this);
    super.animate(preWarm);
  }
}

/** A native system that owns its readiness texture; GPU systems claim their slot ring. */
export function createBabylonParticleSystem(
  name: string,
  scene: Scene,
  capacity: number,
  gpu: boolean,
): IParticleSystem {
  const system = gpu
    ? creatingParticleTextures(scene, () => new OwnedGPUParticleSystem(name, capacity, scene))
    : new OwnedCpuParticleSystem(name, capacity, scene);
  system.particleTexture = createParticleReadinessTexture(scene);
  return system;
}

/**
 * - `create`: the whole plan onto a fresh system, before its Material binds (GPU render
 *   defines and vertex streams depend on the gradient textures).
 * - `live`: values the update shader reads as uniforms or textures; particles survive.
 *   Gradient keys are edited in place when the key counts match.
 * - `respawn`: shape class or gradient key-count changes; GPU particles restart.
 * `live` and `respawn` never write `updateSpeed` (pause owns it), prewarm or the stop duration.
 */
export type BasicPlanApplyScope = "create" | "live" | "respawn";

export function applyBasicEmitterPlan(system: IParticleSystem, plan: BasicEmitterPlan, scope: BasicPlanApplyScope): void {
  system.emitRate = plan.emitRate;
  system.minLifeTime = plan.lifeTime.min;
  system.maxLifeTime = plan.lifeTime.max;
  system.minEmitPower = plan.emitPower.min;
  system.maxEmitPower = plan.emitPower.max;
  system.minSize = plan.size.min;
  system.maxSize = plan.size.max;
  system.minScaleX = plan.scaleX.min;
  system.maxScaleX = plan.scaleX.max;
  system.minScaleY = plan.scaleY.min;
  system.maxScaleY = plan.scaleY.max;
  system.minInitialRotation = plan.initialRotation.min;
  system.maxInitialRotation = plan.initialRotation.max;
  system.minAngularSpeed = plan.angularSpeed.min;
  system.maxAngularSpeed = plan.angularSpeed.max;
  applyBasicGravity(system, plan);
  system.limitVelocityDamping = plan.limitVelocityDamping;
  if (scope === "create") {
    system.updateSpeed = plan.updateSpeed;
    system.targetStopDuration = plan.targetStopDuration;
    system.preWarmCycles = plan.preWarmCycles;
    system.preWarmStepOffset = plan.preWarmStepOffset;
    system.isBillboardBased = true;
    system.billboardMode = PARTICLE_BILLBOARD_MODES[plan.billboard];
  }
  system.blendMode = PARTICLE_BLEND_MODES[plan.blendMode];
  syncParticleBlendProgram(system);
  if (scope === "create") system.isLocal = plan.isLocal;
  // Recreating an emitter of the same class keeps the GPU update-shader defines.
  applyShape(system, plan.shape);
  if (plan.dynamicParameters) setParticleDynamics(system, { parameters: plan.dynamicParameters });
  const inPlace = scope === "live" && editGradientsInPlace(system, plan.gradients);
  if (!inPlace) replaceGradients(system, plan.gradients);
  if (!(system instanceof OwnedGPUParticleSystem) || scope === "create") return;
  if (inPlace) {
    system.refreshGradientTextures();
    return;
  }
  // Gradient adds and removes release Babylon's buffers and dispose the gradient textures
  // their layout depends on. reset() releases WebGL2's vertex arrays but keeps its update
  // program, so the next render() would lay out buffers before recreating the textures.
  system.reset();
  system._recreateUpdateEffect();
}

/**
 * Writes what Basic parameter bindings (`applyBasicParameters`) and the effect scale (`scaleBasicEmitterPlan`)
 * change onto a running system. Gradient keys are edited in place only when they changed from `previous`, so an
 * unchanged tint or Speed Limit never rebuilds a GPU gradient texture.
 */
export function applyBasicParameterPlan(system: IParticleSystem, plan: BasicEmitterPlan, previous: BasicEmitterPlan): void {
  system.emitRate = plan.emitRate;
  system.minLifeTime = plan.lifeTime.min;
  system.maxLifeTime = plan.lifeTime.max;
  system.minEmitPower = plan.emitPower.min;
  system.maxEmitPower = plan.emitPower.max;
  system.minSize = plan.size.min;
  system.maxSize = plan.size.max;
  system.minScaleX = plan.scaleX.min;
  system.maxScaleX = plan.scaleX.max;
  system.minScaleY = plan.scaleY.min;
  system.maxScaleY = plan.scaleY.max;
  applyBasicGravity(system, plan);
  if (JSON.stringify(plan.gradients) === JSON.stringify(previous.gradients)) return;
  if (editGradientsInPlace(system, plan.gradients) && system instanceof OwnedGPUParticleSystem) system.refreshGradientTextures();
}

function vec3(value: ParticleVec3Tuple): Vector3 {
  return new Vector3(value[0], value[1], value[2]);
}

function color4(value: ParticleColorTuple): Color4 {
  return new Color4(value[0], value[1], value[2], value[3]);
}

function applyShape(system: IParticleSystem, shape: ParticleEmitterShape): void {
  switch (shape.kind) {
    case "point":
      system.createPointEmitter(vec3(shape.direction1), vec3(shape.direction2));
      return;
    case "box":
      system.createBoxEmitter(vec3(shape.direction1), vec3(shape.direction2), vec3(shape.min), vec3(shape.max));
      return;
    case "sphere":
      if (shape.direction.mode === "directed") {
        system.createDirectedSphereEmitter(shape.radius, vec3(shape.direction.direction1), vec3(shape.direction.direction2))
          .radiusRange = shape.radiusRange;
      } else {
        const sphere = system.createSphereEmitter(shape.radius, shape.radiusRange);
        sphere.directionRandomizer = shape.direction.randomizer;
        launchBasicEmitterOutward(sphere);
      }
      return;
    case "hemisphere": {
      const hemisphere = system.createHemisphericEmitter(shape.radius, shape.radiusRange);
      hemisphere.directionRandomizer = shape.randomizer;
      launchBasicEmitterOutward(hemisphere);
      return;
    }
    case "cylinder":
      if (shape.direction.mode === "directed") {
        system.createDirectedCylinderEmitter(shape.radius, shape.height, shape.radiusRange,
          vec3(shape.direction.direction1), vec3(shape.direction.direction2));
      } else {
        system.createCylinderEmitter(shape.radius, shape.height, shape.radiusRange, shape.direction.randomizer);
      }
      return;
    case "cone": {
      const directed = shape.direction.mode === "directed" ? shape.direction : null;
      const cone = directed
        ? system.createDirectedConeEmitter(shape.radius, shape.angle, vec3(directed.direction1), vec3(directed.direction2))
        : system.createConeEmitter(shape.radius, shape.angle);
      // Babylon's constructor fixes these at 1, 1 and false; they exist only on the instance.
      cone.radiusRange = shape.radiusRange;
      cone.heightRange = shape.heightRange;
      cone.emitFromSpawnPointOnly = shape.emitFromSpawnPointOnly;
      if (shape.direction.mode === "radial") {
        cone.directionRandomizer = shape.direction.randomizer;
        launchBasicEmitterOutward(cone);
      }
      return;
    }
  }
}

function replaceGradients(system: IParticleSystem, gradients: BasicEmitterPlan["gradients"]): void {
  for (const gradient of [...(system.getColorGradients() ?? [])]) system.removeColorGradient(gradient.gradient);
  for (const key of gradients.color) {
    system.addColorGradient(key.t, color4(key.color1), key.color2 ? color4(key.color2) : undefined);
  }
  for (const family of FACTOR_GRADIENTS) {
    for (const gradient of [...(family.list(system) ?? [])]) family.remove(system, gradient.gradient);
    for (const key of gradients[family.key] ?? []) family.add(system, key);
  }
}

/** Mutates the existing key objects when every family keeps its key count and colour signature. */
function editGradientsInPlace(system: IParticleSystem, gradients: BasicEmitterPlan["gradients"]): boolean {
  const colors = system.getColorGradients() ?? [];
  if (colors.length !== gradients.color.length) return false;
  if (gradients.color.some((key, index) => !key.color2 !== !colors[index]!.color2)) return false;
  for (const family of FACTOR_GRADIENTS) {
    if ((family.list(system)?.length ?? 0) !== (gradients[family.key]?.length ?? 0)) return false;
  }
  // Both sides are sorted by t, so keys line up by index.
  gradients.color.forEach((key, index) => {
    const gradient = colors[index]!;
    gradient.gradient = key.t;
    gradient.color1.copyFromFloats(key.color1[0], key.color1[1], key.color1[2], key.color1[3]);
    if (key.color2) gradient.color2?.copyFromFloats(key.color2[0], key.color2[1], key.color2[2], key.color2[3]);
  });
  for (const family of FACTOR_GRADIENTS) {
    const existing = family.list(system) ?? [];
    (gradients[family.key] ?? []).forEach((key, index) => {
      existing[index]!.gradient = key.t;
      existing[index]!.factor1 = key.factor;
    });
  }
  return true;
}

/**
 * Spacing of a preparation bound's checks. It stays well under `SCENE_THREAD_HELD_MS`, so a gap that long
 * between two checks is a held thread, not polling.
 */
const PREPARATION_POLL_MS = 16;

/**
 * Bounds one particle preparation like the other loading waits (`createHeldThreadBound`): it fails after
 * `SCENE_SHADER_WARM_TIMEOUT_MS` without progress, not in total. A synchronous shader link (SwiftShader)
 * keeps a plain timer from firing until the link returns, so the thread-held gap is not
 * charged, up to the bound's own held-thread budget; and the bound starts again while shaders keep
 * finishing on the Engine, up to `SCENE_PREPARATION_CEILING_MS` (`DriverCompileWatch`). A preparation that
 * is stuck therefore still fails, after its bound plus the credited time. `message` is asked when it runs
 * out and the error handed to `onTimeout` ends with the watch's shader counts. Returns the stop function:
 * call it when the preparation settles or is cancelled.
 */
export function boundParticlePreparation(
  engine: AbstractEngine,
  message: () => string,
  onTimeout: (error: Error) => void,
): () => void {
  const compiles = new DriverCompileWatch(engine);
  const bound = createHeldThreadBound(SCENE_SHADER_WARM_TIMEOUT_MS, undefined, renewOnCompileProgress(compiles));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    timer = undefined;
    if (bound.expired()) onTimeout(new Error(`${message()} ${compiles.describe()}`));
    else timer = setTimeout(check, PREPARATION_POLL_MS);
  };
  timer = setTimeout(check, PREPARATION_POLL_MS);
  return () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
}

/**
 * Babylon 9.40 holds a CPU system unready (`_shadersLoaded`) until the dynamic import of the default particle sources
 * its constructor starts has settled: a later task, even when those modules were evaluated long ago. A view's readiness
 * probe asks every particle system, so each emitter made while the app runs (a Spawn Emitter's) held the image for the
 * frames until then. With the sources in the shader store, that import has nothing left to provide.
 */
function adoptLoadedParticleShaders(system: IParticleSystem): void {
  if (!(system instanceof ParticleSystem)) return;
  const internals = system as unknown as { _shadersLoaded?: boolean };
  if (internals._shadersLoaded !== false) return;
  const store = ShaderStore.GetShadersStore(ShaderLanguage.GLSL);
  if (store.particlesVertexShader && store.particlesPixelShader) internals._shadersLoaded = true;
}

/** A particle system's Material draws no mesh: a probe for its bind asks the system and the bind's check, no mesh. */
const NO_MESHES: SceneReadinessScope = [];

/** Particle-domain Materials whose build has completed without errors: a bind to one waits for nothing. */
const builtParticleMaterials = new WeakSet<NodeMaterial>();

/**
 * Waits for a particle-domain Material's build (`prewarmMaterial`); once it has completed, every bind to the Material
 * creates its effects at once, holding no readiness check (`bindParticleMaterial`). Rejects when the build failed.
 */
export function prewarmParticleMaterial(material: NodeMaterial): Promise<void> {
  return prewarmMaterial(material, null).then(() => { builtParticleMaterials.add(material); });
}

/** Settles a pending bind: with its successor's bind when one replaces it, or at once (a disposed system). */
const pendingParticleMaterials = new WeakMap<IParticleSystem, (successor?: Promise<void>) => void>();

/**
 * Binds a particle-domain Material after `applyBasicEmitterPlan(..., "create")`. A later
 * bind replaces a pending one, whose promise then settles with the later bind: it never
 * drew, so an owner waiting on it to release the Material drawn until then waits for the
 * Material that actually replaces it. The promise rejects when the Material cannot prepare.
 * A Material whose build has completed (`prewarmParticleMaterial`) binds synchronously: no
 * readiness check joins or leaves the Scene, so no probe runs for the bind itself.
 */
export function bindParticleMaterial(system: IParticleSystem, material: NodeMaterial): Promise<void> {
  const superseded = pendingParticleMaterials.get(system);
  const scene = system.getScene();
  if (!scene || material.mode !== NodeMaterialModes.Particle || isDisposedNodeMaterial(material, scene)) {
    superseded?.();
    throw new Error("Particle material must be a live particle-domain instance in the system's owning scene.");
  }
  try {
    system.particleTexture ??= createParticleReadinessTexture(scene);
  } catch (error) {
    superseded?.();
    throw error;
  }
  let follow: ((ready: Promise<void>) => void) | undefined;
  superseded?.(new Promise<void>((resolve, reject) => { follow = (ready) => { ready.then(resolve, reject); }; }));
  const ready = builtParticleMaterials.has(material) ? bindBuiltParticleMaterial(system, material) : bindReadyParticleMaterial(system, material, scene);
  follow?.(ready);
  return ready;
}

/** Creates the system's effects from a Material whose build has completed, as a pending bind does once it has. */
function createParticleEffects(system: IParticleSystem, material: NodeMaterial): void {
  prepareNodeMaterialParticleBindings(material);
  provideParticleValues(system, particleReads(material));
  material.createEffectForParticles(system);
  faceParticlesToView(system);
  // Only now: before its Material's effect exists, a ready system would compile Babylon's default particle program.
  adoptLoadedParticleShaders(system);
}

/** The bind of a built Material: its effects now, and a settled promise. */
function bindBuiltParticleMaterial(system: IParticleSystem, material: NodeMaterial): Promise<void> {
  let ready: Promise<void>;
  try {
    createParticleEffects(system, material);
    ready = Promise.resolve();
  } catch (error) {
    ready = Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
  void ready.catch(() => {});
  return ready;
}

function bindReadyParticleMaterial(system: IParticleSystem, material: NodeMaterial, scene: Scene): Promise<void> {
  // A load waits for the bind; a world view's steady frame does not, since the system draws nothing until it is ready.
  const readiness = toleratedInSteadyFrames({ isReady: () => false });
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const ready = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  // Standalone factory consumers may leave preparation to scene readiness.
  // The returned promise still rejects for an owning service to diagnose and retire.
  void ready.catch(() => {});
  const cancel = (successor?: Promise<void>) => {
    if (pendingParticleMaterials.get(system) !== cancel) return;
    pendingParticleMaterials.delete(system);
    scene.removeIsReadyCheck(readiness);
    system.onDisposeObservable.remove(disposeObserver);
    stopBound();
    markSceneReadinessDirty(scene, "particleCancel", NO_MESHES);
    if (successor) successor.then(resolve, reject);
    else resolve();
  };
  const disposeObserver = system.onDisposeObservable.addOnce(() => cancel());
  pendingParticleMaterials.set(system, cancel);
  scene.addIsReadyCheck(readiness);
  // Custom checks join strict readiness without a Scene observable; admit the
  // new check by invalidating the coordinator's cached readiness result.
  markSceneReadinessDirty(scene, "particleBind", NO_MESHES);
  const fail = (error: unknown) => {
    if (pendingParticleMaterials.get(system) !== cancel) return;
    reject(error);
    cancel();
  };
  const stopBound = boundParticlePreparation(scene.getEngine(), () => "Particle material preparation timed out.", fail);
  // Babylon's first NodeMaterial build can finish asynchronously. Creating the
  // particle effect before then registers no fragment source and fetches a .fx URL.
  void prewarmParticleMaterial(material).then(() => {
    if (pendingParticleMaterials.get(system) !== cancel || scene.isDisposed) return;
    if (isDisposedNodeMaterial(material, scene)) throw new Error("Particle material was disposed before its build completed.");
    createParticleEffects(system, material);
    cancel();
  }).catch(fail);
  return ready;
}

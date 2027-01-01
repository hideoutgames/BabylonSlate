import { Buffer, type VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Engine } from "@babylonjs/core/Engines/engine";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3, type Matrix } from "@babylonjs/core/Maths/math.vector";
import type { FactorGradient } from "@babylonjs/core/Misc/gradients";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import { GPUParticleSystem } from "@babylonjs/core/Particles/gpuParticleSystem";
import type { Particle } from "@babylonjs/core/Particles/particle";
import { sampleScalarCurve, type BasicPlanDynamicParameter } from "@haptic/assets";
import { PARTICLE_CURVE_MAX_KEYS } from "@haptic/core";
import { checkedShader } from "./checked-shader";
import { PARTICLE_DYNAMIC_DEFINE, type ParticleReads } from "./particle-read-blocks";

/**
 * The values of a particle that Material nodes read (Particle Position, Direction, Speed, Relative Time and Size, and
 * Dynamic Parameter). Babylon 9.40 hands a Material's pixels the particle's color and UV alone, so a system whose Material
 * reads more draws with a vertex program of ours: Babylon's own, which also writes `PARTICLE_VALUE_VARYINGS`. On the GPU
 * a particle's state is in the buffer already and only has to be read; a CPU system gets a second vertex buffer for what
 * its own lacks. A system whose Material reads none keeps Babylon's program and buffers.
 */
const CPU_PROGRAM = "hapticParticles", GPU_PROGRAM = "hapticGpuRenderParticles";
/** A CPU particle's velocity in the world and the share of its life that is over, and its four Dynamic Parameters. */
const MOTION = "hapticParticleMotion", DYNAMIC = "hapticParticleDynamic";
/** A GPU particle's four random numbers, whatever else names them. */
const SEED = "hapticParticleSeed";
/** Floats from the start of a GPU particle to these: position, age, size (3) and life come first. */
const GPU_SEED_OFFSET = 8, GPU_DIRECTION_OFFSET = 12;

const VARYINGS = `varying vec4 vHapticParticlePlace;varying vec3 vHapticParticleVelocity;varying vec2 vHapticParticleSize;
#ifdef ${PARTICLE_DYNAMIC_DEFINE}
varying vec4 vHapticParticleDynamic;
#endif
`;

/** `particles.vertex`, which also hands on what a Material may read. */
export function cpuParticleValuesShader(source: string): string {
  return checkedShader(source, "particle values on the CPU").replace("void main(void) {", `attribute vec4 ${MOTION};
#ifdef ${PARTICLE_DYNAMIC_DEFINE}
attribute vec4 ${DYNAMIC};
#endif
${VARYINGS}void main(void) {
vHapticParticlePlace=vec4(position,${MOTION}.w);vHapticParticleVelocity=${MOTION}.xyz;vHapticParticleSize=size;
#ifdef ${PARTICLE_DYNAMIC_DEFINE}
vHapticParticleDynamic=${DYNAMIC};
#endif`).value;
}

/**
 * `gpuRenderParticles.vertex`, likewise. It moves a particle as `gpuUpdateParticles.vertex` does. A Dynamic Parameter goes
 * from key to key; each of the four adds its own share of its range, by digits of the seed nothing else looks at.
 */
export function gpuParticleValuesShader(source: string): string {
  return checkedShader(source, "particle values on the GPU")
    .replace("#ifdef BILLBOARDSTRETCHED\nattribute vec3 direction;\n", "attribute vec3 direction;\n#ifdef BILLBOARDSTRETCHED\n")
    .replace("void main() {", `#ifdef HAPTIC_SPEED_OVER_LIFE
uniform sampler2D velocityGradientSampler;
#endif
#ifdef HAPTIC_DRAG
uniform sampler2D dragGradientSampler;
#endif
#ifdef ${PARTICLE_DYNAMIC_DEFINE}
attribute vec4 ${SEED};uniform vec4 hapticDynamicTimes[${PARTICLE_CURVE_MAX_KEYS}];uniform vec4 hapticDynamicValues[${PARTICLE_CURVE_MAX_KEYS}];uniform vec4 hapticDynamicSpread;
#endif
${VARYINGS}void main() {
float hapticLived=life>0.0 ? min(1.0,age/life) : 0.0;vec3 hapticVelocity=direction;
#ifdef LOCAL
hapticVelocity=mat3(emitterWM)*hapticVelocity;
#endif
#ifdef HAPTIC_SPEED_OVER_LIFE
hapticVelocity*=texture2D(velocityGradientSampler,vec2(hapticLived,0.)).r;
#endif
#ifdef HAPTIC_DRAG
hapticVelocity*=1.0-texture2D(dragGradientSampler,vec2(hapticLived,0.)).r;
#endif
vHapticParticlePlace=vec4(particleBasePosition(),hapticLived);vHapticParticleVelocity=hapticVelocity;vHapticParticleSize=size.yz*size.x;
#ifdef ${PARTICLE_DYNAMIC_DEFINE}
vHapticParticleDynamic=hapticDynamicValues[0];
for (int key=1; key<${PARTICLE_CURVE_MAX_KEYS}; key++) {
vec4 past=vec4(hapticLived)-hapticDynamicTimes[key-1],gap=hapticDynamicTimes[key]-hapticDynamicTimes[key-1];
vHapticParticleDynamic=mix(vHapticParticleDynamic,hapticDynamicValues[key],clamp(past/max(gap,vec4(1e-6)),0.0,1.0));
}
vHapticParticleDynamic+=fract(${SEED}*127.1)*hapticDynamicSpread;
#endif`).value;
}

/** Has a GPU system draw a particle's seed anew at each birth (`drawNewSeeds`). */
const NEW_SEED_DEFINE = "HAPTIC_NEW_SEED";

/**
 * `gpuUpdateParticles.vertex`, which can also give a particle a new seed at its birth. Babylon's seed belongs to the
 * place in the buffer, so every successor there would read the same random numbers as the particle before it. The new one
 * is a hash of the seed before it (pcg4d, Jarzynski and Olano, "Hash Functions for GPU Rendering"), in whole numbers, so
 * that one tells nothing of the next: in the first place of the buffer every birth reads the same random texel, and a step by
 * that made a ramp.
 */
export function gpuParticleSeedShader(source: string): string {
  // The shader has it twice, and the first alone changes: at a birth, not for a particle that lives on.
  return checkedShader(source, "particle seeds on the GPU").replace("outSeed=seed;", `
#ifdef ${NEW_SEED_DEFINE}
uvec4 hapticSeed=floatBitsToUint(seed)*1664525u+1013904223u;
hapticSeed.x+=hapticSeed.y*hapticSeed.w;hapticSeed.y+=hapticSeed.z*hapticSeed.x;hapticSeed.z+=hapticSeed.x*hapticSeed.y;hapticSeed.w+=hapticSeed.y*hapticSeed.z;
hapticSeed^=hapticSeed>>16u;
hapticSeed.x+=hapticSeed.y*hapticSeed.w;hapticSeed.y+=hapticSeed.z*hapticSeed.x;hapticSeed.z+=hapticSeed.x*hapticSeed.y;hapticSeed.w+=hapticSeed.y*hapticSeed.z;
outSeed=vec4(hapticSeed>>8u)/16777216.0;
#else
outSeed=seed;
#endif
`, 2).value;
}

let seedsAdapted = false;
/** Has `system` give each particle random numbers of its own. Call before its first step: its program is made then. */
function drawNewSeeds(system: GPUParticleSystem): void {
  if (!seedsAdapted) {
    seedsAdapted = true;
    const store = ShaderStore.ShadersStore;
    store.gpuUpdateParticlesVertexShader = gpuParticleSeedShader(store.gpuUpdateParticlesVertexShader!);
  }
  const platform = (system as unknown as GpuInternals)._platform, create = platform.createUpdateBuffer;
  platform.createUpdateBuffer = (defines) => create.call(platform, `${defines}\n#define ${NEW_SEED_DEFINE}`);
}

let registered = false;
/** Names both programs in Babylon's store, each built from Babylon's source the first time one compiles: a CPU system's arrives by a later import. */
function registerPrograms(): void {
  if (registered) return;
  registered = true;
  for (const [name, native, adapt] of [[CPU_PROGRAM, "particles", cpuParticleValuesShader], [GPU_PROGRAM, "gpuRenderParticles", gpuParticleValuesShader]] as const) {
    let built: string | undefined;
    Object.defineProperty(ShaderStore.ShadersStore, `${name}VertexShader`, {
      configurable: true,
      get: () => {
        const source = ShaderStore.ShadersStore[`${native}VertexShader`];
        return built ??= source && adapt(source);
      },
    });
  }
}

type Attributes = Record<string, VertexBuffer>;
/** Babylon 9.40 members both kinds of system share. */
type SystemInternals = {
  vertexShaderName: string;
  fillUniformsAttributesAndSamplerNames(uniforms: string[], attributes: string[], samplers: string[]): void;
  fillDefines(defines: string[], blendMode?: number, fillImageProcessing?: boolean): void;
};
type GpuInternals = SystemInternals & {
  _attributesStrideSize: number;
  _renderVertexBuffers: Attributes[];
  _platform: { createVertexBuffers(updateBuffer: unknown, render: Attributes): void; createUpdateBuffer(defines: string): unknown };
  _velocityGradientsTexture: BaseTexture | null;
  _dragGradientsTexture: BaseTexture | null;
};
type CpuInternals = SystemInternals & {
  _engine: Engine;
  _useInstancing: boolean;
  _capacity: number;
  _particles: Particle[];
  _vertexBuffers: Attributes;
  _vertexArrayObject: WebGLVertexArrayObject | null | undefined;
  _emitterWorldMatrix: Matrix;
  _createVertexBuffers(): void;
  animate(preWarm?: boolean): void;
  _appendParticleVertex(index: number, particle: Particle, offsetX: number, offsetY: number): void;
};

/** What gives the four Dynamic Parameters of a system's particles: its emitter's curves, or a graph that wrote them. */
export type ParticleDynamics = { parameters: readonly BasicPlanDynamicParameter[] } | { of(particle: Particle): ArrayLike<number> };
type GivenDynamics = { source: ParticleDynamics; times: number[]; values: number[]; spread: [number, number, number, number] };
const dynamics = new WeakMap<IParticleSystem, GivenDynamics>();

/** Call before the system's Material is bound: whether it gives any is part of the program. Its curves may change later. */
export function setParticleDynamics(system: IParticleSystem, source: ParticleDynamics): void {
  const given: GivenDynamics = { source, times: [], values: [], spread: [0, 0, 0, 0] };
  if ("parameters" in source) {
    // Key by key, all four at a time; those after a parameter's last key repeat it.
    for (let key = 0; key < PARTICLE_CURVE_MAX_KEYS; key += 1) {
      for (const { keys } of source.parameters) {
        const { t, value } = keys[Math.min(key, keys.length - 1)]!;
        given.times.push(t);
        given.values.push(value);
      }
    }
    source.parameters.forEach(({ spread }, index) => { given.spread[index] = spread; });
    if (system instanceof GPUParticleSystem && !dynamics.has(system)) drawNewSeeds(system);
  }
  dynamics.set(system, given);
}

/** Tells one system what its Material reads. */
type Provider = (reads: ParticleReads) => void;
const providers = new WeakMap<IParticleSystem, Provider>();

/** Has `system` draw with the values its Material reads. Call before the Material's effect is made for it. */
export function provideParticleValues(system: IParticleSystem, reads: ParticleReads): void {
  let provide = providers.get(system);
  if (!provide) {
    if (!reads.particle) return;
    registerPrograms();
    provide = system instanceof GPUParticleSystem ? gpuProvider(system) : cpuProvider(system);
    providers.set(system, provide);
  }
  provide(reads);
}

/** What a vertex program of ours reads beside Babylon's own. `define` runs in every draw. */
type Program = { name: string; used(): boolean; names(attributes: string[], uniforms: string[], samplers: string[]): void; define(defines: string[]): void };
/** Has the system draw with `program` while that is used. */
function drawWith(system: SystemInternals, program: Program): void {
  const native = system.vertexShaderName, fillNames = system.fillUniformsAttributesAndSamplerNames, fillDefines = system.fillDefines;
  Object.defineProperty(system, "vertexShaderName", { configurable: true, get: () => program.used() ? program.name : native });
  system.fillUniformsAttributesAndSamplerNames = function (uniforms, attributes, samplers) {
    fillNames.call(this, uniforms, attributes, samplers);
    if (program.used()) program.names(attributes, uniforms, samplers);
  };
  system.fillDefines = function (defines, blendMode, fillImageProcessing) {
    fillDefines.call(this, defines, blendMode, fillImageProcessing);
    if (program.used()) program.define(defines);
  };
}
const DEFINE_DYNAMIC = `#define ${PARTICLE_DYNAMIC_DEFINE}`;

const NO_READS: ParticleReads = { particle: false, dynamic: false };

function gpuProvider(system: GPUParticleSystem): Provider {
  const internals = system as unknown as GpuInternals, platform = internals._platform;
  let reads = NO_READS;
  const given = () => reads.dynamic ? dynamics.get(system) : undefined;
  // Babylon names a particle's direction for stretched billboards alone, and its seed for a random color.
  const nameState = (render: Attributes) => {
    const buffer = render.position!.getWrapperBuffer() as Buffer, stride = internals._attributesStrideSize;
    render.direction ??= buffer.createVertexBuffer("direction", GPU_DIRECTION_OFFSET, 3, stride, true);
    render[SEED] ??= buffer.createVertexBuffer(SEED, GPU_SEED_OFFSET, 4, stride, true);
  };
  const layOut = platform.createVertexBuffers;
  platform.createVertexBuffers = (updateBuffer, render) => {
    if (reads.particle) nameState(render);
    layOut.call(platform, updateBuffer, render);
  };
  drawWith(internals, {
    name: GPU_PROGRAM,
    used: () => reads.particle,
    names(attributes, uniforms, samplers) {
      if (!attributes.includes("direction")) attributes.push("direction");
      samplers.push("velocityGradientSampler", "dragGradientSampler");
      if (!given()) return;
      attributes.push(SEED);
      uniforms.push("hapticDynamicTimes", "hapticDynamicValues", "hapticDynamicSpread");
    },
    define(defines) {
      if (internals._velocityGradientsTexture) defines.push("#define HAPTIC_SPEED_OVER_LIFE");
      if (internals._dragGradientsTexture) defines.push("#define HAPTIC_DRAG");
      if (given()) defines.push(DEFINE_DYNAMIC);
    },
  });
  system.onBeforeDrawParticlesObservable.add((effect) => {
    if (!reads.particle || !effect) return;
    if (internals._velocityGradientsTexture) effect.setTexture("velocityGradientSampler", internals._velocityGradientsTexture);
    if (internals._dragGradientsTexture) effect.setTexture("dragGradientSampler", internals._dragGradientsTexture);
    const dynamic = given();
    if (!dynamic) return;
    effect.setArray4("hapticDynamicTimes", dynamic.times);
    effect.setArray4("hapticDynamicValues", dynamic.values);
    const { spread } = dynamic;
    effect.setFloat4("hapticDynamicSpread", spread[0], spread[1], spread[2], spread[3]);
  });
  return (next) => {
    reads = next;
    if (reads.particle) internals._renderVertexBuffers.forEach(nameState);
  };
}

/** A factor's value at `ratio` of a particle's life, as Babylon reads its gradient; null without one. */
function factorAt(gradients: readonly FactorGradient[] | null, ratio: number): number | null {
  if (!gradients?.length) return null;
  let index = 0;
  while (index < gradients.length && gradients[index]!.gradient < ratio) index += 1;
  const next = gradients[Math.min(index, gradients.length - 1)]!, last = gradients[index - 1];
  if (!last || last === next) return next.factor1;
  return last.factor1 + (next.factor1 - last.factor1) * (ratio - last.gradient) / (next.gradient - last.gradient);
}

/** What each Dynamic Parameter makes of a particle's one random number: a share of its range that looks nothing like the others'. */
const SHARES = [127.1, 1031.7, 2749.3, 7919.9] as const;
/**
 * A random number a Basic emitter's CPU particle keeps for its life. Alone in `metadata`, the field that stays with a
 * particle and is empty at each birth (`particleOwnValues`, whose Map only a graph's particles need), it costs no object.
 */
function particleRandom(particle: Particle): number {
  return (particle.metadata as number | null) ?? (particle.metadata = Math.random());
}

function cpuProvider(system: IParticleSystem): Provider {
  const internals = system as unknown as CpuInternals;
  let reads = NO_READS, stale = false;
  let data = new Float32Array(0), stride = 0, buffer: Buffer | null = null;
  const velocity = new Vector3();
  const given = () => reads.dynamic ? dynamics.get(system) : undefined;
  const write = (index: number, particle: Particle) => {
    const lived = particle.lifeTime > 0 ? Math.min(1, particle.age / particle.lifeTime) : 0, at = index * stride;
    if (system.isLocal) Vector3.TransformNormalToRef(particle.direction, internals._emitterWorldMatrix, velocity);
    else velocity.copyFrom(particle.direction);
    velocity.scaleInPlace((factorAt(system.getVelocityGradients(), lived) ?? 1) * (1 - (factorAt(system.getDragGradients(), lived) ?? 0)));
    data[at] = velocity.x;
    data[at + 1] = velocity.y;
    data[at + 2] = velocity.z;
    data[at + 3] = lived;
    const source = given()?.source;
    if (source && "of" in source) data.set(source.of(particle), at + 4);
    else if (source) {
      // Runs for every particle in every frame: a plain loop.
      for (let parameter = 0; parameter < 4; parameter += 1) {
        const { keys, spread } = source.parameters[parameter]!;
        data[at + 4 + parameter] = sampleScalarCurve(keys, lived) + (spread ? spread * (particleRandom(particle) * SHARES[parameter]! % 1) : 0);
      }
    }
    stale = true;
  };
  const upload = () => {
    if (stale && buffer) buffer.updateDirectly(data, 0, internals._particles.length);
    stale = false;
  };
  const release = () => {
    buffer?.dispose();
    buffer = null;
    delete internals._vertexBuffers[MOTION];
    delete internals._vertexBuffers[DYNAMIC];
  };
  const layOut = () => {
    release();
    if (!reads.particle) return;
    const corners = internals._useInstancing ? 1 : 4;
    stride = given() ? 8 : 4;
    data = new Float32Array(internals._capacity * corners * stride);
    buffer = new Buffer(internals._engine, data, true, corners * stride);
    internals._vertexBuffers[MOTION] = buffer.createVertexBuffer(MOTION, 0, 4, stride, internals._useInstancing);
    if (given()) internals._vertexBuffers[DYNAMIC] = buffer.createVertexBuffer(DYNAMIC, 4, 4, stride, internals._useInstancing);
    // Those alive already, which a paused system does not write again.
    internals._particles.forEach((particle, place) => { for (let corner = 0; corner < corners; corner += 1) write(place * corners + corner, particle); });
    upload();
  };
  const createVertexBuffers = internals._createVertexBuffers, append = internals._appendParticleVertex, animate = internals.animate;
  internals._createVertexBuffers = function () {
    createVertexBuffers.call(this);
    layOut();
  };
  internals._appendParticleVertex = function (index, particle, offsetX, offsetY) {
    append.call(this, index, particle, offsetX, offsetY);
    if (reads.particle) write(index, particle);
  };
  internals.animate = function (preWarm) {
    animate.call(this, preWarm);
    upload();
  };
  drawWith(internals, {
    name: CPU_PROGRAM,
    used: () => reads.particle,
    names(attributes) {
      attributes.push(MOTION);
      if (given()) attributes.push(DYNAMIC);
    },
    define(defines) { if (given()) defines.push(DEFINE_DYNAMIC); },
  });
  system.onDisposeObservable.addOnce(release);
  return (next) => {
    if (reads.particle === next.particle && reads.dynamic === next.dynamic) return;
    reads = next;
    layOut();
    // The one vertex array a CPU system records is laid out for one vertex program.
    if (!internals._vertexArrayObject) return;
    internals._engine.releaseVertexArrayObject(internals._vertexArrayObject);
    internals._vertexArrayObject = null;
  };
}

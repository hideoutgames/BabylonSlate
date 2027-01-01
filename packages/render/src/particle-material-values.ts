import { Buffer, type VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Engine } from "@babylonjs/core/Engines/engine";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3, type Matrix } from "@babylonjs/core/Maths/math.vector";
import type { FactorGradient } from "@babylonjs/core/Misc/gradients";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import { GPUParticleSystem } from "@babylonjs/core/Particles/gpuParticleSystem";
import type { Particle } from "@babylonjs/core/Particles/particle";
import { checkedShader } from "./checked-shader";

/**
 * The values of a particle that Material nodes read (Particle Position, Direction, Speed, Relative Time and Size). Babylon
 * 9.40 hands a Material's pixels the particle's color and UV alone, so a system whose Material reads more draws with a
 * vertex program of ours: Babylon's own, which also writes `PARTICLE_VALUE_VARYINGS`. On the GPU everything is in the
 * particle buffer already and only has to be read; a CPU system gets a second vertex buffer for what its own lacks.
 * A system whose Material reads none keeps Babylon's program and buffers.
 */
const CPU_PROGRAM = "hapticParticles", GPU_PROGRAM = "hapticGpuRenderParticles";
/** A CPU particle's velocity in the world and the share of its life that is over. */
const MOTION = "hapticParticleMotion";
/** Floats from the start of a GPU particle to its direction: position, age, size (3), life and seed (4) come first. */
const GPU_DIRECTION_OFFSET = 12;

const VARYINGS = "varying vec4 vHapticParticlePlace;varying vec3 vHapticParticleVelocity;varying vec2 vHapticParticleSize;\n";

/** `particles.vertex`, which also hands on what a Material may read. */
export function cpuParticleValuesShader(source: string): string {
  return checkedShader(source, "particle values on the CPU").replace("void main(void) {", `attribute vec4 ${MOTION};${VARYINGS}void main(void) {
vHapticParticlePlace=vec4(position,${MOTION}.w);vHapticParticleVelocity=${MOTION}.xyz;vHapticParticleSize=size;`).value;
}

/** `gpuRenderParticles.vertex`, likewise. It moves a particle as `gpuUpdateParticles.vertex` does. */
export function gpuParticleValuesShader(source: string): string {
  return checkedShader(source, "particle values on the GPU")
    .replace("#ifdef BILLBOARDSTRETCHED\nattribute vec3 direction;\n", "attribute vec3 direction;\n#ifdef BILLBOARDSTRETCHED\n")
    .replace("void main() {", `#ifdef HAPTIC_SPEED_OVER_LIFE
uniform sampler2D velocityGradientSampler;
#endif
#ifdef HAPTIC_DRAG
uniform sampler2D dragGradientSampler;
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
vHapticParticlePlace=vec4(particleBasePosition(),hapticLived);vHapticParticleVelocity=hapticVelocity;vHapticParticleSize=size.yz*size.x;`).value;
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
  _platform: { createVertexBuffers(updateBuffer: unknown, render: Attributes): void };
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

/** Switches the values of one system on or off. */
type Provider = (wanted: boolean) => void;
const providers = new WeakMap<IParticleSystem, Provider>();

/** Has `system` draw with or without the values its Material reads. Call before the Material's effect is made for it. */
export function provideParticleValues(system: IParticleSystem, wanted: boolean): void {
  let provide = providers.get(system);
  if (!provide) {
    if (!wanted) return;
    registerPrograms();
    provide = system instanceof GPUParticleSystem ? gpuProvider(system) : cpuProvider(system);
    providers.set(system, provide);
  }
  provide(wanted);
}

/** Has the system name `program`, and what it reads beside Babylon's own, while `wanted()`. */
function nameProgram(system: SystemInternals, wanted: () => boolean, program: string, attribute: string, samplers: readonly string[] = [], defines: () => string[] = () => []): void {
  const native = system.vertexShaderName, fillNames = system.fillUniformsAttributesAndSamplerNames, fillDefines = system.fillDefines;
  Object.defineProperty(system, "vertexShaderName", { configurable: true, get: () => wanted() ? program : native });
  system.fillUniformsAttributesAndSamplerNames = function (uniforms, attributes, names) {
    fillNames.call(this, uniforms, attributes, names);
    if (!wanted()) return;
    if (!attributes.includes(attribute)) attributes.push(attribute);
    names.push(...samplers);
  };
  system.fillDefines = function (list, blendMode, fillImageProcessing) {
    fillDefines.call(this, list, blendMode, fillImageProcessing);
    if (wanted()) list.push(...defines());
  };
}

function gpuProvider(system: GPUParticleSystem): Provider {
  const internals = system as unknown as GpuInternals, platform = internals._platform;
  let wanted = false;
  // Babylon names a particle's direction for stretched billboards alone.
  const nameDirection = (render: Attributes) => {
    render.direction ??= (render.position!.getWrapperBuffer() as Buffer).createVertexBuffer("direction", GPU_DIRECTION_OFFSET, 3, internals._attributesStrideSize, true);
  };
  const layOut = platform.createVertexBuffers;
  platform.createVertexBuffers = (updateBuffer, render) => {
    if (wanted) nameDirection(render);
    layOut.call(platform, updateBuffer, render);
  };
  nameProgram(internals, () => wanted, GPU_PROGRAM, "direction", ["velocityGradientSampler", "dragGradientSampler"], () => [
    ...(internals._velocityGradientsTexture ? ["#define HAPTIC_SPEED_OVER_LIFE"] : []), ...(internals._dragGradientsTexture ? ["#define HAPTIC_DRAG"] : []),
  ]);
  system.onBeforeDrawParticlesObservable.add((effect) => {
    if (!wanted || !effect) return;
    if (internals._velocityGradientsTexture) effect.setTexture("velocityGradientSampler", internals._velocityGradientsTexture);
    if (internals._dragGradientsTexture) effect.setTexture("dragGradientSampler", internals._dragGradientsTexture);
  });
  return (next) => {
    wanted = next;
    if (wanted) internals._renderVertexBuffers.forEach(nameDirection);
  };
}

/** A factor's value at `ratio` of a particle's life, as Babylon reads its gradient; 1 without one. */
function factorAt(gradients: readonly FactorGradient[] | null, ratio: number): number | null {
  if (!gradients?.length) return null;
  let index = 0;
  while (index < gradients.length && gradients[index]!.gradient < ratio) index += 1;
  const next = gradients[Math.min(index, gradients.length - 1)]!, last = gradients[index - 1];
  if (!last || last === next) return next.factor1;
  return last.factor1 + (next.factor1 - last.factor1) * (ratio - last.gradient) / (next.gradient - last.gradient);
}

function cpuProvider(system: IParticleSystem): Provider {
  const internals = system as unknown as CpuInternals;
  let wanted = false, stale = false;
  let data = new Float32Array(0), buffer: Buffer | null = null;
  const velocity = new Vector3();
  const write = (index: number, particle: Particle) => {
    const lived = particle.lifeTime > 0 ? Math.min(1, particle.age / particle.lifeTime) : 0;
    if (system.isLocal) Vector3.TransformNormalToRef(particle.direction, internals._emitterWorldMatrix, velocity);
    else velocity.copyFrom(particle.direction);
    velocity.scaleInPlace((factorAt(system.getVelocityGradients(), lived) ?? 1) * (1 - (factorAt(system.getDragGradients(), lived) ?? 0)));
    data.set([velocity.x, velocity.y, velocity.z, lived], index * 4);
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
  };
  const layOut = () => {
    release();
    const corners = internals._useInstancing ? 1 : 4;
    data = new Float32Array(internals._capacity * corners * 4);
    buffer = new Buffer(internals._engine, data, true, corners * 4);
    internals._vertexBuffers[MOTION] = buffer.createVertexBuffer(MOTION, 0, 4, 4, internals._useInstancing);
    // Those alive already, which a paused system does not write again.
    internals._particles.forEach((particle, place) => { for (let corner = 0; corner < corners; corner += 1) write(place * corners + corner, particle); });
    upload();
  };
  const createVertexBuffers = internals._createVertexBuffers, append = internals._appendParticleVertex, animate = internals.animate;
  internals._createVertexBuffers = function () {
    createVertexBuffers.call(this);
    if (wanted) layOut();
  };
  internals._appendParticleVertex = function (index, particle, offsetX, offsetY) {
    append.call(this, index, particle, offsetX, offsetY);
    if (wanted) write(index, particle);
  };
  internals.animate = function (preWarm) {
    animate.call(this, preWarm);
    upload();
  };
  nameProgram(internals, () => wanted, CPU_PROGRAM, MOTION);
  system.onDisposeObservable.addOnce(release);
  return (next) => {
    if (wanted === next) return;
    wanted = next;
    if (wanted) layOut();
    else release();
    // The one vertex array a CPU system records is laid out for one vertex program.
    if (!internals._vertexArrayObject) return;
    internals._engine.releaseVertexArrayObject(internals._vertexArrayObject);
    internals._vertexArrayObject = null;
  };
}

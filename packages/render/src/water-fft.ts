/**
 * The FFT ocean: every water body's waves, simulated on the GPU from its spectrum (`waterSpectrum`) for rendering.
 * Physics, queries and buoyancy read the same spectrum's large waves on the CPU (`WaterSpectrumField`), never this.
 *
 * Simulation (fragment shaders through EffectWrapper/EffectRenderer; no compute shaders):
 * - h0: the initial spectrum (`waterSpectrumInitial`), uploaded as an RGBA32F raw texture (`cascades · N` × N).
 * - Per dispatch: one time-evolution pass into an RGBA32F work atlas (`2 · cascades · N` × N), then log2 N horizontal
 *   and log2 N vertical Stockham butterfly stages, two to a pass (`hapticTwice`; the first alone where log2 N is odd),
 *   ping-ponging between two work atlases (every cascade in one draw). The last two vertical stages run in the output
 *   passes, one of each kind per cascade; then the outputs' mips. Nothing in the work atlases outlives a dispatch, so a
 *   Scene's simulations share one pair (`WaterFftWork`). ∂Dx/∂z shares its complex transform with Dz and is up to 100×
 *   larger, so it travels divided by `layout.shearScales[c]` and the surface pass multiplies it back: rounding in one
 *   half never swamps the other.
 *
 * Output: two 2D-array textures, N × N × cascades, RGBA16F (RGBA32F only where half-float targets are not renderable),
 * trilinear where filterable, REPEAT, mipmapped, in world units and world axes at Wave Scale 1:
 * - `WaterFftResult.texture`, what moves vertices: (Dx, H, Dz, 0), the Gerstner offset at horizontal scale λ = 1 and the
 *   height.
 * - `WaterFftResult.surface`, all a pixel needs of a cascade in one read: (T, sx, sz, |s|²). T is FFT-Ocean's
 *   turbulence: the surface's Jacobian determinant, which recovers slowly after a fold, so foam lingers behind breaking
 *   crests and fades. s is the slope of the displaced surface (∂H over the offset's stretch at the spectrum's λ), and its
 *   square, whose mips keep what averaging takes out of s: |s|² less the square of the mean is the slope variance a
 *   pixel no longer sees, which roughens the reflection instead.
 * - Texel (i, j) of cascade c holds the field at p = (i, j) · L_c / N (mod L_c, `patchSizes[c]`) in the cascade's turned
 *   frame p = R(−θ_c)·(X, Z), θ_c = `WATER_FFT_CASCADE_TURNS[c]`: sample at uv = p / L_c + 0.5 / N. The values are turned
 *   back already. Under a floating origin, add `fract(R(−θ_c)·origin / L_c)` from the CPU in float64 instead of passing
 *   absolute positions.
 * Consumer contract (built-in water and the Water Waves node follow it, `water-material.ts`):
 * - Multiply heights, offsets and slopes by the body's Wave Scale, |s|² by its square.
 * - Scale the offset also by λ (`WaterSpectrum.choppiness`) times the bank gain (`waterBankGain` with the body's
 *   `waterBankFadeLength`), as physics does.
 * - Call `waterFftForSurface` every frame the material samples the spectrum (its demand keeps the simulation running).
 *
 * Lifecycle: one simulation per Scene and spectrum, created only while visible water requests it (`requestWaterFft`,
 * from the water before-render observer) and a material sampled it (`waterFftForSurface`) since the last two observer
 * runs. `updateSceneWaterFft` dispatches it at most once per engine frame and only when the water clock moved, so
 * captures and paused frames never re-run it. A new spectrum is drawn in budgeted steps (`WATER_FFT_BUILD_TEXELS` per
 * run, never a whole build in one frame) and kept in a per-engine cache, so released, recycled or re-created
 * simulations upload it without redrawing. Memory is leased under the managed "water" category; effects retire through
 * `retireOwnedEffect`. Readiness never blocks: `ready` stays false (the material draws flat water) until the first
 * dispatch completes.
 */
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import { ThinTexture } from "@babylonjs/core/Materials/Textures/thinTexture";
import { EffectRenderer, EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { waterSpectrum, type WaterDefinition, type WaterShadingDetail, type WaterSpectrum } from "@haptic/core";
import { inActiveView } from "./active-view";
import { createEngineDrawingState, restoreEngineDrawingState, saveEngineDrawingState } from "./engine-drawing-state";
import {
  beginManagedRenderAllocation,
  releaseManagedRenderLeaseAfterDisposal,
  type ManagedRenderLease,
} from "./managed-render-resources";
import { retireOwnedEffect } from "./owned-effect-retirement";
import { sceneWaterQualityDeviceClamp } from "./render-settings";
import { registerEngineSharedTextures } from "./engine-shared-textures";
import { renderTargetAllocationBytes } from "./render-target-resource-cost";
import { enterDrawPass, leaveDrawPass } from "./draw-passes";
import {
  SHADING_SLOPE_CAP, WATER_FFT_BUILD_TEXELS, WATER_FFT_CASCADE_TURNS, waterFftCycle, waterFftStages, waterSpectrumBuild,
  waterSpectrumLayout, type WaterFftLayout, type WaterFftSpectrumBuild,
} from "./water-fft-spectrum";

/** One FFT ocean as a water material samples it. Stable per definition and simulation: never rebuilt per frame. */
export interface WaterFftResult {
  /** The displacement: a 2D array of one layer per cascade (see the module header for packing, sampling and the consumer contract). */
  readonly texture: BaseTexture;
  readonly cascades: number;
  /** World units of each cascade's periodic patch. */
  readonly patchSizes: number[];
  /** False until the first dispatch completed (and again after a context restore or a respectrum); draw flat until then. */
  readonly ready: boolean;
  /** Grid cells per side of every cascade. */
  readonly size: number;
  /** Per cascade one layer of what pixels shade by: turbulence, slope and its square (see the module header), mipmapped. */
  readonly surface: BaseTexture;
}

/** Observer runs a simulation may go unrequested before its memory is released (about two seconds at 60 fps). */
export const WATER_FFT_IDLE_RUNS = 120;
/**
 * Observer runs a simulation must go unrequested before another spectrum takes over its storage while a new one could
 * still be allocated: bodies viewed in turn keep their own simulations instead of trading one back and forth.
 */
const WATER_FFT_RECYCLE_RUNS = 60;
/**
 * Simulations per Scene. Further spectra take over the longest-idle simulation, or stay analytic while every
 * simulation is in view, so repeated wave edits never pile up storage.
 */
export const WATER_FFT_MAX_SIMULATIONS = 3;
/**
 * Extra observer runs a material's `waterFftForSurface` call keeps its band requested: a material samples after each
 * run, so one frame without a bind (a skipped draw) never stops the simulation.
 */
const DEMAND_RUNS = 1;
/**
 * Anisotropic filtering of the surface pixels read, by Water Shading Detail. Water is mostly seen at a slant, where a pixel
 * spans many times more water along the view than across it: without it the waves blur across too. What it still leaves
 * out goes into the slope variance, so a lower level is smoother, not calmer.
 */
const SURFACE_ANISOTROPY: Readonly<Record<WaterShadingDetail, number>> = { low: 1, medium: 2, high: 4, ultra: 8 };
/** Observer runs to wait before trying again after the managed ledger refused an allocation. */
const RETRY_RUNS = 120;
/** Completed unit spectra kept per engine (CPU memory; 3 MiB each at 256²×3, 0.5 MiB at 128²×2). */
const SPECTRUM_CACHE_BYTES = 12 * 1024 ** 2;

const VERTEX = "hapticWaterFft", EVOLVE = "hapticWaterFftEvolve", BUTTERFLY = "hapticWaterFftButterfly";
const DISPLACEMENT = "hapticWaterFftDisplacement", SURFACE = "hapticWaterFftSurface";
const OVERWRITTEN = new Color4(0, 0, 0, 0);
/**
 * Every pass draws over its whole bound target (a work atlas, or one layer of an output), so nothing it held is read: a
 * clear as the pass starts lets a tile-based GPU begin from a clear tile instead of loading the target from memory
 * (ANGLE's Metal backend turns it into the pass's load action).
 */
function overwrite(engine: AbstractEngine): void {
  engine.clear(OVERWRITTEN, true, false, false);
}
/** Grid texels a spectrum-water build step draws (whole rows; each mode evaluates the directional spectrum). */
ShaderStore.ShadersStore[`${VERTEX}VertexShader`] = "attribute vec2 position;\nvoid main(void) {\ngl_Position = vec4(position, 0.0, 1.0);\n}";
// Time evolution: h̃ = A·(h0(k)·e^{−iθ} + conj(h0(−k))·e^{iθ}), θ = 2π·fract(m·cycle); writes the packed field
// spectra (`waterFftEvolve`). fftParams = (N, cycle, A, 0). The mirrored texel of index x is (N − x) mod N.
// m reaches about 4200 at 256²×3, where a float32 m·cycle loses ~1e-3 rad and each packed pair's phase error leaks
// its large partner (∂Dx/∂z into Dz). With m = 64·mHigh + mLow, fract(m·c) = fract(mHigh·fract(64c) + mLow·c): 64c and
// its fract are exact, and both products stay below 130, so the phase is good to about 1e-4 rad.
ShaderStore.ShadersStore[`${EVOLVE}PixelShader`] = `precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D h0Texture;
uniform vec4 fftParams;
uniform vec4 fftPatch;
uniform vec4 fftShear;
vec2 hapticPack(vec2 a, vec2 b) { return vec2(a.x - b.y, a.y + b.x); }
void main(void) {
int size = int(fftParams.x);
ivec2 p = ivec2(gl_FragCoord.xy);
int segment = p.x / size;
int cascade = segment / 2;
int x = p.x - segment * size;
int y = p.y;
int mirrorX = x == 0 ? 0 : size - x;
int mirrorY = y == 0 ? 0 : size - y;
vec4 a = texelFetch(h0Texture, ivec2(cascade * size + x, y), 0);
vec4 b = texelFetch(h0Texture, ivec2(cascade * size + mirrorX, mirrorY), 0);
float mHigh = floor(a.z / 64.0);
float theta = 6.283185307179586 * fract(mHigh * fract(64.0 * fftParams.y) + (a.z - 64.0 * mHigh) * fftParams.y);
float c = cos(theta);
float s = sin(theta);
float bIm = -b.y;
vec2 h = fftParams.z * vec2(a.x * c + a.y * s + b.x * c - bIm * s, a.y * c - a.x * s + b.x * s + bIm * c);
float scale = cascade == 0 ? fftPatch.x : (cascade == 1 ? fftPatch.y : fftPatch.z);
float shear = cascade == 0 ? fftShear.x : (cascade == 1 ? fftShear.y : fftShear.z);
vec2 k = vec2(float(x < size / 2 ? x : x - size), float(y < size / 2 ? y : y - size)) * scale;
vec2 u = k / max(length(k), 1e-30);
vec2 ih = vec2(-h.y, h.x);
vec4 result;
if (segment - cascade * 2 == 0) {
result = vec4(hapticPack(ih * u.x, h), hapticPack(ih * u.y, -h * (k.x * u.y * shear)));
} else {
result = vec4(hapticPack(ih * k.x, ih * k.y), hapticPack(-h * (k.x * u.x), -h * (k.y * u.y)));
}
gl_FragColor = result;
}`;
/**
 * Radix-2 Stockham stages (`waterFftButterfly`) read from `fftInput` along one axis: `hapticOnce(q, s)` is what stage s
 * leaves at index q, `hapticTwice(q, s)` what stage s + 1 leaves there, from the four texels both stages come from.
 * fftTwiddle holds precomputed `(direction * cos, direction * sin, j, 0)` at `(q, stage)`, so no fragment runs trig or
 * integer division. fftStage = (stage, horizontal, both stages in one pass, N); `hapticTexel` is the caller's.
 */
const STAGES = `uniform sampler2D fftInput;
uniform sampler2D fftTwiddle;
uniform vec4 fftStage;
ivec2 hapticLine;
vec4 hapticTexel(int q) { return texelFetch(fftInput, fftStage.y > 0.5 ? ivec2(hapticLine.x + q, hapticLine.y) : ivec2(hapticLine.x, q), 0); }
vec4 hapticTurn(vec2 w, vec4 v) { return vec4(w.x * v.x - w.y * v.y, w.x * v.y + w.y * v.x, w.x * v.z - w.y * v.w, w.x * v.w + w.y * v.z); }
vec4 hapticOnce(int q, int stage) {
vec4 tw = texelFetch(fftTwiddle, ivec2(q, stage), 0);
int j = int(tw.z + 0.5);
return hapticTexel(j) + hapticTurn(tw.xy, hapticTexel(j + (int(fftStage.w) >> 1)));
}
vec4 hapticTwice(int q, int stage) {
vec4 tw = texelFetch(fftTwiddle, ivec2(q, stage + 1), 0);
int j = int(tw.z + 0.5);
return hapticOnce(j, stage) + hapticTurn(tw.xy, hapticOnce(j + (int(fftStage.w) >> 1), stage));
}`;
const PRECISION = "precision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp sampler2DArray;";
// One or two stages over the whole work atlas.
ShaderStore.ShadersStore[`${BUTTERFLY}PixelShader`] = `${PRECISION}
${STAGES}
void main(void) {
ivec2 p = ivec2(gl_FragCoord.xy);
int size = int(fftStage.w);
int stage = int(fftStage.x);
bool horizontal = fftStage.y > 0.5;
int q = horizontal ? (p.x & (size - 1)) : p.y;
hapticLine = horizontal ? ivec2(p.x - q, p.y) : p;
gl_FragColor = fftStage.z > 0.5 ? hapticTwice(q, stage) : hapticOnce(q, stage);
}`;
// The last two vertical stages of a cascade's offset and height, turned into world axes. outputTurn = (cos θ, sin θ,
// the cascade's first atlas column, its ∂Dx/∂z scale).
ShaderStore.ShadersStore[`${DISPLACEMENT}PixelShader`] = `${PRECISION}
${STAGES}
uniform vec4 outputTurn;
void main(void) {
ivec2 p = ivec2(gl_FragCoord.xy);
hapticLine = ivec2(p.x + int(outputTurn.z), p.y);
vec4 a = hapticTwice(p.y, int(fftStage.x));
gl_FragColor = vec4(outputTurn.x * a.x - outputTurn.y * a.z, a.y, outputTurn.y * a.x + outputTurn.x * a.z, 0.0);
}`;
// A cascade's surface as pixels read it, from the last two vertical stages of both its atlas segments. The turbulence
// (FFT-Ocean's): the Jacobian determinant J of the displaced surface at λ = surfaceParams.x, and T = min(J, T_prev +
// r·0.5 / max(J, 0.5)): T follows J down instantly where the surface folds and recovers over about one of the cascade's
// wave periods (r: twice the clock step over the period), so foam (low T) trails each breaking crest for about a wave and
// fades. The slope: ∂H through the inverse of (I + λ·∂D), floored where the surface folds and capped (`SHADING_SLOPE_CAP`).
// surfaceParams = (λ, r, reset, layer).
ShaderStore.ShadersStore[`${SURFACE}PixelShader`] = `${PRECISION}
${STAGES}
uniform vec4 outputTurn;
uniform vec4 surfaceParams;
uniform sampler2DArray surfacePrevious;
void main(void) {
ivec2 p = ivec2(gl_FragCoord.xy);
int stage = int(fftStage.x);
hapticLine = ivec2(p.x + int(outputTurn.z), p.y);
vec4 a = hapticTwice(p.y, stage);
hapticLine.x += int(fftStage.w);
vec4 b = hapticTwice(p.y, stage);
vec3 stretch = surfaceParams.x * vec3(b.z, a.w * outputTurn.w, b.w) + vec3(1.0, 0.0, 1.0);
float jacobian = stretch.x * stretch.z - stretch.y * stretch.y;
float previous = texelFetch(surfacePrevious, ivec3(p, int(surfaceParams.w)), 0).r;
float turbulence = surfaceParams.z > 0.5 ? jacobian : min(jacobian, previous + surfaceParams.y * 0.5 / max(jacobian, 0.5));
vec2 slope = vec2(stretch.z * b.x - stretch.y * b.y, stretch.x * b.y - stretch.y * b.x) / max(jacobian, 0.35);
slope /= max(1.0, length(slope) / ${SHADING_SLOPE_CAP.toFixed(6)});
gl_FragColor = vec4(turbulence, outputTurn.x * slope.x - outputTurn.y * slope.y, outputTurn.y * slope.x + outputTurn.x * slope.y, dot(slope, slope));
}`;

/** Builds every mip level of every layer of a 2D-array render target. */
function generateArrayMipmaps(engine: AbstractEngine, texture: InternalTexture): void {
  // A NullEngine (tests, headless tools) has no context to build mips in.
  if ((engine as unknown as { _gl?: unknown })._gl) engine.generateMipmaps(texture);
}

/** Shared, reused save slot: dispatches never nest and run synchronously. */
const drawingState = createEngineDrawingState();

const RGBA = Constants.TEXTUREFORMAT_RGBA;

/** Completed unit spectra by `spectrumKey`, least recently used first; immutable once stored. */
const spectrumCaches = new WeakMap<AbstractEngine, Map<string, Float32Array>>();

/** Precomputed RGBA32F Stockham twiddle lookup `(dir * cos, dir * sin, j, 0)` of dimensions `size × log2(size)`. */
export function buildWaterFftTwiddleData(size: number): Float32Array {
  const stages = waterFftStages(size);
  const data = new Float32Array(size * stages * 4);
  for (let stage = 0; stage < stages; stage++) {
    const span = 1 << stage;
    const period = span * 2;
    const rowOffset = stage * size * 4;
    for (let i = 0; i < size; i++) {
      const block = Math.floor(i / period);
      const pos = i - block * period;
      const upper = pos >= span;
      const k = upper ? pos - span : pos;
      const j = block * span + k;
      const angle = (Math.PI * k) / span;
      const dir = upper ? -1 : 1;
      const at = rowOffset + i * 4;
      data[at] = dir * Math.cos(angle);
      data[at + 1] = dir * Math.sin(angle);
      data[at + 2] = j;
      data[at + 3] = 0;
    }
  }
  return data;
}

const twiddleTextures = new WeakMap<AbstractEngine, Map<number, { raw: InternalTexture; wrapper: ThinTexture }>>();

/** Shared per-engine immutable Stockham twiddle lookup texture for FFT `size` (6–32 KiB, disposed with the engine). */
export function waterFftTwiddleTexture(engine: AbstractEngine, size: number): ThinTexture {
  let bySize = twiddleTextures.get(engine);
  if (!bySize) {
    bySize = new Map();
    twiddleTextures.set(engine, bySize);
    registerEngineSharedTextures(engine, () => [...twiddleTextures.get(engine)?.values() ?? []].map((entry) => entry.wrapper));
    engine.onDisposeObservable.addOnce(() => {
      const cached = twiddleTextures.get(engine);
      if (!cached) return;
      for (const entry of cached.values()) entry.wrapper.dispose();
      cached.clear();
      twiddleTextures.delete(engine);
    });
  }
  let entry = bySize.get(size);
  if (!entry) {
    const stages = waterFftStages(size);
    const data = buildWaterFftTwiddleData(size);
    const raw = engine.createRawTexture(
      data,
      size,
      stages,
      RGBA,
      false,
      false,
      Constants.TEXTURE_NEAREST_SAMPLINGMODE,
      null,
      Constants.TEXTURETYPE_FLOAT,
    );
    entry = { raw, wrapper: new ThinTexture(raw) };
    bySize.set(size, entry);
  }
  return entry.wrapper;
}

function cachedSpectrum(engine: AbstractEngine, key: string): Float32Array | undefined {
  return spectrumCaches.get(engine)?.get(key);
}

/** Stores (or marks as most recently used) a completed spectrum, evicting the least recently used past the budget. */
function keepSpectrum(engine: AbstractEngine, key: string, data: Float32Array): void {
  let cache = spectrumCaches.get(engine);
  if (!cache) spectrumCaches.set(engine, cache = new Map());
  cache.delete(key);
  cache.set(key, data);
  let bytes = 0;
  for (const value of cache.values()) bytes += value.byteLength;
  for (const [oldest, value] of cache) {
    if (bytes <= SPECTRUM_CACHE_BYTES || oldest === key) break;
    cache.delete(oldest);
    bytes -= value.byteLength;
  }
}

/**
 * The two RGBA32F work atlases (`2 · cascades · N` × N) every simulation of one size in a Scene dispatches through: a
 * dispatch writes the first in full (the evolve pass) before it reads either, and dispatches run one at a time, so
 * nothing in the pair outlives a dispatch. Leased once, released with the last simulation using it.
 */
class WaterFftWork {
  readonly engine: AbstractEngine;
  readonly size: number;
  readonly cascades: number;
  readonly targets: [RenderTargetWrapper, RenderTargetWrapper];
  readonly textures: [ThinTexture, ThinTexture];
  private readonly lease: ManagedRenderLease;
  private users = 0;
  disposed = false;

  private constructor(
    engine: AbstractEngine, size: number, cascades: number, targets: [RenderTargetWrapper, RenderTargetWrapper],
    lease: ManagedRenderLease,
  ) {
    this.engine = engine; this.size = size; this.cascades = cascades; this.lease = lease;
    this.targets = targets;
    this.textures = [new ThinTexture(targets[0].texture), new ThinTexture(targets[1].texture)];
  }

  /** Allocates the pair under its own lease; null when the ledger refuses or allocation fails. */
  static create(engine: AbstractEngine, size: number, cascades: number): WaterFftWork | null {
    const bytes = renderTargetAllocationBytes({ width: 2 * cascades * size, height: size, format: RGBA, type: Constants.TEXTURETYPE_FLOAT });
    const lease = beginManagedRenderAllocation(engine, 2 * bytes);
    if (!lease) return null;
    const owned: RenderTargetWrapper[] = [];
    try {
      const work = (label: string) => {
        const target = engine.createRenderTargetTexture({ width: 2 * cascades * size, height: size }, {
          type: Constants.TEXTURETYPE_FLOAT, format: RGBA, samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE,
          generateMipMaps: false, generateDepthBuffer: false, generateStencilBuffer: false, label,
        });
        owned.push(target);
        return target;
      };
      const targets: [RenderTargetWrapper, RenderTargetWrapper] = [work("Water FFT work A"), work("Water FFT work B")];
      lease.commit(targets.map((target) => ({ handle: target.texture!, bytes, category: "water" as const })));
      return new WaterFftWork(engine, size, cascades, targets, lease);
    } catch {
      for (const target of owned) target.dispose();
      void releaseManagedRenderLeaseAfterDisposal(engine, lease);
      return null;
    }
  }

  acquire(): this {
    this.users++;
    return this;
  }

  /** Drops one simulation's use; the last frees the pair, then its lease. */
  release(): void {
    if (this.disposed || --this.users > 0) return;
    this.disposed = true;
    for (const target of this.targets) target.dispose();
    void releaseManagedRenderLeaseAfterDisposal(this.engine, this.lease);
  }
}

class WaterFftSimulation {
  readonly texture: BaseTexture;
  /** Run of the last request; `updateSceneWaterFft` dispatches only simulations requested in its run. */
  requestedRun = -1;
  time = Number.NaN;
  frame = -1;
  ready = false;
  disposed = false;
  dispatches = 0;
  private readonly h0Texture: ThinTexture;
  private readonly twiddleTexture: ThinTexture;
  private readonly renderer: EffectRenderer;
  private readonly evolve: EffectWrapper;
  private readonly butterfly: EffectWrapper;
  private readonly displace: EffectWrapper;
  /** The surface pass, its two ping-pong targets (its turbulence reads the last one's) and their textures. */
  private readonly shade: EffectWrapper;
  private readonly surfaceTargets: [RenderTargetWrapper, RenderTargetWrapper];
  private readonly surfaceTextures: [BaseTexture, BaseTexture];
  /** The surface target the last dispatch wrote. */
  private surfaceCurrent = 0;
  private readonly restored: Observer<AbstractEngine>;
  readonly engine: AbstractEngine;
  layout: WaterFftLayout;
  private readonly h0: InternalTexture;
  /** The Scene's shared work pair of this size (`WaterFftWork`), held until this simulation is disposed. */
  private readonly work: WaterFftWork;
  private readonly output: RenderTargetWrapper;
  private readonly lease: ManagedRenderLease;

  private constructor(
    engine: AbstractEngine, layout: WaterFftLayout, h0: InternalTexture,
    work: WaterFftWork, output: RenderTargetWrapper, lease: ManagedRenderLease,
    surface: [RenderTargetWrapper, RenderTargetWrapper],
  ) {
    this.engine = engine; this.layout = layout; this.h0 = h0;
    this.work = work; this.output = output; this.lease = lease;
    // The wrappers hold their own references, so the material's textures and the render targets release independently.
    const wrap = (target: RenderTargetWrapper, name: string) => {
      target.texture!.incrementReferences();
      const texture = new BaseTexture(engine, target.texture!);
      texture.name = name;
      texture.wrapU = texture.wrapV = Constants.TEXTURE_WRAP_ADDRESSMODE;
      // The vertex stage names its level; Babylon's default would only cost.
      texture.anisotropicFilteringLevel = 1;
      return texture;
    };
    this.texture = wrap(output, "Water FFT Displacement");
    this.surfaceTargets = surface;
    this.surfaceTextures = [wrap(surface[0], "Water FFT Surface A"), wrap(surface[1], "Water FFT Surface B")];
    this.h0Texture = new ThinTexture(h0);
    this.twiddleTexture = waterFftTwiddleTexture(engine, layout.size);
    this.renderer = new EffectRenderer(engine);
    this.evolve = new EffectWrapper({
      engine, name: EVOLVE, vertexShader: VERTEX, fragmentShader: EVOLVE, useShaderStore: true, shaderLanguage: 0,
      uniformNames: ["fftParams", "fftPatch", "fftShear"], samplerNames: ["h0Texture"],
    });
    this.butterfly = new EffectWrapper({
      engine, name: BUTTERFLY, vertexShader: VERTEX, fragmentShader: BUTTERFLY, useShaderStore: true, shaderLanguage: 0,
      uniformNames: ["fftStage"], samplerNames: ["fftInput", "fftTwiddle"],
    });
    this.displace = new EffectWrapper({
      engine, name: DISPLACEMENT, vertexShader: VERTEX, fragmentShader: DISPLACEMENT, useShaderStore: true, shaderLanguage: 0,
      uniformNames: ["fftStage", "outputTurn"], samplerNames: ["fftInput", "fftTwiddle"],
    });
    this.shade = new EffectWrapper({
      engine, name: SURFACE, vertexShader: VERTEX, fragmentShader: SURFACE, useShaderStore: true, shaderLanguage: 0,
      uniformNames: ["fftStage", "outputTurn", "surfaceParams"], samplerNames: ["fftInput", "fftTwiddle", "surfacePrevious"],
    });
    // Restored contexts rebuild every target empty (h0 re-uploads from its retained data): dispatch again first.
    this.restored = engine.onContextRestoredObservable.add(() => { this.ready = false; this.time = Number.NaN; });
  }

  get key(): string { return this.layout.key; }
  /** Filters the surface at `level` (`SURFACE_ANISOTROPY`) from the next draw that binds it. */
  filterSurface(level: number): void {
    for (const texture of this.surfaceTextures) texture.anisotropicFilteringLevel = Math.min(level, this.engine.getCaps().maxAnisotropy ?? 1);
  }
  /** The surface as of the last dispatch. */
  get surface(): BaseTexture { return this.surfaceTextures[this.surfaceCurrent]!; }
  get size(): number { return this.layout.size; }
  get cascades(): number { return this.layout.cascades; }

  /**
   * Reserves its own footprint in the managed ledger (the shared `work` pair has its own lease), then allocates and
   * uploads the completed unit spectrum; null when the ledger refuses or allocation fails. Takes one use of `work`,
   * which it drops when it fails or is disposed. No CPU spectrum work.
   */
  static create(engine: AbstractEngine, layout: WaterFftLayout, spectrum: Float32Array, work: WaterFftWork): WaterFftSimulation | null {
    const { size, cascades } = layout, caps = engine.getCaps();
    work.acquire();
    // Half-float output where renderable; float output keeps the ocean where only float targets render.
    const outputType = caps.textureHalfFloatRender ? Constants.TEXTURETYPE_HALF_FLOAT : Constants.TEXTURETYPE_FLOAT;
    // Water samples its surface through mips (trilinear), so far water filters instead of aliasing; a coarse mesh its offsets.
    const mips = caps.textureHalfFloatRender || caps.textureFloatLinearFiltering;
    const outputSampling = mips ? Constants.TEXTURE_TRILINEAR_SAMPLINGMODE : Constants.TEXTURE_NEAREST_SAMPLINGMODE;
    const mipFactor = mips ? 4 / 3 : 1;
    const h0Bytes = renderTargetAllocationBytes({ width: cascades * size, height: size, format: RGBA, type: Constants.TEXTURETYPE_FLOAT });
    const outputBytes = Math.ceil(renderTargetAllocationBytes({ width: size, height: size, layers: cascades, format: RGBA, type: outputType }) * mipFactor);
    const lease = beginManagedRenderAllocation(engine, h0Bytes + 3 * outputBytes);
    if (!lease) {
      work.release();
      return null;
    }
    const owned: { dispose(): void }[] = [];
    try {
      const h0 = engine.createRawTexture(spectrum, cascades * size, size, RGBA, false, false, Constants.TEXTURE_NEAREST_SAMPLINGMODE, null, Constants.TEXTURETYPE_FLOAT);
      owned.push(h0);
      const target = (label: string) => {
        const created = engine.createRenderTargetTexture({ width: size, height: size, layers: cascades }, {
          type: outputType, format: RGBA, samplingMode: outputSampling,
          generateMipMaps: mips, generateDepthBuffer: false, generateStencilBuffer: false, label,
        });
        owned.push(created);
        return created;
      };
      const output = target("Water FFT displacement");
      const surface: [RenderTargetWrapper, RenderTargetWrapper] = [target("Water FFT surface A"), target("Water FFT surface B")];
      lease.commit([
        { handle: h0, bytes: h0Bytes, category: "water" },
        ...[output, ...surface].map(({ texture }) => ({ handle: texture!, bytes: outputBytes, category: "water" as const })),
      ]);
      return new WaterFftSimulation(engine, layout, h0, work, output, lease, surface);
    } catch {
      // A device that cannot allocate keeps analytic-only water, like a ledger refusal.
      for (const resource of owned) resource.dispose();
      void releaseManagedRenderLeaseAfterDisposal(engine, lease);
      work.release();
      return null;
    }
  }

  /** Same unit spectrum, other Wave Height, Wave Length or Wave Speed: new uniforms only (no upload, no CPU work). */
  retarget(layout: WaterFftLayout): void {
    this.layout = layout;
    this.ready = false; this.time = Number.NaN;
  }

  /** Reuses this simulation's storage for another completed unit spectrum of the same size: one h0 upload. */
  respectrum(layout: WaterFftLayout, spectrum: Float32Array): void {
    this.engine.updateRawTexture(this.h0, spectrum, RGBA, false, null, Constants.TEXTURETYPE_FLOAT, false);
    this.retarget(layout);
  }

  /** Runs every pass for `time`; false (and nothing drawn) while an effect still compiles. */
  dispatch(time: number, frame: number): boolean {
    if (![this.evolve, this.butterfly, this.displace, this.shade].every((effect) => effect.isReady())) return false;
    const engine = this.engine, renderer = this.renderer, { size, cascades, patchSizes, shearScales, amplitude, timeScale, period } = this.layout;
    const stages = waterFftStages(size);
    saveEngineDrawingState(engine, drawingState);
    try {
      engine.setAlphaMode(Constants.ALPHA_DISABLE);
      engine.setColorWrite(true);
      const work = this.work.targets;
      this.begin(work[0], 0, this.evolve);
      const evolve = this.evolve.effect;
      evolve.setTexture("h0Texture", this.h0Texture);
      evolve.setFloat4("fftParams", size, waterFftCycle(time, timeScale, period), amplitude, 0);
      evolve.setFloat4("fftPatch", 2 * Math.PI / patchSizes[0]!, 2 * Math.PI / (patchSizes[1] ?? 1), 2 * Math.PI / (patchSizes[2] ?? 1), 0);
      evolve.setFloat4("fftShear", 1 / shearScales[0]!, 1 / (shearScales[1] ?? 1), 1 / (shearScales[2] ?? 1), 0);
      renderer.draw();
      engine.unBindFramebuffer(work[0], true);
      let source = this.stages(0, stages, true);
      source = this.stages(source, stages - 2, false);
      for (let cascade = 0; cascade < cascades; cascade++) this.drawOutput(source, cascade, this.output, this.displace, stages - 2);
      this.runSurface(source, time, stages - 2);
    } finally {
      restoreEngineDrawingState(engine, drawingState);
    }
    this.time = time; this.frame = frame; this.ready = true; this.dispatches++;
    return true;
  }

  /** Binds `target`'s `layer`, starts it clear (`overwrite`) and applies `effect`. */
  private begin(target: RenderTargetWrapper, layer: number, effect: EffectWrapper): void {
    this.engine.bindFramebuffer(target, 0, undefined, undefined, true, 0, layer);
    overwrite(this.engine);
    this.renderer.applyEffectWrapper(effect);
  }

  /**
   * The first `count` butterfly stages of one direction over the whole atlas from work texture `source`, two to a pass
   * (the first alone where `count` is odd); returns the work texture that holds the result.
   */
  private stages(source: number, count: number, horizontal: boolean): number {
    const work = this.work.targets;
    for (let stage = 0; stage < count; source ^= 1) {
      const both = (count - stage) % 2 === 0;
      this.begin(work[source ^ 1]!, 0, this.butterfly);
      this.bindStages(this.butterfly, source, stage, horizontal, both);
      this.renderer.draw();
      this.engine.unBindFramebuffer(work[source ^ 1]!, true);
      stage += both ? 2 : 1;
    }
    return source;
  }

  private bindStages(wrapper: EffectWrapper, source: number, stage: number, horizontal: boolean, both: boolean): void {
    const effect = wrapper.effect;
    effect.setTexture("fftInput", this.work.textures[source]!);
    effect.setTexture("fftTwiddle", this.twiddleTexture);
    effect.setFloat4("fftStage", stage, horizontal ? 1 : 0, both ? 1 : 0, this.layout.size);
  }

  /** One output layer of `cascade`: the last two vertical stages (from `stage`) and what `wrapper` makes of them. */
  private drawOutput(source: number, cascade: number, target: RenderTargetWrapper, wrapper: EffectWrapper, stage: number, bind?: () => void): void {
    this.begin(target, cascade, wrapper);
    this.bindStages(wrapper, source, stage, false, true);
    const turn = WATER_FFT_CASCADE_TURNS[cascade]!;
    wrapper.effect.setFloat4("outputTurn", Math.cos(turn), Math.sin(turn), 2 * cascade * this.layout.size, this.layout.shearScales[cascade]!);
    bind?.();
    this.renderer.draw();
    this.engine.unBindFramebuffer(target, true);
  }

  /**
   * The surface of every cascade into the other surface target (its turbulence reads the last one back), then both
   * outputs' mips. The clock step (at most half a second) over each cascade's foam period sets how far its foam recovers;
   * the first dispatch after a (re)start resets it to the surface's own Jacobian.
   */
  private runSurface(source: number, time: number, stage: number): void {
    const engine = this.engine, targets = this.surfaceTargets, textures = this.surfaceTextures, effect = this.shade.effect;
    const step = Number.isFinite(this.time) ? Math.min(Math.max(time - this.time, 0), 0.5) : 0, reset = this.ready ? 0 : 1;
    const next = this.surfaceCurrent ^ 1;
    for (let cascade = 0; cascade < this.layout.cascades; cascade++) {
      this.drawOutput(source, cascade, targets[next]!, this.shade, stage, () => {
        effect.setTexture("surfacePrevious", textures[this.surfaceCurrent]!);
        const recovery = 2 * step * this.layout.timeScale / Math.max(this.foamPeriods[cascade] ?? 1, 0.05);
        effect.setFloat4("surfaceParams", this.lambda, recovery, reset, cascade);
      });
    }
    this.surfaceCurrent = next;
    generateArrayMipmaps(engine, this.output.texture!);
    generateArrayMipmaps(engine, targets[next]!.texture!);
  }

  /** Horizontal scale λ the surface's Jacobian and slopes are taken at (the asset's choppiness, at Wave Scale 1). */
  lambda = 1;
  /** Per cascade, seconds (at Wave Speed 1) over which its foam recovers (the spectrum's `foamPeriods`). */
  foamPeriods: readonly number[] = [];

  /** Releases GPU storage, then the ledger lease. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true; this.ready = false;
    const engine = this.engine;
    engine.onContextRestoredObservable.remove(this.restored);
    this.texture.dispose();
    this.output.dispose();
    this.surfaceTextures.forEach((texture) => texture.dispose());
    this.surfaceTargets.forEach((target) => target.dispose());
    this.h0.dispose();
    this.renderer.dispose();
    for (const effect of [this.evolve, this.butterfly, this.displace, this.shade]) retireOwnedEffect(effect.effect, () => effect.dispose());
    void releaseManagedRenderLeaseAfterDisposal(engine, this.lease);
    this.work.release();
  }
}

type DefinitionEntry = {
  /** The definition's spectrum as of the last request (`waterSpectrum`, interned: a wave edit changes it). */
  spectrum: WaterSpectrum | null;
  size: number;
  cascades: number;
  /** Layout of `spectrum` at the Water quality's size and cascades; built once per change, never per frame. */
  layout: WaterFftLayout | null;
  sim: WaterFftSimulation | null;
  view: WaterFftResult | null;
  /** Run in which this entry last queued for a simulation. */
  pendingRun: number;
  /** `SceneFft.run` at the last `waterFftForSurface` call: a material samples this spectrum. */
  demandRun: number;
};

type SceneFft = {
  /** Observer run counter: requests mark the current run, `updateSceneWaterFft` processes it and advances. */
  run: number;
  sims: WaterFftSimulation[];
  /** The work pair the simulations share: all are of the Water quality's size (others retire before any is created). */
  work: WaterFftWork | null;
  byKey: Map<string, WaterFftSimulation>;
  definitions: WeakMap<WaterDefinition, DefinitionEntry>;
  /** Entries without a simulation this run; resolved after every request is in, so recycling never steals a live one. */
  pending: DefinitionEntry[];
  deniedUntil: number;
  /** The spectrum being drawn, and the last run a pending entry wanted it. */
  build: WaterFftSpectrumBuild | null;
  buildWanted: number;
  /** First entry this run whose spectrum is neither cached nor being drawn. */
  nextBuild: DefinitionEntry | null;
  created: number;
  retargeted: number;
  respectrummed: number;
  retired: number;
  denied: number;
  built: number;
};

const scenes = new WeakMap<Scene, SceneFft>();

function sceneFft(scene: Scene): SceneFft {
  return scenes.get(scene) ?? keepSceneFft(scene);
}

/** Apart from `sceneFft`, which every water draw asks: what a closure here captures is allocated at every call. */
function keepSceneFft(scene: Scene): SceneFft {
  const owned: SceneFft = {
    run: 0, sims: [], work: null, byKey: new Map(), definitions: new WeakMap(), pending: [], deniedUntil: 0,
    build: null, buildWanted: -1, nextBuild: null,
    created: 0, retargeted: 0, respectrummed: 0, retired: 0, denied: 0, built: 0,
  };
  scenes.set(scene, owned);
  scene.onDisposeObservable.addOnce(() => {
    retireAll(owned);
    owned.build = null;
    scenes.delete(scene);
  });
  return owned;
}

function retire(state: SceneFft, index: number): void {
  const sim = state.sims[index]!;
  state.sims.splice(index, 1);
  if (state.byKey.get(sim.key) === sim) state.byKey.delete(sim.key);
  sim.dispose();
  state.retired++;
}

function retireAll(state: SceneFft): void {
  for (let i = state.sims.length - 1; i >= 0; i--) retire(state, i);
}

function bind(entry: DefinitionEntry, sim: WaterFftSimulation | null): void {
  entry.sim = sim;
  const key = entry.layout?.key;
  entry.view = sim && {
    texture: sim.texture, cascades: sim.cascades, patchSizes: entry.layout!.patchSizes, size: sim.size,
    get surface() { return sim.surface; },
    get ready() { return sim.ready && !sim.disposed && sim.key === key && entry.layout?.key === key; },
  };
}

/**
 * Called by the water before-render observer for each enabled surface a spectrum displaces (built-in water, and Custom
 * Material water with a Water Waves node). Notes that `definition` needs its spectrum this run when a material sampled it
 * (`waterFftForSurface`) since the last two runs and the surface is visible (`active`, when the caller already knows;
 * otherwise visible and inside an active camera's frustum). Allocation-free once the definition and its waves have been
 * seen; never creates GPU resources itself.
 */
export function requestWaterFft(scene: Scene, mesh: AbstractMesh, definition: WaterDefinition, active?: boolean): void {
  const state = scenes.get(scene), entry = state?.definitions.get(definition);
  if (!state || !entry || state.run - entry.demandRun > DEMAND_RUNS) return;
  if (!(active ?? (mesh.isVisible && mesh.visibility > 0 && inActiveView(scene, mesh)))) return;
  const clamp = sceneWaterQualityDeviceClamp(scene);
  if (!clamp.spectrum) return;
  const quality = clamp.quality, spectrum = waterSpectrum(definition);
  if (entry.spectrum !== spectrum || entry.size !== quality.fftSize || entry.cascades !== quality.fftCascades) {
    entry.spectrum = spectrum; entry.size = quality.fftSize; entry.cascades = quality.fftCascades;
    entry.layout = waterSpectrumLayout(spectrum, entry.size, entry.cascades);
    bind(entry, state.byKey.get(entry.layout.key) ?? null);
  } else if (entry.sim && (entry.sim.disposed || entry.sim.key !== entry.layout!.key)) {
    bind(entry, state.byKey.get(entry.layout!.key) ?? null);
  }
  if (entry.sim) {
    entry.sim.requestedRun = state.run;
    entry.sim.lambda = spectrum.choppiness;
    entry.sim.foamPeriods = spectrum.foamPeriods;
  }
  else if (entry.pendingRun !== state.run) {
    entry.pendingRun = state.run;
    state.pending.push(entry);
  }
}

/** The longest-idle simulation of `layout`'s size unrequested for at least `idleRuns` runs, or null. */
function idleSimulation(state: SceneFft, layout: WaterFftLayout, run: number, idleRuns: number, spectrumKey?: string): WaterFftSimulation | null {
  let idle: WaterFftSimulation | null = null;
  for (const sim of state.sims) {
    if (run - sim.requestedRun < idleRuns || sim.size !== layout.size || sim.cascades !== layout.cascades) continue;
    if (spectrumKey !== undefined && sim.layout.spectrumKey !== spectrumKey) continue;
    if (!idle || sim.requestedRun < idle.requestedRun) idle = sim;
  }
  return idle;
}

/** The Scene's work pair for `layout`'s size, allocated when it has none of that size; null when the ledger refuses it. */
function sharedWork(state: SceneFft, engine: AbstractEngine, layout: WaterFftLayout): WaterFftWork | null {
  const current = state.work;
  if (current && !current.disposed && current.size === layout.size && current.cascades === layout.cascades) return current;
  // A simulation creating it takes its first use; one refused after it releases it at once.
  return state.work = WaterFftWork.create(engine, layout.size, layout.cascades);
}

/** Moves `sim` to `layout`'s key in the shared-simulation index. */
function rekey(state: SceneFft, sim: WaterFftSimulation, layout: WaterFftLayout): void {
  if (state.byKey.get(sim.key) === sim) state.byKey.delete(sim.key);
  state.byKey.set(layout.key, sim);
}

/**
 * Gives a requesting definition a simulation, cheapest first: an existing one of the same key; an idle one with the
 * same unit spectrum (new uniforms only); otherwise, once the unit spectrum is cached (else it is queued for drawing),
 * a simulation idle for `WATER_FFT_RECYCLE_RUNS`, a new lease (below `WATER_FFT_MAX_SIMULATIONS` and not refused), or
 * finally the longest-idle simulation (one h0 upload each). Allocation-free while it cannot be served.
 */
function resolve(scene: Scene, state: SceneFft, entry: DefinitionEntry, run: number): void {
  const layout = entry.layout!;
  const existing = state.byKey.get(layout.key);
  if (existing) {
    bind(entry, existing);
    existing.requestedRun = run;
    return;
  }
  let sim = idleSimulation(state, layout, run, 1, layout.spectrumKey);
  if (sim) {
    rekey(state, sim, layout);
    sim.retarget(layout);
    state.retargeted++;
  } else {
    const engine = scene.getEngine(), spectrum = cachedSpectrum(engine, layout.spectrumKey);
    if (!spectrum) {
      if (state.build?.key === layout.spectrumKey) state.buildWanted = run;
      else state.nextBuild ??= entry;
      return;
    }
    let reuse = idleSimulation(state, layout, run, WATER_FFT_RECYCLE_RUNS);
    if (!reuse && state.sims.length < WATER_FFT_MAX_SIMULATIONS && run >= state.deniedUntil) {
      const work = sharedWork(state, engine, layout);
      sim = work && WaterFftSimulation.create(engine, layout, spectrum, work);
      if (sim) {
        state.sims.push(sim);
        state.byKey.set(layout.key, sim);
        state.created++;
      } else {
        state.deniedUntil = run + RETRY_RUNS;
        state.denied++;
      }
    }
    if (!sim) {
      // Long idle, or (at the cap or refused) the longest-idle simulation of this size: one h0 upload.
      reuse ??= idleSimulation(state, layout, run, 1);
      if (!reuse) return;
      rekey(state, reuse, layout);
      reuse.respectrum(layout, spectrum);
      state.respectrummed++;
      sim = reuse;
    }
    keepSpectrum(engine, layout.spectrumKey, spectrum);
  }
  bind(entry, sim);
  sim.requestedRun = run;
}

/**
 * Advances the unit spectrum a pending entry wanted this run by one budgeted step; when nothing wants the spectrum in
 * progress, starts the one wanted instead (its partial work is dropped) or leaves it suspended, without CPU work.
 */
function advanceBuild(scene: Scene, state: SceneFft, run: number): void {
  const next = state.nextBuild;
  state.nextBuild = null;
  if (state.buildWanted !== run) {
    if (next) {
      state.build = waterSpectrumBuild(next.spectrum!, next.layout!);
      state.buildWanted = run;
    } else {
      if (state.build && run - state.buildWanted > WATER_FFT_IDLE_RUNS) state.build = null;
      return;
    }
  }
  const build = state.build!;
  if (!build.step(WATER_FFT_BUILD_TEXELS)) return;
  keepSpectrum(scene.getEngine(), build.key, build.data);
  state.build = null;
  state.built++;
}

/**
 * Draws ahead the spectra `definitions` need at the scene's present Water quality (inside `withWaterStyling`, the next
 * style's), one budgeted step a run, into `drawn`; true once every one is there or simulated already. Hand them over with
 * `keepWaterSpectra` before the definitions are drawn: the sea then never lies flat while its waves are worked out.
 */
export function prepareWaterSpectra(scene: Scene, definitions: Iterable<WaterDefinition>, drawn: Map<string, Float32Array | WaterFftSpectrumBuild>): boolean {
  const { spectrum: runs, quality } = sceneWaterQualityDeviceClamp(scene);
  if (!runs) return true;
  const state = sceneFft(scene), engine = scene.getEngine();
  let steps = 1, ready = true;
  for (const definition of definitions) {
    const spectrum = waterSpectrum(definition), layout = waterSpectrumLayout(spectrum, quality.fftSize, quality.fftCascades), key = layout.spectrumKey;
    let data = drawn.get(key) ?? cachedSpectrum(engine, key);
    if (data instanceof Float32Array) { drawn.set(key, data); continue; }
    if (!data && state.byKey.has(layout.key)) continue;
    if (!data) drawn.set(key, data = waterSpectrumBuild(spectrum, layout));
    if (steps > 0 && data.step(WATER_FFT_BUILD_TEXELS)) drawn.set(key, data.data);
    else ready = false;
    steps = 0;
  }
  return ready;
}

/** Keeps the finished spectra of `prepareWaterSpectra` for the simulations that ask for them next. */
export function keepWaterSpectra(scene: Scene, drawn: ReadonlyMap<string, Float32Array | WaterFftSpectrumBuild>): void {
  for (const [key, data] of drawn) if (data instanceof Float32Array) keepSpectrum(scene.getEngine(), key, data);
}

/**
 * Called once per water before-render observer run, after every `requestWaterFft`: gives new requests a simulation,
 * advances a spectrum being drawn by one budgeted step, dispatches each simulation requested this run at most once
 * per engine frame and only when `time` (the water clock) changed, and releases simulations unrequested for
 * `WATER_FFT_IDLE_RUNS` runs and any whose size no longer matches the Water quality. No sampled, visible water: no
 * passes and no spectrum work at all.
 */
export function updateSceneWaterFft(scene: Scene, time: number): void {
  const state = scenes.get(scene);
  if (!state) return;
  const run = state.run++;
  const clamp = sceneWaterQualityDeviceClamp(scene), quality = clamp.quality;
  // Release first, so a size change never holds both footprints.
  for (let i = state.sims.length - 1; i >= 0; i--) {
    const sim = state.sims[i]!;
    if (!clamp.spectrum || sim.size !== quality.fftSize || sim.cascades !== quality.fftCascades
      || run - sim.requestedRun > WATER_FFT_IDLE_RUNS) retire(state, i);
  }
  for (let i = 0; i < state.pending.length; i++) resolve(scene, state, state.pending[i]!, run);
  state.pending.length = 0;
  if (state.build || state.nextBuild) advanceBuild(scene, state, run);
  const engine = scene.getEngine();
  const frame = engine.frameId;
  enterDrawPass(engine, "water", true);
  try {
    for (let i = 0; i < state.sims.length; i++) {
      const sim = state.sims[i]!;
      sim.filterSurface(SURFACE_ANISOTROPY[quality.shadingDetail]);
      // A sea with Wave Speed 0 never changes once drawn.
      const stale = !sim.ready || (sim.time !== time && sim.layout.timeScale !== 0);
      if (sim.requestedRun === run && sim.frame !== frame && stale) sim.dispatch(time, frame);
    }
  } finally {
    leaveDrawPass(engine);
  }
}

/**
 * The spectrum a water material should sample for `definition` in `scene`, or null: the device cannot run it, no visible
 * water has requested it yet, or the asset or quality changed since (the next observer run rebinds). Calling it is the material's demand: a
 * definition nobody asked for since the last two observer runs gets no simulation and no passes, so call it every frame
 * the spectrum is sampled. Check `ready` before sampling. Allocation-free once the definition has been seen.
 */
export function waterFftForSurface(scene: Scene, definition: WaterDefinition): WaterFftResult | null {
  const quality = sceneWaterQualityDeviceClamp(scene).quality;
  const state = sceneFft(scene);
  let entry = state.definitions.get(definition);
  if (!entry) {
    entry = { spectrum: null, size: 0, cascades: 0, layout: null, sim: null, view: null, pendingRun: -1, demandRun: -1 };
    state.definitions.set(definition, entry);
  }
  entry.demandRun = state.run;
  const sim = entry.sim;
  if (!sim || sim.disposed || sim.key !== entry.layout?.key) return null;
  if (quality.fftSize !== sim.size || quality.fftCascades !== sim.cascades) return null;
  if (entry.spectrum !== waterSpectrum(definition)) return null;
  return entry.view;
}

export interface WaterFftDiagnostics {
  simulations: { key: string; spectrumKey: string; size: number; cascades: number; patchSizes: number[]; time: number; ready: boolean; dispatches: number }[];
  /**
   * Simulations allocated; reused with new uniforms only (same stored spectrum); reused with another spectrum's
   * upload; released; refused by the ledger. Spectra drawn, and the one being drawn.
   */
  created: number;
  retargeted: number;
  respectrummed: number;
  retired: number;
  denied: number;
  built: number;
  building: string | null;
}

/** Test and proof readout of a scene's FFT simulations. Allocates; never call per frame. */
export function waterFftDiagnostics(scene: Scene): WaterFftDiagnostics {
  const state = scenes.get(scene);
  return {
    simulations: (state?.sims ?? []).map((sim) => ({
      key: sim.key, spectrumKey: sim.layout.spectrumKey, size: sim.size, cascades: sim.cascades, patchSizes: [...sim.layout.patchSizes],
      time: sim.time, ready: sim.ready, dispatches: sim.dispatches,
    })),
    created: state?.created ?? 0,
    retargeted: state?.retargeted ?? 0,
    respectrummed: state?.respectrummed ?? 0,
    retired: state?.retired ?? 0,
    denied: state?.denied ?? 0,
    built: state?.built ?? 0,
    building: state?.build?.key ?? null,
  };
}

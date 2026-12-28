/**
 * GPU wave displacement for water drawn by a Material with a Water Waves node: grid offsets, the spectrum's vertex
 * uniforms and `WaterVertexWaves`.
 */
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Scene } from "@babylonjs/core/scene";
import { WATER_FFT_CASCADES_MAX, waterBankFadeLength, waterFoamScale, waterSpectrum, type WaterBodyProperties, type WaterDefinition } from "@haptic/core";
import { sceneWaterQualityDeviceClamp } from "./render-settings";
import { waterFftForSurface, type WaterFftResult } from "./water-fft";
import { waterStyleEases } from "./water-style-state";
import { WATER_FFT_CASCADE_TURNS } from "./water-fft-spectrum";
import { placeholderFft, sceneWaterNodeLighting } from "./water-scene-state";
import {
  FFT_UNIFORMS, HOST_FFT_UNIFORMS, WATER_FFT_SAMPLER, WATER_HOST_FOAM_UNIFORM, WATER_HOST_SAMPLER, WATER_SURFACE_SAMPLER, waterFoamDrift, waterFoamThresholdOf, waterUndrawnVarianceOf,
} from "./water-shader-defines";
import { WATER_CLOCK_UNIFORM, WATER_EYE_UNIFORM, WATER_NODE_FOAM_UNIFORM, WATER_NODE_SUN_UNIFORM } from "./water-shader-source";
import { bindUniformValues, uniformValues, type UniformValueSink } from "./uniform-values";

/** The least of the waves' slopes the shading keeps while a switch flattens the water: ripples, not a mirror. */
const EASE_RIPPLES = 0.3;
/** How much of its waves a scene's water has during a style switch (`WaterStyleEase`). */
export function waterWaveGain(scene: Scene): number {
  return waterStyleEases.get(scene)?.gain ?? 1;
}

const gridOffsets = new WeakMap<AbstractMesh, Float64Array>();
const gridWorld = new Float64Array(3);
const foamDrift = { x: 0, z: 0 };

/**
 * Registers `offset` (local X, Z; read live) as the translation of `mesh`'s uploaded rest positions: Global Water
 * recentres by moving this instead of re-uploading its grid. It is per mesh, not per material, and `hapticWaterGridOffset`
 * carries it to the Water Waves node's vertex shader (`WaterVertexWaves.bind`).
 */
export function setWaterGridOffsetSource(mesh: AbstractMesh, offset: Float64Array): void {
  gridOffsets.set(mesh, offset);
}

/**
 * The mesh's registered grid offset as a world-space vector (into a shared scratch): the linear part of its current
 * world matrix applied to (x, 0, z). Taking it at bind time keeps it right under any rotation, scale or tilt, and a
 * floating origin (which only changes the matrix's translation) never reaches it.
 */
export function waterGridOffset(mesh: AbstractMesh | null | undefined): Float64Array {
  const offset = mesh ? gridOffsets.get(mesh) : undefined;
  if (!offset || (offset[0] === 0 && offset[1] === 0)) return gridWorld.fill(0);
  const m = mesh!.getWorldMatrix().m, x = offset[0]!, z = offset[1]!;
  gridWorld[0] = x * m[0]! + z * m[8]!; gridWorld[1] = x * m[1]! + z * m[9]!; gridWorld[2] = x * m[2]! + z * m[10]!;
  return gridWorld;
}

/** A grid that does not follow the camera. */
const NO_FOLLOW: ArrayLike<number> = new Float64Array(8);

/** Where a pass's vertex uniforms and the spectrum's texture go: an `Effect`, or whatever records what a pass receives. */
export interface WaterUniformSink extends UniformValueSink {
  setTexture(name: string, texture: BaseTexture | null): unknown;
}

/** Floats of the spectrum's vertex uniforms (`hapticWaterFft` and every cascade's vec4) written by `waterSpectrumUniforms`. */
const SPECTRUM_UNIFORM_FLOATS = (1 + WATER_FFT_CASCADES_MAX) * 4;

/**
 * The spectrum `water` draws with in `scene` (`waterFftForSurface`, which is also its demand) and its uniforms for Wave
 * Scale `scale` into `out` (`FFT_UNIFORMS` order): (Wave Scale while the spectrum is ready and matches `cascades`, else
 * 0: flat until the first dispatch; λ; grid size; `waterUndrawnVarianceOf`) and per cascade (1 / patch size, uv offset): the
 * offset is the floating origin in the cascade's turned frame, fract(R(−θ)·origin / L) + 0.5 / N in float64, so the
 * floating origin never reaches the shader as a large coordinate. Returns the spectrum only when it is ready and matches
 * `cascades`. Allocation-free.
 */
function waterSpectrumUniforms(scene: Scene, water: WaterDefinition, scale: number, cascades: number, out: Float32Array): WaterFftResult | null {
  const result = waterFftForSurface(scene, water);
  const band = result?.ready && result.cascades === cascades ? result : null;
  const origin = scene.floatingOriginMode ? scene.floatingOriginOffset : Vector3.ZeroReadOnly;
  out.fill(0);
  out[0] = band ? scale : 0; out[1] = waterSpectrum(water).choppiness; out[2] = band?.size ?? 1;
  if (!band) return null;
  out[3] = waterUndrawnVarianceOf(water, band.size, band.cascades);
  for (let c = 0; c < band.cascades && c < WATER_FFT_CASCADES_MAX; c++) {
    const o = (1 + c) * 4, patch = band.patchSizes[c]!, turn = WATER_FFT_CASCADE_TURNS[c]!, cos = Math.cos(turn), sin = Math.sin(turn);
    const px = (cos * origin.x + sin * origin.z) / patch, pz = (cos * origin.z - sin * origin.x) / patch, texel = 0.5 / band.size;
    out[o] = 1 / patch;
    out[o + 1] = px - Math.floor(px) + texel;
    out[o + 2] = pz - Math.floor(pz) + texel;
  }
  return band;
}

/**
 * Sets `WATER_VERTEX_WAVE_UNIFORMS` and the spectrum's texture: the grid offset (world X/Z translation of the uploaded
 * rest grid) and what its outer lines follow the camera by (`Surface.follow`, local), with the slopes the shading adds during a style switch (`ripples`), the bank fade length and the spectrum's
 * uniforms (`waterSpectrumUniforms`), with a placeholder texture until the spectrum is ready. A surface binds them to its
 * Material (`WaterVertexWaves.bind`).
 */
function bindWaterVertexUniforms(
  sink: WaterUniformSink, scene: Scene, grid: ArrayLike<number>, follow: ArrayLike<number>, bankFade: number, spectrum: Float32Array, band: WaterFftResult | null, ripples: number,
): void {
  const v = uniformValues;
  v[0] = grid[0]!; v[1] = grid[1]!; v[2] = grid[2]!; v[3] = band ? ripples : 0; bindUniformValues(sink, "hapticWaterGridOffset");
  v[0] = follow[0]!; v[1] = follow[1]!; v[2] = follow[2]!; v[3] = follow[3]!; bindUniformValues(sink, "hapticWaterGridFollow");
  v[0] = follow[4]!; v[1] = follow[5]!; v[2] = follow[6]!; v[3] = follow[7]!; bindUniformValues(sink, "hapticWaterGridBlend");
  v[0] = bankFade; v[1] = 0; v[2] = 0; v[3] = 0; bindUniformValues(sink, "hapticWaterSwellInfo");
  for (let i = 0; i < 1 + WATER_FFT_CASCADES_MAX; i++) {
    v[0] = spectrum[i * 4]!; v[1] = spectrum[i * 4 + 1]!; v[2] = spectrum[i * 4 + 2]!; v[3] = spectrum[i * 4 + 3]!; bindUniformValues(sink, FFT_UNIFORMS[i]!);
  }
  sink.setTexture(WATER_FFT_SAMPLER, band?.texture ?? placeholderFft(scene));
}

/**
 * The waves of a water surface whose Material holds a Water Waves node (`WaterWavesBlock`), built-in water's starter
 * included. The node's vertex stage displaces the surface's static rest grid (`waterWaveBlockSource`) from these
 * uniforms (`bindWaterVertexUniforms`), from the surface's own definition, body and clock; the water mesh keeps `time`
 * current.
 */
export class WaterVertexWaves {
  /** The surface's water clock in seconds. */
  time = 0;
  readonly water: WaterDefinition;
  readonly body: WaterBodyProperties;
  /** While blending: the neighbour whose waves run on into this surface (`WaterBlendIndex.host`), or null. */
  host: { readonly water: WaterDefinition; readonly body: WaterBodyProperties } | null = null;
  /** The surface's `Surface.follow`, read live; the water mesh sets it. */
  follow: ArrayLike<number> = NO_FOLLOW;
  private readonly spectrum = new Float32Array(SPECTRUM_UNIFORM_FLOATS);
  private readonly hostSpectrum = new Float32Array(SPECTRUM_UNIFORM_FLOATS);
  constructor(water: WaterDefinition, body: WaterBodyProperties) {
    this.water = water;
    this.body = body;
  }
  /** The spectrum's cascades this surface's material compiles (`HAPTIC_WATER_FFT`): the device-effective FFT Cascades. */
  cascades(scene: Scene): number {
    return Math.max(1, sceneWaterQualityDeviceClamp(scene).quality.fftCascades);
  }
  /**
   * Sets the vertex uniforms, the spectrum and its foam, the clock, the eye (the active camera relative to the rest
   * positions), the foam terms and the sun for a draw of `mesh`. Allocation-free.
   */
  bind(sink: WaterUniformSink, scene: Scene, mesh: AbstractMesh): void {
    const v = uniformValues;
    const gain = waterWaveGain(scene), scale = this.body.waveScale * gain;
    const band = waterSpectrumUniforms(scene, this.water, scale, this.cascades(scene), this.spectrum);
    bindWaterVertexUniforms(sink, scene, waterGridOffset(mesh), this.follow, this.body.kind === "global" ? 0 : waterBankFadeLength(this.water, scale), this.spectrum, band,
      this.body.waveScale * Math.max(EASE_RIPPLES - gain, 0));
    sink.setTexture(WATER_SURFACE_SAMPLER, band?.surface ?? placeholderFft(scene));
    const drift = waterFoamDrift(this.water, scale, foamDrift);
    v[0] = this.time; v[1] = drift.x; v[2] = drift.z; v[3] = 0; bindUniformValues(sink, WATER_CLOCK_UNIFORM);
    const camera = scene.activeCamera, origin = scene.floatingOriginMode ? scene.floatingOriginOffset : Vector3.ZeroReadOnly;
    const eye = camera?.globalPosition ?? Vector3.ZeroReadOnly;
    v[0] = eye.x - origin.x; v[1] = eye.y - origin.y; v[2] = eye.z - origin.z; v[3] = 0; bindUniformValues(sink, WATER_EYE_UNIFORM);
    const quality = sceneWaterQualityDeviceClamp(scene).quality;
    v[0] = this.water.crestFoam; v[1] = this.water.foamAmount; v[2] = waterFoamThresholdOf(this.water, scale, quality.fftSize, this.cascades(scene)); v[3] = 1 / waterFoamScale(scale); bindUniformValues(sink, WATER_NODE_FOAM_UNIFORM);
    if (this.host) {
      const { water, body } = this.host, theirs = body.waveScale * gain;
      const waves = waterSpectrumUniforms(scene, water, theirs, this.cascades(scene), this.hostSpectrum), values = this.hostSpectrum;
      for (let i = 0; i < 1 + WATER_FFT_CASCADES_MAX; i++) {
        v[0] = values[i * 4]!; v[1] = values[i * 4 + 1]!; v[2] = values[i * 4 + 2]!; v[3] = values[i * 4 + 3]!; bindUniformValues(sink, HOST_FFT_UNIFORMS[i]!);
      }
      sink.setTexture(WATER_HOST_SAMPLER, waves?.surface ?? placeholderFft(scene));
      v[0] = water.crestFoam; v[1] = water.foamAmount; v[2] = waterFoamThresholdOf(water, theirs, quality.fftSize, this.cascades(scene)); v[3] = 1 / waterFoamScale(theirs); bindUniformValues(sink, WATER_HOST_FOAM_UNIFORM);
    }
    const sun = sceneWaterNodeLighting(scene).sun;
    v[0] = sun[0]!; v[1] = sun[1]!; v[2] = sun[2]!; v[3] = this.water.subsurface; bindUniformValues(sink, WATER_NODE_SUN_UNIFORM);
  }
}

const meshWaves = new WeakMap<AbstractMesh, WaterVertexWaves>();
/** Registers (or with null removes) the waves `mesh`'s Custom Material displaces it with; the water mesh owns them. */
export function setMeshVertexWaves(mesh: AbstractMesh, waves: WaterVertexWaves | null): void {
  if (waves) meshWaves.set(mesh, waves);
  else meshWaves.delete(mesh);
}
/** The waves a Custom Material displaces `mesh` with (`setMeshVertexWaves`), or null. */
export function meshVertexWaves(mesh: AbstractMesh | null | undefined): WaterVertexWaves | null {
  return (mesh && meshWaves.get(mesh)) || null;
}

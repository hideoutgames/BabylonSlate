import type { WaterDefinition } from "./water";
import { STANDARD_GRAVITY, UNITS_PER_METRE } from "./world-units";

/**
 * FFT ocean spectrum: the wave source of every water body, after the FFT-Ocean
 * approach (JONSWAP wind sea plus an optional swell, Cosine-2s spreading, three cascades). The renderer synthesizes
 * every cascade on the GPU (`water-fft.ts`); physics, queries and buoyancy evaluate the large-wave part of the same
 * modes on the CPU (`WaterSpectrumField`), so floating objects ride the waves that are drawn.
 *
 * Conventions shared with the GPU passes: cascade c holds the field in its turned frame p = R(−turn_c)·(X, Z)
 * (`WATER_SPECTRUM_TURNS`) on a periodic patch of `patchSizes[c]` world units; texel (i, j) of an N-grid holds the field at
 * p = (i, j)·L_c / N. A mode with wavevector k (2π·n / L_c for signed bin n) travels along +k with phase k·p − ωt. Its
 * initial amplitude h0(k) is drawn from a Gaussian hashed from (Wave Seed, cascade, n), never from the grid size, so
 * every quality draws the same modes and the CPU physics grid holds exactly the GPU's lowest modes. Each mode's angular
 * frequency is quantized to a whole multiple m of 2π / `WATER_SPECTRUM_PERIOD` (simulation seconds at Wave Speed 1): its
 * phase is 2π·fract(m·cycle) with cycle = fract(t·Wave Speed / period), so no large-argument trigonometry runs however
 * long a session lasts. The Gerstner offset of a mode is D = i·k̂·h̃ (water gathers under crests).
 */

const TAU = 2 * Math.PI;
/** Gravity in the deep-water dispersion relation ω² = g·k, in world units per second squared. */
export const WATER_SPECTRUM_GRAVITY = STANDARD_GRAVITY;
/** Seconds (at Wave Speed 1) after which the whole spectrum repeats exactly. */
export const WATER_SPECTRUM_PERIOD = 1024;
/** Cascades every spectrum layout partitions its band into (the renderer draws the first `fftCascades` of them). */
const WATER_SPECTRUM_CASCADES = 3;
/** Patch size ratio between consecutive cascades: irrational, so cascades never repeat in step. */
const WATER_SPECTRUM_RATIO = 4 + 2 * Math.SQRT2;
/** First cascade's patch in multiples of the dominant (longest) peak wavelength. */
const WATER_SPECTRUM_PATCH = 9;
/** Cascade c > 0 starts this many bins from its own centre, where cascade c − 1 hands over. */
export const WATER_SPECTRUM_LOW_BIN = 6;
/**
 * Each cascade's frame is turned this far (radians) from the world's, so the cascades' periodic patches tile along
 * different axes and never line up into one rectangular repeat.
 */
export const WATER_SPECTRUM_TURNS = [0, 0.5411, 1.0297] as const;
/** CPU physics grid per side of the first cascade (the second uses half): their lowest modes are what physics reads. */
const WATER_SPECTRUM_PHYSICS_SIZE = 64;
/** Horizontal displacement (choppiness λ) per unit of Steepness. */
const WATER_SPECTRUM_CHOP = 2;
/**
 * Largest λ times the sea's RMS slope (`waterSpectrumSlope`). The offset's divergence has the slope's variance, so the
 * share of the surface that folds into foam is about Φ(−bias / (λ·slope)): at this limit at most about a quarter, however
 * tall Wave Height is for its Wave Length. Every preset sea lies below it, so only impossibly steep seas are limited.
 */
const WATER_SPECTRUM_FOLD_LIMIT = 0.5;
/**
 * Weight of each cascade's foam turbulence (1 − its persistent Jacobian) in the whitecap sum: whitecaps are the dominant
 * waves breaking, so the long cascade counts fully and the shorter ones, whose ripples fold far more often, much less.
 */
export const WATER_FOAM_WEIGHTS: readonly number[] = [1, 0.4, 0.15];
/**
 * Share of the sea past the whitecap threshold per unit of Crest Foam: the default 0.2 gives 4%, a fresh breeze, and 1
 * gives 20%, a storm. About half of it reads as white (the shader ramps foam in past the threshold), close to real
 * whitecap cover, from a few percent to about 10% in a gale.
 */
const FOAM_SHARE = 0.2;
/**
 * The weighted foam sum's mean and standard deviation over `foamSpread` (λ times the cascades' weighted RMS slopes), as
 * measured on the GPU's turbulence: holding each fold while it recovers shifts the sum below calm by about a third of
 * its spread.
 */
const FOAM_SUM_MEAN = 0.35, FOAM_SUM_DEVIATION = 0.9;
/**
 * The least weighted foam sum that breaks, whatever share Crest Foam asks for: a glassy sea, whose sum barely moves,
 * stays clear instead of foaming at its tiniest ripples.
 */
const FOAM_BREAKING = 0.12;

interface SpectrumComponent {
  /** Variance (m²) the component integrates to, before the detail gain. */
  readonly variance: number;
  readonly peakOmega: number;
  readonly gamma: number;
  readonly heading: number;
  /** Multiplies the spreading exponent s: larger is narrower. */
  readonly spreadScale: number;
  /** FFT-Ocean's swell parameter (0-1): narrows the spreading near and below the peak. */
  readonly swell: number;
  /** α·g² of the JONSWAP density normalized to `variance`. */
  readonly alphaG2: number;
}

/** One Water definition's spectrum and cascade layout. Immutable; shared by every body that uses the asset. */
export interface WaterSpectrum {
  readonly components: readonly SpectrumComponent[];
  /** Peak wavenumber of the wind sea (rad per world unit): the detail gain fades the tail above a few times it. */
  readonly windPeakK: number;
  readonly detail: number;
  /**
   * Horizontal displacement scale λ: `WATER_SPECTRUM_CHOP` · Steepness, limited to `WATER_SPECTRUM_FOLD_LIMIT` over the
   * RMS slope, so a sea too steep for its Wave Length keeps its height but stops folding into solid foam.
   */
  readonly choppiness: number;
  readonly seed: number;
  readonly waveSpeed: number;
  /** Metres of each cascade's periodic patch. */
  readonly patchSizes: readonly number[];
  /** Wavenumber edges (rad per world unit): cascade c synthesizes bandEdges[c] ≤ |k| < bandEdges[c + 1] (its Nyquist radius caps it). */
  readonly bandEdges: readonly number[];
  /** Standard deviation of the height (m at Wave Scale 1). */
  readonly sigma: number;
  /**
   * Scale of the weighted foam sum (`WATER_FOAM_WEIGHTS`) at Wave Scale 1: λ times the cascades' weighted RMS slopes.
   * `waterFoamThreshold` places Crest Foam's share of whitecaps on it.
   */
  readonly foamSpread: number;
  /**
   * Per cascade, the period (seconds at Wave Speed 1) of the waves its foam belongs to: the wind sea's peak for the first,
   * the longest waves of its band for the others. Foam recovers over about one of them, so it trails each breaking
   * crest for about a wave rather than a fixed time.
   */
  readonly foamPeriods: readonly number[];
  /** Identity of the drawn modes: every field above but Wave Speed and choppiness. */
  readonly key: string;
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

/** ln Γ(x) for x > 0 (Lanczos, g = 7), so every host computes the same normalization. */
function lnGamma(x: number): number {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x);
  const z = x - 1;
  let a = c[0]!;
  const t = z + 7.5;
  for (let i = 1; i < 9; i++) a += c[i]! / (z + i);
  return 0.5 * Math.log(TAU) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Normalization of the Cosine-2s spreading cos^{2s}(θ/2) over (−π, π]: Γ(s + 1) / (2√π·Γ(s + ½)). */
function cosine2sNorm(s: number): number {
  return Math.exp(lnGamma(s + 1) - lnGamma(s + 0.5)) / (2 * Math.sqrt(Math.PI));
}

/** JONSWAP shape in ω relative to the peak, x = ω / ωp (constants normalize away). */
function jonswapShape(x: number, gamma: number): number {
  const sigma = x <= 1 ? 0.07 : 0.09, d = x - 1;
  return x ** -5 * Math.exp(-1.25 * x ** -4) * gamma ** Math.exp(-(d * d) / (2 * sigma * sigma));
}

/** ∫ shape dx over (0, ∞) (fixed log steps plus the x⁻⁵ tail, so every host agrees). */
function jonswapIntegral(gamma: number): number {
  const low = 0.3, high = 12, steps = 1024;
  let sum = 0, previous = low, previousValue = jonswapShape(low, gamma);
  for (let i = 1; i <= steps; i++) {
    const x = low * (high / low) ** (i / steps), value = jonswapShape(x, gamma);
    sum += (x - previous) * (value + previousValue) / 2;
    previous = x; previousValue = value;
  }
  return sum + 1 / (4 * high ** 4);
}

function component(height: number, wavelength: number, gamma: number, heading: number, spreadScale: number, swell: number): SpectrumComponent {
  // Significant height Hs = 2 × Wave Height (crests stand about Wave Height above the mean), σ = Hs / 4.
  const variance = (height / 2) ** 2;
  const peakOmega = Math.sqrt(WATER_SPECTRUM_GRAVITY * TAU / wavelength);
  // ∫ α·g²·ω⁻⁵·… dω = α·g²·ωp⁻⁴·J(γ) = variance.
  const alphaG2 = variance > 0 ? variance * peakOmega ** 4 / jonswapIntegral(gamma) : 0;
  return { variance, peakOmega, gamma, heading, spreadScale, swell, alphaG2 };
}

/** The wave fields a spectrum is built from, in key order. */
const WAVE_FIELDS = [
  "waveHeight", "waveLength", "waveDirection", "waveSpread", "peakSharpness", "swellHeight",
  "swellLength", "swellDirection", "detailWaves", "steepness", "waveSeed", "waveSpeed",
] as const satisfies readonly (keyof WaterDefinition)[];
/** Per definition, its wave fields' values when its spectrum was last taken. */
const spectra = new WeakMap<WaterDefinition, { values: number[]; spectrum: WaterSpectrum }>();
/** Recent spectra by their wave fields, newest last: every body of one asset (each holding its own copy) shares one. */
const interned = new Map<string, WaterSpectrum>();
const INTERNED_SPECTRA = 32;
const fieldsOf = (w: WaterDefinition) => WAVE_FIELDS.map((field) => w[field]).join(":");
function sameWaveFields(w: WaterDefinition, values: readonly number[]): boolean {
  for (let index = 0; index < WAVE_FIELDS.length; index++) if (w[WAVE_FIELDS[index]!] !== values[index]) return false;
  return true;
}

/**
 * The definition's spectrum, rebuilt only when one of its wave fields changes. Never keyed on Wave Scale. Renderers
 * ask several times per draw, so an unchanged definition is recognised by its values, without building the key.
 */
export function waterSpectrum(water: WaterDefinition): WaterSpectrum {
  const cached = spectra.get(water);
  return cached && sameWaveFields(water, cached.values) ? cached.spectrum : keepSpectrum(water);
}

/** Apart from `waterSpectrum`, which every water draw asks: what a closure here captures is allocated at every call. */
function keepSpectrum(water: WaterDefinition): WaterSpectrum {
  const fields = fieldsOf(water);
  let spectrum = interned.get(fields);
  if (spectrum) interned.delete(fields);
  else spectrum = buildSpectrum(water);
  interned.set(fields, spectrum);
  if (interned.size > INTERNED_SPECTRA) interned.delete(interned.keys().next().value!);
  spectra.set(water, { values: WAVE_FIELDS.map((field) => water[field]), spectrum });
  return spectrum;
}

function buildSpectrum(w: WaterDefinition): WaterSpectrum {
  const rad = Math.PI / 180, gamma = clamp(w.peakSharpness, 1, 7);
  // Wave Spread 0.5 is FFT-Ocean's spreading; 0 is eight times narrower and 1 eight times wider.
  const windSpread = 2 ** ((0.5 - w.waveSpread) * 6);
  const components = [component(w.waveHeight, w.waveLength, gamma, w.waveDirection * rad, windSpread, 0.2)];
  if (w.swellHeight > 0) components.push(component(w.swellHeight, w.swellLength, gamma, w.swellDirection * rad, 1, 1));
  const dominant = Math.max(w.waveLength, w.swellHeight > 0 ? w.swellLength : 0);
  const first = clamp(dominant * WATER_SPECTRUM_PATCH, 0.5 * UNITS_PER_METRE, 20000 * UNITS_PER_METRE);
  const patchSizes = Array.from({ length: WATER_SPECTRUM_CASCADES }, (_, c) => first / WATER_SPECTRUM_RATIO ** c);
  const bandEdges = [0];
  for (let c = 1; c < WATER_SPECTRUM_CASCADES; c++) bandEdges.push(TAU * WATER_SPECTRUM_LOW_BIN / patchSizes[c]!);
  bandEdges.push(Infinity);
  const sigma = Math.sqrt(components.reduce((sum, c) => sum + c.variance, 0));
  const spectrum = {
    components, windPeakK: TAU / w.waveLength, detail: clamp(w.detailWaves, 0, 1), choppiness: 0,
    seed: w.waveSeed, waveSpeed: w.waveSpeed, patchSizes, bandEdges, sigma, foamSpread: 0,
    foamPeriods: patchSizes.map((_, c) => Math.sqrt(TAU * (c === 0 ? w.waveLength : TAU / bandEdges[c]!) / WATER_SPECTRUM_GRAVITY)),
    key: fieldsOf({ ...w, steepness: 0, waveSpeed: 0 }),
  };
  const slope = waterSpectrumSlope(spectrum);
  spectrum.choppiness = Math.min(WATER_SPECTRUM_CHOP * w.steepness, slope > 0 ? WATER_SPECTRUM_FOLD_LIMIT / slope : Infinity);
  spectrum.foamSpread = foamSpreadOf(spectrum, WATER_FOAM_REFERENCE_SIZE, WATER_SPECTRUM_CASCADES);
  return spectrum;
}

/** The simulation size `WaterSpectrum.foamSpread` is taken at. */
const WATER_FOAM_REFERENCE_SIZE = 256;

/** λ times the weighted RMS slopes of the first `cascades` cascades, each over the band a `size`-texel FFT draws. */
function foamSpreadOf(spectrum: WaterSpectrum, size: number, cascades: number): number {
  const { patchSizes, bandEdges } = spectrum;
  let weighted = 0;
  for (let c = 0; c < Math.min(cascades, patchSizes.length); c++) {
    const low = Math.max(bandEdges[c]!, TAU / patchSizes[c]!), high = Math.min(bandEdges[c + 1]!, Math.PI * size / patchSizes[c]!);
    weighted += (WATER_FOAM_WEIGHTS[c]! * bandSlope(spectrum, low, high)) ** 2;
  }
  return spectrum.choppiness * Math.sqrt(weighted);
}

const foamSpreads = new WeakMap<WaterSpectrum, Map<number, number>>();
/**
 * `foamSpread` of the turbulence a `size`-texel, `cascades`-cascade simulation draws: smaller or fewer cascades leave out
 * the shortest waves, whose folds the foam sum would otherwise count.
 */
export function waterFoamSpread(spectrum: WaterSpectrum, size = WATER_FOAM_REFERENCE_SIZE, cascades = WATER_SPECTRUM_CASCADES): number {
  if (size === WATER_FOAM_REFERENCE_SIZE && cascades >= WATER_SPECTRUM_CASCADES) return spectrum.foamSpread;
  let cached = foamSpreads.get(spectrum);
  if (!cached) { cached = new Map(); foamSpreads.set(spectrum, cached); }
  const key = size * 8 + cascades;
  let spread = cached.get(key);
  if (spread === undefined) { spread = foamSpreadOf(spectrum, size, cascades); cached.set(key, spread); }
  return spread;
}

/** The body and simulation a foam threshold is for (`waterFoamThreshold`). */
export interface WaterFoamOptions {
  /** The body's Wave Scale (default 1). */
  waveScale?: number;
  /** Texels per side of the wave simulation (default 256). */
  fftSize?: number;
  /** Cascades the simulation draws (default all). */
  cascades?: number;
}

/**
 * The Wave Scale foam is measured at (`waterFoamScale`): a body's turbulence divided by it compares to
 * `waterFoamThreshold`. Wave Scales above 1 keep their extra turbulence, so taller seas foam more.
 */
export function waterFoamScale(waveScale: number): number {
  return clamp(waveScale, WATER_FOAM_MIN_SCALE, 1);
}
const WATER_FOAM_MIN_SCALE = 0.01;

/**
 * The weighted foam sum (`WATER_FOAM_WEIGHTS`, divided by `waterFoamScale`) above which a sea foams: the level only
 * Crest Foam's share of the sea passes (the sum taken as Gaussian, `FOAM_SUM_MEAN` and `FOAM_SUM_DEVIATION` of the
 * simulation's `waterFoamSpread`), so Crest Foam sets the whitecap cover of any sea at any quality, but never below
 * `FOAM_BREAKING`. A Wave Scale below 1 shrinks that share in proportion, so calmer bodies foam less but still foam.
 * Crest Foam 0 never foams (Infinity).
 */
export function waterFoamThreshold(spectrum: WaterSpectrum, crestFoam: number, options: WaterFoamOptions = {}): number {
  const crest = clamp(crestFoam, 0, 1);
  if (!(crest > 0)) return Infinity;
  const z = normalQuantileAbove(FOAM_SHARE * crest * waterFoamScale(options.waveScale ?? 1));
  const spread = waterFoamSpread(spectrum, options.fftSize, options.cascades);
  return Math.max(FOAM_BREAKING, (FOAM_SUM_MEAN + z * FOAM_SUM_DEVIATION) * spread);
}

/** z with P(Z > z) = p for a standard normal Z, 0 < p ≤ 0.5 (Abramowitz and Stegun 26.2.23, error under 5e-4). */
function normalQuantileAbove(p: number): number {
  const t = Math.sqrt(-2 * Math.log(clamp(p, 1e-9, 0.5)));
  return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t);
}

/** Radial and angular steps of `waterSpectrumSlope`'s quadrature. */
const SLOPE_RINGS = 160, SLOPE_ANGLES = 32;
/**
 * RMS slope of the sea at Wave Scale 1, √∫∫ k²·Ψ dkx dkz, over the band a 256-texel FFT draws: from the first cascade's
 * lowest mode to the last cascade's Nyquist radius. Log-spaced rings, each spectrum ring evaluated once.
 */
function waterSpectrumSlope(spectrum: WaterSpectrum): number {
  return bandSlope(spectrum, TAU / spectrum.patchSizes[0]!, Math.PI * 256 / spectrum.patchSizes[spectrum.patchSizes.length - 1]!);
}

/**
 * Mean squared slope, at Wave Scale 1, of the waves a `size`-texel, `cascades`-cascade simulation leaves out of what a
 * 256-texel one with every cascade draws: the ripples between and beyond its grids' Nyquist radii. Renderers add it to
 * the slope variance a pixel does not see, so the sea is as rough from afar at every Water quality.
 */
export function waterSpectrumUndrawnVariance(spectrum: WaterSpectrum, size: number, cascades: number): number {
  const { patchSizes, bandEdges } = spectrum;
  let variance = waterSpectrumSlope(spectrum) ** 2;
  for (let c = 0; c < Math.min(cascades, patchSizes.length); c++)
    variance -= bandSlope(spectrum, Math.max(bandEdges[c]!, TAU / patchSizes[c]!), Math.min(bandEdges[c + 1]!, Math.PI * size / patchSizes[c]!)) ** 2;
  return Math.max(0, variance);
}

/** RMS slope of the waves with kMin ≤ |k| < kMax (rad per world unit) at Wave Scale 1. */
function bandSlope(spectrum: WaterSpectrum, kMin: number, kMax: number): number {
  if (!(kMax > kMin)) return 0;
  const ring = new Float64Array(spectrum.components.length * 2);
  let variance = 0;
  for (let i = 0; i < SLOPE_RINGS; i++) {
    const k0 = kMin * (kMax / kMin) ** (i / SLOPE_RINGS), k1 = kMin * (kMax / kMin) ** ((i + 1) / SLOPE_RINGS), k = Math.sqrt(k0 * k1);
    spectrumRing(spectrum, k, ring);
    let around = 0;
    for (let j = 0; j < SLOPE_ANGLES; j++) around += ringDensity(spectrum, ring, (j + 0.5) / SLOPE_ANGLES * TAU);
    variance += k * k * (around * TAU / SLOPE_ANGLES) * k * (k1 - k0);
  }
  return Math.sqrt(variance);
}

/** Deep-water angular frequency (rad/s at Wave Speed 1) of wavenumber k. */
const dispersion = (k: number) => Math.sqrt(WATER_SPECTRUM_GRAVITY * k);

/** The mode's frequency as a whole multiple of 2π / `WATER_SPECTRUM_PERIOD`. */
function waterSpectrumFrequencyMultiple(k: number): number {
  return Math.round(dispersion(k) * WATER_SPECTRUM_PERIOD / TAU);
}

/**
 * Variance density Ψ(k) (m⁴; ∫∫ Ψ dkx dkz is the sea's height variance) at wavevector (kx, kz) in world axes:
 * Σ S_ω(ω)·dω/dk·D(θ)/k over the components, with the detail gain fading the tail above four wind-sea peaks.
 */
export function waterSpectrumDensity(spectrum: WaterSpectrum, kx: number, kz: number): number {
  const k = Math.hypot(kx, kz);
  if (!(k > 0)) return 0;
  const ring = spectrumRing(spectrum, k, new Float64Array(spectrum.components.length * 2));
  return ringDensity(spectrum, ring, Math.atan2(kz, kx));
}

/** The radial part of every component at |k| (its density per radian before spreading, and its spreading exponent s). */
function spectrumRing(spectrum: WaterSpectrum, k: number, out: Float64Array): Float64Array {
  const omega = dispersion(k), dOmega = WATER_SPECTRUM_GRAVITY / (2 * omega);
  let tail = 1;
  if (spectrum.detail < 1) {
    const t = clamp((k / spectrum.windPeakK - 4) / 12, 0, 1);
    tail = 1 + (spectrum.detail * spectrum.detail - 1) * t * t * (3 - 2 * t);
  }
  spectrum.components.forEach((c, i) => {
    const x = omega / c.peakOmega;
    // FFT-Ocean's spreading exponent: wide well above the peak, narrow near it, narrower still for swell.
    const s = (x > 1 ? 9.77 * x ** -2.5 : 6.97 * x ** 5) * c.spreadScale + 16 * Math.tanh(Math.min(x, 20)) * c.swell * c.swell;
    out[i * 2] = c.alphaG2 > 0 ? c.alphaG2 * c.peakOmega ** -5 * jonswapShape(x, c.gamma) * dOmega / k * cosine2sNorm(s) * tail : 0;
    out[i * 2 + 1] = s;
  });
  return out;
}

/** Ψ of a ring (`spectrumRing`) at world heading `theta`. */
function ringDensity(spectrum: WaterSpectrum, ring: Float64Array, theta: number): number {
  let sum = 0;
  for (let i = 0; i < spectrum.components.length; i++) {
    const radial = ring[i * 2]!;
    if (!(radial > 0)) continue;
    let d = theta - spectrum.components[i]!.heading;
    d -= TAU * Math.round(d / TAU);
    sum += radial * Math.abs(Math.cos(d / 2)) ** (2 * ring[i * 2 + 1]!);
  }
  return sum;
}

/** Two uniform values in (0, 1] and [0, 1) hashed from the seed, cascade and signed bin (SplitMix-style mixing). */
function hashUniforms(seed: number, cascade: number, nx: number, ny: number, out: Float64Array): void {
  let h = Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(cascade + 7, 0x85ebca6b) ^ Math.imul(nx + 0x8000, 0xc2b2ae35) ^ Math.imul(ny + 0x8000, 0x27d4eb2f);
  for (let i = 0; i < 2; i++) {
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    h ^= h >>> 16;
    out[i] = ((h >>> 0) + (i === 0 ? 1 : 0)) / 0x100000001;
    h = (h + 0x6d2b79f5) | 0;
  }
}

/**
 * Draws one cascade's modes (`mode`), caching the radial part of the spectrum per squared bin radius n², so drawing a
 * whole grid costs one directional term per mode. Every mode is a pure function of the spectrum, cascade and bin.
 */
export class WaterSpectrumModes {
  readonly spectrum: WaterSpectrum;
  readonly cascade: number;
  private readonly binK: number;
  private readonly cos: number;
  private readonly sin: number;
  private readonly rings = new Map<number, Float64Array>();
  private readonly uniforms = new Float64Array(2);

  constructor(spectrum: WaterSpectrum, cascade: number) {
    this.spectrum = spectrum; this.cascade = cascade;
    this.binK = TAU / spectrum.patchSizes[cascade]!;
    const turn = WATER_SPECTRUM_TURNS[cascade]!;
    this.cos = Math.cos(turn); this.sin = Math.sin(turn);
  }

  /**
   * The initial amplitude of the mode at signed bin (nx, ny) in the cascade's turned frame: writes (Re h0, Im h0,
   * frequency multiple m) into `out` at `offset`. Zero outside the cascade's band (m is still written for in-band radii,
   * as the time evolution reads it for conj(h0(−k))). E|h0|² = Ψ·Δk²/2, so the Hermitian pair carries the band's variance.
   */
  mode(nx: number, ny: number, out: Float32Array | Float64Array, offset: number): void {
    const { spectrum, binK } = this, n2 = nx * nx + ny * ny, k = binK * Math.sqrt(n2);
    out[offset] = 0; out[offset + 1] = 0; out[offset + 2] = 0;
    if (!(k > 0 && k >= spectrum.bandEdges[this.cascade]! && k < spectrum.bandEdges[this.cascade + 1]!)) return;
    out[offset + 2] = waterSpectrumFrequencyMultiple(k);
    let ring = this.rings.get(n2);
    if (!ring) this.rings.set(n2, ring = spectrumRing(spectrum, k, new Float64Array(spectrum.components.length * 2)));
    // The frame's heading back in world axes (turned by the cascade's turn).
    const fx = nx, fz = ny, theta = Math.atan2(this.sin * fx + this.cos * fz, this.cos * fx - this.sin * fz);
    const power = ringDensity(spectrum, ring, theta) * binK * binK;
    if (!(power > 0)) return;
    hashUniforms(spectrum.seed, this.cascade, nx, ny, this.uniforms);
    const radius = Math.sqrt(-2 * Math.log(this.uniforms[0]!)), angle = TAU * this.uniforms[1]!;
    const amplitude = Math.sqrt(power / 4) * radius;
    out[offset] = amplitude * Math.cos(angle);
    out[offset + 1] = amplitude * Math.sin(angle);
  }
}

/** Position of simulation time `time` within the spectrum's repeat period at Wave Speed `speed`, in [0, 1). */
function waterSpectrumCycle(time: number, speed: number): number {
  const cycle = (time * speed / WATER_SPECTRUM_PERIOD) % 1;
  return cycle < 0 ? cycle + 1 : cycle;
}

// ---------------------------------------------------------------------------------------------------------------
// CPU physics field

/**
 * Field slots of one physics cascade: height, offset, and their time rates. Two real fields make one complex transform,
 * so each consecutive pair, (H, DX), (DZ, HT) and (DXT, DZT), is a real and imaginary part of the passes.
 */
const H = 0, DX = 1, DZ = 2, HT = 3, DXT = 4, DZT = 5, FIELDS = 6;

/** One cascade's fields at one of the fixed times: every column's rows are transformed, its columns once they are read. */
interface PhysicsFrame {
  index: number;
  /** `FIELDS` per texel, a column's texels together: texel (x, y) starts at (x·size + y)·`FIELDS`. */
  readonly fields: Float64Array;
  /** Per column x, whether `fields` holds its texels yet, or what the rows' transforms left for it. */
  readonly ready: Uint8Array;
}

/** One cascade's physics grid: its modes and FFT tables (`size` per side). */
class PhysicsGrid {
  readonly size: number;
  readonly cascade: number;
  /** (re, im, m) per bin, row-major by unsigned index. */
  private readonly modes: Float64Array;
  /** Bins with a frequency (in band), their mirrors −k and unit wavevectors k̂. */
  private readonly active: Uint16Array;
  private readonly mirror: Uint16Array;
  /** The active bins whose mirror does not come before them: `evolve` evolves each pair (k, −k) once. */
  private readonly pairs: Uint16Array;
  /** The distinct frequency multiples of the pairs, and each pair's place among them: its phase is taken once. */
  private readonly multiples: Float64Array;
  private readonly multipleOf: Uint16Array;
  private readonly phases: Float64Array;
  private readonly units: Float64Array;
  private readonly reversed: Uint16Array;
  /** Per butterfly stage: twiddles (cos, sin) interleaved. */
  private readonly twiddles: Float64Array[];
  /** The packed spectra of the frame being evolved (three complex values per bin; zero outside the band) and one line. */
  private readonly spectra: Float64Array;
  private readonly line: Float64Array;

  constructor(spectrum: WaterSpectrum, cascade: number, size: number) {
    this.size = size; this.cascade = cascade;
    const n = size * size, bits = Math.round(Math.log2(size));
    this.modes = new Float64Array(n * 3);
    this.mirror = new Uint16Array(n); this.units = new Float64Array(n * 2);
    const bins: number[] = [], draw = new WaterSpectrumModes(spectrum, cascade);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, nx = x < size / 2 ? x : x - size, ny = y < size / 2 ? y : y - size, length = Math.sqrt(nx * nx + ny * ny) || 1;
      draw.mode(nx, ny, this.modes, i * 3);
      if (this.modes[i * 3 + 2] !== 0) bins.push(i);
      this.mirror[i] = ((size - y) % size) * size + (size - x) % size;
      this.units[i * 2] = nx / length; this.units[i * 2 + 1] = ny / length;
    }
    this.active = Uint16Array.from(bins);
    this.pairs = this.active.filter((i) => i <= this.mirror[i]!);
    const places = new Map<number, number>();
    this.multipleOf = this.pairs.map((i) => {
      const m = this.modes[i * 3 + 2]!;
      if (!places.has(m)) places.set(m, places.size);
      return places.get(m)!;
    });
    this.multiples = Float64Array.from(places.keys());
    this.phases = new Float64Array(places.size * 2);
    this.reversed = Uint16Array.from({ length: size }, (_, i) => {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      return r;
    });
    this.twiddles = [];
    for (let span = 2; span <= size; span <<= 1) {
      const half = span >> 1, table = new Float64Array(half * 2);
      for (let k = 0; k < half; k++) { table[k * 2] = Math.cos(TAU * k / span); table[k * 2 + 1] = Math.sin(TAU * k / span); }
      this.twiddles.push(table);
    }
    this.spectra = new Float64Array(n * FIELDS); this.line = new Float64Array(size * FIELDS);
  }

  frame(): PhysicsFrame {
    return { index: Number.NaN, fields: new Float64Array(this.size * this.size * FIELDS), ready: new Uint8Array(this.size) };
  }

  /**
   * The mean-drift weights of this cascade's waves (`waterSpectrumDrift`): per frequency multiple m in band, Σ k·a²/2·k̂
   * in world axes over the bins travelling at it, where bin k is a wave along k̂ of amplitude a = 2|h0(k)| (its
   * conjugate partner sits at −k).
   */
  driftTerms(patch: number, into: Map<number, [number, number]>): void {
    const size = this.size, turn = WATER_SPECTRUM_TURNS[this.cascade]!, cos = Math.cos(turn), sin = Math.sin(turn);
    for (const i of this.active) {
      const x = i % size, y = (i - x) / size, nx = x < size / 2 ? x : x - size, ny = y < size / 2 ? y : y - size;
      const k = TAU / patch * Math.hypot(nx, ny), re = this.modes[i * 3]!, im = this.modes[i * 3 + 1]!, m = this.modes[i * 3 + 2]!;
      const weight = k * 2 * (re * re + im * im), ux = this.units[i * 2]!, uz = this.units[i * 2 + 1]!;
      const entry = into.get(m) ?? [0, 0];
      entry[0] += weight * (cos * ux - sin * uz); entry[1] += weight * (sin * ux + cos * uz);
      into.set(m, entry);
    }
  }

  /**
   * Unnormalized inverse DFT (e^{+i…}) of the three complex sequences of line `line` of `d` (`size` bins of `FIELDS`
   * values), into the line scratch.
   */
  private transform(d: Float64Array, line: number): Float64Array {
    const size = this.size, out = this.line, reversed = this.reversed, twiddles = this.twiddles, base = line * size * FIELDS;
    // The first stage's only twiddle is 1: it joins the bit-reversed read.
    for (let i = 0; i < size; i += 2) {
      let p = base + FIELDS * reversed[i]!, q = base + FIELDS * reversed[i + 1]!, a = FIELDS * i, b = a + FIELDS;
      for (let f = 0; f < FIELDS; f++, p++, q++, a++, b++) { const x = d[p]!, y = d[q]!; out[a] = x + y; out[b] = x - y; }
    }
    for (let stage = 1, span = 4; span <= size; span <<= 1, stage++) {
      const half = span >> 1, reach = half * FIELDS, table = twiddles[stage]!;
      for (let block = 0; block < size; block += span) {
        // k = 0: twiddle 1.
        for (let f = 0, a = block * FIELDS, b = a + reach; f < FIELDS; f++, a++, b++) { const x = out[a]!, y = out[b]!; out[a] = x + y; out[b] = x - y; }
        for (let k = 1; k < half; k++) {
          const c = table[k * 2]!, s = table[k * 2 + 1]!;
          let a = (block + k) * FIELDS, b = a + reach;
          for (let pass = 0; pass < FIELDS; pass += 2, a += 2, b += 2) {
            const xr = out[b]!, xi = out[b + 1]!, ar = out[a]!, ai = out[a + 1]!, br = xr * c - xi * s, bi = xr * s + xi * c;
            out[b] = ar - br; out[b + 1] = ai - bi; out[a] = ar + br; out[a + 1] = ai + bi;
          }
        }
      }
    }
    return out;
  }

  /**
   * Evolves the modes to the frame at `cycle` and transforms their rows. Each column of `frame` is transformed once it is
   * read (`column`): a body reads four of them, and the work of the others is never done.
   */
  evolve(cycle: number, omega0: number, frame: PhysicsFrame): void {
    const { modes, pairs, mirror, multiples, multipleOf, phases, units, spectra, size } = this, { fields } = frame;
    for (let j = 0; j < multiples.length; j++) {
      const theta = TAU * ((multiples[j]! * cycle) % 1);
      phases[j * 2] = Math.cos(theta); phases[j * 2 + 1] = Math.sin(theta);
    }
    // h = h0(k)·e^{−iθ} + conj(h0(−k))·e^{iθ} and ∂h/∂t = −iω·(h0(k)·e^{−iθ} − conj(h0(−k))·e^{iθ}), once per pair of
    // modes: both fields are real, so the values at −k are the conjugates.
    for (let j = 0; j < pairs.length; j++) {
      const i = pairs[j]!, o = mirror[i]!, a = i * 3, b = o * 3, at = multipleOf[j]! * 2, cs = phases[at]!, sn = phases[at + 1]!;
      const ar = modes[a]!, ai = modes[a + 1]!, br = modes[b]!, bi = -modes[b + 1]!;
      const pr = ar * cs + ai * sn, pi = ai * cs - ar * sn, qr = br * cs - bi * sn, qi = bi * cs + br * sn, w = modes[a + 2]! * omega0;
      const hr = pr + qr, hi = pi + qi, tr = w * (pi - qi), ti = -w * (pr - qr);
      pack(spectra, i * FIELDS, hr, hi, tr, ti, units[i * 2]!, units[i * 2 + 1]!);
      pack(spectra, o * FIELDS, hr, -hi, tr, -ti, units[o * 2]!, units[o * 2 + 1]!);
    }
    for (let y = 0; y < size; y++) {
      const line = this.transform(spectra, y);
      for (let x = 0, from = 0, to = y * FIELDS; x < size; x++, from += FIELDS, to += size * FIELDS) {
        fields[to] = line[from]!; fields[to + 1] = line[from + 1]!; fields[to + 2] = line[from + 2]!;
        fields[to + 3] = line[from + 3]!; fields[to + 4] = line[from + 4]!; fields[to + 5] = line[from + 5]!;
      }
    }
    frame.ready.fill(0);
  }

  /** Transforms column `x` of `frame`: its texels' fields from now on. */
  column(frame: PhysicsFrame, x: number): void {
    frame.fields.set(this.transform(frame.fields, x), x * this.size * FIELDS);
    frame.ready[x] = 1;
  }
}

/**
 * One bin's three packed spectra: real fields A and B transform together as A + i·B, (A.re − B.im, A.im + B.re), and
 * the offset is D = i·k̂·h.
 */
function pack(out: Float64Array, to: number, hr: number, hi: number, tr: number, ti: number, ux: number, uz: number): void {
  out[to] = hr - ux * hr; out[to + 1] = hi + -ux * hi;
  out[to + 2] = -uz * hi - ti; out[to + 3] = uz * hr + tr;
  out[to + 4] = -ux * ti - uz * tr; out[to + 5] = ux * tr + -uz * ti;
}

/**
 * Physics grid per side of each physics cascade: the first cascade's 64² modes (|n| < 32) hold the swell and the wind
 * sea's peak; the second's 32² (its band starts at `WATER_SPECTRUM_LOW_BIN`) extends it to waves a few metres long.
 */
const PHYSICS_SIZES = [WATER_SPECTRUM_PHYSICS_SIZE, WATER_SPECTRUM_PHYSICS_SIZE / 2] as const;
/** Physics frames per second of simulation time: queries blend the two frames around them linearly. */
export const WATER_SPECTRUM_PHYSICS_RATE = 30;

/**
 * The large-wave part of a spectrum on the CPU: the lowest modes of the first two cascades, synthesized by an inverse
 * FFT on a fixed grid of times (`WATER_SPECTRUM_PHYSICS_RATE`) and sampled with periodic Catmull-Rom splines, the texels
 * blended linearly between the two frames around the queried time as they are read (a body reads 16 of the thousands).
 * Every result depends only on the time and position asked, never on what was asked before, so every host agrees. One per
 * spectrum; the frames are cached, so a physics step's many samples share one synthesis. A frame's columns are transformed
 * as they are read, and a time that needs no new frame evolves the next one ahead, so steps cost much the same each
 * instead of every second one paying for a whole frame.
 */
export class WaterSpectrumField {
  readonly spectrum: WaterSpectrum;
  /** Frames evolved and columns transformed since the field was made, for the tests that bound a step's work. */
  readonly work = { frames: 0, columns: 0 };
  private readonly grids: PhysicsGrid[];
  /** Per cascade: the frames around `time` and one more, usually the one after them. */
  private readonly frames: PhysicsFrame[][];
  private time = Number.NaN;
  /** The index of the frame before `time`; per cascade the frames around it, and how far `time` lies between them. */
  private first = Number.NaN;
  private readonly before: PhysicsFrame[];
  private readonly after: PhysicsFrame[];
  private share = 0;

  constructor(spectrum: WaterSpectrum) {
    this.spectrum = spectrum;
    this.grids = PHYSICS_SIZES.map((size, c) => new PhysicsGrid(spectrum, c, size));
    this.frames = this.grids.map((grid) => [grid.frame(), grid.frame(), grid.frame()]);
    this.before = this.frames.map((frames) => frames[0]!);
    this.after = this.frames.map((frames) => frames[1]!);
  }

  private driftTable: { omega: Float64Array; x: Float64Array; z: Float64Array } | null = null;
  /**
   * Mean horizontal velocity (m/s, world X/Z) the waves of this field leave a point that relaxes toward the water's
   * velocity at `couplingRate` (1/s), with the sign that cancels it. A wave of horizontal amplitude A seen at a fixed
   * point averages to −k·A²·ω/2 along its heading (upwind), while a point carried along its orbit sees none; a coupled
   * point still sees the share ω²/(ω² + rate²). Sums the physics modes (`driftTerms`) at Wave Scale `scale`.
   */
  drift(scale: number, couplingRate: number, out: { x: number; z: number }): { x: number; z: number } {
    if (!this.driftTable) {
      const terms = new Map<number, [number, number]>();
      this.grids.forEach((grid, c) => grid.driftTerms(this.spectrum.patchSizes[c]!, terms));
      const entries = [...terms].sort((a, b) => a[0] - b[0]), base = TAU / WATER_SPECTRUM_PERIOD * this.spectrum.waveSpeed;
      this.driftTable = {
        omega: Float64Array.from(entries, ([m]) => m * base), x: Float64Array.from(entries, ([, w]) => w[0]), z: Float64Array.from(entries, ([, w]) => w[1]),
      };
    }
    const { omega, x, z } = this.driftTable, chop = this.spectrum.choppiness * scale, rate = couplingRate * couplingRate;
    let sumX = 0, sumZ = 0;
    for (let i = 0; i < omega.length; i++) {
      const w = omega[i]!, share = w * w / (w * w + rate);
      sumX += x[i]! * w * share; sumZ += z[i]! * w * share;
    }
    out.x = chop * chop * sumX / 2; out.z = chop * chop * sumZ / 2;
    return out;
  }

  /** Brings the frames `sample` reads to `time` (simulation seconds). */
  synthesize(time: number): void {
    if (time === this.time) return;
    const position = time * WATER_SPECTRUM_PHYSICS_RATE, first = Math.floor(position), ahead = first === this.first && time > this.time;
    this.time = time; this.first = first; this.share = position - first;
    // Time moved on between the same two frames: this step evolves the frame a later one will read.
    if (ahead) for (let c = 0; c < this.grids.length; c++) this.frameAt(c, first + 2);
    else for (let c = 0; c < this.grids.length; c++) { this.before[c] = this.frameAt(c, first); this.after[c] = this.frameAt(c, first + 1); }
  }

  /** Cascade `c`'s frame `index`, evolved in place of the one least likely to be read again unless it is kept. */
  private frameAt(c: number, index: number): PhysicsFrame {
    const frames = this.frames[c]!, kept = frames.find((frame) => frame.index === index);
    if (kept) return kept;
    const { first } = this, frame = frames.find((other) => other.index !== first && other.index !== first + 1)!, speed = this.spectrum.waveSpeed;
    frame.index = index;
    this.work.frames += 1;
    this.grids[c]!.evolve(waterSpectrumCycle(index / WATER_SPECTRUM_PHYSICS_RATE, speed), TAU / WATER_SPECTRUM_PERIOD * speed, frame);
    return frame;
  }

  /**
   * Accumulates the fields at world rest point (x0, z0) into `result` (`F_*` slots): H, Dx, Dz, their rates, ∇H, and
   * the offset's gradient tensor, in world axes. Call `synthesize` first.
   */
  sample(x0: number, z0: number, result: Float64Array): void {
    result.fill(0);
    for (let c = 0; c < this.grids.length; c++) {
      const grid = this.grids[c]!, size = grid.size, turn = WATER_SPECTRUM_TURNS[c]!, cos = Math.cos(turn), sin = Math.sin(turn);
      const patch = this.spectrum.patchSizes[c]!, per = size / patch;
      const px = cos * x0 + sin * z0, pz = -sin * x0 + cos * z0;
      const u = px * per, v = pz * per, column = Math.floor(u) - 1, before = this.before[c]!, after = this.after[c]!;
      for (let i = 0; i < 4; i++) {
        const x = (column + i) & (size - 1);
        if (before.ready[x] === 0) { grid.column(before, x); this.work.columns += 1; }
        if (after.ready[x] === 0) { grid.column(after, x); this.work.columns += 1; }
      }
      catmullRom(before.fields, after.fields, this.share, size, u, v, sampleScratch);
      const s = sampleScratch;
      result[F_H] = result[F_H]! + s[H * 3]!;
      result[F_HT] = result[F_HT]! + s[HT * 3]!;
      // Frame vectors back to world axes, R(turn)·v; gradients per texel to per world unit of the frame first.
      const dx = s[DX * 3]!, dz = s[DZ * 3]!, dxt = s[DXT * 3]!, dzt = s[DZT * 3]!;
      result[F_DX] = result[F_DX]! + cos * dx - sin * dz; result[F_DZ] = result[F_DZ]! + sin * dx + cos * dz;
      result[F_DXT] = result[F_DXT]! + cos * dxt - sin * dzt; result[F_DZT] = result[F_DZT]! + sin * dxt + cos * dzt;
      const hx = s[H * 3 + 1]! * per, hz = s[H * 3 + 2]! * per;
      result[F_HX] = result[F_HX]! + cos * hx - sin * hz; result[F_HX + 1] = result[F_HX + 1]! + sin * hx + cos * hz;
      // The offset's gradient tensor J' = ∂D'/∂p in the frame, then R·J'·Rᵀ in world axes.
      const jxx = s[DX * 3 + 1]! * per, jxz = s[DX * 3 + 2]! * per, jzx = s[DZ * 3 + 1]! * per, jzz = s[DZ * 3 + 2]! * per;
      const axx = cos * jxx - sin * jzx, axz = cos * jxz - sin * jzz, azx = sin * jxx + cos * jzx, azz = sin * jxz + cos * jzz;
      result[F_JXX] = result[F_JXX]! + axx * cos - axz * sin; result[F_JXZ] = result[F_JXZ]! + axx * sin + axz * cos;
      result[F_JZX] = result[F_JZX]! + azx * cos - azz * sin; result[F_JZZ] = result[F_JZZ]! + azx * sin + azz * cos;
    }
  }
}

/** Slots of `WaterSpectrumField.sample`. */
const F_H = 0, F_DX = 1, F_DZ = 2, F_HT = 3, F_DXT = 4, F_DZT = 5, F_HX = 6, F_JXX = 8, F_JXZ = 9, F_JZX = 10, F_JZZ = 11;
const WATER_SPECTRUM_SAMPLE_SIZE = 12;
const sampleScratch = new Float64Array(FIELDS * 3);

/**
 * Periodic Catmull-Rom of every field at texel coordinates (u, v) of a `size`-grid (a power of two), each texel
 * `before + (after − before)·share`: value and ∂/∂u, ∂/∂v per field into `out`. Rates need no gradient, so only H, Dx and
 * Dz take one.
 */
function catmullRom(before: Float64Array, after: Float64Array, share: number, size: number, u: number, v: number, out: Float64Array): void {
  const iu = Math.floor(u), iv = Math.floor(v), tu = u - iu, tv = v - iv, mask = size - 1;
  const wu = weights(tu, weightU), dwu = derivatives(tu, weightDu), wv = weights(tv, weightV), dwv = derivatives(tv, weightDv);
  let h = 0, hu = 0, hv = 0, x = 0, xu = 0, xv = 0, z = 0, zu = 0, zv = 0, ht = 0, xt = 0, zt = 0;
  for (let j = 0; j < 4; j++) {
    const row = (iv + j - 1) & mask, vj = wv[j]!, dj = dwv[j]!;
    for (let i = 0; i < 4; i++) {
      const o = (((iu + i - 1) & mask) * size + row) * FIELDS, w = wu[i]! * vj, du = dwu[i]! * vj, dv = wu[i]! * dj;
      const height = before[o + H]! + (after[o + H]! - before[o + H]!) * share;
      const offsetX = before[o + DX]! + (after[o + DX]! - before[o + DX]!) * share;
      const offsetZ = before[o + DZ]! + (after[o + DZ]! - before[o + DZ]!) * share;
      h += height * w; hu += height * du; hv += height * dv;
      x += offsetX * w; xu += offsetX * du; xv += offsetX * dv;
      z += offsetZ * w; zu += offsetZ * du; zv += offsetZ * dv;
      ht += (before[o + HT]! + (after[o + HT]! - before[o + HT]!) * share) * w;
      xt += (before[o + DXT]! + (after[o + DXT]! - before[o + DXT]!) * share) * w;
      zt += (before[o + DZT]! + (after[o + DZT]! - before[o + DZT]!) * share) * w;
    }
  }
  out[H * 3] = h; out[H * 3 + 1] = hu; out[H * 3 + 2] = hv;
  out[DX * 3] = x; out[DX * 3 + 1] = xu; out[DX * 3 + 2] = xv;
  out[DZ * 3] = z; out[DZ * 3 + 1] = zu; out[DZ * 3 + 2] = zv;
  out[HT * 3] = ht; out[DXT * 3] = xt; out[DZT * 3] = zt;
}
const weightU = new Float64Array(4), weightV = new Float64Array(4), weightDu = new Float64Array(4), weightDv = new Float64Array(4);
function weights(t: number, out: Float64Array): Float64Array {
  const t2 = t * t, t3 = t2 * t;
  out[0] = (-t3 + 2 * t2 - t) / 2; out[1] = (3 * t3 - 5 * t2 + 2) / 2; out[2] = (-3 * t3 + 4 * t2 + t) / 2; out[3] = (t3 - t2) / 2;
  return out;
}
function derivatives(t: number, out: Float64Array): Float64Array {
  const t2 = t * t;
  out[0] = (-3 * t2 + 4 * t - 1) / 2; out[1] = (9 * t2 - 10 * t) / 2; out[2] = (-9 * t2 + 8 * t + 1) / 2; out[3] = (3 * t2 - 2 * t) / 2;
  return out;
}

const fields = new WeakMap<WaterSpectrum, WaterSpectrumField>();
/** The spectrum's CPU field, built on first use (two M×M mode sets). */
function waterSpectrumField(spectrum: WaterSpectrum): WaterSpectrumField {
  let field = fields.get(spectrum);
  if (!field) fields.set(spectrum, field = new WaterSpectrumField(spectrum));
  return field;
}

const fieldSample = new Float64Array(WATER_SPECTRUM_SAMPLE_SIZE);

/** `WaterSpectrumField.drift` of the spectrum's physics field. */
export function waterSpectrumDrift(spectrum: WaterSpectrum, scale: number, couplingRate: number, out: { x: number; z: number }): { x: number; z: number } {
  return waterSpectrumField(spectrum).drift(scale, couplingRate, out);
}

/**
 * The waves at rest point (x0, z0) and `time` (the large-wave field physics, queries and CPU-displaced meshes read), in
 * `WaterWaveSlot` order (0-10 and 13). Wave Scale `scale` multiplies height and offset; `gain` (with its gradient) is a finite body's bank
 * fade of the offset.
 */
export function evaluateWaterSpectrum(
  spectrum: WaterSpectrum, x0: number, z0: number, time: number, out: Float64Array, scale: number, gain: number, gainX: number, gainZ: number,
): void {
  const field = waterSpectrumField(spectrum);
  field.synthesize(time);
  field.sample(x0, z0, fieldSample);
  const s = fieldSample, q = spectrum.choppiness * scale;
  const dx = q * s[F_DX]!, dz = q * s[F_DZ]!;
  out[0] = scale * s[F_H]!; out[1] = gain * dx; out[2] = gain * dz;
  out[3] = scale * s[F_HX]!; out[4] = scale * s[F_HX + 1]!;
  out[5] = 1 + gain * q * s[F_JXX]! + dx * gainX; out[6] = gain * q * s[F_JXZ]! + dx * gainZ;
  out[13] = gain * q * s[F_JZX]! + dz * gainX; out[7] = 1 + gain * q * s[F_JZZ]! + dz * gainZ;
  out[8] = scale * s[F_HT]!; out[9] = gain * q * s[F_DXT]!; out[10] = gain * q * s[F_DZT]!;
}

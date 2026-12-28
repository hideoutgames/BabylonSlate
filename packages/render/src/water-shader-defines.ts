/**
 * The water nodes' shader defines, sampler and uniform names, and the tuning constants their shader chunks embed.
 * `water-material.ts` re-exports the public names.
 */
import {
  UNITS_PER_METRE, WATER_FFT_CASCADES_MAX, WATER_SPECTRUM_GRAVITY, waterFoamScale, waterFoamThreshold,
  waterSpectrum, waterSpectrumUndrawnVariance, type WaterDefinition, type WaterShadingDetail, type WaterSpectrum,
} from "@haptic/core";

/**
 * World units (6 m) over which an open-water edge (a finite body's bank over no terrain while a terrain field is bound,
 * such as an ocean's outer edge) fades out instead of drawing a shore.
 */
export const OPEN_EDGE_FADE = 6 * UNITS_PER_METRE;
/** World units (2.5 m) over which a body's edge over water-covered terrain (short of the terrain's shoreline) fades out. */
export const OPEN_EDGE_FADE_TERRAIN = 2.5 * UNITS_PER_METRE;
/** World units (40 cm) of depth over which water thins to nothing at a gentle shore (`swShoreSoft`). */
export const SOFT_SHORE_DEPTH = 0.4 * UNITS_PER_METRE;
/** Largest refracted screen shift (pixels of the scene copy) near the camera, and far away, over `REFRACTION_FAR` (6 to 60 m) of view depth. */
export const REFRACTION_SHIFT_PX = [28, 3] as const;
export const REFRACTION_FAR = [6 * UNITS_PER_METRE, 60 * UNITS_PER_METRE] as const;
/**
 * A Water Waves node displaces the rest grid with the FFT spectrum in its vertex shader: the mesh uploads a static rest
 * grid and only the spectrum's textures change. Its block sets this define for the meshes that have a
 * `WaterVertexWaves`; water drawn by a graph without the node keeps CPU-displaced vertices.
 */
export const WATER_GPU_WAVES_DEFINE = "HAPTIC_WATER_GPU_WAVES";
/**
 * The surface blends with other water bodies (`evaluateWaterBlend`): the mesh carries `hapticWaterBlend` per vertex
 * (swell height scale, Gerstner offset scale, ownership margin, colour share of partner 0) and `hapticWaterBlendColors`
 * (colour shares of partners 1 and 2), its bank distance is the blended
 * union shoreline and its rest grid already holds the blended rest height. Compiled only into bodies with neighbours, so
 * water that blends with nothing pays nothing.
 */
export const WATER_BLEND_DEFINE = "HAPTIC_WATER_BLEND";
/**
 * The surface shows its host's waves running on into it (`WaterBlendIndex.host`): per vertex, `hapticWaterBlendWaves` holds
 * how much of its own waves and of the host's its pixels show, and the fragment reads the host's spectrum too where that
 * is any. Compiled only into a body with such a neighbour, never into the host: open water around an Ocean pays nothing.
 */
export const WATER_HOST_WAVES_DEFINE = "HAPTIC_WATER_HOST_WAVES";
/**
 * Set in the scene effects' geometry pass (`isSpatialGeometryPass`), for any Material on water
 * (`WaterCutBlock`). Water writes no normal or reflectivity there, so ambient occlusion and Real-Time Reflections skip
 * its pixels: its per-pixel wave normals do not match the displaced mesh in the depth buffer, so occlusion would darken
 * it in blotches that move with the view, and water draws its own reflections. A Material's geometry writes are
 * opaque, so the surface (not what lies below it) fills the buffers at every angle.
 */
export const WATER_EFFECTS_GEOMETRY_DEFINE = "HAPTIC_WATER_EFFECTS_GEOMETRY";
/**
 * The device-clamped project Water Shading Detail as a level, 0 (Low) to 3 (Ultra), which every water node block sets
 * (`#if HAPTIC_WATER_DETAIL >= n`). It scales only the water nodes' costliest per-pixel terms: Medium drops the four-tap
 * shoreline under the waves (Water Foam's and Water Depth Fade's) and edge foam's two finer noise octaves, Low also the
 * contact foam's tap and pattern. High and Ultra draw every term. Reflections, Refraction, Reflection Steps and FFT
 * Cascades are settings of their own, which it never overrides.
 */
export const WATER_DETAIL_DEFINE = "HAPTIC_WATER_DETAIL";
export const WATER_DETAIL_LEVELS: Readonly<Record<WaterShadingDetail, number>> = { low: 0, medium: 1, high: 2, ultra: 3 };
/** A Custom Material's Water Colors node mixes toward a blending mesh's colour partners (`WaterColorsBlock`). */
export const WATER_NODE_BLEND_DEFINE = "HAPTIC_WATER_NODE_BLEND";
/** Where a water node graph reads `hapticWaterBlend`: its Water Waves node's blend scaling, or its Water Colors node's shares. */
export const WATER_BLEND_ATTRIBUTE_CONDITION = `defined(${WATER_BLEND_DEFINE}) || defined(${WATER_NODE_BLEND_DEFINE})`;
/** A gap between Global Water's outer lines keeps between a third and three times its width as they follow the camera (`gridFollowShift`). */
export const WATER_FOLLOW_STRETCH = 3;
/**
 * Beside water that blends, a Global grid line follows the camera by at most this share of its smaller gap: whichever
 * vertices stay with their blend data, every triangle keeps at least 1 − 4 times it of its area (`blendFollowShift`).
 */
export const WATER_BLEND_FOLLOW_SHARE = 1 / 5;
/** The reflection march's step count define (Reflection Steps, a compile-time loop bound). */
export const SSR_STEPS = "HAPTIC_WATER_SSR_STEPS";
/**
 * Fresnel over which the object reflections fade in below High Water Shading Detail, where the march does not run
 * beneath the first: water mixed by its Fresnel shows at most this share of the object a reflected ray finds.
 */
export const SSR_FRESNEL_FADE = [0.03, 0.06] as const;
/** Binary refinement steps after the march's first hit. */
export const SSR_REFINE_STEPS = 4;
/**
 * Thickness (world units: 20 cm) an object is assumed to have behind its visible surface, base plus a share of the view
 * depth (also well above the copy's half-float depth precision): a reflected ray this far behind a surface still hits it.
 */
export const SSR_THICKNESS = [0.2 * UNITS_PER_METRE, 0.03] as const;
/**
 * How far along the reflected ray (times the eye's distance to the water point) the planar lookup follows it: content
 * that far away moves with half the ray's tilt, the sky (beyond) somewhat less than it should and objects at the
 * waterline somewhat more (within the contact range of an object in the water the reach shortens toward its distance).
 */
export const PLANAR_REACH = 1;
/** Refraction: screen offset per unit of view-space tilt, per metre of water behind the surface, at Refraction 1. */
export const REFRACTION_SHIFT = 1.2;
/** How far the Water Scene Color node's refraction bends of `REFRACTION_SHIFT` and its caps. */
export const WATER_REFRACTION_SCALE = 0.55;
/** Water thickness (world units: 3 m) beyond which the refracted shift stops growing. */
export const REFRACTION_DEPTH_CAP = 3 * UNITS_PER_METRE;
/**
 * The FFT spectrum's cascades (`waterFftForSurface`) every stage samples (`#if HAPTIC_WATER_FFT >= c`): the
 * device-effective FFT Cascades, at least 1. The define follows quality only, never readiness: until the spectrum is
 * ready the shader samples a placeholder at gain 0, which leaves the surface flat, and a spectrum that becomes ready (or
 * is rebuilt) never recompiles the water.
 */
export const WATER_FFT_DEFINE = "HAPTIC_WATER_FFT";
/** The spectrum's displacement (one layer per cascade), which the vertex stage reads. */
export const WATER_FFT_SAMPLER = "hapticWaterFftSampler";
/** (floating origin xyz, 0): positions in the water nodes' programs are relative to it, the pattern and the fields are not. */
export const WATER_ORIGIN_UNIFORM = "hapticWaterNodeOrigin";
/** The foam, caustics and tint pattern (`water-pattern.ts`). */
export const WATER_PATTERN_SAMPLER = "hapticWaterPatternSampler";
/** Texels a side of the pattern. */
export const WATER_PATTERN_TEXELS = 256;
/** The spectrum's surface (one layer per cascade: turbulence, slope and its square), which the fragment reads. */
export const WATER_SURFACE_SAMPLER = "hapticWaterSurfaceSampler";
/** The host's (`WATER_HOST_WAVES_DEFINE`). */
export const WATER_HOST_SAMPLER = "hapticWaterHostSampler";
/**
 * Per cascade c, (1 / patch size, uv offset x, uv offset z, 0): the uv offset is fract(R(−θ_c)·floating origin / patch
 * size) + 0.5 / N from the CPU in float64, so eye-relative rest points sample the world-anchored spectrum without large
 * coordinates.
 */
export const FFT_CASCADE_UNIFORMS = Array.from({ length: WATER_FFT_CASCADES_MAX }, (_, c) => `hapticWaterFftCascade${c}`);
/**
 * Uniforms of the spectrum: `hapticWaterFft` = (Wave Scale while the spectrum is ready, else 0; λ; grid size;
 * the mean squared slope of the waves the grids leave out, `waterUndrawnVarianceOf`) and the cascades'.
 */
export const FFT_UNIFORMS = ["hapticWaterFft", ...FFT_CASCADE_UNIFORMS];
/** The host's spectrum, as `FFT_UNIFORMS`, and its foam terms, as `hapticWaterNodeFoam`. */
export const HOST_FFT_UNIFORMS = FFT_UNIFORMS.map((name) => name.replace("hapticWaterFft", "hapticWaterHost"));
export const WATER_HOST_FOAM_UNIFORM = "hapticWaterHostFoam";
/**
 * Aerial perspective (every look), scaled from the view's far plane so the editor's shorter one and Play's longer one
 * haze alike: water is half hazed (toward the horizon sky) at `WATER_HAZE_HALF` of the range, and a ramp from
 * `WATER_HAZE_EDGE[0]` to `WATER_HAZE_EDGE[1]` of it takes it fully there, so the far clip (and Global Water's own
 * edge, which lies beyond it) never shows as a line. The range is capped at `WATER_HAZE_MAX_RANGE` (8 km), so a very
 * long far plane still hazes at atmospheric distances.
 */
const WATER_HAZE_HALF = 0.4;
const WATER_HAZE_EDGE = [0.75, 0.97] as const;
const WATER_HAZE_MAX_RANGE = 8000 * UNITS_PER_METRE;
/** `hapticWaterHaze` for a far plane: (per-world-unit rate of the exponential haze, ramp start, ramp end, 0) in world units. */
export function waterHazeConstants(far: number, out: Float64Array = new Float64Array(4)): Float64Array {
  const range = Math.min(WATER_HAZE_MAX_RANGE, far > 0 ? far : 1000 * UNITS_PER_METRE);
  out[0] = Math.LN2 / (WATER_HAZE_HALF * range);
  out[1] = range * WATER_HAZE_EDGE[0];
  out[2] = range * WATER_HAZE_EDGE[1];
  out[3] = 0;
  return out;
}
/** Realistic: wavelength-neutral scattering per absorption path unit, on top of each channel's absorption. */
export const TURBIDITY = 1.6;

/**
 * Specular antialiasing: a lobe drawn on a normal that varies across the pixel widens by that variation, the per-axis
 * slope variance a Gaussian pixel filter of this variance (pixels²) sees through the slope's screen derivatives
 * (Toksvig- and Kaplanyan-style), so normal detail the pixel cannot sample densely enough never sparkles into salt.
 */
export const PIXEL_SLOPE_FILTER = 0.15;
/** Caps of that variance (sun lobes widen at most this much from it). */
export const PIXEL_SLOPE_CAP = 0.012;

export const f = (n: number) => n.toFixed(6);
/** A GLSL literal of `metres` in world units (centimetres): the shaders' world positions and depths are world units. */
export const fm = (metres: number) => f(metres * UNITS_PER_METRE);
/** World units per metre as a GLSL literal, for terms tuned in metres (noise scales, absorption, haze). */
export const UPM = f(UNITS_PER_METRE);

const foamThresholds = new WeakMap<WaterSpectrum, { crest: number; scale: number; size: number; cascades: number; value: number }>();
/**
 * `waterFoamThreshold` of an asset on a body of `waveScale` drawn by a `fftSize`-texel, `cascades`-cascade simulation,
 * cached on its spectrum, and finite for the shaders (Crest Foam 0, no whitecaps, is a sum no sea reaches). Shaders
 * compare it to the foam sum divided by `waterFoamScale(waveScale)`.
 */
export function waterFoamThresholdOf(water: WaterDefinition, waveScale = 1, fftSize = 256, cascades = WATER_FFT_CASCADES_MAX): number {
  const spectrum = waterSpectrum(water), scale = waterFoamScale(waveScale);
  let cached = foamThresholds.get(spectrum);
  if (!cached || cached.crest !== water.crestFoam || cached.scale !== scale || cached.size !== fftSize || cached.cascades !== cascades) {
    const value = Math.min(waterFoamThreshold(spectrum, water.crestFoam, { waveScale: scale, fftSize, cascades }), 1e4);
    cached = { crest: water.crestFoam, scale, size: fftSize, cascades, value };
    foamThresholds.set(spectrum, cached);
  }
  return cached.value;
}

const undrawnVariances = new WeakMap<WaterSpectrum, Map<number, number>>();
/** `waterSpectrumUndrawnVariance` of an asset drawn by a `fftSize`-texel, `cascades`-cascade simulation, cached on its spectrum. */
export function waterUndrawnVarianceOf(water: WaterDefinition, fftSize: number, cascades: number): number {
  const spectrum = waterSpectrum(water), key = fftSize * 4 + cascades;
  let known = undrawnVariances.get(spectrum);
  if (!known) undrawnVariances.set(spectrum, known = new Map());
  let value = known.get(key);
  if (value === undefined) known.set(key, value = waterSpectrumUndrawnVariance(spectrum, fftSize, cascades));
  return value;
}

/** FFT-Ocean's foam: coverage per unit of turbulence below the bias. */
export const SPECTRUM_FOAM_SCALE = 2.4;
/**
 * The least `swnEdgeTurbulence` (how far the foam sum lies past the crest threshold): about where calm water lies at the
 * default Crest Foam, so it stays finite when Crest Foam is 0 (no threshold).
 */
export const EDGE_FOAM_CALM = -0.5;

/** Share of the wind sea's peak phase speed at which foam patterns drift downwind, as foam on a real sea does. */
const FOAM_DRIFT_SHARE = 0.03;
/**
 * Velocity (world units per second of water time, world x and z) at which a body's foam patterns drift with its waves: along
 * Wave Direction, `FOAM_DRIFT_SHARE` of the peak wave's phase speed at Wave Speed, scaled by Wave Scale up to 1, so calm
 * water keeps its foam in place. The Water Foam node adds it to the current.
 */
export function waterFoamDrift(water: WaterDefinition, waveScale: number, out: { x: number; z: number }): { x: number; z: number } {
  const speed = FOAM_DRIFT_SHARE * Math.sqrt(WATER_SPECTRUM_GRAVITY * Math.max(water.waveLength, 0) / (2 * Math.PI)) * water.waveSpeed
    * Math.min(1, Math.max(0, waveScale));
  const heading = water.waveDirection * Math.PI / 180;
  out.x = Math.cos(heading) * speed; out.z = Math.sin(heading) * speed;
  return out;
}

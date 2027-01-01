/**
 * GLSL-shaped source chunks of the water nodes' fragment and vertex shading: helpers, refraction, object reflections
 * (screen-space march, planar), the spectrum's surface and its removal cut. `water-shader-source.ts` assembles them.
 */
import { UNITS_PER_METRE, WATER_FFT_CASCADES_MAX } from "@haptic/core";
import { WATER_SCENE_COPY_SKY_DEPTH } from "./water-scene-copy";
import { WATER_FFT_CASCADE_TURNS } from "./water-fft-spectrum";
import { WATER_FIELD_SHORE_RANGE as SHORE } from "./water-field";
import {
  f, fm, UPM, FFT_CASCADE_UNIFORMS, OPEN_EDGE_FADE,
  OPEN_EDGE_FADE_TERRAIN, PIXEL_SLOPE_CAP, PIXEL_SLOPE_FILTER, SOFT_SHORE_DEPTH, SSR_REFINE_STEPS,
  SSR_STEPS, SSR_THICKNESS, TURBIDITY, WATER_BLEND_DEFINE, WATER_DETAIL_DEFINE, WATER_FFT_DEFINE, WATER_FFT_SAMPLER,
  WATER_PATTERN_SAMPLER, WATER_PATTERN_TEXELS, WATER_SURFACE_SAMPLER,
} from "./water-shader-defines";

/**
 * Reads of the pattern (`water-pattern.ts`) for the fragment stage: `swnPattern(m, mx, my, tiles)` at `m` metres, `tiles` of
 * it to the metre, filtered by the pixel's footprint `mx`, `my` (`m`'s screen derivatives, so it may be read inside a
 * branch).
 */
export function patternHelpers(): string {
  return `
vec4 swnPattern(vec2 m, vec2 mx, vec2 my, float tiles) { return textureGrad(${WATER_PATTERN_SAMPLER}, m * tiles, mx * tiles, my * tiles); }
`;
}

/** Tint patterns to the metre: open water varies over tens of metres. */
const TINT_TILES = 0.0053;
/**
 * How open water varies from place to place (about −0.5 to 0.5), for the Water Colors node: read once a vertex, from the
 * pattern's clouds at the world point `m` (metres), at the mip of the mesh's `spacing` there (metres).
 */
export function placeSource(m: string, spacing: string): string {
  return `dot(textureLod(${WATER_PATTERN_SAMPLER}, ${m} * ${f(TINT_TILES)}, max(log2(max(${spacing}, 0.001) * ${f(TINT_TILES * WATER_PATTERN_TEXELS)}), 0.0)).ba, vec2(0.6, 0.4)) - 0.5`;
}

/** Foam patterns to the metre. */
export const FOAM_TILES = 0.7;

/**
 * Foam, for the Water Foam node: each source says how much there is (`share`, 0 to 1), and `swnFoamCover` how much of the
 * water that hides, less where the pattern (`lace`) is thin and never all of it: a soft line rather than a cut-out web.
 *
 * `swnEdgeFoam(x, high)` is the share beside an object or a shore, `x` foam widths away from it: a soft line, gone after
 * about half a width and a little wider where the water stands high (`high`, 0 to 1). `swnShoreFoam(x, t, high)` adds a faint
 * line that washes in.
 */
export function foamHelpers(): string {
  return `
float swnFoamCover(float share, float lace) { return smoothstep(0.0, 1.0, share * 1.5 - (1.0 - lace) * 0.7) * 0.75; }
float swnEdgeFoam(float x, float high) {
  float near = clamp(1.0 - x / (0.7 + 0.6 * high), 0.0, 1.0);
  return near * near * 0.75;
}
float swnShoreFoam(float x, float t, float high) {
  float wash = fract(x * 0.4 + t * 0.085);
  wash = smoothstep(0.0, 0.15, wash) * (1.0 - wash) * (1.0 - wash) * (1.0 - smoothstep(0.8, 2.5, x));
  return max(swnEdgeFoam(x, high), wash * 0.5);
}
`;
}

/**
 * Caustics, for the Water Scene Color node: `swnCaustics(at, deep, foot, t)` is how much more light than on average the
 * waves focus on a point `deep` metres below the surface at `at` (metres of the world; less than 0 where they spread it):
 * the darker of two copies of the pattern's bright lines drifting across each other, which breaks and joins them as waves
 * do. They need some depth to focus and blur out below it; `foot` is the pixel's footprint in metres.
 */
export function causticsHelper(): string {
  return `
float swnCaustics(vec2 at, float deep, float foot, float t) {
  float lod = max(log2(max(foot * 70.0, 0.0001)), 0.0) + deep * 0.3;
  float a = textureLod(${WATER_PATTERN_SAMPLER}, at * 0.29 + vec2(0.043, 0.027) * t, lod).g;
  float b = textureLod(${WATER_PATTERN_SAMPLER}, vec2(at.y, -at.x) * 0.21 + vec2(-0.031, 0.036) * t, lod).g;
  // Less the pattern's own average (which its mips approach), so a bottom keeps its brightness overall.
  float sharp = clamp(1.0 - lod * 0.2, 0.0, 1.0);
  return (min(a, b) - mix(0.3, 0.165, sharp)) * 2.0 * sharp * smoothstep(0.03, 0.5, deep) * exp(-deep * 0.22);
}
`;
}

/**
 * Aerial perspective as `swAir` (0 to 1), from the eye's `distance` and what scene fog leaves of it (`keep`, its factor in
 * linear space, 1 without fog): the scene's haze over the water's own exponential haze, plus a ramp to the far plane, from
 * `haze` (`waterHazeConstants`); none in orthographic views (`ortho` is 1). GLSL-shaped. The Water
 * Reflection node reads it.
 */
export function aerialPerspectiveSource(distance: string, keep: string, ortho: string, haze: string): string {
  return `
float swAirOn = 1.0 - ${ortho};
float swAir = 1.0 - (1.0 - (1.0 - exp(-${distance} * ${haze}.x)) * ${keep} * swAirOn) * (1.0 - smoothstep(${haze}.y, ${haze}.z, ${distance}) * swAirOn);`;
}

/**
 * How far the far sea becomes a level mirror of the horizon sky and melts into it, as `swHaze`, from `swAir` and how
 * grazing the view is (`graze`, 1 − the view direction's height). The shading normal flattens by its square and the
 * Fresnel rises to 1 with it. GLSL-shaped. The Water Reflection node reads it.
 */
export function horizonHazeSource(graze: string): string {
  return `
// Toward the horizon the far sea becomes a level mirror of the horizon sky and melts into it.
float swHaze = 1.0 - (1.0 - swAir * smoothstep(0.3, 0.85, ${graze})) * (1.0 - smoothstep(0.98, 0.9985, ${graze}));`;
}

/**
 * Beside the silhouette of something in front of the water, the copy texel holds that object (a downsampled texel's
 * nearest depth, a multisampled pixel's one sample): there the copy is not what lies behind this point. The farthest
 * neighbouring texel that does lie behind the water stands in for it (its colour and depth, one copy texel away, written
 * into `uv` and `sceneZ`), so silhouettes keep refracting instead of dropping a texel-wide outline back to the blended
 * surface. `base` is the fragment's own copy uv, which `uv` equals there (nothing in front of the water bends the
 * lookup), and `waterZ` the water's view depth. Its depths are the fragment's copy neighbourhood (`swCopyNear`), which
 * Water Depth Fade loads on every fragment: with both nodes, the fallback adds no texture loads, so it runs at every
 * Water Shading Detail. GLSL-shaped; reads the copy helpers. The Water Scene Color node reads it.
 */
export function silhouetteFallbackSource(uv: string, base: string, sceneZ: string, waterZ: string): string {
  return `
if (${sceneZ} < ${waterZ}) {
  vec3 swBehind = swCopyBehind(${base}, ${waterZ}, ${sceneZ});
  ${uv} = ${base} + swBehind.xy * swSceneTexelUv();
  ${sceneZ} = swBehind.z;
}`;
}

/**
 * The four-tap shoreline: where `cond` holds (known terrain under waves), the local world-space shoreline distance as
 * the displaced depth `depth` over the terrain slope, written into `shore` (a variable holding the stored rest
 * distance), and the slope as `swShoreSlope` (1, steep, where clamped or unmeasured), which sizes the soft shore.
 * Central differences one cell apart around the field uv `uv` keep the slope continuous (a bilinear field's own gradient
 * steps at every cell); they read the fine depth (2 cm steps) through `tap` (a field tap at an explicit level, legal in
 * the branch). Where a tap is clamped beyond the fine range (a floor deeper than any trough reaches, or land above the
 * highest crest) the waves cannot move the shoreline, so the stored rest distance stands: steep coasts keep their
 * shoreline, and the full-range depth's 16 cm steps never read as slopes (over a gentle deep floor they drew contour
 * rings of shore foam). Only real terrain takes this path: cells extended past an underwater landscape edge (alpha ramp)
 * have no floor slope to measure. Below High Water Shading Detail (`HAPTIC_WATER_DETAIL` under 2) the stored rest distance
 * stands everywhere, without the four taps, and the shore counts as steep. GLSL-shaped; reads `U.hapticWaterFieldStep` and
 * `U.hapticWaterFieldBounds`. The water nodes share it.
 */
export function shorelineSource(o: { tap: string; uv: string; cond: string; depth: string; shore: string }): string {
  return `
float swShoreSlope = 1.0;
#if ${WATER_DETAIL_DEFINE} >= 2
if (${o.cond}) {
  vec2 swFieldStep = U.hapticWaterFieldStep.xy;
  vec4 swTapE = ${o.tap}(${o.uv} + vec2(swFieldStep.x, 0.0));
  vec4 swTapW = ${o.tap}(${o.uv} - vec2(swFieldStep.x, 0.0));
  vec4 swTapN = ${o.tap}(${o.uv} + vec2(0.0, swFieldStep.y));
  vec4 swTapS = ${o.tap}(${o.uv} - vec2(0.0, swFieldStep.y));
  vec2 swCellSize = max(swFieldStep / U.hapticWaterFieldBounds.zw, vec2(0.000001));
  vec2 swTerrainSlope = vec2(swTapE.b - swTapW.b, swTapN.b - swTapS.b) * (U.hapticWaterFieldStep.z * 0.5) / swCellSize;
  float swFineClamped = max(smoothstep(0.93, 0.99, max(max(swTapE.b, swTapW.b), max(swTapN.b, swTapS.b))),
    1.0 - smoothstep(0.01, 0.07, min(min(swTapE.b, swTapW.b), min(swTapN.b, swTapS.b))));
  ${o.shore} = mix(clamp(${o.depth} / max(length(swTerrainSlope), 0.001), ${f(SHORE[0])}, ${f(SHORE[1])}), ${o.shore}, swFineClamped);
  swShoreSlope = mix(length(swTerrainSlope), 1.0, swFineClamped);
}
#endif`;
}

/**
 * What meets the water from the terrain and the body's edges, as `swBank` (bank distance, capped by the terrain's
 * shoreline), `swDepth` (the bottom estimate: a shelving bank capped by the body's depth, or the terrain where it is
 * known), `swEdgeFade` (the water thins out over its last few centimetres, crisp at walls and cliffs) and `swOpenFade`
 * (open-water edges, an ocean's outer edge or a lake drawn smaller than its basin, fade out instead of foaming), from
 * the terrain field's known-terrain weight `known`, its `on` weight and shoreline `shore`, the terrain's depth below the
 * surface `terrainDepth` and its slope `slope`, and the body's bank distance `bank` and depth `body`. GLSL-shaped; reads
 * `U.hapticWaterFieldInfo`. The water nodes share it.
 */
export function waterEdgeSource(o: { known: string; on: string; shore: string; terrainDepth: string; slope: string; bank: string; body: string }): string {
  return `
float swFieldShore = mix(${f(SHORE[1])}, ${o.shore}, ${o.on});
float swKnown = ${o.known};
float swOpenEdge = U.hapticWaterFieldInfo.x * (1.0 - smoothstep(0.0, 0.1, swKnown));
float swOpenAny = max(swOpenEdge, swKnown * smoothstep(${fm(0.5)}, ${fm(2.5)}, swFieldShore - max(0.0, ${o.bank})));
float swOpenW = mix(${f(OPEN_EDGE_FADE_TERRAIN)}, ${f(OPEN_EDGE_FADE)}, swOpenEdge);
float swBankV = mix(${o.bank}, max(${o.bank}, ${f(SHORE[1])}), swOpenAny);
float swOpenFade = mix(1.0, smoothstep(0.0, swOpenW, ${o.bank}), swOpenAny);
float swShoreSoft = mix(1.0, smoothstep(0.0, mix(${f(SOFT_SHORE_DEPTH)}, ${fm(0.06)}, smoothstep(0.35, 1.0, ${o.slope})), ${o.terrainDepth}), swKnown);
float swBank = min(min(max(0.0, swBankV), max(0.0, swFieldShore)), ${f(SHORE[1])});
float swBodyDepth = max(${fm(0.01)}, ${o.body});
float swDepth = mix(swBodyDepth * (1.0 - exp(-swBank * 0.35 / swBodyDepth)), max(0.0, ${o.terrainDepth}), swKnown);
float swEdgeFade = smoothstep(0.0, ${fm(0.2)}, swBank + ${fm(0.02)}) * swShoreSoft;`;
}

/**
 * The view's planar mirror seen along `ray` from `position` (render space, as is `eye`), into `out` (linear colour,
 * coverage), with the mirror's (on, display-encoded, reach) in `planar` and its view-projection in `matrix`; `object`
 * is the distance to the nearest object in the water, within the contact range `range`. GLSL-shaped; reads
 * `swPlanarTexel` and decodes with `SW_TO_LINEAR`. The Water Reflection node reads it.
 */
export function planarLookupSource(position: string, eye: string, ray: string, object: string, range: string, planar: string, matrix: string, out: string): string {
  return `
  float swPlanarReach = length(${eye} - ${position}) * ${planar}.z;
  // Beside an object standing in the water (within the contact range), what this point mirrors is mostly that object, a
  // short way along the ray: the lookup follows the ray only about as far as the object is, so the object's reflection
  // meets it at the waterline instead of swinging with the full tilt.
  swPlanarReach = mix(min(swPlanarReach, ${object} * 2.0), swPlanarReach, smoothstep(0.5, 1.0, ${object} / max(${range}, ${fm(0.001)})));
  vec4 swPlanarClip = ${matrix} * vec4(${position} + ${ray} * swPlanarReach, 1.0);
  vec2 swPlanarUv = swPlanarClip.xy / max(swPlanarClip.w, 0.000001) * 0.5 + vec2(0.5);
  // The tilt can carry the lookup past the mirrored view's edge, where the clamped target would smear its border texels
  // across the water: it is pulled back along the tilt toward this fragment's own mirror point (inside the view) until
  // it lies within the target.
  vec4 swPlanarClip0 = ${matrix} * vec4(${position}, 1.0);
  vec2 swPlanarUv0 = clamp(swPlanarClip0.xy / max(swPlanarClip0.w, 0.000001) * 0.5 + vec2(0.5), vec2(0.0), vec2(1.0));
  vec2 swPlanarD = swPlanarUv - swPlanarUv0;
  vec2 swPlanarRoom = mix(swPlanarUv0, vec2(1.0) - swPlanarUv0, step(vec2(0.0), swPlanarD)) / max(abs(swPlanarD), vec2(0.000001));
  swPlanarUv = swPlanarUv0 + swPlanarD * clamp(min(swPlanarRoom.x, swPlanarRoom.y), 0.0, 1.0);
  vec4 swPlanarHit = swPlanarTexel(swPlanarUv);
  // A see-through part drawn over a solid one adds its alpha to that one's 1, which a half-float target keeps.
  swPlanarHit.a = min(swPlanarHit.a, 1.0);
  vec3 swPlanarColor = swPlanarHit.rgb / max(swPlanarHit.a, 0.001);
  // A point behind the mirrored camera has no projection (its uv would clamp to an edge texel): the sky stays.
  ${out} = vec4(mix(swPlanarColor, SW_TO_LINEAR(swPlanarColor), ${planar}.y), swPlanarHit.a * step(0.000001, swPlanarClip.w));`;
}

/** `code` only when the spectrum's cascade `cascades` is compiled in; every directive on its own line. */
export const ifFft = (code: string, cascades: number) => `\n#if ${WATER_FFT_DEFINE} >= ${cascades}${code}\n#endif`;

/** The spectrum's taps in the vertex stage, at an explicit level: its displacement and, for a vertex normal, its surface. */
export function fftHelpers(): string {
  return `
vec4 swFftTapLod(vec2 uv, float layer, float lod) { return textureLod(${WATER_FFT_SAMPLER}, vec3(uv, layer), lod); }
vec4 swSurfaceTapLod(vec2 uv, float layer, float lod) { return textureLod(${WATER_SURFACE_SAMPLER}, vec3(uv, layer), lod); }
`;
}

/** Cosine and sine of cascade `c`'s texture-frame turn (`WATER_FFT_CASCADE_TURNS`). */
const fftTurn = (c: number) => [Math.cos(WATER_FFT_CASCADE_TURNS[c]!), Math.sin(WATER_FFT_CASCADE_TURNS[c]!)] as const;
/** A world X/Z vector in cascade `c`'s turned frame, R(−θ)·v (unchanged for the unturned first cascade). */
export function fftTurnIn(c: number, v: string): string {
  const [cos, sin] = fftTurn(c);
  return c === 0 ? v : `vec2(dot(${v}, vec2(${f(cos)}, ${f(sin)})), dot(${v}, vec2(${f(-sin)}, ${f(cos)})))`;
}
/**
 * The screen-space march (`HAPTIC_WATER_SSR`). The reflected ray runs from
 * the eye-relative surface point until the march distance (`hapticWaterScreen.w`), the screen edge or just short of
 * the eye; samples are evenly spaced on screen along it, with depth interpolated perspective-correctly (also exact for
 * orthographic views): one per copy texel the ray crosses, at most `HAPTIC_WATER_SSR_STEPS` (a far ray converging on the
 * horizon crosses a few).
 * - A sample is a hit when the ray lies behind the copy's depth there and crossed that depth during the step, not
 *   when it passes behind something in front of the whole step.
 * - When the ray only passes the depth the previous sample saw while this sample sees something farther (the far
 *   side of a face, such as the top of a wall, shorter on screen than one step), one probe where the ray reached
 *   that depth catches it.
 * - Bisection refines the hit, taken where the depth gaps at its bracketing samples interpolate to zero (so it never
 *   depends on where the steps fell). It stands where the surface behind which the ray passed lies within the depths the
 *   ray has between those samples, or up to `SSR_THICKNESS` in front of them, and takes its texel's colour: a ray that
 *   passes far behind a silhouette misses (the sky stays). A downsampled copy (below full resolution) averages each texel's colour but keeps its
 *   nearest depth, so a silhouette texel blends the object with what lies behind it: the hit then takes the colour
 *   of the neighbouring texel away from the farther side (four depth loads and one texel load, only on a hit). The
 *   hit fades out over the outer half of the thickness rather than ending in a step, so the copy's silhouette texels
 *   feather a reflected outline instead of tearing it into stair-stepped fragments.
 * Hits fade toward the screen edge and the end of the march; one whose scene point lies under the water plane is
 * rejected (the copy holds submerged geometry), and hits fade in over the first quarter metre above it, so a beach
 * meeting the water reflects no stair-stepped edge of the copy's texels along its waterline. Returns linear colour and
 * coverage.
 */
export function marchSource(): string {
  const steps = SSR_STEPS, refine = SSR_REFINE_STEPS, base = f(SSR_THICKNESS[0]), slope = f(SSR_THICKNESS[1]);
  return `
float swMarchAt(float swC0w, float swC1w, float swU) { return swU * swC0w / max(swU * swC0w + (1.0 - swU) * swC1w, 0.000001); }
vec4 swMarch(vec3 swOrigin, vec3 swRay) {
  vec4 swC0 = viewProjection * vec4(swOrigin, 1.0);
  vec4 swDir = viewProjection * vec4(swRay, 0.0);
  float swLength = min(hapticWaterScreen.w, 0.9 * swC0.w / max(-swDir.w, 0.00001));
  vec4 swC1 = swC0 + swDir * swLength;
  vec2 swN0 = swC0.xy / swC0.w;
  vec2 swN1 = swC1.xy / swC1.w;
  vec2 swSpan = swN1 - swN0;
  vec2 swSide = mix(vec2(-1.0), vec2(1.0), step(vec2(0.0), swSpan));
  vec2 swExit = (swSide - swN0) / (max(abs(swSpan), vec2(0.00001)) * swSide);
  float swEnd = clamp(min(swExit.x, swExit.y), 0.0, 1.0);
  float swZ0 = (view * vec4(swOrigin, 1.0)).z;
  float swForward = sign(swZ0);
  float swD0 = swZ0 * swForward;
  float swD1 = (view * vec4(swOrigin + swRay * swLength, 1.0)).z * swForward;
  float swPrevU = 0.0;
  float swPrevZ = swD0;
  float swPrevScene = ${f(WATER_SCENE_COPY_SKY_DEPTH * UNITS_PER_METRE)};
  float swA = 0.0;
  float swB = -1.0;
  // Depth gaps (ray minus scene) at A, in front of the surface, and B, behind it.
  float swDA = -1.0;
  float swDB = 0.0;
  // As many samples as the ray crosses copy texels on screen, at most the steps: samples closer than a texel read the
  // same depth, and the hit is solved from the bracketing gaps, so more would find nothing more.
  float swSteps = clamp(ceil(length((swN1 - swN0) * swEnd * 0.5 / swSceneTexelUv())), 1.0, float(${steps}));
  for (int swI = 1; swI <= ${steps}; swI++) {
    if (float(swI) > swSteps) { break; }
    float swU = swEnd * float(swI) / swSteps;
    float swRayZ = mix(swD0, swD1, swMarchAt(swC0.w, swC1.w, swU));
    float swSceneZ = swSceneDepth(mix(swN0, swN1, swU) * 0.5 + 0.5);
    float swThick = ${base} + ${slope} * swRayZ;
    if (swRayZ > swSceneZ) {
      if (swSceneZ > swPrevZ - swThick) { swA = swPrevU; swB = swU; swDA = swPrevZ - swPrevScene; swDB = swRayZ - swSceneZ; break; }
    } else if (swRayZ > swPrevScene && swPrevZ <= swPrevScene) {
      float swProbeU = swMarchAt(swC1.w, swC0.w, clamp((swPrevScene - swD0) / max(swD1 - swD0, 0.000001), 0.0, 1.0));
      float swProbeD = swPrevScene - swSceneDepth(mix(swN0, swN1, swProbeU) * 0.5 + 0.5);
      if (abs(swProbeD) < swThick) { swA = swPrevU; swB = swProbeU; swDA = swPrevZ - swPrevScene; swDB = swProbeD; break; }
    }
    swPrevU = swU;
    swPrevZ = swRayZ;
    swPrevScene = swSceneZ;
  }
  if (swB < 0.0) { return vec4(0.0); }
  for (int swJ = 0; swJ < ${refine}; swJ++) {
    float swM = 0.5 * (swA + swB);
    float swMidD = mix(swD0, swD1, swMarchAt(swC0.w, swC1.w, swM)) - swSceneDepth(mix(swN0, swN1, swM) * 0.5 + 0.5);
    if (swMidD > 0.0) { swB = swM; swDB = swMidD; } else { swA = swM; swDA = swMidD; }
  }
  // The hit is where the depth gaps at A and B interpolate to zero: on a continuous surface the ray meets it there.
  float swCross = mix(swA, swB, clamp(swDA / min(swDA - swDB, -0.000001), 0.0, 1.0));
  vec2 swUv = mix(swN0, swN1, swCross) * 0.5 + 0.5;
  float swS = swMarchAt(swC0.w, swC1.w, swCross);
  float swRayZ = mix(swD0, swD1, swS);
  float swThickHit = ${base} + ${slope} * swRayZ;
  // How far the surface at B lies in front of the ray's whole stretch from A to B: not at all where the ray went through
  // it. Against the ray's depth at one point instead, the ray's own change over a texel counts, on a distant slope more
  // than the thickness, and the slope's reflection fell apart into rings.
  float swFront = mix(swD0, swD1, swMarchAt(swC0.w, swC1.w, swA)) - mix(swD0, swD1, swMarchAt(swC0.w, swC1.w, swB)) + swDB;
  vec4 swHit = swSceneTexel(swUv);
  vec2 swTexel = swSceneTexelUv();
  if (swTexel.x > hapticWaterScreen.x * 1.01) {
    // A downsampled copy keeps each texel's nearest depth but averages its colour: at a silhouette the texel blends
    // the object with what lies behind it, so the colour comes from the neighbour away from the farther side.
    float swFar = swHit.a + swThickHit;
    vec2 swAway = vec2(
      step(swFar, swSceneDepth(swUv - vec2(swTexel.x, 0.0))) - step(swFar, swSceneDepth(swUv + vec2(swTexel.x, 0.0))),
      step(swFar, swSceneDepth(swUv - vec2(0.0, swTexel.y))) - step(swFar, swSceneDepth(swUv + vec2(0.0, swTexel.y))));
    if (dot(swAway, swAway) > 0.0) {
      vec4 swInner = swSceneTexel(swUv + swAway * swTexel);
      if (abs(swInner.a - swHit.a) < swThickHit) { swHit = vec4(swInner.rgb, swHit.a); }
    }
  }
  vec3 swEye = vEyePosition.xyz;
  vec3 swPoint = swOrigin + swRay * (swLength * swS);
  float swSceneY = swEye.y + (swPoint.y - swEye.y) * swHit.a / max(swRayZ, 0.000001);
  vec2 swEdge = min(swUv, vec2(1.0) - swUv);
  float swFade = smoothstep(0.0, 0.06, min(swEdge.x, swEdge.y)) * (1.0 - smoothstep(0.7, 1.0, swS)) * smoothstep(swOrigin.y - ${fm(0.05)}, swOrigin.y + ${fm(0.25)}, swSceneY)
    * (1.0 - smoothstep(swThickHit * 0.5, swThickHit, swFront));
  return vec4(swHit.rgb, swFade);
}`;
}

/**
 * The spectrum's tap for the fragment stage, `swSurfaceTap`: everything a pixel shades a cascade by, sampled with implicit
 * derivatives so its mips filter far water (slope into slope variance, foam into its average) instead of aliasing. Only
 * called from the shader's top level (uniform control flow), as implicit derivatives require. The caller declares the
 * sampler.
 */
export function spectrumHelpers(): string {
  return `
vec4 swSurfaceTap(vec2 uv, float layer) { return texture(${WATER_SURFACE_SAMPLER}, vec3(uv, layer)); }
`;
}

/**
 * What shallow water lets through, declared as `out` (a vec3): the light from what lies `depth` world units below, seen at
 * `nDotV` across the surface, down and back through the water by Snell's law, per channel absorbed by `absorb`
 * (`waterAbsorption`, its path capped at `pathCap`) and evenly by turbidity, over Depth Color Distance `distance`; none
 * beyond 0.85 of it.
 */
export function transmittanceSource(depth: string, nDotV: string, distance: string, absorb: string, pathCap: string, out: string): string {
  return `
float ${out}CosT = sqrt(1.0 - (1.0 - ${nDotV} * ${nDotV}) * 0.5625);
float ${out}Path = ${depth} * (1.0 + 1.0 / ${out}CosT) / (${distance} * 5.0);
float ${out}Visible = 1.0 - smoothstep(0.35, 0.85, ${depth} / ${distance});
vec3 ${out} = exp(-min(${out}Path, ${pathCap}) * ${absorb} - vec3(${out}Path * ${f(TURBIDITY)})) * ${out}Visible;`;
}

/** FFT-Ocean's far roughness: normal detail its mips average away. */
export const WATER_FAR_ROUGHNESS = 0.31;
/** FFT-Ocean's distance gloss: roughness reaches halfway to `WATER_FAR_ROUGHNESS` at 1 / this many world units (227 m). */
export const WATER_GLOSS_FALLOFF = 0.0044 / UNITS_PER_METRE;

/**
 * How much of the slope variance no pixel resolves goes into the reflection's roughness. A lobe as wide as all of it turns
 * the far sea matte: the waves an eye still tells apart there, though a pixel does not, keep some of the sparkle.
 */
export const WATER_LOST_SLOPE_SHARE = 0.25;
/** The same for the lights' highlights, which glint off more of the waves: with less, a coarse grid's water glints like plastic. */
export const WATER_GLINT_SLOPE_SHARE = 0.5;

/**
 * FFT-Ocean's reflectance, declared as `out`: the environment BRDF of a facet at `roughness` seen at `nDotV` (Karis's fit
 * of the split-sum table, F0 = 0.02), so rough far water at grazing angles reflects less than a mirror would.
 */
export function fresnelSource(roughness: string, nDotV: string, out: string): string {
  return `
vec4 ${out}R = ${roughness} * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
float ${out}A = min(${out}R.x * ${out}R.x, exp2(-9.28 * ${nDotV})) * ${out}R.x + ${out}R.y;
vec2 ${out}Ab = vec2(-1.04, 1.04) * ${out}A + ${out}R.zw;
float ${out} = clamp(0.02 * ${out}Ab.x + ${out}Ab.y, 0.0, 1.0);`;
}

/**
 * How much of the sky a reflected ray keeps, declared as `out`: a ray leaving below the horizon (`rayY`, its unlifted
 * height) would meet other water, which reflects less than the sky above it: `least` of it. Seen from below (`viewY` < 0)
 * it keeps all.
 */
export function reflectionKeepSource(rayY: string, viewY: string, least: string, out: string): string {
  return `
float ${out} = mix(1.0, ${least}, smoothstep(0.0, -0.2, ${rayY}) * step(0.0, ${viewY}));`;
}

/**
 * Slope-variance roughness, declared as `out` (GGX roughness) with its variance per axis `${out}Var`: Roughness
 * (`roughNear`) widened by the mean squared slope a pixel does not resolve (`lost`: the waves' own, or the distance gloss
 * without them), plus the shading normal's (`normal`) own variation across the pixel (specular antialiasing), so far sun
 * glints break up instead of aliasing. Under the horizon haze (`haze`) the water is a level mirror, and the variance drops
 * away.
 */
export function slopeVarianceSource(normal: string, lost: string, roughNear: string, haze: string, out: string): string {
  return `
vec2 ${out}Slope = ${normal}.xz / max(${normal}.y, 0.1);
vec2 ${out}Dx = dFdx(${out}Slope);
vec2 ${out}Dy = dFdy(${out}Slope);
float ${out}Pixel = min((dot(${out}Dx, ${out}Dx) + dot(${out}Dy, ${out}Dy)) * ${f(PIXEL_SLOPE_FILTER / 2)}, ${f(PIXEL_SLOPE_CAP)});
float ${out}Var = (${lost} * 0.5 + ${out}Pixel) * (1.0 - 0.97 * ${haze});
float ${out} = sqrt(sqrt(min(${roughNear} * ${roughNear} * ${roughNear} * ${roughNear} + 2.0 * ${out}Var, 1.0)));`;
}

/**
 * Lifts the reflected ray `ray` (a variable, changed in place; normalize it after) above the horizon with a smooth
 * floor, so the water never mirrors more water. Seen from below (`viewY` < 0) it stays.
 */
export function horizonLiftSource(ray: string, viewY: string): string {
  return `
float ${ray}LiftA = 60.0 * (0.03 - ${ray}.y);
${ray}.y = mix(${ray}.y, ${ray}.y + (max(${ray}LiftA, 0.0) + log(1.0 + exp(-abs(${ray}LiftA)))) / 60.0, step(0.0, ${viewY}));`;
}

/**
 * FFT-Ocean's subsurface light, declared as `out` (a float): light scattered through the crests of the small waves
 * (`crest`, their height in world units over the swell, read in metres) toward a viewer (`view`, toward the eye) facing the sun (`sun`, toward
 * it) across the wave (`normal`), times Subsurface (`strength`) and the spectrum's readiness (`ready`). Only crests lit
 * from behind glow: looking down or away from the sun, the light leaves the water toward the sun instead.
 */
export function subsurfaceSource(sun: string, view: string, normal: string, crest: string, strength: string, ready: string, out: string): string {
  return `
vec3 ${out}V = ${view};
float ${out}H = clamp(dot(${out}V, normalize(${normal} + ${sun})), 0.0, 1.0);
float ${out}Back = clamp(0.5 - 0.5 * dot(${out}V, ${sun}), 0.0, 1.0);
float ${out} = ${out}H * ${out}H * ${out}H * ${out}H * ${out}H * 4.5 * ${out}Back * ${out}Back * ${strength}
  * max(${crest} / ${UPM} + 0.261, 0.0) / 4.7 * clamp(${ready}, 0.0, 1.0);`;
}

/** FFT-Ocean's distance LOD: cascade c > 0 fades by `SPECTRUM_LOD_SCALE` · its patch over the eye distance. */
export const SPECTRUM_LOD_SCALE = 7.13;
/** Eye distances, in first-cascade patches, over which whitecaps fade out before their repeat would show. */
export const FOAM_FAR_PATCHES = [6, 16] as const;

/** Cascade `c`'s weight at an eye distance (`distance`, a GLSL expression), from its uniform `cascade` (`SPECTRUM_LOD_SCALE`). */
export const spectrumFade = (c: number, cascade: string, distance: string) =>
  c === 0 ? "1.0" : `clamp(${f(SPECTRUM_LOD_SCALE)} / max(${cascade}.x * ${distance}, 0.000001), 0.0, 1.0)`;

/**
 * The spectrum's displacement in the vertex stage: every cascade's (Dx, H, Dz) at this vertex's rest point, read at the
 * mip that matches the mesh spacing (so a coarse grid takes each cascade's filtered average, never an aliased sample) and
 * faded with eye distance (`distance`, a GLSL expression) by FFT-Ocean's LOD (`SPECTRUM_LOD_SCALE`): small cascades stop
 * moving far geometry the eye cannot resolve. Height scales by `hapticWaterFft.x` (Wave Scale while the spectrum is ready,
 * else 0: flat until the first dispatch), the offset also by λ (`.y`); the bank fade and blending then scale them. Also
 * leaves the crests' height, `swvCrest`, that subsurface light glows through (`subsurfaceSource`): the small waves' over
 * the swell, and every cascade's slope summed in `swvG` for `spectrumNormalSource`.
 */
export function spectrumVertexSource(distance: string): string {
  const cascades = Array.from({ length: WATER_FFT_CASCADES_MAX }, (_, c) => {
    const code = `
vec4 swvSc${c} = U.${FFT_CASCADE_UNIFORMS[c]};
float swvSw${c} = ${spectrumFade(c, `swvSc${c}`, "swvDist")};
float swvSm${c} = max(0.0, log2(max(swvSpacing * swvSc${c}.x * swvSp.z, 1.0)));
vec2 swvSu${c} = ${fftTurnIn(c, "swvRest")} * swvSc${c}.x + swvSc${c}.yz;
vec4 swvSa${c} = swFftTapLod(swvSu${c}, ${f(c)}, swvSm${c}) * swvSw${c};
swvH += swvSa${c}.y;
swvCrest += ${c === 0 ? "0.2 * " : ""}swvSa${c}.y;
swvD += swvSa${c}.xz;
swvG += swSurfaceTapLod(swvSu${c}, ${f(c)}, swvSm${c}).yz * swvSw${c};`;
    return c === 0 ? code : ifFft(code, c + 1);
  }).join("");
  return `
vec4 swvSp = U.hapticWaterFft;
float swvDist = max(${distance}, ${fm(0.001)});
float swvCrest = 0.0;
vec2 swvG = vec2(0.0);${cascades}
swvH = swvH * swvSp.x;
swvCrest = swvCrest * swvSp.x;
swvD = swvD * (swvSp.x * swvSp.y);`;
}

/**
 * The displaced surface's normal `swvNormal`, from the slopes `spectrumVertexSource` summed: scaled by Wave Scale and
 * the blend's height share, over the mesh's base normal.
 */
export function spectrumNormalSource(): string {
  return `
float swvHs = 1.0;
#ifdef ${WATER_BLEND_DEFINE}
swvHs = A.hapticWaterBlend.x;
#endif
vec2 swvSlope = swvG * (swvSp.x * swvHs);
vec3 swvBase = A.hapticWaterBaseNormal;
vec3 swvNormal = normalize(vec3(swvBase.x / max(swvBase.y, 0.001) - swvSlope.x, 1.0, swvBase.z / max(swvBase.y, 0.001) - swvSlope.y));`;
}

export const REMOVAL_HELPER = `
float swRemoval(mat4 inv, vec4 shape, vec3 p) {
  if (shape.x < 0.5) { return 1.0; }
  vec3 q = (inv * vec4(p, 1.0)).xyz;
  vec3 h = shape.yzw;
  if (shape.x < 1.5) {
    vec3 d = abs(q) - h;
    return length(max(d, vec3(0.0))) + min(max(d.x, max(d.y, d.z)), 0.0);
  }
  if (shape.x < 2.5) { return length(q) - h.x; }
  if (shape.x < 3.5) {
    vec2 c = vec2(length(q.xz) - h.x, abs(q.y) - h.y);
    return min(max(c.x, c.y), 0.0) + length(max(c, vec2(0.0)));
  }
  float swStraight = max(0.0, h.y - h.x);
  return length(vec3(q.x, q.y - clamp(q.y, -swStraight, swStraight), q.z)) - h.x;
}
`;

export const WATER_REMOVAL_SLOTS = 4;


/**
 * Assembled water shader source: the Water Waves node's sources and the Water Cut block's blend cull, from the
 * GLSL-shaped chunks.
 */
import { MAX_WATER_BLEND_DISTANCE, UNITS_PER_METRE, WATER_FFT_CASCADES_MAX, WATER_FOAM_WEIGHTS } from "@haptic/core";
import { SHADING_SLOPE_CAP } from "./water-fft-spectrum";
import {
  fftHelpers, fftTurnIn, FOAM_FAR_PATCHES, ifFft, spectrumFade, spectrumHelpers, spectrumNormalSource, spectrumVertexSource,
  subsurfaceSource,
} from "./water-shader-chunks";
import {
  EDGE_FOAM_CALM, f, fm, FFT_CASCADE_UNIFORMS, FFT_UNIFORMS, HOST_FFT_UNIFORMS, SPECTRUM_FOAM_SCALE, WATER_BLEND_DEFINE, WATER_GPU_WAVES_DEFINE,
  WATER_BLEND_FOLLOW_SHARE, WATER_FOLLOW_STRETCH, WATER_HOST_FOAM_UNIFORM, WATER_HOST_SAMPLER, WATER_HOST_WAVES_DEFINE,
} from "./water-shader-defines";

/**
 * Vertex stage of `HAPTIC_WATER_GPU_WAVES`, at CUSTOM_VERTEX_UPDATE_WORLDPOS: the spectrum's displacement
 * (`spectrumVertexSource`) at this vertex's world rest point. The rest grid carries its mesh spacing in
 * `hapticWaterData.x` (the spectrum's mip) and its bank distance in `.y` (the finite-body fade of the horizontal offset).
 * Writes the displaced world position (the clip position, fog, shadows and clip planes follow it) and leaves the height
 * and offset for the varyings in `swvH` / `swvD`, so the fragment finds its rest point and contacts see the rendered
 * height. `hapticWaterGridOffset` (xyz) is the world-space translation of the rest grid since its positions were uploaded
 * (Global Water's recentre, `waterGridOffset`): it is added before the rest point is taken, so the spectrum and bank terms
 * all see the translated grid. So is what the vertex's grid lines follow the camera by (`hapticWaterGridFollow`,
 * `gridFollow`), from its uploaded local X/Z `swvLocal` through the world matrix `swvWorld` (the block declares both);
 * a vertex carrying a neighbour's blend data (its margin below the cap every open one has) stays where they were
 * evaluated. The cube root in a blending program is never taken of zero (a dense vertex's distance), which a driver
 * may answer as it likes; the limit there is zero either way. GLSL-shaped: `A.` attributes and `U.` uniforms are bound by `bindVertexSource`. It also
 * leaves `swvNormal` (`spectrumNormalSource`); `distance` is the eye-distance expression the spectrum's LOD reads.
 */
function vertexWaveSource(distance: string): string {
  return `
#ifdef ${WATER_GPU_WAVES_DEFINE}
float swvSpacing = A.hapticWaterData.x;
vec2 swvOut = max(abs(swvLocal) - U.hapticWaterGridFollow.zw, vec2(0.0));
vec2 swvSide = step(vec2(0.0), swvLocal) * 2.0 - 1.0;
vec2 swvFree = vec2(swvOut.y * ${f(WATER_FOLLOW_STRETCH - 1)}, 0.0);
vec2 swvShift = swvSide * clamp(swvSide * U.hapticWaterGridFollow.xy, -max(swvOut * ${f(1 - 1 / WATER_FOLLOW_STRETCH)}, swvFree), max(swvOut * ${f(WATER_FOLLOW_STRETCH - 1)}, swvFree));
#ifdef ${WATER_BLEND_DEFINE}
vec4 swvRows = U.hapticWaterGridBlend;
vec2 swvRoot = pow(max(swvOut, vec2(${f(1e-6)})), vec2(${f(1 / 3)}));
vec2 swvLimit = min(swvOut, swvRows.xy * (swvRoot * swvRoot * 3.0 - swvRoot * swvRows.xy * 3.0 + swvRows.xy * swvRows.xy)) * ${f(WATER_BLEND_FOLLOW_SHARE)};
vec2 swvNear = clamp(U.hapticWaterGridFollow.xy, -swvLimit, swvLimit);
swvShift = mix(swvShift, swvNear, vec2(step(swvRows.z, swvLocal.y) * step(swvLocal.y, swvRows.w), step(swvRows.z, swvRows.w))) * step(${f(MAX_WATER_BLEND_DISTANCE)}, A.hapticWaterBlend.z);
#endif
${WATER_FOLLOW_HANDOFF} = (swvWorld * vec4(swvShift.x, 0.0, swvShift.y, 0.0)).xyz;
worldPos = vec4(worldPos.xyz + U.hapticWaterGridOffset.xyz + ${WATER_FOLLOW_HANDOFF}, worldPos.w);
vec2 swvRest = worldPos.xz;
float swvH = 0.0;
vec2 swvD = vec2(0.0);${spectrumVertexSource(distance)}
float swvFade = U.hapticWaterSwellInfo.x;
#ifdef ${WATER_BLEND_DEFINE}
swvFade = swvFade * A.hapticWaterBlend.y;
#endif
float swvBankT = clamp(A.hapticWaterData.y / max(swvFade, 0.000001), 0.0, 1.0);
float swvGain = mix(1.0, swvBankT * swvBankT * (3.0 - 2.0 * swvBankT), step(0.000001, swvFade));${spectrumNormalSource()}
swvCrest = swvCrest * swvHs;
float swvShown = swvHs;
float swvFoam = swvGain;
#ifdef ${WATER_BLEND_DEFINE}
swvH = swvH * A.hapticWaterBlend.x;
swvShown = A.hapticWaterBlendWaves.x;
swvFoam = swvGain * swvShown;
#ifdef ${WATER_HOST_WAVES_DEFINE}
${WATER_HOST_HANDOFF} = vec2(swvGain, 1.0) * A.hapticWaterBlendWaves.y;
#endif
swvGain = swvGain * A.hapticWaterBlend.y;
#endif
swvD = swvD * swvGain;
${WATER_WAVES_HANDOFF} = vec4(swvFoam, swvShown, swvH, swvCrest);
worldPos = vec4(worldPos.xyz + vec3(swvD.x, swvH, swvD.y), worldPos.w);
#endif
`;
}

/**
 * Blending surfaces on the GPU path cull vertices this many of their own grid spacings, plus `BLEND_CULL_MARGIN` (1 m),
 * inside water they never draw (`waterBlendCullSource`). A triangle's other vertices are at most √2 spacings away, and both
 * the ownership margin and the bank distance change by about a metre per metre (the margin's fit is approximate, hence
 * the slack), so they lie in that water too.
 */
const BLEND_CULL_CELLS = 2;
const BLEND_CULL_MARGIN = UNITS_PER_METRE;
const BLEND_CULL = `if (min(A.hapticWaterData.y, A.hapticWaterBlend.z) < -(${f(BLEND_CULL_CELLS)} * A.hapticWaterData.x + ${f(BLEND_CULL_MARGIN)})) {
  SW_CLIP_POSITION.z = 2.0 * SW_CLIP_POSITION.w;
}`;

/**
 * The blend cull for the Water Cut block's vertex program, which the graph's Water Waves node
 * displaces (GPU waves only: there `hapticWaterData.x` is the grid spacing).
 */
export function waterBlendCullSource(): string {
  return `#if defined(${WATER_GPU_WAVES_DEFINE}) && defined(${WATER_BLEND_DEFINE})\n${bindVertexSource(BLEND_CULL)
    .replace(/\bSW_CLIP_POSITION\b/g, "gl_Position")}\n#endif\n`;
}

/** Binds the GLSL-shaped `A.` / `U.` prefixes: GLSL names attributes and uniforms without one. */
function bindVertexSource(code: string): string {
  return code.replace(/\bU\./g, "").replace(/\bA\./g, "");
}

/**
 * Uniforms the vertex displacement reads (`bindWaterVertexUniforms` sets them, with `WATER_FFT_SAMPLER`): the bank fade
 * (`hapticWaterSwellInfo.x`), the grid offset, what its outer lines follow the camera by and the spectrum's.
 */
export const WATER_VERTEX_WAVE_UNIFORMS: readonly string[] = ["hapticWaterSwellInfo", "hapticWaterGridOffset", "hapticWaterGridFollow", "hapticWaterGridBlend", ...FFT_UNIFORMS];
/**
 * The surface's water clock in seconds (x) and its foam drift in world units per second (yz, `waterFoamDrift`), for a Custom
 * Material's Water Waves and Water Foam nodes (`WaterVertexWaves.bind`).
 */
export const WATER_CLOCK_UNIFORM = "hapticWaterClock";
let blockWaveSource: string | undefined;
/**
 * The Water Waves node's vertex code: `vertexWaveSource`, bound, its eye distance from `hapticWaterEye` (the camera's world position relative to the rest positions). It reads
 * and writes a `worldPos` vec4 (rest point in, displaced point out), reads `swvLocal` and `swvWorld` (the uploaded local X/Z
 * and the world matrix), and leaves `swvFollow` (`WATER_FOLLOW_HANDOFF`), `swvH` (height), `swvD` (horizontal offset)
 * and `swvNormal`, under `HAPTIC_WATER_GPU_WAVES`; it reads `hapticWaterData` and `hapticWaterBaseNormal`, and under
 * `HAPTIC_WATER_BLEND` `hapticWaterBlend`, as attributes. Built once.
 */
export function waterWaveBlockSource(): string {
  blockWaveSource ??= stripShaderComments(bindVertexSource(vertexWaveSource("length(worldPos.xyz - U.hapticWaterEye.xyz)")));
  return blockWaveSource;
}

/** The Water Waves node's eye position uniform (`waterWaveBlockSource`): the camera relative to the rest positions. */
export const WATER_EYE_UNIFORM = "hapticWaterEye";
/** The Water Waves node's foam terms: (Crest Foam, Foam Amount, the foam threshold `waterFoamThresholdOf`, 0). */
export const WATER_NODE_FOAM_UNIFORM = "hapticWaterNodeFoam";
/** The Water Waves node's light: (direction toward the sun, Subsurface). */
export const WATER_NODE_SUN_UNIFORM = "hapticWaterNodeWaveSun";
/**
 * Varying the Water Waves node's vertex stage hands its fragment stage: (bank gain × wave share, wave share, the
 * height of the displaced surface and of the crests subsurface light glows through, in world units).
 */
export const WATER_NODE_VARYING = "vHapticWaterWaves";

/** The vertex program's own copy of what `WATER_NODE_VARYING` carries, which `waterWaveBlockSource` writes as it displaces. */
export const WATER_WAVES_HANDOFF = "swvHandoff";
/** The same for the host's waves (`WATER_HOST_WAVES_DEFINE`): bank gain × their share, their share. */
export const WATER_HOST_VARYING = "vHapticWaterHostWaves";
export const WATER_HOST_HANDOFF = "swvHostHandoff";
/** How far the vertex's grid lines followed the camera, in world space: the fragment stage's rest point moves with them. */
export const WATER_FOLLOW_HANDOFF = "swvFollow";

/**
 * How much of the finest cascade's waves object reflections follow. One lookup a pixel along all of them scatters an
 * object into specks; along the larger waves it sways and stretches in one piece.
 */
const MIRROR_FINE_SHARE = 0.2;

/**
 * The host's waves at this pixel (`WATER_HOST_WAVES_DEFINE`), added to the slopes, their variance and the crest foam. Only
 * pixels that show any read its spectrum, so the reads take their footprint (`textureGrad`) from the rest point's own.
 */
function hostWavesSource(): string {
  const cascades = Array.from({ length: WATER_FFT_CASCADES_MAX }, (_, c) => {
    const uniform = HOST_FFT_UNIFORMS[1 + c]!;
    const code = `
  vec4 swhT${c} = textureGrad(${WATER_HOST_SAMPLER}, vec3(${fftTurnIn(c, "swnRest")} * U.${uniform}.x + U.${uniform}.yz, ${f(c)}), ${fftTurnIn(c, "swhDx")} * U.${uniform}.x, ${fftTurnIn(c, "swhDy")} * U.${uniform}.x);
  float swhSw${c} = ${spectrumFade(c, `U.${uniform}`, "swnDist")};
  vec2 swhSs${c} = swhT${c}.yz * swhSw${c};
  swhSlope += swhSs${c};
  swhCalmer += swhSs${c}${c === 2 ? ` * ${f(MIRROR_FINE_SHARE)}` : ""};
  swhVariance += max(swhT${c}.w - dot(swhSs${c}, swhSs${c}), 0.0);
  swhFoamSum += ${f(WATER_FOAM_WEIGHTS[c]!)} * (1.0 - swhT${c}.x) * swhSw${c};`;
    return c === 0 ? code : ifFft(code, c + 1);
  }).join("");
  return `
#ifdef ${WATER_HOST_WAVES_DEFINE}
vec2 swhDx = dFdx(swnRest);
vec2 swhDy = dFdy(swnRest);
if (${WATER_HOST_VARYING}.y > 0.004) {
  vec2 swhSlope = vec2(0.0);
  vec2 swhCalmer = vec2(0.0);
  float swhVariance = U.${HOST_FFT_UNIFORMS[0]}.w;
  float swhFoamSum = 0.0;${cascades}
  float swhScale = (U.${HOST_FFT_UNIFORMS[0]}.x + U.hapticWaterGridOffset.w) * ${WATER_HOST_VARYING}.y;
  swnSlope += swhSlope * swhScale;
  swnCalmer += swhCalmer * swhScale;
  swnSpread += swhVariance * swhScale * swhScale;
  vec4 swhTerms = U.${WATER_HOST_FOAM_UNIFORM};
  swnHostPast = swhFoamSum * U.${HOST_FFT_UNIFORMS[0]}.x * ${WATER_HOST_VARYING}.x * swhTerms.w - swhTerms.z;
  swnHostFoam = clamp(swnHostPast * ${f(SPECTRUM_FOAM_SCALE)}, 0.0, 1.0) * clamp(swhTerms.y * 1.6, 0.0, 1.0) * step(0.000001, swhTerms.x);
}
#endif`;
}

/**
 * The Water Waves node's fragment code: the spectrum's surface at this pixel's rest point (`rest`, the interpolated
 * undisplaced world position, with what its vertices followed the camera by, plus the grid offset), every cascade through its mips, one read each: the displaced
 * surface's normal over the mesh's base normal (`base`), FFT-Ocean's crest foam from the persistent turbulence with the
 * asset's Crest Foam and Foam Amount, and the slope variance no pixel resolves: what the mips averaged out, what the
 * distance fade takes away and what the grids leave out (`hapticWaterFft.w`). The height and the subsurface light
 * (`subsurfaceSource`) come from the vertex stage. Writes `swnNormal`, `swnMirrorNormal` (with `MIRROR_FINE_SHARE` of the
 * smallest waves, for looking up what the water mirrors), `swnHeight`, `swnFoam`, `swnSubsurface`,
 * `swnSpread` (that variance) and `swnEdgeTurbulence` (the turbulence past the crest threshold, which Water Foam's lace
 * reads). GLSL-shaped with `U.`; `varying` is the bound `WATER_NODE_VARYING`.
 */
function nodeFragmentSource(rest: string, base: string, varying: string): string {
  const cascades = Array.from({ length: WATER_FFT_CASCADES_MAX }, (_, c) => {
    const code = `
vec4 swnSc${c} = U.${FFT_CASCADE_UNIFORMS[c]};
vec4 swnT${c} = swSurfaceTap(${fftTurnIn(c, "swnRest")} * swnSc${c}.x + swnSc${c}.yz, ${f(c)});
float swnSw${c} = ${spectrumFade(c, `swnSc${c}`, "swnDist")};
vec2 swnSs${c} = swnT${c}.yz * swnSw${c};
swnSlope += swnSs${c};
swnCalmer += swnSs${c}${c === 2 ? ` * ${f(MIRROR_FINE_SHARE)}` : ""};
swnVariance += max(swnT${c}.w - dot(swnSs${c}, swnSs${c}), 0.0);
swnFoamSum += ${f(WATER_FOAM_WEIGHTS[c]!)} * (1.0 - swnT${c}.x) * swnSw${c};`;
    return c === 0 ? code : ifFft(code, c + 1);
  }).join("");
  return `
#ifdef ${WATER_GPU_WAVES_DEFINE}
{
vec3 swnRestW = ${rest}.xyz + U.hapticWaterGridOffset.xyz;
vec2 swnRest = swnRestW.xz;
float swnDist = max(length(swnRestW - U.${WATER_EYE_UNIFORM}.xyz), ${fm(0.001)});
vec4 swnSp = U.hapticWaterFft;
vec4 swnShares = ${varying};
vec2 swnSlope = vec2(0.0);
vec2 swnCalmer = vec2(0.0);
float swnVariance = swnSp.w;
float swnFoamSum = 0.0;${cascades}
float swnScale = (swnSp.x + U.hapticWaterGridOffset.w) * swnShares.y;
swnSlope *= swnScale;
swnCalmer *= swnScale;
swnSpread = swnVariance * swnScale * swnScale;
float swnHostPast = ${f(EDGE_FOAM_CALM)};
float swnHostFoam = 0.0;${hostWavesSource()}
swnSlope /= max(1.0, length(swnSlope) / ${f(SHADING_SLOPE_CAP)});
vec3 swnBase = ${base};
swnNormal = normalize(vec3(swnBase.x / max(swnBase.y, 0.001) - swnSlope.x, 1.0, swnBase.z / max(swnBase.y, 0.001) - swnSlope.y));
swnMirrorNormal = normalize(vec3(swnBase.x / max(swnBase.y, 0.001) - swnCalmer.x, 1.0, swnBase.z / max(swnBase.y, 0.001) - swnCalmer.y));
swnHeight = swnShares.z;
vec4 swnTerms = U.${WATER_NODE_FOAM_UNIFORM};
float swnCrestPast = swnFoamSum * swnSp.x * swnShares.x * swnTerms.w - swnTerms.z;
float swnPatchFar = 1.0 - smoothstep(${f(FOAM_FAR_PATCHES[0])}, ${f(FOAM_FAR_PATCHES[1])}, swnDist * swnSc0.x);
swnFoam = max(clamp(swnCrestPast * ${f(SPECTRUM_FOAM_SCALE)}, 0.0, 1.0) * clamp(swnTerms.y * 1.6, 0.0, 1.0) * step(0.000001, swnTerms.x), swnHostFoam) * swnPatchFar;
${subsurfaceSource(`U.${WATER_NODE_SUN_UNIFORM}.xyz`, `normalize(U.${WATER_EYE_UNIFORM}.xyz - swnRestW - vec3(0.0, swnHeight, 0.0))`, "swnNormal",
    "swnShares.w", `U.${WATER_NODE_SUN_UNIFORM}.w`, "swnSp.x", "swnSss")}
swnSubsurface = swnSss;
swnEdgeTurbulence = max(max(swnCrestPast, swnHostPast), ${f(EDGE_FOAM_CALM)});
}
#endif
`;
}

/** Binds the GLSL-shaped `U.` and `IN.` prefixes of fragment code: GLSL names uniforms and varyings without one. */
const bindFragmentSource = (code: string) => code.replace(/\bU\./g, "").replace(/\bIN\./g, "");

/** The Water Waves node's per-stage sources (`WaterWavesBlock`), built once. */
export interface WaterWaveNodeSources {
  /** Taps of each stage, under `HAPTIC_WATER_GPU_WAVES` (the block declares the samplers). */
  vertexHelpers: string;
  fragmentHelpers: string;
  /** The fragment code, given the rest position, base normal and varying expressions (already bound). */
  fragment(rest: string, base: string, varying: string): string;
}
let nodeSources: WaterWaveNodeSources | undefined;
export function waterWaveNodeSources(): WaterWaveNodeSources {
  if (!nodeSources) {
    const guard = (code: string) => `#ifdef ${WATER_GPU_WAVES_DEFINE}\n${code}\n#endif\n`;
    const fragmentBind = (code: string) => stripShaderComments(bindFragmentSource(code));
    nodeSources = {
      // The block declares the samplers itself, once per stage.
      vertexHelpers: guard(fftHelpers()),
      fragmentHelpers: guard(spectrumHelpers()),
      fragment: (rest, base, varying) => fragmentBind(nodeFragmentSource(rest, base, varying)),
    };
  }
  return nodeSources;
}

/**
 * Removes `//` comments and blank lines from generated shader code. The source has no string literals, block comments
 * or line continuations, so the first `//` of a line always starts a comment; directives keep their own lines.
 */
export function stripShaderComments(source: string): string {
  const lines: string[] = [];
  for (const line of source.split("\n")) {
    const comment = line.indexOf("//");
    const code = (comment < 0 ? line : line.slice(0, comment)).trimEnd();
    if (code) lines.push(code);
  }
  return lines.join("\n");
}

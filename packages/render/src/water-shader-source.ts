/**
 * Assembled water shader source: the Water Waves node's sources and the Water Cut block's blend cull, from the
 * GLSL-shaped chunks.
 */
import { UNITS_PER_METRE, WATER_FFT_CASCADES_MAX, WATER_FOAM_WEIGHTS, WATER_SPECTRUM_LOW_BIN } from "@haptic/core";
import {
  fftHelpers, fftTurnIn, fftTurnOut, fftTurnTensor, FOAM_FAR_PATCHES, ifFft, SHADING_SLOPE_CAP, spectrumHelpers, spectrumNormalSource,
  spectrumVertexSource, subsurfaceSource,
} from "./water-shader-chunks";
import {
  EDGE_FOAM_CALM, f, fm, FFT_CASCADE_UNIFORMS, FFT_UNIFORMS, SPECTRUM_FOAM_SCALE, WATER_BLEND_DEFINE, WATER_GPU_WAVES_DEFINE,
} from "./water-shader-defines";

/**
 * Vertex stage of `HAPTIC_WATER_GPU_WAVES`, at CUSTOM_VERTEX_UPDATE_WORLDPOS: the spectrum's displacement
 * (`spectrumVertexSource`) at this vertex's world rest point. The rest grid carries its mesh spacing in
 * `hapticWaterData.x` (the spectrum's mip) and its bank distance in `.y` (the finite-body fade of the horizontal offset).
 * Writes the displaced world position (the clip position, fog, shadows and clip planes follow it) and leaves the height
 * and offset for the varyings in `swvH` / `swvD`, so the fragment finds its rest point and contacts see the rendered
 * height. `hapticWaterGridOffset` (xyz) is the world-space translation of the rest grid since its positions were uploaded
 * (Global Water's recentre, `waterGridOffset`): it is added before the rest point is taken, so the spectrum and bank terms
 * all see the translated grid. GLSL-shaped: `A.` attributes and `U.` uniforms are bound by `bindVertexSource`. It also
 * leaves `swvNormal` (`spectrumNormalSource`); `distance` is the eye-distance expression the spectrum's LOD reads.
 */
function vertexWaveSource(distance: string): string {
  return `
#ifdef ${WATER_GPU_WAVES_DEFINE}
float swvSpacing = A.hapticWaterData.x;
worldPos = vec4(worldPos.xyz + U.hapticWaterGridOffset.xyz, worldPos.w);
vec2 swvRest = worldPos.xz;
float swvH = 0.0;
vec2 swvD = vec2(0.0);${spectrumVertexSource(distance, true)}
float swvFade = U.hapticWaterSwellInfo.x;
#ifdef ${WATER_BLEND_DEFINE}
swvFade = swvFade * A.hapticWaterBlend.y;
#endif
float swvBankT = clamp(A.hapticWaterData.y / max(swvFade, 0.000001), 0.0, 1.0);
float swvGain = mix(1.0, swvBankT * swvBankT * (3.0 - 2.0 * swvBankT), step(0.000001, swvFade));${spectrumNormalSource()}
#ifdef ${WATER_BLEND_DEFINE}
swvH = swvH * A.hapticWaterBlend.x;
swvD = swvD * A.hapticWaterBlend.y;
#endif
swvD = swvD * swvGain;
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
 * (`hapticWaterSwellInfo.x`), the grid offset and the spectrum's.
 */
export const WATER_VERTEX_WAVE_UNIFORMS: readonly string[] = ["hapticWaterSwellInfo", "hapticWaterGridOffset", ...FFT_UNIFORMS];
/**
 * The surface's water clock in seconds (x) and its foam drift in world units per second (yz, `waterFoamDrift`), for a Custom
 * Material's Water Waves and Water Foam nodes (`WaterVertexWaves.bind`).
 */
export const WATER_CLOCK_UNIFORM = "hapticWaterClock";
let blockWaveSource: string | undefined;
/**
 * The Water Waves node's vertex code: `vertexWaveSource`, bound, its eye distance from `hapticWaterEye` (the camera's world position relative to the rest positions). It reads
 * and writes a `worldPos` vec4 (rest point in, displaced point out) and leaves `swvH` (height), `swvD` (horizontal offset)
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
/** Varying the Water Waves node's vertex stage hands its fragment stage: (bank gain × offset share, height share). */
export const WATER_NODE_VARYING = "vHapticWaterWaves";

/**
 * The Water Waves node's vertex code that fills `WATER_NODE_VARYING` (`out`, the bound varying) from the mesh's bank
 * distance and blend data, as `vertexWaveSource` derives its bank gain and shares. GLSL-shaped with `A.` and `U.`.
 */
function nodeVaryingSource(out: string): string {
  return `
#ifdef ${WATER_GPU_WAVES_DEFINE}
{
float swvFade = U.hapticWaterSwellInfo.x;
float swvHs = 1.0;
float swvDs = 1.0;
#ifdef ${WATER_BLEND_DEFINE}
swvFade = swvFade * A.hapticWaterBlend.y;
swvHs = A.hapticWaterBlend.x;
swvDs = A.hapticWaterBlend.y;
#endif
float swvBankT = clamp(A.hapticWaterData.y / max(swvFade, 0.000001), 0.0, 1.0);
float swvGain = mix(1.0, swvBankT * swvBankT * (3.0 - 2.0 * swvBankT), step(0.000001, swvFade));
${out} = vec2(swvGain * swvDs, swvHs);
}
#endif
`;
}

/**
 * The Water Waves node's fragment code: the spectrum at this pixel's rest point (`rest`, the interpolated undisplaced
 * world position plus the grid offset), every cascade through its mips: the displaced surface's normal over the mesh's base normal (`base`), the height, and
 * FFT-Ocean's crest foam from the persistent turbulence with the asset's Crest Foam and Foam Amount, and the subsurface
 * light (`subsurfaceSource`). Writes `swnNormal`, `swnHeight`, `swnFoam`, `swnSubsurface` and
 * `swnEdgeTurbulence` (the turbulence past the crest threshold, which edge foam reads: `edgeFoamHelpers`).
 * GLSL-shaped with `U.`; `varying` is the bound `WATER_NODE_VARYING`.
 */
function nodeFragmentSource(rest: string, base: string, varying: string): string {
  const cascades = Array.from({ length: WATER_FFT_CASCADES_MAX }, (_, c) => {
    // The first cascade always draws. A finer one fades out (`swnSr`) where one pixel spans its longest wave (its patch
    // over `WATER_SPECTRUM_LOW_BIN`), from half of it: the mip it samples there has averaged it to almost nothing, so
    // its two spectrum taps are skipped once it is gone. Its foam tap stays, as the turbulence does not average to zero.
    const spectrum = (weight: string, tap: (layer: number) => string) => `
vec4 swnSa${c} = ${tap(2 * c)};
vec4 swnSb${c} = ${tap(2 * c + 1)};
swnGrad += ${fftTurnOut(c, `swnSb${c}.xy`)} * ${weight};
swnJ += ${fftTurnTensor(c, `vec3(swnSb${c}.z, swnSa${c}.w, swnSb${c}.w)`)} * ${weight};
swnH += swnSa${c}.y * ${weight};${c === 0 ? `
swnLarge = swnSa0.y;` : `
swnSmall += swnSa${c}.y * ${weight};`}`;
    const code = `
vec4 swnSc${c} = U.${FFT_CASCADE_UNIFORMS[c]};
vec2 swnSu${c} = ${fftTurnIn(c, "swnRest")} * swnSc${c}.x + swnSc${c}.yz;
float swnSt${c} = swFoamTap(swnSu${c}, ${f(c)}).r;
float swnSw${c} = ${c === 0 ? "1.0" : `clamp(swnSp.w / max(swnSc${c}.x * swnDist, 0.000001), 0.0, 1.0)`};${c === 0
      ? spectrum("swnSw0", (layer) => `swSpecTap(swnSu0, ${f(layer)})`)
      : `
float swnLongest${c} = 1.0 / (${f(WATER_SPECTRUM_LOW_BIN)} * swnSc${c}.x);
float swnSr${c} = swnSw${c} * (1.0 - smoothstep(0.5 * swnLongest${c}, swnLongest${c}, swnPixel));
if (swnSr${c} > 0.0) {
vec2 swnDx${c} = ${fftTurnIn(c, "swnRestDx")} * swnSc${c}.x;
vec2 swnDy${c} = ${fftTurnIn(c, "swnRestDy")} * swnSc${c}.x;${spectrum(`swnSr${c}`, (layer) => `swSpecTapGrad(swnSu${c}, ${f(layer)}, swnDx${c}, swnDy${c})`)}
}`}
swnFoamSum += ${f(WATER_FOAM_WEIGHTS[c]!)} * (1.0 - swnSt${c}) * swnSw${c} * swnTurbScale;`;
    return c === 0 ? code : ifFft(code, c + 1);
  }).join("");
  return `
#ifdef ${WATER_GPU_WAVES_DEFINE}
{
vec3 swnRestW = ${rest}.xyz + U.hapticWaterGridOffset.xyz;
vec2 swnRest = swnRestW.xz;
vec2 swnRestDx = dFdx(swnRest);
vec2 swnRestDy = dFdy(swnRest);
// World units of water one pixel spans, along its longer screen axis (the extent the hardware's mip choice follows).
float swnPixel = max(length(swnRestDx), length(swnRestDy));
float swnDist = max(length(swnRestW - U.${WATER_EYE_UNIFORM}.xyz), ${fm(0.001)});
vec4 swnSp = U.hapticWaterFft;
vec2 swnShares = ${varying};
float swnTurbScale = swnSp.x * swnShares.x;
vec2 swnGrad = vec2(0.0);
vec3 swnJ = vec3(0.0);
float swnH = 0.0;
float swnLarge = 0.0;
float swnSmall = 0.0;
float swnFoamSum = 0.0;${cascades}
swnGrad = swnGrad * (swnSp.x * swnShares.y);
swnJ = swnJ * (swnSp.x * swnSp.y * swnShares.x);
float swnJxx = 1.0 + swnJ.x;
float swnJxz = swnJ.y;
float swnJzz = 1.0 + swnJ.z;
vec2 swnSlope = vec2(swnJzz * swnGrad.x - swnJxz * swnGrad.y, swnJxx * swnGrad.y - swnJxz * swnGrad.x) / max(swnJxx * swnJzz - swnJxz * swnJxz, 0.35);
swnSlope = swnSlope / max(1.0, length(swnSlope) / ${f(SHADING_SLOPE_CAP)});
vec3 swnBase = ${base};
swnNormal = normalize(vec3(swnBase.x / max(swnBase.y, 0.001) - swnSlope.x, 1.0, swnBase.z / max(swnBase.y, 0.001) - swnSlope.y));
swnHeight = swnH * swnSp.x * swnShares.y;
vec4 swnTerms = U.${WATER_NODE_FOAM_UNIFORM};
float swnCrestPast = swnFoamSum * swnTerms.w - swnTerms.z;
float swnPatchFar = 1.0 - smoothstep(${f(FOAM_FAR_PATCHES[0])}, ${f(FOAM_FAR_PATCHES[1])}, swnDist * swnSc0.x);
swnFoam = clamp(swnCrestPast * ${f(SPECTRUM_FOAM_SCALE)}, 0.0, 1.0) * clamp(swnTerms.y * 1.6, 0.0, 1.0) * step(0.000001, swnTerms.x) * swnPatchFar;
${subsurfaceSource(`U.${WATER_NODE_SUN_UNIFORM}.xyz`, `normalize(U.${WATER_EYE_UNIFORM}.xyz - swnRestW - vec3(0.0, swnHeight, 0.0))`, "swnNormal",
    "(0.2 * swnLarge + swnSmall) * swnSp.x * swnShares.y", `U.${WATER_NODE_SUN_UNIFORM}.w`, "swnSp.x", "swnSss")}
swnSubsurface = swnSss;
swnEdgeTurbulence = max(swnCrestPast, ${f(EDGE_FOAM_CALM)});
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
  /** The vertex code that fills the node's varying, given its bound name. */
  varying(out: string): string;
  /** The fragment code, given the rest position, base normal and varying expressions (already bound). */
  fragment(rest: string, base: string, varying: string): string;
}
let nodeSources: WaterWaveNodeSources | undefined;
export function waterWaveNodeSources(): WaterWaveNodeSources {
  if (!nodeSources) {
    const guard = (code: string) => `#ifdef ${WATER_GPU_WAVES_DEFINE}\n${code}\n#endif\n`;
    const vertexBind = (code: string) => stripShaderComments(bindVertexSource(code));
    const fragmentBind = (code: string) => stripShaderComments(bindFragmentSource(code));
    nodeSources = {
      // The block declares the samplers itself, once per stage.
      vertexHelpers: guard(fftHelpers()),
      fragmentHelpers: guard(fftHelpers() + spectrumHelpers()),
      varying: (out) => vertexBind(nodeVaryingSource(out)),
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

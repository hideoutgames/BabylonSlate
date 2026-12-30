/**
 * Candidates for a gentler border between the sun's cascades, built only in the proof: they change the sun's map and
 * the text of the lighting shader from outside. None of this is a way to ship one.
 */
import type { AtlasCascadedShadowGenerator } from "@haptic/render/editor-proofs";
import type { CascadeBorderOptions } from "./shadow-cascade-border-proof";

export interface CascadeCandidate {
  /** The share of each cascade's length over which it hands over to the next. */
  blend?: number;
  /** Both cascades are read and mixed there, instead of one or the other by a pattern. */
  crossFade?: boolean;
  /** Where the logarithmic split starts, in centimetres (200 today). */
  anchor?: number;
  /** Where the first cascade ends, in centimetres; the others stay. */
  firstEnd?: number;
  /** The filter widens toward the end of a cascade to the next one's softness, from this share of the end's distance on. */
  softenFrom?: number;
  /** The third cascade at the full map size. */
  fullThird?: boolean;
  /** Not a candidate: far cascades draw small casters too, to tell what their absence does at a border. */
  allCasters?: boolean;
}

/** In the PBR light loop and in CEL's, which this proof does not compile. */
function rewrite(source: string, from: string, to: string): string {
  if (!source.includes(from)) throw new Error(`The shader no longer holds: ${from.slice(0, 60)}`);
  return source.replaceAll(from, () => to);
}

const LOOKUP = "    float lit = hapticShadow(view, from, viewDx, viewDy);";

/** Spreads of the three kernels in texels (their standard deviation, the bilinear tap's own included). */
const SPREAD = [0.854, 1.17, 1.33];
/** 5 × 5 bilinear taps may stand two texels apart before the edge steps. */
const WIDEST = Math.sqrt(4 * 2 + 1 / 6);

function soften(source: string, from: number): string {
  // Before the shadow function: the softness the next lookup asks for, in centimetres, or none.
  source = rewrite(source, "float hapticShadow(float index, vec3 P, vec3 dPdx, vec3 dPdy) {", `float hapticSoftness = 0.0;
float hapticViewTexel(int base) {
  vec4 tile = hapticShadowViews[base + 4];
  return 2.0 * tile.w / (tile.z * length(vec3(hapticShadowViews[base].x, hapticShadowViews[base + 1].x, hapticShadowViews[base + 2].x)));
}
float hapticViewSpread(int base) {
  float quality = hapticShadowViews[base + 5].y;
  float wide = quality < 0.5 ? 3.0 : (quality < 1.5 ? 5.0 : 7.0) * hapticShadowViews[base + 7].x;
  return (wide < 4.0 ? ${SPREAD[0]} : wide < 6.0 ? ${SPREAD[1]} : ${SPREAD[2]}) * hapticViewTexel(base);
}
float hapticShadow(float index, vec3 P, vec3 dPdx, vec3 dPdy) {`);
  source = rewrite(source, "  vec2 st = fract(texels + 0.5);", `  float spread = min(hapticSoftness / hapticViewTexel(base), ${WIDEST.toFixed(4)});
  if (spread > hapticViewSpread(base) / hapticViewTexel(base) * 1.02) {
    float apart = sqrt((spread * spread - 1.0 / 6.0) / 2.0);
    float corners = 0.0;
    for (int j = 0; j < 4; j++) corners += hapticPlaneTap(tile, layer, texels + apart * 2.0 * vec2(float(j & 1) * 2.0 - 1.0, float(j >> 1) * 2.0 - 1.0), texels, depth, gradient, maximum);
    corners += hapticPlaneTap(tile, layer, texels, texels, depth, gradient, maximum);
    if (corners <= 0.0 || corners >= 5.0) return mix(shading.x, 1.0, corners / 5.0);
    float sum = 0.0;
    for (int j = 0; j < 25; j++) sum += hapticPlaneTap(tile, layer, texels + apart * vec2(float(j % 5) - 2.0, float(j / 5) - 2.0), texels, depth, gradient, maximum);
    return mix(shading.x, 1.0, sum / 25.0);
  }
  vec2 st = fract(texels + 0.5);`);
  return rewrite(source, LOOKUP, `    hapticSoftness = 0.0;
    if (slot == 0 && view >= 0.0 && sunCascade < int(hapticSunShadow[0].x) - 1) {
      // From the cascade's own softness to the next one's, evenly in the distance's logarithm.
      float end = hapticSunShadow[2][sunCascade];
      float along = clamp(1.0 + log(dot(hapticSunShadow[1], vec4(P, 1.0)) / end) / -log(${from.toFixed(3)}), 0.0, 1.0);
      int base = int(view) * ${/int base = int\(index\) \* (\d+);/.exec(source)![1]};
      float own = hapticViewSpread(base);
      hapticSoftness = own * pow(hapticViewSpread(base + ${/int base = int\(index\) \* (\d+);/.exec(source)![1]}) / own, along);
    }
${LOOKUP}`);
}

/** What `candidate` changes, as the proof's options take it. */
export function candidateOptions(level: CascadeBorderOptions["level"], candidate: CascadeCandidate): Partial<CascadeBorderOptions> {
  return {
    ...(candidate.fullThird && level === "medium" ? {
      // High halves the last cascade alone; everything else stays Medium's.
      shadows: { profile: "high", distance: 15_000, mapSize: 2048, cascades: 4, filterQuality: "medium", localMapSize: 1024, maxLocalLights: 2 },
    } : {}),
    adjust(generator: AtlasCascadedShadowGenerator) {
      if (candidate.blend !== undefined) generator.cascadeBlendPercentage = candidate.blend;
      if (candidate.allCasters) Object.defineProperty(generator, "farCasterMinTexels", { get: () => 0, set: () => {} });
      const { anchor, firstEnd } = candidate;
      if (anchor === undefined && firstEnd === undefined) return;
      const csm = generator as unknown as {
        _splitFrustum(): void; _getCamera(): { minZ: number; maxZ: number }; _viewSpaceFrustumsZ: number[]; _frustumLengths: number[];
        _cascades: { prevBreakDistance: number; breakDistance: number }[];
      };
      const split = csm._splitFrustum.bind(csm);
      csm._splitFrustum = () => {
        split();
        const { minZ, maxZ } = csm._getCamera(), range = maxZ - minZ, ends = csm._viewSpaceFrustumsZ, count = csm._cascades.length;
        const last = ends[count - 1]!, start = anchor ?? minZ + csm._cascades[0]!.prevBreakDistance * range;
        for (let index = 0; index < count; index++) {
          if (anchor !== undefined) ends[index] = anchor * (last / anchor) ** ((index + 1) / count);
          else if (index === 0) ends[index] = firstEnd!;
          const from = index ? ends[index - 1]! : start;
          csm._cascades[index]!.prevBreakDistance = (from - minZ) / range;
          csm._cascades[index]!.breakDistance = (ends[index]! - minZ) / range;
          csm._frustumLengths[index] = ends[index]! - from;
        }
      };
    },
    ...(candidate.crossFade || candidate.softenFrom ? {
      shader(source: string) {
        if (candidate.softenFrom) source = soften(source, candidate.softenFrom);
        if (candidate.crossFade) {
          source = rewrite(source, "    if (ign >= sun.blend) sunCascade = sun.index + 1;\n", "");
          source = rewrite(source, LOOKUP, `${LOOKUP}
    if (slot == 0 && view >= 0.0 && sun.blends) lit = mix(hapticShadow(sun.first + float(sun.index + 1), from, viewDx, viewDy), lit, sun.blend);`);
        }
        return source;
      },
    } : {}),
  };
}

import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { AtlasCascadedShadowGenerator, type AtlasShadowGenerator } from "./shadow-atlas";

/**
 * The light block's shadow filter (`hapticShadowGlsl`): Castaño's exact bilinear compare kernels,
 * which one a view takes, its texture fetches and how far it reads.
 */

/** The kernels' widths in texels: 3 × 3 (four taps), 5 × 5 (nine) and 7 × 7 (sixteen). */
export type ShadowKernelTexels = 3 | 5 | 7;

/**
 * A view's texel ratio: its reference world texel (the sun's first cascade's; a local light's at its requested map
 * size) over its own, on its coarser axis, at most 1. The light block multiplies its quality's kernel width by it.
 */
export function shadowKernelRatio(referenceTexel: { x: number; y: number }, texel: { x: number; y: number }): number {
  const ratio = Math.min(referenceTexel.x / texel.x, referenceTexel.y / texel.y);
  return Number.isFinite(ratio) && ratio > 0 ? Math.min(1, ratio) : 1;
}

/**
 * Per view (tile) of `shadow`, its texel ratio (`shadowKernelRatio`): a cascade's world texel from its extents over its
 * tile, against the first cascade's; a local light's tiles against its requested map size (`filterReferenceSize`). Into
 * `out`, a caller's kept list, which the light block passes at each write.
 */
export function shadowViewTexelRatios(shadow: AtlasShadowGenerator | AtlasCascadedShadowGenerator, out: number[] = []): number[] {
  const { tiles } = shadow;
  if (shadow instanceof AtlasCascadedShadowGenerator) {
    cascadeTexel(shadow, 0, referenceTexel);
    for (let index = 0; index < tiles.length; index++) out[index] = shadowKernelRatio(referenceTexel, cascadeTexel(shadow, index, viewTexel));
  } else {
    const requested = shadow.filterReferenceSize;
    referenceTexel.x = referenceTexel.y = 1 / requested;
    for (let index = 0; index < tiles.length; index++) {
      viewTexel.x = viewTexel.y = 1 / tiles[index]!.size;
      out[index] = requested > 0 ? shadowKernelRatio(referenceTexel, viewTexel) : 1;
    }
  }
  out.length = tiles.length;
  return out;
}

const referenceTexel = { x: 0, y: 0 }, viewTexel = { x: 0, y: 0 };

/** A cascade's world texel, into `out`; zero before its extents are known. */
function cascadeTexel(shadow: AtlasCascadedShadowGenerator, index: number, out: { x: number; y: number }): { x: number; y: number } {
  const { size } = shadow.tiles[index]!, min = shadow.getCascadeMinExtents(index), max = shadow.getCascadeMaxExtents(index);
  out.x = min && max ? (max.x - min.x) / size : 0;
  out.y = min && max ? (max.y - min.y) / size : 0;
  return out;
}

/**
 * The kernel a view of texel `ratio` filters with at `quality`, as the light block chooses it: the quality's width
 * (7 × 7 texels at high, 5 × 5 at medium) times the ratio, to the nearest kernel no wider. Holding the width in the
 * world this way keeps each kernel's exact weights, which a kernel stretched to a fractional width loses (it dips and
 * steps). Low quality always takes 3 × 3: a single bilinear tap steps with the texels once a texel spans several pixels.
 */
export function shadowKernelTexels(quality: "low" | "medium" | "high", ratio: number): ShadowKernelTexels {
  if (quality === "low") return 3;
  const wide = (quality === "medium" ? 5 : 7) * ratio;
  return wide >= 6 ? 7 : wide >= 4 ? 5 : 3;
}

/** How soft each kernel makes a shadow's edge, as the width in texels of the box filter that makes it as soft. */
export const SHADOW_KERNEL_BOX_TEXELS = { 3: 2.96, 5: 4.05, 7: 4.6 } as const satisfies Record<ShadowKernelTexels, number>;
/** The widest box the light block's sixteen taps cover texel by texel, whatever the position within one. */
export const SHADOW_BOX_TEXELS = 7;
/** How far past that a box may be stretched: its taps then stand further apart, and its edge has faint steps. */
const SHADOW_BOX_STRETCH = 1.5;
/** How far the filter reads from the position where it has widened the most, in texels: half the box, and a texel for its taps' own. */
export const SHADOW_SOFTENED_REACH_TEXELS = SHADOW_BOX_TEXELS * SHADOW_BOX_STRETCH / 2 + 1;
/** From which share of a cascade's far end on its filter widens (`shadowCascadeSoftening`). */
const SOFTENING_START = 0.85;

/**
 * Per cascade of the sun's map, the width its filter widens to, as a box in its own texels, so that a shadow's edge is as
 * soft at the cascade's far end as in the next one's texels just past it, and the view depth it starts to widen at; 0
 * where it does not: the last cascade, low filter quality (four taps everywhere) and Contact Hardening, whose edges keep
 * their own size. Into `out`, a caller's kept list, two each.
 */
export function shadowCascadeSoftening(shadow: AtlasCascadedShadowGenerator, ratios: readonly number[], out: number[]): number[] {
  const count = shadow.tiles.length, ends = shadow.cascadeEnds;
  const quality = shadow.filteringQuality === ShadowGenerator.QUALITY_MEDIUM ? "medium" : "high";
  const plain = shadow.filteringQuality === ShadowGenerator.QUALITY_LOW || shadow.useContactHardeningShadow;
  for (let index = 0; index < count; index++) {
    out[index * 2] = out[index * 2 + 1] = 0;
    if (plain || index === count - 1 || !(ends[index]! > 0)) continue;
    // Texels in the first cascade's: a ratio is the first's over a view's own.
    const next = SHADOW_KERNEL_BOX_TEXELS[shadowKernelTexels(quality, ratios[index + 1]!)] * ratios[index]! / ratios[index + 1]!;
    if (!(next > SHADOW_KERNEL_BOX_TEXELS[shadowKernelTexels(quality, ratios[index]!)])) continue;
    out[index * 2] = Math.min(next, SHADOW_BOX_TEXELS * SHADOW_BOX_STRETCH);
    out[index * 2 + 1] = ends[index]! * SOFTENING_START;
  }
  out.length = count * 2;
  return out;
}

/** Texture fetches per shaded pixel and view: the kernel's taps, with or without receiver-plane bias. */
export function shadowFilterFetches(quality: "low" | "medium" | "high", ratio: number): number {
  const kernel = shadowKernelTexels(quality, ratio);
  return kernel === 7 ? 16 : kernel === 5 ? 9 : 4;
}

/** Texture fetches where a cascade's filter has widened (`shadowCascadeSoftening`): these, or half of them off a shadow's edge. */
export const SHADOW_SOFTENED_FETCHES = 16;

/**
 * How far the widest kernel reads from the position, in texels: its outer taps lie up to 3.2 texels out and each
 * compares the texels within one of it. A receiver-plane comparison extrapolates the receiver's plane that far. A
 * cascade's widened filter reads farther (`SHADOW_SOFTENED_REACH_TEXELS`).
 */
export const SHADOW_FILTER_REACH_TEXELS = 4;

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
/** From which share of a cascade's far end on its filter widens (`shadowCascadeSoftening`). */
const SOFTENING_START = 0.85;

/**
 * The width a cascade's filter widens to by its far end, as a box in its own texels, so that a shadow's edge is as soft
 * there as in the next cascade's texels just past it; 0 where it does not widen: the last cascade, low filter quality
 * (four taps everywhere) and Contact Hardening, whose edges keep their own size. `ratios`: `shadowViewTexelRatios`.
 */
function softenedBox(shadow: AtlasCascadedShadowGenerator, ratios: readonly number[], index: number): number {
  if (shadow.filteringQuality === ShadowGenerator.QUALITY_LOW || shadow.useContactHardeningShadow || index >= shadow.tiles.length - 1) return 0;
  const quality = shadow.filteringQuality === ShadowGenerator.QUALITY_MEDIUM ? "medium" : "high";
  // Texels in the first cascade's: a ratio is the first's over a view's own.
  const next = SHADOW_KERNEL_BOX_TEXELS[shadowKernelTexels(quality, ratios[index + 1]!)] * ratios[index]! / ratios[index + 1]!;
  return next > SHADOW_KERNEL_BOX_TEXELS[shadowKernelTexels(quality, ratios[index]!)] ? Math.min(next, SHADOW_BOX_TEXELS * SHADOW_BOX_STRETCH) : 0;
}

/** Per cascade, the width its filter widens to (`softenedBox`) and the view depth it starts to widen at, 0 where it does not. Into `out`, a caller's kept list, two each. */
export function shadowCascadeSoftening(shadow: AtlasCascadedShadowGenerator, ratios: readonly number[], out: number[]): number[] {
  const count = shadow.tiles.length, ends = shadow.cascadeEnds;
  for (let index = 0; index < count; index++) {
    const box = ends[index]! > 0 ? softenedBox(shadow, ratios, index) : 0;
    out[index * 2] = box;
    out[index * 2 + 1] = box > 0 ? ends[index]! * SOFTENING_START : 0;
  }
  out.length = count * 2;
  return out;
}

const reachRatios: number[] = [];
/** How far a cascade's filter reads from the position at most, in its texels: `SHADOW_FILTER_REACH_TEXELS`, or half the box it widens to and a texel for its taps' own. */
export function shadowCascadeReach(shadow: AtlasCascadedShadowGenerator, index: number): number {
  return Math.max(SHADOW_FILTER_REACH_TEXELS, softenedBox(shadow, shadowViewTexelRatios(shadow, reachRatios), index) / 2 + 1);
}

/** Texture fetches per shaded pixel and view: the kernel's taps, with or without receiver-plane bias. */
export function shadowFilterFetches(quality: "low" | "medium" | "high", ratio: number): number {
  const kernel = shadowKernelTexels(quality, ratio);
  return kernel === 7 ? 16 : kernel === 5 ? 9 : 4;
}

/**
 * Texture fetches of a Contact Hardening lookup at most, whatever the view's texels: its search for what blocks the light,
 * then the compare taps, which one that finds nothing leaves out.
 */
export function shadowContactFetches(quality: "low" | "medium" | "high"): number {
  return quality === "low" ? 16 + 16 : quality === "medium" ? 16 + 32 : 32 + 64;
}

/** Texture fetches where a cascade's filter has widened (`shadowCascadeSoftening`): these, or half of them off a shadow's edge. */
export const SHADOW_SOFTENED_FETCHES = 16;

/**
 * Per view of `shadow` as last drawn, its filter's texture fetches (`shadowFilterFetches`; Contact Hardening's at most,
 * `shadowContactFetches`) and the view depth from which a cascade's widens to `SHADOW_SOFTENED_FETCHES`, null where it does not.
 */
export function shadowViewFetches(shadow: AtlasShadowGenerator | AtlasCascadedShadowGenerator): { taps: number; widensAt: number | null }[] {
  const ratios = shadowViewTexelRatios(shadow);
  const softening = shadow instanceof AtlasCascadedShadowGenerator ? shadowCascadeSoftening(shadow, ratios, []) : [];
  const quality = shadow.filteringQuality === ShadowGenerator.QUALITY_LOW ? "low" : shadow.filteringQuality === ShadowGenerator.QUALITY_MEDIUM ? "medium" : "high";
  return ratios.map((ratio, index) => ({
    taps: shadow.useContactHardeningShadow ? shadowContactFetches(quality) : shadowFilterFetches(quality, ratio),
    widensAt: softening[index * 2]! > 0 ? softening[index * 2 + 1]! : null,
  }));
}

/**
 * How far the widest kernel reads from the position, in texels: its outer taps lie up to 3.2 texels out and each
 * compares the texels within one of it. A receiver-plane comparison extrapolates the receiver's plane that far. A
 * cascade's widened filter reads farther (`shadowCascadeReach`).
 */
export const SHADOW_FILTER_REACH_TEXELS = 4;

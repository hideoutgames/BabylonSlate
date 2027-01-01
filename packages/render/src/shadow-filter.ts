import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import type { Scene } from "@babylonjs/core/scene";
import { AtlasCascadedShadowGenerator, type AtlasShadowGenerator } from "./shadow-atlas";
import { sceneRenderingSettings } from "./render-settings";
import { shadowDebugOff } from "./shadow-debug";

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
/** The widest box the light block's sixteen taps cover texel by texel, whatever the position within one, and the widest it takes nine for. */
export const SHADOW_BOX_TEXELS = 7;
/** The widest box nine taps cover so; over one of up to `SHADOW_BOX_TEXELS` they stand further apart. */
export const SHADOW_NINE_BOX_TEXELS = 5;
/** How far past that a box may be stretched: its taps then stand further apart, and its edge has faint steps. */
const SHADOW_BOX_STRETCH = 1.5;
/** The widest box a cascade's filter takes: where the next cascade's edges are wider still, its own stay sharper than those. */
const SHADOW_BOX_MOST_TEXELS = SHADOW_BOX_TEXELS * SHADOW_BOX_STRETCH;
/** From which share of a cascade's far end on its filter widens (`shadowCascadeSoftening`). */
const SOFTENING_START = 0.85;

/**
 * The width a cascade's filter widens to by its far end, as a box in its own texels, so that a shadow's edge is as soft
 * there as in the next cascade's texels just past it; 0 where it does not widen: the last cascade, low filter quality
 * (four taps everywhere) and Contact Hardening, whose edges keep their own size. Uncapped: `SHADOW_BOX_MOST_TEXELS` is the
 * most the taps draw. `ratios`: `shadowViewTexelRatios`.
 */
function softenedBox(shadow: AtlasCascadedShadowGenerator, ratios: readonly number[], index: number): number {
  if (shadow.filteringQuality === ShadowGenerator.QUALITY_LOW || shadow.useContactHardeningShadow || index >= shadow.tiles.length - 1) return 0;
  const quality = shadow.filteringQuality === ShadowGenerator.QUALITY_MEDIUM ? "medium" : "high";
  // Texels in the first cascade's: a ratio is the first's over a view's own.
  const next = SHADOW_KERNEL_BOX_TEXELS[shadowKernelTexels(quality, ratios[index + 1]!)] * ratios[index]! / ratios[index + 1]!;
  return next > SHADOW_KERNEL_BOX_TEXELS[shadowKernelTexels(quality, ratios[index]!)] ? next : 0;
}

/**
 * Per cascade, the width its filter widens to (`softenedBox`, at most `SHADOW_BOX_MOST_TEXELS`) and the view depth it starts
 * to widen at, 0 where it does not. Negative where the light block reads the next cascade for every pixel it mixes, not only
 * for one this cascade finds partly lit: where the width is capped, unless `shadowdebug cappedskip` is on. Into `out`, a caller's
 * kept list, two each.
 */
export function shadowCascadeSoftening(shadow: AtlasCascadedShadowGenerator, ratios: readonly number[], out: number[]): number[] {
  const count = shadow.tiles.length, ends = shadow.cascadeEnds, skipsCapped = !shadowDebugOff(shadow.getLight().getScene(), "cappedskip");
  for (let index = 0; index < count; index++) {
    const box = ends[index]! > 0 ? softenedBox(shadow, ratios, index) : 0;
    out[index * 2] = Math.min(box, SHADOW_BOX_MOST_TEXELS);
    out[index * 2 + 1] = box > 0 ? ends[index]! * SOFTENING_START * (skipsCapped || box <= SHADOW_BOX_MOST_TEXELS ? 1 : -1) : 0;
  }
  out.length = count * 2;
  return out;
}

const reachRatios: number[] = [];
/** How far a cascade's filter reads from the position at most, in its texels: `SHADOW_FILTER_REACH_TEXELS`, or half the box it widens to and a texel for its taps' own. */
export function shadowCascadeReach(shadow: AtlasCascadedShadowGenerator, index: number): number {
  return Math.max(SHADOW_FILTER_REACH_TEXELS, Math.min(softenedBox(shadow, shadowViewTexelRatios(shadow, reachRatios), index), SHADOW_BOX_MOST_TEXELS) / 2 + 1);
}

/**
 * Texture fetches of a lookup at a pixel: `clear` where the taps read first agree, as nearly everywhere but at a shadow's
 * edge, and `edge` where they do not and the rest are read too.
 */
export interface ShadowReads { clear: number; edge: number }

/** Each kernel's reads: the widest reads its middle and corners first, and then its sixteen taps besides. */
const KERNEL_READS = { 3: { clear: 4, edge: 4 }, 5: { clear: 5, edge: 9 }, 7: { clear: 5, edge: 21 } } as const satisfies Record<ShadowKernelTexels, ShadowReads>;
/** A widened filter's reads (`shadowCascadeSoftening`): a box of up to `SHADOW_BOX_TEXELS`, and a wider one. */
const NINE_READS: ShadowReads = { clear: 5, edge: 9 }, SIXTEEN_READS: ShadowReads = { clear: 8, edge: 16 };

/** A lookup's reads with the exact kernel a view of texel `ratio` takes at `quality`, with or without receiver-plane bias. */
export function shadowFilterFetches(quality: "low" | "medium" | "high", ratio: number): ShadowReads {
  return KERNEL_READS[shadowKernelTexels(quality, ratio)];
}

/**
 * A Contact Hardening lookup's reads, whatever the view's texels: its search for what blocks the light, all of them where
 * nothing does, then the compare taps.
 */
export function shadowContactFetches(quality: "low" | "medium" | "high"): ShadowReads {
  return quality === "low" ? { clear: 16, edge: 16 + 16 } : quality === "medium" ? { clear: 16, edge: 16 + 32 } : { clear: 32, edge: 32 + 64 };
}

/**
 * Whether `scene`'s surfaces draw every shadow with low quality's four taps, whatever its filter: CEL's, whose sharpened
 * edge a wider penumbra would only blur, as water's always do. The light block's `HAPTIC_SHADOW_NARROW` and the readout take it.
 */
export function sceneShadowsNarrow(scene: Scene): boolean {
  return sceneRenderingSettings(scene).mode === "cel";
}

/** The reads of a pixel from view depth `from` on, to the next band's or the view's end. */
export interface ShadowReadBand extends ShadowReads { from: number }

/**
 * Per view of `shadow` as last drawn, a lit pixel's texture fetches as the light block takes them, nearest band first, and
 * the view depth from which a cascade's filter widens (`shadowCascadeSoftening`), null where it does not. A local light's
 * view has one band. A cascade has one more from where its filter widens, from where it is wider than nine taps draw, and
 * from where it is mixed into the next: the next cascade's reads come on top there, but for `clear` where the light block
 * then leaves the next cascade out (`shadowCascadeSoftening`). In CEL every lookup takes four and no filter widens (`sceneShadowsNarrow`).
 */
export function shadowViewFetches(shadow: AtlasShadowGenerator | AtlasCascadedShadowGenerator): { bands: ShadowReadBand[]; widensAt: number | null }[] {
  const ratios = shadowViewTexelRatios(shadow);
  const quality = shadow.filteringQuality === ShadowGenerator.QUALITY_LOW ? "low" : shadow.filteringQuality === ShadowGenerator.QUALITY_MEDIUM ? "medium" : "high";
  const narrow = sceneShadowsNarrow(shadow.getLight().getScene());
  const kernels = ratios.map((ratio) => narrow ? KERNEL_READS[3] : shadow.useContactHardeningShadow ? shadowContactFetches(quality) : shadowFilterFetches(quality, ratio));
  if (!(shadow instanceof AtlasCascadedShadowGenerator)) return kernels.map((kernel) => ({ bands: [{ from: 0, ...kernel }], widensAt: null }));
  const softening = shadowCascadeSoftening(shadow, ratios, []), ends = shadow.cascadeEnds;
  return kernels.map((kernel, index) => {
    const end = ends[index]!, box = narrow ? 0 : softening[index * 2]!, next = end > 0 ? kernels[index + 1] : undefined;
    const widensAt = box > 0 ? Math.abs(softening[index * 2 + 1]!) : null, skipsNext = widensAt !== null && softening[index * 2 + 1]! > 0;
    const own = SHADOW_KERNEL_BOX_TEXELS[shadowKernelTexels(quality, ratios[index]!)];
    const sixteenAt = widensAt !== null && box > SHADOW_BOX_TEXELS ? widensAt + (end - widensAt) * (SHADOW_BOX_TEXELS - own) / (box - own) : Infinity;
    const mixesAt = next ? end - shadow.cascadeBlendPercentage * shadow.cascadeLengths[index]! : Infinity;
    const starts = [index ? ends[index - 1] || 0 : 0, widensAt ?? Infinity, sixteenAt, mixesAt].filter((from) => from < Infinity).sort((a, b) => a - b);
    const bands = starts.map((from) => {
      const { clear, edge } = from >= sixteenAt ? SIXTEEN_READS : widensAt !== null && from >= widensAt ? NINE_READS : kernel;
      if (!next || from < mixesAt) return { from, clear, edge };
      return { from, clear: skipsNext ? clear : clear + next.clear, edge: edge + next.edge };
    });
    return { bands, widensAt };
  });
}

/**
 * How far the widest kernel reads from the position, in texels: its outer taps lie up to 3.2 texels out and each
 * compares the texels within one of it. A receiver-plane comparison extrapolates the receiver's plane that far. A
 * cascade's widened filter reads farther (`shadowCascadeReach`).
 */
export const SHADOW_FILTER_REACH_TEXELS = 4;

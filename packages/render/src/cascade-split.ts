import { UNITS_PER_METRE } from "@haptic/core";
/**
 * The sun's cascade split. Babylon splits [near + minDistance · (far − near), shadowMaxZ] by mixing a logarithmic and a
 * uniform split with `lambda`; with a 10 cm near plane its log split puts almost nothing in the first cascade, so a
 * mix that stays usable is close to uniform and spends the near cascade's texels on tens of metres. Haptic anchors a
 * pure log split at `anchor` instead: cascade i ends at anchor · (D / anchor)^((i + 1) / N), which keeps the far end
 * where it was and concentrates texels near the camera. The first cascade alone ends FIRST_CASCADE_STRETCH times farther
 * out, which takes its length from the second: its texels and the second's differ by less at the border between them,
 * and sharp shadows start sooner as the camera comes near.
 *
 * Cascade 0 is drawn for the slice [anchor, end 0], not from the near plane; a stabilized cascade's bounding sphere
 * still covers everything nearer when it contains the camera's eye, which holds when k² · q ≥ 1 (k: the frustum's
 * corner slope, hypot(tanX, tanY); q: the log split's end 0 / anchor, before the stretch, which only adds room). Below
 * LOG_SPLIT_MARGIN, for orthographic cameras, and where the first cascade, stretched, would end later than the mix's (a
 * range short for its number of cascades, as Low's 80 m is for three), the split stays Babylon's mix from the near plane.
 */

/**
 * The near distance the log split starts from (2 m): closer spends more of the texels right at the camera, where one
 * covers the most pixels, and shortens every cascade.
 */
export const CASCADE_LOG_ANCHOR = 2 * UNITS_PER_METRE;
/**
 * How much farther than the log split the first cascade ends (8.5 m at Medium), at most half way, in the distance's
 * logarithm, to the end of the second, whose own end stays.
 */
export const FIRST_CASCADE_STRETCH = 1.445;
/** The mix Babylon's split keeps where the log split does not apply. */
export const CASCADE_UNIFORM_LAMBDA = 0.7;
/** k² · q above which cascade 0's sphere contains the eye with room to spare (1 is the boundary). */
const LOG_SPLIT_MARGIN = 1.2;

export interface CascadeSplitInput {
  /** Vertical field of view in radians; null for an orthographic camera. */
  fov: number | null;
  /** Width over height of the view. */
  aspect: number;
  near: number;
  /** The camera's far plane; 0 is infinite. */
  far: number;
  /** Shadow distance (`shadowMaxZ`). */
  distance: number;
  cascades: number;
  /** One cascade tile's edge in texels. */
  tile: number;
  /** Where the log split starts; null keeps Babylon's mix from the near plane. */
  anchor: number | null;
}

interface CascadeSplit {
  /** Babylon's `setMinMaxDistance` minimum, as a fraction of [near, far]. */
  minDistance: number;
  lambda: number;
  /** Where the first cascade ends instead of where Babylon's split puts it; null keeps Babylon's. */
  firstEnd: number | null;
  /** Per cascade, its far end in view depth (Babylon's `viewFrustumZ`). */
  ends: number[];
  /** Per cascade, map texels per metre of a stabilized cascade. */
  texelsPerMetre: number[];
}

/**
 * The split the sun's map draws for `input`: Babylon 9.40's `_splitFrustum`, with the log split anchored at `input.anchor` where it
 * applies and the first cascade's end moved to `firstEnd` by `AtlasCascadedShadowGenerator.splitView`. Ends mirror Babylon's own
 * computation, so they equal its `_viewSpaceFrustumsZ` for the same camera.
 */
export function cascadeSplit(input: CascadeSplitInput): CascadeSplit {
  const { near, cascades, tile } = input;
  const far = input.far || input.distance;
  const end = input.distance < far && input.distance >= near ? input.distance : far;
  const tanY = input.fov === null ? 0 : Math.tan(input.fov / 2);
  const k = Math.hypot(tanY * input.aspect, tanY);
  const anchor = input.anchor;
  const q = anchor === null ? 0 : (end / anchor) ** (1 / cascades);
  // Over a short range (a near far plane, Low's 80 m) the first cascade can end later than the mix's, whose nearest shadows are
  // then the finer: keep the mix there.
  const first = anchor === null ? 0 : anchor * q * (cascades > 1 ? Math.min(FIRST_CASCADE_STRETCH, Math.sqrt(q)) : 1);
  const mixEnd = CASCADE_UNIFORM_LAMBDA * (near * (end / near) ** (1 / cascades) - near - (end - near) / cascades) + near + (end - near) / cascades;
  const logSplit = input.fov !== null && anchor !== null && anchor > near && anchor < end
    && k * k * q >= LOG_SPLIT_MARGIN && first < mixEnd;
  const minDistance = logSplit ? (anchor - near) / (far - near) : 0;
  const lambda = logSplit ? 1 : CASCADE_UNIFORM_LAMBDA;
  const start = near + minDistance * (far - near);
  const firstEnd = logSplit && cascades > 1 ? first : null;
  const ends: number[] = [];
  const texelsPerMetre: number[] = [];
  for (let index = 0; index < cascades; index++) {
    const p = (index + 1) / cascades;
    const log = start * (end / start) ** p;
    const uniform = start + (end - start) * p;
    const z = index === 0 && firstEnd !== null ? firstEnd : lambda * (log - uniform) + uniform;
    const from = index === 0 ? start : ends[index - 1]!;
    ends.push(z);
    texelsPerMetre.push(tile / (2 * stabilizedRadius(from, z, k)) * UNITS_PER_METRE);
  }
  return { minDistance, lambda, firstEnd, ends, texelsPerMetre };
}

/** Babylon's stabilized cascade radius: the bounding sphere of the slice [from, to] about its corners' centroid, up to 1/16 unit. */
function stabilizedRadius(from: number, to: number, k: number): number {
  return Math.ceil(Math.hypot((to - from) / 2, k * to) * 16) / 16;
}

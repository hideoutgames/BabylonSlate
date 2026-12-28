import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { UNITS_PER_METRE, type WaterDefinition } from "@haptic/core";
import type { WaterRemovalCandidate } from "./water-scene-state";
import { WATER_REMOVAL_SLOTS } from "./water-shader-chunks";
export {
  WATER_GPU_WAVES_DEFINE,
  WATER_BLEND_DEFINE,
  WATER_HOST_WAVES_DEFINE,
  WATER_HOST_SAMPLER,
  WATER_HOST_FOAM_UNIFORM,
  HOST_FFT_UNIFORMS,
  WATER_NODE_BLEND_DEFINE,
  WATER_BLEND_ATTRIBUTE_CONDITION,
  WATER_FFT_DEFINE,
  WATER_FFT_SAMPLER,
  WATER_ORIGIN_UNIFORM,
  WATER_PATTERN_SAMPLER,
  WATER_PATTERN_TEXELS,
  WATER_SURFACE_SAMPLER,
  waterFoamDrift,
  waterFoamThresholdOf,
} from "./water-shader-defines";
export {
  aerialPerspectiveSource,
  causticsHelper,
  FOAM_TILES,
  foamHelpers,
  patternHelpers,
  placeSource,
  horizonHazeSource,
  horizonLiftSource,
  marchSource,
  transmittanceSource,
  WATER_FAR_ROUGHNESS,
  WATER_GLOSS_FALLOFF,
  WATER_GLINT_SLOPE_SHARE,
  WATER_LOST_SLOPE_SHARE,
  fresnelSource,
  planarLookupSource,
  reflectionKeepSource,
  REMOVAL_HELPER,
  shorelineSource,
  silhouetteFallbackSource,
  slopeVarianceSource,
  waterEdgeSource,
  WATER_REMOVAL_SLOTS,
} from "./water-shader-chunks";
export {
  waterAbsorption,
  placeholderField,
  sceneWaterBindingData,
  sceneWaterBodyLight,
  sceneWaterNodeLighting,
  type WaterRemovalCandidate,
} from "./water-scene-state";
export {
  WATER_VERTEX_WAVE_UNIFORMS,
  WATER_CLOCK_UNIFORM,
  waterWaveBlockSource,
  WATER_EYE_UNIFORM,
  WATER_NODE_FOAM_UNIFORM,
  WATER_NODE_SUN_UNIFORM,
  WATER_NODE_VARYING,
  WATER_WAVES_HANDOFF,
  WATER_HOST_VARYING,
  WATER_HOST_HANDOFF,
  WATER_FOLLOW_HANDOFF,
  waterWaveNodeSources,
  waterBlendCullSource,
  stripShaderComments,
} from "./water-shader-source";
export {
  setWaterGridOffsetSource,
  waterGridOffset,
  WaterVertexWaves,
  setMeshVertexWaves,
  meshVertexWaves,
  waterWaveGain,
} from "./water-vertex-waves";

/** Object contact distances are encoded up to three contact-foam widths (1-8 m, in world units). */
export const contactRange = (water: WaterDefinition) =>
  Math.max(UNITS_PER_METRE, Math.min(8 * UNITS_PER_METRE, water.contactFoamWidth * 3));

/** Each removal slot's (shape code, half extents) and inverse world matrix (`REMOVAL_HELPER`); the Water Cut block's too. */
export const WATER_REMOVAL_SHAPE_UNIFORMS = Array.from({ length: WATER_REMOVAL_SLOTS }, (_, i) => `hapticWaterRemovalShape${i}`);
/** The box around every removal volume a mesh cuts (`waterRemovalBounds`): its centre and its half size, negative with none. */
export const WATER_REMOVAL_BOUNDS_UNIFORMS = ["hapticWaterRemovalCentre", "hapticWaterRemovalReach"] as const;
export const WATER_REMOVAL_UNIFORMS = Array.from({ length: WATER_REMOVAL_SLOTS }, (_, i) => `hapticWaterRemoval${i}`);

/**
 * The nearest `WATER_REMOVAL_SLOTS` of the render's enabled removal volumes (`WaterBindingData.removals`) that reach
 * `mesh`'s bounds, nearest first, into `selected`; `gaps` is scratch of `WATER_REMOVAL_SLOTS + 1`. By insertion into
 * the slots: no per-render arrays. The Water Cut block cuts these volumes.
 */
export function selectWaterRemovals(removals: readonly WaterRemovalCandidate[], mesh: AbstractMesh | null | undefined, selected: WaterRemovalCandidate[], gaps: Float64Array): void {
  selected.length = 0;
  if (removals.length === 0) return;
  const center = mesh?.getBoundingInfo().boundingSphere;
  for (const entry of removals) {
    const gap = center ? Vector3.Distance(center.centerWorld, entry.position) - entry.radius - center.radiusWorld : 0;
    if (gap > 0) continue;
    let at = selected.length;
    while (at > 0 && gaps[at - 1]! > gap) at--;
    if (at >= WATER_REMOVAL_SLOTS) continue;
    for (let j = Math.min(selected.length, WATER_REMOVAL_SLOTS - 1); j > at; j--) { selected[j] = selected[j - 1]!; gaps[j] = gaps[j - 1]!; }
    selected[at] = entry; gaps[at] = gap;
    if (selected.length > WATER_REMOVAL_SLOTS) selected.length = WATER_REMOVAL_SLOTS;
  }
}

/** Slack of the removal bounds (world units: 10 cm), far past float32 rounding of a world position. */
const REMOVAL_BOUNDS_SLACK = 10;
/**
 * The world box around the volumes `selected` (centre x, y, z, then half size x, y, z, into `out`), outside which the
 * Water Cut block tests none of them: they cut nothing there. A negative half size with no volume.
 */
export function waterRemovalBounds(selected: readonly WaterRemovalCandidate[], out: Float64Array): void {
  for (let axis = 0; axis < 3; axis++) {
    let low = Infinity, high = -Infinity;
    for (const { position, radius } of selected) {
      const at = axis === 0 ? position.x : axis === 1 ? position.y : position.z;
      low = Math.min(low, at - radius);
      high = Math.max(high, at + radius);
    }
    out[axis] = selected.length ? (low + high) / 2 : 0;
    out[axis + 3] = selected.length ? (high - low) / 2 + REMOVAL_BOUNDS_SLACK : -1;
  }
}

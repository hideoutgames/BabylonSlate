import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { shadowMapVertexNormalBias } from "@babylonjs/core/Shaders/ShadersInclude/shadowMapVertexNormalBias";
import { checkedShader } from "./checked-shader";
import { SHADOW_FILTER_REACH_TEXELS } from "./shadow-filter";

/** The steepest slope (a tangent) the normal bias keeps pace with; past it, a face takes next to no light. */
const NORMAL_BIAS_STEEPEST = 8;

/**
 * Babylon takes a caster's vertices in along their normals by the normal bias, which sets each face back from the light
 * by the bias times the tangent of its angle to it. At a hard edge, whose vertices are split for each face, the faces
 * also move apart, and light falls through the gap as specks in the shadow. Every caster program (Babylon's, an authored
 * graph's, the retained casters') sets its vertices back by that same depth along the light's own ray instead: vertices
 * at one place stay in line with the light, so the map draws no gap between them.
 */
ShaderStore.IncludesShadersStore[shadowMapVertexNormalBias.name] = checkedShader(shadowMapVertexNormalBias.shader, "shadow normal bias")
  // A face turned from the light is set back like one turned to it.
  .replace(/#ifdef SM_NORMALBIAS_TWOSIDED\s+normalBiasSM\*=sign\(ndlSM\);\s+#endif/, "")
  // A caster without normals (a zero one) stays where it is.
  .replace("worldPos.xyz-=vNormalW*normalBiasSM;",
    `worldPos.xyz-=worldLightDirSM*(normalBiasSM*dot(vNormalW,vNormalW)/max(abs(ndlSM),sinNLSM/${NORMAL_BIAS_STEEPEST.toFixed(1)}));`).value;

export type DirectionalShadowBiasInput = {
  /** Current orthographic projection spans, in world units. */
  width: number;
  height: number;
  depth: number;
  /** Actual allocation dimensions, after admission and allocation recovery. */
  mapWidth: number;
  mapHeight: number;
  filter: "pcf" | "pcss" | "none";
  filterQuality: "low" | "medium" | "high";
  /** Effective native CSM depth clamp, not merely the requested setting. */
  depthClamp: boolean;
  authoredDepthBias: number;
  authoredNormalBias: number;
};

export type DirectionalShadowBias = {
  bias: number;
  normalBias: number;
  worldTexelSize: number;
  /** Normalized comparison-depth change per unit of native generator.bias. */
  depthScale: number;
};

/**
 * World texels of normal inset for smooth-normal casters in automatic
 * directional mode. The receiver-plane correction extrapolates each triangle's
 * own plane across the filter's reach (`SHADOW_FILTER_REACH_TEXELS`, farther in a
 * cascade whose filter widens: `shadowCascadeReach`), so at a
 * sculpted heightfield's concave edges the neighbouring triangle rises above it
 * and self-shadows as dark lines along the geometry. Insetting the caster by
 * that reach removes them; continuous normals mean the inset cannot open
 * split-normal edges.
 */
export const SMOOTH_CASTER_NORMAL_BIAS_TEXELS = SHADOW_FILTER_REACH_TEXELS;
const smoothNormalCasters = new WeakSet<object>();

/** Marks a caster whose vertex normals are continuous everywhere, such as a landscape chunk. */
export function markSmoothNormalShadowCaster(mesh: object): void {
  smoothNormalCasters.add(mesh);
}

/** Whether `mesh` draws with a normal bias of its own (`casterNormalBias`), not the map's. */
export function isSmoothNormalShadowCaster(mesh: object): boolean {
  return smoothNormalCasters.has(mesh);
}

/** The normal bias to draw `caster` with: the effective bias, raised for smooth-normal casters to the `reach` in texels of the filter that reads the map, when `worldTexelSize` is known. */
export function casterNormalBias(caster: object, normalBias: number, worldTexelSize: number, reach = SMOOTH_CASTER_NORMAL_BIAS_TEXELS): number {
  return smoothNormalCasters.has(caster) && worldTexelSize > 0
    ? Math.max(normalBias, reach * worldTexelSize)
    : normalBias;
}

function nonNegativeFinite(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function positiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/**
 * Automatic bias for orthographic directional maps only. Authored depth bias
 * is a native-unit floor; authored normal bias is the world-space floor AND
 * bound. Automatically insetting split-normal vertices can open hard contacts,
 * so adaptation adds no normal displacement, except for smooth-normal casters
 * (`casterNormalBias`).
 *
 * Babylon 9.40's GLSL shadowMapVertexMetric applies half of native bias
 * to normalized hardware depth, including reverse depth. CSM depth clamping
 * writes that metric plus another native bias in shadowMapFragment (1.5 total).
 * Color-depth filters add one native bias. PCSS uses hardware depth for its
 * final comparison, while its separate blocker color metric receives 1.5.
 */
export function resolveDirectionalShadowBias(
  input: DirectionalShadowBiasInput,
): DirectionalShadowBias {
  const hardwareDepth = input.filter === "pcf" || input.filter === "pcss";
  const depthScale = hardwareDepth
    ? input.depthClamp && input.filter !== "pcss"
      ? 1.5
      : 0.5
    : 1;
  const result: DirectionalShadowBias = {
    bias: nonNegativeFinite(input.authoredDepthBias),
    normalBias: nonNegativeFinite(input.authoredNormalBias),
    worldTexelSize: 0,
    depthScale,
  };
  if (
    !positiveFinite(input.width) ||
    !positiveFinite(input.height) ||
    !positiveFinite(input.depth) ||
    !positiveFinite(input.mapWidth) ||
    !positiveFinite(input.mapHeight)
  )
    return result;

  const worldTexelSize = Math.max(
    input.width / input.mapWidth,
    input.height / input.mapHeight,
  );
  if (!positiveFinite(worldTexelSize)) return result;
  result.worldTexelSize = worldTexelSize;

  // The filter's receiver-plane correction covers its own footprint
  // (`SHADOW_FILTER_REACH_TEXELS`). The caster needs only the smallest validated
  // raster correction (one quarter of a world texel), independent of that kernel.
  // PCSS quality changes sample
  // count, not a fixed filter width, so it uses only the base raster correction.
  const normalizedCorrection = ((input.filter === "pcf" ? 0.25 : 0.5) * worldTexelSize) / input.depth;
  // Match the authored native-depth range for pathological/recovering extents.
  // This is a numerical guard, not a guarantee for arbitrary thin geometry.
  result.bias = Math.max(
    result.bias,
    Math.min(0.05, normalizedCorrection / depthScale),
  );
  return result;
}

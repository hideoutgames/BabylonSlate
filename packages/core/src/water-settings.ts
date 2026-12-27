import { isWaterStyle, normalizeWaterStyle, type WaterStyle, type WaterStyling } from "./water-style";
import { UNITS_PER_METRE } from "./world-units";

/**
 * Water Blend Distance (world units) of a project that never set it: water bodies this close morph into one surface
 * (`evaluateWaterBlend`). 0 turns blending off.
 */
export const DEFAULT_WATER_BLEND_DISTANCE = 8 * UNITS_PER_METRE;
export const MAX_WATER_BLEND_DISTANCE = 64 * UNITS_PER_METRE;

/** Project water settings, stored with the render settings (`RenderProjectSettings.water`) and quality-independent. */
export interface WaterProjectSettings {
  /** Water Blend Distance: world units within which water bodies blend into one surface, for rendering and queries alike. */
  blendDistance: number;
  /** Water Style: how water without a Custom Material looks (`WATER_STYLES`). */
  style: WaterStyle;
  /** Waves From Style: the style sets the waves of Water assets that leave them at their defaults; off, only the look. */
  styleWaves: boolean;
}

/** A Scene's Water settings over the project's; an absent field inherits. */
export type WaterOverrides = Partial<WaterStyling>;

export function normalizeWaterOverrides(value: unknown): WaterOverrides {
  const { style, styleWaves }: Partial<Record<keyof WaterStyling, unknown>> = value && typeof value === "object" ? value : {};
  return {
    ...(isWaterStyle(style) ? { style } : {}), ...(typeof styleWaves === "boolean" ? { styleWaves } : {}),
  };
}

export function normalizeWaterBlendDistance(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(MAX_WATER_BLEND_DISTANCE, value))
    : DEFAULT_WATER_BLEND_DISTANCE;
}

export function normalizeWaterProjectSettings(value: unknown): WaterProjectSettings {
  const v = value && typeof value === "object" && !Array.isArray(value) ? value as Partial<WaterProjectSettings> : undefined;
  return {
    blendDistance: normalizeWaterBlendDistance(v?.blendDistance), style: normalizeWaterStyle(v?.style), styleWaves: v?.styleWaves !== false,
  };
}

/**
 * Parts of water the `waterdebug` console command switches off for a Play session, to measure what each costs (the
 * Feature Test Check's Water Breakdown): every water surface (`water`), its depth pre-pass (`prepass`), its lighting
 * (`lighting`: drawn unlit), the shadows it receives (`shadows`), its per-pixel waves (`waves`: normals, crest foam and
 * subsurface light; the vertex displacement stays) and its shore, contact and edge foam (`foam`).
 */
export const WATER_DEBUG_PARTS = ["water", "prepass", "lighting", "shadows", "waves", "foam"] as const;
export type WaterDebugPart = (typeof WATER_DEBUG_PARTS)[number];

/** The styling in effect: the project's Water settings, then each of `overrides` (the Scene's, the session's) over them. */
export function resolveWaterStyling(project: unknown, ...overrides: unknown[]): WaterStyling {
  const { style, styleWaves } = normalizeWaterProjectSettings(Object.assign({}, project, ...overrides.map(normalizeWaterOverrides)));
  return { style, styleWaves };
}

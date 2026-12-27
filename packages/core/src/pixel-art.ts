import { DEFAULT_OUTLINE_PROPERTIES, normalizeOutlineColor } from "./outline-component";
import { PIXEL_ART_SAMPLES } from "./render-quality";
import { UNITS_PER_METRE } from "./world-units";

/**
 * Pixel Art: the world drawn as few, large, hard pixels. The project decides the look (these settings); a device's
 * Scalability decides how many samples each game pixel is voted from (`ResolutionQuality.pixelArtSamples`).
 */
export interface PixelArtSettings {
  enabled: boolean;
  /** What the grid of game pixels is fixed to (`PIXEL_ART_STYLES`). */
  style: PixelArtStyle;
  /**
   * How many game pixels tall the picture is. A game pixel is a whole number of output pixels (`pixelArtGrid`), so the
   * picture is this tall only where the output's height divides by it.
   */
  height: number;
  outlinesEnabled: boolean;
  outlineColor: [number, number, number];
  /** Whole game pixels. */
  outlineWidth: number;
  /** How much of the outlined surface's own color the line takes: 0 draws the Outline Color, 1 the surface's. */
  outlineSurfaceTint: number;
  /** Fade the line's strength between the two camera distances in scene units: a line cannot get thinner than a pixel. */
  outlineDistanceFadeEnabled: boolean;
  outlineFadeStart: number;
  outlineFadeEnd: number;
}

/**
 * What a game pixel stays with: `screen`, a fixed grid the world moves behind, or `world`, grids that move with what they
 * show, so that a thing keeps its pixels while the camera moves.
 */
export const PIXEL_ART_STYLES = ["screen", "world"] as const;
export type PixelArtStyle = (typeof PIXEL_ART_STYLES)[number];

/** Missing scene keys inherit independently, including after project edits. */
export type PixelArtOverrides = Partial<PixelArtSettings>;

const DEFAULT_PIXEL_ART_SETTINGS: Readonly<PixelArtSettings> = {
  enabled: false,
  style: "screen",
  height: 240,
  outlinesEnabled: false,
  outlineColor: [...DEFAULT_OUTLINE_PROPERTIES.color],
  outlineWidth: 1,
  outlineSurfaceTint: 0,
  outlineDistanceFadeEnabled: false,
  // Camera distances in world units: the fade runs from 50 m to 100 m.
  outlineFadeStart: 50 * UNITS_PER_METRE,
  outlineFadeEnd: 100 * UNITS_PER_METRE,
};

export const PIXEL_ART_LIMITS = {
  height: [48, 1080],
  outlineWidth: [1, 4],
  outlineSurfaceTint: [0, 1],
  outlineFadeStart: [0, 999_999.9375],
  outlineFadeEnd: [0.01, 1_000_000],
} as const;

/** The limits that hold whole numbers. */
const WHOLE: ReadonlySet<keyof typeof PIXEL_ART_LIMITS> = new Set(["height", "outlineWidth"]);

/** Invalid override values inherit; finite out-of-range values are clamped. */
export function normalizePixelArtOverrides(value: unknown): PixelArtOverrides {
  if (!value || typeof value !== "object") return {};
  const source = value as Record<string, unknown>;
  const result: PixelArtOverrides = {};
  for (const key of ["enabled", "outlinesEnabled", "outlineDistanceFadeEnabled"] as const)
    if (typeof source[key] === "boolean") result[key] = source[key];
  if (PIXEL_ART_STYLES.includes(source.style as PixelArtStyle)) result.style = source.style as PixelArtStyle;
  const outlineColor = normalizeOutlineColor(source.outlineColor);
  if (outlineColor) result.outlineColor = outlineColor;
  for (const key of Object.keys(PIXEL_ART_LIMITS) as (keyof typeof PIXEL_ART_LIMITS)[]) {
    const number = source[key];
    if (typeof number !== "number" || !Number.isFinite(number)) continue;
    const [min, max] = PIXEL_ART_LIMITS[key];
    result[key] = Math.min(max, Math.max(min, WHOLE.has(key) ? Math.round(number) : number));
  }
  return result;
}

export function normalizePixelArtSettings(value: unknown): PixelArtSettings {
  return resolveOutlineFadeRange({
    ...DEFAULT_PIXEL_ART_SETTINGS,
    outlineColor: [...DEFAULT_PIXEL_ART_SETTINGS.outlineColor],
    ...normalizePixelArtOverrides(value),
  });
}

export function resolvePixelArtSettings(project: unknown, overrides?: unknown): PixelArtSettings {
  return resolveOutlineFadeRange({
    ...normalizePixelArtSettings(project),
    ...normalizePixelArtOverrides(overrides),
  });
}

/** Validate the pair after inheritance without inventing sparse override keys. */
function resolveOutlineFadeRange(settings: PixelArtSettings): PixelArtSettings {
  // At large distances a 0.01 range can collapse to equal float32 shader endpoints: keep one representable step.
  const step = 2 ** (Math.floor(Math.log2(Math.max(1, Math.fround(settings.outlineFadeStart)))) - 23);
  settings.outlineFadeEnd = Math.max(settings.outlineFadeEnd, settings.outlineFadeStart + Math.max(0.01, step));
  return settings;
}

/** How a Pixel Art picture lies on an output. */
export interface PixelArtGrid {
  /** Output pixels a side of one game pixel. */
  pixel: number;
  /** Game pixels across and down. Enlarged they cover the output; the last column and row may show only in part. */
  width: number;
  height: number;
  /** Samples a side of one game pixel: the world draws `width * samples` by `height * samples`. */
  samples: number;
}

/**
 * The grid for an `output` in real pixels, fixed to its top left corner. A game pixel is the whole number of output
 * pixels that brings the picture nearest `height` game pixels tall. `samples` is what the device asks for
 * (`PIXEL_ART_SAMPLES`), lowered until the world draws no more than `budget`, the size the same view draws at without
 * Pixel Art, but never under two a side: a vote needs something to choose from.
 */
export function pixelArtGrid(
  output: { width: number; height: number },
  height: number,
  samples: number,
  budget?: { width: number; height: number } | null,
): PixelArtGrid {
  const outputWidth = Math.max(1, Math.floor(output.width)), outputHeight = Math.max(1, Math.floor(output.height));
  const rows = Math.min(PIXEL_ART_LIMITS.height[1], Math.max(PIXEL_ART_LIMITS.height[0], Math.round(height)));
  const pixel = Math.max(1, Math.round(outputHeight / rows));
  const width = Math.ceil(outputWidth / pixel), tall = Math.ceil(outputHeight / pixel);
  const [fewest, most] = PIXEL_ART_SAMPLES;
  const asked = Math.min(most, Math.max(fewest, Math.round(samples)));
  const afforded = budget ? Math.floor(Math.min(budget.width / width, budget.height / tall) + 1e-6) : asked;
  return { pixel, width, height: tall, samples: Math.max(fewest, Math.min(asked, afforded)) };
}

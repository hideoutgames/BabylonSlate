import type { WaterDefinition } from "./water";
import { createDefaultWaterDefinition } from "./water";
import { UNITS_PER_METRE } from "./world-units";

const M = UNITS_PER_METRE;

/** Which built-in Material draws a style: the realistic water graph. */
export type WaterShading = "realistic";
/** The most of the wave simulation each shading can show (FFT Size and FFT Cascades), whatever the Water quality asks. */
export const WATER_SHADING_SIMULATION: Readonly<Record<WaterShading, { size: number; cascades: number }>> = {
  realistic: { size: Infinity, cascades: Infinity },
};

/**
 * What a style changes of the realistic shading, as uniforms alone: every realistic style draws the same programs, so
 * switching between them compiles nothing. The values of `overcast` leave the shading as it is without a style.
 */
export interface WaterStyleLight {
  /**
   * How far the mirrored sky ray rises (0 to 1), as the slopes a rough sea shows an eye at a grazing angle turn it: the
   * water then takes its colour from the blue above, not from the pale band at the horizon and the ground below it.
   */
  skyLift: number;
  /** What a ray that leaves below the horizon keeps of the sky (0 to 1). */
  skyKeep: number;
  /** How much tighter the sun's highlight is than the waves a pixel does not resolve make it (1 as they make it). */
  glint: number;
  /** Strength of the sparkles in the sun's path (0 is none, and reads nothing). */
  sparkle: number;
  /** How far the light the shallows scatter in Shallow Color hides the ground below them (0 to 1). */
  scatter: number;
  /** How far the wind draws the foam into streaks along it (0 to 1). */
  streak: number;
  /** How much of the water's own haze toward the horizon there is (1 all of it). */
  haze: number;
}

/** The look a style gives a Water asset that leaves it at its defaults (`styledWaterDefinition`): drawing alone reads it. */
export type WaterStyleLook = Partial<Pick<WaterDefinition,
  "shallowColor" | "deepColor" | "foamColor" | "opacity" | "roughness" | "reflectionStrength" | "depthColorDistance" | "foamAmount"
  | "foamWidth" | "crestFoam" | "contactFoamWidth" | "surfaceFoam" | "subsurface" | "refraction" | "caustics" | "colorVariation">>;
/** The waves a style gives it, by the same rule: drawing, physics and queries read them alike. */
export type WaterStyleWaves = Partial<Pick<WaterDefinition,
  "waveHeight" | "waveLength" | "swellHeight" | "swellLength" | "waveSpread" | "detailWaves" | "steepness" | "peakSharpness">>;

export interface WaterStyleDefinition {
  label: string;
  /** One line, for the option's row in the dropdown. */
  description: string;
  shading: WaterShading;
  look: WaterStyleLook;
  waves: WaterStyleWaves;
  light: WaterStyleLight;
}

const PLAIN_LIGHT: WaterStyleLight = { skyLift: 0, skyKeep: 0.55, glint: 1, sparkle: 0, scatter: 0, streak: 0, haze: 1 };

export const WATER_STYLES = {
  brightDay: {
    label: "Bright Day",
    description: "Clear, deep blue water under a clean sky.",
    shading: "realistic",
    look: {
      shallowColor: [0.4, 0.93, 0.98], deepColor: [0.015, 0.25, 0.41], depthColorDistance: 7 * M, colorVariation: 0.6,
      crestFoam: 0.22, subsurface: 1.2, caustics: 0.7,
    },
    waves: {},
    light: { skyLift: 0.3, skyKeep: 0.85, glint: 1.5, sparkle: 0.3, scatter: 0.1, streak: 0, haze: 0.5 },
  },
  sunny: {
    label: "Sunny",
    description: "Warm blue-green water with a glittering sun path.",
    shading: "realistic",
    look: {
      shallowColor: [0.42, 0.98, 0.9], deepColor: [0.02, 0.31, 0.4], depthColorDistance: 7 * M, colorVariation: 0.7,
      crestFoam: 0.14, subsurface: 1.8, caustics: 0.9,
    },
    waves: { waveHeight: 0.3 * M },
    light: { skyLift: 0.26, skyKeep: 0.8, glint: 1.4, sparkle: 1, scatter: 0.16, streak: 0, haze: 0.5 },
  },
  tropical: {
    label: "Tropical",
    description: "Calm, clear turquoise water with a bright visible bottom.",
    shading: "realistic",
    look: {
      shallowColor: [0.3, 0.95, 0.9], deepColor: [0.02, 0.42, 0.55], depthColorDistance: 12 * M, colorVariation: 0.9,
      crestFoam: 0.05, foamAmount: 0.7, subsurface: 1.4, caustics: 1, refraction: 0.45,
    },
    waves: { waveHeight: 0.2 * M, swellHeight: 0.06 * M },
    light: { skyLift: 0.3, skyKeep: 0.8, glint: 1.6, sparkle: 0.6, scatter: 0.36, streak: 0, haze: 0.5 },
  },
  overcast: {
    label: "Overcast",
    description: "Slate blue open sea under a pale sky.",
    shading: "realistic", look: {}, waves: {}, light: PLAIN_LIGHT,
  },
  storm: {
    label: "Storm",
    description: "Dark, steep seas streaked with foam.",
    shading: "realistic",
    look: {
      shallowColor: [0.42, 0.76, 0.74], deepColor: [0.06, 0.14, 0.17], foamColor: [0.82, 0.92, 1], depthColorDistance: 4 * M,
      colorVariation: 0.3, crestFoam: 0.85, surfaceFoam: 0.16, foamAmount: 1, foamWidth: 1.4 * M, contactFoamWidth: 0.7 * M,
      subsurface: 0.8, caustics: 0, roughness: 0.16,
    },
    waves: { waveHeight: 0.95 * M, waveLength: 20 * M, swellHeight: 0.4 * M, swellLength: 55 * M, waveSpread: 0.4, steepness: 0.7 },
    light: { skyLift: 0.05, skyKeep: 0.5, glint: 1, sparkle: 0, scatter: 0.15, streak: 0.68, haze: 1.2 },
  },
  murky: {
    label: "Murky",
    description: "Still green-brown water that hides its bottom, for rivers and swamps.",
    shading: "realistic",
    look: {
      shallowColor: [0.32, 0.46, 0.3], deepColor: [0.15, 0.21, 0.13], depthColorDistance: 2.4 * M, colorVariation: 0.8,
      crestFoam: 0.02, foamAmount: 0.4, subsurface: 0.4, caustics: 0.1, refraction: 0.25,
    },
    waves: { waveHeight: 0.14 * M, swellHeight: 0 },
    light: { skyLift: 0.15, skyKeep: 0.8, glint: 1.2, sparkle: 0, scatter: 0.3, streak: 0, haze: 0.8 },
  },
} as const satisfies Record<string, WaterStyleDefinition>;

/** The project's Water Style: how every water body looks. A Scene may set its own. */
export type WaterStyle = keyof typeof WATER_STYLES;
export const WATER_STYLE_IDS = Object.keys(WATER_STYLES) as readonly WaterStyle[];
/** What a new project, and any that never chose, draws its water with. */
export const DEFAULT_WATER_STYLE: WaterStyle = "brightDay";

export const isWaterStyle = (value: unknown): value is WaterStyle => typeof value === "string" && Object.hasOwn(WATER_STYLES, value);
export const normalizeWaterStyle = (value: unknown): WaterStyle => isWaterStyle(value) ? value : DEFAULT_WATER_STYLE;
export const waterStyleDefinition = (style: WaterStyle): WaterStyleDefinition => WATER_STYLES[style];

const DEFAULT_WATER = createDefaultWaterDefinition();
const sameValue = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((value, index) => value === b[index]) : a === b;

/** How water is styled: its Water Style, and whether that sets the waves too (Waves From Style). */
export type WaterStyling = Readonly<{ style: WaterStyle; styleWaves: boolean }>;
export const sameWaterStyling = (a: WaterStyling, b: WaterStyling): boolean =>
  a.style === b.style && a.styleWaves === b.styleWaves;
const stylingWaves = ({ style, styleWaves }: WaterStyling): WaterStyleWaves => styleWaves ? waterStyleDefinition(style).waves : {};

/** What `styling` gives a Water asset for each value it leaves at its default. */
export const waterStylingValues = (styling: WaterStyling, waves: WaterStyling = styling): Partial<WaterDefinition> =>
  ({ ...waterStyleDefinition(styling.style).look, ...stylingWaves(waves) });

/**
 * `water` as `styling` has it: each value the asset leaves at its default becomes the style's, and a value set on the
 * asset wins, so what a user types is what they get under every style. That goes for the look and, with Waves From Style,
 * for the waves too, which physics and queries then follow. A Custom Material keeps its shading, and its water nodes give
 * these values. `waves` is the styling the waves follow while a switch still shows the ones before it (`WaterStyleEase`).
 */
export function styledWaterDefinition(water: WaterDefinition, styling: WaterStyling, waves: WaterStyling = styling): WaterDefinition {
  const styled: WaterDefinition = { ...water };
  for (const [field, value] of Object.entries(waterStylingValues(styling, waves)) as [keyof WaterDefinition, unknown][]) {
    if (sameValue(water[field], DEFAULT_WATER[field])) Object.assign(styled, { [field]: value });
  }
  return styled;
}

/** Water seconds a style switch in a running game takes to change the waves (`WaterStyleEase`). */
export const WATER_STYLE_EASE_SECONDS = 2.4;

const sameWaves = (from: WaterStyling, to: WaterStyling): boolean => {
  const a = stylingWaves(from), b = stylingWaves(to);
  return ([...Object.keys(a), ...Object.keys(b)] as (keyof WaterStyleWaves)[]).every((field) => a[field] === b[field]);
};

/**
 * One view of a running game's water through style switches: drawing keeps one and physics another, so what floats is
 * lowered and lifted with the picture. The look follows a switch at once. Where the weather changed (the same shading, other
 * waves), the old waves sink over half of `WATER_STYLE_EASE_SECONDS`, the new ones take over while the water lies flat, and
 * those rise. A switch during that goes on from the height the waves have. Another shading is another picture, whose waves
 * are there at once.
 */
export class WaterStyleEase {
  /** The styling the look follows. */
  styling: WaterStyling;
  /** The styling the waves follow: the one before the switch while they sink. */
  waves: WaterStyling;
  /** How much of its waves the water has (0 to 1). */
  gain = 1;
  /** Water time the sinking began, or would have; NaN outside a switch. */
  private from = Number.NaN;
  constructor(styling: WaterStyling) { this.styling = this.waves = styling; }

  /** Switches at water time `at`; without it (a load, a stopped game) the waves are there at once. */
  switchTo(styling: WaterStyling, at?: number): void {
    const eases = at !== undefined && waterStyleDefinition(this.styling.style).shading === waterStyleDefinition(styling.style).shading;
    this.styling = styling;
    if (!eases) { this.waves = styling; this.from = Number.NaN; this.gain = 1; return; }
    const sinks = !sameWaves(this.waves, styling), easing = !Number.isNaN(this.from), elapsed = easing ? at - this.from : 0;
    if (!sinks) this.waves = styling;
    if (!easing) { if (sinks) this.from = at; return; }
    // The waves are as high as long before the middle as after it: turning round starts at the same height.
    if (sinks !== elapsed < WATER_STYLE_EASE_SECONDS / 2) this.from = at - Math.max(0, WATER_STYLE_EASE_SECONDS - elapsed);
  }

  /** Moves to water time `at`; true when the new waves took over. */
  advance(at: number): boolean {
    if (Number.isNaN(this.from)) return false;
    // A clock set back (a restarted game) starts the switch over.
    if (at < this.from) this.from = at;
    const elapsed = at - this.from, x = Math.min(1, Math.abs(1 - elapsed * 2 / WATER_STYLE_EASE_SECONDS));
    this.gain = x * x * (3 - 2 * x);
    const over = elapsed >= WATER_STYLE_EASE_SECONDS / 2 && this.waves !== this.styling;
    if (over) this.waves = this.styling;
    if (elapsed >= WATER_STYLE_EASE_SECONDS) this.from = Number.NaN;
    return over;
  }
}

import {
  findColorPalette,
  findPaletteSwatch,
  findPaletteSwatchByName,
  type ColorPalette,
  type PaletteColorValue,
  type PaletteRgba,
} from "@haptic/core";

/** What a Palette Color shows: its swatch, nothing picked, or a swatch that no longer exists. */
export type PaletteColorSummary =
  | { state: "set"; paletteName: string; name: string; color: PaletteRgba }
  | { state: "unset" }
  | { state: "missing" };

export const MISSING_PALETTE_COLOR_LABEL = "Missing Color";
export const NO_PALETTES_LABEL = "No Palettes In Project Settings";

/** How `value` reads against `palettes`: a swatch with its name and color, unset, or missing (dangling). */
export function paletteColorSummary(palettes: readonly ColorPalette[], value: PaletteColorValue): PaletteColorSummary {
  if (!value.paletteId && !value.swatchId) return { state: "unset" };
  const palette = findColorPalette(palettes, value.paletteId);
  const swatch = findPaletteSwatch(palettes, value);
  if (palette && swatch) return { state: "set", paletteName: palette.name, name: swatch.name, color: swatch.color };
  // A palette picked without a color yet is unset, not missing.
  return palette && !value.swatchId ? { state: "unset" } : { state: "missing" };
}

/** CSS of a palette color, alpha included. */
export function paletteSwatchCss(color: PaletteRgba): string {
  const byte = (channel: number) => Math.round(Math.max(0, Math.min(1, channel)) * 255);
  return `rgb(${byte(color[0])} ${byte(color[1])} ${byte(color[2])} / ${Math.max(0, Math.min(1, color[3]))})`;
}

/**
 * The palette to keep `value`'s color in when the user picks `paletteId`: the swatch of the same name if the new
 * palette has one, else no color.
 */
export function paletteColorForPalette(
  palettes: readonly ColorPalette[], value: PaletteColorValue, paletteId: string,
): PaletteColorValue {
  if (paletteId === value.paletteId) return value;
  const current = findPaletteSwatch(palettes, value);
  const kept = current ? findPaletteSwatchByName(findColorPalette(palettes, paletteId), current.name) : undefined;
  return { paletteId, swatchId: kept?.id ?? "" };
}

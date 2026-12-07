import {
  EMPTY_PALETTE_COLOR,
  PALETTE_COLOR_FALLBACK,
  normalizePaletteColorValue,
  resolvePaletteColor,
  type ColorPalette,
  type ColorPaletteSwatch,
  type PaletteColorValue,
  type PaletteRgba,
} from "./color-palettes";

function sameName(a: string, b: unknown): boolean {
  return typeof b === "string" && a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** The palette named `name`, compared without case or surrounding spaces. */
export function findColorPaletteByName(palettes: readonly ColorPalette[], name: unknown): ColorPalette | undefined {
  return palettes.find((palette) => sameName(palette.name, name));
}

/** The swatch of `palette` named `name`, compared without case or surrounding spaces. */
export function findPaletteSwatchByName(palette: ColorPalette | undefined, name: unknown): ColorPaletteSwatch | undefined {
  return palette?.swatches.find((swatch) => sameName(swatch.name, name));
}

/** The Palette Color naming a palette and one of its colors by name; unset when either is not found. */
export function paletteColorByName(palettes: readonly ColorPalette[], paletteName: unknown, colorName: unknown): PaletteColorValue {
  const palette = findColorPaletteByName(palettes, paletteName);
  const swatch = findPaletteSwatchByName(palette, colorName);
  return palette && swatch ? { paletteId: palette.id, swatchId: swatch.id } : { ...EMPTY_PALETTE_COLOR };
}

/** Whether a Palette Color names a swatch at all: false when unset, true even when that swatch no longer exists. */
export function isPaletteColorSet(value: PaletteColorValue): boolean {
  return value.paletteId !== "" || value.swatchId !== "";
}

/** A stored or script value's color: the swatch's color, or opaque white when it is unset or names a deleted swatch. */
export function paletteColorRgba(palettes: readonly ColorPalette[], value: unknown): { color: PaletteRgba; valid: boolean } {
  const resolved = resolvePaletteColor(palettes, normalizePaletteColorValue(value));
  return resolved ? { color: resolved, valid: true } : { color: [...PALETTE_COLOR_FALLBACK], valid: false };
}

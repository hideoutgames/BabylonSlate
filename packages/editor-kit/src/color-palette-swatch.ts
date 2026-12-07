import { paletteColorToHex, type PaletteRgba } from "@haptic/core";

/** `#RRGGBB`, or `#RRGGBBAA` when the swatch is not opaque: how a swatch names its color. */
export function swatchHex(color: PaletteRgba): string {
  const hex = paletteColorToHex(color).toUpperCase();
  return hex.endsWith("FF") ? hex.slice(0, 7) : hex;
}

/** Whether a swatch shows `draft`, compared as the 8-bit hex a palette file keeps (alpha only when `withAlpha`). */
export function swatchMatches(swatch: PaletteRgba, draft: PaletteRgba, withAlpha: boolean): boolean {
  const a = paletteColorToHex(swatch);
  const b = paletteColorToHex(draft);
  return withAlpha ? a === b : a.slice(0, 7) === b.slice(0, 7);
}

/**
 * A stored Scene Layer layout length (pixels) in layer units: the one conversion between authored layout values (slot
 * and container padding, box sizes and gaps, size limits, control, Painter and Joystick sizes, 2D Anchor offsets) and
 * layout's maths, at the layer's Pixels Per Unit (100 when unset), as `text2DWrapUnits` does for text wraps.
 */
export function overlayLayoutUnits(pixels: number, pixelsPerUnit: number | undefined): number {
  return pixels / (pixelsPerUnit !== undefined && pixelsPerUnit > 0 ? pixelsPerUnit : 100);
}

/** Layer units back in stored pixels (`overlayLayoutUnits` reversed): what layout writes into a property it resizes. */
export function overlayLayoutPixels(units: number, pixelsPerUnit: number | undefined): number {
  return units * (pixelsPerUnit !== undefined && pixelsPerUnit > 0 ? pixelsPerUnit : 100);
}

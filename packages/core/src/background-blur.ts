/** The 2D Background Blur: blurs what is already drawn behind its rectangle, then its children draw sharp over it. */
export const BACKGROUND_BLUR_CLASS_ID = "2DBackgroundBlurComponent";

/** The strongest Blur Strength. */
export const BACKGROUND_BLUR_MAX_STRENGTH = 100;
export const DEFAULT_BACKGROUND_BLUR_STRENGTH = 10;

export type BackgroundBlurProperties = {
  /**
   * How far the blur spreads: the Gaussian's standard deviation in design pixels (layer units × Pixels Per Unit), 0 to
   * `BACKGROUND_BLUR_MAX_STRENGTH`. 0 blurs nothing.
   */
  blurStrength: number;
  /** The rounding of the rectangle's corners, in layer units; 0 keeps them square. */
  cornerRadius: number;
};

const finite = (value: unknown, fallback: number): number => typeof value === "number" && Number.isFinite(value) ? value : fallback;

export function parseBackgroundBlurProperties(value: unknown): BackgroundBlurProperties {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    blurStrength: Math.max(0, Math.min(BACKGROUND_BLUR_MAX_STRENGTH, finite(source.blurStrength, DEFAULT_BACKGROUND_BLUR_STRENGTH))),
    cornerRadius: Math.max(0, finite(source.cornerRadius, 0)),
  };
}

/** The blur's standard deviation in layer units: Blur Strength in design pixels over the layer's Pixels Per Unit. */
export function backgroundBlurSigma(properties: BackgroundBlurProperties, pixelsPerUnit: number): number {
  return properties.blurStrength / (pixelsPerUnit > 0 ? pixelsPerUnit : 100);
}

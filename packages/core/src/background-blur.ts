/** The 2D Background Blur: blurs what is already drawn behind its rectangle, then its children draw sharp over it. */
import { numberInRange, type ValueRange } from "./value-range";
export const BACKGROUND_BLUR_CLASS_ID = "2DBackgroundBlurComponent";

/** The strongest Blur Strength. */
export const BACKGROUND_BLUR_MAX_STRENGTH = 100;
export const DEFAULT_BACKGROUND_BLUR_STRENGTH = 10;

export type BackgroundBlurProperties = {
  /**
   * How far the blur spreads: the Gaussian's standard deviation in design pixels (layer units), 0 to
   * `BACKGROUND_BLUR_MAX_STRENGTH`. 0 blurs nothing.
   */
  blurStrength: number;
  /** The rounding of the rectangle's corners, in layer units (design pixels); 0 keeps them square. */
  cornerRadius: number;
};

/** What a 2D Background Blur's numbers are held to by the Inspector and by a write while the game runs. */
export const BACKGROUND_BLUR_RANGES = { blurStrength: { min: 0, max: BACKGROUND_BLUR_MAX_STRENGTH }, cornerRadius: { min: 0 } } as const satisfies Record<string, ValueRange>;

export function parseBackgroundBlurProperties(value: unknown): BackgroundBlurProperties {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    blurStrength: numberInRange(source.blurStrength, DEFAULT_BACKGROUND_BLUR_STRENGTH, BACKGROUND_BLUR_RANGES.blurStrength),
    cornerRadius: numberInRange(source.cornerRadius, 0, BACKGROUND_BLUR_RANGES.cornerRadius),
  };
}

/** The blur's standard deviation in layer units: Blur Strength, in design pixels. */
export function backgroundBlurSigma(properties: BackgroundBlurProperties): number {
  return properties.blurStrength;
}

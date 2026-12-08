import { describe, expect, it } from "vitest";
import {
  BACKGROUND_BLUR_CLASS_ID, backgroundBlurSigma, DEFAULT_BACKGROUND_BLUR_STRENGTH, parseBackgroundBlurProperties,
} from "./background-blur";
import { componentSurface } from "./engine-components";
import { isOverlayScaleSizedClass } from "./overlay-slot";
import { supportsOverlayVisualStyle } from "./overlay-visual-style";

describe("2D Background Blur properties", () => {
  it("defaults, clamps and drops malformed values", () => {
    expect(parseBackgroundBlurProperties(undefined)).toEqual({ blurStrength: DEFAULT_BACKGROUND_BLUR_STRENGTH, cornerRadius: 0 });
    expect(parseBackgroundBlurProperties({ blurStrength: 250, cornerRadius: -2 })).toEqual({ blurStrength: 100, cornerRadius: 0 });
    expect(parseBackgroundBlurProperties({ blurStrength: -1, cornerRadius: 0.5 })).toEqual({ blurStrength: 0, cornerRadius: 0.5 });
    expect(parseBackgroundBlurProperties({ blurStrength: NaN, cornerRadius: "1" })).toEqual({ blurStrength: DEFAULT_BACKGROUND_BLUR_STRENGTH, cornerRadius: 0 });
  });

  it("spreads Blur Strength design pixels over the layer's Pixels Per Unit, so it looks the same at any resolution", () => {
    expect(backgroundBlurSigma({ blurStrength: 20, cornerRadius: 0 }, 100)).toBeCloseTo(0.2);
    expect(backgroundBlurSigma({ blurStrength: 20, cornerRadius: 0 }, 50)).toBeCloseTo(0.4);
    expect(backgroundBlurSigma({ blurStrength: 20, cornerRadius: 0 }, 0)).toBeCloseTo(0.2);
  });

  it("is a 2D surface visual, sized by scale like a 2D Panel, with Tint and Opacity", () => {
    expect(componentSurface(BACKGROUND_BLUR_CLASS_ID)).toBe("2d");
    expect(isOverlayScaleSizedClass(BACKGROUND_BLUR_CLASS_ID)).toBe(true);
    expect(supportsOverlayVisualStyle(BACKGROUND_BLUR_CLASS_ID)).toBe(true);
  });
});

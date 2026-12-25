import { describe, expect, it } from "vitest";
import {
  clampRenderResolution,
  fitContainedRect,
  fitWholeMultipleRect,
  lockedWorldScale,
  nativeResolutionSceneLayers,
  nativeSceneLayerScale,
  pixelatedExtend,
  pixelatedLensExtent,
  pixelatedUpscaling,
  playFramebufferFollowsContainer,
  playFramebufferSize,
  presentedFramebufferStyle,
  wholeAspectScale,
} from "./play-preview-aspect";

describe("fitContainedRect", () => {
  it("fills a matching 16:9 container", () => {
    expect(fitContainedRect(1920, 1080, 16, 9)).toEqual({
      width: 1920,
      height: 1080,
    });
  });

  it("letterboxes 16:9 inside a 4:3 window", () => {
    expect(fitContainedRect(1600, 1200, 16, 9)).toEqual({
      width: 1600,
      height: 900,
    });
  });
});

describe("playFramebufferSize", () => {
  it("returns null when custom resolution is off", () => {
    expect(
      playFramebufferSize({
        customResolution: false,
        width: 1920,
        height: 1080,
        blackBars: false,
      }),
    ).toBeNull();
  });

  it("does not lock WxH when custom resolution is on and black bars are off", () => {
    expect(
      playFramebufferSize({
        customResolution: true,
        width: 1920,
        height: 1080,
        blackBars: false,
      }),
    ).toBeNull();
  });

  it("returns locked WxH when black bars are on, preferring a live override", () => {
    expect(
      playFramebufferSize({
        customResolution: true,
        width: 1280,
        height: 720,
        blackBars: true,
      }),
    ).toEqual({ width: 1280, height: 720 });
    expect(
      playFramebufferSize(
        {
          customResolution: true,
          width: 1920,
          height: 1080,
          blackBars: false,
        },
        { width: 800, height: 600 },
      ),
    ).toEqual({ width: 800, height: 600 });
  });

  it("keeps a locked framebuffer within the 8192 side limit", () => {
    expect(
      playFramebufferSize({
        customResolution: true,
        width: 20_000,
        height: 9000,
        blackBars: true,
      }),
    ).toEqual({ width: 8192, height: 8192 });
    expect(playFramebufferSize(null, { width: 16_384, height: 720 })).toEqual({ width: 8192, height: 720 });
  });
});

describe("clampRenderResolution", () => {
  it("clamps to 1..8192", () => {
    expect(clampRenderResolution(0)).toBe(1);
    expect(clampRenderResolution(1920.4)).toBe(1920);
    expect(clampRenderResolution(20_000)).toBe(8192);
  });
});

describe("pixelated upscaling", () => {
  const bars = { customResolution: true, width: 320, height: 180, blackBars: true, upscaling: "pixelated" as const };
  const extend = { ...bars, blackBars: false };

  it("fits the largest whole multiple of the frame in device pixels", () => {
    // 1366 x 768 CSS pixels at 1x: x4 of 320 x 180.
    expect(fitWholeMultipleRect(1366, 768, 320, 180)).toEqual({ width: 1280, height: 720 });
    // An iPad's 1180 x 820 CSS pixels at 2x are 2360 x 1640 device pixels: x7 is 2240 x 1260, 1120 x 630 CSS pixels.
    expect(fitWholeMultipleRect(1180, 820, 320, 180, 2)).toEqual({ width: 1120, height: 630 });
    // Smaller than the frame: fitted instead.
    expect(fitWholeMultipleRect(200, 200, 320, 180)).toEqual(fitContainedRect(200, 200, 320, 180));
    expect(fitWholeMultipleRect(0, 768, 320, 180)).toEqual({ width: 0, height: 0 });
  });

  it("applies with Custom Resolution and Pixelated, with Black Bars or extended", () => {
    expect([
      pixelatedUpscaling(bars),
      pixelatedUpscaling(extend),
      pixelatedUpscaling({ ...bars, customResolution: false }),
      pixelatedUpscaling({ ...bars, upscaling: "smooth" }),
    ]).toEqual([true, true, false, false]);
    expect([pixelatedExtend(bars), pixelatedExtend(extend)]).toEqual([false, true]);
  });

  it("locks the design size with Black Bars at a whole multiple", () => {
    const container = { width: 1366, height: 768 };
    const framebuffer = playFramebufferSize(bars, null, container)!;
    expect(framebuffer).toEqual({ width: 320, height: 180 });
    expect(presentedFramebufferStyle(bars, framebuffer, container)).toEqual({ width: 1280, height: 720, imageRendering: "pixelated" });
    expect(presentedFramebufferStyle({ ...bars, upscaling: "smooth" }, framebuffer, container))
      .toEqual({ width: 1365, height: 768, imageRendering: "" });
    expect(pixelatedLensExtent(bars, framebuffer)).toBe(1);
  });

  it("extends the framebuffer past the design size to fill the window without Black Bars", () => {
    // x4 of 320 x 180 fits 1366 x 768; the framebuffer covers the window at x4: 342 x 192, shown at 1368 x 768.
    const container = { width: 1366, height: 768 };
    expect(playFramebufferSize(extend, null, null)).toBeNull();
    const framebuffer = playFramebufferSize(extend, null, container)!;
    expect(framebuffer).toEqual({ width: 342, height: 192 });
    expect(presentedFramebufferStyle(extend, framebuffer, container)).toEqual({ width: 1368, height: 768, imageRendering: "pixelated" });
    // Cameras show 192 / 180 of the design height, so the design size keeps its scale.
    expect(pixelatedLensExtent(extend, framebuffer)).toBeCloseTo(192 / 180);
    // A 2x display counts device pixels: 1180 x 820 is 2360 x 1640, where x7 fits (the width limits it).
    expect(playFramebufferSize(extend, null, { width: 1180, height: 820, devicePixelRatio: 2 })).toEqual({ width: 338, height: 235 });
    // A window smaller than the design size shows it fitted, as Black Bars would.
    expect(playFramebufferSize(extend, null, { width: 200, height: 100 })).toEqual({ width: 320, height: 180 });
    // A live Set Render Resolution still locks.
    expect(playFramebufferSize(extend, { width: 400, height: 300 }, container)).toEqual({ width: 400, height: 300 });
  });
});

describe("Native Resolution Scene Layers", () => {
  const bars = { customResolution: true, width: 320, height: 180, blackBars: true, upscaling: "pixelated" as const };
  const extend = { ...bars, blackBars: false };
  const nativeBars = { ...bars, nativeResolutionSceneLayers: true };
  const nativeExtend = { ...extend, nativeResolutionSceneLayers: true };
  /** The backbuffer the host asks for: the locked framebuffer times the scale. */
  const backbuffer = (render: typeof bars & { nativeResolutionSceneLayers?: boolean }, container: { width: number; height: number; devicePixelRatio?: number }) => {
    const framebuffer = playFramebufferSize(render, null, container)!;
    const scale = nativeSceneLayerScale(render, framebuffer, container);
    return { framebuffer, scale, width: framebuffer.width * scale, height: framebuffer.height * scale };
  };

  it("applies only with Upscaling Pixelated", () => {
    expect([
      nativeResolutionSceneLayers(nativeBars),
      nativeResolutionSceneLayers(nativeExtend),
      nativeResolutionSceneLayers(bars),
      nativeResolutionSceneLayers({ ...nativeBars, upscaling: "smooth" }),
      nativeResolutionSceneLayers({ ...nativeBars, customResolution: false }),
    ]).toEqual([true, true, false, false, false]);
  });

  it.each([
    // Black Bars: the design size at its whole multiple, in device pixels.
    ["Black Bars, 1366 x 768 at 1x", nativeBars, { width: 1366, height: 768 }, { width: 320, height: 180 }, 4, 1280, 720],
    ["Black Bars, 1920 x 1080 at 1x", nativeBars, { width: 1920, height: 1080 }, { width: 320, height: 180 }, 6, 1920, 1080],
    ["Black Bars, 1180 x 820 at 2x", nativeBars, { width: 1180, height: 820, devicePixelRatio: 2 }, { width: 320, height: 180 }, 7, 2240, 1260],
    // Extended: the framebuffer past the design size, at the design size's multiple.
    ["extended, 1366 x 768 at 1x", nativeExtend, { width: 1366, height: 768 }, { width: 342, height: 192 }, 4, 1368, 768],
    ["extended, 1180 x 820 at 2x", nativeExtend, { width: 1180, height: 820, devicePixelRatio: 2 }, { width: 338, height: 235 }, 7, 2366, 1645],
  ])("sizes the backbuffer to the device pixels Pixelated shows the locked size at (%s)", (_name, render, container, framebuffer, scale, width, height) => {
    expect(backbuffer(render, container)).toEqual({ framebuffer, scale, width, height });
    // The canvas's CSS size is the same as with the setting off, and covers the backbuffer one to one.
    const style = presentedFramebufferStyle(render, framebuffer, container);
    expect(style).toEqual(presentedFramebufferStyle({ ...render, nativeResolutionSceneLayers: false }, framebuffer, container));
    const ratio = (container as { devicePixelRatio?: number }).devicePixelRatio ?? 1;
    expect({ width: style.width * ratio, height: style.height * ratio }).toEqual({ width, height });
  });

  it("keeps the backbuffer at the locked size when off, under Smooth, without a container or in a window smaller than the frame", () => {
    const container = { width: 1920, height: 1080, devicePixelRatio: 2 };
    for (const render of [bars, extend]) {
      expect(backbuffer(render, container).scale).toBe(1);
      // The locked size itself does not change with the setting.
      expect(playFramebufferSize({ ...render, nativeResolutionSceneLayers: true }, null, container)).toEqual(playFramebufferSize(render, null, container));
    }
    expect(nativeSceneLayerScale({ ...nativeBars, upscaling: "smooth" }, { width: 320, height: 180 }, container)).toBe(1);
    expect(nativeSceneLayerScale(nativeBars, { width: 320, height: 180 }, null)).toBe(1);
    expect(nativeSceneLayerScale(nativeBars, null, container)).toBe(1);
    expect(backbuffer(nativeBars, { width: 200, height: 100 }).scale).toBe(1);
    // One whole multiple fits: the locked size is already the device pixels.
    expect(backbuffer(nativeBars, { width: 500, height: 300 }).scale).toBe(1);
  });

  it("follows a live Set Render Resolution size with Black Bars", () => {
    const container = { width: 1366, height: 768 };
    const live = playFramebufferSize(nativeBars, { width: 400, height: 300 }, container)!;
    // x2 of 400 x 300 fits 1366 x 768.
    expect(nativeSceneLayerScale(nativeBars, live, container)).toBe(2);
  });

  it("has the host lock the framebuffer again when its box changes", () => {
    const live = { width: 400, height: 300 };
    expect([
      playFramebufferFollowsContainer(bars),
      playFramebufferFollowsContainer(extend),
      playFramebufferFollowsContainer(extend, live),
      playFramebufferFollowsContainer(nativeBars),
      playFramebufferFollowsContainer(nativeBars, live),
      playFramebufferFollowsContainer({ ...nativeBars, upscaling: "smooth" }),
    ]).toEqual([false, true, false, true, true, true]);
    // A design size fitted smoothly: what its world draws follows the box, unless a live size locks it.
    const smooth = { ...bars, upscaling: "smooth" as const };
    expect([
      playFramebufferFollowsContainer(smooth), playFramebufferFollowsContainer(smooth, live),
      playFramebufferFollowsContainer({ ...smooth, blackBars: false }), playFramebufferFollowsContainer({ ...smooth, customResolution: false }),
    ]).toEqual([true, false, false, false]);
  });
});

describe("the world's size under Black Bars", () => {
  const bars = { customResolution: true, width: 1920, height: 1080, blackBars: true, upscaling: "smooth" as const };
  const phone = { width: 844, height: 390, devicePixelRatio: 3 };
  /** The world a screen draws at a tier's Resolution Scale. */
  const world = (container: { width: number; height: number; devicePixelRatio?: number }, tier: number, render: Parameters<typeof lockedWorldScale>[0] = bars) => {
    const shown = lockedWorldScale(render, null, container);
    const scale = shown < 1 ? wholeAspectScale(render!, shown * tier) : tier;
    return [render!.width * scale, render!.height * scale].map((side) => Math.floor(side + 1e-6));
  };

  it.each([
    // The phone shows 1920 x 1080 at 693.3 x 390 CSS pixels: that at each tier's scale, on whole 16 x 9 pixels.
    ["a phone at Low (75%)", phone, 0.75, [512, 288]],
    ["a phone at Medium (85%)", phone, 0.85, [576, 324]],
    ["a phone at Ultra (100%)", phone, 1, [688, 387]],
    ["the phone held upright", { width: 390, height: 844, devicePixelRatio: 3 }, 1, [384, 216]],
    // CSS pixels, whatever the density: the same with and without a high-density screen.
    ["a tablet at Medium", { width: 1180, height: 820, devicePixelRatio: 2 }, 0.85, [992, 558]],
    ["the tablet's size at 1x", { width: 1180, height: 820, devicePixelRatio: 1 }, 0.85, [992, 558]],
    // As large as the design size or larger: the design size at the tier's scale, as ever.
    ["a desktop at Medium", { width: 1920, height: 1080 }, 0.85, [1632, 918]],
    ["a 4K desktop at Ultra", { width: 3840, height: 2160 }, 1, [1920, 1080]],
  ])("draws no more than an unlocked view of the same rectangle would: %s", (_name, container, tier, size) => {
    expect(world(container, tier)).toEqual(size);
  });

  it("follows a window as it is resized, and stops at the design size", () => {
    const scales = [480, 960, 1920, 2560].map((width) => lockedWorldScale(bars, null, { width, height: 2000 }));
    expect(scales).toEqual([0.25, 0.5, 1, 1]);
  });

  it("keeps the whole design size wherever its pixels must be exact, and where nothing is known of the screen", () => {
    expect([
      lockedWorldScale({ ...bars, upscaling: "pixelated" }, null, phone),
      lockedWorldScale({ ...bars, upscaling: "pixelated", nativeResolutionSceneLayers: true }, null, phone),
      // Pixel-matched cameras: a texel covers whole design pixels.
      lockedWorldScale(bars, null, phone, true),
      lockedWorldScale(bars, { width: 1920, height: 1080 }, phone),
      lockedWorldScale(bars, null, null),
      lockedWorldScale(bars, null, { width: 0, height: 0 }),
      // Nothing is locked: the view fills the window at its own size.
      lockedWorldScale({ ...bars, blackBars: false }, null, phone),
      lockedWorldScale({ ...bars, customResolution: false }, null, phone),
    ]).toEqual(Array(8).fill(1));
    // Upscaling unset is Smooth.
    expect(lockedWorldScale({ ...bars, upscaling: undefined }, null, phone)).toBeCloseTo(390 / 1080);
  });

  it("scales a size whose sides share no small ratio to within one part in a thousand of its aspect", () => {
    for (const [width, height] of [[1170, 2532], [1366, 768], [2000, 1001]] as const) for (const asked of [0.31, 0.47, 0.83]) {
      const scale = wholeAspectScale({ width, height }, asked);
      const drawn = [Math.floor(width * scale + 1e-6), Math.floor(height * scale + 1e-6)] as const;
      expect(scale).toBeLessThanOrEqual(asked);
      expect(scale).toBeGreaterThan(asked * 0.97);
      expect(Math.abs(drawn[0] / drawn[1] / (width / height) - 1)).toBeLessThan(1e-3);
    }
  });
});

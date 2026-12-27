import { describe, expect, it } from "vitest";
import { createDefaultWaterDefinition } from "./water";
import { normalizeWaterProjectSettings, resolveWaterStyling } from "./water-settings";
import { styledWaterDefinition, WATER_STYLE_IDS, WATER_STYLES, WaterStyleEase } from "./water-style";

const asset = createDefaultWaterDefinition();
const styling = (style: (typeof WATER_STYLE_IDS)[number], styleWaves = true) => ({ style, styleWaves });

describe("Water Style", () => {
  it("gives a Water asset the style's look where it is at its defaults, and leaves what the asset sets", () => {
    const storm = styledWaterDefinition(asset, styling("storm"));
    expect(storm).toMatchObject({ deepColor: WATER_STYLES.storm.look.deepColor, crestFoam: WATER_STYLES.storm.look.crestFoam });
    const lava = { ...asset, deepColor: [0.6, 0.1, 0] as [number, number, number], waveHeight: 12, density: 3000 };
    expect(styledWaterDefinition(lava, styling("storm"))).toMatchObject({ deepColor: [0.6, 0.1, 0], waveHeight: 12, density: 3000, crestFoam: WATER_STYLES.storm.look.crestFoam });
  });

  it("changes nothing of an asset under Overcast, the look water has without a style", () => {
    expect(styledWaterDefinition(asset, styling("overcast"))).toEqual(asset);
  });

  it("leaves the waves alone with Waves From Style off, for every style", () => {
    const waves = ({ waveHeight, waveLength, swellHeight, swellLength, waveSpread, detailWaves, steepness }: typeof asset) =>
      ({ waveHeight, waveLength, swellHeight, swellLength, waveSpread, detailWaves, steepness });
    for (const style of WATER_STYLE_IDS) expect(waves(styledWaterDefinition(asset, styling(style, false)))).toEqual(waves(asset));
    expect(styledWaterDefinition(asset, styling("storm")).waveHeight).toBeGreaterThan(asset.waveHeight * 2);
  });

  it("starts projects on Bright Day and lets a Scene, then the session, override each setting on its own", () => {
    expect(normalizeWaterProjectSettings(undefined)).toMatchObject({ style: "brightDay", styleWaves: true });
    expect(normalizeWaterProjectSettings({ style: "lagoon", styleWaves: "no" })).toMatchObject({ style: "brightDay", styleWaves: true });
    expect(resolveWaterStyling({ style: "sunny", styleWaves: false }, { style: "storm" })).toEqual({ style: "storm", styleWaves: false });
    expect(resolveWaterStyling({ style: "sunny" }, { style: "storm" }, { style: "tropical", styleWaves: false })).toEqual({ style: "tropical", styleWaves: false });
  });

  describe("a switch in a running game", () => {
    /** The gain at each of `times`, and the style the waves follow there. */
    const follow = (ease: WaterStyleEase, times: number[]) => times.map((at) => { ease.advance(at); return [Number(ease.gain.toFixed(3)), ease.waves.style]; });

    it("sinks the old waves and lifts the new ones", () => {
      const ease = new WaterStyleEase(styling("brightDay"));
      ease.switchTo(styling("storm"), 100);
      expect(ease.styling.style).toBe("storm");
      expect(follow(ease, [100, 100.6, 101.2, 101.8, 102.4, 120])).toEqual([
        [1, "brightDay"], [0.5, "brightDay"], [0, "storm"], [0.5, "storm"], [1, "storm"], [1, "storm"],
      ]);
    });

    it("keeps the waves where the style leaves them alone, and has them at once without a clock", () => {
      for (const [from, to, at] of [
        [styling("brightDay"), styling("overcast"), 5], [styling("brightDay", false), styling("storm", false), 5],
        [styling("brightDay"), styling("storm"), undefined],
      ] as const) {
        const ease = new WaterStyleEase(from);
        ease.switchTo(to, at);
        expect(follow(ease, [5, 5.6])).toEqual([[1, to.style], [1, to.style]]);
      }
    });

    it.each([
      ["before the middle, to a third style", 0.4, "tropical"], ["after the middle, to a third style", 1.7, "tropical"],
      ["before the middle, back to the first", 0.4, "brightDay"], ["after the middle, back to the first", 1.7, "brightDay"],
    ] as const)("goes on from the waves' height when switched again %s", (_, second, style) => {
      const ease = new WaterStyleEase(styling("brightDay"));
      ease.switchTo(styling("storm"), 0);
      let gain = 1, waves = ease.waves;
      for (let at = 0; at < 6; at += 1 / 60) {
        if (at >= second && ease.styling.style === "storm") ease.switchTo(styling(style), at);
        ease.advance(at);
        // A frame moves the waves by a few hundredths of their height, and only flat water changes its waves.
        expect(Math.abs(ease.gain - gain)).toBeLessThan(0.03);
        if (ease.waves !== waves && ease.waves.style !== waves.style) expect(ease.gain).toBeLessThan(0.01);
        ({ gain, waves } = ease);
      }
      expect([gain, waves.style]).toEqual([1, style]);
    });
  });
});

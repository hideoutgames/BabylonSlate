import {
  createTag,
  normalizeProjectSettings,
  type ColorPalette,
  type ProjectSettings,
} from "@haptic/core";
import { FEATURE_TEST_ROOT, type FeatureTestContext } from "./context";

/** Tag categories every area may use (`FeatureTest.<Area>`). */
export const FEATURE_TEST_TAGS = [
  "FeatureTest.Physics.Dynamic",
  "FeatureTest.Audio",
  "FeatureTest.AI",
  "FeatureTest.Scripting",
  "FeatureTest.Perf.Heavy",
] as const;

/**
 * The starter's color palette (Project Settings > Color Palettes), with stable ids so a Palette Color value can
 * name its swatches. Opaque primaries, a neutral and one translucent color, so pickers show both kinds.
 */
export const FEATURE_TEST_COLOR_PALETTE: ColorPalette = {
  id: "ft-palette",
  name: "FT_Palette",
  swatches: [
    { id: "ft-palette-red", name: "Red", color: [0.9, 0.2, 0.2, 1] },
    { id: "ft-palette-green", name: "Green", color: [0.2, 0.75, 0.3, 1] },
    { id: "ft-palette-blue", name: "Blue", color: [0.2, 0.45, 0.9, 1] },
    { id: "ft-palette-sand", name: "Sand", color: [0.85, 0.75, 0.55, 1] },
    { id: "ft-palette-glass", name: "Glass", color: [0.6, 0.85, 1, 0.4] },
  ],
};

/** Base FeatureTest project settings, then every area's queued patch. */
export function applyFeatureTestProjectSettings(
  ctx: FeatureTestContext,
  base: ProjectSettings,
): ProjectSettings {
  let tags = base.tags;
  for (const path of FEATURE_TEST_TAGS) tags = createTag(tags, path).registry;
  let settings: ProjectSettings = {
    ...base,
    tags,
    colorPalettes: [FEATURE_TEST_COLOR_PALETTE],
    alwaysPackageFolders: [...new Set([...(base.alwaysPackageFolders ?? []), `assets/${FEATURE_TEST_ROOT}`])],
    fonts: { ...base.fonts, defaultFontGuid: ctx.assets.fonts.onest || null },
  };
  for (const patch of ctx.settingsPatches) settings = patch(settings);
  return normalizeProjectSettings(settings);
}

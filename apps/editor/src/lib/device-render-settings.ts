import { useMemo } from "react";
import {
  DEFAULT_QUALITY_LEVEL, exportScalabilityGroups, QUALITY_GROUP_LABELS, QUALITY_GROUPS, RENDER_QUALITY_PROFILES, resolveRenderingQuality, resolveRenderSettings,
  type ExportScalability, type QualityGroup, type QualityLevel, type RenderProjectSettings, type RenderSettings, type ScalabilitySettings,
} from "@haptic/core";
import { getAppSettingsSnapshot, useScalabilitySettings } from "../context/app-settings-context";

/** This device's Scalability (Engine Settings) as it is now: what Play starts from, and a package or Preview Build for the groups the project does not set. */
export function deviceScalability(): ScalabilitySettings {
  return getAppSettingsSnapshot().settings.scalability;
}

/**
 * What renders on this device for the open project: its authored rendering settings with this device's Scalability
 * (Engine Settings). Every editor view, asset preview and Play reads it here; a reader that
 * needs only authored fields (Render Mode, Custom Resolution, Water Blend Distance) reads the project directly.
 */
export function deviceRenderSettings(project: RenderProjectSettings): RenderSettings {
  return resolveRenderSettings(project, deviceScalability());
}

/**
 * `deviceRenderSettings` for a component: it follows both the project's rendering settings and this device's
 * Scalability, so an Engine Settings change reaches open views as a Project Settings edit does. Stable while neither
 * changes; undefined while no project is open.
 */
export function useRenderSettings(project: RenderProjectSettings): RenderSettings;
export function useRenderSettings(project: RenderProjectSettings | undefined): RenderSettings | undefined;
export function useRenderSettings(project: RenderProjectSettings | undefined): RenderSettings | undefined {
  const scalability = useScalabilitySettings();
  return useMemo(() => (project ? resolveRenderSettings(project, scalability) : undefined), [project, scalability]);
}

/** The quality groups a package takes from the device that makes it, as the project sets no value of theirs. */
export function groupsFollowingDevice(own: ExportScalability | null | undefined): QualityGroup[] {
  const set = exportScalabilityGroups(own);
  return QUALITY_GROUPS.filter((group) => !set.includes(group));
}

/** `Water, Lighting`: groups as their settings name them. */
export function qualityGroupList(groups: readonly QualityGroup[]): string {
  return groups.map((group) => QUALITY_GROUP_LABELS[group]).join(", ");
}

/** A quality level or Custom, as the settings name it. */
export function qualityLevelName(level: QualityLevel | "custom"): string {
  return level[0]!.toUpperCase() + level.slice(1);
}

/**
 * The Resolution Scale a package starts with when it is below what its Resolution Quality level sets by itself, in
 * whole percentages beside that level's; null at or above it, and where the scale does not size the picture
 * (`unscaled`): with Pixelated Upscaling, which draws in full whatever the scale, and with Pixel Art, whose picture has
 * its own size. A Custom group keeps the level it was edited from.
 */
export function loweredResolutionScale(scalability: ScalabilitySettings, unscaled: boolean): { percent: number; level: string; levelPercent: number } | null {
  const { scale, preset, profile } = resolveRenderingQuality(scalability).resolution;
  const level = preset && preset !== "custom" ? preset : profile ?? DEFAULT_QUALITY_LEVEL;
  const own = RENDER_QUALITY_PROFILES[level].resolution.scale;
  // Typed sums (0.95-0.05-0.05) miss the level's number by a rounding error.
  if (unscaled || own - scale < 1e-6) return null;
  const levelPercent = Math.round(own * 100);
  // Never rounds up to the level's own number.
  return { percent: Math.min(levelPercent - 1, Math.round(scale * 100)), level: qualityLevelName(level), levelPercent };
}

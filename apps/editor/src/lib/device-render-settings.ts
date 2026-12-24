import { useMemo } from "react";
import { resolveRenderSettings, type RenderProjectSettings, type RenderSettings, type ScalabilitySettings } from "@haptic/core";
import { getAppSettingsSnapshot, useScalabilitySettings } from "../context/app-settings-context";

/** This device's Scalability (Engine Settings) as it is now: what Play starts from, and a package or Preview Build unless the project sets its own. */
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

/** A Resolution Scale as a whole percentage; one below full never reads 100%. */
export function resolutionScalePercent(scale: number): number {
  return scale >= 1 ? 100 : Math.min(99, Math.round(scale * 100));
}

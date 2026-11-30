import { afterEach, expect, it } from "vitest";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { useEffect } from "react";
import {
  applyScalabilityPatch,
  defaultScalabilitySettings,
  normalizeRenderProjectSettings,
  qualityPresetPatch,
  type RenderProjectSettings,
  type RenderSettings,
} from "@haptic/core";
import { defaultEngineSettings, ENGINE_SETTINGS_CHANGED_EVENT } from "@haptic/vfs";
import { MemoryAppSettingsStore } from "@haptic/vfs/test-support/memory-app-settings";
import { AppSettingsProvider, receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import { deviceRenderSettings, deviceScalability, useRenderSettings } from "./device-render-settings";

const project = normalizeRenderProjectSettings({ mode: "cel", width: 640, height: 360, customResolution: true });
const low = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("low"));
// What renders holds both shadow parts: the project's shadow look and the device's Shadows.

afterEach(() => {
  cleanup();
  receiveActiveAppSettingsUpdate({ scalability: defaultScalabilitySettings() });
});

it("joins the project's rendering settings with this device's Scalability for services", () => {
  const defaults = defaultScalabilitySettings();
  expect(deviceRenderSettings(project)).toEqual({ ...project, quality: defaults.quality, shadows: { ...project.shadows, ...defaults.shadows } });
  receiveActiveAppSettingsUpdate({ scalability: low });
  expect(deviceScalability()).toEqual(low);
  expect(deviceRenderSettings(project)).toEqual({ ...project, quality: low.quality, shadows: { ...project.shadows, ...low.shadows } });
});

it("follows an Engine Settings change in a component, and stays the same object while nothing changes", () => {
  const { result, rerender } = renderHook(({ render }: { render: RenderProjectSettings | undefined }) => useRenderSettings(render), {
    initialProps: { render: project as RenderProjectSettings | undefined },
  });
  const first = result.current!;
  expect(first).toMatchObject({ mode: "cel", width: 640, quality: defaultScalabilitySettings().quality });
  // An unrelated Engine Setting keeps the resolved settings, so views do not reload for it.
  act(() => receiveActiveAppSettingsUpdate({ viewportFlySpeed: 3 }));
  rerender({ render: project });
  expect(result.current).toBe(first);
  act(() => receiveActiveAppSettingsUpdate({ scalability: low }));
  expect(result.current).toEqual({ ...project, quality: low.quality, shadows: { ...project.shadows, ...low.shadows } });
  // A Project Settings edit replaces the project block and is followed too; no project resolves to nothing.
  const edited = { ...project, mode: "pbr" as const };
  rerender({ render: edited });
  expect(result.current).toMatchObject({ mode: "pbr", quality: low.quality });
  rerender({ render: undefined });
  expect(result.current).toBeUndefined();
});

it("reaches components through the settings-changed event another window or store publishes", () => {
  const seen: RenderSettings[] = [];
  function Probe() {
    const render = useRenderSettings(project);
    useEffect(() => { seen.push(render); }, [render]);
    return null;
  }
  render(
    <AppSettingsProvider store={new MemoryAppSettingsStore()}>
      <Probe />
    </AppSettingsProvider>,
  );
  const saved = { ...defaultEngineSettings(), scalability: low };
  act(() => { window.dispatchEvent(new CustomEvent(ENGINE_SETTINGS_CHANGED_EVENT, { detail: { ...saved, theme: saved.appearance.theme } })); });
  expect(seen.at(-1)).toEqual({ ...project, quality: low.quality, shadows: { ...project.shadows, ...low.shadows } });
});

import { DEFAULT_QUALITY_LEVEL, normalizeShadowScalabilitySettings, type AntiAliasingMethod, type ScalabilitySettings } from "@haptic/core";
import { withoutQualityGroups } from "../lib/setting-reset";
import { RenderQualityFields } from "./render-quality-fields";
import { SettingsSection } from "./settings-section";
import { ShadowSettingsFields } from "./shadow-settings-fields";

/**
 * Engine Settings → Scalability: this device's quality presets, every group's fields and its Shadows. The editor's
 * viewports and previews and Play use them, and packaging and Preview Build bake them into the game as its starting
 * values, except the groups the project sets (`PackagedScalabilitySettings`). Edits save at once, as every Engine Setting does. What the project decides (its Anti-Aliasing Method, shadow
 * look and Occlusion Culling) is in Project Settings → Rendering.
 */
export function EngineScalabilitySettings({
  scalability,
  onChange,
  pixelated = false,
  pixelArt = false,
  antiAliasingMethod,
}: {
  scalability: ScalabilitySettings;
  onChange: (scalability: ScalabilitySettings) => void;
  /** The open project's Upscaling is Pixelated (its note under Resolution Scale). */
  pixelated?: boolean;
  /** The open project draws Pixel Art (its note under Resolution Scale). */
  pixelArt?: boolean;
  /** The open project's Anti-Aliasing Method, which decides whether Anti-Aliasing Quality has an effect. */
  antiAliasingMethod?: AntiAliasingMethod;
}) {
  return (
    <>
      <SettingsSection id="quality" title="Quality">
        <RenderQualityFields hideTitle settings={scalability} pixelated={pixelated} pixelArt={pixelArt} antiAliasingMethod={antiAliasingMethod} onChange={onChange} />
      </SettingsSection>
      <SettingsSection id="shadows" title="Shadows">
        <ShadowSettingsFields hideTitle device={scalability.shadows}
          onChange={(shadows) => onChange(shadows.preset === DEFAULT_QUALITY_LEVEL
            // Its last changed field was reset.
            ? withoutQualityGroups(scalability, ["shadows"])
            : { ...scalability, shadows: normalizeShadowScalabilitySettings(shadows) })} />
      </SettingsSection>
    </>
  );
}

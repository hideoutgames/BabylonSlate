import { normalizeShadowSettings, type ScalabilitySettings } from "@haptic/core";
import { RenderQualityFields } from "./render-quality-fields";
import { SettingsSection } from "./settings-section";
import { ShadowSettingsFields } from "./shadow-settings-fields";

/**
 * Engine Settings → Scalability: this device's quality presets, every group's fields and its Shadows. The editor's
 * viewports and previews, Play and Preview Build use them, and packaging bakes them into the game as its starting
 * values. Edits save at once, as every Engine Setting does.
 */
export function EngineScalabilitySettings({
  scalability,
  onChange,
  pixelated = false,
}: {
  scalability: ScalabilitySettings;
  onChange: (scalability: ScalabilitySettings) => void;
  /** The open project's Upscaling is Pixelated (its notes under Resolution Scale and Anti-Aliasing). */
  pixelated?: boolean;
}) {
  return (
    <>
      <SettingsSection id="quality" title="Quality">
        <RenderQualityFields hideTitle settings={scalability} pixelated={pixelated} onChange={onChange} />
      </SettingsSection>
      <SettingsSection id="shadows" title="Shadows">
        <ShadowSettingsFields hideTitle device={scalability.shadows}
          onChange={(shadows) => onChange({ ...scalability, shadows: normalizeShadowSettings(shadows) })} />
      </SettingsSection>
    </>
  );
}

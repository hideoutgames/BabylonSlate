import {
  normalizeShadowScalabilitySettings,
  overallQualityLabel,
  packagedScalability,
  pixelatedUpscaling,
  resolveRenderingQuality,
  type ExportScalability,
  type ProjectDocument,
  type ScalabilitySettings,
} from "@haptic/core";
import { LabelHint } from "@haptic/editor-kit";
import { FieldContent, FieldDescription, FieldLabel } from "@haptic/ui/components/field";
import { Switch } from "@haptic/ui/components/switch";
import { useScalabilitySettings } from "../context/app-settings-context";
import type { DocumentActions } from "../context/document-context-types";
import { loweredResolutionScale, qualityLevelName } from "../lib/device-render-settings";
import { RenderQualityFields } from "./render-quality-fields";
import { SettingsField } from "./settings-field";
import { SettingsSection } from "./settings-section";
import { ShadowSettingsFields } from "./shadow-settings-fields";

/** What a package starts with, in a line: its Overall Quality, and its Resolution Scale when that is below its level's own. */
function startingSummary(scalability: ScalabilitySettings, pixelated: boolean): string {
  const overall = `Overall Quality ${qualityLevelName(overallQualityLabel(resolveRenderingQuality(scalability)))}`;
  const lowered = loweredResolutionScale(scalability, pixelated);
  return lowered ? `${overall}, Resolution Scale ${lowered.percent}% (${lowered.level} Resolution Quality sets ${lowered.levelPercent}%).` : `${overall}.`;
}

/**
 * Project Settings → Export → Packaged Scalability: the project's own starting Scalability for its packages and Preview
 * Builds, off by default, so they take the packaging device's. Turned on, it starts from this device's values, or the
 * ones it had, and shows the fields Engine Settings → Scalability shows.
 */
export function PackagedScalabilitySettings({ projectDocument, updateProjectSettings }: {
  projectDocument: ProjectDocument;
  updateProjectSettings: DocumentActions["updateProjectSettings"];
}) {
  const device = useScalabilitySettings();
  const { exportScalability: own, render } = projectDocument.settings;
  const enabled = own?.enabled === true;
  const packaged = packagedScalability(own, device);
  const pixelated = pixelatedUpscaling(render);
  const save = (exportScalability: ExportScalability | null) => updateProjectSettings({ exportScalability });
  const edit = (scalability: ScalabilitySettings) => save({ enabled: true, ...scalability });
  return (
    <SettingsSection id="packagedScalability" title="Packaged Scalability">
      <SettingsField name="Override Device Scalability" orientation="horizontal" reset={{ changed: own !== null, restore: () => save(null) }}>
        <FieldContent>
          <LabelHint hint="Fixes the quality this project's packages and Preview Builds start with, whichever device makes them.">
            <FieldLabel htmlFor="setting-export-scalability">Override Device Scalability</FieldLabel>
          </LabelHint>
          <FieldDescription id="setting-export-scalability-status" data-testid="setting-export-scalability-status">
            {enabled ? "Packages start with this project's Scalability, whichever device makes them: " : "Packages start with this device's Scalability: "}
            {startingSummary(packaged, pixelated)}
            {own && !enabled ? " This project's own values are kept but not used." : null}
          </FieldDescription>
        </FieldContent>
        <Switch
          id="setting-export-scalability"
          data-testid="setting-export-scalability"
          aria-describedby="setting-export-scalability-status"
          checked={enabled}
          onCheckedChange={(checked) => save({ ...(own ?? device), enabled: checked === true })}
        />
      </SettingsField>
      {enabled ? (
        <>
          <RenderQualityFields hideTitle settings={packaged} pixelated={pixelated}
            antiAliasingMethod={render.antiAliasing?.method} onChange={edit} />
          <h4 className="settings-group-heading">Shadows</h4>
          <ShadowSettingsFields hideTitle device={packaged.shadows}
            onChange={(shadows) => edit({ ...packaged, shadows: normalizeShadowScalabilitySettings(shadows) })} />
        </>
      ) : null}
    </SettingsSection>
  );
}

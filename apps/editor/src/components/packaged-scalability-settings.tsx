import {
  exportScalabilityGroups,
  normalizeShadowScalabilitySettings,
  overallQualityLabel,
  packagedScalability,
  pixelatedUpscaling,
  QUALITY_GROUP_LABELS,
  QUALITY_GROUPS,
  resolveRenderingQuality,
  withExportGroups,
  withoutExportGroups,
  type ProjectDocument,
  type QualityGroup,
  type ScalabilitySettings,
} from "@haptic/core";
import { LabelHint } from "@haptic/editor-kit";
import { FieldDescription, FieldTitle } from "@haptic/ui/components/field";
import { useScalabilitySettings } from "../context/app-settings-context";
import type { DocumentActions } from "../context/document-context-types";
import { groupsFollowingDevice, loweredResolutionScale, qualityGroupList, qualityLevelName } from "../lib/device-render-settings";
import type { SettingReset } from "../lib/setting-reset";
import { RenderQualityFields } from "./render-quality-fields";
import { SettingsSection } from "./settings-section";
import { ShadowSettingsFields } from "./shadow-settings-fields";

/**
 * Project Settings → Export → Packaged Scalability: what the project's packages and Preview Builds start with, in the
 * fields Engine Settings → Scalability shows. Each quality group follows this device until one of its values changes; it
 * is then the project's as a whole, so packages keep it whichever device makes them, until Reset.
 */
export function PackagedScalabilitySettings({ projectDocument, updateProjectSettings }: {
  projectDocument: ProjectDocument;
  updateProjectSettings: DocumentActions["updateProjectSettings"];
}) {
  const { exportScalability: own, render } = projectDocument.settings;
  const packaged = packagedScalability(own, useScalabilitySettings());
  const pixelated = pixelatedUpscaling(render);
  const edit = (scalability: ScalabilitySettings, groups: readonly QualityGroup[]) =>
    updateProjectSettings({ exportScalability: withExportGroups(own, scalability, groups) });
  const groupReset = (group?: QualityGroup): SettingReset => {
    const set = exportScalabilityGroups(own);
    return {
      follows: true,
      changed: group ? set.includes(group) : set.length > 0,
      name: `${group ? QUALITY_GROUP_LABELS[group] : "Overall"} Quality`,
      restore: () => updateProjectSettings({ exportScalability: withoutExportGroups(own, group ? [group] : QUALITY_GROUPS) }),
    };
  };
  return (
    <SettingsSection id="packagedScalability" title="Packaged Scalability">
      <div className="settings-row flex flex-col gap-0.5">
        <LabelHint hint="A grey group follows whichever device packages the project. Change one of its values to fix the whole group for every package and Preview Build.">
          <FieldTitle>Packages Start With</FieldTitle>
        </LabelHint>
        <FieldDescription role="status" data-testid="setting-export-scalability-status">
          {startingSummary(packaged, pixelated || render.pixelArt?.enabled === true, groupsFollowingDevice(own))}
        </FieldDescription>
      </div>
      <RenderQualityFields hideTitle settings={packaged} pixelated={pixelated} pixelArt={render.pixelArt?.enabled === true} antiAliasingMethod={render.antiAliasing?.method}
        groupReset={groupReset} onChange={edit} />
      <h4 className="settings-group-heading">Shadows</h4>
      <ShadowSettingsFields hideTitle device={packaged.shadows} groupReset={groupReset("shadows")}
        onChange={(shadows) => edit({ ...packaged, shadows: normalizeShadowScalabilitySettings(shadows) }, ["shadows"])} />
    </SettingsSection>
  );
}

/**
 * What a package starts with, in a line: its Overall Quality, its Resolution Scale when that is below its level's own,
 * and the groups that would differ from another device.
 */
function startingSummary(scalability: ScalabilitySettings, unscaled: boolean, following: readonly QualityGroup[]): string {
  const overall = `Overall Quality ${qualityLevelName(overallQualityLabel(resolveRenderingQuality(scalability)))}`;
  const lowered = loweredResolutionScale(scalability, unscaled);
  const start = lowered ? `${overall}, Resolution Scale ${lowered.percent}% (${lowered.level} Resolution Quality sets ${lowered.levelPercent}%)` : overall;
  if (following.length === QUALITY_GROUPS.length) return `This device's Scalability: ${start}.`;
  if (following.length === 0) return `${start}, whichever device makes them.`;
  return `${start}. Follows this device: ${qualityGroupList(following)}.`;
}

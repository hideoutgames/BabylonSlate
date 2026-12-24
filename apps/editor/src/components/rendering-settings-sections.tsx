import type { ReactNode } from "react";
import {
  MAX_WATER_BLEND_DISTANCE,
  normalizeCelShadingSettings,
  normalizeEnvironmentLightingSettings,
  normalizeRenderEffectsOverrides,
  normalizeRenderEffectsSettings,
  normalizeShadowProjectSettings,
  normalizeWaterBlendDistance,
  pixelatedUpscaling,
  resolveRenderEffectsSettings,
  type ProjectDocument,
  type RenderProjectSettings,
  type RenderSettings,
  type SceneSettings,
} from "@haptic/core";
import { LabelHint, NumberField } from "@haptic/editor-kit";
import { FieldGroup, FieldLabel } from "@haptic/ui/components/field";
import type { DocumentActions, RegistryState } from "../context/document-context-types";
import { CelShadingFields, CEL_SHADING_SEARCH_TEXT } from "./cel-shading-fields";
import { EnvironmentLightingFields, ENVIRONMENT_LIGHTING_SEARCH_TEXT } from "./environment-lighting-fields";
import { PlayPreviewSettingsFields } from "./play-preview-settings-fields";
import { RenderEffectsFields, RENDER_EFFECTS_SEARCH_TEXT } from "./render-effects-fields";
import { projectEffectsScope, sceneEffectsScope } from "./render-effects-scope";
import { SceneLayerPostProcessSettings } from "./scene-layer-post-process-settings";
import { ShadowSettingsFields, SHADOW_SETTINGS_SEARCH_TEXT } from "./shadow-settings-fields";
import { AntiAliasingMethodField, LargeWorldRenderingField, OcclusionCullingField, PlayFrameCapField, ProjectLutControl, RenderModeField, ResolutionFields } from "./rendering-project-fields";
import { projectKindDefaults, projectSettingDefaults, settingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";

/** What a section edits in Project Settings → Rendering. */
export interface RenderingProjectContext {
  projectDocument: ProjectDocument;
  render: RenderProjectSettings;
  /** Replaces the project's render settings (through the host's Done-gated wrapper). */
  setRender: (render: RenderProjectSettings) => void;
  updateProjectSettings: DocumentActions["updateProjectSettings"];
  assetRegistry: RegistryState["assetRegistry"];
  setLutPickerOpen: (open: boolean) => void;
}

/** What a section edits as a Scene's overrides in the Scene Inspector. */
export interface RenderingSceneContext {
  /**
   * What the overrides apply to: the project's render settings with this device's Scalability (`useRenderSettings`),
   * so the Shadows rows show the project's shadow defaults and this device's Shadows; absent before a project loads.
   */
  render: RenderSettings | undefined;
  settings: SceneSettings;
  setSettings: (settings: SceneSettings) => void;
  /** Scene-only rows a section shows with its overrides (Environment Source and Texture). */
  environmentRows: ReactNode;
  /** The Scene's LUT Texture picker control, and the name its status line shows. */
  lutControl: (control: { id: string; disabled: boolean; describedBy?: string }) => ReactNode;
  lutName: (guid: string | null) => string;
  /** The Inspector's property filter, while it finds single rows of the section rather than its title. */
  filter?: (text: string) => boolean;
}

export interface RenderingSettingsSection {
  /** The `SettingsSection` id, shared with `settings-search.ts` and the Scene Inspector's disclosure state. */
  id: string;
  title: string;
  /** False hides the section in Project Settings and the Scene Inspector alike. */
  available?: (render: Partial<RenderProjectSettings> | undefined) => boolean;
  /** Absent for a section a Scene overrides but the project does not own. */
  project?: (context: RenderingProjectContext) => ReactNode;
  /**
   * Present when a Scene can override the section. The Scene Inspector shows
   * these sections in this list's order, with the title, and filters by
   * `searchText`, which each fields component derives from its own rows. A
   * section found by a row shows whole, except Post-Processing, whose many rows
   * the filter picks from (`context.filter`).
   */
  scene?: { searchText: string; render: (context: RenderingSceneContext) => ReactNode };
}

const isCel = (render: Partial<RenderProjectSettings> | undefined) => render?.mode === "cel";

/**
 * Project Settings → Rendering, in order (the sections with `project`). The Scene Inspector's override
 * categories are the sections with `scene`, so a section's title, order,
 * availability and fields change in one place for both. Scalability and the device's Shadows fields a Scene overrides
 * are this device's, in Engine Settings → Scalability; the Shadows section here holds the project's shadow defaults.
 */
export const RENDERING_SETTINGS_SECTIONS: readonly RenderingSettingsSection[] = [
  {
    id: "pipeline",
    title: "Pipeline",
    project: (context) => (
      <FieldGroup className="gap-2">
        <RenderModeField {...context} />
        <AntiAliasingMethodField {...context} />
        <OcclusionCullingField {...context} />
        <LargeWorldRenderingField {...context} />
      </FieldGroup>
    ),
  },
  {
    id: "shadows",
    title: "Shadows",
    project: ({ render, setRender }) => (
      <ShadowSettingsFields hideTitle project={normalizeShadowProjectSettings(render.shadows)}
        onChange={(shadows) => setRender({ ...render, shadows: normalizeShadowProjectSettings(shadows) })} />
    ),
    scene: {
      searchText: SHADOW_SETTINGS_SEARCH_TEXT,
      render: ({ render, settings, setSettings }) => (
        <ShadowSettingsFields hideTitle device={render?.shadows} overrides={settings.shadowOverrides ?? {}}
          onChange={(shadowOverrides) => setSettings({ ...settings, shadowOverrides })} />
      ),
    },
  },
  {
    id: "environment",
    title: "Environment Lighting",
    project: ({ render, setRender }) => (
      <EnvironmentLightingFields hideTitle cel={isCel(render)} project={render.environmentLighting}
        onChange={(environmentLighting) => setRender({ ...render, environmentLighting: normalizeEnvironmentLightingSettings(environmentLighting) })} />
    ),
    scene: {
      searchText: ENVIRONMENT_LIGHTING_SEARCH_TEXT,
      render: ({ render, settings, setSettings, environmentRows }) => (
        <EnvironmentLightingFields hideTitle cel={isCel(render)} project={render?.environmentLighting}
          overrides={settings.environmentLighting ?? {}}
          onChange={(environmentLighting) => setSettings({ ...settings, environmentLighting })}>
          {environmentRows}
        </EnvironmentLightingFields>
      ),
    },
  },
  {
    id: "postProcessing",
    title: "Post-Processing",
    project: (context) => (
      <RenderEffectsFields
        hideTitle
        pixelated={pixelatedUpscaling(context.render)}
        scope={projectEffectsScope(
          normalizeRenderEffectsSettings(context.render.effects),
          (effects) => context.setRender({ ...context.render, effects: normalizeRenderEffectsSettings(effects) }),
          projectKindDefaults(context.projectDocument.settings).effects,
        )}
        lutControl={(control) => <ProjectLutControl context={context} control={control} />}
      />
    ),
    scene: {
      searchText: RENDER_EFFECTS_SEARCH_TEXT,
      render: ({ render, settings, setSettings, lutControl, lutName, filter }) => {
        const project = normalizeRenderEffectsSettings(render?.effects);
        const overrides = settings.effectsOverrides ?? {};
        const scope = sceneEffectsScope(project, resolveRenderEffectsSettings(project, overrides), overrides,
          (next) => setSettings({ ...settings, effectsOverrides: normalizeRenderEffectsOverrides(next) }));
        return <RenderEffectsFields hideTitle pixelated={pixelatedUpscaling(render)} scope={scope} lutControl={lutControl} lutName={lutName} filter={filter} />;
      },
    },
  },
  {
    id: "sceneLayerPostProcessing",
    title: "Scene Layer Post-Processing",
    project: ({ projectDocument, updateProjectSettings, assetRegistry }) => (
      <SceneLayerPostProcessSettings projectDocument={projectDocument} updateProjectSettings={updateProjectSettings} assetRegistry={assetRegistry} />
    ),
  },
  {
    id: "cel",
    title: "CEL Shading",
    available: isCel,
    project: ({ render, setRender }) => (
      <CelShadingFields hideTitle project={normalizeCelShadingSettings(render.cel)}
        onChange={(cel) => setRender({ ...render, cel: normalizeCelShadingSettings(cel) })} />
    ),
    scene: {
      searchText: CEL_SHADING_SEARCH_TEXT,
      render: ({ render, settings, setSettings }) => (
        <CelShadingFields hideTitle project={normalizeCelShadingSettings(render?.cel)} overrides={settings.celShading ?? {}}
          onChange={(celShading) => setSettings({ ...settings, celShading })} />
      ),
    },
  },
  {
    id: "resolution",
    title: "Resolution",
    project: (context) => <ResolutionFields {...context} />,
  },
  {
    id: "water",
    title: "Water",
    project: ({ render, setRender }) => (
      <SettingsField
        name="Water Blend Distance"
        reset={settingReset(normalizeWaterBlendDistance(render.water?.blendDistance), normalizeWaterBlendDistance(undefined), (blendDistance) => setRender({ ...render, water: { ...render.water, blendDistance } }))}
      >
        <LabelHint hint="Distance within which water bodies merge into one surface, in rendering and water queries. 0 turns it off.">
          <FieldLabel htmlFor="setting-water-blend-distance">Water Blend Distance</FieldLabel>
        </LabelHint>
        <NumberField
          id="setting-water-blend-distance"
          min={0}
          max={MAX_WATER_BLEND_DISTANCE}
          step={50}
          className="min-h-[var(--chrome-row,28px)]"
          value={normalizeWaterBlendDistance(render.water?.blendDistance)}
          onChange={(blendDistance) =>
            setRender({ ...render, water: { ...render.water, blendDistance: normalizeWaterBlendDistance(blendDistance) } })}
          data-testid="setting-water-blend-distance"
        />
      </SettingsField>
    ),
  },
  {
    id: "playPreview",
    title: "Play Preview",
    project: ({ projectDocument, updateProjectSettings }) => (
      <FieldGroup className="gap-2">
        <PlayFrameCapField projectDocument={projectDocument} updateProjectSettings={updateProjectSettings} />
        <PlayPreviewSettingsFields
          settings={projectDocument.settings.playPreview}
          defaults={projectSettingDefaults().playPreview}
          onChange={(playPreview) => updateProjectSettings({ playPreview })}
        />
      </FieldGroup>
    ),
  },
];

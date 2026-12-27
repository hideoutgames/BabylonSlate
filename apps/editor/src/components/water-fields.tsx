import {
  MAX_WATER_BLEND_DISTANCE,
  normalizeWaterBlendDistance,
  normalizeWaterProjectSettings,
  WATER_STYLE_IDS,
  WATER_STYLES,
  type WaterOverrides,
  type WaterProjectSettings,
  type WaterStyle,
} from "@haptic/core";
import { LabelHint, NumberField, type PropertyRow } from "@haptic/editor-kit";
import { FieldGroup, FieldLabel } from "@haptic/ui/components/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@haptic/ui/components/select";
import { Switch } from "@haptic/ui/components/switch";
import { settingOverrideRow, withoutOverride } from "../lib/override-row";
import { settingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";

const DEFAULTS = normalizeWaterProjectSettings(undefined);
const STYLE_HINT = "The look of all water, wherever a Water asset keeps its default values.";
const WAVES_HINT = "The style also sets the waves, which floating objects ride.";
const STYLE_OPTIONS = Object.fromEntries(WATER_STYLE_IDS.map((id) => [id, WATER_STYLES[id].label]));

/** Every row label and hint a Scene can override, for the Scene Inspector's property filter. */
export const WATER_SEARCH_TEXT = ["Water Style", STYLE_HINT, "Waves From Style", WAVES_HINT, ...Object.values(STYLE_OPTIONS)].join(" ");

/** The project's Water settings (Project Settings → Rendering). */
export function WaterFields({ project, onChange }: { project: WaterProjectSettings; onChange: (water: WaterProjectSettings) => void }) {
  const style = WATER_STYLES[project.style];
  return (
    <FieldGroup className="gap-2">
      <SettingsField name="Water Style" reset={settingReset(project.style, DEFAULTS.style, (next) => onChange({ ...project, style: next }))}>
        <LabelHint hint={STYLE_HINT}><FieldLabel htmlFor="setting-water-style">Water Style</FieldLabel></LabelHint>
        <Select value={project.style} onValueChange={(next) => onChange({ ...project, style: next as WaterStyle })}>
          <SelectTrigger id="setting-water-style" data-testid="setting-water-style"><SelectValue>{style.label}</SelectValue></SelectTrigger>
          <SelectContent><SelectGroup>
            {WATER_STYLE_IDS.map((id) => (
              <SelectItem key={id} value={id} data-testid={`water-style-${id}`}>
                <span className="flex flex-col">
                  <span>{WATER_STYLES[id].label}</span>
                  <span className="text-muted-foreground text-xs">{WATER_STYLES[id].description}</span>
                </span>
              </SelectItem>
            ))}
          </SelectGroup></SelectContent>
        </Select>
      </SettingsField>
      <SettingsField name="Waves From Style" dependent reset={settingReset(project.styleWaves, DEFAULTS.styleWaves, (styleWaves) => onChange({ ...project, styleWaves }))}>
        <LabelHint hint={WAVES_HINT}><FieldLabel htmlFor="setting-water-style-waves">Waves From Style</FieldLabel></LabelHint>
        <Switch id="setting-water-style-waves" data-testid="setting-water-style-waves" checked={project.styleWaves}
          onCheckedChange={(styleWaves) => onChange({ ...project, styleWaves })} />
      </SettingsField>
      <SettingsField
        name="Water Blend Distance"
        reset={settingReset(project.blendDistance, DEFAULTS.blendDistance, (blendDistance) => onChange({ ...project, blendDistance }))}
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
          value={project.blendDistance}
          onChange={(blendDistance) => onChange({ ...project, blendDistance: normalizeWaterBlendDistance(blendDistance) })}
          data-testid="setting-water-blend-distance"
        />
      </SettingsField>
    </FieldGroup>
  );
}

/** A Scene's Water settings over the project's. */
export function waterOverrideRows({ project, overrides, onChange }: {
  project: WaterProjectSettings;
  overrides: WaterOverrides;
  onChange: (overrides: WaterOverrides) => void;
}): PropertyRow[] {
  return [settingOverrideRow({
    id: "scene-water-style", label: "Water Style", hint: STYLE_HINT, control: { kind: "select", options: STYLE_OPTIONS },
    value: overrides.style ?? project.style, inherited: project.style, overridden: Object.hasOwn(overrides, "style"),
    write: (style) => onChange({ ...overrides, style: style as WaterStyle }),
    reset: () => onChange(withoutOverride(overrides, "style")),
  }), settingOverrideRow({
    id: "scene-water-style-waves", label: "Waves From Style", hint: WAVES_HINT, control: { kind: "toggle" },
    value: overrides.styleWaves ?? project.styleWaves, inherited: project.styleWaves, overridden: Object.hasOwn(overrides, "styleWaves"),
    write: (styleWaves) => onChange({ ...overrides, styleWaves: styleWaves === true }),
    reset: () => onChange(withoutOverride(overrides, "styleWaves")),
  })];
}

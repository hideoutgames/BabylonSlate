import {
  ENVIRONMENT_LIGHTING_LIMITS,
  normalizeEnvironmentLightingSettings,
  resolveEnvironmentLightingSettings,
  type EnvironmentLightingOverrides,
  type EnvironmentLightingSettings,
} from "@haptic/core";
import { LabelHint, NumberField, type PropertyRow } from "@haptic/editor-kit";
import { Switch } from "@haptic/ui/components/switch";
import {
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@haptic/ui/components/field";
import { settingOverrideRow, withoutOverride, type SettingControl } from "../lib/override-row";
import { settingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";

const ENVIRONMENT_LIGHTING_DEFAULTS = normalizeEnvironmentLightingSettings(undefined);

const number = (key: keyof typeof ENVIRONMENT_LIGHTING_LIMITS, step: number) =>
  ({ kind: "number", limits: ENVIRONMENT_LIGHTING_LIMITS[key], step }) as const satisfies SettingControl;

/** `hint` is the label's tooltip and the control's screen-reader description. */
const fields = [
  {
    key: "enabled",
    label: "Image-Based Lighting",
    control: { kind: "toggle" },
    hint: "Lights surfaces with the Scene's prefiltered environment texture.",
  },
  {
    key: "intensity",
    label: "Environment Intensity",
    control: number("intensity", 0.01),
    hint: "Scales automatic environment lighting. Environment Sample nodes are unaffected.",
  },
  {
    key: "rotationYDegrees",
    label: "Environment Rotation",
    control: number("rotationYDegrees", 1),
    hint: "Rotation around world Y, in degrees.",
  },
  {
    key: "celStrength",
    label: "CEL Environment Strength",
    control: number("celStrength", 0.01),
    hint: "Adds diffuse environment light to CEL bands. Zero uses direct light only.",
  },
] as const;

export const ENVIRONMENT_LIGHTING_SEARCH_TEXT = [
  "Environment Lighting Environment Source None Skybox Environment Texture IBL",
  ...fields.map(({ label, hint }) => `${label} ${hint}`),
].join(" ");

const shownFields = (settings: EnvironmentLightingSettings, cel: boolean) =>
  fields.filter(({ key }) => key === "enabled" || (settings.enabled && (key !== "celStrength" || cel)));

/** The project's environment lighting (Project Settings → Rendering). */
export function EnvironmentLightingFields({
  project,
  onChange,
  hideTitle = false,
  cel = false,
}: {
  project?: EnvironmentLightingSettings;
  onChange: (settings: EnvironmentLightingSettings) => void;
  hideTitle?: boolean;
  cel?: boolean;
}) {
  const settings = normalizeEnvironmentLightingSettings(project);
  const patch = (key: keyof EnvironmentLightingSettings, value: boolean | number) => onChange({ ...settings, [key]: value });
  return (
    <FieldSet data-testid="project-environment-lighting">
      <FieldLegend className={hideTitle ? "sr-only" : undefined}>
        Environment Lighting
      </FieldLegend>
      <FieldGroup className="gap-2">
        {shownFields(settings, cel).map(({ key, label, hint, control }) => {
          const id = `project-environment-${key}`;
          return (
            <SettingsField key={key} name={label}
              reset={settingReset<boolean | number>(settings[key], ENVIRONMENT_LIGHTING_DEFAULTS[key], (value) => patch(key, value))}>
              <LabelHint hint={hint}>
                <FieldLabel htmlFor={id}>{label}</FieldLabel>
              </LabelHint>
              {control.kind === "toggle" ? (
                <Switch
                  id={id}
                  checked={settings[key] === true}
                  aria-describedby={`${id}-description`}
                  onCheckedChange={(value) => patch(key, value)}
                />
              ) : (
                <NumberField
                  id={id}
                  value={Number(settings[key])}
                  min={control.limits[0]}
                  max={control.limits[1]}
                  step={control.step}
                  aria-describedby={`${id}-description`}
                  onChange={(value) => patch(key, value)}
                />
              )}
              <FieldDescription id={`${id}-description`} className="sr-only">{hint}</FieldDescription>
            </SettingsField>
          );
        })}
      </FieldGroup>
    </FieldSet>
  );
}

/** A Scene's environment lighting over the project's. */
export function environmentLightingOverrideRows({ project, overrides, cel, onChange }: {
  project: EnvironmentLightingSettings | undefined;
  overrides: EnvironmentLightingOverrides;
  cel: boolean;
  onChange: (overrides: EnvironmentLightingOverrides) => void;
}): PropertyRow[] {
  const inherited = normalizeEnvironmentLightingSettings(project);
  const effective = resolveEnvironmentLightingSettings(inherited, overrides);
  return shownFields(effective, cel).map(({ key, label, hint, control }) => settingOverrideRow({
    id: `scene-environment-${key}`, label, hint, control,
    value: effective[key], inherited: inherited[key], overridden: Object.hasOwn(overrides, key),
    write: (value) => onChange({ ...overrides, [key]: value }),
    reset: () => onChange(withoutOverride(overrides, key)),
  }));
}

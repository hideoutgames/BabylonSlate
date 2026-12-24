import {
  CEL_SHADING_LIMITS,
  normalizeCelShadingSettings,
  resolveCelShadingSettings,
  type CelShadingOverrides,
  type CelShadingSettings,
} from "@haptic/core";
import { ColorField, LabelHint, NumberField, type PropertyRow } from "@haptic/editor-kit";
import { Switch } from "@haptic/ui/components/switch";
import {
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@haptic/ui/components/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haptic/ui/components/select";
import { settingOverrideRow, withoutOverride, type SettingControl } from "../lib/override-row";
import { settingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";

const CEL_SHADING_DEFAULTS = normalizeCelShadingSettings(undefined);

const lightMixingLabels = {
  strongest: "Strongest Light",
  additive: "Additive",
  blend: "Blend",
} as const;

const switchKeys = [
  "outlinesEnabled",
  "outlineDistanceFadeEnabled",
  "specularEnabled",
] as const;
const isSwitch = (key: keyof CelShadingSettings): key is (typeof switchKeys)[number] => (switchKeys as readonly string[]).includes(key);

function celControl(key: keyof CelShadingSettings): SettingControl {
  if (isSwitch(key)) return { kind: "toggle" };
  if (key === "lightMixing") return { kind: "select", options: lightMixingLabels };
  if (key === "outlineColor") return { kind: "color" };
  return {
    kind: "number",
    limits: CEL_SHADING_LIMITS[key],
    step: key === "shadowBands" || key === "outlineFadeStart" || key === "outlineFadeEnd" ? 1 : 0.01,
  };
}

/** `hint` is the label's tooltip and the control's screen-reader description. */
const fields: {
  key: keyof CelShadingSettings;
  label: string;
  hint?: string;
}[] = [
  {
    key: "outlinesEnabled",
    label: "Outlines",
    hint: "Outlines eligible scene geometry. Other geometry hides them.",
  },
  {
    key: "outlineColor",
    label: "Outline Color",
    hint: "Default silhouette color. Outline components use their own.",
  },
  {
    key: "outlineWidth",
    label: "Outline Width",
    hint: "Default silhouette width in output pixels.",
  },
  {
    key: "outlineDistanceFadeEnabled",
    label: "Outline Distance Fade",
    hint: "Shrinks outlines to zero with distance. Outline components keep their own style.",
  },
  {
    key: "outlineFadeStart",
    label: "Outline Fade Start",
    hint: "Camera distance in world units where outlines begin shrinking.",
  },
  {
    key: "outlineFadeEnd",
    label: "Outline Fade End",
    hint: "Camera distance in world units where outlines reach zero width. Must be greater than Fade Start.",
  },
  {
    key: "lightMixing",
    label: "Light Mixing",
    hint: "Strongest Light keeps the dominant light's color. Additive sums lighting. Blend mixes colors at the strongest light's brightness.",
  },
  {
    key: "shadowBands",
    label: "Shadow Bands",
    hint: "Number of light and shade levels.",
  },
  {
    key: "shadowThreshold",
    label: "Shadow Threshold",
    hint: "Higher values extend the shaded region.",
  },
  {
    key: "shadowStrength",
    label: "Shadow Strength",
    hint: "Darkness of the deepest shade and cast shadows.",
  },
  {
    key: "specularEnabled",
    label: "Specular",
    hint: "Highlights fade as a Material's Roughness rises from 0.5 to 1.",
  },
  {
    key: "specularStrength",
    label: "Specular Strength",
    hint: "Zero disables highlights.",
  },
  {
    key: "specularSize",
    label: "Specular Size",
    hint: "Highlight radius as a share of a sphere's radius.",
  },
  {
    key: "lightColorInfluence",
    label: "Light Color Influence",
    hint: "Colored light tint. Zero uses neutral light with the same intensity.",
  },
];

/** Every row label, option and hint, for the Scene Inspector's property filter. */
export const CEL_SHADING_SEARCH_TEXT = [
  ...fields.flatMap(({ label, hint }) => (hint ? [label, hint] : [label])),
  ...Object.values(lightMixingLabels),
].join(" ");

type Props = {
  project: CelShadingSettings;
  onChange: (value: CelShadingSettings) => void;
  hideTitle?: boolean;
};

/** The project's CEL look (Project Settings → Rendering). */
export function CelShadingFields({ project, onChange, hideTitle = false }: Props) {
  const patch = (key: keyof CelShadingSettings, value: CelShadingSettings[keyof CelShadingSettings]) =>
    onChange({ ...project, [key]: value });
  return (
    <FieldSet data-testid="project-cel-settings">
      <FieldLegend className={hideTitle ? "sr-only" : undefined}>CEL Shading</FieldLegend>
      <FieldGroup className="gap-2">
        {fields.map(({ key, label, hint }) => {
          const id = `project-cel-${key}`;
          const control = celControl(key);
          const value = project[key];
          const describedBy = hint ? `${id}-description` : undefined;
          const fieldLabel = <FieldLabel htmlFor={id}>{label}</FieldLabel>;
          return (
            <SettingsField key={key} name={label}
              reset={settingReset<CelShadingSettings[keyof CelShadingSettings]>(value, CEL_SHADING_DEFAULTS[key], (next) => patch(key, next))}>
              {hint ? <LabelHint hint={hint}>{fieldLabel}</LabelHint> : fieldLabel}
              {control.kind === "toggle" ? (
                <Switch
                  id={id}
                  aria-describedby={describedBy}
                  checked={value === true}
                  onCheckedChange={(next) => patch(key, next)}
                />
              ) : control.kind === "select" ? (
                <Select
                  value={project.lightMixing}
                  onValueChange={(next) => {
                    if (next === "strongest" || next === "additive" || next === "blend") patch(key, next);
                  }}
                >
                  <SelectTrigger id={id} aria-describedby={describedBy}>
                    <SelectValue>
                      {lightMixingLabels[project.lightMixing]}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {Object.entries(lightMixingLabels).map(
                        ([option, name]) => (
                          <SelectItem key={option} value={option}>
                            {name}
                          </SelectItem>
                        ),
                      )}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              ) : control.kind === "color" ? (
                <ColorField
                  id={id}
                  aria-label={label}
                  value={project.outlineColor}
                  onChange={(next) => patch(key, next)}
                />
              ) : (
                <NumberField
                  id={id}
                  aria-describedby={describedBy}
                  value={Number(value)}
                  min={control.limits[0]}
                  max={control.limits[1]}
                  step={control.step}
                  onChange={(next) => patch(key, next)}
                />
              )}
              {hint ? (
                <FieldDescription id={`${id}-description`} className="sr-only">{hint}</FieldDescription>
              ) : null}
            </SettingsField>
          );
        })}
      </FieldGroup>
    </FieldSet>
  );
}

/** A Scene's CEL look over the project's. */
export function celShadingOverrideRows({ project, overrides, onChange }: {
  project: CelShadingSettings;
  overrides: CelShadingOverrides;
  onChange: (overrides: CelShadingOverrides) => void;
}): PropertyRow[] {
  const effective = resolveCelShadingSettings(project, overrides);
  return fields.map(({ key, label, hint }) => settingOverrideRow({
    id: `scene-cel-${key}`, label, hint, control: celControl(key),
    value: effective[key], inherited: project[key], overridden: Object.hasOwn(overrides, key),
    write: (value) => onChange({ ...overrides, [key]: value }),
    reset: () => onChange(withoutOverride(overrides, key)),
  }));
}

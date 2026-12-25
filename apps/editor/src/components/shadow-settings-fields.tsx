import {
  DEFAULT_SHADOW_PROJECT_SETTINGS,
  isShadowProjectField,
  normalizeShadowProjectSettings,
  normalizeShadowSettings,
  resolveShadowSettings,
  splitShadowOverrides,
  SHADOW_LIMITS,
  SHADOW_CAPACITY_PROFILES,
  SHADOW_PROFILES,
  type ShadowOverrides,
  type ShadowProjectSettings,
  type ShadowSettings,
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haptic/ui/components/select";
import { settingOverrideRow, withoutOverride, type SettingControl } from "../lib/override-row";
import { settingReset, type SettingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";

const options: Partial<Record<keyof ShadowSettings, Record<string, string>>> = {
  localLightMode: { auto: "Auto", manual: "Manual" },
  filter: { pcf: "PCF", pcss: "Contact Hardening (PCSS)" },
  filterQuality: { low: "Low", medium: "Medium", high: "High" },
  screenShadows: { off: "Off", low: "Low", medium: "Medium", high: "High" },
  firstCascadeScale: { 1: "Map Size", 2: "Twice Map Size" },
  mapSize: { 256: "256", 512: "512", 1024: "1024", 2048: "2048", 4096: "4096", 8192: "8192" },
  localMapSize: {
    256: "256",
    512: "512",
    1024: "1024",
    2048: "2048",
    4096: "4096",
  },
};
type ShadowFieldKey = Exclude<keyof ShadowSettings, "profile" | "preset">;
const toggles: ReadonlySet<ShadowFieldKey> = new Set(["enabled", "autoBias", "reflections"]);
/** Counts size the shadow atlas; the rest are world units or fractions. */
const counts: ReadonlySet<ShadowFieldKey> = new Set(["cascades", "maxLocalLights"]);
const steps: Partial<Record<ShadowFieldKey, number>> = { distance: 1, softness: 0.001, depthBias: 0.0001, normalBias: 0.01, fadeFraction: 0.001 };

function shadowControl(key: ShadowFieldKey): SettingControl {
  if (toggles.has(key)) return { kind: "toggle" };
  const choices = options[key];
  if (choices) return { kind: "select", options: choices };
  return {
    kind: "number",
    limits: key in SHADOW_LIMITS ? SHADOW_LIMITS[key as keyof typeof SHADOW_LIMITS] : [0, 2048],
    step: counts.has(key) ? 1 : steps[key] ?? 0.001,
    rebuilds: counts.has(key),
  };
}

/**
 * The device's fields (Scalability), then the project's (`SHADOW_PROJECT_FIELDS`). `hint` is the label's tooltip and
 * the control's screen-reader description.
 */
const fields: {
  key: ShadowFieldKey;
  label: string;
  hint?: string;
}[] = [
  { key: "enabled", label: "Shadows Enabled" },
  {
    key: "distance",
    label: "Shadow Distance",
    hint: "Directional shadow coverage around the camera, in world units.",
  },
  {
    key: "mapSize",
    label: "Directional Map Size",
    hint: "Resolution per cascade. Larger maps use more GPU memory and time; 8192 needs a 1 GiB shadow atlas.",
  },
  {
    key: "firstCascadeScale",
    label: "First Cascade Detail",
    hint: "Twice gives the cascade nearest the camera four times the texels, where the shadow atlas has room for it.",
  },
  {
    key: "cascades",
    label: "Shadow Cascades",
    hint: "Splits directional coverage to keep detail near the camera.",
  },
  { key: "filterQuality", label: "Shadow Filter Quality" },
  {
    key: "screenShadows",
    label: "Screen-Space Shadows",
    hint: "Adds the sun's small contact shadows the shadow map misses, near the camera. Uses a depth pass. PBR only.",
  },
  {
    key: "reflections",
    label: "Reflection Shadows",
    hint: "Mirrors and planar water reflections show the sun's shadow, at the cost of a sun shadow render per drawing reflection.",
  },
  {
    key: "localLightMode",
    label: "Local Shadow Budget Mode",
    hint: "Auto follows the quality tier; Manual sets an upper limit within the device budget. Applying a quality preset resets the saved Manual count.",
  },
  {
    key: "maxLocalLights",
    label: "Local Shadow Light Budget",
    hint: "Point and spot lights that can cast shadows at once. A point light renders six faces.",
  },
  {
    key: "localMapSize",
    label: "Local Shadow Map Size",
    hint: "Resolution for each local light map or cube face.",
  },
  {
    key: "filter",
    label: "Shadow Filter",
    hint: "PCF softens edges. PCSS adds contact-hardening penumbra in PBR. CEL always uses PCF.",
  },
  {
    key: "softness",
    label: "Contact Hardening Size",
    hint: "PCSS light size. Larger values widen the penumbra.",
  },
  {
    key: "autoBias",
    label: "Automatic Shadow Bias",
    hint: "Scales directional bias per cascade, with Depth Bias as the minimum. Turn off for manual offsets.",
  },
  {
    key: "depthBias",
    label: "Shadow Depth Bias",
    hint: "High values detach shadows from surfaces.",
  },
  {
    key: "normalBias",
    label: "Shadow Normal Bias",
    hint: "Normal offset in world units.",
  },
  {
    key: "fadeFraction",
    label: "Shadow Distance Fade",
    hint: "Fades the far edge over this fraction of the distance. Zero disables fading.",
  },
];

export const SHADOW_SETTINGS_SEARCH_TEXT = [
  "Shadows Post-Processing Auto Manual",
  ...fields.map(({ label, hint }) => (hint ? `${label} ${hint}` : label)),
].join(" ");

const shownFields = (settings: ShadowSettings) =>
  fields.filter(({ key }) => key === "enabled" || (settings.enabled && (key !== "maxLocalLights" || settings.localLightMode === "manual")));

/** Live state that stays visible: what Auto currently allows. */
const autoBudgetStatus = (key: ShadowFieldKey, settings: ShadowSettings) =>
  key === "localLightMode" && settings.localLightMode === "auto"
    ? `Current Auto Budget: ${SHADOW_CAPACITY_PROFILES[settings.profile].autoLocalLights} local shadow lights.`
    : undefined;

/**
 * Shadows in one of two places. With `device`: a device's Shadows (Engine Settings → Scalability, or a project's for its
 * packages), without the project's fields. With `project`: the project's shadow defaults (Project Settings → Rendering).
 */
export function ShadowSettingsFields({
  device,
  project,
  groupReset,
  onChange,
  hideTitle = false,
}: {
  device?: Partial<ShadowSettings>;
  project?: ShadowProjectSettings;
  /** The Reset of the whole group, which every row then has instead of its own (`RenderQualityFields`). */
  groupReset?: SettingReset;
  onChange: (value: ShadowOverrides) => void;
  hideTitle?: boolean;
}) {
  const scope = project !== undefined ? "project" : "device";
  const settings = normalizeShadowSettings(scope === "project" ? normalizeShadowProjectSettings(project) : device);
  const patch = (key: ShadowFieldKey, value: string | number | boolean) => {
    if (scope === "project") {
      onChange({ ...normalizeShadowProjectSettings(project), [key]: value });
      return;
    }
    onChange({
      ...splitShadowOverrides(settings).scalability,
      [key]: value,
      ...(key === "maxLocalLights" ? { localLightMode: "manual" as const } : {}),
      preset: "custom" as const,
    });
  };
  /** The project's fields go back to the engine's values, a device's to its quality level (and so do all of them once the last is back). */
  const reset = (key: ShadowFieldKey): SettingReset => {
    if (isShadowProjectField(key)) {
      return settingReset<string | number | boolean>(settings[key], DEFAULT_SHADOW_PROJECT_SETTINGS[key], (value) => patch(key, value));
    }
    const level = SHADOW_PROFILES[settings.profile];
    return settingReset<string | number | boolean>(settings[key], level[key], (value) => {
      const next = { ...splitShadowOverrides(settings).scalability, [key]: value };
      const restored = Object.entries(level).every(([field, expected]) => next[field as keyof typeof next] === expected);
      onChange({ ...next, preset: restored ? settings.profile : "custom" });
    });
  };
  return (
    <FieldSet data-testid={`${scope}-shadow-settings`}>
      <FieldLegend className={hideTitle ? "sr-only" : undefined}>
        Shadows
      </FieldLegend>
      <FieldGroup className="gap-2">
        {shownFields(settings).map(({ key, label, hint }) => {
          // Each owner's page shows its own fields; a Scene overrides both.
          if (isShadowProjectField(key) !== (scope === "project")) return null;
          const id = `${scope}-shadow-${key}`;
          const control = shadowControl(key);
          const value = settings[key];
          const status = autoBudgetStatus(key, settings);
          const describedBy = [hint ? `${id}-description` : "", status ? `${id}-status` : ""].filter(Boolean).join(" ") || undefined;
          const fieldLabel = <FieldLabel htmlFor={id}>{label}</FieldLabel>;
          return (
            <SettingsField key={key} name={label} dependent={key === "maxLocalLights"} reset={groupReset ?? reset(key)}>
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
                  value={String(value)}
                  onValueChange={(next) => {
                    if (next) patch(key, typeof value === "number" ? Number(next) : next);
                  }}
                >
                  <SelectTrigger id={id} aria-describedby={describedBy}>
                    <SelectValue>{control.options[String(value)]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {Object.entries(control.options).map(([option, name]) => (
                        <SelectItem key={option} value={option}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              ) : control.kind === "number" ? (
                <NumberField
                  // As in `RenderQualityFields`: an edit taken back leaves the group following.
                  commitOnEnd={groupReset !== undefined}
                  id={id}
                  aria-describedby={describedBy}
                  value={Number(value)}
                  min={control.limits[0]}
                  max={control.limits[1]}
                  step={control.step}
                  onChange={(next) => patch(key, next)}
                />
              ) : null}
              {hint ? (
                <FieldDescription id={`${id}-description`} className="sr-only">{hint}</FieldDescription>
              ) : null}
              {status ? <FieldDescription id={`${id}-status`}>{status}</FieldDescription> : null}
            </SettingsField>
          );
        })}
      </FieldGroup>
    </FieldSet>
  );
}

/**
 * A Scene's shadows, every field. `inherited` is what the Scene follows: the project's render settings with this
 * device's Scalability, so each row follows the project or the device, whichever owns it.
 */
export function shadowOverrideRows({ inherited, overrides, onChange }: {
  inherited: Partial<ShadowSettings> | undefined;
  overrides: ShadowOverrides;
  onChange: (overrides: ShadowOverrides) => void;
}): PropertyRow[] {
  const followed = normalizeShadowSettings(inherited);
  const effective = resolveShadowSettings(followed, overrides);
  return shownFields(effective).map(({ key, label, hint }) => settingOverrideRow({
    id: `scene-shadow-${key}`, label, hint, status: autoBudgetStatus(key, effective), control: shadowControl(key),
    value: effective[key], inherited: followed[key], overridden: Object.hasOwn(overrides, key),
    write: (value) => onChange({ ...overrides, [key]: value, ...(key === "maxLocalLights" ? { localLightMode: "manual" as const } : {}) }),
    reset: () => onChange(withoutOverride(overrides, key)),
  }));
}

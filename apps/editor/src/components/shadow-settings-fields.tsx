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
import { LabelHint, NumberField } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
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

/**
 * Shadows in one of three places. With `device` alone: this device's Shadows (Engine Settings → Scalability), without
 * the project's fields. With `project` alone: the project's shadow defaults (Project Settings → Rendering). With
 * `overrides`: a Scene's overrides of every field (Scene Inspector), where `device` is what the Scene inherits (the
 * project's render settings with this device's Scalability), so each row shows the project's or the device's value
 * behind its override.
 */
export function ShadowSettingsFields({
  device,
  project,
  overrides,
  onChange,
  hideTitle = false,
}: {
  device?: Partial<ShadowSettings>;
  project?: ShadowProjectSettings;
  overrides?: ShadowOverrides;
  onChange: (value: ShadowOverrides) => void;
  hideTitle?: boolean;
}) {
  const scope = overrides !== undefined ? "scene" : project !== undefined ? "project" : "device";
  const scene = scope === "scene";
  const defaults = normalizeShadowSettings(scope === "project" ? normalizeShadowProjectSettings(project) : device);
  const effective = resolveShadowSettings(defaults, overrides);
  const patch = (
    key: keyof ShadowSettings,
    value: string | number | boolean,
    selectManual = false,
  ) => {
    if (scope === "project") {
      onChange({ ...normalizeShadowProjectSettings(project), [key]: value });
      return;
    }
    onChange({
      ...(scene ? overrides : splitShadowOverrides(defaults).scalability),
      [key]: value,
      ...(selectManual ? { localLightMode: "manual" as const } : {}),
      ...(!scene ? { preset: "custom" as const } : {}),
    });
  };
  /** The project's fields go back to the engine's values, a device's to its quality level (and so do all of them once the last is back). */
  const reset = (key: ShadowFieldKey): SettingReset | undefined => {
    if (scene) return undefined;
    if (isShadowProjectField(key)) {
      return settingReset<string | number | boolean>(effective[key], DEFAULT_SHADOW_PROJECT_SETTINGS[key], (value) => patch(key, value));
    }
    const level = SHADOW_PROFILES[effective.profile];
    return settingReset<string | number | boolean>(effective[key], level[key], (value) => {
      const next = { ...splitShadowOverrides(defaults).scalability, [key]: value };
      const restored = Object.entries(level).every(([field, expected]) => next[field as keyof typeof next] === expected);
      onChange({ ...next, preset: restored ? effective.profile : "custom" });
    });
  };
  return (
    <FieldSet data-testid={`${scope}-shadow-settings`}>
      <FieldLegend className={hideTitle ? "sr-only" : undefined}>
        Shadows
      </FieldLegend>
      <FieldGroup className="gap-2">
        {fields.map(({ key, label, hint }) => {
          // Each owner's page shows its own fields; a Scene overrides both.
          if (scope === "device" && isShadowProjectField(key)) return null;
          if (scope === "project" && !isShadowProjectField(key)) return null;
          if (key !== "enabled" && !effective.enabled) return null;
          if (key === "maxLocalLights" && effective.localLightMode !== "manual")
            return null;
          const id = `${scope}-shadow-${key}`;
          const overridden = overrides !== undefined && Object.hasOwn(overrides, key);
          const choices = options[key];
          const limits =
            key in SHADOW_LIMITS
              ? SHADOW_LIMITS[key as keyof typeof SHADOW_LIMITS]
              : [0, 2048];
          // Live state stays visible: the inherited value behind a scene row (the project's or this device's), as its
          // control shows it, and the current Auto budget.
          const owner = isShadowProjectField(key) ? "Project" : "Device";
          const inheritedValue = defaults[key];
          const shown = choices ? choices[String(inheritedValue)] ?? String(inheritedValue)
            : typeof inheritedValue === "boolean" ? (inheritedValue ? "On" : "Off") : String(inheritedValue);
          const status = [
            scene ? `${overridden ? `Scene Override · ${owner}` : `${owner} Setting`}: ${shown}.` : "",
            key === "localLightMode" && effective.localLightMode === "auto"
              ? `Current Auto Budget: ${SHADOW_CAPACITY_PROFILES[effective.profile].autoLocalLights} local shadow lights.`
              : "",
          ].filter(Boolean).join(" ");
          const describedBy = [hint ? `${id}-description` : "", status ? `${id}-status` : ""].filter(Boolean).join(" ") || undefined;
          const fieldLabel = <FieldLabel htmlFor={id}>{label}</FieldLabel>;
          return (
            <SettingsField key={key} name={label} dependent={key === "maxLocalLights"} reset={reset(key)}>
              <div className="flex items-center justify-between gap-2">
                {hint ? <LabelHint hint={hint}>{fieldLabel}</LabelHint> : fieldLabel}
                {scene ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`${overridden ? "Reset" : "Override"} ${label}`}
                    onClick={() => {
                      if (!overridden) {
                        patch(key, effective[key]);
                        return;
                      }
                      const next = { ...overrides };
                      delete next[key];
                      onChange(next);
                    }}
                  >
                    {overridden ? `Reset to ${owner}` : "Override"}
                  </Button>
                ) : null}
              </div>
              {key === "enabled" || key === "autoBias" || key === "reflections" ? (
                <Switch
                  id={id}
                  aria-describedby={describedBy}
                  checked={effective[key]}
                  disabled={scene && !overridden}
                  onCheckedChange={(value) => patch(key, value)}
                />
              ) : choices ? (
                <Select
                  value={String(effective[key])}
                  disabled={scene && !overridden}
                  onValueChange={(value) => {
                    if (value)
                      patch(
                        key,
                        typeof effective[key] === "number"
                          ? Number(value)
                          : value,
                      );
                  }}
                >
                  <SelectTrigger id={id} aria-describedby={describedBy}>
                    <SelectValue>{choices[String(effective[key])]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {Object.entries(choices).map(([value, name]) => (
                        <SelectItem key={value} value={value}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              ) : (
                <NumberField
                  id={id}
                  aria-describedby={describedBy}
                  value={Number(effective[key])}
                  min={limits[0]}
                  max={limits[1]}
                  step={
                    key === "distance" ||
                    key === "cascades" ||
                    key === "maxLocalLights"
                      ? 1
                      : 0.0001
                  }
                  disabled={scene && !overridden}
                  onChange={(value) =>
                    patch(key, value, key === "maxLocalLights")
                  }
                />
              )}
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

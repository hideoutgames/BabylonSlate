import { useState } from "react";
import { normalizeFocusNavigationSettings, type FocusNavigationSettings } from "@haptic/core";
import { AssetPicker, AssetPickerControl, LabelHint, NumberField, assetRowIdentity, selectedPickerIdentity } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { FieldDescription, FieldGroup, FieldLabel } from "@haptic/ui/components/field";
import { Switch } from "@haptic/ui/components/switch";
import { settingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";
import { SettingsSection } from "./settings-section";

const DEFAULTS = normalizeFocusNavigationSettings(undefined);
const ENABLED_HINT = "Keyboard and gamepad focus for SceneLayer elements.";
const INPUTS = [
  { key: "navigationInputGuid", label: "Navigation Input", type: "InputAxis",
    hint: "2D Input Axis; None uses arrows, WASD, D-Pad and left stick. Positive Y moves up." },
  { key: "activateInputGuid", label: "Activate Input", type: "InputAction",
    hint: "Input Action; None uses Enter, Space and the bottom gamepad face button. Bindings can be rebound in game." },
] as const;
const REPEATS = [
  { key: "repeatDelay", id: "settings-focus-repeat-delay", label: "Repeat Delay", min: 0, step: 0.05 },
  { key: "repeatInterval", id: "settings-focus-repeat-interval", label: "Repeat Interval", min: 0.02, step: 0.01 },
] as const;

export function FocusNavigationFields({ value, onChange, assets }: {
  value: FocusNavigationSettings | undefined;
  onChange(value: FocusNavigationSettings): void;
  assets: Array<{ guid: string; name: string; type: string; path: string; valueType?: unknown }>;
}) {
  const settings = normalizeFocusNavigationSettings(value);
  const [picker, setPicker] = useState<"navigationInputGuid" | "activateInputGuid" | null>(null);
  const patch = (next: Partial<FocusNavigationSettings>) => onChange({ ...settings, ...next });
  const disabled = !settings.enabled;
  return <>
    <FieldGroup>
      <SettingsSection id="input" title="Input">
        <SettingsField name="Focus Navigation" orientation="horizontal"
          reset={settingReset(settings.enabled, DEFAULTS.enabled, (enabled) => patch({ enabled }))}>
          <LabelHint hint={ENABLED_HINT}><FieldLabel htmlFor="settings-focus-enabled">Focus Navigation</FieldLabel></LabelHint>
          <Switch id="settings-focus-enabled" aria-describedby="settings-focus-enabled-description" checked={settings.enabled}
            onCheckedChange={(checked) => patch({ enabled: checked === true })} data-testid="settings-focus-enabled" />
          <FieldDescription id="settings-focus-enabled-description" className="sr-only">{ENABLED_HINT}</FieldDescription>
        </SettingsField>
        {INPUTS.map(({ key, label, hint }) => {
          const id = `settings-focus-${key}`;
          const asset = assets.find((entry) => entry.guid === settings[key]);
          return <SettingsField key={key} name={label} dependent disabled={disabled}
            reset={settingReset(settings[key], DEFAULTS[key], (guid) => patch({ [key]: guid }))}>
            <LabelHint hint={hint}><FieldLabel htmlFor={id}>{label}</FieldLabel></LabelHint>
            <AssetPickerControl value={settings[key]}>
              <Button type="button" variant="outline" className="min-h-[var(--chrome-row,28px)] h-auto w-full justify-start"
                disabled={disabled} aria-describedby={`${id}-description`} onClick={() => setPicker(key)} data-testid={id} id={id}>
                {selectedPickerIdentity(assetRowIdentity(asset), settings[key] ? "Missing Asset" : "Built-In Controls")}
              </Button>
            </AssetPickerControl>
            <FieldDescription id={`${id}-description`} className="sr-only">{hint}</FieldDescription>
          </SettingsField>;
        })}
      </SettingsSection>
      <SettingsSection id="repeat" title="Repeat and Wrap">
        {REPEATS.map(({ key, id, label, min, step }) => (
          <SettingsField key={key} name={label} disabled={disabled}
            reset={settingReset(settings[key], DEFAULTS[key], (seconds) => patch({ [key]: seconds }))}>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <NumberField id={id} min={min} max={10} step={step} unit="s" disabled={disabled} className="min-h-[var(--chrome-row,28px)]"
              value={settings[key]} onChange={(seconds) => patch({ [key]: seconds })} data-testid={id} />
          </SettingsField>
        ))}
        <SettingsField name="Wrap Navigation" orientation="horizontal" disabled={disabled}
          reset={settingReset(settings.wrap, DEFAULTS.wrap, (wrap) => patch({ wrap }))}>
          <FieldLabel htmlFor="settings-focus-wrap">Wrap Navigation</FieldLabel>
          <Switch id="settings-focus-wrap" disabled={disabled} checked={settings.wrap}
            onCheckedChange={(checked) => patch({ wrap: checked === true })} data-testid="settings-focus-wrap" />
        </SettingsField>
      </SettingsSection>
    </FieldGroup>
    <AssetPicker open={picker !== null} onOpenChange={(open) => { if (!open) setPicker(null); }}
      title={picker === "navigationInputGuid" ? "Pick Navigation Input" : "Pick Activate Input"}
      allowedTypes={picker === "navigationInputGuid" ? ["InputAxis"] : ["InputAction"]} allowNone
      assets={assets.filter((asset) => picker === "navigationInputGuid" ? asset.type === "InputAxis" && asset.valueType === "2d" : asset.type === "InputAction")}
      onPick={(guid) => { if (picker) patch({ [picker]: guid }); setPicker(null); }} />
  </>;
}

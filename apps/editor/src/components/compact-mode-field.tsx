import { LabelHint } from "@haptic/editor-kit";
import { FieldLabel } from "@haptic/ui/components/field";
import { Switch } from "@haptic/ui/components/switch";
import type { SettingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";

/** The Compact Mode switch, shared by the Account dialog and Engine Settings. */
export function CompactModeField({
  id,
  checked,
  disabled,
  onCheckedChange,
  reset,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** Engine Settings only; the Account dialog has no Reset. */
  reset?: SettingReset;
}) {
  return (
    <SettingsField name="Compact Mode" orientation="horizontal" disabled={disabled} reset={reset}>
      <LabelHint hint="Small controls and rows for a mouse or trackpad; turn it off for larger touch targets. On by default except on iPhone, iPad and Android.">
        <FieldLabel htmlFor={id}>Compact Mode</FieldLabel>
      </LabelHint>
      <Switch
        id={id}
        data-testid={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
    </SettingsField>
  );
}

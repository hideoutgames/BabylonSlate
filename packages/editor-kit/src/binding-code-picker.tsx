import { useMemo } from "react";
import { bindingCodeLabel, bindingCodesForDevice, type InputDevice } from "@haptic/input";
import { useEditorReadOnly } from "./editor-read-only";
import { PickerIdentity } from "./picker-identity";
import { ValueButton } from "./value-button";
import { SearchDropdown } from "./search-dropdown";
import type { SearchDialogItem } from "./search-dialog";

export type BindingCodePickerProps = {
  device: InputDevice;
  code: string;
  size?: "sm" | "touch";
  onChange: (code: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  "data-testid"?: string;
};

function emptyPrompt(device: InputDevice): string {
  switch (device) {
    case "key":
      return "Choose Key…";
    case "gamepadAxis":
    case "mouseAxis":
      return "Choose Axis…";
    case "touch":
      return "Choose Control…";
    default:
      return "Choose Button…";
  }
}

function pickerTitle(device: InputDevice): string {
  switch (device) {
    case "key":
      return "Key";
    case "mouseButton":
      return "Mouse Button";
    case "gamepadButton":
      return "Gamepad Button";
    case "gamepadAxis":
      return "Gamepad Axis";
    case "mouseAxis":
      return "Mouse Axis";
    case "touch":
      return "Touch";
    default:
      return "Input";
  }
}

function catalogItems(device: InputDevice): SearchDialogItem[] {
  return bindingCodesForDevice(device).map((entry) => ({
    id: entry.code,
    label: entry.label,
    // A key's code tells keys of one label apart (Enter, NumpadEnter); any other device's is an index (`0:9`), found
    // by search but not shown.
    description: device === "key" && entry.code !== entry.label ? entry.code : undefined,
    ...(device === "key" ? {} : { keywords: entry.code }),
    group: entry.group,
  }));
}

/** Searchable catalog of bindable codes for one input device. */
export function BindingCodePicker({
  device,
  code,
  size = "touch",
  onChange,
  open,
  onOpenChange,
  "data-testid": testId = "binding-code-picker",
}: BindingCodePickerProps) {
  const readOnly = useEditorReadOnly();
  const items = useMemo(() => catalogItems(device), [device]);
  const label = code ? bindingCodeLabel(device, code) : emptyPrompt(device);

  return (
    <SearchDropdown
      modal
      open={open}
      onOpenChange={onOpenChange}
      title={pickerTitle(device)}
      items={items}
      onSelect={onChange}
      placeholder="Search"
      data-testid={`${testId}-menu`}
    >
      <ValueButton
        type="button"
        variant="outline"
        size={size}
        disabled={readOnly}
        className="justify-start"
        id={testId}
        data-testid={testId}
        aria-label={pickerTitle(device)}
      >
        <PickerIdentity label={label} />
      </ValueButton>
    </SearchDropdown>
  );
}

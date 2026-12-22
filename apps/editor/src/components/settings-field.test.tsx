import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FieldLabel } from "@haptic/ui/components/field";
import { Switch } from "@haptic/ui/components/switch";
import { settingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";

afterEach(cleanup);

function Shadows({ initial = true, disabled = false }: { initial?: boolean; disabled?: boolean }) {
  const [enabled, setEnabled] = useState(initial);
  return (
    <SettingsField name="Shadows" disabled={disabled} reset={settingReset(enabled, true, setEnabled)}>
      <FieldLabel htmlFor="shadows">Shadows</FieldLabel>
      <Switch id="shadows" checked={enabled} disabled={disabled} onCheckedChange={setEnabled} />
    </SettingsField>
  );
}

const control = () => screen.getByRole("switch", { name: "Shadows" });
const reset = () => screen.queryByRole("button", { name: "Reset Shadows" });

it("offers Reset only while the setting differs from its default", () => {
  render(<Shadows />);
  expect(reset()).toBeNull();
  fireEvent.click(control());
  expect(control().getAttribute("aria-checked")).toBe("false");
  fireEvent.click(reset()!, { detail: 1 });
  expect(control().getAttribute("aria-checked")).toBe("true");
  expect(reset()).toBeNull();
});

it("moves focus to the control after a key press, and leaves it after a tap", () => {
  render(<Shadows initial={false} />);
  reset()!.focus();
  fireEvent.click(reset()!, { detail: 0 });
  expect(document.activeElement).toBe(control());
  cleanup();
  render(<Shadows initial={false} />);
  fireEvent.click(reset()!, { detail: 1 });
  expect(document.activeElement).not.toBe(control());
});

it("has no Reset while the control is disabled", () => {
  render(<Shadows initial={false} disabled />);
  expect(reset()).toBeNull();
});

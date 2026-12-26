import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  normalizeEnvironmentLightingSettings,
  type EnvironmentLightingOverrides,
} from "@haptic/core";
import { PropertyGrid } from "@haptic/editor-kit";
import { EnvironmentLightingFields, environmentLightingOverrideRows } from "./environment-lighting-fields";

if (typeof window.PointerEvent === "undefined")
  window.PointerEvent = MouseEvent as unknown as typeof PointerEvent;
afterEach(cleanup);

function SceneFields({ intensity = 2 }: { intensity?: number }) {
  const [overrides, setOverrides] = useState<EnvironmentLightingOverrides>({
    intensity: 3,
    rotationYDegrees: 90,
    celStrength: 0.4,
  });
  return <PropertyGrid rows={environmentLightingOverrideRows({
    project: normalizeEnvironmentLightingSettings({ intensity }), overrides, cel: true, onChange: setOverrides,
  })} />;
}
const field = (label: string) => screen.queryByLabelText<HTMLInputElement>(label);

it("retains a scene's own values while its lighting is off and resets intensity to the project's live value", async () => {
  const view = render(<SceneFields />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Image-Based Lighting" }));
  await waitFor(() => expect(field("Environment Intensity")).toBeNull());
  expect(field("Environment Rotation")).toBeNull();
  expect(field("CEL Environment Strength")).toBeNull();
  view.rerender(<SceneFields intensity={5} />);
  fireEvent.click(screen.getByRole("button", { name: "Reset Image-Based Lighting" }));
  await waitFor(() => expect(field("Environment Intensity")?.value).toBe("3"));
  expect(field("Environment Rotation")?.value).toMatch(/^90/);
  expect(field("CEL Environment Strength")?.value).toBe("0.4");
  const intensity = screen.getByTestId("property-row-scene-environment-intensity");
  expect(intensity.hasAttribute("data-inherited")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Reset Environment Intensity" }));
  expect(intensity.hasAttribute("data-inherited")).toBe(true);
  expect(field("Environment Intensity")).toMatchObject({ value: "5", disabled: false });
  view.rerender(<SceneFields intensity={6} />);
  expect(field("Environment Intensity")?.value).toBe("6");
  expect(field("Environment Rotation")?.value).toMatch(/^90/);
});

it("resets a project's field to the value its kind of project starts with", () => {
  const onChange = vi.fn();
  const defaults = normalizeEnvironmentLightingSettings({ intensity: 0.8 });
  const view = render(<EnvironmentLightingFields project={defaults} defaults={defaults} onChange={onChange} />);
  expect(screen.queryByRole("button", { name: "Reset Environment Intensity" })).toBeNull();
  view.rerender(<EnvironmentLightingFields project={{ ...defaults, intensity: 1 }} defaults={defaults} onChange={onChange} />);
  fireEvent.click(screen.getByRole("button", { name: "Reset Environment Intensity" }));
  expect(onChange).toHaveBeenCalledWith(defaults);
});

it("keeps CEL contribution controls absent from PBR project settings", () => {
  render(<EnvironmentLightingFields defaults={normalizeEnvironmentLightingSettings(undefined)} onChange={() => undefined} />);
  expect(screen.queryByLabelText("CEL Environment Strength")).toBeNull();
  expect(screen.getByLabelText("Environment Intensity")).toHaveProperty(
    "value",
    "1",
  );
});

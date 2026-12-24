import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  normalizeCelShadingSettings,
  type CelShadingOverrides,
  type CelShadingSettings,
} from "@haptic/core";
import { PropertyGrid } from "@haptic/editor-kit";
import { CelShadingFields, celShadingOverrideRows } from "./cel-shading-fields";

// Base UI dispatches PointerEvent when activating its native switch input.
if (typeof window.PointerEvent === "undefined") {
  window.PointerEvent = MouseEvent as unknown as typeof PointerEvent;
}

afterEach(cleanup);

function SceneFields(project: Partial<CelShadingSettings>) {
  const [overrides, setOverrides] = useState<CelShadingOverrides>({});
  return <PropertyGrid rows={celShadingOverrideRows({
    project: normalizeCelShadingSettings({ shadowBands: 3, lightMixing: "strongest", outlineWidth: 1, outlineColor: [0.03, 0.03, 0.03], outlineFadeStart: 5_000, ...project }),
    overrides,
    onChange: setOverrides,
  })} />;
}
const row = (key: keyof CelShadingSettings) => screen.getByTestId(`property-row-scene-cel-${key}`);
/** The row follows the project: its field is greyed and it offers no Reset. */
const follows = (key: keyof CelShadingSettings) => {
  const reset = within(row(key)).getByRole<HTMLButtonElement>("button", { name: /^Reset / });
  expect(reset.disabled).toBe(row(key).hasAttribute("data-inherited"));
  return reset.disabled;
};
const reset = (key: keyof CelShadingSettings) => fireEvent.click(within(row(key)).getByRole("button", { name: /^Reset / }));
const box = (name: string) => screen.getByRole("checkbox", { name });
const checked = (name: string) => box(name).getAttribute("aria-checked");
const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.blur(screen.getByLabelText(label));
};
const shown = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value;

it("disables specular independently without losing highlight settings and resets to project", () => {
  render(<SceneFields />);
  expect(checked("Specular")).toBe("true");
  expect(follows("specularEnabled")).toBe(true);
  fireEvent.click(box("Specular"));
  expect(checked("Specular")).toBe("false");
  expect(follows("specularEnabled")).toBe(false);
  expect(shown("Specular Strength")).toBe("0.2");
  reset("specularEnabled");
  expect(checked("Specular")).toBe("true");
  expect(follows("specularEnabled")).toBe(true);
});

it("overrides distance fade fields independently and retains distances while disabled", () => {
  const view = render(<SceneFields />);
  expect(checked("Outline Distance Fade")).toBe("false");
  type("Outline Fade Start", "20");
  fireEvent.click(box("Outline Distance Fade"));
  expect(checked("Outline Distance Fade")).toBe("true");
  fireEvent.click(box("Outline Distance Fade"));
  view.rerender(<SceneFields outlineFadeStart={30} />);
  expect(shown("Outline Fade Start")).toBe("20");
  expect(follows("outlineFadeEnd")).toBe(true);
  reset("outlineFadeStart");
  expect(shown("Outline Fade Start")).toBe("30");
  expect(checked("Outline Distance Fade")).toBe("false");
});

it("edits outline color and width independently, preserves appearance while disabled, and resets to live project values", () => {
  const view = render(<SceneFields />);
  expect(checked("Outlines")).toBe("true");
  type("Outline Color Hex", "#804020");
  type("Outline Width", "2.375");
  fireEvent.click(box("Outlines"));
  expect(checked("Outlines")).toBe("false");
  expect(shown("Outline Color Hex")).toBe("#804020");
  view.rerender(<SceneFields outlineWidth={4} outlineColor={[0, 1, 0]} />);
  expect(follows("outlineWidth")).toBe(false);
  expect(Number(shown("Outline Width"))).toBeCloseTo(2.375, 1);
  reset("outlineWidth");
  reset("outlineColor");
  expect(shown("Outline Width")).toBe("4");
  expect(shown("Outline Color Hex")).toBe("#00ff00");
  expect(checked("Outlines")).toBe("false");
  reset("outlinesEnabled");
  expect(checked("Outlines")).toBe("true");
});

it("shows live project values until a field is overridden, and reset restores inheritance", () => {
  const view = render(<SceneFields />);
  expect(screen.queryByLabelText("Light Falloff")).toBeNull();
  expect(shown("Shadow Bands")).toBe("3");
  expect(follows("shadowBands")).toBe(true);
  type("Shadow Bands", "6");
  expect(shown("Shadow Bands")).toBe("6");
  expect(follows("shadowBands")).toBe(false);
  expect(view.container.textContent).not.toMatch(/overrid|inherit|setting/i);
  expect(follows("shadowStrength")).toBe(true);
  view.rerender(<SceneFields shadowBands={4} />);
  expect(shown("Shadow Bands")).toBe("6");
  reset("shadowBands");
  expect(follows("shadowBands")).toBe(true);
  expect(shown("Shadow Bands")).toBe("4");
  view.rerender(<SceneFields shadowBands={5} />);
  expect(shown("Shadow Bands")).toBe("5");
});

it("has no CEL-only Real-Time Reflections switch", () => {
  render(<CelShadingFields project={normalizeCelShadingSettings({})} onChange={() => {}} />);
  // Post-Processing's Real-Time Reflections is the one setting for PBR and CEL.
  expect(screen.queryByRole("switch", { name: "Real-Time Reflections" })).toBeNull();
});

it("overrides light mixing independently and resets to the current project choice", () => {
  const view = render(<SceneFields />);
  const mixing = () => screen.getByRole("combobox", { name: "Light Mixing" });
  expect(mixing().textContent).toContain("Strongest Light");
  fireEvent.click(mixing());
  const blend = screen.getByRole("option", { name: "Blend" });
  fireEvent.pointerDown(blend);
  fireEvent.click(blend);
  expect(mixing().textContent).toContain("Blend");
  view.rerender(<SceneFields lightMixing="additive" />);
  expect(mixing().textContent).toContain("Blend");
  reset("lightMixing");
  expect(mixing().textContent).toContain("Additive");
  expect(follows("shadowBands")).toBe(true);
});

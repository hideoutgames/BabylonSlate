import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { normalizeWaterProjectSettings, type WaterOverrides, type WaterProjectSettings } from "@haptic/core";
import { PropertyGrid } from "@haptic/editor-kit";
import { WaterFields, waterOverrideRows } from "./water-fields";

// Base UI dispatches PointerEvent when activating its native switch input.
if (typeof window.PointerEvent === "undefined") {
  window.PointerEvent = MouseEvent as unknown as typeof PointerEvent;
}

afterEach(cleanup);

function choose(name: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name }));
  const item = screen.getByRole("option", { name: new RegExp(`^${option}`) });
  fireEvent.pointerDown(item, { pointerType: "mouse" });
  fireEvent.click(item);
}

let project: WaterProjectSettings;
function ProjectFields() {
  const [value, setValue] = useState(() => normalizeWaterProjectSettings(undefined));
  project = value;
  return <WaterFields project={value} onChange={setValue} />;
}

it("chooses the project's Water Style and whether it sets the waves", () => {
  render(<ProjectFields />);
  expect(screen.getByRole("combobox", { name: "Water Style" }).textContent).toContain("Bright Day");
  choose("Water Style", "Storm");
  fireEvent.click(screen.getByTestId("setting-water-style-waves"));
  expect(project).toMatchObject({ style: "storm", styleWaves: false });
  fireEvent.click(screen.getByRole("button", { name: "Reset Water Style" }));
  expect(project).toMatchObject({ style: "brightDay", styleWaves: false });
});

it("keeps a scene's Water Style apart from the project's, and gives it back on Reset", () => {
  let value: WaterOverrides = {};
  const defaults = normalizeWaterProjectSettings({ style: "tropical" });
  function Host() {
    const [overrides, setOverrides] = useState(value);
    return <PropertyGrid rows={waterOverrideRows({ project: defaults, overrides, onChange: (next) => { value = next; setOverrides(next); } })} />;
  }
  render(<Host />);
  expect(screen.getByRole("combobox", { name: "Water Style" }).textContent).toContain("Tropical");
  choose("Water Style", "Storm");
  // Only what the scene sets: the project's waves still follow.
  expect(value).toEqual({ style: "storm" });
  fireEvent.click(screen.getByRole("button", { name: "Reset Water Style" }));
  expect(value).toEqual({});
});

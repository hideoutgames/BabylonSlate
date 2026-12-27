import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { normalizePixelArtSettings, type PixelArtOverrides, type PixelArtSettings } from "@haptic/core";
import { PropertyGrid } from "@haptic/editor-kit";
import { PixelArtFields, pixelArtOverrideRows } from "./pixel-art-fields";

// Base UI dispatches PointerEvent when activating its native switch input.
if (typeof window.PointerEvent === "undefined") {
  window.PointerEvent = MouseEvent as unknown as typeof PointerEvent;
}

afterEach(cleanup);

function SceneFields(project: Partial<PixelArtSettings>) {
  const [overrides, setOverrides] = useState<PixelArtOverrides>({});
  return <PropertyGrid rows={pixelArtOverrideRows({ project: normalizePixelArtSettings(project), overrides, onChange: setOverrides })} />;
}
const row = (key: keyof PixelArtSettings) => screen.getByTestId(`property-row-scene-pixel-art-${key}`);
/** The row follows the project: its field is greyed and it offers no Reset. */
const follows = (key: keyof PixelArtSettings) => {
  const reset = within(row(key)).getByRole<HTMLButtonElement>("button", { name: /^Reset / });
  expect(reset.disabled).toBe(row(key).hasAttribute("data-inherited"));
  return reset.disabled;
};
const reset = (key: keyof PixelArtSettings) => fireEvent.click(within(row(key)).getByRole("button", { name: /^Reset / }));
const box = (name: string) => screen.getByRole("checkbox", { name });
const checked = (name: string) => box(name).getAttribute("aria-checked");
const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.blur(screen.getByLabelText(label));
};
const shown = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value;
/** Whether a control takes no input: a row that has no effect with the settings beside it. */
const idle = (control: HTMLElement) => control.hasAttribute("disabled") || control.hasAttribute("data-disabled") || control.getAttribute("aria-disabled") === "true";

it("lets a Scene draw Pixel Art where the project does not, field by field, and Reset follows the project again", () => {
  const view = render(<SceneFields />);
  expect(checked("Pixel Art")).toBe("false");
  expect(follows("enabled")).toBe(true);
  fireEvent.click(box("Pixel Art"));
  expect(checked("Pixel Art")).toBe("true");
  expect(follows("enabled")).toBe(false);
  // The picture's height still follows the project, also when the project changes it.
  expect(shown("Picture Height")).toBe("240");
  expect(follows("height")).toBe(true);
  view.rerender(<SceneFields height={180} />);
  expect(shown("Picture Height")).toBe("180");
  type("Picture Height", "120");
  expect(follows("height")).toBe(false);
  view.rerender(<SceneFields height={200} />);
  expect(shown("Picture Height")).toBe("120");
  reset("height");
  expect(shown("Picture Height")).toBe("200");
  reset("enabled");
  expect(checked("Pixel Art")).toBe("false");
});

it("keeps an outline's width in whole game pixels within its range, and its color and tint while outlines are off", () => {
  render(<SceneFields enabled outlinesEnabled />);
  expect(checked("Outlines")).toBe("true");
  type("Outline Width", "9");
  expect(shown("Outline Width")).toBe("4");
  type("Outline Color Hex", "#804020");
  type("Outline Surface Tint", "0.5");
  fireEvent.click(box("Outlines"));
  expect(checked("Outlines")).toBe("false");
  expect([shown("Outline Width"), shown("Outline Color Hex"), shown("Outline Surface Tint")]).toEqual(["4", "#804020", "0.5"]);
});

it("chooses what the pixels stay with, in the project and over it in a Scene, while Pixel Art draws", async () => {
  const changes: PixelArtSettings[] = [];
  const project = render(<PixelArtFields project={normalizePixelArtSettings({ enabled: true })} onChange={(next) => changes.push(next)} />);
  expect(screen.getByRole("combobox", { name: "Pixel Style" }).textContent).toContain("Fixed to Screen");
  fireEvent.click(screen.getByRole("combobox", { name: "Pixel Style" }));
  const option = await screen.findByRole("option", { name: "Fixed to World" });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
  expect(changes.at(-1)).toMatchObject({ enabled: true, style: "world", height: 240 });
  project.unmount();
  const scene = render(<SceneFields style="world" />);
  expect(idle(within(row("style")).getByRole("combobox"))).toBe(true);
  scene.rerender(<SceneFields enabled style="world" />);
  expect(within(row("style")).getByRole("combobox").textContent).toContain("Fixed to World");
  expect(follows("style")).toBe(true);
});

it("takes no input in a Scene's rows that have no effect: without Pixel Art, without Outlines, without the fade", () => {
  const view = render(<SceneFields />);
  // The Scene can still turn the mode on; nothing under it does anything until it does.
  expect(idle(box("Pixel Art"))).toBe(false);
  for (const label of ["Picture Height", "Outline Width", "Outline Fade Start"]) expect(idle(screen.getByLabelText(label)), label).toBe(true);
  expect(idle(box("Outlines"))).toBe(true);
  view.rerender(<SceneFields enabled />);
  expect(idle(screen.getByLabelText("Picture Height"))).toBe(false);
  expect(idle(box("Outlines"))).toBe(false);
  for (const label of ["Outline Width", "Outline Surface Tint", "Outline Fade Start"]) expect(idle(screen.getByLabelText(label)), label).toBe(true);
  expect(idle(box("Outline Distance Fade"))).toBe(true);
  view.rerender(<SceneFields enabled outlinesEnabled />);
  expect(idle(screen.getByLabelText("Outline Width"))).toBe(false);
  expect(idle(box("Outline Distance Fade"))).toBe(false);
  for (const label of ["Outline Fade Start", "Outline Fade End"]) expect(idle(screen.getByLabelText(label)), label).toBe(true);
  view.rerender(<SceneFields enabled outlinesEnabled outlineDistanceFadeEnabled />);
  for (const label of ["Outline Fade Start", "Outline Fade End"]) expect(idle(screen.getByLabelText(label)), label).toBe(false);
});

it("edits the project's Pixel Art in Project Settings, one field at a time", () => {
  const changes: PixelArtSettings[] = [];
  function Project() {
    const [project, setProject] = useState(normalizePixelArtSettings(undefined));
    return <PixelArtFields project={project} onChange={(next) => { changes.push(next); setProject(next); }} />;
  }
  render(<Project />);
  // Off, the rows under it take no input.
  expect(idle(screen.getByRole("switch", { name: "Outlines" }))).toBe(true);
  expect(idle(screen.getByLabelText("Picture Height"))).toBe(true);
  fireEvent.click(screen.getByRole("switch", { name: "Pixel Art" }));
  expect(changes.at(-1)).toMatchObject({ enabled: true, height: 240, outlinesEnabled: false });
  expect(idle(screen.getByLabelText("Picture Height"))).toBe(false);
  expect(idle(screen.getByLabelText("Outline Width"))).toBe(true);
  fireEvent.click(screen.getByRole("switch", { name: "Outlines" }));
  expect(idle(screen.getByLabelText("Outline Width"))).toBe(false);
  expect(idle(screen.getByLabelText("Outline Fade Start"))).toBe(true);
  type("Picture Height", "180");
  expect(changes.at(-1)).toMatchObject({ enabled: true, height: 180, outlinesEnabled: true, outlineWidth: 1 });
  // A changed row offers Reset while it has an effect. Off, the whole row is disabled: its label dims with its
  // control, and it offers no Reset that would change a value nothing draws with.
  const heightRow = screen.getByLabelText("Picture Height").closest(".settings-field")!;
  const resets = () => heightRow.querySelectorAll("[data-settings-reset]");
  expect(heightRow.hasAttribute("data-disabled")).toBe(false);
  expect(resets()).toHaveLength(1);
  fireEvent.click(screen.getByRole("switch", { name: "Pixel Art" }));
  expect(heightRow.hasAttribute("data-disabled")).toBe(true);
  expect(resets()).toHaveLength(0);
  expect(shown("Picture Height")).toBe("180");
  // On again, Reset is back and gives the default.
  fireEvent.click(screen.getByRole("switch", { name: "Pixel Art" }));
  expect(heightRow.hasAttribute("data-disabled")).toBe(false);
  fireEvent.click(resets()[0]!);
  expect(changes.at(-1)).toMatchObject({ enabled: true, height: 240 });
  // Every row explains itself in its label's tooltip, never under the row.
  expect(screen.getByTestId("project-pixel-art-settings").querySelectorAll("p:not(.sr-only)")).toHaveLength(0);
});

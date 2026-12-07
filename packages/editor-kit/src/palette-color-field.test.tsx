import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ColorPalette } from "@haptic/core";
import { ColorPaletteProvider } from "./color-palette-context";
import { PaletteColorField } from "./palette-color-field";
import { PropertyGrid } from "./property-grid";
import { dispatchPointerEvent } from "./test-support/pointer-events";

afterEach(cleanup);

function clickOption(option: HTMLElement) {
  // Base UI ignores unhighlighted mouse clicks that did not start on the item.
  act(() => {
    dispatchPointerEvent(option, "pointerdown", { pointerType: "mouse" });
    dispatchPointerEvent(option, "pointerup", { pointerType: "mouse" });
  });
  fireEvent.click(option, { detail: 1 });
}

const palettes: ColorPalette[] = [
  { id: "brand", name: "Brand", swatches: [
    { id: "brand-primary", name: "Primary", color: [1, 0, 0, 1] },
    { id: "brand-accent", name: "Accent", color: [0, 1, 0, 1] },
  ] },
  { id: "ui", name: "UI", swatches: [
    { id: "ui-primary", name: "primary", color: [0, 0, 1, 1] },
    { id: "ui-danger", name: "Danger", color: [1, 1, 0, 1] },
  ] },
  { id: "empty", name: "Empty", swatches: [] },
];

const color = (testId = "palette-color-field") => screen.getByTestId(`${testId}-color`);

describe("PaletteColorField", () => {
  it("lists only the picked palette's colors and reports the picked swatch by reference", async () => {
    const onChange = vi.fn();
    render(<PaletteColorField palettes={palettes} value={{ paletteId: "brand", swatchId: "brand-primary" }} onChange={onChange} />);
    expect(color().textContent).toContain("Primary");
    fireEvent.click(color());
    expect(await screen.findByTestId("search-item-brand-accent")).toBeTruthy();
    expect(screen.queryByTestId("search-item-ui-danger")).toBeNull();
    fireEvent.change(screen.getByTestId("palette-color-field-swatches-query"), { target: { value: "acc" } });
    expect(screen.queryByTestId("search-item-brand-primary")).toBeNull();
    screen.getByTestId("search-item-brand-accent").click();
    expect(onChange).toHaveBeenCalledWith({ paletteId: "brand", swatchId: "brand-accent" });
  });

  it("keeps a color of the same name, without case, when the palette changes, and clears the color otherwise", async () => {
    const onChange = vi.fn();
    const { rerender } = render(<PaletteColorField palettes={palettes} value={{ paletteId: "brand", swatchId: "brand-primary" }} onChange={onChange} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Palette Color Palette" }));
    clickOption(await screen.findByRole("option", { name: "UI" }));
    expect(onChange).toHaveBeenLastCalledWith({ paletteId: "ui", swatchId: "ui-primary" });

    rerender(<PaletteColorField palettes={palettes} value={{ paletteId: "brand", swatchId: "brand-accent" }} onChange={onChange} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Palette Color Palette" }));
    clickOption(await screen.findByRole("option", { name: "UI" }));
    expect(onChange).toHaveBeenLastCalledWith({ paletteId: "ui", swatchId: "" });
  });

  it("asks for a palette first, then a color", () => {
    render(<PaletteColorField palettes={palettes} value={{ paletteId: "", swatchId: "" }} onChange={() => {}} />);
    expect(screen.getByRole("combobox", { name: "Palette Color Palette" }).textContent).toContain("Select Palette");
    expect(color().hasAttribute("disabled")).toBe(true);
  });

  it("flags a color or palette that was deleted as Missing Color with the warning treatment", () => {
    const { rerender } = render(<PaletteColorField palettes={palettes} value={{ paletteId: "brand", swatchId: "deleted" }} onChange={() => {}} />);
    expect(color().textContent).toContain("Missing Color");
    expect(color().className).toContain("text-(--warning)");
    expect(screen.getByTestId("palette-color-field").getAttribute("data-state")).toBe("missing");
    rerender(<PaletteColorField palettes={palettes} value={{ paletteId: "deleted", swatchId: "brand-primary" }} onChange={() => {}} />);
    expect(color().textContent).toContain("Missing Color");
    expect(screen.getByRole("combobox", { name: "Palette Color Palette" }).textContent).toContain("Missing Palette");
  });

  it("says there are no palettes instead of offering controls when the project has none", () => {
    render(<PaletteColorField palettes={[]} value={{ paletteId: "brand", swatchId: "brand-primary" }} onChange={() => {}} />);
    expect(screen.getByTestId("palette-color-field").textContent).toBe("No Palettes In Project Settings");
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("reads the project's palettes from the Color Palette context, and shows Mixed Values for a mixed selection", () => {
    render(<ColorPaletteProvider value={{ palettes, activePaletteId: "brand", setActivePaletteId: () => {} }}>
      <PropertyGrid rows={[{
        id: "tint", label: "Tint", kind: "palette-color", mixed: true,
        value: { paletteId: "ui", swatchId: "ui-danger" }, onChange: () => {},
      }]} />
    </ColorPaletteProvider>);
    expect(color("property-tint").textContent).toContain("Mixed Values");
    expect(screen.getByRole("combobox", { name: "Tint Palette" }).textContent).toContain("Mixed Values");
  });
});

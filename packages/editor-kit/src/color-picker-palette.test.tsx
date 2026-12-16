import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ColorPalette } from "@haptic/core";
import { ColorPaletteProvider, type ColorPaletteActions, type ColorPaletteContextValue } from "./color-palette-context";
import { ColorPicker, type ColorPickerProps } from "./color-picker";
import { dispatchPointerEvent } from "./test-support/pointer-events";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const WARM: ColorPalette = {
  id: "warm",
  name: "Warm",
  swatches: [
    { id: "red", name: "Red", color: [1, 0, 0, 1] },
    { id: "glow", name: "Glow", color: [1, 0.5, 0, 0.5] },
  ],
};
const COOL: ColorPalette = { id: "cool", name: "Cool", swatches: [{ id: "blue", name: "Blue", color: [0, 0, 1, 1] }] };

function fakeActions(): ColorPaletteActions {
  return {
    createPalette: vi.fn(() => "created"),
    renamePalette: vi.fn(),
    deletePalette: vi.fn(),
    duplicatePalette: vi.fn(() => "duplicated"),
    addSwatch: vi.fn(() => "swatch"),
    updateSwatch: vi.fn(),
    duplicateSwatch: vi.fn(() => "swatch-copy"),
    removeSwatch: vi.fn(),
    moveSwatch: vi.fn(),
    addPalette: vi.fn(() => "added"),
    exportPalette: vi.fn(async () => {}),
    loadPalette: vi.fn(async () => null),
  };
}

function renderPicker(
  context: Partial<ColorPaletteContextValue> | null,
  props: Partial<ColorPickerProps> = {},
) {
  const onChange = vi.fn();
  const value: ColorPaletteContextValue | null = context
    ? { palettes: [WARM, COOL], activePaletteId: "warm", setActivePaletteId: vi.fn(), ...context }
    : null;
  function Controlled() {
    const [color, setColor] = useState<ColorPickerProps["value"]>(props.value ?? [0, 1, 0, 0.25]);
    return (
      <ColorPaletteProvider value={value}>
        <ColorPicker {...props} value={color} onChange={(next) => { setColor(next); onChange(next); }} data-testid="tint" />
      </ColorPaletteProvider>
    );
  }
  render(<Controlled />);
  fireEvent.click(screen.getByTestId("tint"));
  return { onChange, context: value };
}

const hex = () => (screen.getByTestId("tint-dialog-hex") as HTMLInputElement).value;

describe("ColorPicker palette section", () => {
  it("is absent without a project's palettes", () => {
    renderPicker(null);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Palette" })).toBeNull();
  });

  it("picks a swatch into the draft without closing, marks it selected and commits it on Done", () => {
    const { onChange } = renderPicker({ actions: fakeActions() });
    const glow = screen.getByRole("button", { name: "Glow #FF800080" });
    expect(glow.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(glow);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(hex()).toBe("#ff8000");
    expect((screen.getByTestId("tint-dialog-alpha") as HTMLInputElement).value).toBe("0.5");
    expect(screen.getByRole("button", { name: "Glow #FF800080" }).getAttribute("aria-pressed")).toBe("true");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange.mock.calls).toEqual([[[1, 0.5, 0, 0.5]]]);
  });

  it("keeps the draft's own alpha when the picker edits no alpha", () => {
    const { onChange } = renderPicker({ actions: fakeActions() }, { withAlpha: false });
    fireEvent.click(screen.getByRole("button", { name: "Glow #FF800080" }));
    // Without alpha, a swatch is selected by its RGB alone.
    expect(screen.getByRole("button", { name: "Glow #FF800080" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange.mock.calls).toEqual([[[1, 0.5, 0, 0.25]]]);
  });

  it("switches the shared active palette from its list", async () => {
    const setActivePaletteId = vi.fn();
    renderPicker({ setActivePaletteId, actions: fakeActions() });
    fireEvent.click(screen.getByTestId("tint-palette-select"));
    const option = await screen.findByRole("option", { name: "Cool" });
    act(() => {
      dispatchPointerEvent(option, "pointerdown", { pointerType: "mouse" });
      dispatchPointerEvent(option, "pointerup", { pointerType: "mouse" });
    });
    fireEvent.click(option, { detail: 1 });
    expect(setActivePaletteId).toHaveBeenCalledWith("cool");
    // Choosing a palette is part of the picker, not a press outside it.
    expect(screen.getByTestId("tint-dialog")).toBeTruthy();
  });

  it("adds the draft color to the active palette, creating a palette first when there is none", () => {
    const actions = fakeActions();
    renderPicker({ palettes: [], activePaletteId: null, actions });
    expect(screen.getByTestId("tint-palette-empty").textContent).toBe("No palettes yet. Add Color creates one.");
    fireEvent.click(screen.getByRole("button", { name: "Add Color" }));
    expect(actions.createPalette).toHaveBeenCalledWith("Palette");
    expect(actions.addSwatch).toHaveBeenCalledWith("created", [0, 1, 0, 0.25]);
    cleanup();

    const more = fakeActions();
    renderPicker({ actions: more }, { withAlpha: false });
    fireEvent.click(screen.getByRole("button", { name: "Add Color" }));
    expect(more.createPalette).not.toHaveBeenCalled();
    // An RGB field's palette color is opaque.
    expect(more.addSwatch).toHaveBeenCalledWith("warm", [0, 1, 0, 1]);
  });

  it("renames, updates, duplicates and removes a swatch from its context menu", () => {
    const actions = fakeActions();
    renderPicker({ actions });
    const red = () => screen.getByRole("button", { name: "Red #FF0000" });

    fireEvent.contextMenu(red());
    fireEvent.click(screen.getByTestId("tint-palette-swatch-update"));
    expect(actions.updateSwatch).toHaveBeenCalledWith("warm", "red", { color: [0, 1, 0, 0.25] });

    fireEvent.contextMenu(red());
    fireEvent.click(screen.getByTestId("tint-palette-swatch-duplicate"));
    expect(actions.duplicateSwatch).toHaveBeenCalledWith("warm", "red");

    fireEvent.contextMenu(red());
    fireEvent.click(screen.getByTestId("tint-palette-swatch-remove"));
    expect(actions.removeSwatch).toHaveBeenCalledWith("warm", "red");

    fireEvent.contextMenu(red());
    fireEvent.click(screen.getByTestId("tint-palette-swatch-rename"));
    const prompt = screen.getByTestId("tint-palette-name-dialog");
    const input = within(prompt).getByLabelText("Name") as HTMLInputElement;
    expect(input.value).toBe("Red");
    fireEvent.change(input, { target: { value: "Crimson" } });
    fireEvent.click(within(prompt).getByRole("button", { name: "Rename" }));
    expect(actions.updateSwatch).toHaveBeenCalledWith("warm", "red", { name: "Crimson" });
    // The prompt belonged to the picker, which stays open.
    expect(screen.getByTestId("tint-dialog")).toBeTruthy();
  });

  it("confirms deleting a palette that has colors and offers duplicate, file and settings actions", () => {
    const actions = fakeActions();
    const openProjectSettings = vi.fn();
    renderPicker({ actions, openProjectSettings });
    const menu = () => fireEvent.click(screen.getByRole("button", { name: "Palette Actions" }));

    menu();
    fireEvent.click(screen.getByTestId("tint-palette-delete"));
    expect(actions.deletePalette).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("delete-palette-confirm"));
    expect(actions.deletePalette).toHaveBeenCalledWith("warm");

    menu();
    fireEvent.click(screen.getByTestId("tint-palette-duplicate"));
    expect(actions.duplicatePalette).toHaveBeenCalledWith("warm");

    menu();
    fireEvent.click(screen.getByTestId("tint-palette-export"));
    expect(actions.exportPalette).toHaveBeenCalledWith("warm");
    menu();
    fireEvent.click(screen.getByTestId("tint-palette-load"));
    expect(actions.loadPalette).toHaveBeenCalledTimes(1);

    menu();
    fireEvent.click(screen.getByTestId("tint-palette-settings"));
    expect(openProjectSettings).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("tint-dialog")).toBeNull();
  });

  it("deletes an empty palette at once and names a new one uniquely", () => {
    const actions = fakeActions();
    renderPicker({ palettes: [{ id: "empty", name: "Palette", swatches: [] }], activePaletteId: "empty", actions });
    expect(screen.getByTestId("tint-palette-empty").textContent).toBe("This palette has no colors yet.");
    fireEvent.click(screen.getByRole("button", { name: "Palette Actions" }));
    fireEvent.click(screen.getByTestId("tint-palette-new"));
    const prompt = screen.getByTestId("tint-palette-name-dialog");
    expect((within(prompt).getByLabelText("Name") as HTMLInputElement).value).toBe("Palette 2");
    fireEvent.click(within(prompt).getByRole("button", { name: "Create" }));
    expect(actions.createPalette).toHaveBeenCalledWith("Palette 2");

    fireEvent.click(screen.getByRole("button", { name: "Palette Actions" }));
    fireEvent.click(screen.getByTestId("tint-palette-delete"));
    expect(screen.queryByTestId("delete-palette-dialog")).toBeNull();
    expect(actions.deletePalette).toHaveBeenCalledWith("empty");
  });

  it("shows read-only palettes without editing controls", () => {
    renderPicker({});
    expect(screen.getByRole("button", { name: "Red #FF0000" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add Color" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Palette Actions" })).toBeNull();
  });
});

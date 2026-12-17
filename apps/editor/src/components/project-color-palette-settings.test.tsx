import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createEmptyProject, normalizeProjectSettings, type ColorPalette, type ProjectDocument } from "@haptic/core";
import { ColorPaletteProvider, type ColorPaletteActions, type ColorPaletteContextValue } from "@haptic/editor-kit";
import { ProjectColorPaletteSettings } from "./project-color-palette-settings";

afterEach(() => cleanup());

const WARM: ColorPalette = {
  id: "warm",
  name: "Warm",
  swatches: [
    { id: "red", name: "Red", color: [1, 0, 0, 1] },
    { id: "orange", name: "Orange", color: [1, 0.5, 0, 1] },
  ],
};
const COOL: ColorPalette = { id: "cool", name: "Cool", swatches: [] };

/** The page over a live project document, written the way the Settings modal writes Project Settings. */
function renderPage(palettes: ColorPalette[], context?: (palettes: readonly ColorPalette[]) => ColorPaletteContextValue) {
  const writes: ColorPalette[][] = [];
  const latest: { palettes: readonly ColorPalette[] } = { palettes };
  function Host() {
    const [document, setDocument] = useState<ProjectDocument>(() => {
      const empty = createEmptyProject("Demo");
      return { ...empty, settings: normalizeProjectSettings({ ...empty.settings, colorPalettes: palettes }) };
    });
    latest.palettes = document.settings.colorPalettes;
    const page = (
      <ProjectColorPaletteSettings
        projectDocument={document}
        updateProjectSettings={(patch) => {
          writes.push(patch.colorPalettes!);
          setDocument((current) => ({ ...current, settings: normalizeProjectSettings({ ...current.settings, ...patch }) }));
        }}
      />
    );
    return context ? <ColorPaletteProvider value={context(document.settings.colorPalettes)}>{page}</ColorPaletteProvider> : page;
  }
  render(<Host />);
  return { writes, latest };
}

const names = (palettes: readonly ColorPalette[]) => palettes.map((palette) => palette.name);

describe("ProjectColorPaletteSettings", () => {
  it("adds a palette and selects it, and says a palette is needed before colors", () => {
    const { latest } = renderPage([]);
    expect(screen.getByTestId("settings-color-palette-none").textContent).toBe("Add a palette to give it colors.");
    fireEvent.click(screen.getByRole("button", { name: "Add Palette" }));
    expect(names(latest.palettes)).toEqual(["Palette"]);
    expect(screen.getByTestId("settings-color-palette-0").getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByLabelText("Palette Name") as HTMLInputElement).value).toBe("Palette");
  });

  it("renames, duplicates and reorders the selected palette", () => {
    const { latest, writes } = renderPage([WARM, COOL]);
    const name = screen.getByLabelText("Palette Name") as HTMLInputElement;
    fireEvent.change(name, { target: { value: "cool" } });
    expect(writes).toHaveLength(0);
    fireEvent.keyDown(name, { key: "Enter" });
    fireEvent.blur(name);
    // Names stay unique in the project.
    expect(names(latest.palettes)).toEqual(["cool 2", "Cool"]);

    fireEvent.click(screen.getByTestId("settings-color-palette-1"));
    expect((screen.getByLabelText("Palette Name") as HTMLInputElement).value).toBe("Cool");
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    expect(names(latest.palettes)).toEqual(["cool 2", "Cool", "Cool Copy"]);
    expect((screen.getByLabelText("Palette Name") as HTMLInputElement).value).toBe("Cool Copy");

    fireEvent.click(screen.getByTestId("settings-color-palettes-2-move-up"));
    expect(names(latest.palettes)).toEqual(["cool 2", "Cool Copy", "Cool"]);
  });

  it("asks before deleting a palette that has colors and deletes an empty one at once", () => {
    const { latest } = renderPage([WARM, COOL]);
    fireEvent.click(screen.getByTestId("settings-color-palettes-0-remove"));
    const dialog = screen.getByTestId("delete-palette-dialog");
    expect(dialog.textContent).toContain("Warm and its 2 colors leave the project.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(names(latest.palettes)).toEqual(["Warm", "Cool"]);

    fireEvent.click(screen.getByTestId("settings-color-palettes-1-remove"));
    expect(screen.queryByTestId("delete-palette-dialog")).toBeNull();
    expect(names(latest.palettes)).toEqual(["Warm"]);

    fireEvent.click(screen.getByTestId("settings-color-palettes-0-remove"));
    fireEvent.click(screen.getByTestId("delete-palette-confirm"));
    expect(latest.palettes).toEqual([]);
  });

  it("adds, renames, recolors, reorders and removes the selected palette's colors", () => {
    const { latest } = renderPage([WARM]);
    const swatches = () => latest.palettes[0]!.swatches;
    fireEvent.click(screen.getByRole("button", { name: "Add Color" }));
    // A new color starts from the last one, named by its hex.
    expect(swatches().map((swatch) => [swatch.name, swatch.color])).toEqual([
      ["Red", [1, 0, 0, 1]],
      ["Orange", [1, 0.5, 0, 1]],
      ["#FF8000", [1, 0.5, 0, 1]],
    ]);
    expect((screen.getByRole("textbox", { name: "#FF8000 Hex" }) as HTMLInputElement).value).toBe("#FF8000");

    const name = screen.getByTestId("settings-color-palette-colors-2-name");
    fireEvent.change(name, { target: { value: "Amber" } });
    fireEvent.blur(name);
    expect(swatches()[2]!.name).toBe("Amber");

    fireEvent.click(screen.getByTestId("settings-color-palette-colors-2-color"));
    fireEvent.change(screen.getByTestId("settings-color-palette-colors-2-color-dialog-hex"), { target: { value: "#ffbf00" } });
    fireEvent.change(screen.getByTestId("settings-color-palette-colors-2-color-dialog-alpha"), { target: { value: "0.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(swatches()[2]!.color).toEqual([1, 191 / 255, 0, 0.5]);
    expect((screen.getByRole("textbox", { name: "Amber Hex" }) as HTMLInputElement).value).toBe("#FFBF0080");

    fireEvent.click(screen.getByTestId("settings-color-palette-colors-2-move-up"));
    expect(swatches().map((swatch) => swatch.name)).toEqual(["Red", "Amber", "Orange"]);
    fireEvent.click(screen.getByTestId("settings-color-palette-colors-0-remove"));
    expect(swatches().map((swatch) => swatch.name)).toEqual(["Amber", "Orange"]);
  });

  it("recolors a color from a hex typed in its row and keeps its name", () => {
    const { latest, writes } = renderPage([WARM]);
    const hex = screen.getByRole("textbox", { name: "Orange Hex" }) as HTMLInputElement;
    expect(hex.value).toBe("#FF8000");
    fireEvent.change(hex, { target: { value: "00ff00" } });
    expect(writes).toHaveLength(0);
    fireEvent.keyDown(hex, { key: "Enter" });
    fireEvent.blur(hex);
    expect(writes).toHaveLength(1);
    expect(latest.palettes[0]!.swatches[1]).toEqual({ id: "orange", name: "Orange", color: [0, 1, 0, 1] });
    expect(hex.value).toBe("#00FF00");

    // A short hex applies on leaving the field; an 8-digit one also sets opacity.
    fireEvent.change(hex, { target: { value: "#00f" } });
    fireEvent.blur(hex);
    expect(latest.palettes[0]!.swatches[1]!.color).toEqual([0, 0, 1, 1]);
    fireEvent.change(hex, { target: { value: "#0000FF80" } });
    fireEvent.blur(hex);
    expect(latest.palettes[0]!.swatches[1]!.color).toEqual([0, 0, 1, 128 / 255]);
    expect(hex.value).toBe("#0000FF80");
  });

  it("keeps a translucent color's opacity when a 6-digit hex is typed in its row", () => {
    const { latest } = renderPage([{ id: "glass", name: "Glass", swatches: [{ id: "tint", name: "Tint", color: [1, 1, 1, 0.5] }] }]);
    const hex = screen.getByRole("textbox", { name: "Tint Hex" }) as HTMLInputElement;
    fireEvent.change(hex, { target: { value: "#000000" } });
    fireEvent.blur(hex);
    expect(latest.palettes[0]!.swatches[0]!.color).toEqual([0, 0, 0, 0.5]);
  });

  it("restores the hex and writes nothing for an invalid, unchanged or cancelled hex", () => {
    const { latest, writes } = renderPage([WARM]);
    const hex = screen.getByRole("textbox", { name: "Red Hex" }) as HTMLInputElement;
    fireEvent.change(hex, { target: { value: "#ff00" } });
    fireEvent.blur(hex);
    expect(hex.value).toBe("#FF0000");
    fireEvent.change(hex, { target: { value: "ff0000" } });
    fireEvent.keyDown(hex, { key: "Enter" });
    fireEvent.blur(hex);
    fireEvent.change(hex, { target: { value: "#00ff00" } });
    fireEvent.keyDown(hex, { key: "Escape" });
    expect(hex.value).toBe("#FF0000");
    expect(writes).toHaveLength(0);
    expect(latest.palettes[0]!.swatches[0]!.color).toEqual([1, 0, 0, 1]);
  });

  it("only renames a color from its name field, even when the name is a hex", () => {
    const { latest } = renderPage([WARM]);
    const name = screen.getByRole("textbox", { name: "Color 1 Name" });
    fireEvent.change(name, { target: { value: "#00FF00" } });
    fireEvent.blur(name);
    expect(latest.palettes[0]!.swatches[0]).toEqual({ id: "red", name: "#00FF00", color: [1, 0, 0, 1] });
    expect((screen.getByRole("textbox", { name: "#00FF00 Hex" }) as HTMLInputElement).value).toBe("#FF0000");
  });

  it("follows the pickers' active palette and offers Export and Load through the editor's palette actions", () => {
    const setActivePaletteId = vi.fn();
    const actions = { exportPalette: vi.fn(async () => {}), loadPalette: vi.fn(async () => null) } as unknown as ColorPaletteActions;
    renderPage([WARM, COOL], (palettes) => ({ palettes, activePaletteId: "cool", setActivePaletteId, actions }));
    expect(screen.getByTestId("settings-color-palette-1").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTestId("settings-color-palette-0"));
    expect(setActivePaletteId).toHaveBeenCalledWith("warm");
    fireEvent.click(screen.getByRole("button", { name: "Export Palette" }));
    expect(actions.exportPalette).toHaveBeenCalledWith("cool");
    fireEvent.click(screen.getByRole("button", { name: "Load Palette" }));
    expect(actions.loadPalette).toHaveBeenCalledTimes(1);
  });

  it("has no file actions without the editor's palette actions", () => {
    renderPage([WARM]);
    expect(screen.queryByRole("button", { name: "Export Palette" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Load Palette" })).toBeNull();
  });
});

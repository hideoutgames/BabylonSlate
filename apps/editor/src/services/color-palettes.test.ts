import { describe, expect, it } from "vitest";
import type { ColorPalette } from "@haptic/core";
import {
  addSwatch,
  appendPalette,
  colorPaletteFileName,
  createPalette,
  deletePalette,
  duplicatePalette,
  duplicateSwatch,
  movePalette,
  moveSwatch,
  readColorPaletteFile,
  removeSwatch,
  renamePalette,
  resolveActivePaletteId,
  updateSwatch,
} from "./color-palettes";

const warm: ColorPalette = {
  id: "warm",
  name: "Warm",
  swatches: [
    { id: "red", name: "Red", color: [1, 0, 0, 1] },
    { id: "orange", name: "Orange", color: [1, 0.5, 0, 1] },
    { id: "glow", name: "Glow", color: [1, 1, 0, 0.5] },
  ],
};
const cool: ColorPalette = { id: "cool", name: "Cool", swatches: [] };
const names = (palettes: readonly ColorPalette[]) => palettes.map((palette) => palette.name);

describe("palette edits", () => {
  it("creates, renames and duplicates palettes with unique names", () => {
    const created = createPalette([warm, cool], "warm");
    expect(names(created.palettes)).toEqual(["Warm", "Cool", "warm 2"]);
    expect(created.palettes[2]).toEqual({ id: created.id, name: "warm 2", swatches: [] });

    expect(names(renamePalette([warm, cool], "cool", "WARM"))).toEqual(["Warm", "WARM 2"]);
    // Renaming to its own name keeps it.
    expect(names(renamePalette([warm, cool], "warm", "Warm"))).toEqual(["Warm", "Cool"]);

    const copy = duplicatePalette([warm, cool], "warm")!;
    expect(names(copy.palettes)).toEqual(["Warm", "Warm Copy", "Cool"]);
    const duplicated = copy.palettes[1]!;
    expect(duplicated.id).toBe(copy.id);
    expect(duplicated.swatches.map((swatch) => [swatch.name, swatch.color])).toEqual(warm.swatches.map((swatch) => [swatch.name, swatch.color]));
    expect(duplicated.swatches.some((swatch) => warm.swatches.some((original) => original.id === swatch.id))).toBe(false);
    expect(duplicatePalette([warm], "gone")).toBeNull();
  });

  it("deletes and moves palettes by id", () => {
    expect(names(deletePalette([warm, cool], "warm"))).toEqual(["Cool"]);
    expect(names(movePalette([warm, cool], "warm", 1))).toEqual(["Cool", "Warm"]);
    expect(names(movePalette([warm, cool], "cool", -5))).toEqual(["Cool", "Warm"]);
    expect(names(movePalette([warm, cool], "gone", 0))).toEqual(["Warm", "Cool"]);
  });

  it("names a new swatch after its upper-case hex, unique in its palette, and adds nothing to a missing palette", () => {
    const first = addSwatch([warm, cool], "cool", [1, 0.5, 0, 1])!;
    expect(first.palettes[1]!.swatches).toEqual([{ id: first.id, name: "#FF8000", color: [1, 0.5, 0, 1] }]);
    const second = addSwatch(first.palettes, "cool", [1, 0.5, 0, 0.5])!;
    expect(second.palettes[1]!.swatches[1]!.name).toBe("#FF800080");
    const repeated = addSwatch(first.palettes, "cool", [1, 0.5, 0, 1])!;
    expect(repeated.palettes[1]!.swatches[1]!.name).toBe("#FF8000 2");
    expect(addSwatch([warm], "warm", [0, 0, 0, 1], " Ink ")!.palettes[0]!.swatches[3]!.name).toBe("Ink");
    expect(addSwatch([warm], "gone", [0, 0, 0, 1])).toBeNull();
  });

  it("duplicates a swatch right after it with a fresh id and a name unique in its palette", () => {
    const copy = duplicateSwatch([warm, cool], "warm", "red")!;
    const swatches = copy.palettes[0]!.swatches;
    expect(swatches.map((swatch) => swatch.name)).toEqual(["Red", "Red 2", "Orange", "Glow"]);
    expect(swatches[1]).toEqual({ id: copy.id, name: "Red 2", color: [1, 0, 0, 1] });
    expect(copy.id).not.toBe("red");
    swatches[1]!.color[0] = 0;
    expect(warm.swatches[0]!.color).toEqual([1, 0, 0, 1]);
    expect(copy.palettes[1]).toBe(cool);
    expect(duplicateSwatch([warm], "warm", "gone")).toBeNull();
    expect(duplicateSwatch([warm], "gone", "red")).toBeNull();
  });

  it("updates, removes and moves one swatch, leaving the rest", () => {
    const renamed = updateSwatch([warm], "warm", "red", { name: "orange" })[0]!;
    expect(renamed.swatches.map((swatch) => swatch.name)).toEqual(["orange 2", "Orange", "Glow"]);
    const recolored = updateSwatch([warm], "warm", "glow", { color: [0, 0, 0, 1] })[0]!;
    expect(recolored.swatches[2]).toEqual({ id: "glow", name: "Glow", color: [0, 0, 0, 1] });
    expect(removeSwatch([warm], "warm", "orange")[0]!.swatches.map((swatch) => swatch.id)).toEqual(["red", "glow"]);
    expect(moveSwatch([warm], "warm", "glow", 0)[0]!.swatches.map((swatch) => swatch.id)).toEqual(["glow", "red", "orange"]);
    expect(warm.swatches.map((swatch) => swatch.id)).toEqual(["red", "orange", "glow"]);
  });

  it("appends a loaded palette with fresh ids and a free name", () => {
    const loaded = appendPalette([warm], { name: "Warm", swatches: [{ name: "Red", color: [1, 0, 0, 1] }] });
    expect(names(loaded.palettes)).toEqual(["Warm", "Warm 2"]);
    expect(loaded.palettes[1]!.id).toBe(loaded.id);
  });
});

describe("palette files", () => {
  it("names the file after the palette, replacing characters file systems reject", () => {
    expect(colorPaletteFileName("Warm Tones")).toBe("Warm Tones.hpalette");
    expect(colorPaletteFileName("UI: Red/Blue?")).toBe("UI_ Red_Blue_.hpalette");
    expect(colorPaletteFileName("  ")).toBe("Palette.hpalette");
  });

  it("reads a picked file, naming an unnamed palette after the file, and passes the parser's error on", () => {
    const bytes = (data: unknown) => new TextEncoder().encode(JSON.stringify(data));
    expect(readColorPaletteFile({ name: "folder/Sunset.hpalette", bytes: bytes({ kind: "colorPalette", formatVersion: 1, name: "", swatches: [{ name: "Sky", color: "#00f" }] }) })).toEqual({
      ok: true,
      palette: { name: "Sunset", swatches: [{ name: "Sky", color: [0, 0, 1, 1] }] },
    });
    expect(readColorPaletteFile({ name: "theme.json", bytes: bytes({ kind: "theme" }) })).toEqual({ ok: false, error: "The file is not a Haptic palette." });
  });
});

describe("active palette", () => {
  it("shows the remembered palette while it exists, else the first", () => {
    expect(resolveActivePaletteId([warm, cool], "cool")).toBe("cool");
    expect(resolveActivePaletteId([warm, cool], "deleted")).toBe("warm");
    expect(resolveActivePaletteId([warm, cool], null)).toBe("warm");
    expect(resolveActivePaletteId([], "cool")).toBeNull();
  });
});

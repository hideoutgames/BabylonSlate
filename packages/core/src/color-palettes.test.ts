import { describe, expect, it } from "vitest";
import {
  createColorPalette,
  normalizeColorPalettes,
  normalizePaletteColorValue,
  paletteColorFromHex,
  paletteColorToHex,
  parseColorPaletteFile,
  resolvePaletteColor,
  serializeColorPaletteFile,
  uniquePaletteName,
  type ColorPalette,
} from "./color-palettes";
import { normalizeProjectSettings } from "./project";

const warm: ColorPalette = {
  id: "warm",
  name: "Warm",
  swatches: [
    { id: "red", name: "Red", color: [1, 0, 0, 1] },
    { id: "glow", name: "Glow", color: [1, 0.5, 0, 0.5] },
  ],
};

describe("uniquePaletteName", () => {
  it("keeps a free name and numbers a taken one, ignoring case and spaces", () => {
    expect(uniquePaletteName(" Warm ", ["Cool"])).toBe("Warm");
    expect(uniquePaletteName("warm", ["Warm", "WARM 2"])).toBe("warm 3");
    expect(uniquePaletteName("  ", ["Palette"])).toBe("Palette 2");
    expect(uniquePaletteName("", [], "Color")).toBe("Color");
  });
});

describe("normalizeColorPalettes", () => {
  it("keeps valid stored palettes exactly", () => {
    expect(normalizeColorPalettes([warm])).toEqual([warm]);
  });

  it("drops malformed entries, clamps channels, fills ids and makes names unique", () => {
    const palettes = normalizeColorPalettes([
      "not a palette",
      { id: "a", name: "Warm", swatches: [
        { id: "s", name: "Red", color: [2, -1, 0.5] },
        { id: "s", name: "Red", color: [0, 0, 1, 1] },
        { name: "Bad", color: [0, 0] },
        { name: "Text", color: "#ff0000" },
      ] },
      { id: "a", name: "warm" },
      { name: "" },
    ]);
    expect(palettes.map((palette) => palette.name)).toEqual(["Warm", "warm 2", "Palette"]);
    const [first, second, third] = palettes;
    expect(first!.id).toBe("a");
    expect(second!.id).not.toBe("a");
    expect(third!.id).toBeTruthy();
    expect(second!.swatches).toEqual([]);
    expect(first!.swatches.map((swatch) => [swatch.name, swatch.color])).toEqual([
      ["Red", [1, 0, 0.5, 1]],
      ["Red 2", [0, 0, 1, 1]],
    ]);
    expect(first!.swatches[0]!.id).toBe("s");
    expect(first!.swatches[1]!.id).not.toBe("s");
  });

  it("reads anything but an array as no palettes, and Project Settings default to none", () => {
    expect(normalizeColorPalettes({ id: "x" })).toEqual([]);
    expect(normalizeProjectSettings(undefined).colorPalettes).toEqual([]);
    expect(normalizeProjectSettings({ colorPalettes: [warm] }).colorPalettes).toEqual([warm]);
  });
});

describe("createColorPalette", () => {
  it("gives every swatch a fresh id and avoids existing palette names", () => {
    const created = createColorPalette(
      { name: "Warm", swatches: [{ name: "Red", color: [1, 0, 0, 1] }, { name: "red", color: [0.5, 0, 0, 1] }, { name: "", color: [0, 0, 0, 1] }] },
      [warm],
    );
    expect(created.name).toBe("Warm 2");
    expect(created.id).not.toBe(warm.id);
    expect(created.swatches.map((swatch) => swatch.name)).toEqual(["Red", "red 2", "Color"]);
    expect(new Set(created.swatches.map((swatch) => swatch.id)).size).toBe(3);
  });
});

describe("palette color values", () => {
  it("resolves a picked swatch and returns null for a dangling or empty one", () => {
    expect(resolvePaletteColor([warm], { paletteId: "warm", swatchId: "glow" })).toEqual([1, 0.5, 0, 0.5]);
    expect(resolvePaletteColor([warm], { paletteId: "warm", swatchId: "gone" })).toBeNull();
    expect(resolvePaletteColor([warm], normalizePaletteColorValue(null))).toBeNull();
  });
});

describe("hex colors", () => {
  it("writes #rrggbbaa and reads 3, 6 and 8 digits with or without #", () => {
    expect(paletteColorToHex([1, 0.5, 0, 0.25])).toBe("#ff800040");
    expect(paletteColorFromHex("#f80")).toEqual([1, 136 / 255, 0, 1]);
    expect(paletteColorFromHex("00ff00")).toEqual([0, 1, 0, 1]);
    expect(paletteColorFromHex(" #0000ff80 ")).toEqual([0, 0, 1, 128 / 255]);
    expect(paletteColorFromHex("#12345")).toBeUndefined();
    expect(paletteColorFromHex("red")).toBeUndefined();
  });
});

describe(".hpalette files", () => {
  it("round-trips names, order and 8-bit colors without ids", () => {
    const text = serializeColorPaletteFile(warm);
    expect(JSON.parse(text)).toEqual({
      kind: "colorPalette",
      formatVersion: 1,
      name: "Warm",
      swatches: [{ name: "Red", color: "#ff0000ff" }, { name: "Glow", color: "#ff800080" }],
    });
    expect(text).not.toContain("glow");
    expect(parseColorPaletteFile(text)).toEqual({
      ok: true,
      palette: { name: "Warm", swatches: [{ name: "Red", color: [1, 0, 0, 1] }, { name: "Glow", color: [1, 128 / 255, 0, 128 / 255] }] },
    });
  });

  it("explains each kind of unreadable file in a sentence", () => {
    const file = (data: object) => JSON.stringify({ kind: "colorPalette", formatVersion: 1, name: "P", swatches: [], ...data });
    expect(parseColorPaletteFile("{ nope")).toEqual({ ok: false, error: "The file is not a Haptic palette: it is not valid JSON." });
    expect(parseColorPaletteFile(JSON.stringify({ kind: "theme" }))).toEqual({ ok: false, error: "The file is not a Haptic palette." });
    expect(parseColorPaletteFile(file({ formatVersion: 2 }))).toEqual({ ok: false, error: "The palette file uses a format this version of Haptic does not read." });
    expect(parseColorPaletteFile(file({ swatches: null }))).toEqual({ ok: false, error: "The palette file has no colors." });
    expect(parseColorPaletteFile(file({ swatches: [{ name: "A", color: "#fff" }, { name: "B", color: "blue" }] }))).toEqual({
      ok: false,
      error: "Color 2 in the palette file is not a hex color.",
    });
  });

  it("reads a file without names as unnamed swatches", () => {
    expect(parseColorPaletteFile(JSON.stringify({ kind: "colorPalette", formatVersion: 1, swatches: [{ color: "#000" }] }))).toEqual({
      ok: true,
      palette: { name: "", swatches: [{ name: "", color: [0, 0, 0, 1] }] },
    });
  });
});

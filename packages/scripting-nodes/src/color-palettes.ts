import { BOOL, COLOR, PALETTE_COLOR, STRING, arrayOf, pin, type NodeDefinition, type PinType } from "@haptic/scripting";

/**
 * Color Palettes: read the project's palettes (Project Settings) from scripts. Palettes are read only while a game
 * runs, so every node is pure; a Palette Color is a `{ paletteId, swatchId }` reference resolved through the host.
 */
const CATEGORY = "colorPalettes";

function input(id: string, name: string, type: PinType, defaultValue?: unknown) {
  return pin(id, name, "in", type, "data", true, defaultValue);
}

function compare(id: string, title: string, negate: boolean, aliases: string[]): NodeDefinition {
  return {
    id, title, category: CATEGORY, pure: true,
    searchAliases: aliases,
    pins: () => [input("a", "A", PALETTE_COLOR), input("b", "B", PALETTE_COLOR), pin("out", "Out", "out", BOOL)],
    codegen: (ctx) => {
      const same = `((__a, __b) => __a?.paletteId === __b?.paletteId && __a?.swatchId === __b?.swatchId)(${ctx.input("a")}, ${ctx.input("b")})`;
      return { out: negate ? `(!${same})` : `(${same})` };
    },
  };
}

export const colorPaletteNodes: NodeDefinition[] = [
  {
    id: "colorPalettes.getColor", title: "Get Palette Color", category: CATEGORY, pure: true,
    searchAliases: ["palette", "swatch", "to color", "resolve"],
    pins: () => [input("value", "Palette Color", PALETTE_COLOR), pin("color", "Color", "out", COLOR), pin("isValid", "Is Valid", "out", BOOL)],
    codegen: (ctx) => ({
      color: `ctx.paletteColor(${ctx.input("value")})`,
      isValid: `ctx.isPaletteColorValid(${ctx.input("value")})`,
    }),
  },
  {
    id: "colorPalettes.getColorByName", title: "Get Palette Color By Name", category: CATEGORY, pure: true,
    searchAliases: ["palette", "swatch", "find color"],
    pins: () => [
      input("paletteName", "Palette Name", STRING, ""), input("colorName", "Color Name", STRING, ""),
      pin("color", "Color", "out", COLOR), pin("isValid", "Is Valid", "out", BOOL),
    ],
    codegen: (ctx) => {
      const value = `ctx.makePaletteColor(${ctx.input("paletteName")}, ${ctx.input("colorName")})`;
      return { color: `ctx.paletteColor(${value})`, isValid: `ctx.isPaletteColorValid(${value})` };
    },
  },
  {
    id: "colorPalettes.make", title: "Make Palette Color", category: CATEGORY, pure: true,
    searchAliases: ["palette", "swatch"],
    pins: () => [
      input("paletteName", "Palette Name", STRING, ""), input("colorName", "Color Name", STRING, ""),
      pin("out", "Palette Color", "out", PALETTE_COLOR),
    ],
    codegen: (ctx) => ({ out: `ctx.makePaletteColor(${ctx.input("paletteName")}, ${ctx.input("colorName")})` }),
  },
  {
    id: "colorPalettes.getColorNames", title: "Get Palette Color Names", category: CATEGORY, pure: true,
    searchAliases: ["palette", "swatches", "list colors"],
    pins: () => [input("paletteName", "Palette Name", STRING, ""), pin("names", "Names", "out", arrayOf(STRING))],
    codegen: (ctx) => ({ names: `ctx.paletteColorNames(${ctx.input("paletteName")})` }),
  },
  {
    id: "colorPalettes.getPaletteNames", title: "Get Palette Names", category: CATEGORY, pure: true,
    searchAliases: ["palettes", "list palettes"],
    pins: () => [pin("names", "Names", "out", arrayOf(STRING))],
    codegen: () => ({ names: "ctx.paletteNames()" }),
  },
  compare("colorPalettes.equals", "Equal Palette Color", false, ["=", "==", "a == b"]),
  compare("colorPalettes.notEquals", "Not Equal Palette Color", true, ["!=", "≠", "a != b"]),
];

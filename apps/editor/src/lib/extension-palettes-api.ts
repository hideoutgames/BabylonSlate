import {
  createColorPalette, parseColorPaletteFile, serializeColorPaletteFile,
  type ColorPalette, type ColorPaletteFileResult, type ColorPaletteSource, type PaletteRgba,
} from "@haptic/core";

/** The open project's palettes as extension code reads and writes them; `read` is null without a project. */
export interface ExtensionPaletteStore {
  read(): readonly ColorPalette[] | null;
  /** Replaces the project's palettes in one Project Settings change; throws when the project cannot change now. */
  write(palettes: ColorPalette[]): void;
}

/** A palette as `palettes.list` returns it: a copy, so changing it changes nothing in the project. */
export interface ExtensionPalette {
  id: string;
  name: string;
  swatches: { id: string; name: string; color: PaletteRgba }[];
}

/** `api.palettes`: the project's color palettes and the `.hpalette` text helpers. */
export interface ExtensionPalettesApi {
  list(): ExtensionPalette[];
  /** Adds a palette with fresh ids and a name unique in the project; returns its id. */
  add(source: ColorPaletteSource): string;
  serialize(source: ColorPaletteSource): string;
  parse(text: string): ColorPaletteFileResult;
}

const MAX_SWATCHES = 4096;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks a palette extension code passes in; the errors are complete sentences naming what is wrong. */
export function paletteSourceFromExtension(value: unknown): ColorPaletteSource {
  if (!isRecord(value)) throw new Error("A palette needs a name and a list of swatches.");
  if (typeof value.name !== "string") throw new Error("A palette's name must be text.");
  if (!Array.isArray(value.swatches)) throw new Error("A palette's swatches must be a list.");
  if (value.swatches.length > MAX_SWATCHES) throw new Error(`A palette can hold at most ${MAX_SWATCHES} colors.`);
  const swatches = value.swatches.map((swatch: unknown, index) => {
    const position = `Swatch ${index + 1}`;
    if (!isRecord(swatch)) throw new Error(`${position} must have a name and a color.`);
    const name = swatch.name ?? "";
    if (typeof name !== "string") throw new Error(`${position}'s name must be text.`);
    const color = swatch.color;
    if (!Array.isArray(color) || (color.length !== 3 && color.length !== 4)
      || !color.every((channel) => typeof channel === "number" && Number.isFinite(channel))) {
      throw new Error(`${position}'s color must be [r, g, b, a] with numbers from 0 to 1.`);
    }
    const [r, g, b, a = 1] = color as number[];
    return { name, color: [r!, g!, b!, a] as PaletteRgba };
  });
  return { name: value.name, swatches };
}

/** `api.palettes` over the store installed for the open project (`null`: no project, so every call that needs one throws). */
export function createExtensionPalettesApi(store: () => ExtensionPaletteStore | null): ExtensionPalettesApi {
  const current = () => {
    const active = store();
    const palettes = active?.read();
    if (!active || !palettes) throw new Error("Open a project to use its color palettes.");
    return { active, palettes };
  };
  return {
    list: () => current().palettes.map((palette) => ({
      id: palette.id,
      name: palette.name,
      swatches: palette.swatches.map((swatch) => ({ id: swatch.id, name: swatch.name, color: [...swatch.color] as PaletteRgba })),
    })),
    add: (source) => {
      const checked = paletteSourceFromExtension(source);
      const { active, palettes } = current();
      const palette = createColorPalette(checked, palettes);
      active.write([...palettes, palette]);
      return palette.id;
    },
    serialize: (source) => serializeColorPaletteFile(paletteSourceFromExtension(source)),
    parse: (text) => {
      if (typeof text !== "string") throw new Error("palettes.parse needs the file's text.");
      return parseColorPaletteFile(text);
    },
  };
}

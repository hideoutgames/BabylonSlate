import {
  COLOR_PALETTE_FILE_EXTENSION,
  createColorPalette,
  newGuid,
  parseColorPaletteFile,
  serializeColorPaletteFile,
  uniquePaletteName,
  type ColorPalette,
  type ColorPaletteSource,
  type ColorPaletteSwatch,
  type PaletteRgba,
} from "@haptic/core";
import { swatchHex } from "@haptic/editor-kit";

/**
 * Edits of the project's color palettes as pure functions over `ProjectSettings.colorPalettes`: each returns the
 * next list (and the id it created), which the caller writes as one Project Settings change. Names stay unique
 * (palettes in the project, swatches in their palette) the way `normalizeColorPalettes` keeps them.
 */
export type PaletteEdit = { palettes: ColorPalette[]; id: string };

function names(entries: readonly { id: string; name: string }[], except?: string): string[] {
  return entries.filter((entry) => entry.id !== except).map((entry) => entry.name);
}

function mapPalette(palettes: readonly ColorPalette[], paletteId: string, edit: (palette: ColorPalette) => ColorPalette): ColorPalette[] {
  return palettes.map((palette) => (palette.id === paletteId ? edit(palette) : palette));
}

function moved<T>(entries: readonly T[], from: number, toIndex: number): T[] {
  if (from < 0) return [...entries];
  const next = [...entries];
  const [entry] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, toIndex)), 0, entry!);
  return next;
}

export function createPalette(palettes: readonly ColorPalette[], name: string): PaletteEdit {
  const palette: ColorPalette = { id: newGuid(), name: uniquePaletteName(name, names(palettes)), swatches: [] };
  return { palettes: [...palettes, palette], id: palette.id };
}

/** A palette read from a file or an importer, with fresh ids, after the others. */
export function appendPalette(palettes: readonly ColorPalette[], source: ColorPaletteSource): PaletteEdit {
  const palette = createColorPalette(source, palettes);
  return { palettes: [...palettes, palette], id: palette.id };
}

/** A copy named `<Name> Copy` with fresh ids, right after the original. */
export function duplicatePalette(palettes: readonly ColorPalette[], paletteId: string): PaletteEdit | null {
  const index = palettes.findIndex((palette) => palette.id === paletteId);
  const original = palettes[index];
  if (!original) return null;
  const copy = createColorPalette({ name: `${original.name} Copy`, swatches: original.swatches }, palettes);
  const next = [...palettes];
  next.splice(index + 1, 0, copy);
  return { palettes: next, id: copy.id };
}

export function renamePalette(palettes: readonly ColorPalette[], paletteId: string, name: string): ColorPalette[] {
  return mapPalette(palettes, paletteId, (palette) => ({ ...palette, name: uniquePaletteName(name, names(palettes, paletteId)) }));
}

export function deletePalette(palettes: readonly ColorPalette[], paletteId: string): ColorPalette[] {
  return palettes.filter((palette) => palette.id !== paletteId);
}

export function movePalette(palettes: readonly ColorPalette[], paletteId: string, toIndex: number): ColorPalette[] {
  return moved(palettes, palettes.findIndex((palette) => palette.id === paletteId), toIndex);
}

/** Appends a swatch named `name`, or its upper-case hex, unique in its palette. */
export function addSwatch(palettes: readonly ColorPalette[], paletteId: string, color: PaletteRgba, name?: string): PaletteEdit | null {
  if (!palettes.some((palette) => palette.id === paletteId)) return null;
  const id = newGuid();
  return {
    id,
    palettes: mapPalette(palettes, paletteId, (palette) => ({
      ...palette,
      swatches: [...palette.swatches, {
        id,
        name: uniquePaletteName(name?.trim() || swatchHex(color), names(palette.swatches), "Color"),
        color: [...color],
      }],
    })),
  };
}

/** A copy of the swatch with a fresh id, right after it, named uniquely in its palette. */
export function duplicateSwatch(palettes: readonly ColorPalette[], paletteId: string, swatchId: string): PaletteEdit | null {
  const palette = palettes.find((entry) => entry.id === paletteId);
  const index = palette?.swatches.findIndex((swatch) => swatch.id === swatchId) ?? -1;
  const original = palette?.swatches[index];
  if (!original) return null;
  const id = newGuid();
  const swatches = [...palette!.swatches];
  swatches.splice(index + 1, 0, { id, name: uniquePaletteName(original.name, names(swatches), "Color"), color: [...original.color] });
  return { id, palettes: mapPalette(palettes, paletteId, (entry) => ({ ...entry, swatches })) };
}

export function updateSwatch(
  palettes: readonly ColorPalette[],
  paletteId: string,
  swatchId: string,
  patch: { name?: string; color?: PaletteRgba },
): ColorPalette[] {
  return mapPalette(palettes, paletteId, (palette) => ({
    ...palette,
    swatches: palette.swatches.map((swatch): ColorPaletteSwatch => swatch.id !== swatchId ? swatch : {
      ...swatch,
      ...(patch.name !== undefined ? { name: uniquePaletteName(patch.name, names(palette.swatches, swatchId), "Color") } : {}),
      ...(patch.color ? { color: [...patch.color] } : {}),
    }),
  }));
}

export function removeSwatch(palettes: readonly ColorPalette[], paletteId: string, swatchId: string): ColorPalette[] {
  return mapPalette(palettes, paletteId, (palette) => ({ ...palette, swatches: palette.swatches.filter((swatch) => swatch.id !== swatchId) }));
}

export function moveSwatch(palettes: readonly ColorPalette[], paletteId: string, swatchId: string, toIndex: number): ColorPalette[] {
  return mapPalette(palettes, paletteId, (palette) => ({
    ...palette,
    swatches: moved(palette.swatches, palette.swatches.findIndex((swatch) => swatch.id === swatchId), toIndex),
  }));
}

/** `<Palette Name>.hpalette`, with characters no file system accepts replaced. */
export function colorPaletteFileName(name: string): string {
  const safe = [...name].map((character) => (character.charCodeAt(0) < 32 ? "_" : character)).join("").replace(/[\\/:<>"|?*]/g, "_").trim();
  return `${safe || "Palette"}${COLOR_PALETTE_FILE_EXTENSION}`;
}

export function colorPaletteFileBytes(palette: ColorPalette): Uint8Array {
  return new TextEncoder().encode(serializeColorPaletteFile(palette));
}

/**
 * A picked `.hpalette` file as a palette source: a file without a name is named after the file. The error is the
 * parser's sentence.
 */
export function readColorPaletteFile(file: { name: string; bytes: Uint8Array }): { ok: true; palette: ColorPaletteSource } | { ok: false; error: string } {
  const parsed = parseColorPaletteFile(new TextDecoder().decode(file.bytes));
  if (!parsed.ok) return parsed;
  const stem = file.name.replace(/^.*[\\/]/, "").replace(/\.[^.]*$/, "");
  return { ok: true, palette: { ...parsed.palette, name: parsed.palette.name.trim() || stem } };
}

const ACTIVE_PALETTE_KEY = "haptic:color-palette:";

/** The palette pickers showed last in this project on this device, or null. */
export function readActivePaletteId(projectGuid: string | null): string | null {
  if (!projectGuid) return null;
  try {
    return localStorage.getItem(ACTIVE_PALETTE_KEY + projectGuid);
  } catch {
    return null;
  }
}

export function writeActivePaletteId(projectGuid: string | null, paletteId: string): void {
  if (!projectGuid) return;
  try {
    localStorage.setItem(ACTIVE_PALETTE_KEY + projectGuid, paletteId);
  } catch {
    // Storage may be unavailable (private browsing); the choice then lasts for the session.
  }
}

/** The palette pickers show: the remembered one while it exists, else the first. */
export function resolveActivePaletteId(palettes: readonly ColorPalette[], remembered: string | null): string | null {
  return palettes.some((palette) => palette.id === remembered) ? remembered : palettes[0]?.id ?? null;
}

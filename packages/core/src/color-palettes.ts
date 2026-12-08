import { newGuid } from "./guid-result";

/** Authored RGBA, each channel 0–1, as color fields store it. */
export type PaletteRgba = [number, number, number, number];

export interface ColorPaletteSwatch {
  /** Stable id a Palette Color value stores; never shown. */
  id: string;
  /** Display name, unique within its palette. */
  name: string;
  color: PaletteRgba;
}

/** A named, ordered set of colors stored in Project Settings. */
export interface ColorPalette {
  /** Stable id a Palette Color value stores; never shown. */
  id: string;
  /** Display name, unique within the project. */
  name: string;
  swatches: ColorPaletteSwatch[];
}

/** What a Palette Color variable stores: a swatch of a project palette. Empty ids mean nothing is picked. */
export interface PaletteColorValue {
  paletteId: string;
  swatchId: string;
}

export const EMPTY_PALETTE_COLOR: PaletteColorValue = { paletteId: "", swatchId: "" };

/** The color an unset or dangling Palette Color resolves to. */
export const PALETTE_COLOR_FALLBACK: PaletteRgba = [1, 1, 1, 1];

export const COLOR_PALETTE_FILE_EXTENSION = ".hpalette";
export const COLOR_PALETTE_FILE_KIND = "colorPalette";
export const COLOR_PALETTE_FILE_FORMAT_VERSION = 1;

/** A palette as a `.hpalette` file or an importer supplies it: no ids, names may repeat or be empty. */
export interface ColorPaletteSource {
  name: string;
  swatches: { name: string; color: PaletteRgba }[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function normalizeRgba(value: unknown): PaletteRgba | undefined {
  if (!Array.isArray(value) || (value.length !== 3 && value.length !== 4)) return undefined;
  if (!value.every((channel) => typeof channel === "number" && Number.isFinite(channel))) return undefined;
  const [r, g, b, a = 1] = value as number[];
  return [clampUnit(r!), clampUnit(g!), clampUnit(b!), clampUnit(a)];
}

/** `base`, or `base 2`, `base 3`… when `taken` (compared without case) already has it. */
export function uniquePaletteName(base: string, taken: Iterable<string>, fallback = "Palette"): string {
  const used = new Set([...taken].map((name) => name.trim().toLowerCase()));
  const root = base.trim() || fallback;
  if (!used.has(root.toLowerCase())) return root;
  for (let index = 2; ; index += 1) {
    const candidate = `${root} ${index}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

/** Reads stored palettes: drops malformed entries, fills missing ids and makes names unique. */
export function normalizeColorPalettes(value: unknown): ColorPalette[] {
  if (!Array.isArray(value)) return [];
  const palettes: ColorPalette[] = [];
  const paletteIds = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    let id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!id || paletteIds.has(id)) id = newGuid();
    paletteIds.add(id);
    const swatches: ColorPaletteSwatch[] = [];
    const swatchIds = new Set<string>();
    for (const raw of Array.isArray(entry.swatches) ? entry.swatches : []) {
      if (!isRecord(raw)) continue;
      const color = normalizeRgba(raw.color);
      if (!color) continue;
      let swatchId = typeof raw.id === "string" ? raw.id.trim() : "";
      if (!swatchId || swatchIds.has(swatchId)) swatchId = newGuid();
      swatchIds.add(swatchId);
      swatches.push({
        id: swatchId,
        name: uniquePaletteName(typeof raw.name === "string" ? raw.name : "", swatches.map((swatch) => swatch.name), "Color"),
        color,
      });
    }
    palettes.push({
      id,
      name: uniquePaletteName(typeof entry.name === "string" ? entry.name : "", palettes.map((palette) => palette.name)),
      swatches,
    });
  }
  return palettes;
}

/** A new palette with fresh ids from a file or importer, named so it does not collide with `existing`. */
export function createColorPalette(source: ColorPaletteSource, existing: readonly ColorPalette[] = []): ColorPalette {
  const swatches: ColorPaletteSwatch[] = [];
  for (const swatch of source.swatches) {
    swatches.push({
      id: newGuid(),
      name: uniquePaletteName(swatch.name, swatches.map((entry) => entry.name), "Color"),
      color: normalizeRgba(swatch.color) ?? [...PALETTE_COLOR_FALLBACK],
    });
  }
  return { id: newGuid(), name: uniquePaletteName(source.name, existing.map((palette) => palette.name)), swatches };
}

export function findColorPalette(palettes: readonly ColorPalette[], paletteId: string): ColorPalette | undefined {
  return palettes.find((palette) => palette.id === paletteId);
}

export function findPaletteSwatch(
  palettes: readonly ColorPalette[],
  value: PaletteColorValue,
): ColorPaletteSwatch | undefined {
  return findColorPalette(palettes, value.paletteId)?.swatches.find((swatch) => swatch.id === value.swatchId);
}

/** The swatch's color, or null when the palette or swatch no longer exists or nothing is picked. */
export function resolvePaletteColor(palettes: readonly ColorPalette[], value: PaletteColorValue): PaletteRgba | null {
  const swatch = findPaletteSwatch(palettes, value);
  return swatch ? [...swatch.color] : null;
}

export function normalizePaletteColorValue(value: unknown): PaletteColorValue {
  if (!isRecord(value)) return { ...EMPTY_PALETTE_COLOR };
  return {
    paletteId: typeof value.paletteId === "string" ? value.paletteId : "",
    swatchId: typeof value.swatchId === "string" ? value.swatchId : "",
  };
}

function channelHex(value: number): string {
  return Math.round(clampUnit(value) * 255).toString(16).padStart(2, "0");
}

/** `#rrggbbaa`, the form a `.hpalette` file stores. */
export function paletteColorToHex(color: PaletteRgba): string {
  return `#${color.map(channelHex).join("")}`;
}

/** Reads `#rgb`, `#rrggbb` or `#rrggbbaa` (the `#` is optional). */
export function paletteColorFromHex(text: string): PaletteRgba | undefined {
  const raw = text.trim().replace(/^#/, "");
  const hex = /^[0-9a-fA-F]{3}$/.test(raw) ? raw.split("").map((digit) => digit + digit).join("") : raw;
  if (!/^([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(hex)) return undefined;
  const channel = (offset: number) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return [channel(0), channel(2), channel(4), hex.length === 8 ? channel(6) : 1];
}

/** The `.hpalette` text of a palette: names, order and `#rrggbbaa` colors, without ids. */
export function serializeColorPaletteFile(palette: ColorPaletteSource): string {
  return `${JSON.stringify({
    kind: COLOR_PALETTE_FILE_KIND,
    formatVersion: COLOR_PALETTE_FILE_FORMAT_VERSION,
    name: palette.name,
    swatches: palette.swatches.map((swatch) => ({ name: swatch.name, color: paletteColorToHex(swatch.color) })),
  }, null, 2)}\n`;
}

export type ColorPaletteFileResult =
  | { ok: true; palette: ColorPaletteSource }
  | { ok: false; error: string };

/** Reads `.hpalette` text. The error is a complete sentence the editor can show. */
export function parseColorPaletteFile(text: string): ColorPaletteFileResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "The file is not a Haptic palette: it is not valid JSON." };
  }
  if (!isRecord(data) || data.kind !== COLOR_PALETTE_FILE_KIND) {
    return { ok: false, error: "The file is not a Haptic palette." };
  }
  if (data.formatVersion !== COLOR_PALETTE_FILE_FORMAT_VERSION) {
    return { ok: false, error: "The palette file uses a format this version of Haptic does not read." };
  }
  if (!Array.isArray(data.swatches)) {
    return { ok: false, error: "The palette file has no colors." };
  }
  const swatches: ColorPaletteSource["swatches"] = [];
  for (const [index, raw] of data.swatches.entries()) {
    const color = isRecord(raw) && typeof raw.color === "string" ? paletteColorFromHex(raw.color) : undefined;
    if (!color) return { ok: false, error: `Color ${index + 1} in the palette file is not a hex color.` };
    swatches.push({ name: isRecord(raw) && typeof raw.name === "string" ? raw.name : "", color });
  }
  return { ok: true, palette: { name: typeof data.name === "string" ? data.name : "", swatches } };
}

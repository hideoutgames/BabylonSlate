import { createContext, useContext, type ReactNode } from "react";
import type { ColorPalette, ColorPaletteSource, PaletteRgba } from "@haptic/core";

/** Edits the open project's palettes. Every call is one undoable Project Settings change. */
export interface ColorPaletteActions {
  /** Adds an empty palette and returns its id. */
  createPalette(name: string): string;
  renamePalette(paletteId: string, name: string): void;
  deletePalette(paletteId: string): void;
  /** Adds a copy of the palette right after it, makes it the active palette and returns its id. */
  duplicatePalette(paletteId: string): string;
  /** Appends a swatch and returns its id. */
  addSwatch(paletteId: string, color: PaletteRgba, name?: string): string;
  updateSwatch(paletteId: string, swatchId: string, patch: { name?: string; color?: PaletteRgba }): void;
  /** Adds a copy of the swatch right after it, named uniquely in its palette, and returns its id. */
  duplicateSwatch(paletteId: string, swatchId: string): string;
  removeSwatch(paletteId: string, swatchId: string): void;
  moveSwatch(paletteId: string, swatchId: string, toIndex: number): void;
  /** Adds a palette from a file or an importer and returns its id. */
  addPalette(source: ColorPaletteSource): string;
  /** Saves the palette as a `.hpalette` file through the platform's save flow. */
  exportPalette(paletteId: string): Promise<void>;
  /** Asks for a `.hpalette` file and adds it; resolves to the new palette id, or null when cancelled or unreadable. */
  loadPalette(): Promise<string | null>;
}

export interface ColorPaletteContextValue {
  /** The open project's palettes, in Project Settings order. */
  palettes: readonly ColorPalette[];
  /** The palette color pickers show; null when the project has none. */
  activePaletteId: string | null;
  setActivePaletteId(paletteId: string): void;
  /** Absent where palettes are read-only. */
  actions?: ColorPaletteActions;
  /** Opens Project Settings on Color Palettes; absent where the editor cannot (a window on its own). */
  openProjectSettings?: () => void;
}

const ColorPaletteContext = createContext<ColorPaletteContextValue | null>(null);

/** Supplies the open project's palettes to color pickers and Palette Color fields below it. */
export function ColorPaletteProvider({ value, children }: { value: ColorPaletteContextValue | null; children: ReactNode }) {
  return <ColorPaletteContext.Provider value={value}>{children}</ColorPaletteContext.Provider>;
}

/** The open project's palettes, or null where no project is open (color pickers then show no palette section). */
export function useColorPalettes(): ColorPaletteContextValue | null {
  return useContext(ColorPaletteContext);
}

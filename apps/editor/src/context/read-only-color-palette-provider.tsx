import { useMemo, type ReactNode } from "react";
import { ColorPaletteProvider, type ColorPaletteContextValue } from "@haptic/editor-kit";
import { useProjectState } from "./document-context";

/** The open project's palettes for Palette Color fields, read only (no palette edits from here). */
export function ReadOnlyColorPaletteProvider({ children }: { children: ReactNode }) {
  const { projectDocument } = useProjectState();
  const palettes = projectDocument?.settings.colorPalettes;
  const value = useMemo<ColorPaletteContextValue | null>(() => palettes ? {
    palettes,
    activePaletteId: palettes[0]?.id ?? null,
    setActivePaletteId: () => {},
  } : null, [palettes]);
  return <ColorPaletteProvider value={value}>{children}</ColorPaletteProvider>;
}

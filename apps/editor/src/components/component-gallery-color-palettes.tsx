import { useMemo, useRef, useState, type ReactNode } from "react";
import type { ColorPalette } from "@haptic/core";
import { ColorPaletteProvider, type ColorPaletteActions, type ColorPaletteContextValue } from "@haptic/editor-kit";
import {
  addSwatch,
  appendPalette,
  createPalette,
  deletePalette,
  duplicatePalette,
  duplicateSwatch,
  moveSwatch,
  removeSwatch,
  renamePalette,
  resolveActivePaletteId,
  updateSwatch,
} from "../services/color-palettes";

const SAMPLE_PALETTES: ColorPalette[] = [
  {
    id: "gallery-warm",
    name: "Warm Tones",
    swatches: [
      { id: "sunset", name: "Sunset", color: [1, 0.5, 0, 1] },
      { id: "ember", name: "Ember", color: [0.8, 0.2, 0.1, 1] },
      { id: "sand", name: "Sand", color: [0.9, 0.8, 0.6, 1] },
      { id: "glow", name: "Glow", color: [1, 0.85, 0.66, 0.5] },
    ],
  },
  {
    id: "gallery-cool",
    name: "Cool Tones",
    swatches: [
      { id: "sky", name: "Sky", color: [0.35, 0.65, 1, 1] },
      { id: "sea", name: "Sea", color: [0.1, 0.4, 0.6, 1] },
    ],
  },
];

/** Sample palettes for the gallery's color pickers, edited in memory; Export and Load do nothing here. */
export function GalleryColorPaletteProvider({ children }: { children: ReactNode }) {
  const [palettes, setPalettes] = useState(SAMPLE_PALETTES);
  const [remembered, setRemembered] = useState<string | null>("gallery-warm");
  const latest = useRef(palettes);
  const actions = useMemo((): ColorPaletteActions => {
    const write = (next: ColorPalette[]) => {
      latest.current = next;
      setPalettes(next);
    };
    const created = (edit: { palettes: ColorPalette[]; id: string }) => {
      write(edit.palettes);
      setRemembered(edit.id);
      return edit.id;
    };
    return {
      createPalette: (name) => created(createPalette(latest.current, name)),
      renamePalette: (id, name) => write(renamePalette(latest.current, id, name)),
      deletePalette: (id) => write(deletePalette(latest.current, id)),
      duplicatePalette: (id) => {
        const edit = duplicatePalette(latest.current, id);
        return edit ? created(edit) : "";
      },
      addSwatch: (id, color, name) => {
        const edit = addSwatch(latest.current, id, color, name);
        if (edit) write(edit.palettes);
        return edit?.id ?? "";
      },
      updateSwatch: (id, swatchId, patch) => write(updateSwatch(latest.current, id, swatchId, patch)),
      duplicateSwatch: (id, swatchId) => {
        const edit = duplicateSwatch(latest.current, id, swatchId);
        if (edit) write(edit.palettes);
        return edit?.id ?? "";
      },
      removeSwatch: (id, swatchId) => write(removeSwatch(latest.current, id, swatchId)),
      moveSwatch: (id, swatchId, toIndex) => write(moveSwatch(latest.current, id, swatchId, toIndex)),
      addPalette: (source) => created(appendPalette(latest.current, source)),
      exportPalette: async () => {},
      loadPalette: async () => null,
    };
  }, []);
  const value = useMemo((): ColorPaletteContextValue => ({
    palettes,
    activePaletteId: resolveActivePaletteId(palettes, remembered),
    setActivePaletteId: setRemembered,
    actions,
  }), [actions, palettes, remembered]);
  return <ColorPaletteProvider value={value}>{children}</ColorPaletteProvider>;
}

import { useState } from "react";
import type { ColorPalette, PaletteColorValue } from "@haptic/core";
import { ColorPaletteProvider, PanelFrame, PropertyGrid } from "@haptic/editor-kit";

/** Numeric sample palettes: solid colours only. */
const SAMPLE_PALETTES: ColorPalette[] = [
  { id: "gallery-brand", name: "Brand", swatches: [
    { id: "gallery-brand-primary", name: "Primary", color: [0.12, 0.42, 0.95, 1] },
    { id: "gallery-brand-accent", name: "Accent", color: [0.98, 0.62, 0.1, 1] },
    { id: "gallery-brand-ink", name: "Ink", color: [0.08, 0.08, 0.1, 1] },
  ] },
  { id: "gallery-ui", name: "UI", swatches: [
    { id: "gallery-ui-primary", name: "Primary", color: [0.2, 0.7, 0.4, 1] },
    { id: "gallery-ui-danger", name: "Danger", color: [0.9, 0.2, 0.2, 1] },
  ] },
];

/** Palette Color rows as Class variable defaults show them: set, unset, dangling and mixed. */
export function PaletteColorGallery() {
  const [value, setValue] = useState<PaletteColorValue>({ paletteId: "gallery-brand", swatchId: "gallery-brand-accent" });
  const [unset, setUnset] = useState<PaletteColorValue>({ paletteId: "", swatchId: "" });
  return (
    <ColorPaletteProvider value={{ palettes: SAMPLE_PALETTES, activePaletteId: "gallery-brand", setActivePaletteId: () => {} }}>
      <section className="flex flex-col gap-3" data-testid="gallery-palette-colors">
        <h2 className="text-lg font-medium">Palette Colors</h2>
        <div className="overflow-hidden rounded-lg border">
          <PanelFrame title="Variable Defaults">
            <PropertyGrid rows={[
              { id: "gallery-palette-color", label: "Accent", kind: "palette-color", value, onChange: setValue },
              { id: "gallery-palette-color-unset", label: "Unset", kind: "palette-color", value: unset, onChange: setUnset },
              { id: "gallery-palette-color-missing", label: "Missing", kind: "palette-color",
                value: { paletteId: "gallery-brand", swatchId: "deleted" }, onChange: () => {} },
              { id: "gallery-palette-color-mixed", label: "Mixed", kind: "palette-color", mixed: true, value, onChange: setValue },
            ]} />
          </PanelFrame>
        </div>
      </section>
    </ColorPaletteProvider>
  );
}

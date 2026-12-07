# Color palettes

Project color palettes (`ProjectSettings.colorPalettes`), the `.hpalette` file format, and the one color picker every editor color control uses. User guide: [docs/editor/color-palettes.md](../../../docs/editor/color-palettes.md).

## Ownership

| Area | Source |
| --- | --- |
| Model, normalization, `.hpalette` serialize / parse, Palette Color values | [`packages/core/src/color-palettes.ts`](../../../packages/core/src/color-palettes.ts) |
| Context (`ColorPaletteProvider`, `useColorPalettes`, `ColorPaletteActions`) | [`packages/editor-kit/src/color-palette-context.tsx`](../../../packages/editor-kit/src/color-palette-context.tsx) |
| Picker popup and its Palette section | [`color-picker.tsx`](../../../packages/editor-kit/src/color-picker.tsx), [`color-picker-palette.tsx`](../../../packages/editor-kit/src/color-picker-palette.tsx), [`color-palette-swatch.ts`](../../../packages/editor-kit/src/color-palette-swatch.ts) |
| `ColorField` (picker trigger + hex + optional alpha) | [`packages/editor-kit/src/color-field.tsx`](../../../packages/editor-kit/src/color-field.tsx), hex helpers in [`color-hex.ts`](../../../packages/editor-kit/src/color-hex.ts) |
| Pure palette edits, file name and read, active-palette memory | [`apps/editor/src/services/color-palettes.ts`](../../../apps/editor/src/services/color-palettes.ts) |
| Editor provider, Export / Load, notice | [`apps/editor/src/components/color-palettes-host.tsx`](../../../apps/editor/src/components/color-palettes-host.tsx), mounted in `EditorLayout` ([`editor-route.tsx`](../../../apps/editor/src/routes/editor-route.tsx)) |
| Project Settings → Color Palettes | [`apps/editor/src/components/project-color-palette-settings.tsx`](../../../apps/editor/src/components/project-color-palette-settings.tsx) |
| Project Settings diff rows | `colorPaletteRows` in [`packages/assets/src/project-settings-diff.ts`](../../../packages/assets/src/project-settings-diff.ts) |

## Invariants

- One color control: `ColorField` and inline graph defaults use `ColorPicker`; the product has no native `<input type="color">` (a WebKit native picker cannot show palettes and commits on every drag sample).
- Palettes live in `project.json` settings: ordered, names unique in the project, swatch names unique in their palette (`normalizeColorPalettes`, `uniquePaletteName`, case-insensitive), colors RGBA 0–1. Ids are stable and never shown, so a Palette Color value can name a swatch.
- Every edit is one `updateProjectSettings({ colorPalettes })` call built from the latest list (`ColorPalettesHost` keeps a ref, so consecutive actions in one tap build on each other). Like all Project Settings it marks the project unsaved and is not on any Undo stack.
- `ColorPaletteProvider` is null with no project (Homepage), so the picker shows no Palette section; the gallery supplies its own in-memory sample.
- The active palette is shared by every picker and the Project Settings page; it is per device, `localStorage` `haptic:color-palette:<projectGuid>` (wrapped in try/catch; falls back to the first palette when the stored one is gone).
- Picking a swatch only sets the picker draft; Done commits. An RGB-only picker keeps the draft's alpha and adds opaque swatches. A swatch is selected when its 8-bit hex matches the draft (RGB only without alpha).
- `.hpalette` is JSON `{ kind: "colorPalette", formatVersion: 1, name, swatches: [{ name, color: "#rrggbbaa" }] }` without ids. Load always appends a new palette with fresh ids and a free name (named after the file when the file has none) and makes it active; it never merges. A parse failure shows the parser's sentence in the floating notice and adds nothing. Export uses `saveExportFile` (download, desktop save dialog, iOS share sheet), named `<Palette Name>.hpalette` with unsafe characters replaced.
- Prompts, confirmations and the palette Select opened from the picker count as inside it: the Select carries `data-popup-picker`, and the picker suspends outside-press dismissal while a palette prompt is open.

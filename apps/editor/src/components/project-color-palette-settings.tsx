import { useState, type CSSProperties } from "react";
import { CopyIcon, DownloadIcon, UploadIcon } from "lucide-react";
import { paletteColorFromHex, paletteColorToHex, type ColorPalette, type PaletteRgba, type ProjectDocument } from "@haptic/core";
import {
  ColorPicker,
  DEFAULT_PALETTE_NAME,
  DeletePaletteDialog,
  EntryListEditor,
  swatchHex,
  useColorPalettes,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Field, FieldGroup, FieldLabel } from "@haptic/ui/components/field";
import { Input } from "@haptic/ui/components/input";
import { cn } from "@haptic/ui/lib/utils";
import type { DocumentActions } from "../context/document-context-types";
import {
  addSwatch,
  createPalette,
  duplicatePalette,
  renamePalette,
  resolveActivePaletteId,
  updateSwatch,
} from "../services/color-palettes";
import { SettingsSection } from "./settings-section";

interface ProjectColorPaletteSettingsProps {
  projectDocument: ProjectDocument;
  updateProjectSettings: DocumentActions["updateProjectSettings"];
}

/** A white swatch for a palette's first color; later ones start from the last. */
const FIRST_SWATCH_COLOR: [number, number, number, number] = [1, 1, 1, 1];

/**
 * Project Settings → Color Palettes: the project's palettes (add, rename, duplicate, delete, reorder, export, load)
 * and the selected palette's colors. The selected palette is the one color pickers show
 * (`ColorPaletteProvider`); without a provider the page keeps its own selection and offers no file actions.
 */
export function ProjectColorPaletteSettings({ projectDocument, updateProjectSettings }: ProjectColorPaletteSettingsProps) {
  const context = useColorPalettes();
  const palettes = projectDocument.settings.colorPalettes;
  const [localSelection, setLocalSelection] = useState<string | null>(null);
  const selectedId = resolveActivePaletteId(palettes, context ? context.activePaletteId : localSelection);
  const selected = palettes.find((palette) => palette.id === selectedId) ?? null;
  const select = (paletteId: string) => {
    if (context) context.setActivePaletteId(paletteId);
    else setLocalSelection(paletteId);
  };
  const [pendingDelete, setPendingDelete] = useState<{ palette: ColorPalette; next: ColorPalette[] } | null>(null);
  const write = (colorPalettes: ColorPalette[]) => updateProjectSettings({ colorPalettes });
  const writeSelected = (edit: (palette: ColorPalette) => ColorPalette) => {
    if (!selected) return;
    write(palettes.map((palette) => (palette.id === selected.id ? edit(palette) : palette)));
  };
  const actions = context?.actions;

  return (
    <FieldGroup>
      <SettingsSection id="palettes" title="Palettes">
        <Field className="settings-row">
          <FieldLabel className="sr-only">Palettes</FieldLabel>
          <div id="settings-color-palettes" className="flex flex-col gap-2">
            <EntryListEditor
              items={palettes}
              getItemKey={(palette) => palette.id}
              addLabel="Add Palette"
              countNoun={{ one: "palette", other: "palettes" }}
              touchAdaptive
              data-testid="settings-color-palettes"
              onAdd={() => {
                const edit = createPalette(palettes, DEFAULT_PALETTE_NAME);
                write(edit.palettes);
                select(edit.id);
              }}
              onChange={(next) => {
                const removed = palettes.find((palette) => !next.some((entry) => entry.id === palette.id));
                // Deleting a palette with colors cannot be undone, so it asks first.
                if (removed && removed.swatches.length > 0) setPendingDelete({ palette: removed, next });
                else write(next);
              }}
              renderItem={({ item, index }) => (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-pressed={item.id === selectedId}
                  className={cn("h-auto min-h-[var(--chrome-row,28px)] w-full justify-start gap-2 pointer-coarse:min-h-11", item.id === selectedId && "bg-accent text-accent-foreground")}
                  data-testid={`settings-color-palette-${index}`}
                  onClick={() => select(item.id)}
                >
                  <PaletteStrip palette={item} />
                  <span className="min-w-0 truncate">{item.name}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                    {item.swatches.length === 1 ? "1 color" : `${item.swatches.length} colors`}
                  </span>
                </Button>
              )}
            />
            {actions ? (
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-11" disabled={!selected}
                  data-testid="settings-color-palette-export" onClick={() => { if (selected) void actions.exportPalette(selected.id); }}>
                  <DownloadIcon data-icon="inline-start" />
                  Export Palette
                </Button>
                <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-11"
                  data-testid="settings-color-palette-load" onClick={() => { void actions.loadPalette(); }}>
                  <UploadIcon data-icon="inline-start" />
                  Load Palette
                </Button>
              </div>
            ) : null}
          </div>
        </Field>
      </SettingsSection>
      <SettingsSection id="colors" title="Colors">
        {selected ? (
          <>
            <Field orientation="horizontal" className="settings-field">
              <FieldLabel htmlFor="settings-color-palette-name">Palette Name</FieldLabel>
              <div className="flex min-w-0 items-center gap-2">
                <CommitTextInput
                  key={selected.id}
                  id="settings-color-palette-name"
                  value={selected.name}
                  data-testid="settings-color-palette-name"
                  onCommit={(name) => write(renamePalette(palettes, selected.id, name))}
                />
                <Button type="button" variant="outline" size="sm" className="shrink-0 pointer-coarse:min-h-11"
                  data-testid="settings-color-palette-duplicate"
                  onClick={() => {
                    const edit = duplicatePalette(palettes, selected.id);
                    if (!edit) return;
                    write(edit.palettes);
                    select(edit.id);
                  }}>
                  <CopyIcon data-icon="inline-start" />
                  Duplicate
                </Button>
              </div>
            </Field>
            <Field className="settings-row">
              <FieldLabel className="sr-only">Colors</FieldLabel>
              <div id="settings-color-palette-colors">
                <EntryListEditor
                  items={selected.swatches}
                  getItemKey={(swatch) => swatch.id}
                  addLabel="Add Color"
                  countNoun={{ one: "color", other: "colors" }}
                  touchAdaptive
                  data-testid="settings-color-palette-colors"
                  onAdd={() => {
                    const last = selected.swatches.at(-1)?.color ?? FIRST_SWATCH_COLOR;
                    const edit = addSwatch(palettes, selected.id, last);
                    if (edit) write(edit.palettes);
                  }}
                  onChange={(swatches) => writeSelected((palette) => ({ ...palette, swatches }))}
                  renderItem={({ item, index }) => (
                    <div className="flex min-w-0 items-center gap-2">
                      <ColorPicker
                        value={item.color}
                        aria-label={`${item.name} Color`}
                        className="w-14 shrink-0"
                        data-testid={`settings-color-palette-colors-${index}-color`}
                        onChange={(color) => write(updateSwatch(palettes, selected.id, item.id, { color }))}
                      />
                      <CommitTextInput
                        value={item.name}
                        aria-label={`Color ${index + 1} Name`}
                        data-testid={`settings-color-palette-colors-${index}-name`}
                        onCommit={(name) => write(updateSwatch(palettes, selected.id, item.id, { name }))}
                      />
                      <CommitTextInput
                        value={swatchHex(item.color)}
                        aria-label={`${item.name} Hex`}
                        className="w-24 flex-none font-mono text-xs md:text-xs"
                        data-testid={`settings-color-palette-colors-${index}-hex`}
                        onCommit={(text) => {
                          const color = typedSwatchColor(text, item.color);
                          if (color && paletteColorToHex(color) !== paletteColorToHex(item.color)) {
                            write(updateSwatch(palettes, selected.id, item.id, { color }));
                          }
                        }}
                      />
                    </div>
                  )}
                />
              </div>
            </Field>
          </>
        ) : (
          <p className="settings-row text-xs text-muted-foreground" data-testid="settings-color-palette-none">
            Add a palette to give it colors.
          </p>
        )}
      </SettingsSection>
      {pendingDelete ? (
        <DeletePaletteDialog
          palette={pendingDelete.palette}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            write(pendingDelete.next);
            setPendingDelete(null);
          }}
        />
      ) : null}
    </FieldGroup>
  );
}

/** Up to eight of a palette's colors, as the list row's identity. */
function PaletteStrip({ palette }: { palette: ColorPalette }) {
  return (
    <span className="flex shrink-0 overflow-hidden rounded-sm border border-border" aria-hidden="true">
      {palette.swatches.length === 0 ? <span className="h-3 w-4 bg-muted" /> : palette.swatches.slice(0, 8).map((swatch) => {
        const [r, g, b, a] = swatch.color.map((channel) => Math.max(0, Math.min(1, channel)));
        return <span key={swatch.id} className="h-3 w-2" style={{ background: `rgb(${r! * 255} ${g! * 255} ${b! * 255} / ${a})` } as CSSProperties} />;
      })}
    </span>
  );
}

/**
 * A swatch's color typed as hex: `#rgb`, `#rrggbb` or `#rrggbbaa`, the `#` optional. Like the picker's Hex field, a
 * value without alpha keeps the swatch's opacity; an 8-digit value sets it. Anything else is not a color.
 */
function typedSwatchColor(text: string, current: PaletteRgba): PaletteRgba | undefined {
  const color = paletteColorFromHex(text);
  if (!color) return undefined;
  return text.trim().replace(/^#/, "").length === 8 ? color : [color[0], color[1], color[2], current[3]];
}

/**
 * A name or hex edited in place: applies on Enter or leaving the field, Escape restores; an empty value is ignored.
 * A value the caller rejects shows the stored one again.
 */
function CommitTextInput({
  value,
  onCommit,
  id,
  className,
  "aria-label": ariaLabel,
  "data-testid": testId,
}: {
  value: string;
  onCommit: (value: string) => void;
  id?: string;
  className?: string;
  "aria-label"?: string;
  "data-testid"?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const finish = (text: string) => {
    setDraft(null);
    const name = text.trim();
    if (name && name !== value) onCommit(name);
  };
  return (
    <Input
      id={id}
      aria-label={ariaLabel}
      className={cn("min-h-[var(--chrome-row,28px)] min-w-0 flex-1", className)}
      value={draft ?? value}
      spellCheck={false}
      autoComplete="off"
      data-testid={testId}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={(event) => finish(event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setDraft(null);
          // Blurring after the reset commits nothing: the field shows the stored name again.
          const input = event.currentTarget;
          requestAnimationFrame(() => input.blur());
        }
      }}
    />
  );
}

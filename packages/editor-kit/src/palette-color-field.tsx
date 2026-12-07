import { useMemo, useState } from "react";
import { ChevronDownIcon, TriangleAlertIcon } from "lucide-react";
import {
  findColorPalette,
  findPaletteSwatch,
  findPaletteSwatchByName,
  type ColorPalette,
  type PaletteColorValue,
  type PaletteRgba,
} from "@haptic/core";
import { Button } from "@haptic/ui/components/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@haptic/ui/components/select";
import { cn } from "@haptic/ui/lib/utils";
import { useColorPalettes } from "./color-palette-context";
import { MIXED_VALUES_LABEL } from "./numeric-expression";
import { SearchDropdown } from "./search-dropdown";

/** What a Palette Color shows: its swatch, nothing picked, or a swatch that no longer exists. */
export type PaletteColorSummary =
  | { state: "set"; paletteName: string; name: string; color: PaletteRgba }
  | { state: "unset" }
  | { state: "missing" };

export const MISSING_PALETTE_COLOR_LABEL = "Missing Color";
export const NO_PALETTES_LABEL = "No Palettes In Project Settings";

/** How `value` reads against `palettes`: a swatch with its name and color, unset, or missing (dangling). */
export function paletteColorSummary(palettes: readonly ColorPalette[], value: PaletteColorValue): PaletteColorSummary {
  if (!value.paletteId && !value.swatchId) return { state: "unset" };
  const palette = findColorPalette(palettes, value.paletteId);
  const swatch = findPaletteSwatch(palettes, value);
  if (palette && swatch) return { state: "set", paletteName: palette.name, name: swatch.name, color: swatch.color };
  // A palette picked without a color yet is unset, not missing.
  return palette && !value.swatchId ? { state: "unset" } : { state: "missing" };
}

/** CSS of a palette color, alpha included. */
export function paletteSwatchCss(color: PaletteRgba): string {
  const byte = (channel: number) => Math.round(Math.max(0, Math.min(1, channel)) * 255);
  return `rgb(${byte(color[0])} ${byte(color[1])} ${byte(color[2])} / ${Math.max(0, Math.min(1, color[3]))})`;
}

/** A small square of a palette color. */
export function PaletteSwatchChip({ color, className }: { color: PaletteRgba; className?: string }) {
  return <span aria-hidden="true" data-palette-swatch=""
    className={cn("inline-block size-3.5 shrink-0 rounded-xs border border-input", className)}
    style={{ background: paletteSwatchCss(color) }} />;
}

/**
 * A Palette Color as read-only text: the swatch chip and its name, a warning for a deleted swatch, or `None`.
 * Graph pin previews and the Play Inspector show values with it.
 */
export function PaletteColorLabel({ value, palettes: paletteProp, className, "data-testid": testId }: {
  value: PaletteColorValue;
  palettes?: readonly ColorPalette[];
  className?: string;
  "data-testid"?: string;
}) {
  const context = useColorPalettes();
  const summary = paletteColorSummary(paletteProp ?? context?.palettes ?? [], value);
  const text = summary.state === "set" ? summary.name : summary.state === "missing" ? MISSING_PALETTE_COLOR_LABEL : "None";
  return <span className={cn("inline-flex min-w-0 items-center gap-1.5", summary.state === "missing" && "text-(--warning)", className)}
    title={summary.state === "set" ? `${summary.paletteName} › ${summary.name}` : text} data-state={summary.state} data-testid={testId}>
    {summary.state === "set" ? <PaletteSwatchChip color={summary.color} /> : null}
    {summary.state === "missing" ? <TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" /> : null}
    <span className="min-w-0 truncate">{text}</span>
  </span>;
}

/**
 * The palette to keep `value`'s color in when the user picks `paletteId`: the swatch of the same name if the new
 * palette has one, else no color.
 */
export function paletteColorForPalette(
  palettes: readonly ColorPalette[], value: PaletteColorValue, paletteId: string,
): PaletteColorValue {
  if (paletteId === value.paletteId) return value;
  const current = findPaletteSwatch(palettes, value);
  const kept = current ? findPaletteSwatchByName(findColorPalette(palettes, paletteId), current.name) : undefined;
  return { paletteId, swatchId: kept?.id ?? "" };
}

export interface PaletteColorFieldProps {
  value: PaletteColorValue;
  onChange: (value: PaletteColorValue) => void;
  disabled?: boolean;
  /** A multi-selection whose values differ: both controls show Mixed Values until a pick. */
  mixed?: boolean;
  /** The project's palettes; the Color Palette context's when omitted. */
  palettes?: readonly ColorPalette[];
  id?: string;
  /** Names both controls: `<label> Palette` and `<label> Color`. */
  "aria-label"?: string;
  /** `<id>` on the row, `<id>-palette` and `<id>-color` on its controls. */
  "data-testid"?: string;
  className?: string;
}

/**
 * One compact row that picks a Palette Color: a palette Select, then a swatch trigger that opens a searchable list
 * of only that palette's colors. The value is a live reference, so it never edits colors itself.
 */
export function PaletteColorField({
  value, onChange, disabled = false, mixed = false, palettes: paletteProp, id, className,
  "aria-label": label = "Palette Color", "data-testid": testId = "palette-color-field",
}: PaletteColorFieldProps) {
  const context = useColorPalettes();
  const palettes = paletteProp ?? context?.palettes ?? [];
  const [open, setOpen] = useState(false);
  const palette = mixed ? undefined : findColorPalette(palettes, value.paletteId);
  const summary = paletteColorSummary(palettes, value);
  const items = useMemo(() => (palette?.swatches ?? []).map((swatch) => ({
    id: swatch.id,
    label: swatch.name,
    leading: <PaletteSwatchChip color={swatch.color} />,
  })), [palette]);

  if (palettes.length === 0) {
    return <span id={id} className={cn("flex min-h-[var(--chrome-row,28px)] min-w-0 items-center px-2 text-sm text-muted-foreground", className)}
      aria-disabled="true" data-testid={testId}>
      <span className="min-w-0 truncate">{NO_PALETTES_LABEL}</span>
    </span>;
  }

  const paletteMissing = !mixed && value.paletteId !== "" && !palette;
  const colorText = mixed ? MIXED_VALUES_LABEL
    : summary.state === "set" ? summary.name
      : summary.state === "missing" ? MISSING_PALETTE_COLOR_LABEL : "Select Color";
  return <div id={id} className={cn("flex min-w-0 items-center gap-1", className)} data-testid={testId} data-state={mixed ? "mixed" : summary.state}>
    <Select
      value={palette?.id ?? null}
      disabled={disabled}
      onValueChange={(next) => {
        if (typeof next !== "string" || !next) return;
        if (!mixed && next === value.paletteId) return;
        onChange(mixed ? { paletteId: next, swatchId: "" } : paletteColorForPalette(palettes, value, next));
      }}
    >
      <SelectTrigger size="sm" className="min-h-[var(--chrome-row,28px)] min-w-0 flex-1" disabled={disabled}
        aria-label={`${label} Palette`} data-testid={`${testId}-palette`}>
        <SelectValue placeholder="Select Palette">
          {() => <span className={cn("min-w-0 truncate", (mixed || paletteMissing) && "text-muted-foreground", paletteMissing && "text-(--warning)")}>
            {mixed ? MIXED_VALUES_LABEL : palette?.name ?? (paletteMissing ? "Missing Palette" : "Select Palette")}
          </span>}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {palettes.map((entry) => <SelectItem key={entry.id} value={entry.id}>{entry.name}</SelectItem>)}
        </SelectGroup>
      </SelectContent>
    </Select>
    <SearchDropdown open={open} onOpenChange={setOpen} title={palette ? palette.name : "Colors"} items={items}
      placeholder="Search Colors" emptyLabel={palette?.swatches.length === 0 ? "This Palette Has No Colors" : "No Matching Colors"}
      onSelect={(swatchId) => { if (palette) onChange({ paletteId: palette.id, swatchId }); }}
      data-testid={`${testId}-swatches`}>
      <Button type="button" variant="outline" size="sm" disabled={disabled || !palette}
        className={cn("min-w-0 flex-1 justify-start", !mixed && summary.state === "missing" && "text-(--warning)")}
        aria-label={`${label} Color`} title={colorText} data-testid={`${testId}-color`}>
        {!mixed && summary.state === "set" ? <PaletteSwatchChip color={summary.color} /> : null}
        {!mixed && summary.state === "missing" ? <TriangleAlertIcon data-icon="inline-start" /> : null}
        <span className={cn("min-w-0 flex-1 truncate text-left", (mixed || summary.state === "unset") && "text-muted-foreground")}>{colorText}</span>
        <ChevronDownIcon data-icon="inline-end" />
      </Button>
    </SearchDropdown>
  </div>;
}

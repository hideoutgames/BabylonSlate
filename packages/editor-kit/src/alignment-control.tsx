import { useId, useRef, useState } from "react";
import {
  AlignCenterHorizontalIcon,
  AlignCenterVerticalIcon,
  AlignEndHorizontalIcon,
  AlignEndVerticalIcon,
  AlignStartHorizontalIcon,
  AlignStartVerticalIcon,
  type LucideIcon,
} from "lucide-react";
import { PhosphorArrowsOutLineHorizontalIcon, PhosphorArrowsOutLineVerticalIcon, PhosphorTextAlignCenterIcon, PhosphorTextAlignJustifyIcon, PhosphorTextAlignLeftIcon, PhosphorTextAlignRightIcon } from "./library-icons";
import { Toggle } from "@haptic/ui/components/toggle";
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";
import { cn } from "@haptic/ui/lib/utils";

export type AlignmentAxis = "horizontal" | "vertical";

/** What an option does along its axis: hug the start (left, top), centre, hug the end, fill, or justify text lines. */
export type AlignmentGlyph = "start" | "center" | "end" | "fill" | "justify";

export interface AlignmentOption {
  value: string;
  /** Title Case name: the button's accessible name and tooltip. */
  label: string;
  glyph: AlignmentGlyph;
}

export interface AlignmentControlProps {
  axis: AlignmentAxis;
  /**
   * `layout` places an element in its parent (a box against an edge, Fill stretches it); `text` aligns lines of text
   * (the horizontal axis uses the text alignment glyphs, and Justify).
   */
  variant?: "layout" | "text";
  options: readonly AlignmentOption[];
  /** The chosen option; `null` is unset, which follows `inheritedValue`. */
  value: string | null;
  /** What an unset value resolves to (a parent's alignment), shown dimmed. */
  inheritedValue?: string;
  /** A multi-selection whose values differ: no option is pressed. */
  mixed?: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
  "aria-label": string;
  id?: string;
  "data-testid"?: string;
}

const LAYOUT_GLYPHS: Record<AlignmentAxis, Record<AlignmentGlyph, LucideIcon>> = {
  horizontal: {
    start: AlignStartVerticalIcon,
    center: AlignCenterVerticalIcon,
    end: AlignEndVerticalIcon,
    fill: PhosphorArrowsOutLineHorizontalIcon,
    justify: PhosphorTextAlignJustifyIcon,
  },
  vertical: {
    start: AlignStartHorizontalIcon,
    center: AlignCenterHorizontalIcon,
    end: AlignEndHorizontalIcon,
    fill: PhosphorArrowsOutLineVerticalIcon,
    justify: PhosphorArrowsOutLineVerticalIcon,
  },
};

const TEXT_GLYPHS: Record<AlignmentGlyph, LucideIcon> = {
  start: PhosphorTextAlignLeftIcon,
  center: PhosphorTextAlignCenterIcon,
  end: PhosphorTextAlignRightIcon,
  fill: PhosphorTextAlignJustifyIcon,
  justify: PhosphorTextAlignJustifyIcon,
};

/** The icon an alignment option shows. */
function alignmentGlyphIcon(axis: AlignmentAxis, glyph: AlignmentGlyph, variant: "layout" | "text" = "layout"): LucideIcon {
  return variant === "text" && axis === "horizontal" ? TEXT_GLYPHS[glyph] : LAYOUT_GLYPHS[axis][glyph];
}

/**
 * Unreal-style alignment buttons: one icon toggle per option, exactly one pressed, a tooltip each and no text. Arrow
 * keys move between options. An unset value shows the option it inherits dimmed; a mixed selection presses none.
 */
export function AlignmentControl({
  axis,
  variant = "layout",
  options,
  value,
  inheritedValue,
  mixed = false,
  disabled = false,
  onChange,
  "aria-label": ariaLabel,
  id,
  "data-testid": testId,
}: AlignmentControlProps) {
  const inheritedId = useId();
  const pressed = !mixed && value !== null ? [value] : [];
  const inherited = !mixed && value === null ? inheritedValue : undefined;
  return (
    <>
      <ToggleGroup
        id={id}
        variant="outline"
        size="sm"
        spacing={0}
        className="w-full"
        value={pressed}
        disabled={disabled}
        onValueChange={(next) => {
          // Pressing the chosen option again keeps it: exactly one is always chosen.
          const picked = next.find((entry) => !pressed.includes(entry));
          if (typeof picked === "string") onChange(picked);
        }}
        aria-label={ariaLabel}
        data-mixed={mixed || undefined}
        data-testid={testId}
      >
        {options.map((option) => {
          const Icon = alignmentGlyphIcon(axis, option.glyph, variant);
          const isInherited = option.value === inherited;
          return (
            <Tooltip key={option.value}>
              <TooltipTrigger
                render={
                  <ToggleGroupItem
                    value={option.value}
                    aria-label={option.label}
                    aria-describedby={isInherited ? inheritedId : undefined}
                    data-inherited={isInherited || undefined}
                    className={cn(
                      "min-w-0 flex-1 px-0 pointer-coarse:min-h-[var(--touch-control)]",
                      // The inherited option reads as chosen, but faintly: it is what unset resolves to.
                      "data-inherited:border-primary/40 data-inherited:bg-accent/40 data-inherited:text-muted-foreground",
                    )}
                    data-testid={testId ? `${testId}-${option.value}` : undefined}
                  />
                }
              >
                <Icon aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent>{isInherited ? `${option.label} (Inherited)` : option.label}</TooltipContent>
            </Tooltip>
          );
        })}
      </ToggleGroup>
      {inherited !== undefined ? <span id={inheritedId} className="sr-only">Inherited</span> : null}
    </>
  );
}

export interface AnchorGridOption {
  value: string;
  /** Title Case name ("Top Left"): the cell's accessible name and tooltip. */
  label: string;
  /**
   * The anchor the cell draws, as fractions of its box (X from the left, Y from the top): a point where `min` equals
   * `max`, else a line or the whole box between them. Without it the cell draws a plain point mark.
   */
  mark?: { min: readonly [number, number]; max: readonly [number, number] };
}

export interface AnchorGridControlProps {
  /**
   * The cells row by row from the top-left: nine points (Top Left, Top Center, … Bottom Right) in 3 columns, or Unreal's
   * sixteen Canvas anchor presets in 4.
   */
  options: readonly AnchorGridOption[];
  /** 3 (default) or 4 cells per row. */
  columns?: 3 | 4;
  /** The chosen point; `null` (or a value no cell has) presses none. */
  value: string | null;
  /** A multi-selection whose values differ: no cell is pressed. */
  mixed?: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
  "aria-label": string;
  id?: string;
  "data-testid"?: string;
}

/** The cell an arrow, Home or End key moves to from `index` in a square grid of `columns`; the edges stop, as Unreal's grid does. */
function anchorGridTarget(index: number, key: string, columns: number): number | null {
  const row = Math.floor(index / columns), column = index % columns, last = columns - 1;
  const at = (r: number, c: number) => Math.min(last, Math.max(0, r)) * columns + Math.min(last, Math.max(0, c));
  switch (key) {
    case "ArrowLeft": return at(row, column - 1);
    case "ArrowRight": return at(row, column + 1);
    case "ArrowUp": return at(row - 1, column);
    case "ArrowDown": return at(row + 1, column);
    case "Home": return at(row, 0);
    case "End": return at(row, last);
    default: return null;
  }
}

/** A cell's anchor mark: a point, or a bar or box over the span its anchors stretch across, inside a small frame. */
function AnchorMark({ mark }: { mark: NonNullable<AnchorGridOption["mark"]> }) {
  const [minX, minY] = mark.min, [maxX, maxY] = mark.max;
  // A point is 4 px across; a stretched axis spans its anchors.
  const point = 4;
  const style = {
    left: `calc(${minX * 100}% - ${maxX > minX ? 0 : point / 2}px)`,
    top: `calc(${minY * 100}% - ${maxY > minY ? 0 : point / 2}px)`,
    width: maxX > minX ? `${(maxX - minX) * 100}%` : `${point}px`,
    height: maxY > minY ? `${(maxY - minY) * 100}%` : `${point}px`,
  };
  return (
    <span aria-hidden="true" className="relative size-3 rounded-[1px] border border-muted-foreground/40">
      <span
        className="absolute rounded-[1px] bg-muted-foreground/70 group-aria-pressed/toggle:bg-primary"
        style={style}
      />
    </span>
  );
}

/**
 * Unreal-style anchor grid: a compact 3 × 3 (nine points) or 4 × 4 (Canvas anchor presets) of toggle cells, each a
 * small mark (the chosen one filled), at most one pressed, named and tooltipped by its label. Arrow keys move focus in
 * two dimensions (Home and End along the row); Enter or Space picks. A mixed selection, or a value no cell has, presses none.
 */
export function AnchorGridControl({
  options,
  columns = 3,
  value,
  mixed = false,
  disabled = false,
  onChange,
  "aria-label": ariaLabel,
  id,
  "data-testid": testId,
}: AnchorGridControlProps) {
  const cells = useRef<Array<HTMLButtonElement | null>>([]);
  const [focused, setFocused] = useState<number | null>(null);
  const chosen = mixed ? -1 : options.findIndex((option) => option.value === value);
  // One tab stop: the focused cell, else the chosen one, else the centre.
  const tabStop = focused ?? (chosen >= 0 ? chosen : Math.floor(options.length / 2));
  return (
    <div
      id={id}
      role="group"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      data-mixed={mixed || undefined}
      data-testid={testId}
      className={cn("grid w-fit shrink-0 overflow-hidden rounded-[min(var(--radius-md),10px)] border border-input",
        // Cells narrow in a field too small for whole touch cells, rather than lie over each other.
        columns === 4 ? "grid-cols-4 pointer-coarse:grid-cols-[repeat(4,minmax(0,var(--touch-control)))]"
          : "grid-cols-3 pointer-coarse:grid-cols-[repeat(3,minmax(0,var(--touch-control)))]")}
      onKeyDown={(event) => {
        const from = cells.current.findIndex((cell) => cell === event.target);
        const to = from < 0 ? null : anchorGridTarget(from, event.key, columns);
        if (to === null) return;
        event.preventDefault();
        cells.current[to]?.focus();
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(null);
      }}
    >
      {options.map((option, index) => {
        const isChosen = index === chosen;
        return (
          <Tooltip key={option.value}>
            <TooltipTrigger
              render={
                <Toggle
                  ref={(cell: HTMLButtonElement | null) => { cells.current[index] = cell; }}
                  size="sm"
                  pressed={isChosen}
                  disabled={disabled}
                  tabIndex={index === tabStop ? 0 : -1}
                  onFocus={() => setFocused(index)}
                  // Pressing the chosen cell again keeps it: exactly one is always chosen.
                  onPressedChange={() => { if (!isChosen) onChange(option.value); }}
                  aria-label={option.label}
                  className={cn(
                    "size-5 min-w-0 rounded-none border-0 p-0 hover:bg-muted aria-pressed:bg-accent",
                    "focus-visible:z-10 focus-visible:ring-inset pointer-coarse:h-[var(--touch-control)] pointer-coarse:w-full",
                  )}
                  data-testid={testId ? `${testId}-${option.value}` : undefined}
                />
              }
            >
              {option.mark ? <AnchorMark mark={option.mark} /> : (
                // A plain mark per point; the chosen one is larger and filled with the primary colour.
                <span
                  aria-hidden="true"
                  className="size-1 rounded-[1px] bg-muted-foreground/50 group-aria-pressed/toggle:size-2 group-aria-pressed/toggle:bg-primary"
                />
              )}
            </TooltipTrigger>
            <TooltipContent>{option.label}</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

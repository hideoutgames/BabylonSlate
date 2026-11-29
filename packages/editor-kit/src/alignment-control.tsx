import { useId } from "react";
import {
  AlignCenterHorizontalIcon,
  AlignCenterVerticalIcon,
  AlignEndHorizontalIcon,
  AlignEndVerticalIcon,
  AlignStartHorizontalIcon,
  AlignStartVerticalIcon,
  StretchHorizontalIcon,
  StretchVerticalIcon,
  TextAlignCenterIcon,
  TextAlignEndIcon,
  TextAlignJustifyIcon,
  TextAlignStartIcon,
  type LucideIcon,
} from "lucide-react";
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
    fill: StretchHorizontalIcon,
    justify: TextAlignJustifyIcon,
  },
  vertical: {
    start: AlignStartHorizontalIcon,
    center: AlignCenterHorizontalIcon,
    end: AlignEndHorizontalIcon,
    fill: StretchVerticalIcon,
    justify: StretchVerticalIcon,
  },
};

const TEXT_GLYPHS: Record<AlignmentGlyph, LucideIcon> = {
  start: TextAlignStartIcon,
  center: TextAlignCenterIcon,
  end: TextAlignEndIcon,
  fill: TextAlignJustifyIcon,
  justify: TextAlignJustifyIcon,
};

/** The icon an alignment option shows. */
export function alignmentGlyphIcon(axis: AlignmentAxis, glyph: AlignmentGlyph, variant: "layout" | "text" = "layout"): LucideIcon {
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
                      "min-w-0 flex-1 px-0 pointer-coarse:min-h-[var(--touch-target)]",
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

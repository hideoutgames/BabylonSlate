import { useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";
import { cn } from "@haptic/ui/lib/utils";
import { endFieldEdit, escapeIsDialogs } from "./keyboard-focus";
import { NumericDragField } from "./numeric-drag-field";
import { stripNumberUnit } from "./number-units";
import { MIXED_VALUES_MARK } from "./numeric-expression";
import { SelectAllInput } from "./select-all-input";
import { useDraftFlush } from "./text-draft";
import {
  applyMarginEntry,
  clampMargin,
  formatMarginValue,
  MARGIN_SIDES,
  parseMarginInput,
  shownMarginSides,
  withMarginSide,
  type MarginValue,
} from "./margin-values";

export interface MarginFieldProps {
  id?: string;
  /** The row's name; each side is named `<name> Left` and so on. */
  "aria-label": string;
  /** Left, Top, Right, Bottom. */
  value: MarginValue;
  /** Per side: the selected items' values differ there. */
  mixedSides?: readonly boolean[];
  /**
   * A multi-selection's own values, `value`'s first. With `onItemValuesChange`, a side edit sets that side on every
   * item and keeps each item's other sides (a mixed side scrubs and types from each item's own value).
   */
  itemValues?: readonly MarginValue[];
  onItemValuesChange?: (values: MarginValue[]) => void;
  onItemValuesCommit?: (values: MarginValue[]) => void;
  min?: number;
  max?: number;
  sensitivity?: number;
  precision?: number;
  /**
   * A short unit (`px`) shown after each side's value and accepted when typed after any value. The combined field shows
   * none, so its four values stay readable at the Inspector's width: its row names the unit after its label.
   */
  unit?: string;
  disabled?: boolean;
  /** Every live change; the combined field sets all four sides on every item. */
  onChange: (value: MarginValue) => void;
  /** Once per finished edit (an Enter or blur, a scrub's end) with the final value: one undo step. */
  onCommit?: (value: MarginValue) => void;
  /** Remembers the open state for the editor session under this key (the row id), so it survives a reselect. */
  expansionKey?: string;
  defaultExpanded?: boolean;
  "data-testid"?: string;
}

/** Which keyed margin fields are open, for the editor session. */
const sessionExpanded = new Map<string, boolean>();

/**
 * Four sides in one input (`0.15, 0, 0, 0.13`) with a chevron that opens a number field per side beneath it. The
 * combined text follows FMargin's rules (`parseMarginInput`): one value sets all four, two set Left/Right then
 * Top/Bottom, four are Left, Top, Right, Bottom; anything else is rejected and the value stays. A multi-selection
 * shows each side it shares and the mixed mark on each it does not (`0.15, —, 0, —`); a four-value entry keeps every
 * item's own value on a side left (or typed) as the mark.
 */
export function MarginField({
  id,
  "aria-label": name,
  value,
  mixedSides,
  itemValues,
  onItemValuesChange,
  onItemValuesCommit,
  min,
  max,
  sensitivity,
  precision,
  unit,
  disabled = false,
  onChange,
  onCommit,
  expansionKey,
  defaultExpanded = false,
  "data-testid": testId,
}: MarginFieldProps) {
  const [expanded, setExpandedState] = useState(() => (expansionKey ? sessionExpanded.get(expansionKey) : undefined) ?? defaultExpanded);
  const setExpanded = (open: boolean) => {
    if (expansionKey) sessionExpanded.set(expansionKey, open);
    setExpandedState(open);
  };
  const [draft, setDraft] = useState<string | null>(null);
  /** Enter and Escape already finished the edit, so the blur they cause does nothing more. */
  const finishedRef = useRef(false);
  const sidesId = useId();
  const mixed = mixedSides?.some(Boolean) === true;
  const items = itemValues && itemValues.length > 1 && onItemValuesChange ? itemValues : undefined;
  const parse = (text: string) => parseMarginInput(stripNumberUnit(text, unit), shownMarginSides(value, precision, mixedSides));
  const invalid = draft !== null && parse(draft) === null;

  const submit = (text: string): boolean => {
    const parsed = parse(text);
    if (!parsed) return false;
    const same = (a: MarginValue, b: MarginValue) => a.every((side, index) => side === b[index]);
    if (items && parsed.includes(null)) {
      // A kept side stays each item's own; only the sides given change, on every item.
      const next = items.map((item) => clampMargin(applyMarginEntry(parsed, item), min, max));
      if (next.every((item, index) => same(item, items[index]!))) return true;
      onItemValuesChange!(next);
      onItemValuesCommit?.(next);
      return true;
    }
    const next = clampMargin(applyMarginEntry(parsed, value), min, max);
    // Retyping the shown value is no edit.
    if (!mixed && same(next, value)) return true;
    onChange(next);
    onCommit?.(next);
    return true;
  };
  // Save All applies four sides still being typed as leaving the field does; a rejected entry gets its value back.
  useDraftFlush(() => {
    if (finishedRef.current || draft === null) return false;
    const applied = submit(draft);
    setDraft(null);
    return applied;
  });
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || escapeIsDialogs(event, draft !== null)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finishedRef.current = true;
      setDraft(null);
      endFieldEdit(event.currentTarget);
    } else if (event.key === "Enter") {
      event.preventDefault();
      // A rejected entry stays in the field, marked invalid, so it can be corrected.
      if (draft === null || submit(draft)) {
        finishedRef.current = true;
        setDraft(null);
        endFieldEdit(event.currentTarget);
      }
    }
  };

  const side = (index: number) => {
    const label = MARGIN_SIDES[index]!;
    const sideMixed = mixedSides?.[index] === true;
    const sideItems = items?.map((item) => item[index]!);
    const eachItem = (next: (item: MarginValue) => number) => items!.map((item) => withMarginSide(item, index, next(item)));
    return [
      <span key={`${label}-label`} aria-hidden="true" className="text-xs text-muted-foreground">{label}</span>,
      <NumericDragField
        key={label}
        aria-label={`${name} ${label}`}
        value={value[index]!}
        mixed={sideMixed}
        // A side field is too narrow for Mixed Values: it shows the combined field's mark (and takes it in sums).
        mixedLabel={MIXED_VALUES_MARK}
        itemValues={sideMixed ? sideItems : undefined}
        onItemsChange={sideMixed && items ? (values) => onItemValuesChange!(items.map((item, at) => withMarginSide(item, index, values[at]!))) : undefined}
        onItemsEnd={sideMixed && items ? (values) => onItemValuesCommit?.(items.map((item, at) => withMarginSide(item, index, values[at]!))) : undefined}
        min={min}
        max={max}
        sensitivity={sensitivity}
        precision={precision}
        unit={unit}
        disabled={disabled}
        onChange={(next) => {
          // Several items keep their own other sides; one item edits its value.
          if (items) onItemValuesChange!(eachItem(() => next));
          else onChange(withMarginSide(value, index, next));
        }}
        onDragEnd={(next) => {
          if (items) onItemValuesCommit?.(eachItem(() => next));
          else onCommit?.(withMarginSide(value, index, next));
        }}
        data-testid={testId ? `${testId}-${label.toLowerCase()}` : undefined}
      />,
    ];
  };

  return (
    <div className="flex min-w-0 flex-col gap-1" data-slot="margin-field" data-testid={testId ? `${testId}-field` : undefined}>
      <div className="flex min-w-0 items-center gap-1">
        {/* No unit inside: four values and their separators need the whole width (the row's label names the unit). */}
        <div className="relative flex min-w-0 flex-1">
          <SelectAllInput
            id={id}
            type="text"
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            className="h-[var(--chrome-row,28px)] min-h-[var(--chrome-row,28px)] min-w-0 flex-1 rounded-md px-1.5 py-0 text-xs tabular-nums md:text-xs"
            aria-label={name}
            aria-invalid={invalid || undefined}
            disabled={disabled}
            value={draft ?? formatMarginValue(value, precision, mixedSides)}
            onChange={(event) => {
              finishedRef.current = false;
              setDraft(event.target.value);
            }}
            onKeyDown={onKeyDown}
            onBlur={() => {
              // Leaving commits a valid entry; a rejected one gives the field its value back.
              if (!finishedRef.current && draft !== null) submit(draft);
              finishedRef.current = false;
              setDraft(null);
            }}
            data-testid={testId}
          />
        </div>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground pointer-coarse:size-[var(--touch-control)]"
                aria-label={`${name} Sides`}
                aria-expanded={expanded}
                aria-controls={sidesId}
                onClick={() => setExpanded(!expanded)}
                data-testid={testId ? `${testId}-toggle` : undefined}
              />
            }
          >
            <ChevronDownIcon aria-hidden="true" className={cn("transition-transform", expanded && "rotate-180")} />
          </TooltipTrigger>
          <TooltipContent>{expanded ? "Hide Sides" : "Show Sides"}</TooltipContent>
        </Tooltip>
      </div>
      {expanded ? (
        <div
          id={sidesId}
          role="group"
          aria-label={`${name} Sides`}
          // The control column's full width: a narrow fixed label column, then each side's field to the row's right edge.
          className="grid min-w-0 grid-cols-[2.75rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1"
        >
          {MARGIN_SIDES.flatMap((_, index) => side(index))}
        </div>
      ) : null}
    </div>
  );
}

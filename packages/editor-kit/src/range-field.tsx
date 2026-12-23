import { useId, useRef, useState } from "react";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import { cn } from "@haptic/ui/lib/utils";
import { NumericDragField } from "./numeric-drag-field";
import { AXES, applyEdit, endsOf, formatRangeSummary, toValue, type Ends, type RangeFieldKind, type RangeFieldValue } from "./range-values";
import { MIXED_VALUES_LABEL } from "./numeric-expression";

export interface RangeFieldProps {
  kind: RangeFieldKind;
  value: RangeFieldValue;
  /** Every live change, Min never above Max. */
  onChange: (value: RangeFieldValue) => void;
  /** Once per finished scrub or typed edit, with the final value (one undo entry). */
  onCommit?: (value: RangeFieldValue) => void;
  /**
   * A multi-selection's own ranges, `value`'s first. With `onItemValuesChange` an edit of a `mixed` range changes
   * that end of each, keeps their other values and is reported here instead of `onChange` / `onCommit`.
   */
  itemValues?: readonly RangeFieldValue[];
  onItemValuesChange?: (values: RangeFieldValue[]) => void;
  onItemValuesCommit?: (values: RangeFieldValue[]) => void;
  "aria-label": string;
  /** Shown after each value (`deg` shows `°`). */
  unit?: string;
  min?: number;
  max?: number;
  sensitivity?: number;
  disabled?: boolean;
  mixed?: boolean;
  /** Vector and rotator ranges only: start expanded. */
  defaultExpanded?: boolean;
  "data-testid"?: string;
}

/**
 * Min – Max editor for a range. Int and Float ranges edit in the row; Vector2, Vector and Rotator
 * ranges show a one-line summary that expands to a Min – Max pair per axis. Min is always at most Max.
 */
export function RangeField({
  kind, value, onChange, onCommit, itemValues, onItemValuesChange, onItemValuesCommit, "aria-label": ariaLabel, unit, min, max, sensitivity, disabled, mixed,
  defaultExpanded = false, "data-testid": testId,
}: RangeFieldProps) {
  const axes = AXES[kind];
  const [expanded, setExpanded] = useState(defaultExpanded);
  const editorId = useId();
  const items = itemValues && itemValues.length > 1 && onItemValuesChange ? itemValues : undefined;
  /** The range (and each item's) where the live edit began; every edit clears it when it ends, however it ends. */
  const baseline = useRef<{ value: Ends; items?: Ends[] } | null>(null);
  const current = endsOf(kind, value);
  const integer = kind === "int";
  const fieldUnit = unit === "deg" || kind === "rotator" ? "°" : unit;

  const begin = () => (baseline.current ??= { value: current, items: items?.map((item) => endsOf(kind, item)) });
  const change = (axis: number, end: "min" | "max", next: number) => {
    onChange(toValue(kind, applyEdit(begin().value, axis, end, next, integer, false)));
  };
  const commit = (axis: number, end: "min" | "max", next: number, source: "drag" | "typed") => {
    const start = begin().value;
    baseline.current = null;
    const final = toValue(kind, applyEdit(start, axis, end, next, integer, source === "typed"));
    if (JSON.stringify(final) !== JSON.stringify(value)) onChange(final);
    onCommit?.(final);
  };

  const editItems = (axis: number, end: "min" | "max", next: readonly number[], typed: boolean) =>
    (begin().items ?? []).map((start, index) => toValue(kind, applyEdit(start, axis, end, next[index]!, integer, typed)));
  const commitItems = (axis: number, end: "min" | "max", next: readonly number[], source: "drag" | "typed") => {
    const final = editItems(axis, end, next, source === "typed");
    baseline.current = null;
    onItemValuesChange?.(final);
    onItemValuesCommit?.(final);
  };
  const cancel = (source: "drag" | "typed") => {
    const start = baseline.current;
    baseline.current = null;
    if (start?.items) {
      const restored = start.items.map((item) => toValue(kind, item));
      onItemValuesChange?.(restored);
      if (source === "drag") onItemValuesCommit?.(restored);
      return;
    }
    const restored = start ? toValue(kind, start.value) : value;
    if (start) onChange(restored);
    // A cancelled scrub still ends its gesture, on the range it began with.
    if (source === "drag") onCommit?.(restored);
  };

  const pair = (axis: number, label: string, prefix: string) => (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1">
      {(["min", "max"] as const).map((end, index) => {
        const field = (
          <NumericDragField
            key={end}
            label={index === 0 ? label : undefined}
            accent={axes[axis]?.accent}
            aria-label={`${prefix} ${end === "min" ? "Min" : "Max"}`}
            value={(end === "min" ? current.min : current.max)[axis]!}
            mixed={mixed}
            itemValues={items?.map((item) => endsOf(kind, item)[end][axis]!)}
            onItemsChange={items && ((next) => onItemValuesChange!(editItems(axis, end, next, false)))}
            onItemsEnd={(next, source) => commitItems(axis, end, next, source)}
            min={min}
            max={max}
            precision={integer ? 0 : undefined}
            sensitivity={sensitivity ?? (integer ? 0.1 : undefined)}
            unit={fieldUnit}
            disabled={disabled}
            onChange={(next) => change(axis, end, next)}
            onDragEnd={(next, source) => commit(axis, end, next, source)}
            onCancel={cancel}
            data-testid={testId ? `${testId}-${axes[axis] ? `${axes[axis].key}-` : ""}${end}` : undefined}
          />
        );
        return index === 0 ? field : [<span key="dash" aria-hidden="true" className="text-xs text-muted-foreground">{"–"}</span>, field];
      })}
    </div>
  );

  if (axes.length === 0) return <div data-testid={testId}>{pair(0, "", ariaLabel)}</div>;
  return (
    <div className="flex min-w-0 flex-col gap-1" data-testid={testId}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-full min-w-0 justify-between gap-2 font-normal tabular-nums pointer-coarse:min-h-[var(--touch-control)]"
        aria-expanded={expanded}
        aria-controls={editorId}
        aria-label={`${ariaLabel}, ${formatRangeSummary(kind, value, kind === "rotator" ? "deg" : unit)}`}
        onClick={() => setExpanded((open) => !open)}
        data-testid={testId ? `${testId}-toggle` : undefined}
      >
        <span className="min-w-0 truncate">{mixed ? MIXED_VALUES_LABEL : formatRangeSummary(kind, value, kind === "rotator" ? "deg" : unit)}</span>
        <ChevronDownIcon data-icon="inline-end" className={cn("text-muted-foreground", expanded && "rotate-180")} />
      </Button>
      {expanded ? (
        <div id={editorId} className="flex min-w-0 flex-col gap-1">
          {axes.map((axis, index) => <div key={axis.key}>{pair(index, axis.label, `${ariaLabel} ${axis.label}`)}</div>)}
        </div>
      ) : null}
    </div>
  );
}

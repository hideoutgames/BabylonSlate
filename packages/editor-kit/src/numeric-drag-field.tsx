import { useCallback, useId, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { FieldDescription, FieldError } from "@haptic/ui/components/field";
import { GripVerticalIcon } from "lucide-react";
import { cn } from "@haptic/ui/lib/utils";
import { endFieldEdit, escapeIsDialogs } from "./keyboard-focus";
import {
  evaluateNumericExpression,
  formatNumericDisplay,
  MIXED_VALUES_LABEL,
} from "./numeric-expression";
import { selectInputContents, useSelectAllOnActivate } from "./select-all-on-activate";
import { stripNumberUnit, withNumberUnit } from "./number-units";
import { scrubSnapStrength, scrubValue } from "./numeric-scrub";
import { useDraftFlush } from "./text-draft";

export interface NumericDragFieldProps {
  /** Visual scrub-handle text (axis letter). Omit for a compact unlabeled handle. */
  label?: string;
  id?: string;
  "aria-label"?: string;
  value: number;
  /** Different selected values; `value` remains the scrub/expression baseline. */
  mixed?: boolean;
  /**
   * No value is set and none stands in for it: the field is blank until one is typed or scrubbed, which starts from
   * `value`. A typed `value` is sent as any other.
   */
  empty?: boolean;
  /**
   * An edit that began `empty` is cancelled, or ends with its text deleted, after it sent a value: there is none again.
   * Fired in place of `onChange` with the starting value, `onCancel` and `onDragEnd`.
   */
  onEmpty?: () => void;
  /**
   * A multi-selection's own values, `value`'s first. With `onItemsChange` a
   * mixed field shows `Mixed Values` as its text, and typing or scrubbing
   * changes each item from its own value: `Mixed Values+4` adds 4 to each,
   * `*2` doubles each, a plain number sets them all.
   */
  itemValues?: readonly number[];
  /**
   * What a mixed field shows (its text with `itemValues`, else its placeholder): `Mixed Values` by default, or the
   * short `MIXED_VALUES_MARK` where that phrase cannot fit. Either stands for each item's own value in an expression.
   */
  mixedLabel?: string;
  /** Per-item values for every live change of a mixed field with `itemValues`; replaces `onChange` there. */
  onItemsChange?: (values: number[]) => void;
  /** Per-item end of a scrub or typed edit (see `onDragEnd`). */
  onItemsEnd?: (values: number[], source: "drag" | "typed") => void;
  /** Which of `itemValues` stand for an item without a value (`empty`). */
  emptyItems?: readonly boolean[];
  /**
   * Puts each item back as a cancelled edit began, in place of the `onItemsChange` that sends the starting values:
   * `empty` are the items that had none. A field with `emptyItems` needs it.
   */
  onItemsRestore?: (values: number[], empty: readonly boolean[]) => void;
  /** World units (or degrees) per pixel of horizontal drag. */
  sensitivity?: number;
  /** Maximum displayed decimal places while idle; stored values are never rounded. */
  precision?: number;
  min?: number;
  max?: number;
  /** Additional constraints: a typed edit that ends on a value one refuses puts back the value from before it. */
  validate?: (value: number) => string | undefined;
  disabled?: boolean;
  /**
   * Keeps typed and scrubbed values in the field and sends `onChange` once,
   * when the edit ends; Escape sends nothing. For a value whose change cannot
   * be taken back by the next one: typing 128 over a map's width must not
   * crop it to 1 on the way.
   */
  commitOnEnd?: boolean;
  onChange: (value: number) => void;
  /**
   * Fired once per scrub and once per submitted typed edit, so callers can
   * commit one undo entry. An edit that is cancelled or ends refused does not
   * fire it. `source` says whether a scrub or a typed edit ended.
   */
  onDragEnd?: (value: number, source: "drag" | "typed") => void;
  /**
   * Fired instead when an edit is cancelled (Escape, a draft that ends on text
   * that is no number or a value `validate` refuses, a scrub the platform took),
   * in place of the `onChange` that sends
   * the starting value back. A caller that keeps where the edit began, or a
   * draft of its own, restores and drops it here; every edit ends in exactly
   * one of `onDragEnd`, `onItemsEnd` and this, or sent nothing. Never with
   * `commitOnEnd`, which has nothing to take back.
   */
  onCancel?: (source: "drag" | "typed") => void;
  /** Axis color token: X red, Y green, Z blue. */
  accent?: "x" | "y" | "z";
  /** Shown after the value while idle (`45°`); typing it is optional. */
  unit?: string;
  "data-testid"?: string;
}

/** Decimal places of a value being edited: enough for any typed one, short of arithmetic noise. */
const EDITED_PRECISION = 6;

function clamp(value: number, min?: number, max?: number): number {
  let next = value;
  if (typeof min === "number") next = Math.max(min, next);
  if (typeof max === "number") next = Math.min(max, next);
  return next;
}

/**
 * Touch-first numeric entry: drag the label to scrub, tap the field to type.
 * Scrubs report their end so one gesture coalesces into one undo entry.
 */
export function NumericDragField({
  label,
  id,
  "aria-label": ariaLabel,
  value,
  mixed = false,
  empty = false,
  onEmpty,
  itemValues,
  mixedLabel = MIXED_VALUES_LABEL,
  onItemsChange,
  onItemsEnd,
  emptyItems,
  onItemsRestore,
  sensitivity = 0.01,
  precision = 2,
  min,
  max,
  validate,
  disabled = false,
  commitOnEnd = false,
  onChange,
  onDragEnd,
  onCancel,
  accent,
  unit,
  "data-testid": testId,
}: NumericDragFieldProps) {
  const evaluate = (raw: string, baseline: number) =>
    evaluateNumericExpression(stripNumberUnit(raw, unit), baseline);
  // A mixed multi-selection edits each item from its own value.
  const perItem = mixed && itemValues && itemValues.length > 1 && onItemsChange ? itemValues : undefined;
  const itemBaselinesRef = useRef<readonly number[]>(perItem ?? []);
  /** Each item's result, or undefined when one of them does not evaluate or is out of range. */
  const evaluateItems = (raw: string, clampValues: boolean): number[] | undefined => {
    const values: number[] = [];
    for (const baseline of itemBaselinesRef.current) {
      const parsed = evaluate(raw, baseline);
      if (parsed === undefined) return undefined;
      const next = clamp(parsed, min, max);
      if ((!clampValues && next !== parsed) || validate?.(next)) return undefined;
      values.push(next);
    }
    return values;
  };
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startValue: number;
    latest: number;
    /** Whether this scrub has moved the value. */
    sent: boolean;
    /** A mixed multi-selection's latest per-item values. */
    items?: number[];
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  /** The scrubbed value a `commitOnEnd` field shows until the scrub ends. */
  const [scrubbed, setScrubbed] = useState<number | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  // Idle fields round; a focused one shows the value itself, so an edit of one digit keeps the others.
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    // The exact text replaced what the activation selected.
    if (focused && inputRef.current) selectInputContents(inputRef.current);
  }, [focused]);
  // It describes the value put back, so it goes once that value is changed from elsewhere.
  const [storedError, setStoredError] = useState<{ message: string; value: number } | null>(null);
  const error = storedError && Object.is(storedError.value, value) ? storedError.message : null;
  const setError = (message: string | null) => setStoredError(message === null ? null : { message, value: baselineRef.current });
  // The clamping note describes the value its commit produced, so it shows only
  // while the field still shows that value (an Undo or a new selection drops it).
  const [notice, setNotice] = useState<{ message: string; value: number } | null>(null);
  const noticeMessage = notice && notice.value === value ? notice.message : null;
  const errorId = useId();
  const baselineRef = useRef(value);
  const cancelledRef = useRef(false);
  /** Whether the edit began `empty`, and which items did (`emptyItems`). */
  const startedEmptyRef = useRef(false);
  const startedEmptyItemsRef = useRef<readonly boolean[]>([]);
  /** The last typed value already sent through `onChange` in this edit. */
  const liveRef = useRef<number | undefined>(undefined);
  const selectAll = useSelectAllOnActivate();

  /** Takes back what a typed edit sent. */
  const restoreTyped = () => {
    if (commitOnEnd) return;
    if (startedEmptyRef.current && onEmpty) {
      if (liveRef.current !== undefined) onEmpty();
      return;
    }
    if (onCancel) onCancel("typed");
    else if (itemBaselinesRef.current.length > 1 && onItemsChange) {
      const start = [...itemBaselinesRef.current], none = startedEmptyItemsRef.current;
      if (onItemsRestore && none.includes(true)) onItemsRestore(start, none);
      else onItemsChange(start);
    }
    else onChange(baselineRef.current);
  };

  /** Ends a typed edit as leaving the field does; returns whether it ended one. */
  const finishTyped = (): boolean => {
    if (draft === null) return false;
    if (startedEmptyRef.current && draft.trim() === "") {
      restoreTyped();
      liveRef.current = undefined;
      setDraft(null);
      setError(null);
      return false;
    }
    if (itemBaselinesRef.current.length > 1 && onItemsChange) {
      const values = evaluateItems(draft, true);
      if (values) {
        onItemsChange(values);
        onItemsEnd?.(values, "typed");
      } else {
        setError("Invalid expression. Restored the previous values.");
        restoreTyped();
      }
      setDraft(null);
      return values !== undefined;
    }
    const parsed = evaluate(draft, baselineRef.current);
    const next = parsed === undefined ? undefined : clamp(parsed, min, max);
    const validationError = next === undefined ? undefined : validate?.(next);
    const live = liveRef.current;
    setDraft(null);
    // Typing sends each value on the way: one that ends refused takes them back, never keeping part of what was typed.
    if (next === undefined || validationError) {
      setError(validationError ? `${validationError} Restored the previous value.` : "Invalid expression. Restored the previous value.");
      if (live !== undefined || onCancel) restoreTyped();
      liveRef.current = undefined;
      return false;
    }
    liveRef.current = undefined;
    if (parsed !== next) setNotice({ message: `Adjusted to ${next} to stay within the allowed range.`, value: next });
    if (next !== value || (startedEmptyRef.current && live === undefined)) onChange(next);
    onDragEnd?.(next, "typed");
    return true;
  };
  // Save All ends a value still being typed as leaving the field does (hosts commit it in `onDragEnd`).
  useDraftFlush(finishTyped);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLSpanElement>) => {
      // Only the primary button or first touch scrubs; a second finger or a
      // right / middle press must not restart the gesture.
      if (disabled || event.button !== 0 || event.isPrimary === false) return;
      setError(null);
      setNotice(null);
      itemBaselinesRef.current = perItem ?? [];
      startedEmptyRef.current = empty;
      startedEmptyItemsRef.current = perItem ? emptyItems ?? [] : [];
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startValue: value,
        latest: value,
        sent: false,
      };
      setDragging(true);
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    [disabled, empty, emptyItems, perItem, value],
  );

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLSpanElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (itemBaselinesRef.current.length > 1 && onItemsChange) {
        // Each item moves by the drag from its own value.
        const delta = event.clientX - drag.startX;
        const values = itemBaselinesRef.current.map((start) =>
          clamp(scrubValue(start, delta, sensitivity, scrubSnapStrength()), min, max));
        if (values.some((next) => validate?.(next))) return;
        if (values[0] === drag.latest && drag.sent) return;
        drag.latest = values[0]!;
        drag.sent = true;
        drag.items = values;
        if (!commitOnEnd) onItemsChange(values);
        return;
      }
      // Round values hold for a few pixels so they are easy to land on.
      const next = clamp(scrubValue(drag.startValue, event.clientX - drag.startX, sensitivity, scrubSnapStrength()), min, max);
      // A move that leaves the value where it is (vertical drift, a clamped
      // end) sends nothing. A mixed field still sends its first move, which
      // gives every selected item the baseline value.
      if (next === drag.latest && (drag.sent || !mixed)) return;
      if (validate?.(next)) return;
      drag.latest = next;
      drag.sent = true;
      if (commitOnEnd) setScrubbed(next);
      else onChange(next);
    },
    [commitOnEnd, max, min, mixed, onChange, onItemsChange, sensitivity, validate],
  );

  const endDrag = useCallback(
    (event: PointerEvent<HTMLSpanElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragRef.current = null;
      setDragging(false);
      setScrubbed(null);
      if (commitOnEnd && drag.sent) {
        if (drag.items) onItemsChange?.(drag.items);
        else if (mixed || drag.latest !== drag.startValue) onChange(drag.latest);
      }
      if (drag.items) onItemsEnd?.(drag.items, "drag");
      else onDragEnd?.(drag.latest, "drag");
    },
    [commitOnEnd, mixed, onChange, onDragEnd, onItemsChange, onItemsEnd],
  );

  // The platform took the pointer (system gesture, palm rejection): restore
  // the starting value and end the gesture with it instead of committing.
  const cancelDrag = useCallback(
    (event: PointerEvent<HTMLSpanElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragRef.current = null;
      setDragging(false);
      setScrubbed(null);
      if (commitOnEnd) return;
      if (startedEmptyRef.current && onEmpty) {
        if (drag.sent) onEmpty();
        return;
      }
      if (onCancel) {
        onCancel("drag");
        return;
      }
      if (drag.items && onItemsChange) {
        const start = [...itemBaselinesRef.current], none = startedEmptyItemsRef.current;
        if (onItemsRestore && none.includes(true)) {
          onItemsRestore(start, none);
          return;
        }
        onItemsChange(start);
        onItemsEnd?.(start, "drag");
        return;
      }
      if (drag.latest !== drag.startValue) onChange(drag.startValue);
      onDragEnd?.(drag.startValue, "drag");
    },
    [commitOnEnd, onCancel, onChange, onDragEnd, onEmpty, onItemsChange, onItemsEnd, onItemsRestore],
  );

  return (
    <div
      className="flex min-w-0 flex-col gap-1"
      data-invalid={Boolean(error) || undefined}
    >
      <div
        className="numeric-drag-field relative flex min-h-[var(--chrome-row,28px)] min-w-0 items-center gap-1"
        data-scalar={!label || undefined}
      >
        <span
          className={cn(
            "shrink-0 touch-none select-none text-[10px] font-semibold",
            disabled ? "cursor-not-allowed opacity-[var(--label-disabled-control-opacity,50%)]" : "cursor-ew-resize",
            label
              ? label.length <= 1
                ? "w-3"
                : null
              : "absolute right-1 inset-y-0 flex w-4 items-center justify-center",
            accent === "x" && "text-axis-x",
            accent === "y" && "text-axis-y",
            accent === "z" && "text-axis-z",
            !accent && "text-muted-foreground",
            dragging && !accent && "text-foreground",
          )}
          data-testid={testId ? `${testId}-scrub` : undefined}
          data-numeric-scrub=""
          title={disabled ? undefined : "Drag to Adjust"}
          aria-hidden="true"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={cancelDrag}
        >
          {label || <GripVerticalIcon className="size-3" />}
        </span>
        <input
          ref={inputRef}
          data-slot="input"
          type="text"
          inputMode="text"
          autoComplete="off"
          spellCheck={false}
          id={id}
          className={cn(
            // A narrow axis cuts Mixed Values with an ellipsis rather than mid-word.
            "h-[var(--chrome-row,28px)] min-h-[var(--chrome-row,28px)] w-full min-w-0 text-ellipsis rounded-md border border-input bg-control px-2 py-0 text-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-[var(--label-disabled-control-opacity,50%)]",
            !label && "pr-6",
          )}
          aria-label={ariaLabel ?? (label || undefined)}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error || noticeMessage ? errorId : undefined}
          data-testid={testId}
          disabled={disabled}
          value={draft ?? (perItem ? mixedLabel : mixed || (empty && scrubbed === null) ? "" : withNumberUnit(formatNumericDisplay(scrubbed ?? value, focused ? Math.max(precision, EDITED_PRECISION) : precision), unit))}
          placeholder={mixed && !perItem ? mixedLabel : undefined}
          onChange={(event) => {
            const raw = event.target.value;
            if (draft === null) {
              baselineRef.current = value;
              startedEmptyRef.current = empty;
              startedEmptyItemsRef.current = perItem ? emptyItems ?? [] : [];
              itemBaselinesRef.current = perItem ?? [];
            }
            setDraft(raw);
            setError(null);
            setNotice(null);
            if (commitOnEnd) return;
            if (itemBaselinesRef.current.length > 1 && onItemsChange) {
              const values = evaluateItems(raw, false);
              if (values) onItemsChange(values);
              return;
            }
            const parsed = evaluate(raw, baselineRef.current);
            if (parsed === undefined) return;
            if (parsed !== clamp(parsed, min, max) || validate?.(parsed)) return;
            onChange(parsed);
            liveRef.current = parsed;
          }}
          onFocus={(event) => {
            setFocused(true);
            selectAll.onFocus(event);
          }}
          onPointerDown={selectAll.onPointerDown}
          onPointerUp={selectAll.onPointerUp}
          onMouseUp={selectAll.onMouseUp}
          onKeyDown={(event) => {
            if (
              event.nativeEvent.isComposing ||
              event.keyCode === 229 ||
              escapeIsDialogs(event, draft !== null)
            )
              return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              cancelledRef.current = true;
              if (draft !== null) restoreTyped();
              liveRef.current = undefined;
              setDraft(null);
              setError(null);
              setNotice(null);
              endFieldEdit(event.currentTarget);
            } else if (event.key === "Enter") {
              event.preventDefault();
              endFieldEdit(event.currentTarget);
            }
          }}
          onBlur={() => {
            setFocused(false);
            selectAll.onBlur();
            if (cancelledRef.current) {
              cancelledRef.current = false;
              return;
            }
            finishTyped();
          }}
        />
      </div>
      {error && <FieldError id={errorId}>{error}</FieldError>}
      {noticeMessage && <FieldDescription id={errorId} role="status">{noticeMessage}</FieldDescription>}
    </div>
  );
}

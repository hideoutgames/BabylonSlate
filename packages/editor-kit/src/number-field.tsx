import {
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentProps,
  type Ref,
} from "react";
import {
  FieldDescription,
  FieldError,
} from "@haptic/ui/components/field";
import { Input } from "@haptic/ui/components/input";
import { endFieldEdit, escapeIsDialogs } from "./keyboard-focus";
import { parseNumberInput } from "./parse-number-input";
import { evaluateNumericExpression } from "./numeric-expression";
import { SelectAllInput } from "./select-all-input";
import { stripNumberUnit, withNumberUnit } from "./number-units";
import { useDraftFlush } from "./text-draft";

export interface NumberFieldProps extends Omit<
  ComponentProps<typeof Input>,
  "type" | "value" | "onChange" | "min" | "max"
> {
  value: number;
  onChange: (value: number) => void;
  /** Enter confirms only valid drafts, after clamping to the configured range. */
  onEnter?: (value: number) => void;
  /**
   * Receives a function that finishes the draft as Enter does: it returns the
   * clamped value, or undefined after explaining an invalid draft and until
   * the next edit. A host confirm button calls it instead of trusting the
   * last live `onChange`.
   */
  finishRef?: Ref<() => number | undefined>;
  min?: number;
  max?: number;
  /** Whole numbers only: drafts and expressions round to the nearest integer. */
  integer?: boolean;
  /** Sends `onChange` once, on Enter, blur or Save All, instead of for every valid draft; see `NumericDragField`. */
  commitOnEnd?: boolean;
  /** Shown after the value (`45°`); typing it is optional. */
  unit?: string;
}

function clamp(value: number, min?: number, max?: number): number {
  let next = value;
  if (typeof min === "number") next = Math.max(min, next);
  if (typeof max === "number") next = Math.min(max, next);
  return next;
}

function inRange(value: number, min?: number, max?: number): boolean {
  if (typeof min === "number" && value < min) return false;
  if (typeof max === "number" && value > max) return false;
  return true;
}

/**
 * Numeric text field that keeps an empty draft while typing.
 * Commits live when the draft is a finite in-range number or expression;
 * Enter / blur clamps an out-of-range draft, and puts back the value from
 * before the edit when the draft is not a number.
 */
export function NumberField({
  value,
  onChange,
  min,
  max,
  integer = false,
  commitOnEnd = false,
  unit,
  onBlur,
  onKeyDown,
  onEnter,
  finishRef,
  ...props
}: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [storedFeedback, setFeedback] = useState<{
    message: string;
    invalid: boolean;
    /** The value an adjustment note describes; the note shows only while the field shows it. */
    value?: number;
  } | null>(null);
  const feedback = storedFeedback && (storedFeedback.value === undefined || storedFeedback.value === value) ? storedFeedback : null;
  const feedbackId = useId();
  const baselineRef = useRef(value);
  const cancelledRef = useRef(false);
  /** The last typed value already sent through `onChange` in this edit. */
  const liveRef = useRef<number | undefined>(undefined);
  /** Takes back what this edit sent. */
  const restore = () => {
    if (liveRef.current !== undefined && liveRef.current !== baselineRef.current) onChange(baselineRef.current);
  };
  const parseExact = (input: string) => {
    const raw = stripNumberUnit(input, unit);
    return parseNumberInput(raw) ?? evaluateNumericExpression(raw, baselineRef.current);
  };
  const parseDraft = (raw: string) => {
    const parsed = parseExact(raw);
    return integer && parsed !== undefined ? Math.round(parsed) : parsed;
  };
  const finishDraft = (): number | undefined => {
    // A rejected draft stays rejected until the next edit, so a confirm button
    // that blurred the field first cannot submit the restored value.
    if (draft === null && feedback?.invalid) return undefined;
    const parsed = parseDraft(draft ?? withNumberUnit(String(value), unit));
    setDraft(null);
    if (parsed === undefined) {
      if (draft !== null) {
        restore();
        setFeedback({
          message:
            "Enter a number or expression. Restored the previous value.",
          invalid: true,
        });
      }
      liveRef.current = undefined;
      return undefined;
    }
    liveRef.current = undefined;
    const next = clamp(parsed, min, max);
    if (next !== parsed)
      setFeedback({
        message: `Adjusted to ${next} to stay within the allowed range.`,
        invalid: false,
        value: next,
      });
    else if (integer && draft !== null && parseExact(draft) !== next)
      setFeedback({ message: `Rounded to ${next}; only whole numbers are allowed.`, invalid: false, value: next });
    if (next !== value) onChange(next);
    return next;
  };
  useImperativeHandle(finishRef, () => finishDraft);
  // Save All finishes a value still being typed as leaving the field does: an out-of-range one is clamped and
  // applied, one that does not parse is restored.
  useDraftFlush(() => {
    if (draft === null) return false;
    const next = finishDraft();
    return next !== undefined && next !== value;
  });

  return (
    <div
      className="flex min-w-0 flex-col gap-1"
      data-invalid={feedback?.invalid || undefined}
    >
      <SelectAllInput
        {...props}
        aria-describedby={
          [props["aria-describedby"], feedback ? feedbackId : undefined]
            .filter(Boolean)
            .join(" ") || undefined
        }
        aria-invalid={feedback?.invalid || props["aria-invalid"]}
        type="text"
        inputMode="text"
        autoComplete="off"
        spellCheck={false}
        min={min}
        max={max}
        value={draft ?? withNumberUnit(String(value), unit)}
        onChange={(event) => {
          const raw = event.target.value;
          if (draft === null) {
            baselineRef.current = value;
            liveRef.current = undefined;
          }
          setDraft(raw);
          setFeedback(null);
          const parsed = parseDraft(raw);
          if (parsed === undefined || commitOnEnd) return;
          if (!inRange(parsed, min, max)) return;
          onChange(parsed);
          liveRef.current = parsed;
        }}
        onBlur={(event) => {
          if (cancelledRef.current) cancelledRef.current = false;
          else finishDraft();
          onBlur?.(event);
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (
            event.defaultPrevented ||
            event.nativeEvent.isComposing ||
            event.keyCode === 229 ||
            escapeIsDialogs(event, draft !== null)
          )
            return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            cancelledRef.current = true;
            if (draft !== null) restore();
            liveRef.current = undefined;
            setDraft(null);
            setFeedback(null);
            endFieldEdit(event.currentTarget);
            return;
          }
          if (event.key !== "Enter") return;
          event.preventDefault();
          if (onEnter) {
            const next = finishDraft();
            if (next !== undefined) onEnter(next);
          } else {
            endFieldEdit(event.currentTarget);
          }
        }}
      />
      {feedback?.invalid ? (
        <FieldError id={feedbackId}>{feedback.message}</FieldError>
      ) : feedback ? (
        <FieldDescription id={feedbackId} role="status">
          {feedback.message}
        </FieldDescription>
      ) : null}
    </div>
  );
}

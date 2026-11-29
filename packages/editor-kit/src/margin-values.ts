import { formatNumericDisplay } from "./numeric-expression";
import { parseNumberInput } from "./parse-number-input";

/** A four-sided inset (margin, padding, nine-slice border) in Left, Top, Right, Bottom order. */
export type MarginValue = [left: number, top: number, right: number, bottom: number];

/** The sides in `MarginValue` order, as the field labels them. */
export const MARGIN_SIDES = ["Left", "Top", "Right", "Bottom"] as const;

/**
 * Parses the combined margin text with Unreal's FMargin rules: one value sets every side; two set Left and Right,
 * then Top and Bottom; four are Left, Top, Right, Bottom. Values are separated by commas and/or whitespace. Any
 * other count, or a part that is not a number, gives `null` (the field keeps its previous value).
 */
export function parseMarginInput(text: string): MarginValue | null {
  const parts = text.trim().split(/[\s,]+/).filter((part) => part !== "");
  const values: number[] = [];
  for (const part of parts) {
    const value = parseNumberInput(part);
    if (value === undefined) return null;
    values.push(value);
  }
  if (values.length === 1) return [values[0]!, values[0]!, values[0]!, values[0]!];
  if (values.length === 2) return [values[0]!, values[1]!, values[0]!, values[1]!];
  if (values.length === 4) return [values[0]!, values[1]!, values[2]!, values[3]!];
  return null;
}

/** Each side kept within `min` and `max`. */
export function clampMargin(value: MarginValue, min?: number, max?: number): MarginValue {
  const clamp = (side: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, side));
  return [clamp(value[0]), clamp(value[1]), clamp(value[2]), clamp(value[3])];
}

/** The four sides as the combined field shows them, `0.15, 0, 0, 0.13`, each formatted as a numeric field shows it. */
export function formatMarginValue(value: MarginValue, precision?: number): string {
  return value.map((side) => formatNumericDisplay(side, precision)).join(", ");
}

/** `value` with one side replaced. */
export function withMarginSide(value: MarginValue, side: number, next: number): MarginValue {
  const copy: MarginValue = [...value];
  copy[side] = next;
  return copy;
}

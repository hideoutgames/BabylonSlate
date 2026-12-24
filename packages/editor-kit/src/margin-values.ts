import { formatNumericDisplay } from "./numeric-expression";
import { parseNumberInput } from "./parse-number-input";

/** A four-sided inset (margin, padding, nine-slice border) in Left, Top, Right, Bottom order. */
export type MarginValue = [left: number, top: number, right: number, bottom: number];

/** The sides in `MarginValue` order, as the field labels them. */
export const MARGIN_SIDES = ["Left", "Top", "Right", "Bottom"] as const;

/**
 * What the combined field shows for a side a multi-selection's items differ on (`0.15, —, 0, —`): one short mark, as
 * four `Mixed Values` would not fit. Typed in a four-value entry, it (or an en dash or a lone hyphen) keeps that side.
 */
export const MARGIN_MIXED_SIDE = "\u2014";
const KEEP_SIDE = new Set([MARGIN_MIXED_SIDE, "\u2013", "-"]);

/** A typed margin: each side a number, or `null` to keep each item's own value there (the mixed mark). */
export type MarginEntry = [left: number | null, top: number | null, right: number | null, bottom: number | null];

/**
 * Parses the combined margin text with Unreal's FMargin rules: one value sets every side; two set Left and Right,
 * then Top and Bottom; four are Left, Top, Right, Bottom. Values are separated by commas and/or whitespace. In a
 * four-value entry a side may be the mixed mark (`MARGIN_MIXED_SIDE`), which keeps it (`null`), and so does a side that
 * still reads as the field shows it (`shown`): the field rounds, and editing one side must not round the others. Any
 * other count, or a part that is not a number, gives `null` (the field keeps its previous value).
 */
export function parseMarginInput(text: string, shown?: readonly (number | undefined)[]): MarginEntry | null {
  const parts = text.trim().split(/[\s,]+/).filter((part) => part !== "");
  const values: Array<number | null> = [];
  for (const part of parts) {
    const value = parseNumberInput(part);
    if (value !== undefined) values.push(value);
    else if (KEEP_SIDE.has(part)) values.push(null);
    else return null;
  }
  // Only a four-value entry names each side, so only it can keep one.
  if (values.length !== 4 && values.includes(null)) return null;
  if (values.length === 1) return [values[0]!, values[0]!, values[0]!, values[0]!];
  if (values.length === 2) return [values[0]!, values[1]!, values[0]!, values[1]!];
  if (values.length === 4) return values.map((side, index) => side === shown?.[index] ? null : side) as MarginEntry;
  return null;
}

/** `entry` with each kept side (`null`) taken from `value`: what the entry makes of one item. */
export function applyMarginEntry(entry: MarginEntry, value: MarginValue): MarginValue {
  return [entry[0] ?? value[0], entry[1] ?? value[1], entry[2] ?? value[2], entry[3] ?? value[3]];
}

/** Each side kept within `min` and `max`. */
export function clampMargin(value: MarginValue, min?: number, max?: number): MarginValue {
  const clamp = (side: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, side));
  return [clamp(value[0]), clamp(value[1]), clamp(value[2]), clamp(value[3])];
}

/**
 * The four sides as the combined field shows them, `0.15, 0, 0, 0.13`, each formatted as a numeric field shows it; a
 * side `mixedSides` marks shows the mixed mark (`0.15, —, 0, —`).
 */
export function formatMarginValue(value: MarginValue, precision?: number, mixedSides?: readonly boolean[]): string {
  return value.map((side, index) => mixedSides?.[index] ? MARGIN_MIXED_SIDE : formatNumericDisplay(side, precision)).join(", ");
}

/** Each side as the number its text in the combined field reads as, `undefined` where it shows the mixed mark. */
export function shownMarginSides(value: MarginValue, precision?: number, mixedSides?: readonly boolean[]): (number | undefined)[] {
  return value.map((side, index) => mixedSides?.[index] ? undefined : parseNumberInput(formatNumericDisplay(side, precision)));
}

/** `value` with one side replaced. */
export function withMarginSide(value: MarginValue, side: number, next: number): MarginValue {
  const copy: MarginValue = [...value];
  copy[side] = next;
  return copy;
}

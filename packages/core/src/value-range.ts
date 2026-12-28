/** The numbers a component property can be drawn with; no `min` or `max` is no limit there. */
export type ValueRange = {
  readonly min?: number;
  readonly max?: number;
  /** Whole numbers only: others round. */
  readonly whole?: boolean;
};

/** Every channel of a colour that takes no brighter value. */
export const COLOR_RANGE = { min: 0, max: 1 } as const satisfies ValueRange;

/** `value` held to `range`; `value` must be finite. */
export function holdToRange(value: number, { min = -Infinity, max = Infinity, whole }: ValueRange): number {
  return Math.min(max, Math.max(min, whole ? Math.round(value) : value));
}

/** A stored value as a component uses it: held to `range`, and `fallback` where it is no finite number. */
export function numberInRange(value: unknown, fallback: number, range: ValueRange): number {
  return typeof value === "number" && Number.isFinite(value) ? holdToRange(value, range) : fallback;
}

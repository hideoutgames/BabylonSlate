/** The numbers a component property can be drawn with; no `max` is no upper limit. */
export type ValueRange = {
  readonly min: number;
  readonly max?: number;
  /** Whole numbers only: others round. */
  readonly whole?: boolean;
};

/** `value` held to `range`; `value` must be finite. */
export function holdToRange(value: number, { min, max = Infinity, whole }: ValueRange): number {
  return Math.min(max, Math.max(min, whole ? Math.round(value) : value));
}

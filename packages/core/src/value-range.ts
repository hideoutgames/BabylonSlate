/** The numbers a component property can be drawn with; no `min` or `max` is no limit there. */
export type ValueRange = {
  readonly min?: number;
  readonly max?: number;
  /** Whole numbers only: others round. */
  readonly whole?: boolean;
  /** Only these numbers, in rising order: others take the nearest. */
  readonly oneOf?: readonly number[];
  /** What the fourth entry of a colour is held to, where its first three have another range. */
  readonly alpha?: ValueRange;
};

/** Every channel of a colour that takes no brighter value. */
export const COLOR_RANGE = { min: 0, max: 1 } as const satisfies ValueRange;

/** Its own function, as what its closure captures is made at every call: styles are held to their ranges in every frame they animate. */
const nearestOf = (oneOf: readonly number[], value: number): number =>
  oneOf.reduce((nearest, entry) => Math.abs(entry - value) < Math.abs(nearest - value) ? entry : nearest);

/** `value` held to `range`; `value` must be finite. */
export function holdToRange(value: number, { min = -Infinity, max = Infinity, whole, oneOf }: ValueRange): number {
  if (oneOf) return nearestOf(oneOf, value);
  return Math.min(max, Math.max(min, whole ? Math.round(value) : value));
}

/** Each entry of a size or a colour held to `range`; every one must be finite. */
export function holdEachToRange(values: readonly number[], range: ValueRange): number[] {
  return values.map((value, index) => holdToRange(value, index === 3 && range.alpha ? range.alpha : range));
}

/** A stored value as a component uses it: held to `range`, and `fallback` where it is no finite number. */
export function numberInRange(value: unknown, fallback: number, range: ValueRange): number {
  return typeof value === "number" && Number.isFinite(value) ? holdToRange(value, range) : fallback;
}

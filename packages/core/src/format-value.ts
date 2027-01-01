/** Deterministic stringification for Log / Print (engineplan §6). */

export type FormatValueOptions = {
  classNameByGuid?: ReadonlyMap<string, string>;
  maxDepth?: number;
  /** Write every number in full (`String(n)`) instead of rounding it for display, as a failed Assert Equal does. */
  exactNumbers?: boolean;
};

/** Magnitudes below this are float noise and show as 0, as in the editor's number fields. */
const DISPLAY_ZERO_BELOW = 1e-9;
/** Significant digits a non-whole number keeps; a non-whole number with more whole digits rounds to a whole number. */
const DISPLAY_SIGNIFICANT_DIGITS = 6;

/**
 * A number as scripts show it (To String, Format String, Print, Log): whole numbers in full; magnitudes below
 * 1e-9 as 0; other numbers rounded to 6 significant digits (to the nearest whole number when the whole part has
 * more digits), trailing zeros dropped; NaN and ±Infinity as JavaScript writes them; -0 as 0. Only the text
 * rounds: the value is unchanged.
 */
export function formatDisplayNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (Number.isInteger(value)) return String(value === 0 ? 0 : value);
  if (Math.abs(value) < DISPLAY_ZERO_BELOW) return "0";
  const wholeDigits = Math.floor(Math.log10(Math.abs(value))) + 1;
  const rounded = wholeDigits >= DISPLAY_SIGNIFICANT_DIGITS
    ? Math.round(value)
    : Number(value.toPrecision(DISPLAY_SIGNIFICANT_DIGITS));
  return String(rounded === 0 ? 0 : rounded);
}

/**
 * Marks a runtime event delegate (Create Event, a custom event's Output
 * Delegate). Formatting names its target instead of walking the object.
 */
export const EVENT_DELEGATE_BRAND: unique symbol = Symbol.for("haptic.eventDelegate");

function formatDelegate(
  value: Record<PropertyKey, unknown>,
  classNameByGuid: ReadonlyMap<string, string> | undefined,
): string | null {
  if (value[EVENT_DELEGATE_BRAND] !== true) return null;
  const object = value.object;
  const target = object && typeof object === "object"
    ? formatRef(object as Record<string, unknown>, classNameByGuid)
    : null;
  return `Delegate(${String(value.name)} on ${target ?? "null"})`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Map)
  );
}

const REFERENCE_KEYS: ReadonlySet<string> = new Set(["guid", "className", "classId"]);

/**
 * An engine object, or its reference as plain data: a record of its `guid` and class alone. A game's own Structure with
 * a field called `guid` is neither, and is written with all its fields.
 */
function isObjectOrReference(value: Record<string, unknown>): boolean {
  const prototype = Object.getPrototypeOf(value) as unknown;
  return (prototype !== Object.prototype && prototype !== null) || Object.keys(value).every((key) => REFERENCE_KEYS.has(key));
}

function formatRef(
  value: Record<string, unknown>,
  classNameByGuid: ReadonlyMap<string, string> | undefined,
): string | null {
  const guid = value.guid;
  if (typeof guid !== "string") return null;
  const className =
    (typeof value.className === "string" ? value.className : undefined) ??
    (typeof value.classId === "string" ? value.classId : undefined) ??
    classNameByGuid?.get(guid);
  return className === undefined ? null : `${className}(${guid})`;
}

type FormatContext = {
  maxDepth: number;
  classNameByGuid: ReadonlyMap<string, string> | undefined;
  exactNumbers: boolean;
};

function formatInner(value: unknown, depth: number, context: FormatContext): string {
  const { maxDepth, classNameByGuid } = context;
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "string") return value;
  if (typeof value === "number") {
    return context.exactNumbers ? String(value) : formatDisplayNumber(value);
  }
  if (typeof value === "boolean") return String(value);
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "symbol") return value.toString();
  if (typeof value === "function") return "[Function]";

  if (depth >= maxDepth) return "…";

  if (Array.isArray(value)) {
    const items = value.map((v) =>
      formatInner(v, depth + 1, context),
    );
    return `[${items.join(", ")}]`;
  }

  if (value instanceof Map) {
    const parts: string[] = [];
    for (const [k, v] of value.entries()) {
      parts.push(
        `${formatInner(k, depth + 1, context)}: ${formatInner(v, depth + 1, context)}`,
      );
    }
    return `{${parts.join(", ")}}`;
  }

  if (isPlainObject(value)) {
    const delegate = formatDelegate(value, classNameByGuid);
    if (delegate) return delegate;
    const ref = isObjectOrReference(value) ? formatRef(value, classNameByGuid) : null;
    if (ref) return ref;

    const keys = Object.keys(value).sort();
    const parts = keys.map(
      (k) =>
        `${k}: ${formatInner(value[k], depth + 1, context)}`,
    );
    return `{${parts.join(", ")}}`;
  }

  return String(value);
}

/**
 * Golden-stable formatting for on-screen and log output.
 * Structures are plain objects, written with every field; an engine object or its reference (`guid` and
 * `className`/`classId` alone) as `Class(guid)`.
 * Every number, at any depth, goes through `formatDisplayNumber` unless `exactNumbers` is set.
 */
export function formatValue(
  value: unknown,
  options: FormatValueOptions = {},
): string {
  return formatInner(value, 0, {
    maxDepth: options.maxDepth ?? 6,
    classNameByGuid: options.classNameByGuid,
    exactNumbers: options.exactNumbers === true,
  });
}

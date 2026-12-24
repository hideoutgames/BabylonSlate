import type { GraphPin } from "./ir";
import type { PinType } from "./types";

const LITERAL_DEFAULT_KINDS = new Set<PinType["kind"]>([
  "bool",
  "int",
  "tag",
  "float",
  "string",
  "vec2",
  "vec3",
  "vec4",
  "rotator",
  "quat",
  "color",
  "paletteColor",
  "enumRef",
  "classRef",
  "assetRef",
  "structRef",
]);

export function pinAcceptsLiteralDefault(type: PinType): boolean {
  return LITERAL_DEFAULT_KINDS.has(type.kind);
}

const NUMBER_KINDS: ReadonlySet<string> = new Set(["int", "float", "vec2", "vec3", "vec4", "rotator", "quat"]);

/** Whether an input's typed value is a number or several, whose field is blank while nothing sets it (`unset`). */
export function pinHoldsNumbers(type: Pick<PinType, "kind">): boolean {
  return NUMBER_KINDS.has(type.kind);
}

/** Live instance and delegate pins must not compile a stored name/guid as a JS literal. */
export function pinRejectsStoredDefault(type: PinType): boolean {
  return type.kind === "objectRef" || type.kind === "delegate";
}

/** Authored literals live under `default:<pinId>`, apart from node fields. */
export function pinDefaultPropertyKey(pinId: string): string {
  return `default:${pinId}`;
}

export function readPinDefault(
  properties: Record<string, unknown>,
  pinId: string,
): unknown {
  return properties[pinDefaultPropertyKey(pinId)];
}

export function readPinDefaultForPin(
  properties: Record<string, unknown>,
  pin: { id: string },
): unknown {
  return readPinDefault(properties, pin.id);
}

/** JS value used when an applicable data pin has no authored default. */
export function defaultJsValue(type: PinType): unknown {
  switch (type.kind) {
    case "bool":
      return false;
    case "int":
    case "tag":
    case "float":
      return 0;
    case "string":
      return "";
    case "vec2":
      return { x: 0, y: 0 };
    case "vec3":
      return { x: 0, y: 0, z: 0 };
    case "rotator":
      return { pitch: 0, yaw: 0, roll: 0 };
    case "quat":
      return { x: 0, y: 0, z: 0, w: 1 };
    case "color":
      return { x: 0, y: 0, z: 0, w: 0 };
    case "paletteColor":
      return { paletteId: "", swatchId: "" };
    case "transform":
      return {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      };
    case "vec4":
      return { x: 0, y: 0, z: 0, w: 0 };
    case "array":
      return [];
    case "enumRef":
      return "";
    case "structRef":
      return type.guid === "engine:TagContainer" ? { Tags: [] } : {};
    // An unset Class holds no Class, as a cleared one does: never its pin type's base Class.
    case "classRef":
    case "assetRef":
      return "";
    default:
      return null;
  }
}

export type LiteralPinDefault = {
  pinId: string;
  name: string;
  type: PinType;
  value: unknown;
  /** The catalog pin's default, when it has one: what an unset pin reads instead of its type's default. */
  defaultValue?: unknown;
  /**
   * Of a number input whose node declares no default: whether nothing sets it, so its field is blank though the input
   * reads zero.
   */
  unset?: boolean;
  /** Display unit of a number or vector literal. */
  unit?: string;
};

export function listUnconnectedLiteralPinDefaults(
  pins: readonly GraphPin[],
  properties: Record<string, unknown>,
  connectedPinIds: ReadonlySet<string>,
): LiteralPinDefault[] {
  const listed: LiteralPinDefault[] = [];
  for (const pin of pins) {
    if (pin.direction !== "in" || pin.kind !== "data") continue;
    if (pin.reference === "required") continue;
    if (!pinAcceptsLiteralDefault(pin.type)) continue;
    if (connectedPinIds.has(pin.id)) continue;
    const stored = readPinDefaultForPin(properties, pin);
    listed.push({
      pinId: pin.id,
      name: pin.name,
      type: pin.type,
      value:
        stored !== undefined
          ? stored
          : pin.defaultValue !== undefined
            ? pin.defaultValue
            : defaultJsValue(pin.type),
      ...(pin.defaultValue !== undefined ? { defaultValue: pin.defaultValue } : pinHoldsNumbers(pin.type) ? { unset: stored === undefined } : {}),
      ...(pin.unit ? { unit: pin.unit } : {}),
    });
  }
  return listed;
}

export type Vec3Tuple = [number, number, number];

export function pinDefaultAsBoolean(value: unknown): boolean {
  return value === true;
}

export function pinDefaultAsNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

export function pinDefaultAsString(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  return String(value);
}

function recordOf(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null) {
    return value as Record<string, unknown>;
  }
  return null;
}

export function pinDefaultAsVec3Tuple(
  value: unknown,
  keys: readonly [string, string] | readonly [string, string, string],
): Vec3Tuple {
  const record = recordOf(value);
  return [
    pinDefaultAsNumber(record?.[keys[0]]),
    pinDefaultAsNumber(record?.[keys[1]]),
    keys.length === 3 ? pinDefaultAsNumber(record?.[keys[2]]) : 0,
  ];
}

export function vec3TupleToObject(
  tuple: readonly number[],
  keys: readonly [string, string] | readonly [string, string, string],
): Record<string, number> {
  const result: Record<string, number> = {
    [keys[0]]: tuple[0],
    [keys[1]]: tuple[1],
  };
  if (keys.length === 3) {
    result[keys[2]] = tuple[2];
  }
  return result;
}

export type Vec4Tuple = [number, number, number, number];

export function pinDefaultAsVec4Tuple(value: unknown): Vec4Tuple {
  const record = recordOf(value);
  return [
    pinDefaultAsNumber(record?.x),
    pinDefaultAsNumber(record?.y),
    pinDefaultAsNumber(record?.z),
    pinDefaultAsNumber(record?.w),
  ];
}

export function vec4TupleToObject(tuple: readonly number[]): Record<string, number> {
  return {
    x: tuple[0] ?? 0,
    y: tuple[1] ?? 0,
    z: tuple[2] ?? 0,
    w: tuple[3] ?? 0,
  };
}

export function pinDefaultColorRgb(value: unknown): Vec3Tuple {
  return pinDefaultAsVec3Tuple(value, ["x", "y", "z"]);
}

export function colorRgbToPinDefault(
  rgb: Vec3Tuple,
  previous: unknown,
): { x: number; y: number; z: number; w: number } {
  const record = recordOf(previous);
  return {
    x: rgb[0],
    y: rgb[1],
    z: rgb[2],
    w: pinDefaultAsNumber(record?.w),
  };
}

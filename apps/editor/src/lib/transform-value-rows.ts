import type { PropertyRow, Vector3Value } from "@haptic/editor-kit";
import type { QuaternionTuple } from "@haptic/core";
import { WORLD_LENGTH_ROW } from "./component-property-row-helpers";
import { READ_ROTATION, rotationField } from "./rotation-angles";

/** A Transform as variables, fields and saves store it. */
export type TransformValue = {
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
  scale: { x: number; y: number; z: number };
};

const IDENTITY: TransformValue = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };

/** `value` with what it lacks read as the identity's. */
export function transformValue(value: unknown): TransformValue {
  const parts = (value && typeof value === "object" ? value : {}) as Partial<Record<keyof TransformValue, unknown>>;
  const part = <Key extends keyof TransformValue>(key: Key): TransformValue[Key] => {
    const stored = (parts[key] && typeof parts[key] === "object" ? parts[key] : {}) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(IDENTITY[key]).map(([axis, fallback]) =>
      [axis, typeof stored[axis] === "number" && Number.isFinite(stored[axis]) ? stored[axis] : fallback])) as TransformValue[Key];
  };
  return { position: part("position"), rotation: part("rotation"), scale: part("scale") };
}

const quaternion = ({ x, y, z, w }: TransformValue["rotation"]): QuaternionTuple => [x, y, z, w];
const vector = ({ x, y, z }: TransformValue["position"]): Vector3Value => [x, y, z];

/** Location, Rotation (degrees) and Scale rows of a stored Transform, named after `label` when there is one, each resetting to `defaultValue`'s. */
export function transformValueRows({ id, label, value, defaultValue, onChange }: {
  id: string; label: string; value: unknown; defaultValue?: unknown; onChange: (value: TransformValue) => void;
}): PropertyRow[] {
  const transform = transformValue(value);
  const from = transformValue(defaultValue);
  const rotation = rotationField(id);
  const change = (part: Partial<TransformValue>) => onChange({ ...transform, ...part });
  const named = (name: string) => label ? `${label} ${name}` : name;
  return [
    { id: `${id}-location`, kind: "vector3", label: named("Location"), ...WORLD_LENGTH_ROW, value: vector(transform.position), defaultValue: vector(from.position),
      onChange: ([x, y, z]) => change({ position: { x, y, z } }) },
    { id: `${id}-rotation`, kind: "vector3", label: named("Rotation"), unit: "deg", axes: ["Pitch", "Yaw", "Roll"],
      value: rotation.angles(quaternion(transform.rotation)), defaultValue: READ_ROTATION.angles(quaternion(from.rotation)),
      onChange: ([pitch, yaw, roll]) => {
        const [x, y, z, w] = rotation.rotation([pitch, yaw, roll]);
        change({ rotation: { x, y, z, w } });
      } },
    { id: `${id}-scale`, kind: "vector3", label: named("Scale"), value: vector(transform.scale), defaultValue: vector(from.scale),
      onChange: ([x, y, z]) => change({ scale: { x, y, z } }) },
  ];
}

/** A Transform in one line, as a Data Tree cell shows it. */
export function transformSummary(value: unknown): string {
  const { position, rotation, scale } = transformValue(value);
  const text = (numbers: readonly number[], unit = "") => numbers.map((number) => `${(Math.round(number * 100) / 100 || 0).toString().replace("-", "−")}${unit}`).join(", ");
  return `Location ${text(vector(position))}; Rotation ${text(READ_ROTATION.angles(quaternion(rotation)), "°")}; Scale ${text(vector(scale))}`;
}

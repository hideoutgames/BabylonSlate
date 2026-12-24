import type { SerializedComponent } from "@haptic/core";
import type { ColorValue, PropertyRow, ValueInheritance } from "@haptic/editor-kit";
import { jsonEqual } from "./component-overrides";

/** The control of one setting a table lists for both its owner's page and a Scene's overrides. */
export type SettingControl =
  | { kind: "toggle" }
  | { kind: "number"; limits: readonly [number, number]; step: number; /** Rebuilds render targets or shaders: applied when the edit ends. */ rebuilds?: boolean }
  | { kind: "select"; options: Readonly<Record<string, string>> }
  | { kind: "color" };

/** Marks rows that each follow their `defaultValue`, a value set elsewhere, until they differ from it (`PropertyRow.inherits`). */
export function followingRows(rows: readonly PropertyRow[]): PropertyRow[] {
  return rows.map((row) => ({ ...row, inherits: true }));
}

/** Decimals a field shows for a setting of this step; two at least, as every number field. */
const stepPrecision = (step: number) => Math.max(2, (String(step).split(".")[1] ?? "").length);

/**
 * A setting that follows its owner's value until a sparse record of overrides holds one of its own: a Scene's settings
 * over the project's or this device's. An edit overrides it, and Reset takes the override out again. `overridden` is the
 * record's, so an override equal to the inherited value stays one.
 */
export function settingOverrideRow({ id, label, hint, status, disabled, control, value, inherited, overridden, write, reset }: {
  id: string;
  label: string;
  hint?: string;
  status?: string;
  /** Has no effect with the Scene's other settings. */
  disabled?: boolean;
  control: SettingControl;
  /** The value in effect. */
  value: unknown;
  /** The owner's value. */
  inherited: unknown;
  overridden: boolean;
  write: (value: unknown) => void;
  reset: () => void;
}): PropertyRow {
  const base = { id, label, verbatimLabel: true, description: hint, status, disabled, inherits: true, overridden, onReset: reset };
  switch (control.kind) {
    case "toggle":
      return { ...base, kind: "boolean", value: value === true, defaultValue: inherited === true, onChange: write };
    case "number":
      return {
        ...base, kind: "number", value: Number(value), defaultValue: Number(inherited), min: control.limits[0], max: control.limits[1],
        sensitivity: control.step, precision: stepPrecision(control.step), commitOnEnd: control.rebuilds, onChange: write,
      };
    case "select":
      return {
        ...base, kind: "enum", value: String(value), defaultValue: String(inherited), verbatim: true,
        options: Object.entries(control.options).map(([option, name]) => ({ value: option, label: name })),
        onChange: (next) => write(typeof value === "number" ? Number(next) : next),
      };
    case "color":
      return { ...base, kind: "color", value: value as ColorValue, defaultValue: inherited as ColorValue, onChange: write };
  }
}

/**
 * How a component property with an editor of its own follows its Class's component (`template`), compared as `read` shows
 * it; undefined for a component of its owner's own.
 */
export function propertyInheritance(
  component: SerializedComponent,
  template: SerializedComponent | undefined,
  property: string,
  read: (properties: Record<string, unknown>) => unknown,
  update: (property: string, value: unknown) => void,
): ValueInheritance | undefined {
  if (!template) return undefined;
  return {
    overridden: !jsonEqual(read(component.properties), read(template.properties)),
    // What the Class stores, or nothing where it stores nothing: the component follows it again.
    onReset: () => update(property, structuredClone(template.properties[property])),
  };
}

/** `overrides` without `key`: that setting follows its owner again. */
export function withoutOverride<T extends object>(overrides: T, key: keyof T): T {
  const next = { ...overrides };
  delete next[key];
  return next;
}

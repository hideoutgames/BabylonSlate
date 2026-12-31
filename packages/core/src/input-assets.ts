import type { InputKey } from "./input-keys";
/** Input asset data is shared by authoring, workers, and exported games. */
export const INPUT_ASSET_TYPES = ["InputAction", "InputAxis"] as const;
export type InputAssetType = (typeof INPUT_ASSET_TYPES)[number];
const INPUT_DEVICES = [
  "key",
  "mouseButton",
  "gamepadButton",
  "gamepadAxis",
  "mouseAxis",
  "touch",
] as const;
export type InputDevice = (typeof INPUT_DEVICES)[number];
export interface BindingModifiers {
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  meta?: boolean;
}
export interface ActionBinding {
  /** Stable within its owning input asset; low-level runtime mappings may omit it. */
  id?: string;
  device: InputDevice;
  code: string;
  modifiers?: BindingModifiers;
}
export interface AxisBinding extends ActionBinding {
  component?: "x" | "y";
  deadZone?: number;
  scale?: number;
  invert?: boolean;
  sensitivity?: number;
  digitalValue?: number;
}
export interface InputAssetPayload {
  valueType: "button" | "1d" | "2d";
  bindings: Array<AxisBinding & { id: string }>;
}
export interface InputAssetDefinition extends InputAssetPayload {
  guid: string;
  name: string;
  type: InputAssetType;
}
/** Native graph structure. Asset is authoritative; Name is resolved metadata. */
export interface InputTypeValue {
  Name: string;
  Asset: string;
}
export interface InputBindingValue {
  Label: string;
  Input: InputTypeValue;
  Id: string;
  Key: InputKey;
  Shift: boolean;
  Ctrl: boolean;
  Alt: boolean;
  Meta: boolean;
  Component: "X" | "Y";
  DeadZone: number;
  Scale: number;
  Invert: boolean;
  Sensitivity: number;
  DigitalValue: number;
}
export interface InputValueState {
  input: InputTypeValue;
  valueType: InputAssetPayload["valueType"];
  started: boolean;
  held: boolean;
  released: boolean;
  /** With `released`: the control was let go for the game (the window lost focus, the gamepad went), not by the player. */
  cancelled?: true;
  value: boolean | number | { x: number; y: number };
  /** Last nonzero axis sample this tick, including a complete between-tick tap. */
  activeValue?: number | { x: number; y: number };
  heldSeconds: number;
  lastHeldSeconds: number;
}
export function isInputAssetType(type: string): type is InputAssetType {
  return type === "InputAction" || type === "InputAxis";
}
export function createInputAssetPayload(
  type: InputAssetType,
): InputAssetPayload {
  return { valueType: type === "InputAction" ? "button" : "1d", bindings: [] };
}
export function normalizeInputAssetPayload(
  type: InputAssetType,
  value: unknown,
): InputAssetPayload {
  const source =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const used = new Set<string>();
  const bindings: InputAssetPayload["bindings"] = [];
  for (const item of Array.isArray(source.bindings) ? source.bindings : []) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const id = row.id;
    // The id is the binding's identity for edits and rebinding, so a row
    // without one, or repeating an earlier one, is not a binding.
    if (
      !(INPUT_DEVICES as readonly unknown[]).includes(row.device) ||
      // A movement of the mouse is never held, so an action cannot take one.
      (type === "InputAction" && row.device === "mouseAxis") ||
      typeof row.code !== "string" ||
      typeof id !== "string" ||
      !id.trim() ||
      used.has(id)
    )
      continue;
    used.add(id);
    const binding: AxisBinding & { id: string } = {
      id,
      device: row.device as InputDevice,
      code: row.code,
    };
    if (row.modifiers && typeof row.modifiers === "object") {
      const flags: BindingModifiers = {};
      for (const flag of ["shift", "ctrl", "alt", "meta"] as const) {
        if ((row.modifiers as Record<string, unknown>)[flag] === true)
          flags[flag] = true;
      }
      if (Object.keys(flags).length) binding.modifiers = flags;
    }
    if (type === "InputAxis") {
      if (row.component === "x" || row.component === "y")
        binding.component = row.component;
      for (const field of [
        "deadZone",
        "scale",
        "sensitivity",
        "digitalValue",
      ] as const) {
        if (typeof row[field] === "number" && Number.isFinite(row[field]))
          binding[field] = row[field];
      }
      if (row.invert === true) binding.invert = true;
    }
    bindings.push(binding);
  }
  return {
    valueType:
      type === "InputAction"
        ? "button"
        : source.valueType === "2d"
          ? "2d"
          : "1d",
    bindings,
  };
}

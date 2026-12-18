/** Enum / Structure / ScriptInterface type asset payloads (P5). */
import type { DataFieldSnapshot } from "@haptic/core";
import type { VariableTypeSpec } from "./member-pin-type";

/**
 * One Enum member. `id` is its stable identity: documents store Enum values as member ids, so a rename changes only
 * `name`. Project Enum members get a UUID when made; a member without one (engine Enums, an Enum saved without ids,
 * the runtime's schemas) takes its name as its id (`enumMemberId`).
 */
export type EnumMember = { id?: string; name: string; value: number };

/** Enum member values are bytes: whole numbers from 0 to 255. */
export const ENUM_VALUE_MAX = 255;

/** Rounds and clamps a stored or typed member value into the byte range. */
export function clampEnumValue(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(ENUM_VALUE_MAX, Math.max(0, Math.round(value)));
}

export type EnumAsset = {
  kind: "enum";
  guid: string;
  name: string;
  members: EnumMember[];
};

export type StructField = {
  /** Stable identity, so field renames are safe. Engine Structure fields are `<structId>.<name>`. */
  id: string;
  name: string;
  typeId: string;
  /** Object/class constraint, or nested Structure/Enum asset guid. */
  typeClassId?: string;
  /** Fields may hold the same typed collections as Class variables. */
  container?: "single" | "array" | "map";
  keyTypeId?: string;
  keyTypeClassId?: string;
  defaultValue?: unknown;
  /** Authored nested identities for a Data Definition field's stored default. */
  fields?: DataFieldSnapshot[];
  keyFields?: DataFieldSnapshot[];
  /** Asset and Class fields only: `"soft"` loads the reference on demand. Missing is Hard (loads with the asset that owns the value). */
  loading?: "soft";
  /** Number and vector fields: display unit (`VALUE_UNITS`). Missing is none. */
  unit?: string;
};

export type StructureAsset = {
  kind: "structure";
  guid: string;
  name: string;
  fields: StructField[];
};

export type InterfaceMethodPin = {
  /** The pin's id: its pins on implementations and Call Interface nodes take it, so a rename keeps their wires. */
  id?: string;
  name: string;
  typeId: string;
  direction: "in" | "out";
  typeClassId?: string;
  /** Delegate pins: the signature's input types. */
  signature?: VariableTypeSpec[];
};

export type InterfaceMethod = {
  /** The function's id, which implementations (`implementsInterface.methodId`) and Call Interface nodes store. */
  id: string;
  name: string;
  pins: InterfaceMethodPin[];
  /**
   * Off (`false`): a Class implementing the interface may leave the function out, with a warning, and a Call returns
   * each output's default. On, which is the absence of the property, a missing implementation is an error.
   */
  requireImplementation?: false;
};

export type ScriptInterfaceAsset = {
  kind: "scriptInterface";
  guid: string;
  name: string;
  methods: InterfaceMethod[];
};

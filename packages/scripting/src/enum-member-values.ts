/**
 * Enum values by member id in documents, by member name in compiled code and the running game.
 *
 * A stored Enum value (a variable default, a placed value, a pin default, a Data or Blackboard value, a Timeline key,
 * a saved game) is the member's id (`enumMemberId`). The editor translates ids to names before data leaves it:
 * codegen for compiled graphs, `documentValuesForRuntime` for the raw documents Play and Export hand the runtime. The
 * runtime keeps only names; its schemas carry no member ids, so there `enumMemberId` is the name.
 *
 * Structure values are walked by field name (their stored form today); keying them by field id later changes only
 * the field lookup in `mapValue` here.
 */
import { ENGINE_ENUMS } from "./engine-types";
import type { EnumMember, StructField } from "./type-assets";
import type { PinType } from "./types";
import type { TypeSchemas } from "./type-defaults";

/**
 * A member's id: its stored `id`, else its name. Engine Enum members, the custom easing curves the engine Enums
 * accept, an Enum saved without member ids and the runtime's id-less schemas all take their name as their id.
 */
export function enumMemberId(member: Pick<EnumMember, "name"> & { id?: string }): string {
  return typeof member.id === "string" && member.id ? member.id : member.name;
}

/** Whether an Enum is the engine's: its members have no ids and keep name identity, so no value of it is translated. */
export function isEngineEnumGuid(guid: string | undefined): boolean {
  return typeof guid === "string" && (guid.startsWith("engine:") || ENGINE_ENUMS.some((entry) => entry.id === guid));
}

/** The member a stored value names, by id. */
export function enumMemberById<T extends Pick<EnumMember, "name"> & { id?: string }>(
  members: readonly T[] | undefined,
  id: unknown,
): T | undefined {
  if (typeof id !== "string" || !members) return undefined;
  return members.find((member) => enumMemberId(member) === id);
}

/** A typed value slot: a variable, field, key, pin or track declaration. */
export type EnumValueSlot = {
  typeId?: string;
  typeClassId?: string;
  container?: string;
  keyTypeId?: string;
  keyTypeClassId?: string;
};

/** A Structure's fields, by guid, to look inside values typed by it. */
export type StructFieldsOf = (structGuid: string) => readonly (Pick<StructField, "name"> & EnumValueSlot)[] | undefined;

/**
 * Called for each Enum value found: `enumGuid` its Enum, `mapKeys` set when it is a Map key (the keys of that Map).
 * Returns the value to store there: the same value to leave it.
 */
export type EnumValueVisitor = (value: unknown, enumGuid: string, mapKeys?: readonly unknown[]) => unknown;

const MAX_DEPTH = 64;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The value slot of a pin type, or null for a type that holds no Enum or Structure. */
export function enumValueSlotOfPinType(type: PinType | undefined): EnumValueSlot | null {
  if (!type) return null;
  const single = (spec: PinType): { typeId: string; typeClassId: string } | null =>
    spec.kind === "enumRef" ? { typeId: "enum", typeClassId: spec.guid }
      : spec.kind === "structRef" ? { typeId: "struct", typeClassId: spec.guid } : null;
  if (type.kind === "array") {
    const element = single(type.element);
    return element ? { ...element, container: "array" } : null;
  }
  if (type.kind === "map") {
    const value = single(type.value);
    const key = single(type.key);
    if (!value && !key) return null;
    return { ...(value ?? { typeId: type.value.kind }), container: "map", ...(key ? { keyTypeId: key.typeId, keyTypeClassId: key.typeClassId } : {}) };
  }
  return single(type);
}

/** Whether a value of `slot` can hold an Enum value at any depth (an Enum, or a Structure, which may hold one). */
export function slotMayHoldEnum(slot: EnumValueSlot): boolean {
  return slot.typeId === "enum" || slot.typeId === "struct" || slot.keyTypeId === "enum" || slot.keyTypeId === "struct";
}

function mapValue(
  typeId: string | undefined,
  typeClassId: string | undefined,
  value: unknown,
  fieldsOf: StructFieldsOf,
  visit: EnumValueVisitor,
  seen: ReadonlySet<string>,
): unknown {
  if (value === undefined || value === null) return value;
  if (typeId === "enum") return typeClassId ? visit(value, typeClassId) : value;
  if (typeId !== "struct" || !typeClassId || !isRecord(value) || seen.has(typeClassId) || seen.size > MAX_DEPTH) return value;
  const inner = new Set(seen).add(typeClassId);
  let next = value;
  for (const field of fieldsOf(typeClassId) ?? []) {
    const key = field.name;
    if (!key || !Object.hasOwn(value, key)) continue;
    const child = mapEnumValuesInSlot(field, value[key], fieldsOf, visit, inner);
    if (child !== value[key]) {
      if (next === value) next = { ...value };
      Object.defineProperty(next, key, { value: child, enumerable: true, writable: true, configurable: true });
    }
  }
  return next;
}

/**
 * Every Enum value a value stored in `slot` holds (single, Array or Map, through Structures at any depth), replaced
 * by what `visit` returns. Copy on write: the result is `value` itself unless something inside it was replaced.
 * Map values are `{ key, value }` entries.
 */
export function mapEnumValuesInSlot(
  slot: EnumValueSlot,
  value: unknown,
  fieldsOf: StructFieldsOf,
  visit: EnumValueVisitor,
  seen: ReadonlySet<string> = new Set(),
): unknown {
  if (value === undefined || value === null) return value;
  if (slot.container !== "map" && slot.container !== "array") {
    return mapValue(slot.typeId, slot.typeClassId, value, fieldsOf, visit, seen);
  }
  if (!Array.isArray(value)) return value;
  const keys = slot.container === "map" ? value.map((entry) => isRecord(entry) ? entry.key : undefined) : [];
  let next: unknown[] = value;
  value.forEach((entry, index) => {
    let child: unknown;
    if (slot.container === "array") {
      child = mapValue(slot.typeId, slot.typeClassId, entry, fieldsOf, visit, seen);
    } else {
      if (!isRecord(entry)) return;
      const entryValue = mapValue(slot.typeId, slot.typeClassId, entry.value, fieldsOf, visit, seen);
      const key = slot.keyTypeId === "enum" && slot.keyTypeClassId && entry.key !== undefined && entry.key !== null
        ? visit(entry.key, slot.keyTypeClassId, keys)
        : mapValue(slot.keyTypeId, slot.keyTypeClassId, entry.key, fieldsOf, visit, seen);
      child = entryValue === entry.value && key === entry.key ? entry : { ...entry, key, value: entryValue };
    }
    if (child === entry) return;
    if (next === value) next = [...value];
    next[index] = child;
  });
  return next;
}

/** `fieldsOf` over a set of schemas. */
export function schemaFieldsOf(schemas: Pick<TypeSchemas, "structs"> | undefined): StructFieldsOf {
  return (guid) => schemas?.structs[guid]?.fields;
}

/**
 * A stored Enum value as the game reads it: the name of the member whose id it is. An engine Enum's value is its name
 * already. A value naming no member of a known project Enum (its member was deleted) is the Enum's first member, the
 * default; a value of an Enum the schemas lack, or that is no string, is left as it is.
 */
export function enumValueForRuntime(value: unknown, enumGuid: string, enums: TypeSchemas["enums"]): unknown {
  if (typeof value !== "string" || isEngineEnumGuid(enumGuid)) return value;
  const members = enums[enumGuid]?.members;
  if (!members) return value;
  const member = enumMemberById(members, value);
  if (member) return member.name;
  return members.find((entry) => entry.name.trim())?.name ?? value;
}

/**
 * A runtime Enum value (a member name) as documents store it: the member's id. A name no member has is left as it
 * is, so it reads as a dangling value.
 */
export function enumValueForDocument(value: unknown, enumGuid: string, enums: TypeSchemas["enums"]): unknown {
  if (typeof value !== "string" || isEngineEnumGuid(enumGuid)) return value;
  const member = enums[enumGuid]?.members.find((entry) => entry.name === value);
  return member ? enumMemberId(member) : value;
}

/** A value stored in `slot`, with every Enum value in it as the game reads it (`enumValueForRuntime`). */
export function slotValueForRuntime(slot: EnumValueSlot, value: unknown, schemas: Pick<TypeSchemas, "enums" | "structs">): unknown {
  if (!slotMayHoldEnum(slot)) return value;
  return mapEnumValuesInSlot(slot, value, schemaFieldsOf(schemas), (entry, guid) => enumValueForRuntime(entry, guid, schemas.enums));
}

/** A runtime value of `slot`, with every Enum value in it as documents store it (`enumValueForDocument`). */
export function slotValueForDocument(slot: EnumValueSlot, value: unknown, schemas: Pick<TypeSchemas, "enums" | "structs">): unknown {
  if (!slotMayHoldEnum(slot)) return value;
  return mapEnumValuesInSlot(slot, value, schemaFieldsOf(schemas), (entry, guid) => enumValueForDocument(entry, guid, schemas.enums));
}

/** The first stored Enum value in a value of `slot` that names a member its project Enum no longer has, at any depth. */
export function missingEnumMemberIn(
  slot: EnumValueSlot,
  value: unknown,
  schemas: Pick<TypeSchemas, "enums" | "structs">,
): { enumGuid: string; value: string } | null {
  if (!slotMayHoldEnum(slot)) return null;
  let missing: { enumGuid: string; value: string } | null = null;
  mapEnumValuesInSlot(slot, value, schemaFieldsOf(schemas), (entry, guid) => {
    if (!missing && typeof entry === "string" && entry !== "" && !isEngineEnumGuid(guid)) {
      const members = schemas.enums[guid]?.members;
      if (members && !enumMemberById(members, entry)) missing = { enumGuid: guid, value: entry };
    }
    return entry;
  });
  return missing;
}

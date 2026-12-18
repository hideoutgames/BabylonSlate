/**
 * Saved games store Enum values by member id, as documents do, so a save made before a member rename loads after
 * it. The running game keeps member names: a save translates names to ids, a load ids to names. A loaded value whose
 * member the Enum no longer has is not restored: the caller uses the default and reports it.
 *
 * `schemas` are `RuntimeDataCatalog.savedValueSchemas()`: project Enum members with their ids. Values are walked as
 * `mapEnumValuesInSlot` walks them, plus a saved actor variable's encoded Map (`{ $saveReference: "map", entries }`).
 */
import {
  enumMemberById,
  enumMemberId,
  isEngineEnumGuid,
  mapEnumValuesInSlot,
  schemaFieldsOf,
  type EnumValueSlot,
  type EnumValueVisitor,
  type TypeSchemas,
} from "@haptic/scripting";

type Schemas = Pick<TypeSchemas, "enums" | "structs">;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function walk(slot: EnumValueSlot, value: unknown, schemas: Schemas, visit: EnumValueVisitor): unknown {
  const fieldsOf = schemaFieldsOf(schemas);
  // A saved actor variable's Map: `[key, value]` pairs.
  if (slot.container === "map" && isRecord(value) && value.$saveReference === "map" && Array.isArray(value.entries)) {
    const pairs: unknown[] = value.entries;
    const keys = pairs.map((pair) => Array.isArray(pair) ? pair[0] : undefined);
    const entries = pairs.map((pair) => {
      if (!Array.isArray(pair) || pair.length !== 2) return pair;
      const key = slot.keyTypeId === "enum" && slot.keyTypeClassId ? visit(pair[0], slot.keyTypeClassId, keys) : pair[0];
      const entry = mapEnumValuesInSlot({ typeId: slot.typeId, typeClassId: slot.typeClassId }, pair[1], fieldsOf, visit);
      return key === pair[0] && entry === pair[1] ? pair : [key, entry];
    });
    return entries.every((pair, index) => pair === pairs[index]) ? value : { ...value, entries };
  }
  return mapEnumValuesInSlot(slot, value, fieldsOf, visit);
}

function mayHoldEnum(slot: EnumValueSlot): boolean {
  return slot.typeId === "enum" || slot.typeId === "struct" || slot.keyTypeId === "enum" || slot.keyTypeId === "struct";
}

/** A saved value of `slot` with each Enum value (a member name in the game) as its member id. */
export function enumValuesToSaved(slot: EnumValueSlot, value: unknown, schemas: Schemas): unknown {
  if (!mayHoldEnum(slot)) return value;
  return walk(slot, value, schemas, (entry, guid) => {
    if (typeof entry !== "string" || isEngineEnumGuid(guid)) return entry;
    const member = schemas.enums[guid]?.members.find((candidate) => candidate.name === entry);
    return member ? enumMemberId(member) : entry;
  });
}

/**
 * A saved value of `slot` as the game reads it, each Enum value (a member id) as its member's name; `missing` is the
 * first value whose member is gone, so the caller restores the default instead.
 */
export function enumValuesFromSaved(slot: EnumValueSlot, value: unknown, schemas: Schemas): { value: unknown; missing: string | null } {
  if (!mayHoldEnum(slot)) return { value, missing: null };
  let missing: string | null = null;
  const next = walk(slot, value, schemas, (entry, guid) => {
    if (typeof entry !== "string" || isEngineEnumGuid(guid)) return entry;
    const members = schemas.enums[guid]?.members;
    if (!members) return entry;
    const member = enumMemberById(members, entry);
    if (member) return member.name;
    missing ??= entry;
    return entry;
  });
  return { value: next, missing };
}

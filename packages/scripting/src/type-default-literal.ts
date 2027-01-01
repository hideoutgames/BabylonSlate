import { parseMapDefaultEntries } from "@haptic/core";
import { projectStoredDataDefault } from "./data-default-projection";
import { ENGINE_STRUCTS } from "./engine-types";
import { pinTypeForVariable } from "./member-pin-type";
import type { StructField } from "./type-assets";
import { firstEnumMember, type TypeSchemas } from "./type-defaults";
import { enumMemberId, slotValueForRuntime } from "./type-member-values";
import { defaultValueLiteral, type PinType } from "./types";

/** The project's Enums, Structures and Data Definitions, as its documents store them; engine ones need no entry. */
export type DefaultSchemas = Pick<TypeSchemas, "enums" | "structs" | "dataDefinitions" | "dataEntryPaths">;

function structFields(guid: string, schemas: DefaultSchemas | undefined): readonly StructField[] | undefined {
  return (schemas?.structs[guid] ?? schemas?.dataDefinitions?.[guid] ?? ENGINE_STRUCTS.find((entry) => entry.id === guid))?.fields;
}

/** The name of an Enum's first member, which the game compares; "" for an Enum that is unknown or has no members. */
function firstMemberName(guid: string, schemas: DefaultSchemas | undefined): string {
  const id = firstEnumMember(guid, schemas?.enums);
  return schemas?.enums[guid]?.members.find((member) => enumMemberId(member) === id)?.name ?? id;
}

function objectLiteral(fields: ReadonlyArray<readonly [name: string, literal: string]>): string {
  // A plain `__proto__` key would set the prototype; a computed one is a field.
  return `{ ${fields.map(([name, literal]) => `${name === "__proto__" ? '["__proto__"]' : JSON.stringify(name)}: ${literal}`).join(", ")} }`;
}

/** `value`, as the game holds it, as JavaScript: a stored Map's entries become a Map, a Structure's missing fields their defaults. */
function valueLiteral(type: PinType, value: unknown, schemas: DefaultSchemas | undefined, visiting: ReadonlySet<string>): string {
  if (value === undefined || value === null) return literalOf(type, schemas, visiting);
  if (type.kind === "array" && Array.isArray(value)) {
    return `[${value.map((item) => valueLiteral(type.element, item, schemas, visiting)).join(", ")}]`;
  }
  if (type.kind === "map") {
    const entries = parseMapDefaultEntries(value);
    if (entries.length === 0) return "new Map()";
    return `new Map([${entries.map((entry) =>
      `[${valueLiteral(type.key, entry.key, schemas, visiting)}, ${valueLiteral(type.value, entry.value, schemas, visiting)}]`).join(", ")}])`;
  }
  const fields = type.kind === "structRef" && type.guid !== "engine:TagContainer" ? structFields(type.guid, schemas) : undefined;
  if (type.kind === "structRef" && fields && typeof value === "object" && !Array.isArray(value) && !visiting.has(type.guid)) {
    const next = new Set(visiting).add(type.guid);
    const record = value as Record<string, unknown>;
    return objectLiteral(fields.filter((field) => field.name).map((field) => [field.name, Object.hasOwn(record, field.name)
      ? valueLiteral(pinTypeForVariable(field), record[field.name], schemas, next)
      : fieldLiteral(field, schemas, next)]));
  }
  return JSON.stringify(value);
}

function fieldLiteral(field: StructField, schemas: DefaultSchemas | undefined, visiting: ReadonlySet<string>): string {
  const type = pinTypeForVariable(field);
  if (field.defaultValue === undefined) return literalOf(type, schemas, visiting);
  const known = { enums: {}, structs: {}, ...schemas };
  const stored = projectStoredDataDefault(field, field.defaultValue, known).value;
  return valueLiteral(type, slotValueForRuntime(field, stored, known), schemas, visiting);
}

function literalOf(type: PinType, schemas: DefaultSchemas | undefined, visiting: ReadonlySet<string>): string {
  if (type.kind === "enumRef") return JSON.stringify(firstMemberName(type.guid, schemas));
  if (type.kind === "structRef" && type.guid !== "engine:TagContainer" && !visiting.has(type.guid)) {
    const fields = structFields(type.guid, schemas)?.filter((field) => field.name);
    if (fields?.length) {
      const next = new Set(visiting).add(type.guid);
      return objectLiteral(fields.map((field) => [field.name, fieldLiteral(field, schemas, next)]));
    }
  }
  return defaultValueLiteral(type);
}

/**
 * The value a missing `type` reads as, as JavaScript the game runs: an Enum's first member, by name, and a new value of a
 * Structure, each field at its default. An Enum or Structure the project does not have keeps its empty value.
 */
export function typeDefaultLiteral(type: PinType, schemas?: DefaultSchemas): string {
  return literalOf(type, schemas, new Set());
}

/** `value`, a default stored on a pin, as JavaScript of `type`: as JSON, but a Map's entries, here or inside it, as a Map. */
export function storedValueLiteral(type: PinType, value: unknown, schemas?: DefaultSchemas): string {
  const plain = JSON.stringify(value);
  if (value === null || typeof value !== "object") return plain;
  if (type.kind === "map") {
    const entries = parseMapDefaultEntries(value);
    if (entries.length === 0) return "new Map()";
    return `new Map([${entries.map((entry) => `[${storedValueLiteral(type.key, entry.key, schemas)}, ${storedValueLiteral(type.value, entry.value, schemas)}]`).join(", ")}])`;
  }
  if (type.kind === "array" && Array.isArray(value)) {
    const items = value.map((item) => storedValueLiteral(type.element, item, schemas));
    return items.some((item) => item.includes("new Map(")) ? `[${items.join(", ")}]` : plain;
  }
  const fields = type.kind === "structRef" && !Array.isArray(value) ? structFields(type.guid, schemas) : undefined;
  if (!fields) return plain;
  const parts = Object.entries(value).map(([name, entry]) => {
    const field = fields.find((candidate) => candidate.name === name);
    return [name, field && entry !== undefined ? storedValueLiteral(pinTypeForVariable(field), entry, schemas) : JSON.stringify(entry) ?? "undefined"] as const;
  });
  return parts.some(([, literal]) => literal.includes("new Map(")) ? objectLiteral(parts) : plain;
}

/** What a value of Structure `guid` that lacks the field called `name` reads for it, or undefined for an unknown field. */
export function structFieldDefaultLiteral(guid: string, name: string, schemas?: DefaultSchemas): string | undefined {
  const field = structFields(guid, schemas)?.find((entry) => entry.name === name);
  return field && fieldLiteral(field, schemas, new Set([guid]));
}

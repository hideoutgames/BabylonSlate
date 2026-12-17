import type { SaveGameDefinition, SaveGameField } from "@haptic/core";

/** Get and Set Save field nodes and their migration twins, which name a field of the default Save Game by its id. */
export const SAVE_FIELD_NODE_TYPE_IDS: ReadonlySet<string> = new Set([
  "saveGame.getField", "saveGame.setField", "saveGame.migrationGetField", "saveGame.migrationSetField",
]);

/** `Get Save Coins`, `Set Migration Coins`: the node's operation and the field's current name. */
export function saveFieldNodeTitle(typeId: string, fieldName: string): string {
  const write = typeId === "saveGame.setField" || typeId === "saveGame.migrationSetField";
  return `${write ? "Set" : "Get"} ${typeId.startsWith("saveGame.migration") ? "Migration" : "Save"} ${fieldName}`;
}

/** The field a node keeps by id: its name, type, container and the Structure, Enum or Map key they name. */
export function saveFieldNodeProperties(field: SaveGameField) {
  return {
    fieldId: field.id, fieldName: field.name, typeId: field.type,
    ...(field.container ? { container: field.container } : {}),
    ...(field.structId ?? field.enumId ? { typeClassId: field.structId ?? field.enumId } : {}),
    ...(field.keyType ? { keyTypeId: field.keyType } : {}),
    ...(field.keyStructId ?? field.keyEnumId ? { keyTypeClassId: field.keyStructId ?? field.keyEnumId } : {}),
  };
}

/** Get and Set Save, the nodes `saveGame.missing_field` checks; a migration may read a field the schema dropped. */
export const CHECKED_SAVE_FIELD_NODE_TYPE_IDS: ReadonlySet<string> = new Set(["saveGame.getField", "saveGame.setField"]);

/**
 * The last known name of the field a Get or Set Save node names, when `definition` no longer has that field; null
 * when the node is another kind, names an existing field, or takes its Field ID on a pin.
 */
export function missingSaveFieldName(
  typeId: string,
  properties: Readonly<Record<string, unknown>>,
  definition: SaveGameDefinition,
): string | null {
  if (!CHECKED_SAVE_FIELD_NODE_TYPE_IDS.has(typeId)) return null;
  const id = typeof properties.fieldId === "string" ? properties.fieldId : "";
  if (!id || definition.fields.some((field) => field.id === id)) return null;
  return typeof properties.fieldName === "string" && properties.fieldName.trim() ? properties.fieldName.trim() : id;
}

/** `saveGame.missing_field`'s message, by the field's last known name. */
export function missingSaveFieldMessage(name: string): string {
  return `The Save Game field '${name}' no longer exists. Delete the node or replace it with another field's`;
}

const FIELD_SHAPE_KEYS = ["fieldName", "typeId", "container", "typeClassId", "keyTypeId", "keyTypeClassId"] as const;

/**
 * A Save field node follows its field by id, as Add Node would make it now: a renamed field renames it and a retyped
 * one retypes its pin. A field the definition no longer has leaves the node as it was saved, its last name included.
 */
export function applySaveFieldNodeSchema(
  typeId: string,
  properties: Record<string, unknown>,
  definition: SaveGameDefinition | undefined,
): void {
  if (!SAVE_FIELD_NODE_TYPE_IDS.has(typeId) || typeof properties.fieldId !== "string") return;
  const field = definition?.fields.find((entry) => entry.id === properties.fieldId);
  if (!field) return;
  for (const key of FIELD_SHAPE_KEYS) delete properties[key];
  Object.assign(properties, saveFieldNodeProperties(field));
  properties.title = saveFieldNodeTitle(typeId, field.name);
}

import type { MissingDataEntry, TypeSchemas } from "@haptic/scripting";

/** What a stored Enum value naming a deleted member shows in its row, by the Enum's display name. */
export function danglingEnumValueMessage(enumName: string | undefined): string {
  return `${enumName ?? "The Enum"} no longer has the member this value was for. Choose another member`;
}

/**
 * `enum.missing_member`, wherever the value is stored: `where` names the place by display names (an asset, actor,
 * clip, variable, field or key), then the Enum by its display name and the member the game reads instead, the Enum's
 * first named member (`enumValueForRuntime`).
 */
export function danglingEnumValueDiagnosticMessage(where: string, enumGuid: string, enums: TypeSchemas["enums"] | undefined): string {
  const schema = enums?.[enumGuid];
  const first = schema?.members.find((member) => member.name.trim())?.name;
  return `${where}: ${schema?.name ?? "The Enum"} no longer has the member this value was for, so the game uses ${first ? `its first member, ${first}` : "its first member"}. Choose another member.`;
}

/** What a stored Structure value holding a deleted field's key shows (`struct.missing_field`). */
export function danglingStructFieldMessage(owner: string, structName: string | undefined): string {
  return `${owner} holds a ${structName ?? "Structure"} value with a field ${structName ?? "the Structure"} no longer has. The game ignores it; set the value again to clear it`;
}

/** What a stored Structure field value its retyped field no longer takes shows (`struct.value_type_mismatch`). */
export function structFieldTypeMismatchMessage(owner: string, structName: string | undefined, fieldName: string, value: unknown): string {
  return `${owner} holds a ${structName ?? "Structure"} value whose ${fieldName} ${JSON.stringify(value)} no longer fits the field's type; the game uses the field's default`;
}

/** `data.missing_entry` for a stored Data Tree Entry: `where` names the place, then what a data node reports. */
export function missingDataEntryMessage(where: string, missing: Pick<MissingDataEntry, "treeName" | "path">): string {
  return `${where}: '${missing.treeName}' has no entry at '${missing.path}'. Choose an existing entry.`;
}

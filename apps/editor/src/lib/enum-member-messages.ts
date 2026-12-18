/** What a stored Enum value naming a deleted member shows, by the Enum's display name (rows and `enum.missing_member`). */
export function danglingEnumValueMessage(enumName: string | undefined): string {
  return `${enumName ?? "The Enum"} no longer has the member this value was for. Choose another member`;
}

/** What a stored Structure value holding a deleted field's key shows (`struct.missing_field`). */
export function danglingStructFieldMessage(owner: string, structName: string | undefined): string {
  return `${owner} holds a ${structName ?? "Structure"} value with a field ${structName ?? "the Structure"} no longer has. The game ignores it; set the value again to clear it`;
}

/** What a stored Structure field value its retyped field no longer takes shows (`struct.value_type_mismatch`). */
export function structFieldTypeMismatchMessage(owner: string, structName: string | undefined, fieldName: string, value: unknown): string {
  return `${owner} holds a ${structName ?? "Structure"} value whose ${fieldName} ${JSON.stringify(value)} no longer fits the field's type; the game uses the field's default`;
}

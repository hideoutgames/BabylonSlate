/** What a stored Enum value naming a deleted member shows, by the Enum's display name (rows and `enum.missing_member`). */
export function danglingEnumValueMessage(enumName: string | undefined): string {
  return `${enumName ?? "The Enum"} no longer has the member this value was for. Choose another member`;
}

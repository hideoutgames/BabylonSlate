export const ENUM_SWITCH_CASE_PREFIX = "case:";

/** A Switch On Enum case pin's id: the member's id (`enumMemberId`), so a rename keeps its wire. */
export function enumSwitchCasePinId(memberId: string): string {
  return `${ENUM_SWITCH_CASE_PREFIX}${memberId}`;
}

/** Member id from a Switch exec-out pin id (`case:<id>`). */
export function enumSwitchMemberIdFromPinId(
  pinId: string,
): string | undefined {
  return pinId.startsWith(ENUM_SWITCH_CASE_PREFIX)
    ? pinId.slice(ENUM_SWITCH_CASE_PREFIX.length)
    : undefined;
}

/**
 * Nodes typed by one Enum (`enumGuid`, with its `members` copied onto the node): Add Node lists each once per
 * Enum, the Inspector shows Enum Type, and opening a graph refreshes their members and title from the Enum.
 */
export const ENUM_TYPED_NODE_IDS: ReadonlySet<string> = new Set([
  "enum.make",
  "enum.equals",
  "enum.notEquals",
  "enum.toString",
  "enum.switch",
  "enum.select",
  "enum.toInt",
  "enum.fromInt",
  "enum.fromString",
  "enum.count",
  "enum.forEach",
]);

/** An Enum-typed node's title for the Enum named `enumName`, such as `Switch On Team` or `Int To Team`. */
export function enumTypedNodeTitle(typeId: string, enumName: string): string {
  switch (typeId) {
    case "enum.make":
      return `Make ${enumName}`;
    case "enum.equals":
      return `Equal ${enumName}`;
    case "enum.notEquals":
      return `Not Equal ${enumName}`;
    case "enum.toString":
      return `${enumName} to String`;
    case "enum.switch":
      return `Switch On ${enumName}`;
    case "enum.select":
      return `Select ${enumName}`;
    case "enum.toInt":
      return `${enumName} To Int`;
    case "enum.fromInt":
      return `Int To ${enumName}`;
    case "enum.fromString":
      return `String To ${enumName}`;
    case "enum.count":
      return `Get ${enumName} Count`;
    case "enum.forEach":
      return `For Each ${enumName}`;
    default:
      return enumName;
  }
}

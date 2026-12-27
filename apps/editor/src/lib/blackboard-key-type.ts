import type { BlackboardKey } from "@haptic/behaviour-tree";
import { typeClassIdFromPinType, typeIdFromPinType } from "@haptic/scripting";

/** Type-picker value for a Blackboard key: TagContainer is a struct with an engine class. */
export function blackboardKeyPickerType(key: BlackboardKey): string {
  const typeId = typeIdFromPinType(key.type);
  return typeId === "struct" && typeClassIdFromPinType(key.type) === "engine:TagContainer" ? "tagContainer" : typeId;
}

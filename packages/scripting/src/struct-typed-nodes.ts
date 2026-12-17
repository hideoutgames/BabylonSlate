/**
 * Nodes typed by one Structure (`structGuid`, with its `fields` copied onto the node): Add Node lists each once
 * per Structure, the Inspector shows Structure Type, and opening a graph refreshes their fields and title.
 */
export const STRUCT_TYPED_NODE_IDS: ReadonlySet<string> = new Set(["struct.make", "struct.break", "struct.setMembers"]);

/** A Structure-typed node's title for the Structure (or `<Definition> Data`) named `name`: `Make Stats`, `Set Stats Members`. */
export function structTypedNodeTitle(typeId: string, name: string): string {
  if (typeId === "struct.setMembers") return `Set ${name} Members`;
  return `${typeId === "struct.make" ? "Make" : "Break"} ${name}`;
}

import { createContext, useContext } from "react";
import type { NestedMenuItem } from "./nested-menu";

/** Presentation policy only; authoring owners must independently reject writes. */
export const EditorReadOnlyContext = createContext(false);
export const useEditorReadOnly = () => useContext(EditorReadOnlyContext);

/**
 * A menu's `items` where the editor is read-only: each is off but for those whose id is in `keep`, which change no
 * document (Copy, Select, Go to).
 */
export function readOnlyMenuItems(items: readonly NestedMenuItem[], keep: readonly string[] = []): NestedMenuItem[] {
  return items.map((item) => item.type === "separator" || item.type === "label" || keep.includes(item.id) ? item : { ...item, disabled: true });
}

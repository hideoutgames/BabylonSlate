import { unwrapId } from "@haptic/assets";
import type { LinkedDocumentChanges } from "./document-changes";
import { commandToJournalPayload, LinkedAssetDocumentCommand, type EditCommand } from "@haptic/edit";

/**
 * Whether a recorded edit holds one of `ids` (an asset guid, a Class, member or component id a file operation removed or
 * renamed) as a value or a key, whole or inside a longer id (`unwrapId`), so Undo or Redo could bring it back. Display
 * names (`name`) are not ids. `clear` collects what was walked without a match: steps of one history share most of their
 * snapshots.
 */
export function commandHoldsId(command: EditCommand<unknown>, ids: ReadonlySet<string>, clear: WeakSet<object>): boolean {
  const isId = (text: string) => {
    const wrapped = unwrapId(text);
    return ids.has(text) || (wrapped !== null && ids.has(wrapped.id));
  };
  const holds = (value: unknown): boolean => {
    if (typeof value === "string") return isId(value);
    if (!value || typeof value !== "object" || ArrayBuffer.isView(value) || clear.has(value)) return false;
    const found = Array.isArray(value)
      ? value.some(holds)
      : Object.entries(value).some(([key, entry]) => isId(key) || (key !== "name" && holds(entry)));
    if (!found) clear.add(value);
    return found;
  };
  if (holds(commandToJournalPayload(command))) return true;
  // What Undo puts back in other assets with it counts too, not the assets it is put back in. The journal, which replays
  // one document, leaves it out.
  if (!(command instanceof LinkedAssetDocumentCommand) || !command.linked) return false;
  return holds(Object.values((command.linked as { documents: LinkedDocumentChanges }).documents));
}

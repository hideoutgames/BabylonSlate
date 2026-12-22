import { commandToJournalPayload, type EditCommand } from "@haptic/edit";

/**
 * Whether a recorded edit holds one of `ids` (an asset guid, a Class, member or component id a file operation removed or
 * renamed) as a value or a key, so Undo or Redo could bring it back. Display names (`name`) are not ids. `clear`
 * collects what was walked without a match: steps of one history share most of their snapshots.
 */
export function commandHoldsId(command: EditCommand<unknown>, ids: ReadonlySet<string>, clear: WeakSet<object>): boolean {
  const holds = (value: unknown): boolean => {
    if (typeof value === "string") return ids.has(value);
    if (!value || typeof value !== "object" || ArrayBuffer.isView(value) || clear.has(value)) return false;
    const found = Array.isArray(value)
      ? value.some(holds)
      : Object.entries(value).some(([key, entry]) => ids.has(key) || (key !== "name" && holds(entry)));
    if (!found) clear.add(value);
    return found;
  };
  return holds(commandToJournalPayload(command));
}

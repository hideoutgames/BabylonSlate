import type { ClassPickerEntry } from "@haptic/editor-kit";

/**
 * Picker entries with each class's id where its name is another text, and as the second line where several of them share
 * a name: nothing else tells those apart on a touch screen.
 */
export function namedClassEntries(entries: readonly Omit<ClassPickerEntry, "classId">[]): ClassPickerEntry[] {
  const shared = new Map<string, number>();
  for (const { name } of entries) shared.set(name, (shared.get(name) ?? 0) + 1);
  return entries.map((entry) => {
    const idLine = entry.idLine === true || shared.get(entry.name)! > 1;
    return entry.name === entry.id && !idLine ? entry : { ...entry, classId: entry.id, ...(idLine ? { idLine } : {}) };
  });
}

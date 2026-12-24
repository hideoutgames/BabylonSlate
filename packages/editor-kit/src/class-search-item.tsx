import type { ClassPickerEntry } from "./class-picker";
import type { SearchDialogItem } from "./search-dialog";
import { TypeVisualIcon, resolveTypeVisual } from "./type-visuals";

/** A class as a searchable list row: its glyph, its name and, where that is another name, the class id. */
export function classSearchItem(entry: ClassPickerEntry): SearchDialogItem {
  return {
    id: entry.id,
    label: entry.name,
    ...(entry.classId ? { description: entry.classId } : {}),
    ...(entry.keywords ? { keywords: entry.keywords } : {}),
    leading: (
      <TypeVisualIcon
        visual={resolveTypeVisual({
          classId: entry.id,
          ...(entry.ancestry ? { ancestry: [...entry.ancestry] } : {}),
          family: "class",
        })}
      />
    ),
  };
}

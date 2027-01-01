import type { ClassPickerEntry } from "./class-picker";
import type { SearchDialogItem } from "./search-dialog";
import { TypeVisualIcon, resolveTypeVisual } from "./type-visuals";

/** The tooltip of a class shown by `name`: its id beside it, or nothing where the name is the id. */
export function classTooltip(name: string, classId: string | undefined): string | undefined {
  return classId && classId !== name ? `${name} (${classId})` : undefined;
}

/** A class as a searchable list row: its glyph, its name and, where that is another text, its id in the tooltip. */
export function classSearchItem(entry: ClassPickerEntry): SearchDialogItem {
  return {
    id: entry.id,
    label: entry.name,
    ...(entry.classId ? { keywords: entry.classId, tooltip: classTooltip(entry.name, entry.classId) } : {}),
    ...(entry.classId && entry.idLine ? { description: entry.classId } : {}),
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

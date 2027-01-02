import { assetListLabels } from "@haptic/core";
import type { ClassPickerEntry } from "./class-picker";
import type { SearchDialogItem } from "./search-dialog";
import { TypeVisualIcon, resolveTypeVisual } from "./type-visuals";

/** The tooltip of a class shown by `label` (its name, with its folder in some lists): its id beside its name, or nothing where the label is the id. */
export function classTooltip(name: string, classId: string | undefined, label = name): string | undefined {
  return classId && classId !== label ? `${name} (${classId})` : undefined;
}

/** What each class of a list is shown by: its name, followed by its folder where another of the list has the same name (`assetListLabels`). */
export function classListLabels(entries: readonly Pick<ClassPickerEntry, "name" | "path">[]): string[] {
  return assetListLabels(entries.map(({ name, path }) => ({ label: name, path })));
}

/** A list's classes as searchable rows: each its glyph, its label (`classListLabels`) and, where that is another text, its id in the tooltip. */
export function classSearchItems(entries: readonly ClassPickerEntry[]): SearchDialogItem[] {
  const labels = classListLabels(entries);
  return entries.map((entry, index) => {
    const label = labels[index]!;
    const classId = entry.classId ?? (label === entry.name ? undefined : entry.id);
    return {
      id: entry.id,
      label,
      ...(label === entry.name ? {} : { name: entry.name }),
      ...(classId ? { keywords: classId, tooltip: classTooltip(entry.name, classId, label) } : {}),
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
  });
}

import { isClassAssetType, isEditorUtilityObjectClass } from "@haptic/core";
import type { ClassPickerEntry } from "@haptic/editor-kit";
import { namedClassEntries } from "./class-picker-entries";
import { classIdFromClassAsset, classParentLookup } from "./content-browser-helpers";

export function editorUtilityObjectClassEntries(
  assets: ReadonlyArray<{
    path?: string;
    header: { type: string; name: string; parentClass?: string | null };
  }>,
): ClassPickerEntry[] {
  const parentOf = classParentLookup(assets);
  const entries: Omit<ClassPickerEntry, "classId">[] = [
    {
      id: "EditorUtilityObject",
      name: "Editor Utility Object",
      group: "Engine",
    },
  ];
  for (const asset of assets) {
    if (!isClassAssetType(asset.header.type)) continue;
    const id = classIdFromClassAsset(asset);
    if (id === "EditorUtilityObject") continue;
    if (!isEditorUtilityObjectClass(id, parentOf)) continue;
    entries.push({
      id,
      name: asset.header.name,
      group: "Project",
    });
  }
  return namedClassEntries(entries, assets);
}

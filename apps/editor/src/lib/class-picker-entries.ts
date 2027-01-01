import { isClassAssetType } from "@haptic/core";
import { classListLabels, type ClassPickerEntry } from "@haptic/editor-kit";
import { classAssetLabels, classIdFromClassAsset, type ClassAssetRef } from "./class-asset-lookup";
import { classLabel } from "./code-members";
import { folderPathLabel } from "./content-browser-tree";

/** Each Class or Code asset's file by its class id (the first file of a shared id wins), as the editor shows paths. */
function classAssetPaths(assets: readonly ClassAssetRef[]): ReadonlyMap<string, string> {
  const paths = new Map<string, string>();
  for (const asset of assets) {
    if (!asset.path || !isClassAssetType(asset.header.type)) continue;
    const id = classIdFromClassAsset(asset);
    if (!paths.has(id)) paths.set(id, folderPathLabel(asset.path));
  }
  return paths;
}

/**
 * Picker entries with each class's id where its name is another text, and its file: a list shows the folder of each
 * Class that shares its name with another (`classListLabels`), as nothing else tells those apart on a touch screen.
 */
export function namedClassEntries(entries: readonly Omit<ClassPickerEntry, "classId" | "path">[], assets: readonly ClassAssetRef[]): ClassPickerEntry[] {
  const paths = classAssetPaths(assets);
  return entries.map((entry) => {
    const path = paths.get(entry.id);
    return { ...entry, ...(entry.name === entry.id && !entry.idLine ? {} : { classId: entry.id }), ...(path ? { path } : {}) };
  });
}

/** What a list that names the Classes `classIds` shows each by: its name, with its folder where another of them has the same one. */
export function classLabelsAmong(classIds: Iterable<string>, assets: readonly ClassAssetRef[]): (classId: string) => string {
  const nameOf = classAssetLabels(assets);
  const paths = classAssetPaths(assets);
  const ids = [...new Set(classIds)];
  const labels = classListLabels(ids.map((id) => ({ name: classLabel(id, nameOf), path: paths.get(id) })));
  const byId = new Map(ids.map((id, index) => [id, labels[index]!]));
  return (classId) => byId.get(classId) ?? classLabel(classId, nameOf);
}

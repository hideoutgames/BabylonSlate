import type { IndexedAsset } from "@haptic/assets";
import { titleForBtClassId, type BehaviourTreeClasses } from "@haptic/behaviour-tree";
import { isClassAssetType } from "@haptic/core";
import { walkAncestry } from "@haptic/editor-kit";
import { isLockedEngineClassId } from "@haptic/object-model";
import { classAssetLabels, classIdFromClassAsset, classParentLookup, knownClassLookup, type ClassAssetRef } from "./class-asset-lookup";
import { classLabel } from "./code-members";
import { folderPathLabel } from "./content-browser-tree";

/** What the editor shows a tree's node, decorator or service by: the name of its Class among `assets`, or a built-in one's title. */
export function behaviourTreeClassTitles(assets: readonly ClassAssetRef[]): (classId: string) => string {
  const nameOf = classAssetLabels(assets);
  return (classId) => titleForBtClassId(nameOf(classId) ?? classId);
}

/** The project's Classes as a tree's checks ask for them (`validateBehaviourTree`); `assets` is the whole project's. */
export function behaviourTreeClasses(assets: readonly IndexedAsset[]): BehaviourTreeClasses {
  const classes = new Map<string, IndexedAsset>();
  for (const asset of assets) {
    if (!isClassAssetType(asset.header.type)) continue;
    const classId = classIdFromClassAsset(asset);
    if (!classes.has(classId)) classes.set(classId, asset);
  }
  const parentOf = classParentLookup(assets);
  const isBasedOn = (classId: string, base: string) => walkAncestry(classId, parentOf).includes(base);
  /** A Class's name with its folder: the two that a message names may share the name. */
  const placed = (asset: IndexedAsset) => `${asset.header.name} (${folderPathLabel(asset.path.slice(0, asset.path.lastIndexOf("/")))})`;
  return {
    has: knownClassLookup(assets),
    title: behaviourTreeClassTitles(assets),
    misplaced: (classId, base) => {
      const asset = classes.get(classId);
      // Another id a Class answers to says nothing of what it is based on.
      if ((!asset && !isLockedEngineClassId(classId)) || isBasedOn(classId, base)) return null;
      const meant = [...classes].find(([id, { header }]) => header.name === classId && isBasedOn(id, base))?.[1];
      return { name: asset ? placed(asset) : classLabel(classId), ...(meant ? { meant: placed(meant) } : {}) };
    },
  };
}

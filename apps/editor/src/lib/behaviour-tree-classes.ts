import type { IndexedAsset } from "@haptic/assets";
import { titleForBtClassId, type BehaviourTreeClasses } from "@haptic/behaviour-tree";
import { classAssetLabels, knownClassLookup, type ClassAssetRef } from "./class-asset-lookup";

/** What the editor shows a tree's node, decorator or service by: the name of its Class among `assets`, or a built-in one's title. */
export function behaviourTreeClassTitles(assets: readonly ClassAssetRef[]): (classId: string) => string {
  const nameOf = classAssetLabels(assets);
  return (classId) => titleForBtClassId(nameOf(classId) ?? classId);
}

/** The project's Classes as a tree's checks ask for them (`validateBehaviourTree`); `assets` is the whole project's. */
export function behaviourTreeClasses(assets: readonly IndexedAsset[]): BehaviourTreeClasses {
  return { has: knownClassLookup(assets), title: behaviourTreeClassTitles(assets) };
}

import { isClassAssetType } from "@haptic/core";
import { err, type Result } from "@haptic/core";
import { walkAncestry } from "@haptic/editor-kit";
import {
  ClassRegistry,
  ENGINE_BASE_CLASSES,
  isLockedEngineClassId,
  type ReparentResult,
} from "@haptic/object-model";
import {
  classIdFromClassAsset,
  type ClassAssetRef,
} from "./class-asset-lookup";
import { engineClassDisplayName } from "./code-members";

export type ParentOf = (id: string) => string | null | undefined;

/**
 * The engine base that sets what kind of object a Class makes: the engine base nearest the root of its
 * ancestry under Object (Actor, Game Instance, Game Subsystem, Scene Subsystem, Function Library, a
 * Behaviour Tree node base, …). An Editor Function Library is its own kind, never a runtime Function Library.
 * A Class with no engine base under Object is an Object. Null when the ancestry does not reach Object (a parent
 * asset that is missing or not loaded): the kind is unknown, never guessed.
 */
export function classKindBase(classId: string, parentOf: ParentOf): string | null {
  const rootFirst = walkAncestry(classId, parentOf).reverse();
  if (rootFirst[0] !== "Object") return null;
  if (rootFirst.includes("EditorFunctionLibrary")) return "EditorFunctionLibrary";
  const engineBases: readonly string[] = ENGINE_BASE_CLASSES;
  return rootFirst.find((id) => id !== "Object" && engineBases.includes(id)) ?? "Object";
}

/** The first parent up `classId`'s ancestry that cannot be found. */
function missingAncestor(classId: string, parentOf: ParentOf): string {
  return walkAncestry(classId, parentOf).at(-1)!;
}

/**
 * Why `newParentId` cannot become `classId`'s parent, or null when it can. Reparenting keeps the Class's kind
 * ({@link classKindBase}): a Game Instance stays under Game Instance, a subsystem under its subsystem base, an
 * Actor under Actor. A parent of unknown kind is refused; a Class of unknown kind may take only an Actor parent,
 * which is all the editor allowed before it knew kinds, so repairing a Class whose parent was deleted stays
 * possible. The Inspector's Parent Class list (`reparentParentOptions`) and the reparent itself both use this rule.
 * This module stays free of the Content Browser barrel: the document provider on the boot path imports it.
 */
export function reparentRefusal(classId: string, newParentId: string, parentOf: ParentOf): string | null {
  if (newParentId === classId || walkAncestry(newParentId, parentOf).includes(classId)) {
    return `${classId} cannot be its own parent or the child of one of its subclasses.`;
  }
  const targetKind = classKindBase(newParentId, parentOf);
  if (targetKind === null) {
    return `${newParentId}'s parent class ${missingAncestor(newParentId, parentOf)} cannot be found, so it cannot be a parent until that is fixed.`;
  }
  const kind = classKindBase(classId, parentOf);
  if (kind === null) {
    return targetKind === "Actor"
      ? null
      : `${classId}'s parent class ${missingAncestor(classId, parentOf)} cannot be found, so its kind is unknown and only an Actor parent is allowed.`;
  }
  if (kind === targetKind) return null;
  const kindName = engineClassDisplayName(kind);
  const article = /^[AEIOU]/.test(kindName) ? "an" : "a";
  return `${classId} is ${article} ${kindName} Class, so its parent must be ${kindName} or a Class under it, not ${newParentId}. Create a new Class to make another kind.`;
}

function editorClassRegistryFromAssets(
  assets: ReadonlyArray<ClassAssetRef>,
): ClassRegistry {
  const registry = new ClassRegistry();
  const pending = assets
    .filter((asset) => isClassAssetType(asset.header.type))
    .map((asset) => ({
      id: classIdFromClassAsset(asset),
      parentClassId: asset.header.parentClass ?? "Actor",
    }))
    .filter((entry) => !registry.has(entry.id));
  const remaining = [...pending];
  while (remaining.length > 0) {
    const index = remaining.findIndex(
      (entry) => !entry.parentClassId || registry.has(entry.parentClassId),
    );
    if (index < 0) {
      // A parent no asset declares is a root of unknown kind, so the Classes under it can still take another parent.
      const orphan = remaining.find((entry) => !remaining.some((other) => other.id === entry.parentClassId));
      if (!orphan) break;
      registry.register({ id: orphan.parentClassId, parentClassId: null, kind: "other", variables: [], implementedInterfaces: [] });
      continue;
    }
    const entry = remaining.splice(index, 1)[0]!;
    registry.register({
      id: entry.id,
      parentClassId: entry.parentClassId,
      kind: "actor",
      variables: [],
      implementedInterfaces: [],
    });
  }
  return registry;
}

/** Validate a Class header reparent. Does not rewrite graph members or components. */
export function tryReparentUserClass(options: {
  classId: string;
  newParentId: string;
  assets: ReadonlyArray<ClassAssetRef>;
}): Result<ReparentResult, string> {
  const { classId, newParentId, assets } = options;
  if (isLockedEngineClassId(classId)) {
    return err(`cannot reparent engine class: ${classId}`);
  }
  const registry = editorClassRegistryFromAssets(assets);
  if (!registry.has(classId)) {
    return err(`unknown class: ${classId}`);
  }
  if (!registry.has(newParentId)) {
    return err(`unknown class: ${newParentId}`);
  }
  const refusal = reparentRefusal(classId, newParentId, (id) => registry.get(id)?.parentClassId);
  if (refusal) return err(refusal);
  return registry.reparent(classId, newParentId);
}

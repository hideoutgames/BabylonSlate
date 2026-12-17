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
import { buildParentClassTreeRows, parentClassPickerScope } from "./content-browser-helpers";

type ParentOf = (id: string) => string | null | undefined;

/**
 * The engine base that sets what kind of object a Class makes: the engine base nearest the root of its
 * ancestry under Object (Actor, Game Instance, Game Subsystem, Scene Subsystem, Function Library, a
 * Behaviour Tree node base, …). An Editor Function Library is its own kind, never a runtime Function Library.
 * A Class with no engine base under Object is an Object.
 */
export function classKindBase(classId: string, parentOf: ParentOf): string {
  const rootFirst = walkAncestry(classId, parentOf).reverse();
  if (rootFirst.includes("EditorFunctionLibrary")) return "EditorFunctionLibrary";
  const engineBases: readonly string[] = ENGINE_BASE_CLASSES;
  return rootFirst.find((id) => id !== "Object" && engineBases.includes(id)) ?? "Object";
}

/**
 * Why `newParentId` cannot become `classId`'s parent, or null when it can. Reparenting keeps the Class's kind
 * ({@link classKindBase}): a Game Instance stays under Game Instance, a subsystem under its subsystem base, an
 * Actor under Actor. The Inspector's Parent Class list and the reparent itself both use this rule.
 */
export function reparentRefusal(classId: string, newParentId: string, parentOf: ParentOf): string | null {
  if (newParentId === classId || walkAncestry(newParentId, parentOf).includes(classId)) {
    return `${classId} cannot be its own parent or the child of one of its subclasses.`;
  }
  const kind = classKindBase(classId, parentOf);
  const targetKind = classKindBase(newParentId, parentOf);
  if (kind === targetKind) return null;
  const kindName = engineClassDisplayName(kind);
  const article = /^[AEIOU]/.test(kindName) ? "an" : "a";
  return `${classId} is ${article} ${kindName} Class, so its parent must be ${kindName} or a Class under it, not ${newParentId}. Create a new Class to make another kind.`;
}

/**
 * The parents the Inspector offers a Class: the rows New Asset's Parent Class tree lists for a Class
 * (`buildParentClassTreeRows`, so both lists hold the same candidates and depth limit), less those
 * {@link reparentRefusal} refuses. Tree order.
 */
export function reparentParentOptions(
  classId: string,
  assets: ReadonlyArray<ClassAssetRef>,
  parentOf: ParentOf,
): { id: string; group: "Engine" | "Project" }[] {
  return buildParentClassTreeRows(assets, parentClassPickerScope("Class"))
    .filter((row) => row.selectable && reparentRefusal(classId, row.id, parentOf) === null)
    .map((row) => ({ id: row.id, group: row.group }));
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
  let guard = pending.length + 1;
  const remaining = [...pending];
  while (remaining.length > 0 && guard > 0) {
    guard -= 1;
    const index = remaining.findIndex(
      (entry) => !entry.parentClassId || registry.has(entry.parentClassId),
    );
    if (index < 0) break;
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

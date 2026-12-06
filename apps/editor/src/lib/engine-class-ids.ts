/**
 * Engine class ids, apart from the asset lookups so graph code can read them
 * without the compiler. `class-asset-lookup` re-exports `isEngineClassId`.
 */
import { engineParentOf } from "@haptic/editor-kit";
import { isLockedEngineClassId } from "@haptic/object-model";

/** Whether a class id names an engine class, which no project Class can take. */
export function isEngineClassId(classId: string): boolean {
  return isLockedEngineClassId(classId) || engineParentOf(classId) !== undefined;
}

/**
 * Whether a Class with this parent has a parent script for Call Parent to run: its parent is a project or plugin
 * Class or Code asset. An engine parent (Actor, Object, a component, a Behaviour Tree base, the Scene or Scene Layer
 * an embedded script runs as) has no script, so a call to it would do nothing.
 */
export function hasParentScript(parentClassId: string | null | undefined): boolean {
  const parent = parentClassId?.trim();
  return Boolean(parent) && !isEngineClassId(parent!);
}

/**
 * A new Code asset's source, and the lifecycle a Code class of a given parent has. The lifecycle is
 * the one a graph Class of the same parent offers (`nativeEventStubs`, which decides the native
 * events of a new Class graph and its Events + menu), narrowed to the lifecycle methods a Code class
 * defines (`CODE_LIFECYCLE_METHODS`): Begin Play, Tick and Destroyed for Actors and components;
 * On Init (+ Tick where the base ticks) and On End for the Game Instance and subsystems.
 */
import { CODE_LIFECYCLE_METHODS, type CodeLifecycleMethod } from "@haptic/core";
import { engineParentOf } from "@haptic/editor-kit";
import { nativeEventStubs } from "./class-event-catalog";

type ParentOf = (classId: string) => string | null | undefined;

/** The lifecycle methods of a Code class whose parent is `parentClass` (an engine base or a Code asset's class). */
export function codeLifecycleFor(parentClass: string, parentOf?: ParentOf): CodeLifecycleMethod[] {
  const lookup = (id: string) => parentOf?.(id) ?? engineParentOf(id) ?? null;
  const events = new Set(nativeEventStubs({ parentClass, parentOf: lookup, assetType: "Class" }).map((stub) => stub.eventType));
  return CODE_LIFECYCLE_METHODS.filter((row) => events.has(row.eventType));
}

/**
 * The source New Asset writes for a Code asset: an empty class of `parentClass` with each lifecycle
 * method calling its parent's, as a new Class graph's events call their parent's. No fields.
 */
export function codeTemplateSource(className: string, parentClass: string, parentOf?: ParentOf): string {
  const methods = codeLifecycleFor(parentClass, parentOf).map((row) => {
    const params = row.params.map((param) => `${param.name}: ${param.type}`).join(", ");
    const args = row.params.map((param) => param.name).join(", ");
    return `  ${row.method}(${params}) {\n    super.${row.method}(${args});\n  }`;
  });
  return `export default class ${className} extends ${parentClass} {\n${methods.join("\n\n")}${methods.length ? "\n" : ""}}\n`;
}

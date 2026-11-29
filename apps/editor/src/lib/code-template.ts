/**
 * A new Code asset's source. Written once, when New Asset creates the asset: reparenting rewrites only the
 * `extends` name. The methods are the template members of the Parent's engine base (`codeBaseMembersFor`, the
 * table a graph Class's native events and overridable functions come from): a base's lifecycle where it has one
 * (Begin Play, Tick and Destroyed; On Init, Tick and On End), else every event and overridable function the engine
 * calls on it. A Code parent's class gets its root engine base's.
 */
import type { CodeBaseMember } from "@haptic/object-model";
import { codeEngineMembersFor, codeMemberStub } from "./code-members";

type ParentOf = (classId: string) => string | null | undefined;

/** The members a new Code class of `parentClass` (an engine base or a Code asset's class) is written with. */
export function codeTemplateMembers(parentClass: string, parentOf?: ParentOf): CodeBaseMember[] {
  return codeEngineMembersFor(parentClass, parentOf).filter((member) => member.template);
}

/**
 * The source New Asset writes for a Code asset: a class of `parentClass` with one method per template member,
 * each calling its parent's (and returning its result where the engine reads one). No fields; a base with no
 * members (a Function Library) gets an empty class.
 */
export function codeTemplateSource(className: string, parentClass: string, parentOf?: ParentOf): string {
  const methods = codeTemplateMembers(parentClass, parentOf).map((member) => codeMemberStub(member));
  return `export default class ${className} extends ${parentClass} {\n${methods.join("\n\n")}${methods.length ? "\n" : ""}}\n`;
}

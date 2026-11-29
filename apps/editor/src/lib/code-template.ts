/**
 * A new Code asset's source. Written once, when New Asset creates the asset; after that the source is the
 * class's only description (its parent is what `extends` names). It starts with a constructor (setting
 * `this.tickEnabled` on a base that ticks). The methods are the template members of the Parent's engine base (`codeBaseMembersFor`, the
 * table a graph Class's native events and overridable functions come from): a base's lifecycle where it has one
 * (Begin Play, Tick and Destroyed; On Init, Tick and On End), else every event and overridable function the engine
 * calls on it. A Code parent's class gets its root engine base's.
 */
import type { CodeBaseMember } from "@haptic/object-model";
import { codeBaseTicks, codeEngineMembersFor, codeMemberStub } from "./code-members";

type ParentOf = (classId: string) => string | null | undefined;

/** The members a new Code class of `parentClass` (an engine base or a Code asset's class) is written with. */
export function codeTemplateMembers(parentClass: string, parentOf?: ParentOf): CodeBaseMember[] {
  return codeEngineMembersFor(parentClass, parentOf).filter((member) => member.template);
}

/**
 * The constructor New Asset writes (and completion offers when a class has none) for a class of `parentClass`:
 * `super()`, then `this.tickEnabled = true` where the base ticks. Never `tickInterval`.
 */
export function codeConstructorStub(parentClass: string, parentOf?: ParentOf, indent = "  ", unit = "  "): string {
  const ticks = codeBaseTicks(codeEngineMembersFor(parentClass, parentOf));
  return [`${indent}constructor() {`, `${indent}${unit}super();`, ...(ticks ? [`${indent}${unit}this.tickEnabled = true;`] : []), `${indent}}`].join("\n");
}

/**
 * The source New Asset writes for a Code asset: a class of `parentClass` that starts with its constructor, then
 * one method per template member, each calling its parent's (and returning its result where the engine reads
 * one). No fields. `extendsName` is what `extends` names: an engine base's id, or a Code parent's class name.
 */
export function codeTemplateSource(className: string, parentClass: string, parentOf?: ParentOf, extendsName = parentClass): string {
  const methods = [codeConstructorStub(parentClass, parentOf), ...codeTemplateMembers(parentClass, parentOf).map((member) => codeMemberStub(member))];
  return `export default class ${className} extends ${extendsName} {\n${methods.join("\n\n")}\n}\n`;
}

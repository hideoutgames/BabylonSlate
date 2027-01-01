/**
 * A Code class's engine members, read from the one table every engine base's members come from
 * (`codeBaseMembersFor` in the object model): the base a Parent resolves to, a member's signature and the stub
 * New Asset and override completion write for it, and the member names of every other base, which validation
 * reports when a class defines one its own base never calls.
 */
import { ENGINE_CODE_BASE_CLASSES, codeBaseMembersFor, isLockedEngineClassId, type CodeBaseMember } from "@haptic/object-model";
import { engineParentOf, walkAncestry } from "@haptic/editor-kit";
import type { CodeMethod } from "./code-source";

type ParentOf = (classId: string) => string | null | undefined;

/** The engine base a class of Parent `parentClass` extends: the nearest engine class in its ancestry. */
export function codeEngineBaseOf(parentClass: string, parentOf?: ParentOf): string {
  const ancestry = walkAncestry(parentClass, (id) => parentOf?.(id) ?? engineParentOf(id) ?? null);
  return ancestry.find((id) => engineParentOf(id) !== undefined) ?? "Object";
}

/** The engine members a class of Parent `parentClass` has (its engine base's, intermediate bases included). */
export function codeEngineMembersFor(parentClass: string, parentOf?: ParentOf): readonly CodeBaseMember[] {
  return codeBaseMembersFor(codeEngineBaseOf(parentClass, parentOf)).members;
}

/** Whether a base's classes tick: it has the engine's Tick event, and so `tickEnabled` and `tickInterval`. */
export function codeBaseTicks(members: readonly Pick<CodeBaseMember, "eventType">[]): boolean {
  return members.some((member) => member.eventType === "flow.event.tick");
}

/** An engine class's name as the editor shows it: `GameInstance` → `Game Instance`, `BTTask` → `BT Task`, `Post-Processing` hyphenated. */
export function engineClassDisplayName(classId: string): string {
  return classId
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([A-Za-z])(\d)/g, "$1 $2")
    .replace("Post Process", "Post-Process");
}

/**
 * A Class as menus and messages name it: an engine Class by its display name (`Game Subsystem`), a project Class by the
 * name `nameOf` (`classAssetLabels`) has for it, else by its id.
 */
export function classLabel(classId: string, nameOf?: (classId: string) => string | undefined): string {
  return isLockedEngineClassId(classId) ? engineClassDisplayName(classId) : nameOf?.(classId) ?? classId;
}

/** `(alpha: number): number`, the signature completion shows for a member. */
export function codeMemberSignature(member: Pick<CodeBaseMember, "params" | "returns">): string {
  const params = member.params.map((param) => `${param.name}: ${param.type}`).join(", ");
  return `(${params})${member.returns ? `: ${member.returns}` : ""}`;
}

/** What a stub and a signature are written from: an engine base's member or a Code ancestor's method. */
export type CodeStubMember = Pick<CodeBaseMember, "name" | "params" | "returns"> & { description?: string };

/** A Code ancestor's method in the shape a stub is written from: its own parameters and return annotation. */
export function codeAncestorStub(method: Pick<CodeMethod, "name" | "params" | "returnAnnotation">): CodeStubMember {
  const returns = method.returnAnnotation.replace(/\s+/g, "");
  return {
    name: method.name,
    params: method.params.map((param) => ({ name: param.name, type: param.annotation || "unknown", source: { kind: "arg" as const, key: param.name } })),
    ...(returns && !/^(?:void|undefined|never)$/.test(returns) ? { returns: method.returnAnnotation } : {}),
  };
}

/**
 * The method New Asset and override completion write for a member, at `indent`: marked `override`, its signature,
 * and a body that calls the parent's (returning its result when the engine reads one).
 */
export function codeMemberStub(member: Pick<CodeBaseMember, "name" | "params" | "returns">, indent = "  ", unit = "  "): string {
  const args = member.params.map((param) => param.name).join(", ");
  const call = `super.${member.name}(${args});`;
  return `${indent}override ${member.name}${codeMemberSignature(member)} {\n${indent}${unit}${member.returns ? `return ${call}` : call}\n${indent}}`;
}

let foreignNames: ReadonlyMap<string, readonly CodeBaseMember[]> | null = null;

/**
 * Every engine base's members by method name, across the bases a class can extend, except component events: their
 * names are common words (`hit`, `click`), which are engine members only on the Actor and Actor Component bases that
 * receive them (`CodeBaseMember.componentEvent`) and ordinary methods on every other base.
 */
export function engineMembersByName(): ReadonlyMap<string, readonly CodeBaseMember[]> {
  if (foreignNames) return foreignNames;
  const byName = new Map<string, CodeBaseMember[]>();
  for (const base of ENGINE_CODE_BASE_CLASSES) {
    for (const member of codeBaseMembersFor(base).members) {
      if (member.componentEvent) continue;
      const list = byName.get(member.name) ?? [];
      if (!list.includes(member)) list.push(member);
      byName.set(member.name, list);
    }
  }
  foreignNames = byName;
  return byName;
}

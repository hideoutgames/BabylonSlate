/**
 * The one way a document reference finds the Class member it names: by the member's id, in the
 * Class the reference is bound to or the nearest ancestor that declares it. Names are never
 * compared: a name stored on a reference is a display snapshot (see `.agents/reference/architecture/scripting.md`).
 */

/** The member kinds a graph node references by id. */
export type MemberReferenceKind = "variable" | "function" | "event" | "dispatcher";

/** A declaration as the resolver reads it. */
export type ResolvableMember = { id: string; kind: string; name: string };

/**
 * The project's Classes as the resolver walks them. `membersOf` answers a project Class's
 * declarations (its custom events include those placed only as canvas nodes), `null` for a Class
 * whose members have no ids (an engine Class: its members are engine-owned and keep name identity),
 * and `undefined` for a Class not known here.
 */
export type MemberLineage<M extends ResolvableMember = ResolvableMember> = {
  parentOf: (classId: string) => string | null | undefined;
  membersOf: (classId: string) => readonly M[] | null | undefined;
};

export type MemberResolution<M extends ResolvableMember = ResolvableMember> =
  /** Found: `classId` is the Class that declares it. */
  | { status: "resolved"; classId: string; member: M }
  /** The bound lineage is known and declares no member with that id: the reference dangles. */
  | { status: "dangling" }
  /** The bound Class is not a project Class known here, or its members keep name identity: nothing to resolve. */
  | { status: "unknown" };

/**
 * Resolve `memberId` of `kind` from `boundClassId` up its ancestry, nearest first. The walk stops
 * at the first Class without ids (an engine base) or one not known here: a member not found by then
 * dangles. A missing `memberId` on a reference into a project Class dangles too; nothing falls back
 * to the name.
 */
export function resolveMember<M extends ResolvableMember>(
  lineage: MemberLineage<M>,
  boundClassId: string | undefined,
  kind: MemberReferenceKind,
  memberId: string | undefined,
): MemberResolution<M> {
  if (!boundClassId) return { status: "unknown" };
  if (!lineage.membersOf(boundClassId)) return { status: "unknown" };
  if (!memberId) return { status: "dangling" };
  const seen = new Set<string>();
  for (let classId: string | null | undefined = boundClassId; classId && !seen.has(classId); classId = lineage.parentOf(classId)) {
    seen.add(classId);
    const members = lineage.membersOf(classId);
    if (!members) return { status: "dangling" };
    const member = members.find((entry) => entry.id === memberId && entry.kind === kind);
    if (member) return { status: "resolved", classId, member };
  }
  return { status: "dangling" };
}

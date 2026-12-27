/** What a Class loses when its parent changes: the uses it makes of members only the old parent's lineage has. */
import type { SerializedGraph } from "@haptic/core";
import { walkAncestry } from "@haptic/editor-kit";
import { countDocumentReferences, type MemberReferenceTarget } from "./member-references";

type ParentOf = (id: string) => string | null | undefined;

function declaredTargets(classId: string, graph: SerializedGraph | undefined): MemberReferenceTarget[] {
  return (graph?.members ?? []).flatMap((member): MemberReferenceTarget[] => {
    if (member.functionId) return [];
    switch (member.kind) {
      case "variable": return member.propertyKey ? [] : [{ kind: "variable", classId, variableId: member.id }];
      case "function": return [{ kind: "function", classId, functionId: member.id, name: member.name }];
      case "event": return [{ kind: "event", classId, eventId: member.id, name: member.name }];
      case "dispatcher": return [{ kind: "dispatcher", classId, dispatcherId: member.id, name: member.name }];
      default: return [];
    }
  });
}

/**
 * How many nodes, overrides and Class Defaults of `classId` name a member that `newParentId` does not have: each stops
 * working when it becomes the parent. Members of engine classes are not looked at.
 */
export function reparentLostUses(options: {
  classId: string;
  graph: SerializedGraph;
  parentId: string;
  newParentId: string;
  classGraphs: Readonly<Record<string, SerializedGraph>>;
  parentOf: ParentOf;
}): number {
  const { classId, classGraphs, parentOf } = options;
  const kept = new Set(walkAncestry(options.newParentId, parentOf));
  const targets = walkAncestry(options.parentId, parentOf)
    .filter((id) => !kept.has(id))
    .flatMap((id) => declaredTargets(id, classGraphs[id]));
  if (targets.length === 0) return 0;
  // Another asset's document, as a subclass is to the Class that declares the members: its overrides and Call Parent count.
  return countDocumentReferences(targets, {
    assetGuid: classId, assetName: classId, isThisAsset: false, selfClassId: classId, content: options.graph,
  }, { parentOf });
}

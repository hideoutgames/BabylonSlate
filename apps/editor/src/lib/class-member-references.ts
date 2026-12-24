import type { SerializedGraph } from "@haptic/core";
import { implementsInterface, type ClassMemberEditContext } from "./class-members";
import type { MemberReferenceTarget } from "./member-references";

/** The Class tree row fields that say what a member is. */
export type ClassMemberReferenceRow = {
  kind: "variable" | "function" | "event" | "interface" | "dispatcher";
  name: string;
  detail?: string;
  inherited?: boolean;
  eventType?: string;
  functionId?: string;
  assetGuid?: string;
  componentId?: string;
};

/**
 * What deleting these Class tree rows can leave broken, for the reference
 * check: one target per declared member, by its id; native events and
 * component rows have none. `deletedFunctionIds` are the
 * function graphs going with the delete, whose contents do not count.
 */
export function classMemberReferenceTargets(
  graph: SerializedGraph,
  rows: ReadonlyArray<ClassMemberReferenceRow | undefined>,
  context: ClassMemberEditContext & { classId?: string },
): { targets: MemberReferenceTarget[]; deletedFunctionIds: Set<string> } {
  const classId = context.classId ?? "";
  const targets: MemberReferenceTarget[] = [];
  const deletedFunctionIds = new Set<string>();
  for (const row of rows) {
    if (!row || row.inherited || row.componentId) continue;
    const id = row.detail ?? "";
    const declared = (graph.members ?? []).find((member) => member.id === id);
    switch (row.kind) {
      case "variable":
        if (declared) {
          targets.push({
            kind: "variable",
            classId,
            variableId: declared.id,
            ...(declared.functionId ? { functionId: declared.functionId } : {}),
          });
        }
        break;
      case "function":
        if (!declared) break;
        deletedFunctionIds.add(declared.id);
        targets.push({ kind: "function", classId, functionId: declared.id, name: declared.name });
        break;
      case "event":
        if ((row.eventType ?? "flow.event.custom") === "flow.event.custom" && id) {
          targets.push({ kind: "event", classId, eventId: declared?.id ?? id, name: row.name });
        }
        break;
      case "dispatcher":
        if (declared) targets.push({ kind: "dispatcher", classId, dispatcherId: declared.id, name: declared.name });
        break;
      case "interface": {
        const interfaceGuid = declared?.assetGuid ?? row.assetGuid;
        // Its calls stay valid while another row or a parent implements it.
        const deleted = new Set(rows.map((deletedRow) => deletedRow?.detail));
        const kept = (graph.members ?? []).filter((member) => !deleted.has(member.id));
        if (interfaceGuid && !implementsInterface(kept, interfaceGuid, context)) targets.push({ kind: "interface", classId, interfaceGuid });
        break;
      }
    }
  }
  return { targets, deletedFunctionIds };
}

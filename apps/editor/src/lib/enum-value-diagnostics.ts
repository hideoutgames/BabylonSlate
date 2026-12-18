/**
 * Compiler Results warnings (`enum.missing_member`) for the stored Enum values of documents the runtime reads raw:
 * Data assets, Structures, Blackboards, Behaviour Trees, Timeline Clip assets and Save Games, worded by display names.
 * A placed actor's or component's values are reported per actor (`class-variable-value-diagnostics.ts`), graphs by
 * validation (`graph-validation.ts`).
 */
import { diagnostic, type Diagnostic } from "@haptic/scripting";
import { danglingEnumValueMessage } from "./enum-member-messages";
import { missingEnumMembersInDocument, type RuntimeValueContext } from "./runtime-document-values";

/** Document types whose stored Enum values this reports. */
export const ENUM_VALUE_DIAGNOSTIC_TYPES: ReadonlySet<string> = new Set([
  "DataTree", "DataDefinition", "Structure", "Blackboard", "BehaviourTree", "TimelineClip2D", "TimelineClip3D", "SaveGame",
]);

export function storedEnumValueDiagnostics(
  documents: ReadonlyArray<{ type: string; path: string; name: string; graphId: string; payload: unknown }>,
  context: RuntimeValueContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const document of documents) {
    if (!ENUM_VALUE_DIAGNOSTIC_TYPES.has(document.type)) continue;
    for (const missing of missingEnumMembersInDocument(document.payload, context)) {
      out.push(diagnostic({
        severity: "warning",
        code: "enum.missing_member",
        message: `${document.name} holds an Enum value: ${danglingEnumValueMessage(context.schemas.enums[missing.enumGuid]?.name)}; the game uses the first member`,
        assetGuid: document.path,
        graphId: document.graphId,
      }));
    }
  }
  return out;
}

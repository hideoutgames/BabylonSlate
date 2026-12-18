/**
 * Compiler Results warnings for the stored Enum and Structure values of documents the runtime reads raw: Data assets,
 * Structures, Blackboards, Behaviour Trees, Timeline Clip assets and Save Games, worded by display names. A value naming
 * a deleted Enum member is `enum.missing_member`; a Structure value holding a deleted field's key is
 * `struct.missing_field`, one whose retyped field no longer takes its value `struct.value_type_mismatch`. A placed actor's
 * or component's values are reported per actor (`class-variable-value-diagnostics.ts`), graphs by validation
 * (`graph-validation.ts`).
 */
import { diagnostic, type Diagnostic } from "@haptic/scripting";
import { danglingEnumValueMessage, danglingStructFieldMessage, structFieldTypeMismatchMessage } from "./enum-member-messages";
import { missingEnumMembersInDocument, structValueProblemsInDocument, type RuntimeValueContext } from "./runtime-document-values";

/** Document types whose stored Enum and Structure values this reports. */
export const TYPE_VALUE_DIAGNOSTIC_TYPES: ReadonlySet<string> = new Set([
  "DataTree", "DataDefinition", "Structure", "Blackboard", "BehaviourTree", "TimelineClip2D", "TimelineClip3D", "SaveGame",
]);

export function storedTypeValueDiagnostics(
  documents: ReadonlyArray<{ type: string; path: string; name: string; graphId: string; payload: unknown }>,
  context: RuntimeValueContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const document of documents) {
    if (!TYPE_VALUE_DIAGNOSTIC_TYPES.has(document.type)) continue;
    const anchor = { assetGuid: document.path, graphId: document.graphId };
    for (const missing of missingEnumMembersInDocument(document.payload, context)) {
      out.push(diagnostic({
        severity: "warning",
        code: "enum.missing_member",
        message: `${document.name} holds an Enum value: ${danglingEnumValueMessage(context.schemas.enums[missing.enumGuid]?.name)}; the game uses the first member`,
        ...anchor,
      }));
    }
    for (const problem of structValueProblemsInDocument(document.payload, context)) {
      const structName = context.schemas.structs[problem.structGuid]?.name;
      out.push(problem.kind === "missingField"
        ? diagnostic({ severity: "warning", code: "struct.missing_field", message: danglingStructFieldMessage(document.name, structName), ...anchor })
        : diagnostic({ severity: "warning", code: "struct.value_type_mismatch", message: structFieldTypeMismatchMessage(document.name, structName, problem.field, problem.value), ...anchor }));
    }
  }
  return out;
}

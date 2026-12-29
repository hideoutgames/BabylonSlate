/**
 * Compiler Results and Play warnings for the stored Enum and Structure values of documents the runtime reads raw:
 * Scenes and Scene Layers (Timeline keys and event-track values), Data assets, Structures, Blackboards, Behaviour
 * Trees, Animation Graphs, Timeline Clip assets and Save Games, worded by display names. A value naming a deleted Enum member is
 * `enum.missing_member`; a Structure value holding a deleted field's key is `struct.missing_field`, one whose retyped
 * field no longer takes its value `struct.value_type_mismatch`; a Data Tree Entry whose tree has no such entry is
 * `data.missing_entry`. Every place comes from the one stored-value walk
 * (`mapDocumentTypedValues`). A placed actor's, component's or Actor Switcher entry's values are reported per actor
 * instead (`class-variable-value-diagnostics.ts`, which opens the actor), and graphs by validation (`graph-validation.ts`).
 */
import { diagnostic, type Diagnostic } from "@haptic/scripting";
import { dataEntryPathsDigest } from "./data-graph";
import { diagnosticLocation } from "./diagnostic-details";
import { danglingEnumValueDiagnosticMessage, danglingStructFieldMessage, missingDataEntryMessage, structFieldTypeMismatchMessage } from "./enum-member-messages";
import { missingEnumMembersInDocument, storedRecordProblemsInDocument, type RuntimeValueContext, type StoredValueLocation } from "./runtime-document-values";

/** Document types whose stored Enum and Structure values this reports. */
export const TYPE_VALUE_DIAGNOSTIC_TYPES: ReadonlySet<string> = new Set([
  "Scene", "SceneLayer", "DataTree", "DataDefinition", "Structure", "Blackboard", "BehaviourTree", "TimelineClip2D", "TimelineClip3D", "SaveGame",
  "AnimationGraph3D", "AnimationGraph2D",
]);

/** Document types whose placed actors' values `classVariableValueDiagnostics` reports, each on its actor. */
const PER_ACTOR_TYPES: ReadonlySet<string> = new Set(["Scene", "SceneLayer"]);

/** A place as messages name it: the document, then the location's parts (`Arena › Intro › Door › State`). */
function placeWords(document: string, location: StoredValueLocation): string {
  return diagnosticLocation(document, ...location.parts) ?? document;
}

const entryHolders = new WeakMap<object, boolean>();

/**
 * What the rows `storedTypeValueDiagnostics` last gave for `payload` depend on of the project's Data Trees: nothing
 * unless it holds a Data Tree Entry value. For caches of those rows, whose key it completes.
 */
export function dataTreeKeyOfRows(payload: object, context: RuntimeValueContext): string {
  return entryHolders.get(payload) ? dataEntryPathsDigest(context.schemas.dataEntryPaths) : "";
}

export function storedTypeValueDiagnostics(
  documents: ReadonlyArray<{ type: string; path: string; name: string; graphId: string; payload: unknown }>,
  context: RuntimeValueContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const document of documents) {
    if (!TYPE_VALUE_DIAGNOSTIC_TYPES.has(document.type)) continue;
    const reported = (location: StoredValueLocation) => !(location.kind === "variable" && PER_ACTOR_TYPES.has(document.type));
    const anchor = { assetGuid: document.path, graphId: document.graphId };
    for (const missing of missingEnumMembersInDocument(document.payload, context)) {
      if (!reported(missing.location)) continue;
      out.push(diagnostic({
        severity: "warning",
        code: "enum.missing_member",
        message: danglingEnumValueDiagnosticMessage(placeWords(document.name, missing.location), missing.enumGuid, context.schemas.enums),
        ...anchor,
      }));
    }
    const records = storedRecordProblemsInDocument(document.payload, context);
    if (typeof document.payload === "object" && document.payload !== null) entryHolders.set(document.payload, records.holdsDataTreeEntries);
    for (const missing of records.dataEntries) {
      if (!reported(missing.location)) continue;
      out.push(diagnostic({
        severity: "warning",
        code: "data.missing_entry",
        message: missingDataEntryMessage(placeWords(document.name, missing.location), missing),
        ...anchor,
      }));
    }
    for (const problem of records.structs) {
      if (!reported(problem.location)) continue;
      const structName = context.schemas.structs[problem.structGuid]?.name;
      const owner = placeWords(document.name, problem.location);
      out.push(problem.kind === "missingField"
        ? diagnostic({ severity: "warning", code: "struct.missing_field", message: danglingStructFieldMessage(owner, structName), ...anchor })
        : diagnostic({ severity: "warning", code: "struct.value_type_mismatch", message: structFieldTypeMismatchMessage(owner, structName, problem.field, problem.value), ...anchor }));
    }
  }
  return out;
}

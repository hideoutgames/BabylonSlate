/**
 * Compiler Results warnings for stored values of Class variables (`ClassVariableValues`): a placed actor's or a
 * component's value, or a child Class's Class Default, whose variable is gone (`member.missing_variable`, a warning
 * here: the value is kept and ignored) or whose variable's type no longer takes it (`member.value_type_mismatch`: the
 * game uses the default). A Structure value is also checked for a deleted field's key (`struct.missing_field`) and a
 * value its retyped field no longer takes (`struct.value_type_mismatch`), a Data Tree Entry for an entry its tree does
 * not have (`data.missing_entry`). Worded by display names, cause first; an
 * actor's warning opens the actor.
 */
import type { SerializedActor, SerializedGraph } from "@haptic/core";
import { diagnostic, missingDataEntryIn, missingEnumMemberIn, structValueProblemsIn, type Diagnostic, type TypeSchemas } from "@haptic/scripting";
import { danglingEnumValueDiagnosticMessage, danglingStructFieldMessage, missingDataEntryMessage, structFieldTypeMismatchMessage } from "./enum-member-messages";
import { engineClassDisplayName } from "./code-members";
import { lineageVariables, valueFitsVariable, valueTypeMismatchMessage, type LineageVariable } from "./class-variable-value-rows";

export type ClassVariableValueContext = {
  graphs: Readonly<Record<string, SerializedGraph>>;
  parentOf: (id: string) => string | null | undefined;
  /** Project Enums and Structures: a value naming a member its Enum no longer has is reported (`enum.missing_member`). */
  schemas?: Pick<TypeSchemas, "enums" | "structs" | "dataEntryPaths">;
  /** A project Class's display name by its id; an engine class reads as its spaced name. */
  classLabel?: (classId: string) => string | undefined;
};

/** A Class as the messages name it: its asset's name, or an engine class's spaced name. */
function classWords(classId: string, context: ClassVariableValueContext): string {
  return context.classLabel?.(classId) ?? engineClassDisplayName(classId);
}

function storedValueDiagnostics(
  stored: Readonly<Record<string, unknown>> | undefined,
  variables: readonly LineageVariable[],
  words: { owner: string; className: string },
  anchor: { assetGuid: string; graphId: string; actorId?: string; componentId?: string },
  schemas?: ClassVariableValueContext["schemas"],
): Diagnostic[] {
  if (!stored) return [];
  const byId = new Map(variables.map((variable) => [variable.id, variable]));
  const out: Diagnostic[] = [];
  for (const [memberId, value] of Object.entries(stored)) {
    const variable = byId.get(memberId);
    if (!variable) {
      out.push(diagnostic({
        severity: "warning",
        code: "member.missing_variable",
        message: `${words.owner} holds a value for a variable ${words.className} no longer has, so the game ignores it. Remove the value in the Inspector.`,
        ...anchor,
      }));
    } else if (!valueFitsVariable(variable, value)) {
      out.push(diagnostic({
        severity: "warning",
        code: "member.value_type_mismatch",
        message: valueTypeMismatchMessage(words.owner, variable, value, schemas),
        ...anchor,
      }));
    } else {
      const missing = schemas ? missingEnumMemberIn(variable, value, schemas) : null;
      if (missing) out.push(diagnostic({
        severity: "warning",
        code: "enum.missing_member",
        message: danglingEnumValueDiagnosticMessage(`${words.owner}'s ${variable.name}`, missing.enumGuid, schemas?.enums),
        ...anchor,
      }));
      const entry = schemas ? missingDataEntryIn(variable, value, schemas) : null;
      if (entry) out.push(diagnostic({
        severity: "warning",
        code: "data.missing_entry",
        message: missingDataEntryMessage(`${words.owner}'s ${variable.name}`, entry),
        ...anchor,
      }));
      for (const problem of schemas ? structValueProblemsIn(variable, value, schemas) : []) {
        const owner = `${words.owner}'s ${variable.name}`;
        const structName = schemas?.structs[problem.structGuid]?.name;
        out.push(problem.kind === "missingField"
          ? diagnostic({ severity: "warning", code: "struct.missing_field", message: danglingStructFieldMessage(owner, structName), ...anchor })
          : diagnostic({ severity: "warning", code: "struct.value_type_mismatch", message: structFieldTypeMismatchMessage(owner, structName, problem.field, problem.value), ...anchor }));
      }
    }
  }
  return out;
}

/**
 * Warnings for the values an Actor Switcher's entries start their actors with (`sceneLayerActors` entries' `variables`,
 * by member id), for entry Classes `context.graphs` knows. `owner` names the Switcher (a placed actor or a Class).
 */
export function switcherEntryValueDiagnostics(
  properties: Readonly<Record<string, unknown>> | undefined,
  owner: string,
  context: ClassVariableValueContext,
  anchor: { assetGuid: string; graphId: string; actorId?: string },
): Diagnostic[] {
  const entries = properties?.sceneLayerActors;
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const { classId, variables } = entry as { classId?: unknown; variables?: unknown };
    if (typeof classId !== "string" || !context.graphs[classId] || !variables || typeof variables !== "object" || Array.isArray(variables)) return [];
    return storedValueDiagnostics(variables as Record<string, unknown>, lineageVariables(classId, context.graphs, context.parentOf),
      { owner: `${owner}'s Actor ${index + 1}`, className: classWords(classId, context) }, anchor, context.schemas);
  });
}

/** Warnings for the values placed actors, their components and their Switcher entries hold, for Classes `context.graphs` knows. */
export function classVariableValueDiagnostics(
  actors: readonly SerializedActor[],
  context: ClassVariableValueContext,
  anchor: { assetGuid: string; graphId: string },
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const actor of actors) {
    out.push(...switcherEntryValueDiagnostics(actor.properties, actor.name, context, { ...anchor, actorId: actor.id }));
    if (actor.variables && context.graphs[actor.classId]) {
      out.push(...storedValueDiagnostics(actor.variables, lineageVariables(actor.classId, context.graphs, context.parentOf),
        { owner: actor.name, className: classWords(actor.classId, context) }, { ...anchor, actorId: actor.id }, context.schemas));
    }
    for (const component of actor.components) {
      if (!component.variables || !context.graphs[component.classId]) continue;
      out.push(...storedValueDiagnostics(component.variables, lineageVariables(component.classId, context.graphs, context.parentOf),
        { owner: `${actor.name}'s ${component.name ?? classWords(component.classId, context)}`, className: classWords(component.classId, context) },
        { ...anchor, actorId: actor.id, componentId: component.id }, context.schemas));
    }
  }
  return out;
}

/** Warnings for a Class's own Class Defaults (`classDefaults`), checked against its parent's lineage. */
export function classDefaultsDiagnostics(
  graph: SerializedGraph,
  className: string,
  parentClassId: string | null | undefined,
  context: ClassVariableValueContext,
  anchor: { assetGuid: string; graphId: string },
): Diagnostic[] {
  if (!graph.classDefaults || !parentClassId) return [];
  return storedValueDiagnostics(graph.classDefaults, lineageVariables(parentClassId, context.graphs, context.parentOf),
    { owner: className, className: classWords(parentClassId, context) }, anchor, context.schemas);
}

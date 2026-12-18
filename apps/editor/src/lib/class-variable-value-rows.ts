/**
 * Details rows for values of Class variables a document stores by member id (`ClassVariableValues`): a placed actor's,
 * a Class-typed component's and a child Class's own defaults (Class Defaults). A value whose id names no variable of
 * the lineage any more is kept in the document and shown as a row of its own with **Remove Value**; one that no longer
 * fits its variable's type is flagged (`member.value_type_mismatch`) and the game uses the variable's default.
 */
import { createElement } from "react";
import { walkAncestry, type PropertyRow } from "@haptic/editor-kit";
import type { GraphClassMember, SerializedGraph } from "@haptic/core";
import { Button } from "@haptic/ui/components/button";
import { variableDefaultPropertyRows } from "./graph-inspector";

/** A variable a Class has, its own or inherited, nearest Class last. */
export type LineageVariable = Pick<GraphClassMember, "id" | "name" | "typeId" | "typeClassId" | "container" | "defaultValue"> & {
  /** The Class that declares it. */
  classId: string;
};

/**
 * The variables `classId` has (its own and its ancestors', never function locals or engine properties), each with the
 * default its nearest Class gives it: the declaration's, else an ancestor's Class Defaults.
 */
export function lineageVariables(
  classId: string,
  graphs: Readonly<Record<string, SerializedGraph>>,
  parentOf: (id: string) => string | null | undefined,
  options: { includeOwn?: boolean } = {},
): LineageVariable[] {
  const chain = walkAncestry(classId, parentOf).filter((id) => options.includeOwn !== false || id !== classId).reverse();
  const out = new Map<string, LineageVariable>();
  for (const id of chain) {
    const graph = graphs[id];
    for (const member of graph?.members ?? []) {
      if (member.kind !== "variable" || member.functionId || member.propertyKey) continue;
      out.set(member.id, { id: member.id, name: member.name, typeId: member.typeId, typeClassId: member.typeClassId, container: member.container, defaultValue: member.defaultValue, classId: id });
    }
    for (const [memberId, value] of Object.entries(graph?.classDefaults ?? {})) {
      const inherited = out.get(memberId);
      if (inherited) out.set(memberId, { ...inherited, defaultValue: value });
    }
  }
  return [...out.values()];
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** Whether a stored value can be the value of a variable of `typeId` (single values only; containers are not checked). */
export function valueFitsVariable(variable: Pick<LineageVariable, "typeId" | "container">, value: unknown): boolean {
  if (variable.container === "array") return Array.isArray(value);
  if (variable.container === "map") return Array.isArray(value) || (typeof value === "object" && value !== null);
  switch (variable.typeId) {
    case "float": return typeof value === "number" && Number.isFinite(value);
    case "int": return typeof value === "number" && Number.isInteger(value);
    case "bool": return typeof value === "boolean";
    case "string": case "text": case "name": case "enum": return typeof value === "string";
    case "vec2": case "vec3": case "vec4": case "color": case "rotator":
      return Array.isArray(value) || (typeof value === "object" && value !== null);
    default: return true;
  }
}

const TYPE_LABEL: Record<string, string> = {
  float: "Float", int: "Integer", bool: "Boolean", string: "String", text: "Text", name: "Name", enum: "Enum",
};

/** `member.value_type_mismatch`, worded as the Inspector and Compiler Results show it. */
export function valueTypeMismatchMessage(ownerLabel: string, variable: Pick<LineageVariable, "name" | "typeId">, value: unknown): string {
  return `${ownerLabel}'s ${variable.name} value ${JSON.stringify(value)} is not a ${TYPE_LABEL[variable.typeId ?? ""] ?? variable.typeId ?? "value"} any more; it uses the default`;
}

/** The message for a stored value whose variable is gone. */
export function danglingValueMessage(className: string): string {
  return `${className} no longer has the variable this value was for. Remove the value`;
}

/**
 * Rows for `stored` values of `variables`: every variable when `showAll`, else only those with a stored value, then
 * one row per stored value whose id names none of them. `update(memberId, value)` writes a value; `undefined` removes
 * it, so the Class's value applies, and is what a value equal to the variable's default writes (Reset included).
 */
export function classVariableValueRows(input: {
  idPrefix: string;
  ownerLabel: string;
  className: string;
  variables: readonly LineageVariable[];
  stored: Readonly<Record<string, unknown>> | undefined;
  showAll: boolean;
  update: (memberId: string, value: unknown) => void;
}): PropertyRow[] {
  const stored = input.stored ?? {};
  const rows: PropertyRow[] = [];
  for (const variable of input.variables) {
    const has = Object.hasOwn(stored, variable.id);
    if (!has && !input.showAll) continue;
    const fits = !has || valueFitsVariable(variable, stored[variable.id]);
    const value = has && fits ? stored[variable.id] : variable.defaultValue;
    // A value equal to what the object would get anyway is not stored, so it keeps following the Class.
    const write = (next: unknown) => input.update(variable.id, sameValue(next, variable.defaultValue) ? undefined : next);
    const built = variableDefaultPropertyRows(variable.typeId ?? "float", value, write, {
      label: variable.name, pinId: variable.id,
      ...(variable.typeClassId ? { typeClassId: variable.typeClassId } : {}),
      ...(variable.container ? { container: variable.container } : {}),
    });
    built.forEach((row, index) => rows.push({
      ...row,
      id: `${input.idPrefix}-var-${variable.id}${index ? `-${index}` : ""}`,
      testId: `class-variable-value-${variable.name}${index ? `-${index}` : ""}`,
      ...("value" in row ? { defaultValue: variable.defaultValue } : {}),
      ...(fits ? {} : { error: valueTypeMismatchMessage(input.ownerLabel, variable, stored[variable.id]) }),
    } as PropertyRow));
  }
  rows.push(...danglingVariableValueRows({ ...input, stored }));
  return rows;
}

/**
 * One row per value in `stored` whose id names none of `variables` (its variable was deleted): kept in the document,
 * ignored by the game, shown as **Unknown Variable** with **Remove Value**, which calls `update(memberId, undefined)`.
 */
export function danglingVariableValueRows(input: {
  idPrefix: string;
  className: string;
  variables: ReadonlyArray<{ id: string }>;
  stored: Readonly<Record<string, unknown>> | undefined;
  update: (memberId: string, value: unknown) => void;
}): PropertyRow[] {
  const rows: PropertyRow[] = [];
  const known = new Set(input.variables.map((variable) => variable.id));
  for (const [memberId, value] of Object.entries(input.stored ?? {})) {
    if (known.has(memberId)) continue;
    rows.push({
      kind: "custom",
      id: `${input.idPrefix}-dangling-${memberId}`,
      testId: `class-variable-dangling-${memberId}`,
      label: "Unknown Variable",
      value,
      error: danglingValueMessage(input.className),
      render: () => createElement(Button, {
        type: "button", variant: "outline", size: "sm",
        "data-testid": `class-variable-remove-${memberId}`,
        onClick: () => input.update(memberId, undefined),
        children: "Remove Value",
      } as Parameters<typeof Button>[0]),
    });
  }
  return rows;
}

/**
 * Details rows for values of Class variables a document stores by member id (`ClassVariableValues`): a placed actor's,
 * a Class-typed component's and a child Class's own defaults (Class Defaults). A value whose id names no variable of
 * the lineage any more is kept in the document and shown as a row of its own with **Remove Value**; one that no longer
 * fits its variable's type is flagged (`member.value_type_mismatch`) and the game uses the variable's default.
 */
import { createElement } from "react";
import { walkAncestry, type PropertyRow } from "@haptic/editor-kit";
import { ENGINE_DATA_TREE_ENTRY_STRUCT_ID, normalizeDataTreeEntryRef, parseMapDefaultEntries, type GraphClassMember, type SerializedGraph } from "@haptic/core";
import { currentDataEntriesIn, defaultJsValue, hydrateStructInstance, pinTypeDisplayName, pinTypeForVariable, slotValueForDocument, type TypedValueSlot, type TypeSchemas } from "@haptic/scripting";
import { Button } from "@haptic/ui/components/button";
import { ContainerValueEditor, type ContainerEntryType } from "../components/container-value-editor";
import { seedVariableEntry } from "../panels/inspector-member-rows";
import { typedValueRows, type ValueRowEditors } from "./typed-value-rows";

/** A variable a Class has, its own or inherited, nearest Class last. */
export type LineageVariable = Pick<GraphClassMember, "id" | "name" | "typeId" | "typeClassId" | "container" | "keyTypeId" | "keyTypeClassId" | "defaultValue"> & {
  /** The Class that declares it. */
  classId: string;
  /** The default is a Code field's literal, which names Enum members and Structure fields where documents store ids. */
  codeDefault?: true;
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
      out.set(member.id, { id: member.id, name: member.name, typeId: member.typeId, typeClassId: member.typeClassId, container: member.container,
        ...(member.container === "map" ? { keyTypeId: member.keyTypeId, keyTypeClassId: member.keyTypeClassId } : {}), defaultValue: member.defaultValue, classId: id,
        ...(member.id.startsWith("code:") ? { codeDefault: true as const } : {}) });
    }
    for (const [memberId, value] of Object.entries(graph?.classDefaults ?? {})) {
      const inherited = out.get(memberId);
      if (inherited) out.set(memberId, { ...inherited, defaultValue: value, codeDefault: undefined });
    }
  }
  return [...out.values()];
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** Whether two stored values of a variable are one value: a Data Tree Entry in them by its entry, not by the path it was stored with. */
export function sameStoredValue(variable: TypedValueSlot, a: unknown, b: unknown, schemas: Pick<TypeSchemas, "structs" | "dataEntryPaths">): boolean {
  return sameValue(a, b) || sameValue(currentDataEntriesIn(variable, a, schemas), currentDataEntriesIn(variable, b, schemas));
}

/**
 * The default as an edit writes it: a Structure with every field, and what an unset value reads as (an Enum's first
 * member, which its row shows; else the type's own default).
 */
function writtenDefault(variable: LineageVariable, shown: unknown, schemas: TypeSchemas): unknown {
  const type = pinTypeForVariable({ typeId: variable.typeId ?? "float", typeClassId: variable.typeClassId, container: variable.container });
  const structure = type.kind === "structRef" ? schemas.structs[type.guid] : undefined;
  if (type.kind === "structRef" && type.guid === ENGINE_DATA_TREE_ENTRY_STRUCT_ID) return currentDataEntriesIn(variable, normalizeDataTreeEntryRef(variable.defaultValue), schemas);
  if (structure) return hydrateStructInstance(structure.fields, variable.defaultValue, schemas);
  if (type.kind === "enumRef") return shown;
  return variable.defaultValue ?? defaultJsValue(type);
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

/** Project Enums and Structures by guid, for their names. */
type TypeNameSchemas = Pick<TypeSchemas, "enums" | "structs">;

/** The variable's type as the rest of the editor names it (`Int`, `Bool`, `Float Array`); an Enum or Structure by its name. */
function variableTypeLabel(variable: Pick<LineageVariable, "typeId" | "typeClassId" | "container">, schemas?: TypeNameSchemas): string {
  const type = pinTypeForVariable({ typeId: variable.typeId ?? "float", typeClassId: variable.typeClassId, container: variable.container });
  const names: Record<string, string> = {};
  for (const [guid, schema] of [...Object.entries(schemas?.enums ?? {}), ...Object.entries(schemas?.structs ?? {})]) {
    if (schema.name) names[guid] = schema.name;
  }
  const guid = type.kind === "structRef" || type.kind === "enumRef" ? type.guid : undefined;
  // Never a raw guid: an unknown Enum or Structure reads as its kind.
  if (guid !== undefined && !names[guid]) return type.kind === "enumRef" ? "Enum" : "Structure";
  return pinTypeDisplayName(type, names);
}

/** "a Float", "an Int". */
function withArticle(text: string): string {
  return `${/^[AEIOU]/.test(text) ? "an" : "a"} ${text}`;
}

/** `member.value_type_mismatch`, worded as the Inspector and Compiler Results show it. */
export function valueTypeMismatchMessage(
  ownerLabel: string,
  variable: Pick<LineageVariable, "name" | "typeId" | "typeClassId" | "container">,
  value: unknown,
  schemas?: TypeNameSchemas,
): string {
  return `${ownerLabel}'s ${variable.name} value ${JSON.stringify(value)} is not ${withArticle(variableTypeLabel(variable, schemas))} any more, so the game uses the variable's default. Set the value again.`;
}

/** An Array's items or a Map's entries: what an unset or unreadable value holds is none. */
function containerEntries(container: "array" | "map", value: unknown): unknown[] {
  if (container === "map") return parseMapDefaultEntries(value);
  return Array.isArray(value) ? value : [];
}

/** The message for a stored value whose variable is gone. */
export function danglingValueMessage(className: string): string {
  return `${className} no longer has the variable this value was for. Remove the value.`;
}

/** A stored value as the Unknown Variable row shows it: text as it is, anything else as JSON. */
function storedValueText(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value) ?? String(value);
}

type ClassVariableValueInput = {
  idPrefix: string;
  ownerLabel: string;
  className: string;
  variables: readonly LineageVariable[];
  stored: Readonly<Record<string, unknown>> | undefined;
  /** The values the component's Prefab or parent Class gives it, by member id. */
  inherited?: Readonly<Record<string, unknown>>;
  showAll: boolean;
  update: (memberId: string, value: unknown) => void;
  editors: ValueRowEditors;
};

/**
 * The row of an Array or Map value, or null when its items or keys have no editor (`typedValueRows`). Its list is whole:
 * one changed item stores all of them, and a list equal to the inherited one is no value of its own.
 */
function containerValueRow(input: ClassVariableValueInput, variable: LineageVariable, container: "array" | "map"): PropertyRow | null {
  const { editors } = input;
  const item: ContainerEntryType = { typeId: variable.typeId ?? "float", ...(variable.typeClassId ? { typeClassId: variable.typeClassId } : {}) };
  const mapKey: ContainerEntryType = { typeId: variable.keyTypeId ?? "string", ...(variable.keyTypeClassId ? { typeClassId: variable.keyTypeClassId } : {}) };
  const seed = (type: ContainerEntryType) => seedVariableEntry(type.typeId, type.typeClassId, editors.schemas);
  const editable = (type: ContainerEntryType) =>
    typedValueRows(type.typeId, seed(type), () => undefined, editors, { label: "Item", pinId: "item", ...(type.typeClassId ? { typeClassId: type.typeClassId } : {}) }).length > 0;
  if (!editable(item) || (container === "map" && !editable(mapKey))) return null;
  const own = input.stored?.[variable.id];
  const has = input.stored !== undefined && Object.hasOwn(input.stored, variable.id);
  const fits = !has || valueFitsVariable(variable, own);
  const copied = input.inherited?.[variable.id];
  const followed = containerEntries(container, copied !== undefined && valueFitsVariable(variable, copied) ? copied : variable.defaultValue);
  const ofClass = containerEntries(container, variable.defaultValue);
  const value = has && fits ? containerEntries(container, own) : ofClass;
  const same = (a: unknown, b: unknown) => sameStoredValue(variable, a, b, editors.schemas);
  const write = (next: unknown) => input.update(variable.id,
    copied !== undefined && same(next, followed) ? copied : same(next, ofClass) ? undefined : next);
  const id = `${input.idPrefix}-var-${variable.id}`;
  const testId = `class-variable-value-${variable.name}`;
  return {
    kind: "custom", fullWidth: true, id, testId, label: variable.name, value, defaultValue: followed, inherits: true,
    overridden: has && (copied === undefined || !sameValue(own, copied)),
    onReset: () => input.update(variable.id, copied),
    onChange: write,
    ...(fits ? {} : { error: valueTypeMismatchMessage(input.ownerLabel, variable, own, editors.schemas) }),
    render: () => createElement(ContainerValueEditor, {
      container, item, mapKey, value, onChange: write, seed, enumMembers: editors.enumMembers,
      "data-testid": `${testId}-entries`,
      rowsOf: (type, entry, onChange, options) => typedValueRows(type.typeId, entry, onChange, editors, {
        ...options, ...(type.typeClassId ? { typeClassId: type.typeClassId } : {}),
      }).map((row, index) => ({ ...row, id: `${id}-${options.pinId}${index ? `-${index}` : ""}` })),
    }),
  };
}

/**
 * Rows for `stored` values of `variables`: every variable when `showAll`, else only those with a stored value, then
 * one row per stored value whose id names none of them. `update(memberId, value)` writes a value; `undefined` removes
 * it, so the Class's value applies, and is what a value equal to the variable's default writes (Reset included). A
 * Structure is one row per field, each with its field's own default. A component stamped from a Prefab or inherited
 * from a parent Class holds a copy of that component's values, `inherited`: a variable with one resets to it, writing
 * it back, and a value equal to it is no change to the copy. An Array or Map is one row, edited item by item.
 */
export function classVariableValueRows(input: ClassVariableValueInput): PropertyRow[] {
  const stored = input.stored ?? {};
  const rows: PropertyRow[] = [];
  for (const declared of input.variables) {
    const variable = declared.codeDefault
      ? { ...declared, defaultValue: slotValueForDocument(declared, declared.defaultValue, input.editors.schemas) }
      : declared;
    const has = Object.hasOwn(stored, variable.id);
    if (!has && !input.showAll) continue;
    if (variable.container === "array" || variable.container === "map") {
      const row = containerValueRow(input, variable, variable.container);
      if (row) rows.push(row);
      continue;
    }
    const fits = !has || valueFitsVariable(variable, stored[variable.id]);
    const value = has && fits ? stored[variable.id] : variable.defaultValue;
    const rowsOf = (shown: unknown, onChange: (next: unknown) => void) => typedValueRows(variable.typeId ?? "float", shown, onChange, input.editors, {
      label: variable.name, pinId: variable.id,
      ...(variable.typeClassId ? { typeClassId: variable.typeClassId } : {}),
      ...(variable.container ? { container: variable.container } : {}),
    });
    // What each row shows, and whether an edit goes back to it, while a default applies.
    const defaultOf = (defaultValue: unknown) => {
      const shown = new Map(rowsOf(defaultValue, () => undefined).map((row) => [row.id, row.value]));
      const unset = writtenDefault({ ...variable, defaultValue }, shown.get(variable.id), input.editors.schemas);
      return { shown, isBack: (next: unknown) => [defaultValue, unset].some((value) => sameStoredValue(variable, next, value, input.editors.schemas)) };
    };
    const ofClass = defaultOf(variable.defaultValue);
    const copied = input.inherited?.[variable.id];
    const ofPrefab = copied !== undefined && valueFitsVariable(variable, copied) ? defaultOf(copied) : null;
    // A value equal to what the object would get anyway is not stored, so it keeps following the Class.
    const write = (next: unknown) => input.update(variable.id, ofPrefab?.isBack(next) ? copied : ofClass.isBack(next) ? undefined : next);
    const defaults = (ofPrefab ?? ofClass).shown;
    const built = rowsOf(value, write);
    // Stored though it reads as the Class's: a value it no longer takes, or one the Class has come to have since. Reset removes it.
    const ownValue = has && (copied === undefined || !sameValue(stored[variable.id], copied));
    const pinned = ownValue && (!fits || (copied === undefined && sameValue(value, variable.defaultValue)))
      ? { overridden: true, onReset: () => input.update(variable.id, copied) } : {};
    built.forEach((row, index) => rows.push({
      ...row,
      id: `${input.idPrefix}-var-${variable.id}${index ? `-${index}` : ""}`,
      testId: `class-variable-value-${variable.name}${index ? `-${index}` : ""}`,
      ...("value" in row ? { defaultValue: defaults.get(row.id), inherits: true, ...pinned } : {}),
      ...(fits ? {} : { error: valueTypeMismatchMessage(input.ownerLabel, variable, stored[variable.id], input.editors.schemas) }),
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
      // The stored value, read-only, so the user sees what Remove Value discards.
      render: () => createElement("div", { className: "flex min-w-0 items-center gap-1" },
        createElement("span", {
          className: "min-w-0 flex-1 truncate px-2 text-sm text-muted-foreground tabular-nums",
          title: storedValueText(value),
          "data-testid": `class-variable-dangling-value-${memberId}`,
        }, storedValueText(value)),
        createElement(Button, {
          type: "button", variant: "outline", size: "sm",
          "data-testid": `class-variable-remove-${memberId}`,
          onClick: () => input.update(memberId, undefined),
          children: "Remove Value",
        } as Parameters<typeof Button>[0])),
    });
  }
  return rows;
}

import { classVariableKey } from "@haptic/core";
import type { GraphNode, GraphPin } from "./ir";
import type { NodeRegistry } from "./node-registry";
import type { ClassMemberSymbol } from "./type-context";

/** The word a variable's Get, Set or Validated Get node puts before the variable's name in its title. */
export const VARIABLE_ACCESS_TITLES: Readonly<Record<string, string>> = {
  "variables.get": "Get",
  "variables.set": "Set",
  "variables.getValidated": "Validated Get",
};

/** A variable node's title as the canvas shows it (`Get Health`), or undefined for any other node type. */
export function variableAccessTitle(typeId: string, variableName: string): string | undefined {
  const access = VARIABLE_ACCESS_TITLES[typeId];
  return access ? `${access} ${variableName}` : undefined;
}

/**
 * A node's name in messages: its authored title, else a variable node's title from its variable (`Get Health`), else
 * the catalog title.
 */
export function graphNodeTitle(node: GraphNode, registry: Pick<NodeRegistry, "get"> | undefined): string {
  const authored = typeof node.properties.title === "string" ? node.properties.title.trim() : "";
  if (authored) return authored;
  const variable = typeof node.properties.variableName === "string" ? node.properties.variableName.trim() : "";
  return (variable ? variableAccessTitle(node.typeId, variable) : undefined) ?? registry?.get(node.typeId)?.title ?? node.typeId;
}

/**
 * The key a variable node reads and writes on its object: an engine property's own, else its Class variable's. Undefined
 * for a function's local variable, which is no object's.
 */
export function storedVariableKey(properties: Readonly<Record<string, unknown>>): string | undefined {
  if (properties.scope === "local") return undefined;
  const { propertyKey, variableName } = properties;
  if (typeof propertyKey === "string" && propertyKey.length > 0) return propertyKey;
  return classVariableKey((typeof variableName === "string" && variableName.trim()) || "Value");
}

/** The function Input node, whose Pass-By-Reference outputs forward the caller's storage. */
export const FUNCTION_INPUT_NODE_TYPE = "flow.function.input";

/** True when `pin` on a function Input node is a Pass-By-Reference input of the function's signature. */
export function isByReferenceFunctionInput(node: GraphNode, pin: GraphPin): boolean {
  if (node.typeId !== FUNCTION_INPUT_NODE_TYPE || pin.direction !== "out" || pin.kind !== "data") return false;
  const rows = Array.isArray(node.properties.pins) ? node.properties.pins as Array<Record<string, unknown>> : [];
  // The pin's id is its row's id (its name for a row without one).
  return rows.some((row) => row?.direction === "in" && (typeof row.id === "string" && row.id ? row.id : row.name) === pin.id &&
    row.byReference === true);
}

/** Where a Call node puts the references for its Pass-By-Reference arguments, beside their values. */
export const BY_REFERENCE_ARGS_KEY = "__refs";

/**
 * Where a function's result names the execution output its run reached, beside the values, when it has several and that is
 * not the first. Without it a Call goes on from the first: the run reached that one, or none.
 */
export const REACHED_OUTPUT_KEY = "__reached";

/**
 * Where a Call names the execution input it was entered by, beside the arguments, when the function has several and that is
 * not the first. Without it (Code, Call in Editor) the function starts at the first.
 */
export const ENTERED_INPUT_KEY = "__entered";

/**
 * Expression for the reference a caller passed for a Pass-By-Reference function input, or null when the
 * function was entered without one (an event, a console command, Call in Editor).
 */
export function byReferenceArgument(name: string): string {
  return `(ctx.args.${BY_REFERENCE_ARGS_KEY}?.[${JSON.stringify(name)}] ?? null)`;
}

/**
 * Expression reading a Pass-By-Reference input's current value: through the caller's reference, so a
 * write made earlier in the function (Set By-Ref Var, a Seeded Random node) is seen, else the passed value.
 */
export function byReferenceArgumentValue(name: string): string {
  const key = JSON.stringify(name);
  return `((__r) => __r ? __r.get() : ctx.args[${key}])(${byReferenceArgument(name)})`;
}

/**
 * Only variable getters and Pass-By-Reference function inputs identify storage. Object-valued
 * expressions are still values.
 */
export function isWritableVariableOutput(
  node: GraphNode,
  pin: GraphPin,
  members?: readonly ClassMemberSymbol[],
): boolean {
  if (isByReferenceFunctionInput(node, pin)) return true;
  if (node.typeId !== "variables.get" || pin.id !== "value" ||
      node.properties.getOnly === true || node.properties.componentId) return false;
  const member = members?.find((entry) => entry.kind === "variable" && (
    entry.id === node.properties.variableId ||
    (entry.classId === node.properties.classId && entry.name === node.properties.variableName &&
      (node.properties.scope !== "local" || entry.functionId === node.properties.functionId))
  ));
  return member?.getOnly !== true && !member?.componentId;
}

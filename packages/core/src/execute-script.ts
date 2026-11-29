/** Catalog id of the Execute Script node, whose authored `body` compiles into the game unsandboxed. */
export const EXECUTE_SCRIPT_NODE_TYPE = "debug.executeScript";

/**
 * The code an Execute Script node compiles from its `body` property. Codegen and every scan read it
 * through this one function, so a stored value that is not a string (an array, a number) is judged as
 * the text it would compile to.
 */
export function executeScriptBodyText(body: unknown): string {
  return body === undefined || body === null ? "" : String(body);
}

/** Where a body failed to parse; `line` and `column` are 1-based within the body. */
export interface ScriptBodyTransformError {
  message: string;
  line: number;
  column: number;
}

/** A body as JavaScript with every line where the author wrote it, or why it could not be read. */
export type ScriptBodyTransformResult = { code: string } | { error: ScriptBodyTransformError };

/**
 * Turns an Execute Script body into the JavaScript the compiler inlines (the editor strips its
 * types with Sucrase). It must keep every line where the author wrote it: anchors, diagnostics and
 * runtime errors name body lines.
 */
export type ScriptBodyTransform = (source: string) => ScriptBodyTransformResult;

/** Whether a body holds code: any text that is not only whitespace, comments included. */
export function hasExecuteScriptBody(body: unknown): boolean {
  return executeScriptBodyText(body).trim() !== "";
}

/** One Execute Script node with a body. */
export interface ExecuteScriptNode {
  nodeId: string;
  /**
   * `code`: not a node but a Code asset's whole source (`nodeId` "source"), which an import discloses and
   * Workspace Trust gates as it does Execute Script bodies.
   */
  kind?: "code";
  /** The Class function the node is in, when it is in one; otherwise the document's own graph. */
  functionName?: string;
  body: string;
}

/** The assets of a set that hold Execute Script with a body, with their nodes. */
export interface ExecuteScriptAsset {
  guid: string;
  name: string;
  type: string;
  /** Where the asset is or will be stored, when known. */
  path?: string;
  nodes: ExecuteScriptNode[];
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/**
 * The body of `value` when it is an Execute Script node in either stored shape: a saved node
 * (`{ id, type, data }`, whose `data.__nodeType` wins over `type` when hydrated) or a compiled graph
 * node (`{ id, typeId, properties }`). Null for anything else.
 */
function executeScriptBodyOf(value: Record<string, unknown>): string | null {
  const data = record(value.data);
  const properties = record(value.properties);
  const types = [value.type, value.typeId, data?.__nodeType, properties?.__nodeType];
  if (!types.includes(EXECUTE_SCRIPT_NODE_TYPE)) return null;
  for (const body of [data?.body, properties?.body]) {
    if (hasExecuteScriptBody(body)) return executeScriptBodyText(body);
  }
  return "";
}

/**
 * Every Execute Script node with a body anywhere in a decoded document. The walk does not depend
 * on the asset type: Class event and function graphs, a Scene's or Scene Layer's embedded script, an
 * Animation Graph's Animation Object, rule and pose graphs, and any graph a future type nests are all
 * plain JSON objects in the document, so each is reached. Iterative, so a deeply nested document
 * cannot overflow the stack.
 */
export function findExecuteScriptNodes(document: unknown): ExecuteScriptNode[] {
  const found: ExecuteScriptNode[] = [];
  const seen = new Set<object>();
  const stack: Array<{ value: unknown; functionName?: string }> = [{ value: document }];
  while (stack.length > 0) {
    const { value, functionName } = stack.pop()!;
    if (value === null || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) {
      for (let index = value.length - 1; index >= 0; index -= 1) stack.push({ value: value[index], functionName });
      continue;
    }
    const object = value as Record<string, unknown>;
    const body = executeScriptBodyOf(object);
    if (body) {
      found.push({ nodeId: typeof object.id === "string" ? object.id : "", ...(functionName ? { functionName } : {}), body });
    }
    const functionGraphs = record(object.functionGraphs);
    const members = Array.isArray(object.members) ? object.members : [];
    for (const child of Object.values(object).reverse()) {
      if (child === functionGraphs && functionGraphs) {
        for (const [memberId, graph] of Object.entries(functionGraphs).reverse()) {
          const member = members.map(record).find((entry) => entry?.id === memberId);
          stack.push({ value: graph, functionName: typeof member?.name === "string" && member.name ? member.name : memberId });
        }
        continue;
      }
      stack.push({ value: child, functionName });
    }
  }
  return found;
}

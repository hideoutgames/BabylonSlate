import type { SerializedGraph } from "@haptic/core";
import { STRUCT_FIELD_NODE_IDS } from "@haptic/scripting";

/**
 * What hydration copies onto Sort Array by Field and Find Array Item by Field from the Array wired in
 * (`applyStructFieldNodeSchema`): derived on every hydrate and before every compile, never stored, so a document keeps
 * only the picked `fieldId` and a renamed or retyped field rewrites no graph.
 */
export const STRUCT_FIELD_NODE_DERIVED_KEYS = ["structGuid", "fields", "enumMembers"] as const;

type Slice = Pick<SerializedGraph, "nodes">;

function stripSlice<S extends Slice>(slice: S): S {
  let changed = false;
  const nodes = slice.nodes.map((node) => {
    const data = node.data as Record<string, unknown>;
    const typeId = typeof data.__nodeType === "string" ? data.__nodeType : node.type;
    if (!STRUCT_FIELD_NODE_IDS.has(typeId) || !STRUCT_FIELD_NODE_DERIVED_KEYS.some((key) => key in data)) return node;
    const next = { ...data };
    for (const key of STRUCT_FIELD_NODE_DERIVED_KEYS) delete next[key];
    changed = true;
    return { ...node, data: next };
  });
  return changed ? { ...slice, nodes } : slice;
}

/** `graph` (its Event Graph and each function graph) without the field nodes' derived copies; itself when none has any. */
export function withoutStructFieldNodeCopies(graph: SerializedGraph): SerializedGraph {
  const main = stripSlice(graph);
  let functionGraphs = graph.functionGraphs;
  for (const [id, slice] of Object.entries(graph.functionGraphs ?? {})) {
    const next = stripSlice(slice);
    if (next !== slice) functionGraphs = { ...functionGraphs, [id]: next };
  }
  return functionGraphs === graph.functionGraphs ? main : { ...main, functionGraphs };
}

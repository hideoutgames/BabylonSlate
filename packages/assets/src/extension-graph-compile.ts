import type { ExtensionCompiledGraph, ExtensionJsonValue, GraphPinEdge } from "@haptic/core";
import {
  collapseExtensionGraphReroutes, extensionGraphNodePins, validateExtensionGraph,
  type ExtensionGraphDiagnostic, type ExtensionGraphDocument, type ExtensionGraphNode, type ExtensionGraphPin,
} from "./extension-graph";
import type { ExtensionGraphNodeContribution, ExtensionGraphTypeContribution } from "./extension-graph-types";

/** One node of the generated `nodes` table, which the runtime driver reads. */
interface CompiledNodeEntry {
  id: string;
  type: string;
  /** The node type's display name, for errors. */
  title: string;
  call: string | null;
  pure: boolean;
  fields: Record<string, ExtensionJsonValue>;
  /** Exec output ids, in pin order. */
  exec: string[];
  /** Data output ids, in pin order. */
  outputs: string[];
}

interface Planned {
  node: ExtensionGraphNode;
  type: ExtensionGraphNodeContribution;
  pins: ExtensionGraphPin[];
}

const pinKey = (nodeId: string, pinId: string) => `${nodeId}\u0000${pinId}`;

/**
 * A JavaScript literal for a JSON value. Strings and numbers go through JSON.stringify; objects and arrays are
 * parsed from a JSON string, so no key (`__proto__` included) is ever read as code or as an object literal key.
 */
function literal(value: ExtensionJsonValue | undefined): string {
  if (value === undefined) return "undefined";
  if (value !== null && typeof value === "object") return `JSON.parse(${JSON.stringify(JSON.stringify(value))})`;
  return JSON.stringify(value);
}

/**
 * Compiles a graph asset to script; `graph` is null when any diagnostic is an error.
 *
 * The source is an async state machine: one `case` per exec node an entry reaches, so a node reached from several
 * branches, or in a cycle, is emitted once. Pure nodes are evaluated, in dependency order, in each step that reads
 * them. Every string from the document or the manifest is emitted only through JSON.stringify, and locals are named
 * by index, so project text never becomes code.
 */
export function compileExtensionGraph(
  document: ExtensionGraphDocument,
  graphType: ExtensionGraphTypeContribution,
  asset: { guid: string; name: string },
): { graph: ExtensionCompiledGraph | null; diagnostics: ExtensionGraphDiagnostic[] } {
  const diagnostics = validateExtensionGraph(document, graphType);
  if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) return { graph: null, diagnostics };

  const types = new Map(graphType.nodes.map((node) => [node.id, node]));
  const collapsed = collapseExtensionGraphReroutes(document);
  const planned = new Map<string, Planned>();
  for (const node of collapsed.nodes) {
    const type = types.get(node.type)!;
    planned.set(node.id, { node, type, pins: extensionGraphNodePins(type, node.fields) });
  }
  // The first wire into each input, and out of each exec output (authored order).
  const incoming = new Map<string, GraphPinEdge>();
  const execTarget = new Map<string, string>();
  for (const edge of collapsed.edges) {
    const key = pinKey(edge.targetNodeId, edge.targetPinId);
    if (!incoming.has(key)) incoming.set(key, edge);
    const source = planned.get(edge.sourceNodeId)?.pins.find((pin) => pin.id === edge.sourcePinId && pin.direction === "out");
    const sourceKey = pinKey(edge.sourceNodeId, edge.sourcePinId);
    if (source?.kind === "exec" && !execTarget.has(sourceKey)) execTarget.set(sourceKey, edge.targetNodeId);
  }
  const execOutputs = (entry: Planned) => entry.pins.filter((pin) => pin.kind === "exec" && pin.direction === "out");
  const dataInputs = (entry: Planned) => entry.pins.filter((pin) => pin.kind === "data" && pin.direction === "in");
  const dataOutputs = (entry: Planned) => entry.pins.filter((pin) => pin.kind === "data" && pin.direction === "out");

  // States: exec nodes breadth first from the entries, in manifest order; their index is their node index.
  const states: string[] = [];
  const stateOf = new Map<string, number>();
  const entries: Record<string, number> = {};
  const queue: string[] = [];
  for (const type of graphType.nodes) {
    if (!type.entry) continue;
    const node = collapsed.nodes.find((candidate) => candidate.type === type.id);
    if (node) queue.push(node.id);
  }
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (stateOf.has(id)) continue;
    stateOf.set(id, states.length);
    states.push(id);
    const entry = planned.get(id)!;
    if (entry.type.entry) entries[entry.type.id] = stateOf.get(id)!;
    for (const pin of execOutputs(entry)) {
      const target = execTarget.get(pinKey(id, pin.id));
      if (target !== undefined && !stateOf.has(target)) queue.push(target);
    }
  }

  // Pure nodes, in the order their first reader needs them; their index follows the states.
  const pureIndex = new Map<string, number>();
  const pureOrder: string[] = [];
  /** The pure nodes `id` reads, transitively, in dependency order (each once). */
  const pureDependencies = (id: string, into: string[], seen: Set<string>) => {
    for (const pin of dataInputs(planned.get(id)!)) {
      const edge = incoming.get(pinKey(id, pin.id));
      if (!edge) continue;
      const source = planned.get(edge.sourceNodeId);
      if (!source?.type.pure || seen.has(edge.sourceNodeId)) continue;
      seen.add(edge.sourceNodeId);
      pureDependencies(edge.sourceNodeId, into, seen);
      into.push(edge.sourceNodeId);
    }
  };
  const caseDependencies = new Map<string, string[]>();
  for (const id of states) {
    const needed: string[] = [];
    pureDependencies(id, needed, new Set());
    caseDependencies.set(id, needed);
    for (const pure of needed) {
      if (pureIndex.has(pure)) continue;
      pureIndex.set(pure, states.length + pureOrder.length);
      pureOrder.push(pure);
    }
  }
  const indexOf = (id: string) => stateOf.get(id) ?? pureIndex.get(id)!;

  // Exec nodes' data outputs that something reads live in `v<node>_<output>` across steps.
  const variables = new Map<string, string>();
  const readers = [...states, ...pureOrder];
  for (const id of readers) {
    for (const pin of dataInputs(planned.get(id)!)) {
      const edge = incoming.get(pinKey(id, pin.id));
      if (!edge || !stateOf.has(edge.sourceNodeId)) continue;
      const source = planned.get(edge.sourceNodeId)!;
      const output = dataOutputs(source).findIndex((candidate) => candidate.id === edge.sourcePinId);
      variables.set(pinKey(edge.sourceNodeId, edge.sourcePinId), `v${stateOf.get(edge.sourceNodeId)}_${output}`);
    }
  }

  const inputsObject = (id: string): string => {
    const entry = planned.get(id)!;
    const parts = dataInputs(entry).map((pin) => {
      const edge = incoming.get(pinKey(id, pin.id));
      let expression: string;
      if (!edge) {
        const stored = Object.hasOwn(entry.node.inputs, pin.id) ? entry.node.inputs[pin.id] : undefined;
        expression = literal(stored ?? pin.default);
      } else if (pureIndex.has(edge.sourceNodeId)) {
        const source = pureIndex.get(edge.sourceNodeId)!;
        expression = `rt.out(${source}, p${source}, ${JSON.stringify(edge.sourcePinId)})`;
      } else {
        // An exec node's output: undefined until that node has run.
        expression = variables.get(pinKey(edge.sourceNodeId, edge.sourcePinId)) ?? "undefined";
      }
      return `[${JSON.stringify(pin.id)}]: ${expression}`;
    });
    return parts.length ? `{ ${parts.join(", ")} }` : "{}";
  };

  const cases = states.map((id, state) => {
    const entry = planned.get(id)!;
    const outputs = execOutputs(entry);
    const targets = outputs.map((pin) => {
      const target = execTarget.get(pinKey(id, pin.id));
      return target === undefined ? -1 : stateOf.get(target)!;
    });
    if (!entry.type.call) {
      // An entry without a call continues along its first exec output.
      return outputs.length ? `    case ${state}: state = ${targets[0]}; break;` : `    case ${state}: return undefined;`;
    }
    const lines = caseDependencies.get(id)!.map((pure) => `const p${indexOf(pure)} = rt.call(${indexOf(pure)}, ${inputsObject(pure)});`);
    if (outputs.length === 0) {
      lines.push(`return await rt.call(${state}, ${inputsObject(id)});`);
    } else {
      lines.push(`const r = await rt.call(${state}, ${inputsObject(id)});`);
      dataOutputs(entry).forEach((pin, output) => {
        if (variables.has(pinKey(id, pin.id))) lines.push(`v${state}_${output} = rt.out(${state}, r, ${JSON.stringify(pin.id)});`);
      });
      lines.push(`state = rt.next(${state}, r, [${targets.join(", ")}]);`, "break;");
    }
    return `    case ${state}: {\n      ${lines.join("\n      ")}\n    }`;
  });

  const table: CompiledNodeEntry[] = readers.map((id) => {
    const entry = planned.get(id)!;
    return {
      id, type: entry.type.id, title: entry.type.displayName, call: entry.type.call ?? null, pure: entry.type.pure,
      fields: entry.node.fields,
      exec: execOutputs(entry).map((pin) => pin.id),
      outputs: dataOutputs(entry).map((pin) => pin.id),
    };
  });
  const declared = [...new Set(variables.values())];
  const source = [
    "\"use strict\";",
    `const nodes = ${literal(table as unknown as ExtensionJsonValue)};`,
    "async function run(rt, state) {",
    ...(declared.length ? [`  let ${declared.join(", ")};`] : []),
    "  for (;;) switch (state) {",
    ...cases,
    "    default: return undefined;",
    "  }",
    "}",
    "return { nodes, run };",
    `//# sourceURL=haptic-extension-graph:///${encodeURIComponent(asset.name)}/${encodeURIComponent(asset.guid)}`,
  ].join("\n");
  return { graph: { graphType: graphType.id, source, entries }, diagnostics };
}

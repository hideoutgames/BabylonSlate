import type { CodegenContext, NodeDefinition, UnboxedVector } from "./node-registry";
import type { GraphNode } from "./ir";

const CONTEXT_MEMBER = /\bctx\??\.(\$?\w+)/g;

/** The script context members `code` uses. */
export function contextMembersIn(code: string): Set<string> {
  return new Set([...code.matchAll(CONTEXT_MEMBER)].map((match) => match[1]!));
}

const memo = new WeakMap<NodeDefinition, ReadonlySet<string>>();

/**
 * The script context members (`ctx.<name>`) the code of a node of `def` uses, with every input wired and every output
 * read, so nothing its code can reach is left out. Reports of an empty or destroyed Target are not among them: the
 * compiler adds those. A structured flow node (a loop, Do Once) has no code of its own, and uses none.
 */
export function nodeContextMembers(def: NodeDefinition): ReadonlySet<string> {
  let members = memo.get(def);
  if (!members) memo.set(def, members = probeContextMembers(def));
  return members;
}

function probeContextMembers(def: NodeDefinition): Set<string> {
  const members = new Set<string>();
  const scan = (code: string | undefined): void => {
    for (const name of contextMembersIn(code ?? "")) members.add(name);
  };
  const node: GraphNode = { id: "probe", typeId: def.id, position: { x: 0, y: 0 }, pins: def.pins({}), properties: {} };
  const probe: CodegenContext = {
    graph: { id: "probe", kind: "function", nodes: [node], edges: [] },
    node,
    indent: "  ",
    input: (name) => `_in_${name}`,
    reference: (name) => `_ref_${name}`,
    ownedReference: (name) => `_ref_${name}`,
    continueIf: scan,
    branch: scan,
    runOutputIf: scan,
    forkOutputIf: (expression) => { scan(expression); return "_fork"; },
    joinOutput: () => undefined,
    waitBeside: scan,
    returnValue: scan,
    selectOutput: scan,
    allocTemp: () => "_temp",
    isWired: () => true,
    isOutputWired: () => true,
    hasOutputConsumer: () => true,
    output: (name) => `_out_${name}`,
    reportEmpty: () => "",
    emit: scan,
    hoist: scan,
    requestAsync: () => undefined,
    shared: (expression) => expression,
    sharedResult: (expression) => { scan(expression); return () => expression; },
  };
  Object.values(def.codegen(probe) ?? {}).forEach(scan);
  for (const value of Object.values(def.codegenUnboxed?.(probe) ?? {}) as UnboxedVector[]) Object.values(value).forEach(scan);
  return members;
}

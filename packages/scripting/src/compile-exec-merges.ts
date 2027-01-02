import type { GraphNode } from "./ir";
import type { StructuredFlowMeta } from "./structured-flow";
import { entryPinMatches, execSuccessorEdges, stripExecSuccessors, type ExecTarget } from "./compile-graph-index";
import type { CodegenState, ExecInput, ExecPath } from "./compile-codegen-state";

/** `node` as a chain reaches it through exec input `pinId`, by default its first. */
export function execInput(node: GraphNode, pinId?: string): ExecInput {
  const input = pinId ?? node.pins.find((pin) => pin.kind === "exec" && pin.direction === "in")?.id;
  return { key: JSON.stringify([node.id, input]), nodeId: node.id, pinId: input };
}

/** Inputs that only set a node's state and end the chain that reaches them. */
function controlPins(flow: StructuredFlowMeta | undefined): readonly string[] {
  if (flow?.kind === "doOnce" || flow?.kind === "doN") return [flow.resetPin];
  return flow?.kind === "gate" ? [flow.openPin, flow.closePin, flow.togglePin] : [];
}

/**
 * The wires `input`'s node can hand its chain on to, one per run: the last of each exec output. What runs before more
 * code of the chain (a loop body, every output of a Sequence but the last, an output that waits beside another) ends
 * there instead.
 */
function continuations(s: CodegenState, input: ExecInput): ExecTarget[] {
  const node = s.index.node(input.nodeId);
  if (!node) return [];
  if (s.shouldStrip(node)) return stripExecSuccessors(s.index, node).slice(-1);
  if (node.typeId === "flow.sequence") return execSuccessorEdges(s.index, node.id).slice(-1);
  const def = s.options.registry.get(node.typeId), flow = def?.structuredFlow;
  if (flow && "completedPin" in flow) return execSuccessorEdges(s.index, node.id, flow.completedPin).slice(-1);
  if (controlPins(flow).some((pin) => entryPinMatches(node, pin, input.pinId))) return [];
  const outputs = node.pins.filter((pin) => pin.kind === "exec" && pin.direction === "out" && execSuccessorEdges(s.index, node.id, pin.id).length > 0);
  // Completed of a Tween runs as a chain of its own when Out is connected too.
  return outputs.filter((pin) => outputs.length === 1 || pin.id !== def?.latentOutput).flatMap((pin) => execSuccessorEdges(s.index, node.id, pin.id).slice(-1));
}

/** Whether the chain that `edge` starts waits before it ends or leads back to a node already on its way (`visited`). */
export function waitsAlong(s: CodegenState, edge: ExecTarget, visited: ExecPath): boolean {
  if (s.waits.size === 0) return false;
  const seen = new Set<string>();
  const edges = [edge];
  for (let next = edges.pop(); next; next = edges.pop()) {
    const node = s.index.node(next.targetNodeId);
    if (!node) continue;
    const { key } = execInput(node, next.targetPinId);
    if (visited.has(key) || seen.has(key)) continue;
    seen.add(key);
    if (s.shouldStrip(node)) {
      edges.push(...stripExecSuccessors(s.index, node));
      continue;
    }
    if (s.waits.has(node.id)) return true;
    const flow = s.options.registry.get(node.typeId)?.structuredFlow;
    if (!controlPins(flow).some((pin) => entryPinMatches(node, pin, next.targetPinId))) edges.push(...execSuccessorEdges(s.index, node.id));
  }
  return false;
}

/** Every node that the chains from `edges` can reach. */
function reachedFrom(s: CodegenState, edges: readonly ExecTarget[]): Set<string> {
  const reached = new Set<string>(), todo = [...edges];
  for (let edge = todo.pop(); edge; edge = todo.pop()) {
    const node = s.index.node(edge.targetNodeId);
    if (!node || reached.has(node.id)) continue;
    reached.add(node.id);
    todo.push(...onwards(s, node));
  }
  return reached;
}
const onwards = (s: CodegenState, node: GraphNode): ExecTarget[] => s.shouldStrip(node) ? stripExecSuccessors(s.index, node) : execSuccessorEdges(s.index, node.id);

/**
 * Whether a loop that runs on through `edges`, and comes `back` to this node where that is what repeats it, was meant to
 * wait at a node this compile skips, or at a Call whose function may have lost its wait so. Play runs such a loop, or its
 * author saw it stop; an export without Bundle Debugger, which has no loop guard elsewhere, would stand still in it.
 */
export function mayLoseItsWait(s: CodegenState, edges: readonly ExecTarget[], back?: string): boolean {
  // A Call waits for its function; a latent node and an `async` Execute Script wait by themselves.
  const waitingCall = (node: GraphNode) => s.waits.has(node.id) && node.typeId !== "debug.executeScript" && s.options.registry.get(node.typeId)?.latent !== true;
  const lost = s.graph.nodes.filter((node) => s.skippedWaits.has(node.id) || waitingCall(node));
  if (lost.length === 0) return false;
  const reached = reachedFrom(s, edges);
  return lost.some((node) => reached.has(node.id) && (back === undefined || reachedFrom(s, onwards(s, node)).has(back)));
}

/**
 * Where the exclusive chains from `start` meet again: by the last node all of them pass (the immediate dominator), the
 * inputs that several of its wires lead to, each before those it leads to itself. A wire back to `visited`, or to a node
 * every chain that takes it already passed, repeats that node and is no merge. `from`: the wires of some of `start`'s
 * outputs, where only those are chosen between.
 */
export function execMerges(s: CodegenState, start: ExecInput, visited: ExecPath, from?: readonly ExecTarget[]): ReadonlyMap<string, readonly ExecInput[]> {
  const merges = new Map<string, ExecInput[]>();
  if (!s.hasExecMerges) return merges;
  const next = new Map<string, ExecInput[]>();
  const order: ExecInput[] = [];
  const stack: Array<{ input: ExecInput; at: number }> = [];
  const enter = (input: ExecInput) => {
    next.set(input.key, (from && input === start ? from : continuations(s, input)).flatMap((edge) => {
      const node = s.index.node(edge.targetNodeId);
      const target = node && execInput(node, edge.targetPinId);
      return target && !visited.has(target.key) ? [target] : [];
    }));
    stack.push({ input, at: 0 });
  };
  enter(start);
  while (stack.length > 0) {
    const top = stack.at(-1)!;
    const target = next.get(top.input.key)![top.at++];
    if (target === undefined) order.push(stack.pop()!.input);
    else if (!next.has(target.key)) enter(target);
  }
  order.reverse();

  // Dominators as positions in reverse post order (Cooper, Harvey and Kennedy).
  const position = new Map(order.map((input, index) => [input.key, index]));
  const arrivals: number[][] = order.map(() => []);
  order.forEach((input, index) => {
    for (const target of next.get(input.key)!) arrivals[position.get(target.key)!]!.push(index);
  });
  const dominator: Array<number | undefined> = [0];
  const nearest = (a: number, b: number): number => {
    while (a !== b) {
      if (a > b) a = dominator[a]!;
      else b = dominator[b]!;
    }
    return a;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (let index = 1; index < order.length; index++) {
      const found = arrivals[index]!.filter((from) => dominator[from] !== undefined).reduce(nearest);
      if (dominator[index] === found) continue;
      dominator[index] = found;
      changed = true;
    }
  }
  for (let index = 1; index < order.length; index++) {
    if (arrivals[index]!.filter((from) => nearest(from, index) !== index).length < 2) continue;
    const { key } = order[dominator[index]!]!;
    merges.set(key, [...(merges.get(key) ?? []), order[index]!]);
  }
  return merges;
}

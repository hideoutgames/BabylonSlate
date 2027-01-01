import { setOwnValue } from "@haptic/core";
import type {
  BehaviourTreeDocument,
  BlackboardValues,
  BtDecorator,
  BtDecoratorHost,
  BtEvalBreakpoints,
  BtEvalState,
  BtNode,
  BtResult,
  BtService,
  BtServiceHost,
  BtStackFrame,
  BtTaskHost,
  EvaluateBehaviourTreeOptions,
} from "./types";

import { BUILTIN_TASKS, HOST_TASKS, builtinClassId } from "./builtins";

function cloneMemory(
  source: Record<string, Record<string, unknown>> | undefined,
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [id, row] of Object.entries(source ?? {})) {
    out[id] = { ...row };
  }
  return out;
}

function isPlainData(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * A key is unset when it holds nothing, false, or an engine object that was
 * destroyed: scripts read such a reference as None, and nothing clears it from
 * the Blackboard. Plain data (a Structure, a vector) is a value whatever its
 * fields say.
 */
function isSet(value: unknown): boolean {
  if (value === undefined || value === null || value === false) return false;
  if (typeof value !== "object") return true;
  return (value as { destroyed?: unknown }).destroyed !== true || isPlainData(value);
}

/**
 * The value a Set Blackboard writes: arrays and plain objects are copied, so
 * a script that edits the stored value in place changes neither the tree
 * document nor another agent's Blackboard.
 */
function copyAuthoredValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copyAuthoredValue);
  if (!value || typeof value !== "object" || !isPlainData(value)) return value;
  const copy: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) setOwnValue(copy, key, copyAuthoredValue(entry));
  return copy;
}

/**
 * Value equality for blackboard values: vectors, rotators, TagContainers and
 * arrays compare by their fields, so a key and the authored value are equal
 * whenever their contents match.
 */
function blackboardEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }
  const leftIsArray = Array.isArray(left);
  if (leftIsArray !== Array.isArray(right)) return false;
  if (leftIsArray) {
    const a = left as unknown[];
    const b = right as unknown[];
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!blackboardEqual(a[i], b[i])) return false;
    return true;
  }
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  let countA = 0;
  for (const key in a) {
    if (!Object.hasOwn(a, key)) continue;
    countA++;
    if (!Object.hasOwn(b, key) || !blackboardEqual(a[key], b[key])) return false;
  }
  let countB = 0;
  for (const key in b) {
    if (Object.hasOwn(b, key)) countB++;
  }
  return countA === countB;
}

function compareBlackboard(
  left: unknown,
  op: unknown,
  right: unknown,
): boolean {
  switch (op) {
    case "neq":
      return !blackboardEqual(left, right);
    case "gt":
      return Number(left) > Number(right);
    case "gte":
      return Number(left) >= Number(right);
    case "lt":
      return Number(left) < Number(right);
    case "lte":
      return Number(left) <= Number(right);
    case "eq":
    default:
      return blackboardEqual(left, right);
  }
}

function decoratorCondition(
  decorator: BtDecorator,
  node: BtNode,
  blackboard: BlackboardValues,
  nodeMemory: Record<string, Record<string, unknown>>,
  host?: BtDecoratorHost,
): boolean {
  const classId = builtinClassId(decorator.classId);
  if (classId === "bt.decorator.blackboardIsSet") {
    const key =
      typeof decorator.properties.key === "string"
        ? decorator.properties.key
        : "";
    if (!key) return false;
    return isSet(blackboard[key]);
  }
  if (classId === "bt.decorator.compareBlackboardValue") {
    const key =
      typeof decorator.properties.key === "string"
        ? decorator.properties.key
        : "";
    if (!key) return false;
    return compareBlackboard(
      blackboard[key],
      decorator.properties.op,
      decorator.properties.value,
    );
  }
  if (classId === "bt.decorator.cooldown") {
    const remaining = nodeMemory[node.id]?.[`__cd:${decorator.id}`];
    return !(typeof remaining === "number" && remaining > 0);
  }
  if (classId === "bt.decorator.loop" || classId === "bt.decorator.timeLimit") {
    return true;
  }
  return host?.evaluate(decorator, node, blackboard) ?? true;
}

function decoratorBlocks(
  node: BtNode,
  blackboard: BlackboardValues,
  nodeMemory: Record<string, Record<string, unknown>>,
  host?: BtDecoratorHost,
): boolean {
  return node.decorators.some(
    (decorator) =>
      !decoratorCondition(decorator, node, blackboard, nodeMemory, host),
  );
}

function tickTask(
  node: BtNode,
  blackboard: BlackboardValues,
  dtSeconds: number,
  memory: Record<string, unknown>,
  host?: BtTaskHost,
): BtResult {
  const classId = builtinClassId(node.classId);
  if (host && (!BUILTIN_TASKS.has(classId) || HOST_TASKS.has(classId))) {
    return host.tick(node, blackboard, dtSeconds, memory);
  }
  switch (classId) {
    case "bt.task.succeed":
    case "bt.task.moveTo":
    case "bt.task.moveToBlackboardKey":
    case "bt.task.rotateToFace":
    case "bt.task.playAnimation":
    case "bt.task.playSound":
      return "success";
    case "bt.task.fail":
      return "failure";
    case "bt.task.setBlackboard": {
      const key = typeof node.properties.key === "string" ? node.properties.key : "";
      if (key) blackboard[key] = copyAuthoredValue(node.properties.value);
      return "success";
    }
    case "bt.task.wait": {
      const duration =
        typeof node.properties.durationMs === "number" && Number.isFinite(node.properties.durationMs)
          ? node.properties.durationMs
          : 0;
      const elapsed = (typeof memory.elapsedMs === "number" ? memory.elapsedMs : 0) + dtSeconds * 1000;
      memory.elapsedMs = elapsed;
      return elapsed >= duration ? "success" : "running";
    }
    default:
      return "failure";
  }
}

function isBuiltinDecoratorClassId(classId: string): boolean {
  return (
    classId === "bt.decorator.blackboardIsSet" ||
    classId === "bt.decorator.compareBlackboardValue" ||
    classId === "bt.decorator.cooldown" ||
    classId === "bt.decorator.loop" ||
    classId === "bt.decorator.timeLimit"
  );
}

interface CompiledObserver {
  node: BtNode;
  decorator: BtDecorator;
  isSelf: boolean;
  isLower: boolean;
  isBuiltin: boolean;
  canonicalClassId: string;
  propKey: string | undefined;
  obsKey: string;
  cooldownMemKey: string;
  selector: BtNode | null;
  selectorChildIndex: number;
  under: Map<string, number> | null;
}

interface CompiledTimeLimit {
  key: string;
  limit: number;
}

interface CompiledLoop {
  key: string;
  numLoops: number;
}

interface CompiledCooldown {
  key: string;
  duration: number;
}

interface CompiledService {
  service: BtService;
  key: string;
  isSetBlackboard: boolean;
}

interface CompiledLowerObserver {
  node: BtNode;
  decorator: BtDecorator;
  obsKey: string;
}

interface EvaluationTree {
  nodes: Map<string, BtNode>;
  parents: Map<string, string>;
  /**
   * For each selector, the index of the child whose subtree holds a node id
   * (the last index when a missing child id repeats among its children).
   */
  childIndexUnder: Map<string, Map<string, number>>;
  /**
   * The nodes that carry a Cooldown, in tree order, with the memory key of each
   * of their Cooldown decorators in decorator order. The per-tick countdown
   * visits only these.
   */
  cooldowns: Array<{ nodeId: string; keys: string[] }>;
  cooldownsByNode: Map<string, readonly CompiledCooldown[]>;
  timeLimits: Map<string, readonly CompiledTimeLimit[]>;
  loopsByNode: Map<string, readonly CompiledLoop[]>;
  servicesByNode: Map<string, readonly CompiledService[]>;
  /**
   * Every decorator whose `abortMode` is not `none`, in tree order then decorator order,
   * with its nearest selector, child index, and memory keys precomputed.
   */
  observers: readonly CompiledObserver[];
  /**
   * For each `${selectorId}\0${childId}`, the lower-priority observers in that child's subtree
   * whose nearest selector is `selectorId`, precomputed so arming is O(1).
   */
  lowerObserversBySelectorChild: Map<string, readonly CompiledLowerObserver[]>;
}

/**
 * Derived once per document object. Loaded documents are replaced rather than
 * mutated, so the result stays valid for the document's lifetime. Callers
 * treat the maps as read-only.
 */
const evaluationTrees = new WeakMap<BehaviourTreeDocument, EvaluationTree>();

function evaluationTree(tree: BehaviourTreeDocument): EvaluationTree {
  let derived = evaluationTrees.get(tree);
  if (!derived) {
    derived = buildEvaluationTree(tree);
    evaluationTrees.set(tree, derived);
  }
  return derived;
}

/**
 * The tree an evaluation walks: the nodes reachable from the root, each under
 * the first parent a depth-first walk in child order reaches. A later
 * reference to a placed node (a second parent, a repeat, or a cycle back to an
 * ancestor or the root) is dropped, so every node has one parent and one
 * `lastResults` entry, and parent walks end at the root. A missing child id is
 * kept and fails like before. `validateBehaviourTree` reports both shapes.
 */
function buildEvaluationTree(tree: BehaviourTreeDocument): EvaluationTree {
  const source = new Map(tree.nodes.map((node) => [node.id, node]));
  const nodes = new Map<string, BtNode>();
  const parents = new Map<string, string>();
  const childIndexUnder = new Map<string, Map<string, number>>();
  const cooldowns: EvaluationTree["cooldowns"] = [];
  const cooldownsByNode = new Map<string, CompiledCooldown[]>();
  const timeLimits = new Map<string, CompiledTimeLimit[]>();
  const loopsByNode = new Map<string, CompiledLoop[]>();
  const servicesByNode = new Map<string, CompiledService[]>();
  const observers: CompiledObserver[] = [];
  const lowerObserversBySelectorChild = new Map<string, CompiledLowerObserver[]>();
  if (!source.has(tree.rootId)) {
    return {
      nodes,
      parents,
      childIndexUnder,
      cooldowns,
      cooldownsByNode,
      timeLimits,
      loopsByNode,
      servicesByNode,
      observers,
      lowerObserversBySelectorChild,
    };
  }
  const kept = new Map<string, string[]>();
  const pending: Array<{ id: string; parentId: string | null }> = [
    { id: tree.rootId, parentId: null },
  ];
  while (pending.length > 0) {
    const { id, parentId } = pending.pop()!;
    const node = source.get(id);
    if (parentId !== null) {
      if (node && kept.has(id)) continue;
      kept.get(parentId)!.push(id);
      if (!node) continue;
      parents.set(id, parentId);
    }
    kept.set(id, []);
    for (let index = node!.children.length - 1; index >= 0; index -= 1) {
      pending.push({ id: node!.children[index]!, parentId: id });
    }
  }
  for (const [id, children] of kept) {
    const node = source.get(id)!;
    nodes.set(id, children.length === node.children.length ? node : { ...node, children });
  }
  for (const node of nodes.values()) {
    if (node.kind !== "selector") continue;
    const under = new Map<string, number>();
    for (let index = 0; index < node.children.length; index += 1) {
      for (const id of subtreeIds(nodes, node.children[index]!)) under.set(id, index);
    }
    childIndexUnder.set(node.id, under);
  }
  for (const node of nodes.values()) {
    const cdKeys: string[] = [];
    const cdEntries: CompiledCooldown[] = [];
    const tlEntries: CompiledTimeLimit[] = [];
    const loopEntries: CompiledLoop[] = [];
    let selectorInfo: { selector: BtNode; index: number } | null | undefined;
    for (const decorator of node.decorators) {
      const canonical = builtinClassId(decorator.classId);
      if (canonical === "bt.decorator.cooldown") {
        const key = cooldownKey(decorator.id);
        cdKeys.push(key);
        const duration =
          typeof decorator.properties.durationMs === "number" &&
          Number.isFinite(decorator.properties.durationMs)
            ? decorator.properties.durationMs
            : 0;
        cdEntries.push({ key, duration });
      } else if (canonical === "bt.decorator.timeLimit") {
        const limit =
          typeof decorator.properties.durationMs === "number" &&
          Number.isFinite(decorator.properties.durationMs)
            ? decorator.properties.durationMs
            : 0;
        tlEntries.push({ key: timeLimitKey(decorator.id), limit });
      } else if (canonical === "bt.decorator.loop") {
        const numLoops =
          typeof decorator.properties.numLoops === "number" &&
          Number.isFinite(decorator.properties.numLoops)
            ? decorator.properties.numLoops
            : 0;
        loopEntries.push({ key: loopKey(decorator.id), numLoops });
      }
      if (decorator.abortMode !== "none") {
        const isSelf = decorator.abortMode === "self" || decorator.abortMode === "both";
        const isLower = decorator.abortMode === "lowerPriority" || decorator.abortMode === "both";
        if (isLower && selectorInfo === undefined) {
          selectorInfo = nearestSelector(nodes, parents, node.id);
        }
        const selector = isLower && selectorInfo && selectorInfo.index >= 0 ? selectorInfo.selector : null;
        const selectorChildIndex = selector ? selectorInfo!.index : -1;
        const under = selector ? (childIndexUnder.get(selector.id) ?? null) : null;
        const obsKey = observerKey(decorator.id);
        const propKey =
          typeof decorator.properties.key === "string"
            ? decorator.properties.key
            : undefined;
        observers.push({
          node,
          decorator,
          isSelf,
          isLower,
          isBuiltin: isBuiltinDecoratorClassId(canonical),
          canonicalClassId: canonical,
          propKey,
          obsKey,
          cooldownMemKey: canonical === "bt.decorator.cooldown" ? cooldownKey(decorator.id) : "",
          selector,
          selectorChildIndex,
          under,
        });
        if (selector && selectorChildIndex >= 0) {
          const childId = selector.children[selectorChildIndex]!;
          const mapKey = `${selector.id}\0${childId}`;
          let list = lowerObserversBySelectorChild.get(mapKey);
          if (!list) lowerObserversBySelectorChild.set(mapKey, (list = []));
          list.push({ node, decorator, obsKey });
        }
      }
    }
    if (cdKeys.length > 0) {
      cooldowns.push({ nodeId: node.id, keys: cdKeys });
      cooldownsByNode.set(node.id, cdEntries);
    }
    if (tlEntries.length > 0) timeLimits.set(node.id, tlEntries);
    if (loopEntries.length > 0) loopsByNode.set(node.id, loopEntries);
    if (node.services.length > 0) {
      servicesByNode.set(
        node.id,
        node.services.map((service) => ({
          service,
          key: `__svc:${service.id}`,
          isSetBlackboard:
            service.classId === "bt.service.setBlackboard" ||
            builtinClassId(service.classId) === "bt.service.setBlackboard",
        })),
      );
    }
  }
  return {
    nodes,
    parents,
    childIndexUnder,
    cooldowns,
    cooldownsByNode,
    timeLimits,
    loopsByNode,
    servicesByNode,
    observers,
    lowerObserversBySelectorChild,
  };
}

function subtreeIds(nodes: Map<string, BtNode>, rootId: string): Set<string> {
  const out = new Set<string>();
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    const node = nodes.get(id);
    if (node) stack.push(...node.children);
  }
  return out;
}

function nearestSelector(
  nodes: Map<string, BtNode>,
  parents: Map<string, string>,
  nodeId: string,
): { selector: BtNode; index: number } | null {
  let current = parents.get(nodeId);
  let childId = nodeId;
  while (current) {
    const node = nodes.get(current);
    if (node?.kind === "selector") {
      return { selector: node, index: node.children.indexOf(childId) };
    }
    childId = current;
    current = parents.get(current);
  }
  return null;
}

/** Set in a task's memory while its Loop waits to run it again: no run of it is in progress. */
const BETWEEN_RUNS = "__betweenRuns";

/** Whether a task whose result is `running` only waits for its Loop's next run, so an abort has nothing to tell it. */
export function isBetweenLoopRuns(memory: Record<string, unknown> | undefined): boolean {
  return memory?.[BETWEEN_RUNS] === true;
}

function notifyTaskAbort(
  node: BtNode | undefined,
  blackboard: BlackboardValues,
  nodeMemory: Record<string, Record<string, unknown>>,
  host?: BtTaskHost,
): void {
  if (!node || node.kind !== "task" || isBetweenLoopRuns(nodeMemory[node.id])) return;
  host?.abort?.(node, blackboard, nodeMemory[node.id] ?? {});
}

function setResult(
  results: Record<string, BtResult>,
  nodeId: string,
  value: BtResult,
  breakpoints?: BtEvalBreakpoints,
): void {
  const failed = breakpoints !== undefined && value === "failure" && results[nodeId] !== "failure";
  results[nodeId] = value;
  if (failed && breakpoints.has(nodeId)) breakpoints.hit(nodeId, "failed");
}

function stackContains(stack: readonly BtStackFrame[], nodeId: string): boolean {
  for (let i = 0; i < stack.length; i++) if (stack[i]!.nodeId === nodeId) return true;
  return false;
}

function abortRunningSubtree(
  nodes: Map<string, BtNode>,
  cooldownsByNode: EvaluationTree["cooldownsByNode"],
  rootId: string,
  lastResults: Record<string, BtResult>,
  blackboard: BlackboardValues,
  nodeMemory: Record<string, Record<string, unknown>>,
  host?: BtTaskHost,
  breakpoints?: BtEvalBreakpoints,
): void {
  for (const id of subtreeIds(nodes, rootId)) {
    if (id === rootId || lastResults[id] !== "running") continue;
    setResult(lastResults, id, "failure", breakpoints);
    const child = nodes.get(id);
    notifyTaskAbort(child, blackboard, nodeMemory, host);
    if (child) startCooldowns(child.id, cooldownsByNode, nodeMemory);
  }
}

function failActiveNode(
  node: BtNode,
  stack: BtStackFrame[],
  lastResults: Record<string, BtResult>,
  nodes: Map<string, BtNode>,
  cooldownsByNode: EvaluationTree["cooldownsByNode"],
  blackboard: BlackboardValues,
  nodeMemory: Record<string, Record<string, unknown>>,
  host?: BtTaskHost,
  breakpoints?: BtEvalBreakpoints,
): void {
  if (stackContains(stack, node.id)) {
    popThrough(stack, lastResults, node.id, nodes, cooldownsByNode, blackboard, nodeMemory, host, breakpoints);
  } else {
    setResult(lastResults, node.id, "failure", breakpoints);
    notifyTaskAbort(node, blackboard, nodeMemory, host);
    startCooldowns(node.id, cooldownsByNode, nodeMemory);
    abortRunningSubtree(nodes, cooldownsByNode, node.id, lastResults, blackboard, nodeMemory, host, breakpoints);
  }
  setResult(lastResults, node.id, "failure", breakpoints);
}

function popThrough(
  stack: BtStackFrame[],
  lastResults: Record<string, BtResult>,
  nodeId: string,
  nodes: Map<string, BtNode>,
  cooldownsByNode: EvaluationTree["cooldownsByNode"],
  blackboard: BlackboardValues,
  nodeMemory: Record<string, Record<string, unknown>>,
  host?: BtTaskHost,
  breakpoints?: BtEvalBreakpoints,
): void {
  while (stack.length > 0) {
    const frame = stack.pop()!;
    setResult(lastResults, frame.nodeId, "failure", breakpoints);
    const popped = nodes.get(frame.nodeId);
    notifyTaskAbort(popped, blackboard, nodeMemory, host);
    if (popped) startCooldowns(popped.id, cooldownsByNode, nodeMemory);
    if (frame.nodeId === nodeId) {
      abortRunningSubtree(nodes, cooldownsByNode, nodeId, lastResults, blackboard, nodeMemory, host, breakpoints);
      break;
    }
  }
}

/** Stack index of the nearest Parallel below the top frame, or -1. */
function parallelBelowTop(stack: BtStackFrame[], nodes: Map<string, BtNode>): number {
  for (let i = stack.length - 2; i >= 0; i -= 1) {
    if (nodes.get(stack[i]!.nodeId)?.kind === "parallel") return i;
  }
  return -1;
}

function yieldToParallel(
  stack: BtStackFrame[],
  nodes: Map<string, BtNode>,
  lastResults: Record<string, BtResult>,
): boolean {
  const parallelIndex = parallelBelowTop(stack, nodes);
  if (parallelIndex < 0) return false;
  stack.pop();
  while (stack.length - 1 > parallelIndex) {
    const frame = stack.pop()!;
    lastResults[frame.nodeId] = "running";
  }
  return true;
}

function cooldownKey(decoratorId: string): string {
  return `__cd:${decoratorId}`;
}

function loopKey(decoratorId: string): string {
  return `__loop:${decoratorId}`;
}

function timeLimitKey(decoratorId: string): string {
  return `__tl:${decoratorId}`;
}

function tickCooldowns(
  cooldowns: EvaluationTree["cooldowns"],
  nodeMemory: Record<string, Record<string, unknown>>,
  dtSeconds: number,
): void {
  for (const { nodeId, keys } of cooldowns) {
    const memory = (nodeMemory[nodeId] ??= {});
    for (const key of keys) {
      const remaining = typeof memory[key] === "number" ? memory[key] : 0;
      memory[key] = Math.max(0, remaining - dtSeconds * 1000);
    }
  }
}

function startCooldowns(
  nodeId: string,
  cooldownsByNode: EvaluationTree["cooldownsByNode"],
  nodeMemory: Record<string, Record<string, unknown>>,
): void {
  const entries = cooldownsByNode.get(nodeId);
  if (!entries) return;
  const memory = (nodeMemory[nodeId] ??= {});
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    memory[entry.key] = entry.duration;
  }
}

function advanceTimeLimits(
  nodeId: string,
  timeLimits: EvaluationTree["timeLimits"],
  nodeMemory: Record<string, Record<string, unknown>>,
  dtSeconds: number,
): boolean {
  const entries = timeLimits.get(nodeId);
  if (!entries) return false;
  let exceeded = false;
  const memory = (nodeMemory[nodeId] ??= {});
  const dtMs = dtSeconds * 1000;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const elapsed = (typeof memory[entry.key] === "number" ? (memory[entry.key] as number) : 0) + dtMs;
    memory[entry.key] = elapsed;
    if (elapsed >= entry.limit) exceeded = true;
  }
  return exceeded;
}

/** Counts the tick on every active node's Time Limits, then fails the nodes whose limit passed, the outermost first. */
function applyTimeLimits(
  tree: EvaluationTree,
  stack: BtStackFrame[],
  lastResults: Record<string, BtResult>,
  nodeMemory: Record<string, Record<string, unknown>>,
  dtSeconds: number,
  blackboard: BlackboardValues,
  host?: BtTaskHost,
  breakpoints?: BtEvalBreakpoints,
): void {
  if (tree.timeLimits.size === 0) return;
  const seen = new Set<string>();
  let exceeded: string[] | null = null;
  for (const frame of stack) {
    if (!frame.opened || seen.has(frame.nodeId)) continue;
    seen.add(frame.nodeId);
    if (advanceTimeLimits(frame.nodeId, tree.timeLimits, nodeMemory, dtSeconds)) (exceeded ??= []).push(frame.nodeId);
  }
  for (const id in lastResults) {
    if (lastResults[id] !== "running" || seen.has(id)) continue;
    if (advanceTimeLimits(id, tree.timeLimits, nodeMemory, dtSeconds)) (exceeded ??= []).push(id);
  }
  if (!exceeded) return;
  for (const id of exceeded) {
    // Failing an outer node already ended the ones inside it.
    if (!stackContains(stack, id) && lastResults[id] !== "running") continue;
    failActiveNode(tree.nodes.get(id)!, stack, lastResults, tree.nodes, tree.cooldownsByNode, blackboard, nodeMemory, host, breakpoints);
  }
}

/**
 * Counts one finished iteration on every Loop decorator of the node. The node
 * restarts until any finite Loop reaches its count, so several Loops stop at
 * the smallest one; `numLoops` 0 (or missing) is infinite.
 */
function consumeLoop(
  nodeId: string,
  loopsByNode: EvaluationTree["loopsByNode"],
  nodeMemory: Record<string, Record<string, unknown>>,
): "restart" | "infinite" | "done" {
  const entries = loopsByNode.get(nodeId);
  if (!entries) return "done";
  let finite = false;
  let done = false;
  const memory = (nodeMemory[nodeId] ??= {});
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const count = (typeof memory[entry.key] === "number" ? (memory[entry.key] as number) : 0) + 1;
    memory[entry.key] = count;
    if (entry.numLoops <= 0) continue;
    finite = true;
    if (count >= entry.numLoops) done = true;
  }
  if (done) return "done";
  return finite ? "restart" : "infinite";
}

/**
 * What survives a memory reset: cooldowns always. A node restarted by its own
 * Loop (`looping`) stays active, so its loop counts, Time Limits and service timers carry on.
 */
function cooldownOnlyMemory(
  memory: Record<string, unknown> | undefined,
  looping = false,
): Record<string, unknown> | null {
  if (!memory) return null;
  let keep: Record<string, unknown> | null = null;
  for (const key in memory) {
    if (key.startsWith("__cd:") || (looping && (key.startsWith("__loop:") || key.startsWith("__tl:") || key.startsWith("__svc:")))) {
      keep ??= {};
      keep[key] = memory[key];
    }
  }
  return keep;
}

/** Whether the node's Loop has restarted it in this execution, so a decorator that blocks it now ends a node that ran. */
function hasLooped(
  nodeId: string,
  loopsByNode: EvaluationTree["loopsByNode"],
  nodeMemory: Record<string, Record<string, unknown>>,
): boolean {
  const memory = nodeMemory[nodeId];
  return memory !== undefined && loopsByNode.get(nodeId)?.some((entry) => typeof memory[entry.key] === "number") === true;
}

function resetNodeMemory(
  nodeMemory: Record<string, Record<string, unknown>>,
  id: string,
): void {
  const memory = nodeMemory[id];
  if (!memory) return;
  const keep = cooldownOnlyMemory(memory);
  if (!keep) delete nodeMemory[id];
  else nodeMemory[id] = keep;
}

function retainCooldownMemory(
  nodeMemory: Record<string, Record<string, unknown>>,
): void {
  for (const id in nodeMemory) resetNodeMemory(nodeMemory, id);
}

/**
 * Pushes a child that starts a new execution (not a resumed `running` one).
 * Like Unreal, the node's instance memory is re-initialised on execution, so
 * a Wait re-entered in the same pass starts from zero; cooldowns survive.
 */
function enterNode(
  stack: BtStackFrame[],
  nodeId: string,
  nodeMemory: Record<string, Record<string, unknown>>,
): void {
  resetNodeMemory(nodeMemory, nodeId);
  stack.push({ nodeId, childIndex: 0, opened: false });
}

function resetSubtreeForLoop(
  nodes: Map<string, BtNode>,
  lastResults: Record<string, BtResult>,
  nodeMemory: Record<string, Record<string, unknown>>,
  rootId: string,
): void {
  for (const id of subtreeIds(nodes, rootId)) {
    delete lastResults[id];
    if (id !== rootId) {
      resetNodeMemory(nodeMemory, id);
      continue;
    }
    nodeMemory[id] = cooldownOnlyMemory(nodeMemory[id], true) ?? {};
  }
}

function observerKey(decoratorId: string): string {
  return `__obs:${decoratorId}`;
}

/**
 * Whether the higher-priority branch could actually run: every decorator on
 * the node and on its ancestors below the aborting selector must pass.
 */
function branchEligible(
  nodes: Map<string, BtNode>,
  parents: Map<string, string>,
  node: BtNode,
  selectorId: string,
  blackboard: BlackboardValues,
  nodeMemory: Record<string, Record<string, unknown>>,
  host?: BtDecoratorHost,
): boolean {
  let current: BtNode | undefined = node;
  while (current && current.id !== selectorId) {
    if (decoratorBlocks(current, blackboard, nodeMemory, host)) return false;
    const parentId = parents.get(current.id);
    current = parentId ? nodes.get(parentId) : undefined;
  }
  return true;
}

/**
 * Records the current result of every lower-priority observer in a selector
 * child the walk just moved past. Lower-priority aborts fire only when that
 * result later changes from false to true, so a condition that is already
 * true when the lower branch starts does not abort it. A selector resumed
 * under a Parallel walks past the same children again (`resumed`): the result
 * recorded the first time still stands, or a change made since would be lost.
 */
function armLowerPriorityObservers(
  lowerObserversBySelectorChild: EvaluationTree["lowerObserversBySelectorChild"],
  selectorId: string,
  childId: string,
  blackboard: BlackboardValues,
  nodeMemory: Record<string, Record<string, unknown>>,
  resumed: boolean,
  host?: BtDecoratorHost,
): void {
  const entries = lowerObserversBySelectorChild.get(`${selectorId}\0${childId}`);
  if (!entries) return;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (resumed && nodeMemory[entry.node.id]?.[entry.obsKey] !== undefined) continue;
    (nodeMemory[entry.node.id] ??= {})[entry.obsKey] = decoratorCondition(
      entry.decorator,
      entry.node,
      blackboard,
      nodeMemory,
      host,
    );
  }
}

function evaluateCompiledObserver(
  obs: CompiledObserver,
  blackboard: BlackboardValues,
  nodeMemory: Record<string, Record<string, unknown>>,
  host?: BtDecoratorHost,
): boolean {
  if (obs.canonicalClassId === "bt.decorator.blackboardIsSet") {
    return obs.propKey ? isSet(blackboard[obs.propKey]) : false;
  }
  if (obs.canonicalClassId === "bt.decorator.compareBlackboardValue") {
    return obs.propKey
      ? compareBlackboard(blackboard[obs.propKey], obs.decorator.properties.op, obs.decorator.properties.value)
      : false;
  }
  if (obs.canonicalClassId === "bt.decorator.cooldown") {
    const remaining = nodeMemory[obs.node.id]?.[obs.cooldownMemKey];
    return !(typeof remaining === "number" && remaining > 0);
  }
  if (obs.canonicalClassId === "bt.decorator.loop" || obs.canonicalClassId === "bt.decorator.timeLimit") {
    return true;
  }
  return host?.evaluate(obs.decorator, obs.node, blackboard) ?? true;
}

function applyAborts(
  tree: EvaluationTree,
  stack: BtStackFrame[],
  lastResults: Record<string, BtResult>,
  blackboard: BlackboardValues,
  nodeMemory: Record<string, Record<string, unknown>>,
  decoratorHost?: BtDecoratorHost,
  host?: BtTaskHost,
  breakpoints?: BtEvalBreakpoints,
): void {
  const observers = tree.observers;
  if (observers.length === 0) return;
  const active = new Set<string>();
  // An infinite Loop that yielded for the tick waits on the stack as an
  // unopened frame. Its node runs nothing a Self abort could stop, but its
  // selector is still committed to that branch, so a Lower Priority abort sees it.
  let pending: string[] | null = null;
  for (let i = 0; i < stack.length; i++) {
    const frame = stack[i]!;
    if (frame.opened) active.add(frame.nodeId);
    else (pending ??= []).push(frame.nodeId);
  }
  for (const id in lastResults) {
    if (lastResults[id] === "running") active.add(id);
  }
  if (active.size === 0) return;

  const { nodes, parents, cooldownsByNode } = tree;
  for (let i = 0; i < observers.length; i++) {
    const obs = observers[i]!;
    const activeSelf = obs.isSelf && active.has(obs.node.id);
    let runningLower = false;
    if (obs.isLower && obs.selector && obs.under) {
      for (const id of active) {
        if ((obs.under.get(id) ?? -1) > obs.selectorChildIndex) {
          runningLower = true;
          break;
        }
      }
      for (let p = 0; !runningLower && pending && p < pending.length; p++) {
        runningLower = (obs.under.get(pending[p]!) ?? -1) > obs.selectorChildIndex;
      }
    }
    // Pure built-in decorators have no side effects: skip evaluation when neither self nor a lower branch is active.
    // Custom host decorators (!isBuiltin) still run once per tick in tree order because they may mutate the blackboard.
    if (obs.isBuiltin && !activeSelf && !runningLower) {
      if (obs.isLower && nodeMemory[obs.node.id]) delete nodeMemory[obs.node.id]![obs.obsKey];
      continue;
    }
    const condition = evaluateCompiledObserver(obs, blackboard, nodeMemory, decoratorHost);

    if (activeSelf && !condition) {
      failActiveNode(obs.node, stack, lastResults, nodes, cooldownsByNode, blackboard, nodeMemory, host, breakpoints);
      return;
    }

    if (obs.isLower) {
      if (!obs.selector || obs.selectorChildIndex < 0) continue;
      if (!runningLower) {
        if (nodeMemory[obs.node.id]) delete nodeMemory[obs.node.id]![obs.obsKey];
        continue;
      }
      const memory = (nodeMemory[obs.node.id] ??= {});
      const previous = memory[obs.obsKey];
      memory[obs.obsKey] = condition;
      if (previous !== false || !condition) continue;
      if (
        !branchEligible(
          nodes,
          parents,
          obs.node,
          obs.selector.id,
          blackboard,
          nodeMemory,
          decoratorHost,
        )
      ) {
        continue;
      }
      // A selector that yielded under a Parallel is `running` but off the
      // stack. Its lower branch is aborted in place and the Parallel resumes
      // it next pass; popping toward it would unwind the Parallel instead.
      const selectorOnStack = stackContains(stack, obs.selector.id);
      while (selectorOnStack && stack[stack.length - 1]!.nodeId !== obs.selector.id) {
        const frame = stack.pop()!;
        setResult(lastResults, frame.nodeId, "failure", breakpoints);
        const popped = nodes.get(frame.nodeId);
        // A Loop waiting to restart has no task run to abort.
        if (frame.opened) notifyTaskAbort(popped, blackboard, nodeMemory, host);
        if (popped) startCooldowns(popped.id, cooldownsByNode, nodeMemory);
      }
      const selectorChildren = obs.selector.children;
      for (let c = obs.selectorChildIndex + 1; c < selectorChildren.length; c++) {
        const childId = selectorChildren[c]!;
        abortRunningSubtree(
          nodes,
          cooldownsByNode,
          childId,
          lastResults,
          blackboard,
          nodeMemory,
          host,
          breakpoints,
        );
        if (lastResults[childId] === "running") {
          setResult(lastResults, childId, "failure", breakpoints);
          const child = nodes.get(childId);
          notifyTaskAbort(child, blackboard, nodeMemory, host);
          if (child) startCooldowns(child.id, cooldownsByNode, nodeMemory);
        }
      }
      if (selectorOnStack) {
        const selectorFrame = stack[stack.length - 1]!;
        selectorFrame.childIndex = obs.selectorChildIndex;
        selectorFrame.opened = true;
      }
      for (let c = obs.selectorChildIndex; c < selectorChildren.length; c++) {
        for (const id of subtreeIds(nodes, selectorChildren[c]!)) {
          delete lastResults[id];
        }
      }
      return;
    }
  }
}

function hash01(seed: number, id: string, fireIndex: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < id.length; i += 1) {
    h = Math.imul(h ^ id.charCodeAt(i), 2654435761) >>> 0;
  }
  h = Math.imul(h ^ fireIndex, 1597334677) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function serviceIntervalMs(service: BtService, seed: number, fireIndex: number): number {
  const base = service.intervalMs;
  const deviation = service.randomDeviationMs;
  if (!(deviation > 0)) return Math.max(0, base);
  const offset = (hash01(seed, service.id, fireIndex) * 2 - 1) * deviation;
  return Math.max(0, base + offset);
}

function fireService(
  entry: CompiledService,
  node: BtNode,
  blackboard: BlackboardValues,
  dtSeconds: number,
  memory: Record<string, unknown>,
  host?: BtServiceHost,
): void {
  if (entry.isSetBlackboard) {
    const key = typeof entry.service.properties.key === "string" ? entry.service.properties.key : "";
    if (key) blackboard[key] = copyAuthoredValue(entry.service.properties.value);
    return;
  }
  host?.tick(entry.service, node, blackboard, dtSeconds, memory);
}

function tickNodeServices(
  node: BtNode,
  servicesByNode: EvaluationTree["servicesByNode"],
  blackboard: BlackboardValues,
  dtSeconds: number,
  nodeMemory: Record<string, Record<string, unknown>>,
  seed: number,
  host?: BtServiceHost,
): void {
  const entries = servicesByNode.get(node.id);
  if (!entries) return;
  const memory = (nodeMemory[node.id] ??= {});
  const dtMs = dtSeconds * 1000;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const service = entry.service;
    const key = entry.key;
    const existing = memory[key] as { elapsedMs?: unknown; nextMs?: unknown; fires?: unknown } | undefined;
    if (!existing) {
      // The node starts: its services run at once, then at their intervals.
      fireService(entry, node, blackboard, dtSeconds, memory, host);
      memory[key] = { elapsedMs: 0, nextMs: serviceIntervalMs(service, seed, 1), fires: 1 };
      continue;
    }
    // A node its Loop restarts within the tick already had this tick.
    if (dtMs <= 0) continue;
    let elapsed = typeof existing.elapsedMs === "number" ? existing.elapsedMs : 0;
    let fires = typeof existing.fires === "number" ? existing.fires : 0;
    let nextMs =
      typeof existing.nextMs === "number" ? existing.nextMs : serviceIntervalMs(service, seed, fires);
    elapsed += dtMs;
    if (elapsed >= nextMs) {
      // At most one fire per tick: a long frame does not replay every missed
      // interval against the same blackboard. A remainder shorter than the next
      // interval carries over so the cadence keeps its average rate.
      fireService(entry, node, blackboard, dtSeconds, memory, host);
      elapsed = nextMs > 0 ? elapsed - nextMs : 0;
      fires += 1;
      nextMs = serviceIntervalMs(service, seed, fires);
      if (elapsed >= nextMs) elapsed = 0;
    }
    memory[key] = { elapsedMs: elapsed, nextMs, fires };
  }
}

function tickStackServices(
  stack: BtStackFrame[],
  tree: EvaluationTree,
  blackboard: BlackboardValues,
  dtSeconds: number,
  nodeMemory: Record<string, Record<string, unknown>>,
  seed: number,
  lastResults: Record<string, BtResult>,
  host?: BtServiceHost,
): void {
  if (tree.servicesByNode.size === 0) return;
  const ticked = new Set<string>();
  for (let i = 0; i < stack.length; i++) {
    const frame = stack[i]!;
    if (!frame.opened) continue;
    const node = tree.nodes.get(frame.nodeId);
    if (!node) continue;
    ticked.add(node.id);
    tickNodeServices(node, tree.servicesByNode, blackboard, dtSeconds, nodeMemory, seed, host);
  }
  for (const id in lastResults) {
    if (lastResults[id] !== "running" || ticked.has(id)) continue;
    const node = tree.nodes.get(id);
    if (node) tickNodeServices(node, tree.servicesByNode, blackboard, dtSeconds, nodeMemory, seed, host);
  }
}

function runningLeaf(
  stack: BtStackFrame[],
  nodes: Map<string, BtNode>,
  lastResults: Record<string, BtResult>,
): string | null {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const node = nodes.get(stack[i]!.nodeId);
    if (node?.kind === "task") return node.id;
  }
  for (const id in lastResults) {
    if (lastResults[id] === "running" && nodes.get(id)?.kind === "task") return id;
  }
  return null;
}

/** A Blackboard's values, which inherit nothing: a key called `constructor` that is not set reads as not set. */
export function blackboardValues(values?: BlackboardValues): BlackboardValues {
  return Object.assign(Object.create(null), values) as BlackboardValues;
}

/** A state that has not run yet: an empty stack, so the first step starts at the root. It steps `blackboard` itself. */
export function initialBehaviourTreeState(blackboard: BlackboardValues = blackboardValues()): BtEvalState {
  return { stack: [], status: "running", lastResults: {}, btNodeId: null, blackboard, nodeMemory: {} };
}

/**
 * Pure `(tree, previous, dt) → next`: copies `previous` (and the Blackboard `options.blackboard` gives in place of
 * its own) and steps the copy, so `previous` is never changed.
 */
export function evaluateBehaviourTree(
  tree: BehaviourTreeDocument,
  previous: BtEvalState | null,
  dtSeconds: number,
  options?: EvaluateBehaviourTreeOptions,
): BtEvalState {
  const state: BtEvalState = {
    stack: (previous?.stack ?? []).map((frame) => ({ ...frame })),
    status: previous?.status ?? "running",
    lastResults: { ...(previous?.lastResults ?? {}) },
    btNodeId: previous?.btNodeId ?? null,
    blackboard: blackboardValues(options?.blackboard ?? previous?.blackboard),
    nodeMemory: cloneMemory(previous?.nodeMemory),
  };
  return stepBehaviourTree(tree, state, dtSeconds, options);
}

/**
 * One tick of `tree` on `state`, in place: its stack, results, node memory and Blackboard change and its status and
 * running leaf are rewritten; returns `state`. `options.blackboard` is ignored (the state's Blackboard is the one
 * stepped). A caller that keeps an earlier state, or publishes one, copies it first.
 */
export function stepBehaviourTree(
  tree: BehaviourTreeDocument,
  state: BtEvalState,
  dtSeconds: number,
  options?: EvaluateBehaviourTreeOptions,
): BtEvalState {
  const derived = evaluationTree(tree);
  const { nodes, cooldowns, cooldownsByNode, timeLimits, loopsByNode, servicesByNode, lowerObserversBySelectorChild } = derived;
  const blackboard = state.blackboard;
  const lastResults = state.lastResults;
  const breakpoints = options?.breakpoints;
  const nodeMemory = state.nodeMemory;
  const stack = state.stack;
  const seed = options?.seed ?? 0;
  const trace = options?.trace;

  if (stack.length === 0) {
    for (const key in lastResults) delete lastResults[key];
    retainCooldownMemory(nodeMemory);
    stack.push({ nodeId: tree.rootId, childIndex: 0, opened: false });
  }

  // Cooldowns count down before anything this tick can start one, so every
  // cooldown (finish, abort or TimeLimit) loses its first dt on the next tick.
  if (cooldowns.length > 0) tickCooldowns(cooldowns, nodeMemory, dtSeconds);
  applyAborts(
    derived,
    stack,
    lastResults,
    blackboard,
    nodeMemory,
    options?.decoratorHost,
    options?.host,
    breakpoints,
  );
  applyTimeLimits(
    derived,
    stack,
    lastResults,
    nodeMemory,
    dtSeconds,
    blackboard,
    options?.host,
    breakpoints,
  );
  tickStackServices(
    stack,
    derived,
    blackboard,
    dtSeconds,
    nodeMemory,
    seed,
    lastResults,
    options?.serviceHost,
  );

  // A Loop restart re-enters its subtree within this pass. The restarted
  // subtree runs with dt = 0 so latent work (Wait, MoveTo, custom tasks, time
  // limits) yields until the next tick instead of consuming the same dt again;
  // instant tasks still loop within the tick. An infinite Loop restarts at
  // most once per tick: when its subtree finishes again in the same pass, the
  // node stays running and the next iteration starts on the next tick, so
  // instant tasks never spin until the step guard. That iteration starts like
  // any restart, from an unopened frame that re-checks the node's decorators;
  // only under a Parallel, which pops the frame, does the node resume from its
  // `running` result.
  let restarted: Set<string> | null = null;
  let yielded = false;
  const stepDt = (): number => {
    if (!restarted || restarted.size === 0) return dtSeconds;
    for (let i = 0; i < stack.length; i++) {
      if (restarted.has(stack[i]!.nodeId)) return 0;
    }
    return dtSeconds;
  };
  const loop = (node: BtNode, frame: BtStackFrame): boolean => {
    const mode = consumeLoop(node.id, loopsByNode, nodeMemory);
    if (mode === "done") return false;
    restarted ??= new Set<string>();
    const again = mode === "infinite" && restarted.has(node.id);
    resetSubtreeForLoop(nodes, lastResults, nodeMemory, node.id);
    if (node.kind === "task") nodeMemory[node.id]![BETWEEN_RUNS] = true;
    restarted.add(node.id);
    frame.childIndex = 0;
    frame.opened = false;
    if (again) {
      if (parallelBelowTop(stack, nodes) >= 0) lastResults[node.id] = "running";
      yielded = true;
    }
    return true;
  };

  /** Nodes resumed from their `running` result this tick, whose children are walked again from the first. */
  let resumed = null as Set<string> | null;
  const resume = (nodeId: string): void => {
    (resumed ??= new Set<string>()).add(nodeId);
    stack.push({ nodeId, childIndex: 0, opened: true });
  };

  let status: BtResult = "running";
  let guard = 0;
  while (stack.length > 0 && guard < 10_000) {
    if (yielded) {
      yielded = false;
      if (yieldToParallel(stack, nodes, lastResults)) continue;
      break;
    }
    guard += 1;
    const frame = stack[stack.length - 1]!;
    const node = nodes.get(frame.nodeId);
    if (!node) {
      setResult(lastResults, frame.nodeId, "failure", breakpoints);
      stack.pop();
      continue;
    }
    trace?.visit(node.id);

    if (node.kind === "task") {
      if (!frame.opened) {
        if (decoratorBlocks(node, blackboard, nodeMemory, options?.decoratorHost)) {
          setResult(lastResults, node.id, "failure", breakpoints);
          if (hasLooped(node.id, loopsByNode, nodeMemory)) startCooldowns(node.id, cooldownsByNode, nodeMemory);
          stack.pop();
          continue;
        }
        frame.opened = true;
        if (breakpoints?.has(node.id)) breakpoints.hit(node.id, "started");
        if (advanceTimeLimits(node.id, timeLimits, nodeMemory, stepDt())) {
          setResult(lastResults, node.id, "failure", breakpoints);
          startCooldowns(node.id, cooldownsByNode, nodeMemory);
          stack.pop();
          continue;
        }
        tickNodeServices(
          node,
          servicesByNode,
          blackboard,
          stepDt(),
          nodeMemory,
          seed,
          options?.serviceHost,
        );
      }
      const memory = (nodeMemory[node.id] ??= {});
      if (isBetweenLoopRuns(memory)) delete memory[BETWEEN_RUNS];
      const result = tickTask(node, blackboard, stepDt(), memory, options?.host);
      setResult(lastResults, node.id, result, breakpoints);
      if (result === "running") {
        if (yieldToParallel(stack, nodes, lastResults)) continue;
        status = "running";
        break;
      }
      if (loop(node, frame)) continue;
      startCooldowns(node.id, cooldownsByNode, nodeMemory);
      stack.pop();
      continue;
    }

    if (!frame.opened) {
      if (decoratorBlocks(node, blackboard, nodeMemory, options?.decoratorHost)) {
        setResult(lastResults, node.id, "failure", breakpoints);
        if (hasLooped(node.id, loopsByNode, nodeMemory)) startCooldowns(node.id, cooldownsByNode, nodeMemory);
        stack.pop();
        continue;
      }
      frame.opened = true;
      frame.childIndex = 0;
      resumed?.delete(node.id);
      if (breakpoints?.has(node.id)) breakpoints.hit(node.id, "started");
      if (advanceTimeLimits(node.id, timeLimits, nodeMemory, stepDt())) {
        setResult(lastResults, node.id, "failure", breakpoints);
        startCooldowns(node.id, cooldownsByNode, nodeMemory);
        stack.pop();
        continue;
      }
      tickNodeServices(
        node,
        servicesByNode,
        blackboard,
        stepDt(),
        nodeMemory,
        seed,
        options?.serviceHost,
      );
    }

    if (node.kind === "parallel") {
      const childId = node.children[frame.childIndex];
      if (childId === undefined) {
        let anyFailure = false;
        let allSuccess = true;
        for (let c = 0; c < node.children.length; c++) {
          const childRes = lastResults[node.children[c]!];
          if (childRes === "failure") {
            anyFailure = true;
            break;
          }
          if (childRes !== "success") allSuccess = false;
        }
        if (anyFailure) {
          abortRunningSubtree(
            nodes,
            cooldownsByNode,
            node.id,
            lastResults,
            blackboard,
            nodeMemory,
            options?.host,
            breakpoints,
          );
          setResult(lastResults, node.id, "failure", breakpoints);
          if (loop(node, frame)) continue;
          startCooldowns(node.id, cooldownsByNode, nodeMemory);
          stack.pop();
          continue;
        }
        // Like an empty Sequence, a Parallel with no children succeeds.
        if (allSuccess) {
          setResult(lastResults, node.id, "success", breakpoints);
          if (loop(node, frame)) continue;
          startCooldowns(node.id, cooldownsByNode, nodeMemory);
          stack.pop();
          continue;
        }
        lastResults[node.id] = "running";
        frame.childIndex = 0;
        if (yieldToParallel(stack, nodes, lastResults)) continue;
        status = "running";
        break;
      }
      const existing = lastResults[childId];
      if (existing === "success" || existing === "failure") {
        frame.childIndex += 1;
        continue;
      }
      if (existing === "running") {
        resume(childId);
      } else {
        delete lastResults[childId];
        enterNode(stack, childId, nodeMemory);
      }
      trace?.link(node.id, childId);
      frame.childIndex += 1;
      continue;
    }

    const childId = node.children[frame.childIndex];
    if (childId === undefined) {
      setResult(lastResults, node.id, node.kind === "selector" ? "failure" : "success", breakpoints);
      if (loop(node, frame)) continue;
      startCooldowns(node.id, cooldownsByNode, nodeMemory);
      stack.pop();
      continue;
    }

    const childResult = lastResults[childId];
    if (stackContains(stack, childId)) {
      if (yieldToParallel(stack, nodes, lastResults)) continue;
      status = "running";
      break;
    }
    if (childResult === undefined) {
      trace?.link(node.id, childId);
      enterNode(stack, childId, nodeMemory);
      continue;
    }
    if (childResult === "running") {
      trace?.link(node.id, childId);
      resume(childId);
      continue;
    }
    if (node.kind === "sequence") {
      if (childResult === "failure") {
        setResult(lastResults, node.id, "failure", breakpoints);
        if (loop(node, frame)) continue;
        startCooldowns(node.id, cooldownsByNode, nodeMemory);
        stack.pop();
        continue;
      }
      frame.childIndex += 1;
      continue;
    }
    // selector
    if (childResult === "success") {
      setResult(lastResults, node.id, "success", breakpoints);
      if (loop(node, frame)) continue;
      startCooldowns(node.id, cooldownsByNode, nodeMemory);
      stack.pop();
      continue;
    }
    armLowerPriorityObservers(
      lowerObserversBySelectorChild,
      node.id,
      childId,
      blackboard,
      nodeMemory,
      resumed?.has(node.id) === true,
      options?.decoratorHost,
    );
    frame.childIndex += 1;
  }

  if (stack.length === 0) {
    status = lastResults[tree.rootId] ?? "failure";
  }

  state.status = status;
  state.btNodeId = status === "running" ? runningLeaf(stack, nodes, lastResults) : null;
  return state;
}

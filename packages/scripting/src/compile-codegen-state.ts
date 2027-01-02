import { generatedCommentText, type TrustGatedNode } from "@haptic/core";
import type { GraphEdge, GraphNode, LogicGraph } from "./ir";
import { findPin } from "./ir";
import { isPureNode, type HoistBodyAnchor, type UnboxedVector } from "./node-registry";
import { isSkippedNode, wiredNodeIds } from "./node-enabled-state";
import { waitsWhenRun } from "./latent-functions";
import { createPureExpressions } from "./pure-expressions";
import { pooledDefaultValueLiteral, subjectAccessOf } from "./compile-pin-values";
import type { CompileAnchor, CompileOptions } from "./compile-types";
import { collapseReroutes } from "./reroute";
import { copyExpression, COW_HELPERS, holdsRecord, isCopiedByValue } from "./cow-helpers";
import { typeDefaultLiteral } from "./type-default-literal";
import { storedVariableKey } from "./variable-references";
import type { PinType } from "./types";
import {
  execSuccessorEdges,
  indexGraph,
  stripExecSuccessors,
  withResolvedPinTypes,
  withSkippedDataResolved,
  type ExecTarget,
  type GraphIndex,
} from "./compile-graph-index";

export type HoistChunk = {
  source: string;
  nodeId: string;
  bodyAnchors?: readonly HoistBodyAnchor[];
};

export type BodyLine = {
  text: string;
  anchor?: Omit<CompileAnchor, "line">;
  /** A line that only starts a statement epoch; dropped when the entry reads no memo. */
  epoch?: boolean;
  /** `probeLookups` again, for a run that waited; dropped when the entry never waits. */
  relookup?: boolean;
};
/** A line that starts an epoch inline: `fragment` becomes `plain` when the entry reads no memo. */
export type EpochFragment = { line: BodyLine; fragment: string; plain: string };
/** `fork`: how many frames deep the scope opened (`ForkFrame`); `chains`: the group a chain that starts there joins. */
export type ExecScope = { label: string; opening: BodyLine; repeats: boolean; fork: number; input: ExecInput; chains: ChainGroup };
export type ExecPath = Map<string, ExecScope>;
/** A loop a Break can leave; `label` is set by the first Break that uses it, `chains` is the group the loop itself is in. */
export type LoopFrame = { label?: string; opening: BodyLine; fork: number; chains: ChainGroup };
/**
 * Code that a jump to the code around it cannot leave at once. A chain that waits on its own (`forkOutputIf`, `startChain`)
 * is a function inside the entry's: what leaves it (a wire back to a node around it, a Break, a function Output) is
 * returned to where that code waits for it, and done there. An `output` of a node with several ends by leaving its block,
 * and keeps in `how` what it left for: the outputs after it run first. A function Output leaves that one at once.
 */
export type ForkFrame = { jumps: Map<string, Jump>; returns: boolean; output?: { how: string; declared: BodyLine; block: JumpBlock } };
/** A jump to a scope opened `fork` frames deep, in the group `chains`; `to` is that scope when it is a node's. */
export type Jump = { keyword: "continue" | "break"; label: string; fork: number; chains: ChainGroup; to?: ExecScope };

/**
 * The chains of Sequence outputs that wait while the outputs after them go on (`startChain`), in one place where code
 * follows: an entry, one run of an input event, or one pass of a loop's body. That code waits for all of them.
 */
export type ChainGroup = {
  /** The variable that holds the group at run time, once a chain starts in it. */
  name?: string;
  readonly opening: BodyLine;
  /** Whether a chain may start in it, also later than the code being emitted: some way through a loop's pass waits. */
  readonly mayWait: boolean;
  /** The group of the code around it, which counts these chains too; the outermost has none. */
  readonly around?: ChainGroup;
  /** How many frames deep the group's code is, and the block around it, which a jump out of it leaves to wait for the chains. */
  readonly fork: number;
  readonly pass: JumpBlock;
  /** The nodes passed on the way here, which a chain can lead back to only by leaving the group's code. */
  readonly visited: ExecPath;
  /** How its chains leave the group's code after they waited: a Break, a wire back out of the loop, a function's Return. */
  readonly left: ForkFrame;
  /** The nodes its chains lead back to after they waited, by exec input: each a function that runs on from there. */
  readonly restarts: Map<string, { name: string; input: ExecInput; jumps: string[] }>;
};

/** The empty lines around one run of an input event's chain, where a waiting entry puts the run's own function. */
export type InputRun = { start: BodyLine; end: BodyLine };

/** An exec input a chain arrives at. Control inputs (Gate Open/Close, Do Once Reset) are distinct states of their node. */
export type ExecInput = { key: string; nodeId: string; pinId?: string };
/** A labelled block, opened only when a chain jumps out of it; an empty `label` is given then. */
export type JumpBlock = { name: string; label: string; opening: BodyLine; used: boolean };
/**
 * Code that ends where the chains in it end, so exclusive chains that meet again share what follows: each leaves the
 * `merges` block of the input they meet at, and that input's chain comes after the block, once. `after` holds the inputs
 * by the node whose outputs part the chains (`execMerges`); `end` closes the whole.
 */
export type ExecRegion = {
  readonly merges: Array<JumpBlock & ExecInput>;
  after?: ReadonlyMap<string, readonly ExecInput[]>;
  end?: JumpBlock;
};

/**
 * Follows exec wires into their chains. compile-exec-chain passes its own, so the flow modules that call it never import
 * that module. The last of the chains ends the caller's code: a caller with code after them calls it in `ownRegion`.
 */
export type EmitAlong = (s: CodegenState, edges: ExecTarget[], visited: ExecPath) => void;

/**
 * compileGraph's code generation state. `nextLabel`, `hoisted`, `loopStack`
 * and `pureInProgress` span the whole module; `beginEntry` resets the
 * per-entry fields before each entry point.
 */
export type CodegenState = {
  /** The compiled graph with its wildcard pin types resolved. */
  readonly graph: LogicGraph;
  /** The compiled graph's wires as authored (Reroutes collapsed): exec chains and data reads. */
  readonly index: GraphIndex;
  /**
   * The graph with skipped nodes' data looked through (`withSkippedDataResolved`), and its index,
   * for analyses that count or follow a value's readers. Code generation reads through `index`.
   */
  readonly dataGraph: LogicGraph;
  readonly dataIndex: GraphIndex;
  readonly options: CompileOptions;
  readonly hoisted: HoistChunk[];
  /** Module-scope location constant per node a loop guard names, so a guard allocates nothing. */
  readonly loopLocations: Map<string, string>;
  /** Nodes whose destroyed-access location constant is hoisted. */
  readonly accessLocations: Set<string>;
  /** Deduplicated module-scope frozen constants (`literal -> var name`). */
  readonly constPool: Map<string, string>;
  /** Deduplicated module-scope hoisted pure helper expressions (`expression -> var name`). */
  readonly hoistedPureHelpers: Map<string, string>;
  /** True when the graph runs an ExecuteScript node (disables shared empty Map sentinel). */
  readonly hasExecuteScript: boolean;
  /** `variables.get` node ids reading an array/map (or what `changedByCode` adds) whose value escapes and must be marked shared. */
  readonly sharedContainerReads: ReadonlySet<string>;
  /** The others of those reads: the nodes reading the value only look at it, or hand it on (`keptOutputs`). */
  readonly lookingContainerReads: ReadonlySet<string>;
  /** Pure outputs (`<node id>:<pin id>`) that can be a variable's own vector or Structure, which Code changes in place, where a node keeps it. */
  readonly keptOutputs: ReadonlySet<string>;
  /**
   * Array/map data outputs (`<node id>:<pin id>`, Get Variable excluded) that more than one wire
   * reads: their value is marked shared where it is materialised, so no consumer mutates it in place.
   */
  readonly fannedOutContainers: ReadonlySet<string>;
  readonly body: BodyLine[];
  /** The runs an input event's entry can start in one tick (`emitInputRun`). */
  readonly inputRuns: InputRun[];
  readonly loopStack: LoopFrame[];
  /** The forks open around what is being emitted, innermost last. */
  readonly forks: ForkFrame[];
  /** The group a chain that starts here joins (`startChain`); each entry opens one (`withChains`). */
  chains: ChainGroup | undefined;
  /** The nodes of the entry that wait, as a first emission of it found them: which outputs of a Sequence wait depends on them. */
  readonly waits: Set<string>;
  /** Whether the entry has an output that runs before another of its node. */
  hasOutputsInOrder: boolean;
  /** The code being emitted that ends where its chains end (`ownRegion`). */
  region: ExecRegion;
  /** Whether several wires lead to one exec input of the graph, so its chains may merge. */
  readonly hasExecMerges: boolean;
  nextLabel: number;
  /**
   * Whether the compile skips the node (`isSkippedNode`): disabled, an auto-disabled event, or
   * Development Only in a release export. Exec passes through it (`stripExecSuccessors`) and its
   * data outputs pass an input through (`resolveDataSource`).
   */
  readonly shouldStrip: (node: GraphNode) => boolean;
  readonly instrumentLoops: boolean;
  /** The nodes this compile skips that wait where they run: a loop that waited at one has the loop guard in every build (`mayLoseItsWait`). */
  readonly skippedWaits: ReadonlySet<string>;
  /** True when the current entry emitted at least one inline loop-guard check referencing `__lg`. */
  usesLoopGuard: boolean;
  readonly traceExecution: boolean;
  /**
   * Breakpoint probes run for every instance: `__bp` is the graph's breakpoints, null when it has none.
   * In a graph with breakpoints the values exec nodes read and produce also reach `__bp`, which
   * checks a breakpoint's condition against them.
   */
  readonly checkBreakpoints: boolean;
  /** The event or function entry the exec chain being emitted starts from, for breakpoint hits. */
  entryNodeId: string;
  /** By pure node, the variable its Target is bound to where its value is read (`guardPureExpression`). */
  readonly boundTargets: Map<string, string>;
  readonly exprCache: Map<string, string>;
  /** Unboxed scalar outputs per `<nodeId>:<pinId>`, reset per entry. */
  readonly unboxedCache: Map<string, UnboxedVector | null>;
  /** Pure nodes whose unboxed codegen is running (cycle guard). */
  readonly unboxedInProgress: Set<string>;
  /** Monotonic per-entry counter for subject guard temps (`__s0`, …). */
  nextGuardTemp: number;
  /** Monotonic per-entry counter for unboxed scalar temps (`__u0`, …). */
  nextScalarTemp: number;
  /** Pure nodes whose codegen is running; a re-entry is a pure cycle. */
  readonly pureInProgress: Set<string>;
  pureExpressions: ReturnType<typeof createPureExpressions>;
  /**
   * Pure nodes with two or more wired data outputs. Each output expression
   * reads the node's inputs, so a wired pure input is memoized per executing
   * statement: outputs used by one statement see one evaluation of it.
   */
  readonly sharedInputNodes: ReadonlySet<string>;
  /**
   * Pure data outputs (`<node id>:<pin id>`) that two or more wires read. Each is memoized per
   * executing statement, so its readers see one evaluation of it.
   */
  readonly sharedOutputs: ReadonlySet<string>;
  /**
   * Statement-scoped memos: each holds the value computed during the current
   * `__stmt` epoch. Every emitted exec node, each While Loop condition check
   * and each For Loop bound check after the first starts a new epoch.
   * Declared per entry point, and only when the entry reads them
   * (`entryDeclarations`).
   */
  memoDecls: string[];
  readonly memoByKey: Map<string, string>;
  readonly memoUnboxedByKey: Map<string, UnboxedVector>;
  useEpoch: boolean;
  /** Loop headers that start an epoch inline, for `entryDeclarations` to undo. */
  readonly epochFragments: EpochFragment[];
  /**
   * Impure output slots are declared once at the top of the entry point so a
   * node emitted under several exec branches neither redeclares them nor
   * traps its results inside a block scope.
   */
  readonly outputDecls: Map<string, string>;
  isAsync: boolean;
  /**
   * Trust-gated nodes (`NodeDefinition.trustGate`) that code generation reached, by node id: exactly
   * the gated code this module carries (`CompileResult.trustGatedNodes`).
   */
  readonly trustGatedNodes: Map<string, TrustGatedNode>;
};

/**
 * Collapses Reroutes and resolves wildcard pin types first, so no generator sees the authored
 * graph: a wire through Reroutes compiles as a direct wire.
 */
export function createCodegenState(
  graph: LogicGraph,
  options: CompileOptions,
): CodegenState {
  // An auto-disabled event is one with no wire as authored: a wire to a Reroute counts, even one
  // that collapsing the Reroutes removes.
  const wired = wiredNodeIds(graph.edges);
  const strip = options.stripDevelopmentOnly === true;
  const shouldStrip = (node: GraphNode) => isSkippedNode(node, wired.has(node.id), strip);
  graph = withResolvedPinTypes(collapseReroutes(graph));
  const index = indexGraph(graph);
  const dataGraph = withSkippedDataResolved(graph, index, shouldStrip);
  const dataIndex = dataGraph === graph ? index : indexGraph(dataGraph);
  const hasExecuteScript = graph.nodes.some((node) => node.typeId === "debug.executeScript" && !shouldStrip(node));
  const { sharedContainerReads, lookingContainerReads, keptOutputs, fannedOutContainers } = analyzeContainerOwnership(dataGraph, dataIndex, options);
  const hoisted: HoistChunk[] = [];
  const hoistedPureHelpers = new Map<string, string>();
  const hoistPureHelper = (namePrefix: string, source: string): string => {
    const existing = hoistedPureHelpers.get(source);
    if (existing) return existing;
    const name = `${namePrefix}_${identifierSafe(graph.id)}_${hoistedPureHelpers.size}`;
    hoistedPureHelpers.set(source, name);
    hoisted.push({ nodeId: "", source: source.replaceAll("__NAME__", name) });
    return name;
  };
  return {
    graph,
    index,
    dataGraph,
    dataIndex,
    options,
    hoisted,
    loopLocations: new Map(),
    accessLocations: new Set(),
    constPool: new Map(),
    hoistedPureHelpers,
    hasExecuteScript,
    sharedContainerReads,
    lookingContainerReads,
    keptOutputs,
    fannedOutContainers,
    body: [],
    inputRuns: [],
    loopStack: [],
    forks: [],
    chains: undefined,
    waits: new Set<string>(),
    hasOutputsInOrder: false,
    region: { merges: [] },
    hasExecMerges: sharesExecInput(graph, index),
    nextLabel: 0,
    shouldStrip,
    instrumentLoops: options.instrumentInfiniteLoops === true,
    skippedWaits: new Set(graph.nodes.filter((node) => shouldStrip(node) &&
      waitsWhenRun(node, options.registry, options.isLatentFunction ?? (() => false), options.isLatentInterfaceCall ?? (() => false))).map((node) => node.id)),
    usesLoopGuard: false,
    traceExecution:
      options.instrumentExecutionTrace === true && options.stripDevelopmentOnly !== true,
    checkBreakpoints:
      options.instrumentExecutionTrace === true && options.stripDevelopmentOnly !== true,
    entryNodeId: "",
    boundTargets: new Map<string, string>(),
    exprCache: new Map<string, string>(),
    unboxedCache: new Map<string, UnboxedVector | null>(),
    unboxedInProgress: new Set<string>(),
    nextGuardTemp: 0,
    nextScalarTemp: 0,
    pureInProgress: new Set<string>(),
    pureExpressions: createPureExpressions(dataGraph, options.registry, hoistPureHelper),
    sharedInputNodes: new Set(
      graph.nodes
        .filter((node) => {
          if (!isPureNode(options.registry.get(node.typeId), node)) return false;
          const wired = new Set(
            dataIndex.outgoing(node.id)
              .filter((edge) => findPin(node, edge.sourcePinId)?.kind === "data")
              .map((edge) => edge.sourcePinId),
          );
          return wired.size >= 2;
        })
        .map((node) => node.id),
    ),
    sharedOutputs: sharedPureOutputs(dataGraph, dataIndex, options),
    memoDecls: [],
    memoByKey: new Map<string, string>(),
    memoUnboxedByKey: new Map<string, UnboxedVector>(),
    useEpoch: false,
    epochFragments: [],
    outputDecls: new Map<string, string>(),
    isAsync: false,
    trustGatedNodes: new Map<string, TrustGatedNode>(),
  };
}

function sharesExecInput(graph: LogicGraph, index: GraphIndex): boolean {
  const reached = new Set<string>();
  return graph.edges.some((edge) => {
    const node = index.node(edge.targetNodeId);
    if (!node || findPin(node, edge.targetPinId)?.kind !== "exec") return false;
    const key = `${edge.targetNodeId}\0${edge.targetPinId}`;
    return reached.has(key) || !reached.add(key);
  });
}

/** Nodes that only inspect (or clone) a container pin without retaining an alias to it. */
const NON_ESCAPING_CONTAINER_CONSUMERS: Readonly<Record<string, ReadonlySet<string>>> = {
  "array.length": new Set(["array"]),
  "array.isEmpty": new Set(["array"]),
  "array.lastIndex": new Set(["array"]),
  "array.get": new Set(["array"]),
  "array.isValidIndex": new Set(["array"]),
  "array.contains": new Set(["array"]),
  "array.find": new Set(["array"]),
  "array.first": new Set(["array"]),
  "array.last": new Set(["array"]),
  "array.slice": new Set(["array"]),
  "map.size": new Set(["map"]),
  "map.isEmpty": new Set(["map"]),
  "map.has": new Set(["map"]),
  "map.get": new Set(["map"]),
  "map.keys": new Set(["map"]),
  "map.values": new Set(["map"]),
  "map.break": new Set(["map"]),
  "flow.forEach": new Set(["array"]),
  "flow.forEachMap": new Set(["map"]),
};

/** Pure nodes whose output is always a freshly allocated array or Map with no external aliases. */
const FRESH_CONTAINER_PRODUCERS: ReadonlySet<string> = new Set([
  "array.make",
  "array.slice",
  "map.make",
  "map.keys",
  "map.values",
  "actor.getAllOfClass",
  "string.split",
]);

/**
 * Exec nodes that run no script code before they return, so all they can change is the variable they name. A loop body
 * with any other node (a call, a spawn whose Begin Play runs, a dispatcher) iterates a copy of its container: a node
 * missing here costs that copy, while one listed wrongly would let the loop skip or repeat items. Set Variable is one
 * only for a variable a Class declares (`isLoopBodyReadOnlyFor`).
 */
export const ENGINE_ONLY_LOOP_BODY_NODES: ReadonlySet<string> = new Set([
  "flow.branch", "flow.sequence", "flow.break", "flow.flipFlop", "flow.doOnce", "flow.doN", "flow.gate",
  "flow.switchInt", "flow.switchString", "flow.forLoop", "flow.whileLoop", "flow.forEach", "flow.forEachMap",
  "flow.function.output", "enum.switch", "enum.forEach", "tags.switch",
  "variables.set", "variables.setByRef", "variables.getValidated", "struct.setMembers",
  "array.addUnique", "array.append", "array.appendArray", "array.clear", "array.insert", "array.removeIndex",
  "array.removeItem", "array.resize", "array.reverse", "array.set", "array.sort", "array.swap",
  "map.clear", "map.remove", "map.set",
  "debug.log", "debug.print", "debug.printString",
  "transform.set", "transform.setLocation", "transform.setRotation", "transform.setScale",
  "transform.addLocalOffset", "transform.addLocalRotation", "transform.addWorldOffset", "transform.addWorldRotation",
  "physics.addForce", "physics.addImpulse", "physics.addTorque",
  "audio.playAttached", "audio.play2D", "audio.playAtLocation", "light.setColor", "light.setEnabled", "light.setIntensity",
  "sprite.setFlip", "sprite.setTint", "tilemap.setTile", "tilemap.clearTile",
]);

/**
 * Conservatively proves that `loopNode`'s body (`loopBodyPin`) cannot mutate
 * the container fed into `containerPinId`, so `For Each` / `For Each Map` can
 * iterate directly without cloning a snapshot. Falls back to `false` whenever
 * aliasing, external callbacks (including a Pure Call any body node reads),
 * latent suspension, or `ExecuteScript` is possible.
 */
export function isLoopBodyReadOnlyFor(
  s: CodegenState,
  loopNode: GraphNode,
  loopBodyPin: string,
  containerPinId: string,
): boolean {
  if (s.hasExecuteScript) return false;
  // Data through `dataIndex`: the container's real source, past any skipped node it passes through.
  const inEdge = s.dataIndex.incoming(loopNode.id, containerPinId);
  if (!inEdge) return false;
  const srcNode = s.dataIndex.node(inEdge.sourceNodeId);
  if (!srcNode) return false;

  let varKey: string | undefined;
  let selfKey: string | undefined;
  if (srcNode.typeId === "variables.get") {
    varKey = variableIdentityKey(srcNode);
    if (!varKey) return false;
    if (varKey.startsWith("self:")) selfKey = varKey.slice(5);
  } else if (FRESH_CONTAINER_PRODUCERS.has(srcNode.typeId)) {
    const consumers = s.dataIndex.outgoing(srcNode.id).filter((edge) => edge.sourcePinId === inEdge.sourcePinId);
    if (consumers.length !== 1) return false;
  } else {
    return false;
  }

  const visited = new Set<string>();
  // Data dependencies already walked: a Pure Call among them can run a function that writes the container.
  const dataVisited = new Set<string>();
  const queue: ExecTarget[] = [...execSuccessorEdges(s.index, loopNode.id, loopBodyPin)];
  while (queue.length > 0) {
    const target = queue.pop()!;
    if (target.targetNodeId === loopNode.id) continue;
    const visitKey = `${target.targetNodeId}:${target.targetPinId}`;
    if (visited.has(visitKey)) continue;
    visited.add(visitKey);

    const node = s.index.node(target.targetNodeId);
    if (!node) continue;
    if (s.shouldStrip(node)) {
      queue.push(...stripExecSuccessors(s.index, node));
      continue;
    }
    const def = s.options.registry.get(node.typeId);
    if (!def || def.latent === true) return false;
    if (!ENGINE_ONLY_LOOP_BODY_NODES.has(node.typeId)) return false;
    // A container mutator (Append Array Item, Set Map Value…) changes the variable wired to it in place.
    if (writesWiredReference(s.index, node, s.options)) return false;
    if (someDataDependency(s.dataIndex, dataInputSources(s.dataIndex, node), runsScriptCode, dataVisited)) return false;

    if (node.typeId === "variables.set") {
      // An engine property can run an event as it is written (On Text Changed, a control's On Value Changed).
      if (node.properties.propertyKey) return false;
      const setVarKey = variableIdentityKey(node);
      if (varKey !== undefined && setVarKey === varKey) return false;
      // A non-implicitSelf `variables.set` could target `ctx.self` at runtime.
      if (
        selfKey !== undefined &&
        node.properties.implicitSelf !== true &&
        storedVariableKey(node.properties) === selfKey
      ) {
        return false;
      }
    }

    queue.push(...execSuccessorEdges(s.index, node.id));
  }
  return true;
}

function variableIdentityKey(node: GraphNode): string | undefined {
  if (node.typeId !== "variables.get" && node.typeId !== "variables.set") return undefined;
  if (typeof node.properties.componentId === "string" && node.properties.componentId.length > 0) return undefined;
  const key = storedVariableKey(node.properties);
  if (key === undefined) return `local:${String(node.properties.variableName ?? "").trim() || "Value"}`;
  return node.properties.implicitSelf === true ? `self:${key}` : undefined;
}

/** A data dependency that can run script code when it is read: a Pure Call, of a parent's function too, or Execute Script. */
function runsScriptCode(dep: GraphNode): boolean {
  return dep.typeId === "debug.executeScript" || dep.typeId === "functions.call" || dep.typeId === "functions.callParent";
}

/** Source node ids wired into `node`'s data input pins, except `skipPinId`. */
function dataInputSources(index: GraphIndex, node: GraphNode, skipPinId?: string): string[] {
  const sources: string[] = [];
  for (const pin of node.pins) {
    if (pin.direction !== "in" || pin.kind !== "data" || pin.id === skipPinId) continue;
    const edge = index.incoming(node.id, pin.id);
    if (edge) sources.push(edge.sourceNodeId);
  }
  return sources;
}

/**
 * True when `matches` holds for a node among `roots` and their transitive data inputs. Nodes in
 * `visited` were already walked without a match and are skipped.
 */
function someDataDependency(
  index: GraphIndex,
  roots: readonly string[],
  matches: (dep: GraphNode) => boolean,
  visited = new Set<string>(),
): boolean {
  const stack = [...roots];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const dep = index.node(id);
    if (!dep) continue;
    if (matches(dep)) return true;
    stack.push(...dataInputSources(index, dep));
  }
  return false;
}

/**
 * A catalog input that takes a variable rather than a value (`reference: "required"`): a node that changes
 * the variable wired to it, such as Append Array Item's Target Array or Set By-Ref Var's Target.
 */
function isReferenceInput(node: GraphNode, pinId: string, options: CompileOptions): boolean {
  const pin = node.pins.find((entry) => entry.id === pinId && entry.direction === "in");
  if (pin?.reference === "required") return true;
  return options.registry.get(node.typeId)?.pins(node.properties)
    .some((entry) => entry.id === pinId && entry.direction === "in" && entry.reference === "required") === true;
}

/** True when a wire feeds one of `node`'s reference inputs, so running it can change that variable. */
function writesWiredReference(index: GraphIndex, node: GraphNode, options: CompileOptions): boolean {
  return node.pins.some((pin) => pin.direction === "in" && pin.kind === "data" &&
    index.incoming(node.id, pin.id) !== undefined && isReferenceInput(node, pin.id, options));
}

/**
 * `variables.get` reads of containers whose references escape to non-observer nodes, and other
 * container outputs that several wires read. A wire into a reference input passes the variable,
 * not its value, so it gives the container no second owner. In a project with Code classes
 * (`CompileOptions.changedByCode`), a vector or Structure of a variable, on its own or in a container,
 * is shared too where a node keeps it: as it is read, or as the pure node that hands it on gives it
 * (`keptOutputs`), so reading one item of an array copies that item.
 */
function analyzeContainerOwnership(
  graph: LogicGraph,
  index: GraphIndex,
  options: CompileOptions,
): { sharedContainerReads: Set<string>; lookingContainerReads: Set<string>; keptOutputs: Set<string>; fannedOutContainers: Set<string> } {
  const outputType = (edge: GraphEdge) => {
    const source = index.node(edge.sourceNodeId);
    return source && findPin(source, edge.sourcePinId)?.type;
  };
  const changedByCode = (node: GraphNode) => options.changedByCode === true && node.typeId === "variables.get" &&
    node.properties.scope !== "local" && holdsRecord(findPin(node, "value")?.type ?? { kind: "exec" });
  /** An exec node can store what is wired into it, and a script can that a pure node runs. */
  const keeps = (node: GraphNode | undefined) => !node || !isPureNode(options.registry.get(node.typeId), node) || runsScriptCode(node);
  const handing = new Map<string, boolean>();
  /** Whether a pure node can hand on a variable's own vector (Select, Get Array Item); one that works on components (`codegenUnboxed`) makes a new one. */
  const handsOn = (node: GraphNode): boolean => {
    const known = handing.get(node.id);
    if (known !== undefined) return known;
    handing.set(node.id, false);
    const hands = changedByCode(node) || (!keeps(node) && !options.registry.get(node.typeId)?.codegenUnboxed && node.pins.some((pin) => {
      const edge = pin.direction === "in" && pin.kind === "data" ? index.incoming(node.id, pin.id) : undefined;
      const source = edge && index.node(edge.sourceNodeId);
      return !!edge && !!source && isCopiedByValue(outputType(edge)) && handsOn(source);
    }));
    handing.set(node.id, hands);
    return hands;
  };
  const keptOutputs = new Set<string>();
  for (const edge of options.changedByCode ? graph.edges : []) {
    const source = index.node(edge.sourceNodeId);
    if (source && source.typeId !== "variables.get" && keeps(index.node(edge.targetNodeId)) && isCopiedByValue(outputType(edge)) && handsOn(source)) {
      keptOutputs.add(`${source.id}:${edge.sourcePinId}`);
    }
  }

  const sharedContainerReads = new Set<string>(), lookingContainerReads = new Set<string>();
  for (const node of graph.nodes) {
    if (node.typeId !== "variables.get") continue;
    const outPin = findPin(node, "value");
    if (!outPin) continue;
    const byCode = changedByCode(node);
    if (!byCode && !isContainerType(outPin.type)) continue;
    const outs = index.outgoing(node.id).filter((edge) => edge.sourcePinId === "value");
    const escapes = outs.some((edge) => {
      const target = index.node(edge.targetNodeId);
      if (!target) return true;
      if (isReferenceInput(target, edge.targetPinId, options)) return false;
      if (byCode) return keeps(target);
      const safePins = NON_ESCAPING_CONTAINER_CONSUMERS[target.typeId];
      return !safePins || !safePins.has(edge.targetPinId);
    });
    (escapes ? sharedContainerReads : lookingContainerReads).add(node.id);
  }

  // One container value read by several consumers has several owners; Get Variable reads are handled above.
  const fannedOutContainers = new Set<string>();
  for (const node of graph.nodes) {
    if (node.typeId === "variables.get") continue;
    for (const pin of node.pins) {
      if (pin.direction !== "out" || pin.kind !== "data" || !isContainerType(pin.type)) continue;
      const readers = index.outgoing(node.id).filter((edge) => edge.sourcePinId === pin.id).length;
      if (readers > 1) fannedOutContainers.add(`${node.id}:${pin.id}`);
    }
  }

  return { sharedContainerReads, lookingContainerReads, keptOutputs, fannedOutContainers };
}

function isContainerType(type: GraphNode["pins"][number]["type"]): boolean {
  return type.kind === "array" || type.kind === "map";
}

function hoistCowHelpers(s: CodegenState): void {
  if (!s.hoisted.some((chunk) => chunk.source === COW_HELPERS)) s.hoisted.push({ nodeId: "", source: COW_HELPERS });
}

/**
 * `expression` marked shared for copy-on-write mutators (`__cowShare`), hoisting the COW helpers:
 * the value reaches more than one owner, so none may mutate it in place.
 */
export function cowShared(s: CodegenState, expression: string): string {
  hoistCowHelpers(s);
  return `__cowShare(${expression})`;
}

/** A copy of `expression`, a value of `type` that may be a variable's own, which Code changes in place (`keptOutputs`). */
export function cowCopied(s: CodegenState, type: PinType, expression: string): string {
  hoistCowHelpers(s);
  return copyExpression(type, expression);
}

function sharedPureOutputs(graph: LogicGraph, index: GraphIndex, options: CompileOptions): Set<string> {
  const shared = new Set<string>();
  for (const node of graph.nodes) {
    if (!isPureNode(options.registry.get(node.typeId), node)) continue;
    const readers = new Map<string, number>();
    for (const edge of index.outgoing(node.id)) {
      const pin = findPin(node, edge.sourcePinId);
      if (pin?.kind !== "data") continue;
      // A variable's own output stays a live read: a node of the same statement can write it
      // through a reference (a Seeded Random draw moves its Seed on), and a later reader of the
      // statement must see that.
      if (pin.reference === "writable" || pin.byReference === true) continue;
      const count = (readers.get(edge.sourcePinId) ?? 0) + 1;
      readers.set(edge.sourcePinId, count);
      if (count === 2) shared.add(`${node.id}:${edge.sourcePinId}`);
    }
  }
  return shared;
}

/** Emits chains that the caller's code goes on after, such as a loop's body: none of them jumps to a merge around it. */
export function ownRegion(s: CodegenState, emit: () => void): void {
  const around = s.region;
  s.region = { merges: [] };
  emit();
  s.region = around;
}

/** A block that jumps can leave, whose first line is emitted now (`text` while none does). */
export function jumpBlock(s: CodegenState, name: string, text = ""): JumpBlock {
  return { name, label: "", opening: emitBody(s, text), used: false };
}

/** Leaves `block`, which opens it when this is its first jump. */
export function leaveBlock(s: CodegenState, block: JumpBlock): void {
  block.used = true;
  block.label ||= `__${block.name}_${s.nextLabel++}`;
  block.opening.text = `  ${block.label}: {`;
  emitBody(s, `  break ${block.label};`);
}

/** The outermost group's variable: what ends a waiting entry hands it the entry's held locals (`assembleModule`). */
export const ENTRY_CHAINS = "__chains";

/** The variable of `group`, which it and the groups around it have from now on. */
export function nameGroup(s: CodegenState, group: ChainGroup): string {
  if (group.name) return group.name;
  if (group.around) nameGroup(s, group.around);
  else s.outputDecls.set(ENTRY_CHAINS, `  var ${ENTRY_CHAINS};`);
  return group.name = group.around ? `${ENTRY_CHAINS}_${s.nextLabel++}` : ENTRY_CHAINS;
}

/** The innermost group that a jump from here leaves and that chains start in, if it is left from the group's own code. */
function groupLeft(s: CodegenState, jump: Jump): ChainGroup | undefined {
  for (let group = s.chains; group && group !== jump.chains && group.fork === s.forks.length; group = group.around) {
    if (group.name || group.mayWait) return group;
  }
  return undefined;
}

/**
 * `continue label;` or `break label;`. What lies between here and there is left first: the chains of each pass around here
 * are waited for, the innermost pass first, a chain's function returns the jump, and an output keeps it until the outputs
 * after it have run.
 */
export function emitJump(s: CodegenState, jump: Jump, anchor: Parameters<typeof emitBody>[2]): void {
  const text = `${jump.keyword} ${jump.label}`, literal = JSON.stringify(text), depth = s.forks.length, group = groupLeft(s, jump);
  if (group) {
    group.left.jumps.set(text, jump);
    emitBody(s, `  ${nameGroup(s, group)}.leave(${literal});`, anchor);
    leaveBlock(s, group.pass);
    return;
  }
  if (jump.fork === depth) {
    emitBody(s, `  ${text};`, anchor);
    return;
  }
  const { jumps, output } = s.forks.at(-1)!;
  jumps.set(text, jump);
  if (!output) {
    emitBody(s, `  return ${literal};`, anchor);
    return;
  }
  if (!output.how) {
    output.how = `__how_${s.nextLabel++}`;
    output.declared.text = `  let ${output.how};`;
  }
  // The first output that leaves decides where to.
  emitBody(s, `  ${output.how} ??= ${literal};`, anchor);
  leaveBlock(s, output.block);
}

/** The function around the code being emitted, when that is not the entry's own. */
function functionFrame(s: CodegenState): ForkFrame | undefined {
  for (let index = s.forks.length - 1; index >= 0; index--) if (!s.forks[index]!.output) return s.forks[index];
  return undefined;
}

/** Whether chains that run at once can each be in the code being emitted. */
export const inChain = (s: CodegenState): boolean => functionFrame(s) !== undefined;

/** Ends the function with this object of outputs, from inside a fork too. */
export function emitReturnValue(s: CodegenState, expression: string, anchor: Parameters<typeof emitBody>[2]): void {
  const frame = functionFrame(s);
  if (frame) frame.returns = true;
  emitBody(s, frame ? `  return { value: ${expression} };` : `  return ${expression};`, anchor);
}

/** Does here what a fork of `frame` left for, when it did not just end: a jump by name, or a function's outputs. */
export function emitLeaving(s: CodegenState, left: string, frame: ForkFrame, anchor: Parameters<typeof emitBody>[2]): void {
  for (const [text, jump] of frame.jumps) {
    emitBody(s, `  if (${left} === ${JSON.stringify(text)}) {`, anchor);
    emitJump(s, jump, anchor);
    emitBody(s, "  }", anchor);
  }
  if (!frame.returns) return;
  emitBody(s, `  if (typeof ${left} === "object") {`, anchor);
  emitReturnValue(s, `${left}.value`, anchor);
  emitBody(s, "  }", anchor);
}

/** Resets the per-entry fields before an entry point is emitted. */
export function beginEntry(s: CodegenState): void {
  s.body.length = 0;
  s.inputRuns.length = 0;
  s.forks.length = 0;
  s.chains = undefined;
  s.region = { merges: [] };
  s.outputDecls.clear();
  s.boundTargets.clear();
  s.exprCache.clear();
  s.unboxedCache.clear();
  s.unboxedInProgress.clear();
  s.nextGuardTemp = 0;
  s.nextScalarTemp = 0;
  const hoistPureHelper = (namePrefix: string, source: string): string => {
    const existing = s.hoistedPureHelpers.get(source);
    if (existing) return existing;
    const name = `${namePrefix}_${identifierSafe(s.graph.id)}_${s.hoistedPureHelpers.size}`;
    s.hoistedPureHelpers.set(source, name);
    s.hoisted.push({ nodeId: "", source: source.replaceAll("__NAME__", name) });
    return name;
  };
  s.pureExpressions = createPureExpressions(s.dataGraph, s.options.registry, hoistPureHelper);
  s.memoDecls = [];
  s.memoByKey.clear();
  s.memoUnboxedByKey.clear();
  s.epochFragments.length = 0;
  s.isAsync = false;
  s.usesLoopGuard = false;
}

/**
 * Makes a value unchangeable all the way down: every object and array in it is frozen, and a Map, which cannot be, refuses
 * its changes. Nodes copy a container before they change it and Code gets a copy, so only a script's own code meets this.
 */
const FIXED_HELPER =
  'var __fixed=(v)=>{if(v===null||typeof v!=="object"||Object.isFrozen(v))return v;' +
  'if(v instanceof Map){const no=()=>{throw new TypeError("This Map is a default value, which every use of it shares. Change a copy: new Map(map).");};' +
  'for(const e of v)e.forEach((x)=>__fixed(x));for(const k of ["set","delete","clear"])Object.defineProperty(v,k,{value:no});}' +
  'else for(const x of Object.values(v))__fixed(x);return Object.freeze(v);};';

/** Whether a literal holds an object, array or Map inside another, so freezing the outer one is not enough. */
const NESTED_LITERAL = /^.[^]*[[{(]/;

/**
 * A value the module makes once, whose uses share it and nobody can change, so entry points allocate nothing per call:
 * the hoisted `var` that holds it.
 */
export function poolFrozenConstant(s: CodegenState, literal: string): string {
  const existing = s.constPool.get(literal);
  if (existing) return existing;
  const name = `__c_${identifierSafe(s.graph.id)}_${s.constPool.size}`;
  s.constPool.set(literal, name);
  const nested = NESTED_LITERAL.test(literal);
  if (nested && !s.hoisted.some((chunk) => chunk.source === FIXED_HELPER)) s.hoisted.push({ nodeId: "", source: FIXED_HELPER });
  s.hoisted.push({ nodeId: "", source: `var ${name} = ${nested ? "__fixed" : "Object.freeze"}(${literal});` });
  return name;
}

/**
 * The value a missing `type` reads as (`CodegenContext.defaultLiteral`). A Structure's is a call of a module function that
 * makes it, so its fields are in the module once.
 */
export function typeDefault(s: CodegenState, type: PinType): string {
  const literal = typeDefaultLiteral(type, s.options.typeSchemas);
  if (type.kind !== "structRef" || type.guid === "engine:TagContainer" || literal === "{}") return literal;
  const name = `__structDefault_${identifierSafe(type.guid)}`;
  const source = `var ${name} = () => (${literal});`;
  if (!s.hoisted.some((chunk) => chunk.source === source)) s.hoisted.push({ nodeId: "", source });
  return `${name}()`;
}

/** `typeDefault` as a value the module makes once, for an unwired input or an output slot; a graph with Execute Script gets a new one each time, which its bodies may change. */
export function pooledTypeDefault(s: CodegenState, type: PinType): string {
  if (type.kind === "enumRef") return typeDefault(s, type);
  if (type.kind === "structRef" && type.guid !== "engine:TagContainer") {
    if (s.hasExecuteScript) return typeDefault(s, type);
    return poolFrozenConstant(s, typeDefaultLiteral(type, s.options.typeSchemas));
  }
  return pooledDefaultValueLiteral(type, (literal) => poolFrozenConstant(s, literal), !s.hasExecuteScript);
}

/** Allocates a per-entry scalar temporary name (`__u0`, …), declared only when referenced. */
export function allocScalarTemp(s: CodegenState): string {
  return `__u${s.nextScalarTemp++}`;
}

/** Allocates a per-entry pure-guard temporary name (`__s0`, …), declared only when referenced. */
export function allocGuardTemp(s: CodegenState): string {
  return `__s${s.nextGuardTemp++}`;
}

export function emitBody(
  s: CodegenState,
  text: string,
  anchor?: Omit<CompileAnchor, "line">,
): BodyLine {
  const line = { text, anchor };
  s.body.push(line);
  return line;
}

/**
 * Emit a `/* … *\/` comment line. Node ids and types are asset text, so the comment goes through
 * `generatedCommentText`: nothing in it can end the comment and become code.
 */
export function emitComment(
  s: CodegenState,
  text: string,
  anchor?: Omit<CompileAnchor, "line">,
): BodyLine {
  return emitBody(s, `  /* ${generatedCommentText(text)} */`, anchor);
}

/**
 * Execution-trace probes run only for the observed instance: `__dbg` is its
 * recorder, null for every other instance, so an unobserved probe is one
 * null check. Probe text never allocates and never changes evaluation order.
 */
export function traceProbe(call: string): string {
  return `  if (__dbg !== null) ${call};`;
}

/**
 * What an entry's probes report to: the recorder of the object it runs on and the graph's breakpoints, each null for
 * none. They are looked up as a run starts. One that waits looks them up again at each node, since the editor can follow
 * another object or change a breakpoint meanwhile.
 */
export function probeLookups(s: CodegenState): { name: string; value: string }[] {
  const graph = `graph(${JSON.stringify(s.options.assetGuid)}, ${JSON.stringify(s.graph.id)})`;
  return [
    ...(s.traceExecution ? [{ name: "__dbg", value: `ctx.debugTrace === null ? null : ctx.debugTrace.${graph}` }] : []),
    ...(s.checkBreakpoints ? [{ name: "__bp", value: `ctx.breakpoints === null ? null : ctx.breakpoints.${graph}` }] : []),
  ];
}

/**
 * The module-scope constant naming where `node` touches its subject and how (`subjectAccessOf`), passed by a
 * destroyed-object report so the report allocates nothing on the path that never fails.
 */
export function accessLocation(s: CodegenState, node: GraphNode): string {
  const name = `__access_${identifierSafe(s.graph.id)}_${identifierSafe(node.id)}`;
  if (!s.accessLocations.has(node.id)) {
    s.accessLocations.add(node.id);
    s.hoisted.push({ nodeId: node.id, source: `var ${name} = Object.freeze(${JSON.stringify({
      assetGuid: s.options.assetGuid, graphId: s.graph.id, nodeId: node.id, ...subjectAccessOf(node, s.options.registry),
    })});` });
  }
  return name;
}

/**
 * The module-scope location a reference input passes when the object holding its variable was destroyed: the node,
 * setting the variable `member` (`Tried to set "<member>" on a destroyed …`).
 */
export function referenceAccessLocation(s: CodegenState, node: GraphNode, pinId: string, member: string): string {
  const name = `__access_${identifierSafe(s.graph.id)}_${identifierSafe(node.id)}_${identifierSafe(pinId)}`;
  const key = `${node.id}\u0000${pinId}`;
  if (!s.accessLocations.has(key)) {
    s.accessLocations.add(key);
    s.hoisted.push({ nodeId: node.id, source: `var ${name} = Object.freeze(${JSON.stringify({
      assetGuid: s.options.assetGuid, graphId: s.graph.id, nodeId: node.id, kind: "set", member,
    })});` });
  }
  return name;
}

/** `id` as identifier text, one-to-one: every character outside [A-Za-z0-9] becomes `$<hex>$`. */
function identifierSafe(id: string): string {
  return id.replace(/[^A-Za-z0-9]/g, (char) => `$${char.charCodeAt(0).toString(16)}$`);
}

export function loopCheck(s: CodegenState, nodeId: string, inlineLocal = true): string {
  let name = s.loopLocations.get(nodeId);
  if (name === undefined) {
    // Unique per graph and node: one module joins the graphs of an asset. `var` lets the same graph's
    // identical declaration repeat.
    name = `__loop_${identifierSafe(s.graph.id)}_${identifierSafe(nodeId)}`;
    s.loopLocations.set(nodeId, name);
    s.hoisted.push({ nodeId, source: `var ${name} = Object.freeze(${JSON.stringify({
      assetGuid: s.options.assetGuid, graphId: s.graph.id, nodeId,
    })});` });
  }
  if (inlineLocal) {
    s.usesLoopGuard = true;
    return `if (__lg === undefined || ++__lg.n > __lg.max) ctx.checkInfiniteLoop(${name});`;
  }
  // An expression, not a statement: `instrumentJsLoops` writes it into `if (<check>, false); else` before a loop
  // body without braces, where a statement would not parse and the whole module would fail to load.
  return `(ctx.loopGuard === undefined || ++ctx.loopGuard.n > ctx.loopGuard.max) && ctx.checkInfiniteLoop(${name})`;
}

/** Starts a statement epoch on a line of its own. */
export function emitEpoch(s: CodegenState): void {
  if (s.useEpoch) emitBody(s, "  __stmt++;").epoch = true;
}

/**
 * `expression` behind an epoch start, for a loop header that checks it once per iteration. The
 * caller passes the line it put the result on to `trackEpochFragment`.
 */
export function epochFragment(s: CodegenState, fragment: string, plain: string): string {
  return s.useEpoch ? fragment : plain;
}

export function trackEpochFragment(s: CodegenState, line: BodyLine, fragment: string, plain: string): void {
  if (s.useEpoch) s.epochFragments.push({ line, fragment, plain });
}

/** Names of memo slots, pure-expression helpers and entry-local temps referenced by `text`. */
const DECLARED_CLOSURE = /(?<![\w$])(__memo_\d+|_pure_\d+)(?:_at|_v|_x|_y|_z|_w|_pitch|_yaw|_roll)?(?![\w$])/g;
const ENTRY_TEMP = /(?<![\w$])(__s\d+|__u\d+)(?![\w$])/g;

/**
 * The memo, pure-expression and temporary declarations an entry point needs: those its statements
 * reference, and those referenced transitively. Every pure node of the graph is compiled for every
 * entry point, so without this an entry would declare slots for chains it never runs. An entry
 * that reads no memo also loses its epoch counter.
 */
export function entryDeclarations(s: CodegenState): string[] {
  const pure = s.pureExpressions.declarations;
  const declarationOf = (name: string): string | undefined => {
    const index = Number(name.slice(name.lastIndexOf("_") + 1));
    return name.startsWith("__memo_") ? s.memoDecls[index] : pure[index];
  };
  const used = new Set<string>();
  const usedTemps = new Set<string>();
  const pending: string[] = [...s.body.map((line) => line.text), ...s.outputDecls.values()];
  while (pending.length > 0) {
    const text = pending.pop()!;
    for (const match of text.matchAll(ENTRY_TEMP)) {
      usedTemps.add(match[1]!);
    }
    for (const match of text.matchAll(DECLARED_CLOSURE)) {
      const name = match[1]!;
      if (used.has(name)) continue;
      used.add(name);
      const declaration = declarationOf(name);
      if (declaration !== undefined) pending.push(declaration);
    }
  }
  const memos = s.memoDecls.filter((_, index) => used.has(`__memo_${index}`));
  if (memos.length === 0) {
    for (const line of s.body) if (line.epoch) line.text = "";
    for (const { line, fragment, plain } of s.epochFragments) {
      line.text = line.text.replace(fragment, () => plain);
    }
  }
  const tempNames = [...usedTemps].sort();
  return [
    ...(tempNames.length > 0 ? [`  let ${tempNames.join(", ")};`] : []),
    ...pure.filter((_, index) => used.has(`_pure_${index}`)),
    ...(memos.length > 0 ? ["  let __stmt = 0;", ...memos] : []),
  ];
}

/** Max inline memo expression length before falling back to a bounded helper function. */
const INLINE_MEMO_LIMIT = 320;
/**
 * The same for a vector's components. A helper is a closure made at each run of the entry, so what a graph runs every
 * tick (a guarded Get Actor Location and the math on it) stays inline; only a long chain of shared vectors needs one.
 */
const INLINE_VECTOR_MEMO_LIMIT = 1500;

export function memoExpression(s: CodegenState, key: string, expression: string): string {
  const cached = s.memoByKey.get(key);
  if (cached) return cached;
  const name = `__memo_${s.memoDecls.length}`;
  if (expression.length <= INLINE_MEMO_LIMIT) {
    s.memoDecls.push(`  let ${name}_at = -1, ${name}_v;`);
    const inline = `(${name}_at === __stmt ? ${name}_v : (${name}_v = (${expression}), ${name}_at = __stmt, ${name}_v))`;
    s.memoByKey.set(key, inline);
    return inline;
  }
  s.memoDecls.push(
    `  let ${name}_at = -1, ${name}_v; const ${name} = () => (${name}_at === __stmt ? ${name}_v : (${name}_v = (${expression}), ${name}_at = __stmt, ${name}_v));`,
  );
  const call = `${name}()`;
  s.memoByKey.set(key, call);
  return call;
}

/**
 * One result that several outputs describe, such as Random Array Item's Item and Index. Returns the
 * read of `expression` for the output with bit `bit`: reads within a statement share an evaluation,
 * and a later statement keeps it until it reads an output already read since, which evaluates again.
 * Inline at each read, so `expression` may name block-scoped loop locals.
 */
export function memoResultExpression(s: CodegenState, key: string, expression: string): (bit: number) => string {
  let name = s.memoByKey.get(key);
  if (!name) {
    name = `__memo_${s.memoDecls.length}`;
    s.memoDecls.push(`  let ${name}_at = -1, ${name}_r = 0, ${name}_v;`);
    s.memoByKey.set(key, name);
  }
  const memo = name;
  return (bit) => `((${memo}_at === -1 || (${memo}_at !== __stmt && (${memo}_r & ${bit}) !== 0)`
    + ` ? (${memo}_v = (${expression}), ${memo}_r = ${bit}) : (${memo}_r |= ${bit})), ${memo}_at = __stmt, ${memo}_v)`;
}

/**
 * Statement-scoped unboxed vector memo: stores scalar components with no object allocation. Each reader repeats the
 * setup, so past `INLINE_VECTOR_MEMO_LIMIT` it is a helper function: a chain of shared outputs would else double the
 * source at every node.
 */
export function memoUnboxedVector(s: CodegenState, key: string, vec: UnboxedVector): UnboxedVector {
  const cached = s.memoUnboxedByKey.get(key);
  if (cached) return cached;
  const axes = vec.kind === "vec2" ? (["x", "y"] as const)
    : vec.kind === "vec3" ? (["x", "y", "z"] as const)
      : vec.kind === "rotator" ? (["pitch", "yaw", "roll"] as const)
        : (["x", "y", "z", "w"] as const);
  const name = `__memo_${s.memoDecls.length}`;
  const slots = axes.map((a) => `${name}_${a}`).join(", ");
  const assigns = axes.map((a) => `${name}_${a} = ${(vec as Record<string, string>)[a]}`).join(", ");
  const compute = vec.setup ? `(${vec.setup}, ${assigns}, ${name}_at = __stmt)` : `(${assigns}, ${name}_at = __stmt)`;
  const helper = compute.length > INLINE_VECTOR_MEMO_LIMIT;
  s.memoDecls.push(`  let ${name}_at = -1, ${slots};${helper ? ` const ${name} = () => ${compute};` : ""}`);
  const setup = `(${name}_at === __stmt ? 0 : ${helper ? `${name}()` : compute})`;
  const result: UnboxedVector = vec.kind === "vec2"
    ? { kind: "vec2", x: `${name}_x`, y: `${name}_y`, setup }
    : vec.kind === "vec3"
      ? { kind: "vec3", x: `${name}_x`, y: `${name}_y`, z: `${name}_z`, setup }
      : vec.kind === "rotator"
        ? { kind: "rotator", pitch: `${name}_pitch`, yaw: `${name}_yaw`, roll: `${name}_roll`, setup }
        : { kind: vec.kind, x: `${name}_x`, y: `${name}_y`, z: `${name}_z`, w: `${name}_w`, setup };
  s.memoUnboxedByKey.set(key, result);
  return result;
}

/**
 * The node API: every node a Code class can call as a function (`Engine.<Namespace>.<function>`),
 * built from the node registry with the graph compiler itself, so a function does exactly what its
 * node does in a graph.
 *
 * For each node, a tiny function graph is compiled: an entry, one argument node per data input (in
 * pin order), the node, and a return node on each exec output (a pure node returns from the entry).
 * The compiled entry becomes `function (ctx, __arg_0, …)`, wrapped with the module-scope helpers its
 * code hoisted, so each function is a self-contained expression. Nothing but the registry's own
 * code generation reaches the text: no asset data is read.
 */
import type { TagRegistry, TrustGateKind } from "@haptic/core";
import { AUTO_DISABLED_PROPERTY, ENABLED_STATE_PROPERTY, isDevelopmentOnlyByDefaultTypeId } from "../node-enabled-state";
import { copyExpression, COW_HELPERS, isCopiedByValue, mayBeCowContainer } from "../cow-helpers";
import { compileGraph } from "../compile";
import type { GraphEdge, GraphNode, GraphPin, LogicGraph } from "../ir";
import { isPureNode, NodeRegistry, trustGateOf, type CodegenContext, type NodeDefinition } from "../node-registry";
import type { PinType } from "../types";
import { camelCaseName, NODE_API_EXCLUDED_CATEGORIES, NODE_API_NAMESPACES, pinFieldName } from "./node-api-names";
import { NODE_API_VARIANTS, variantDispatcher, type NodeApiVariant } from "./node-api-variants";
import { NODE_API_HANDWRITTEN, NODE_API_HANDWRITTEN_FOR } from "./node-api-handwritten";
import { INPUT_EVENT_BINDINGS } from "./node-api-input";

/**
 * A parameter of a node function: a data input of its node, in pin order. Arguments are positional, so only a trailing
 * run of parameters with defaults can be left out; one with a default that a required parameter follows is written,
 * `undefined` standing for its default. `nodeApiParams` decides both from whether each has a default.
 */
export interface NodeApiParam {
  name: string;
  /**
   * Whether a call may leave it out: it has a default and so does every parameter after it. Left out (or `undefined`),
   * it has the value the pin has unwired: its default, or Self.
   */
  optional: boolean;
  /** It has a default, but a required parameter follows: a call passes `undefined` for that default. */
  undefinedForDefault?: true;
  /** The pin's type as code reads it: `Float`, `Vector3`, `Actor`, `String[]`, `any`. */
  type: string;
}

/**
 * The parameters as a call writes them, from whether each has a default (`undefined` gives it, as the pin unwired):
 * those with a default after the last required one are optional, the others with one take `undefined`.
 */
export function nodeApiParams(params: ReadonlyArray<{ name: string; type: string; hasDefault: boolean }>): NodeApiParam[] {
  let lastRequired = -1;
  params.forEach((param, index) => { if (!param.hasDefault) lastRequired = index; });
  return params.map(({ name, type, hasDefault }, index) => ({
    name,
    type,
    optional: hasDefault && index > lastRequired,
    ...(hasDefault && index < lastRequired ? { undefinedForDefault: true as const } : {}),
  }));
}

/** `params` without the one at `index` (the object a member call binds), the rest decided again as a call writes them. */
export function nodeApiParamsWithout(params: readonly NodeApiParam[], index: number): NodeApiParam[] {
  return nodeApiParams(params.filter((_, at) => at !== index)
    .map((param) => ({ name: param.name, type: param.type, hasDefault: param.optional || param.undefinedForDefault === true })));
}

/** One function of the node API, and the metadata completions and the reference page read. */
export interface NodeApiFunction {
  /** The node's catalog id. */
  id: string;
  /** The node's title, as Add Node shows it. */
  title: string;
  namespace: string;
  name: string;
  params: NodeApiParam[];
  /**
   * What it returns: `void` with no data outputs, the output's type with one, else an object type
   * keyed by the outputs' camelCase names (`fields`).
   */
  returns: string;
  /** The result object's keys when it has several outputs; empty otherwise. */
  fields: string[];
  /** The node's tooltip; empty when its title says it all. */
  description: string;
  /** Whether it waits (a latent node): it returns a Promise to `await`. */
  async: boolean;
  /** The Workspace Trust kind a Code asset calling it needs besides `code`, if the node is trust-gated. */
  trust?: TrustGateKind;
  /** The function as a self-contained JavaScript expression: `(ctx, arg0, …) => result`. */
  source: string;
  /** Whether its code reads the script context: pure math does not, so it runs outside a call too. */
  usesContext: boolean;
  /**
   * A Development Only node's function as a release export compiles it (`stripDevelopmentOnly`): the node
   * skipped, each output passing its input through (`skippedNodePassthroughPin`) or else its type default.
   * Absent for every other node.
   */
  strippedSource?: string;
  /** Written by hand (`node-api-handwritten.ts`) rather than compiled from a node; its `id` is no node's. */
  handWritten?: true;
  /**
   * Its node can end without running an exec output (a tween whose own object is gone, `continueIf`), where a graph stops: its
   * function then settles with `undefined`, and with `true` when the node ran one, so code awaiting it stops too
   * (`CodeApiScope.waitCompleted`). A latent node with no data outputs only.
   */
  mayNotComplete?: true;
  /** For a hand-written function, the ids of the nodes whose work it does in code (none: code only). */
  graphNodes?: readonly string[];
  /** Arguments the compiler passes after the listed parameters (where the call is), never written by code. */
  hiddenParams?: number;
  /** Takes the runtime's `CodeApiScope` as its last argument (a binding needs the call in progress, not just its context). */
  passesScope?: true;
  /** Takes any number of arguments after its listed parameters (its last listed one is `...name`), passed on as they are. */
  rest?: true;
  /** Its TypeScript declaration as written, for a hand-written generic the signature types cannot say. */
  declaration?: string;
  /**
   * A node whose operand types are node properties (`NODE_API_VARIANTS`): each form's parameter types and the type it
   * returns, as signatures show them, so declarations can say that two numbers give a number and a Vector3 a Vector3.
   */
  overloads?: ReadonlyArray<{ params: readonly string[]; returns: string }>;
  /**
   * The parameter of the object the node acts on (its pin that reads Self when unwired, else a first input that is the
   * node's subject object), and the classes it works on: the node's `targetClasses`, else the pin's class. A Code
   * class of one of them (or of a subclass) gets the function as a method on `this`, that parameter bound to its object.
   * Absent when the node has no such pin, or its `targetClasses` is empty (no Code class is what it acts on).
   */
  selfParam?: { index: number; classIds: readonly string[] };
  /** Whether its code holds the project's Tag table (a Tags node): each project compiles its own (`NodeApiOptions.tagRegistry`). */
  projectTags?: true;
}

/** A registry node that has no function, and why. */
export interface NodeApiExclusion {
  id: string;
  title: string;
  reason: string;
}

export interface NodeApi {
  functions: NodeApiFunction[];
  excluded: NodeApiExclusion[];
  /** The `__latent` driver line the async functions read, declared once in a module that holds any. */
  latentDriver: string;
}

const ENTRY_TYPE = "nodeApi.entry";
const ARGUMENT_TYPE = "nodeApi.argument";
const RETURN_TYPE = "nodeApi.return";
const NODE_ID = "node";

/** The parameter a function's `index`th argument arrives in; `__arg_` keeps pure helpers inside the function. */
function argumentName(index: number): string {
  return `__arg_${index}`;
}

const isInputType = (type: PinType | undefined) => type?.kind === "structRef" && type.guid === "engine:InputType";

/** An Input Type from code: the record a pin holds, or the asset's reference or id (what `loadAsset` gives). */
const INPUT_TYPE_HELPER =
  'var __inputType=(v)=>typeof v==="string"?{Name:"",Asset:v.slice(v.lastIndexOf("#")+1).trim()}:v;';

/**
 * The three compile roots a node function's graph is built from; registered only for this compile. Code changes the
 * vectors, Structures and containers it holds in place, which no graph does, so where the engine can hold one too
 * (`copies`, set by `functionGraph`), it takes a copy and gives a copy.
 */
const API_NODES: readonly NodeDefinition[] = [
  {
    id: ENTRY_TYPE,
    title: "Node Function",
    category: "nodeApi",
    internal: true,
    pins: () => [{ id: "then", name: "then", kind: "exec", direction: "out", type: { kind: "exec" } }],
    codegen: () => undefined,
  },
  {
    id: ARGUMENT_TYPE,
    title: "Argument",
    category: "nodeApi",
    internal: true,
    pure: true,
    pins: () => [],
    // An argument left out (`undefined`) is what the pin is unwired: its default, or Self.
    codegen: (ctx) => {
      const argument = argumentName(Number(ctx.node.properties.index));
      const copies = ctx.node.properties.copies === true;
      if (copies) ctx.hoist(COW_HELPERS);
      const type = ctx.node.pins.find((pin) => pin.id === "value")?.type;
      const input = isInputType(type);
      if (input) ctx.hoist(INPUT_TYPE_HELPER);
      const value = input ? `__inputType(${argument})` : argument;
      const given = copies ? copyExpression(type, value) : value;
      return { value: `(${argument} === undefined ? ${ctx.input("fallback")} : ${given})` };
    },
  },
  {
    id: RETURN_TYPE,
    title: "Return",
    category: "nodeApi",
    internal: true,
    pins: () => [],
    codegen: (ctx) => {
      const fields = ctx.node.pins.filter((pin) => pin.direction === "in" && pin.kind === "data");
      const copied = ctx.node.properties.copies as readonly string[];
      // A container that is not copied can be one the call passed in: code may keep it, so no later graph write mutates it in place.
      const value = (pin: GraphPin) => {
        const expression = ctx.input(pin.id);
        const copies = copied.includes(pin.id);
        if (!copies && !mayBeCowContainer(pin.type)) return expression;
        ctx.hoist(COW_HELPERS);
        return copies ? copyExpression(pin.type, expression) : `__cowShare(${expression}, true)`;
      };
      // A node that can end without running an exec output (`NodeApiFunction.mayNotComplete`) says it ran one.
      if (fields.length === 0) ctx.emit(ctx.node.properties.completed === true ? "return true;" : "return;");
      else if (fields.length === 1) ctx.emit(`return ${value(fields[0]!)};`);
      else ctx.emit(`return { ${fields.map((pin) => `${pin.name}: ${value(pin)}`).join(", ")} };`);
    },
  },
];

/** A pin type as code reads it, for signatures. */
export function nodeApiTypeName(type: PinType): string {
  switch (type.kind) {
    case "bool": return "Bool";
    case "int": return "Int";
    case "float": return "Float";
    case "string": return "String";
    case "tag": return "Tag";
    case "vec2": return "Vector2";
    case "vec3": return "Vector3";
    case "vec4": return "Vector4";
    case "rotator": return "Rotator";
    case "quat": return "Quaternion";
    case "transform": return "Transform";
    case "color": return "Color";
    case "paletteColor": return "PaletteColor";
    case "objectRef": return type.classId.replace(/^engine:/, "") || "Object";
    case "classRef": return `Class<${type.classId.replace(/^engine:/, "") || "Object"}>`;
    case "assetRef": return `Asset<${type.assetType.replace(/^engine:/, "") || "Asset"}>`;
    case "structRef": return type.guid.replace(/^engine:/, "") || "Structure";
    case "enumRef": return type.guid.replace(/^engine:/, "") || "Enum";
    case "array": return `${nodeApiTypeName(type.element)}[]`;
    case "map": return `Map<${nodeApiTypeName(type.key)}, ${nodeApiTypeName(type.value)}>`;
    // A function code passes for an Event: `Event`, or `Event<Float, Actor>` with the event's inputs.
    case "delegate": return type.inputs.length === 0 ? "Event" : `Event<${type.inputs.map(nodeApiTypeName).join(", ")}>`;
    default: return "any";
  }
}

/** A copy of `properties` that records the keys code generation reads. */
function recordingProperties(properties: Record<string, unknown>, reads: Set<string>): Record<string, unknown> {
  return new Proxy(properties, {
    get(target, key, receiver) {
      if (typeof key === "string") reads.add(key);
      return Reflect.get(target, key, receiver) as unknown;
    },
    has(target, key) {
      if (typeof key === "string") reads.add(key);
      return Reflect.has(target, key);
    },
  });
}

/**
 * Property reads that do not change what a node function does: a literal default (every input
 * arrives as an argument), the node's authored title (null-access messages), its enabled state
 * (a function is the node enabled; a release export swaps in `strippedSource`), and the Expose On
 * Spawn rows of Spawn Actor and Spawn Actor Deferred, which only add inputs a graph's picked Class
 * gives them (without the rows the node is the plain call), and the Enum of the variable an Anim Graph Variable node
 * names, which only types its Value.
 */
function isNeutralProperty(key: string): boolean {
  return key.startsWith("default:") || key === "title" || key === ENABLED_STATE_PROPERTY || key === AUTO_DISABLED_PROPERTY ||
    key === "spawnVariables" || key === "variableEnumGuid";
}

/**
 * Why a node has no function, decided before compiling it, or null. Each rule names what code
 * writes instead.
 */
function ruleExclusion(def: NodeDefinition, pins: readonly GraphPin[]): string | null {
  if (def.internal) return "A compile root for tools, offered nowhere.";
  if (def.editorOnly) return "Editor only: games never run this node.";
  const categoryReason = NODE_API_EXCLUDED_CATEGORIES[def.category];
  if (categoryReason) return categoryReason;
  if (def.trustGate === "executeScript") return "Execute Script: write the code itself.";
  // Animation Graph nodes run in the graph's own scripts; an Actor reaches its Animation Graph component's.
  if (def.id.startsWith("anim.") && !def.id.startsWith("anim.actor.")) {
    return "Animation Graph scripts only (state facts, transition rules, poses), which a Code class is not.";
  }
  if (def.structuredFlow) return "Flow control: use if, switch, loops and await.";
  const execIn = pins.filter((pin) => pin.kind === "exec" && pin.direction === "in");
  const execOut = pins.filter((pin) => pin.kind === "exec" && pin.direction === "out");
  const inputBinding = INPUT_EVENT_BINDINGS[def.id];
  if (inputBinding) return `An input event: a Code class binds it with ${inputBinding}.`;
  if (execIn.length === 0 && execOut.length > 0) return "An event: a Code class reacts to it with a method.";
  if (execIn.length > 1) return "Several exec inputs: each starts something different.";
  const outs = execOut.map((pin) => pin.id).sort().join(",");
  // Completed/Failed and Success/Failed both return the same data outputs, whichever ran.
  if (execOut.length > 1 && outs !== "completed,failed" && outs !== "failed,success") {
    return "Several exec outputs other than Completed and Failed or Success and Failed: one return value cannot say which ran.";
  }
  const data = pins.filter((pin) => pin.kind === "data");
  if (data.some((pin) => pin.direction === "in" && pin.reference === "required")) {
    return "Writes a variable passed by reference.";
  }
  if (data.some((pin) => pin.type.kind === "pose" || pin.type.kind === "frame")) {
    return "An Animation Graph pose node: poses are not values.";
  }
  return null;
}

/**
 * What a node's code generation does besides emitting code: read properties, run outputs separately, reach the engine (the
 * script context, or an object it is given).
 */
function probeCodegen(def: NodeDefinition, node: GraphNode): { reads: Set<string>; runsOutputs: boolean; continuesIf: boolean; reachesEngine: boolean } {
  const reads = new Set<string>();
  let runsOutputs = false;
  let continuesIf = false;
  let reachesEngine = takesObject(node.pins);
  const scan = (code: string) => { reachesEngine ||= /\bctx\b/.test(code); };
  const probe: CodegenContext = {
    graph: { id: "probe", kind: "function", nodes: [], edges: [] },
    node: { ...node, properties: recordingProperties(node.properties, reads) },
    indent: "  ",
    input: () => "undefined",
    reference: () => "undefined",
    continueIf: () => { continuesIf = true; },
    branch: () => undefined,
    runOutputIf: () => { runsOutputs = true; },
    isWired: () => true,
    isOutputWired: () => true,
    hasOutputConsumer: (pinId) => !def.nodeApiOmits?.includes(pinId),
    output: (name) => `_probe_${name}`,
    emit: scan,
    hoist: () => undefined,
    requestAsync: () => undefined,
  };
  try {
    const outputs = def.codegen(probe);
    if (outputs && typeof outputs === "object") Object.values(outputs).forEach((code) => scan(code));
    def.codegenUnboxed?.(probe);
  } catch {
    // A node that cannot generate code for a probe still compiles below, or is excluded there.
  }
  return { reads, runsOutputs, continuesIf, reachesEngine };
}

function takesObject(pins: readonly GraphPin[]): boolean {
  return pins.some((pin) => pin.direction === "in" && pin.type.kind === "objectRef");
}

/** Whether `type` is one that wires decide, or holds one. */
function isGeneric(type: PinType): boolean {
  if (type.kind === "array") return isGeneric(type.element);
  return type.kind === "map" ? isGeneric(type.key) || isGeneric(type.value) : type.kind === "resolvingWildcard";
}

/** Which of a node's data pins hold a value the engine can hold too, so that code and it get a copy each. */
function sharedWithEngine(def: NodeDefinition, node: GraphNode): (pin: GraphPin) => boolean {
  const { reachesEngine } = probeCodegen(def, node);
  const pure = isPureNode(def, node);
  const generic = node.pins.some((pin) => pin.direction === "in" && isGeneric(pin.type));
  // Math on components makes the vector it returns; with an object to read, it may be the frozen default of a missing one.
  const makesResult = pure && (!reachesEngine || (def.codegenUnboxed !== undefined && !takesObject(node.pins)));
  return (pin) => {
    if (!isCopiedByValue(pin.type)) return false;
    // A pure node keeps nothing it is given.
    if (pin.direction === "in") return reachesEngine && !pure;
    // A generic output of generic inputs is one of their values, which are code's already.
    return !makesResult && !def.nodeApiLive && !(generic && isGeneric(pin.type));
  };
}

/** The pins a node's function has: all but those it leaves out (`nodeApiOmits`). */
function apiPins(def: NodeDefinition, pins: readonly GraphPin[]): GraphPin[] {
  const omits = def.nodeApiOmits;
  return omits ? pins.filter((pin) => !omits.includes(pin.id)) : [...pins];
}

/**
 * The graph of one node function: entry → node → a return on each exec output. With `completed`, each return says the
 * node ran an output (`NodeApiFunction.mayNotComplete`).
 */
function functionGraph(def: NodeDefinition, properties: Record<string, unknown>, pins: GraphPin[], completed = false): LogicGraph {
  const node: GraphNode = { id: NODE_ID, typeId: def.id, position: { x: 0, y: 0 }, pins, properties };
  const inputs = pins.filter((pin) => pin.kind === "data" && pin.direction === "in");
  const outputs = apiPins(def, pins).filter((pin) => pin.kind === "data" && pin.direction === "out");
  const isShared = sharedWithEngine(def, node);
  const nodes: GraphNode[] = [
    { id: "entry", typeId: ENTRY_TYPE, position: { x: 0, y: 0 }, pins: API_NODES[0]!.pins({}), properties: {} },
    node,
  ];
  const edges: GraphEdge[] = [];
  const edge = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
    edges.push({ id: `${sourceNodeId}.${sourcePinId}>${targetNodeId}.${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
  inputs.forEach((pin, index) => {
    nodes.push({
      id: `arg${index}`,
      typeId: ARGUMENT_TYPE,
      position: { x: 0, y: 0 },
      pins: [
        // Never wired: the compiler gives it the node pin's unwired value (catalog default, type default or Self).
        { ...pin, id: "fallback", name: "fallback", direction: "in", subject: false },
        { id: "value", name: "value", kind: "data", direction: "out", type: pin.type },
      ],
      properties: { index, copies: isShared(pin) },
    });
    edge(`arg${index}`, "value", NODE_ID, pin.id);
  });
  const returnNode = (id: string): GraphNode => ({
    id,
    typeId: RETURN_TYPE,
    position: { x: 0, y: 0 },
    pins: [
      { id: "execIn", name: "execIn", kind: "exec", direction: "in", type: { kind: "exec" } },
      ...outputs.map((pin, index): GraphPin => ({
        id: `out${index}`, name: pinFieldName(pin.name), kind: "data", direction: "in", type: pin.type,
      })),
    ],
    properties: { ...(completed ? { completed: true } : {}), copies: outputs.flatMap((pin, index) => isShared(pin) ? [`out${index}`] : []) },
  });
  const execIn = pins.find((pin) => pin.kind === "exec" && pin.direction === "in");
  const execOuts = apiPins(def, pins).filter((pin) => pin.kind === "exec" && pin.direction === "out");
  // A pure node returns from the entry; a node that runs returns from each exec output (none: it returns nothing).
  const returns: Array<{ pin: GraphPin | null; node: GraphNode }> = execIn && execOuts.length > 0
    ? execOuts.map((pin) => ({ pin, node: returnNode(`return_${pin.id}`) }))
    : execIn ? [] : [{ pin: null, node: returnNode("return") }];
  for (const { pin, node: ret } of returns) {
    nodes.push(ret);
    edge(pin ? NODE_ID : "entry", pin ? pin.id : "then", ret.id, "execIn");
    outputs.forEach((output, index) => edge(NODE_ID, output.id, ret.id, `out${index}`));
  }
  if (execIn) edge("entry", "then", NODE_ID, execIn.id);
  return { id: "nodeApi", kind: "function", nodes, edges };
}

/** The latent driver line every waiting entry's module declares; the node API declares it once. */
const LATENT_DRIVER_PREFIX = "var __latent = ";

/**
 * The compiled entry as an expression: its hoisted helpers, then the function. A latent function
 * reads the module's one `__latent` driver (`NodeApi.latentDriver`) instead of declaring its own.
 */
function functionSource(source: string, parameterCount: number, latent: { driver: string }): string {
  const lines = source.split("\n").filter((line) => line !== "");
  // The compiler's first line is the module's `//# sourceURL`; the Code module has its own.
  if (lines[0]?.startsWith("//# sourceURL=")) lines.shift();
  const driver = lines.findIndex((line) => line.startsWith(LATENT_DRIVER_PREFIX));
  if (driver >= 0) latent.driver = lines.splice(driver, 1)[0]!;
  const header = lines.findIndex((line) => line.startsWith("export function "));
  if (header < 0) throw new Error("The node function compiled without an entry.");
  const parameters = ["ctx", ...Array.from({ length: parameterCount }, (_, index) => argumentName(index))].join(", ");
  lines[header] = `return function (${parameters}) {`;
  return ["(() => {", ...lines.map((line) => `  ${line}`), "})()"].join("\n");
}

/** Whether a compiled function only rebuilds or reads back its arguments: a plain Make, Break or pass-through. */
function isPlainRecord(source: string): boolean {
  // Pooled constants are the defaults of arguments left out; anything else hoisted is work.
  const code = source.replace(/return function \(ctx[^)]*\)/, "").replace(/^ *var __c_\w+ = Object\.freeze\(.*\);$/gm, "");
  if (/\bctx\b|\bvar /.test(code)) return false;
  const returned = /\n\s*return (.*);\n\s*\}\n\}\)\(\)$/.exec(source)?.[1];
  if (!returned) return false;
  // A value several outputs read is memoized per statement; unwrap the memos and redundant parentheses.
  let text = returned;
  for (let previous = ""; previous !== text;) {
    previous = text;
    text = text
      .replace(/\(__memo_(\d+)_at === __stmt \? __memo_\1_v : \(__memo_\1_v = ([^,]*), __memo_\1_at = __stmt, __memo_\1_v\)\)/g, "$2")
      .replace(/\(__arg_(\d+) === undefined \? [^:?]+ : __arg_\1\)/g, "__arg_$1")
      .replace(/\((\(*__arg_\d+(?:\.\w+)?\)*)\)/g, "$1")
      .replace(/^\((.*)\)$/, "$1");
  }
  const value = String.raw`\(*__arg_\d+\)*(?:\.\w+)?\)*`;
  return new RegExp(String.raw`^(?:${value}|\{ (?:\w+: ${value}(?:, )?)+ \})$`).test(text);
}

/** Whether a function's code reads `ctx` anywhere but its own parameter lists. */
function readsContext(source: string): boolean {
  return /\bctx\b/.test(source.replace(/function \(ctx(?:, __arg_\d+)*\)/g, "").replace(/__form\d+\(ctx,/g, "("));
}

type Compiled = { source: string; async: boolean; trust?: TrustGateKind; strippedSource?: string };

function compileNodeFunction(
  registry: NodeRegistry,
  def: NodeDefinition,
  properties: Record<string, unknown>,
  label: string,
  latent: { driver: string },
  tagRegistry?: TagRegistry,
  completed = false,
): Compiled {
  const pins = def.pins(properties);
  const graph = functionGraph(def, properties, pins, completed);
  const compile = (stripDevelopmentOnly: boolean) =>
    compileGraph(graph, { assetGuid: "haptic-node-api", registry, className: label, exportName: "run", tagRegistry, stripDevelopmentOnly });
  const result = compile(false);
  const inputs = pins.filter((pin) => pin.kind === "data" && pin.direction === "in").length;
  const trust = trustGateOf(def, { properties });
  // A release export strips a Development Only node, as it does in a graph; its function becomes that stripped form.
  const stripped = isDevelopmentOnlyByDefaultTypeId(def.id) ? functionSource(compile(true).source, inputs, latent) : undefined;
  return {
    source: functionSource(result.source, inputs, latent),
    async: result.isAsync,
    ...(trust ? { trust } : {}),
    ...(stripped !== undefined ? { strippedSource: stripped } : {}),
  };
}

/** What a build covers and compiles against. */
export interface NodeApiOptions {
  /**
   * The project's Tag table, which Tags nodes compile into their code. Without it they compile against an empty
   * table: right for names and signatures, and the session-wide API; a project's Code gets its own (`projectTags`).
   */
  tagRegistry?: TagRegistry;
  /** Only these nodes (by definition); the rest are neither functions nor exclusions. */
  only?: (def: NodeDefinition) => boolean;
}

/**
 * Builds the node API from `source` (the default node registry). Deterministic: the same registry
 * gives the same functions, in registry order, and the same exclusions.
 */
export function buildNodeApi(source: NodeRegistry, options: NodeApiOptions = {}): NodeApi {
  const steps = nodeApiBuilder(source, options);
  for (let step = steps.next(); ; step = steps.next()) if (step.done) return step.value;
}

/**
 * `buildNodeApi` one node at a time: each `next()` handles one registry node, so a caller can spread the build
 * over idle time and finish it at once when it is needed (the same generator, so nothing is built twice).
 */
export function* nodeApiBuilder(source: NodeRegistry, options: NodeApiOptions = {}): Generator<void, NodeApi, void> {
  const registry = new NodeRegistry();
  registry.registerAll(source.list());
  registry.registerAll(API_NODES);
  const functions: NodeApiFunction[] = [];
  const excluded: NodeApiExclusion[] = [];
  const exclude = (def: NodeDefinition, reason: string) => excluded.push({ id: def.id, title: def.title, reason });
  const latent = { driver: "" };
  for (const def of source.list()) {
    if (options.only && !options.only(def)) continue;
    yield;
    const replacement = NODE_API_HANDWRITTEN_FOR[def.id];
    if (replacement) {
      exclude(def, def.id === "saveGame.isLoading" ? `It answers by the output that runs: use ${replacement} (hand-written), which returns a Bool.`
        : `Its field is set up in the node: use ${replacement} (hand-written), which takes the field's name.`);
      continue;
    }
    const namespace = NODE_API_NAMESPACES[def.category];
    let pins: GraphPin[];
    const pinReads = new Set<string>();
    try {
      pins = def.pins(recordingProperties({}, pinReads));
    } catch {
      exclude(def, "Its pins come from node properties.");
      continue;
    }
    const rule = ruleExclusion(def, apiPins(def, pins));
    if (rule) {
      exclude(def, rule);
      continue;
    }
    if (!namespace) {
      exclude(def, `Category ${def.category} has no namespace.`);
      continue;
    }
    const name = camelCaseName(def.title);
    const label = `Engine.${namespace}.${name}`;
    const variant = NODE_API_VARIANTS[def.id];
    if (variant) {
      functions.push(variantFunction(registry, def, variant, namespace, name, label, latent));
      continue;
    }
    const node: GraphNode = { id: NODE_ID, typeId: def.id, position: { x: 0, y: 0 }, pins, properties: {} };
    const probe = probeCodegen(def, node);
    if (probe.runsOutputs) {
      exclude(def, "Runs its outputs at different times, which one return value cannot express.");
      continue;
    }
    const configuredBy = [...new Set([...pinReads, ...probe.reads])].filter((key) => !isNeutralProperty(key)).sort();
    if (configuredBy.length > 0) {
      exclude(def, `Configured by node properties (${configuredBy.join(", ")}), which a call cannot set.`);
      continue;
    }
    // A node that may not continue says when it did, which only a latent one with no data outputs can.
    const mayNotComplete = probe.continuesIf && def.latent === true && !pins.some((pin) => pin.kind === "data" && pin.direction === "out");
    if (probe.continuesIf && !mayNotComplete) {
      exclude(def, "Can end without running an output, which only a waiting node with no outputs can say to code.");
      continue;
    }
    let compiled: Compiled;
    try {
      compiled = compileNodeFunction(registry, def, {}, label, latent, options.tagRegistry, mayNotComplete);
    } catch (error) {
      exclude(def, `Does not compile on its own: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (isPlainRecord(compiled.source)) {
      exclude(def, "Only builds or reads an object from its inputs: use an object literal or property access.");
      continue;
    }
    functions.push({
      ...describe(def, apiPins(def, pins), namespace, name, compiled),
      ...(def.id.startsWith("tags.") ? { projectTags: true as const } : {}),
      ...(mayNotComplete ? { mayNotComplete: true as const } : {}),
    });
  }
  // Written by hand, so a session-wide build lists them after the nodes' functions.
  if (!options.only) functions.push(...NODE_API_HANDWRITTEN);
  return { functions, excluded, latentDriver: latent.driver };
}

/** A node function's parameters and result type, from its data pins in order. */
function pinSignature(pins: readonly GraphPin[]): Pick<NodeApiFunction, "params" | "returns"> {
  const outputs = pins.filter((pin) => pin.kind === "data" && pin.direction === "out");
  return {
    params: nodeApiParams(pins.filter((pin) => pin.kind === "data" && pin.direction === "in").map((pin) => ({
      name: pinFieldName(pin.name),
      type: isInputType(pin.type) ? `String | ${nodeApiTypeName(pin.type)}` : [pin.type, ...pin.codeAccepts ?? []].map(nodeApiTypeName).join(" | "),
      hasDefault: pin.optional === true || pin.selfWhenUnwired === true || pin.defaultValue !== undefined,
    }))),
    returns: outputs.length === 0
      ? "void"
      : outputs.length === 1
        ? nodeApiTypeName(outputs[0]!.type)
        : `{ ${outputs.map((pin) => `${pinFieldName(pin.name)}: ${nodeApiTypeName(pin.type)}`).join(", ")} }`,
  };
}

function describe(def: NodeDefinition, pins: readonly GraphPin[], namespace: string, name: string, compiled: Compiled): NodeApiFunction {
  const inputs = pins.filter((pin) => pin.kind === "data" && pin.direction === "in");
  // The object a node acts on: its pin that reads Self when unwired, else its first input when that is the object it
  // reads, writes, calls or moves (a subject object reference, such as a component node's Target).
  const selfWired = inputs.findIndex((pin) => pin.selfWhenUnwired === true && pin.type.kind === "objectRef");
  const selfIndex = selfWired >= 0 ? selfWired : inputs[0]?.subject === true && inputs[0].type.kind === "objectRef" ? 0 : -1;
  const selfPin = selfIndex >= 0 ? inputs[selfIndex]! : undefined;
  if (def.targetClasses && !(selfPin && selfPin.type.kind === "objectRef")) {
    throw new Error(`${def.id} sets targetClasses but has no target pin that takes an object.`);
  }
  const outputs = pins.filter((pin) => pin.kind === "data" && pin.direction === "out");
  const fields = outputs.length > 1 ? outputs.map((pin) => pinFieldName(pin.name)) : [];
  const { params, returns } = pinSignature(pins);
  return {
    id: def.id,
    title: def.title,
    namespace,
    name,
    params,
    returns,
    fields,
    description: def.description?.trim() ?? "",
    async: compiled.async,
    ...(compiled.trust ? { trust: compiled.trust } : {}),
    source: compiled.source,
    usesContext: readsContext(compiled.source),
    ...(compiled.strippedSource !== undefined ? { strippedSource: compiled.strippedSource } : {}),
    ...(selfPin && selfPin.type.kind === "objectRef" && def.targetClasses?.length !== 0
      ? { selfParam: { index: selfIndex, classIds: def.targetClasses ?? [selfPin.type.classId || "Object"] } }
      : {}),
  };
}

/** A node to compile as a node function when its text is first read: there are thousands of members, and a project's Code uses few. */
class NodeFunctionText {
  readonly params: number;
  readonly outputs: string[];
  /** Its parameters and result as the API's functions describe theirs, without the object it acts on (its first input). */
  readonly signature: Pick<NodeApiFunction, "params" | "returns">;
  private readonly registry: NodeRegistry;
  private readonly def: NodeDefinition;
  private readonly properties: Record<string, unknown>;
  private readonly label: string;
  private compiled: Compiled | undefined;

  constructor(registry: NodeRegistry, def: NodeDefinition, properties: Record<string, unknown>, label: string) {
    this.registry = registry;
    this.def = def;
    this.properties = properties;
    this.label = label;
    const pins = def.pins(properties);
    const inputs = pins.filter((pin) => pin.kind === "data" && pin.direction === "in");
    this.params = inputs.length;
    this.outputs = pins.filter((pin) => pin.kind === "data" && pin.direction === "out").map((pin) => pinFieldName(pin.name));
    this.signature = pinSignature(pins.filter((pin) => pin !== inputs[0]));
  }

  private compile(): Compiled {
    return this.compiled ??= compileNodeFunction(this.registry, this.def, this.properties, this.label, { driver: "" });
  }

  get source(): string { return this.compile().source; }
  get async(): boolean { return this.compile().async; }
  get usesContext(): boolean { return readsContext(this.source); }
}

/**
 * Compiles one node with the given properties as a node function, as the API's own are: for a Code class's engine
 * catalog members (a Get or Set of an engine class's variable, a Call of its function), which no default-properties
 * node covers. Returns the function's expression and what its wrapper needs.
 */
export function nodeApiCompiler(source: NodeRegistry): (typeId: string, properties: Record<string, unknown>, label: string) => NodeFunctionText {
  const registry = new NodeRegistry();
  registry.registerAll(source.list());
  registry.registerAll(API_NODES);
  return (typeId, properties, label) => {
    const def = registry.get(typeId);
    if (!def) throw new Error(`No node ${typeId}.`);
    return new NodeFunctionText(registry, def, properties, label);
  };
}

/** A node whose operand types are node properties: one compile per variant, chosen by the arguments. */
function variantFunction(
  registry: NodeRegistry,
  def: NodeDefinition,
  variant: NodeApiVariant,
  namespace: string,
  name: string,
  label: string,
  latent: { driver: string },
): NodeApiFunction {
  const compiled = variant.properties.map((properties) => {
    const pins = def.pins(properties);
    return { pins, compiled: compileNodeFunction(registry, def, properties, label, latent) };
  });
  const first = compiled[0]!;
  const described = describe(def, first.pins, namespace, name, first.compiled);
  const source = variantDispatcher(compiled.map(({ pins, compiled: entry }) => ({
    kinds: pins.filter((pin) => pin.kind === "data" && pin.direction === "in").map((pin) => pin.type.kind),
    source: entry.source,
  })));
  // Each form's own types: what its inputs take and its one output gives.
  const overloads = compiled.map(({ pins }) => ({
    params: pins.filter((pin) => pin.kind === "data" && pin.direction === "in").map((pin) => nodeApiTypeName(pin.type)),
    returns: nodeApiTypeName(pins.find((pin) => pin.kind === "data" && pin.direction === "out")!.type),
  }));
  return {
    ...described,
    // The dispatcher picks a form by every argument's kind, so none can be left out, even where one form has a
    // catalog default (Add's Float B is 1).
    params: described.params.map((param) => ({ name: param.name, type: variant.paramType, optional: false })),
    returns: variant.returnType,
    overloads,
    source,
    usesContext: readsContext(source),
  };
}

/** One function as the committed manifest lists it: what code calls, without the generated text. */
export interface NodeApiManifestFunction {
  id: string;
  call: string;
  params: NodeApiParam[];
  returns: string;
  async: boolean;
  trust?: TrustGateKind;
  description: string;
  /** Written by hand rather than generated from a node. */
  handWritten?: true;
  /** The nodes a hand-written function stands in for, by id; absent when no node does its work. */
  graphNodes?: readonly string[];
  /**
   * The engine bases a Code asset can extend whose Code classes also have it on `this`, the object bound: those whose
   * objects are what it acts on (`selfParam.classIds`, resolved by `NodeApiMemberBases`). Absent when there are none,
   * as for a function on Light Components, which no Code class is.
   */
  memberOf?: readonly string[];
}

/**
 * The engine bases a Code asset can extend whose objects are one of `classIds` or descend from one (object-model's
 * `codeMemberBasesOf`, which the editor's member table uses too). Passed in: the class hierarchy is not this package's.
 */
export type NodeApiMemberBases = (classIds: readonly string[]) => readonly string[];

/** The node API's names and signatures, and each excluded node's reason: what completions and the reference page show. */
export interface NodeApiManifest {
  functions: NodeApiManifestFunction[];
  excluded: Array<{ id: string; reason: string }>;
}

export function nodeApiManifest(api: NodeApi, memberBases: NodeApiMemberBases): NodeApiManifest {
  return {
    functions: api.functions.map((fn) => {
      const memberOf = fn.selfParam ? memberBases(fn.selfParam.classIds) : [];
      return {
        id: fn.id,
        call: `Engine.${fn.namespace}.${fn.name}`,
        params: fn.params,
        returns: fn.returns,
        async: fn.async,
        ...(fn.trust ? { trust: fn.trust } : {}),
        description: fn.description,
        ...(fn.handWritten ? { handWritten: true as const } : {}),
        ...(fn.graphNodes?.length ? { graphNodes: fn.graphNodes } : {}),
        ...(memberOf.length > 0 ? { memberOf } : {}),
      };
    }),
    excluded: api.excluded.map(({ id, reason }) => ({ id, reason })),
  };
}

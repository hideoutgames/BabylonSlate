import { instrumentJsLoops } from "@haptic/debugger";
import type { GraphNode, GraphPin } from "./ir";
import { isPureNode, trustGateOf, type CodegenContext, type UnboxedVector } from "./node-registry";
import { pinTypeEquals, type PinType } from "./types";
import { byReferenceArgument, isByReferenceFunctionInput, isWritableVariableOutput, storedVariableKey } from "./variable-references";
import { structFieldDefaultLiteral } from "./type-default-literal";
import { jsIdent, localVariableIdent } from "./compile-events";
import { mayBeCowContainer } from "./cow-helpers";
import { tagTextFunction } from "./tags";
import { pinForCodegen, resolveDataSource, wiredSourceType, type ResolvedDataSource } from "./compile-graph-index";
import {
  deadReference,
  disconnectedPinLiteral,
  disconnectedVectorComponents,
  emptyInputMessage,
  guardPureExpression,
  nullAccessCall,
  subjectPinsOf,
} from "./compile-pin-values";
import {
  accessLocation,
  allocGuardTemp,
  referenceAccessLocation,
  allocScalarTemp,
  cowCopied,
  cowShared,
  emitBody,
  loopCheck,
  memoExpression,
  memoResultExpression,
  memoUnboxedVector,
  poolFrozenConstant,
  pooledTypeDefault,
  typeDefault,
  type CodegenState,
} from "./compile-codegen-state";

/** `type` without its classes, which a compile does not judge (`resolveWildcardPinTypes` without a hierarchy). */
function withoutClass(type: PinType): PinType {
  if (type.kind === "objectRef" || type.kind === "classRef") return { ...type, classId: "" };
  if (type.kind === "array") return { ...type, element: withoutClass(type.element) };
  return type.kind === "map" ? { ...type, key: withoutClass(type.key), value: withoutClass(type.value) } : type;
}

/** A name or a member read off one: nothing to evaluate twice. */
const PLAIN_READ = /^[\w$]+(\.[\w$]+)*$/;

/**
 * What `outPin` reads behind its node's subject guard when the subject is empty: the node's declared
 * `emptySubjectOutputs` value, else the type default.
 */
export function emptySubjectOutput(s: CodegenState, node: GraphNode, outPin: GraphPin): string {
  const declared = s.options.registry.get(node.typeId)?.emptySubjectOutputs;
  if (!declared || !Object.hasOwn(declared, outPin.id)) return pooledTypeDefault(s, outPin.type);
  const value = declared[outPin.id];
  return value !== null && typeof value === "object" ? poolFrozenConstant(s, JSON.stringify(value)) : JSON.stringify(value);
}

function pinExpr(s: CodegenState, node: GraphNode, dataPin: GraphPin): string {
  const key = `${node.id}:${dataPin.id}`;
  const cached = s.exprCache.get(key);
  if (cached) return cached;
  const incoming = s.index.incoming(node.id, dataPin.id);
  if (incoming) {
    const source = resolveDataSource(s.index, incoming, s.shouldStrip);
    // A skipped source passes its unwired input's literal through.
    if (source.kind === "literal") {
      const lit = pinLiteral(s, source.node, source.pin);
      s.exprCache.set(key, lit);
      return lit;
    }
    // Nothing passes through: the output's type default. A dangling wire (reported as ref.missing_*): the input's.
    if (source.kind === "default") {
      const lit = pooledTypeDefault(s, source.pin?.type ?? dataPin.type);
      s.exprCache.set(key, lit);
      return lit;
    }
    const { node: srcNode, pin: srcPin } = source;
    const srcDef = s.options.registry.get(srcNode.typeId);
    if (isPureNode(srcDef, srcNode)) {
      ensurePure(s, srcNode);
    } else {
      const slot = `_n_${jsIdent(srcNode.id)}_${jsIdent(srcPin.id)}`;
      if (!s.exprCache.has(`${srcNode.id}:${srcPin.id}`)) {
        s.exprCache.set(`${srcNode.id}:${srcPin.id}`, slot);
        s.outputDecls.set(
          slot,
          `  let ${slot} = ${pooledTypeDefault(s, srcPin.type)};`,
        );
      }
    }
    const varName = s.exprCache.get(`${srcNode.id}:${srcPin.id}`);
    if (varName) {
      s.exprCache.set(key, varName);
      return varName;
    }
  }
  const lit = pinLiteral(s, node, dataPin);
  s.exprCache.set(key, lit);
  return lit;
}

/** What an unwired data input of `node` reads: its stored, catalog or type default. */
function pinLiteral(s: CodegenState, node: GraphNode, dataPin: GraphPin): string {
  const { type } = dataPin;
  return disconnectedPinLiteral(
    node,
    dataPin,
    s.options.registry,
    type.kind === "structRef" && type.guid !== "engine:TagContainer" ? () => pooledTypeDefault(s, type) : undefined,
    (literal) => poolFrozenConstant(s, literal),
    !s.hasExecuteScript,
    s.options.typeSchemas,
  );
}

/** Where a data input's value comes from, past skipped nodes (`resolveDataSource`); undefined when unwired. */
export function wiredDataSource(s: CodegenState, node: GraphNode, pinId: string): ResolvedDataSource | undefined {
  const edge = s.index.incoming(node.id, pinId);
  return edge && resolveDataSource(s.index, edge, s.shouldStrip);
}

/** The live source of a wired data input, past skipped nodes; undefined when it reads a literal or default. */
function liveSource(s: CodegenState, node: GraphNode, pinId: string): Extract<ResolvedDataSource, { kind: "live" }> | undefined {
  const source = wiredDataSource(s, node, pinId);
  return source?.kind === "live" ? source : undefined;
}

/** Combine two optional comma-expression setup fragments in order. */
function joinSetup(a?: string, b?: string): string | undefined {
  if (a && b) return `${a}, ${b}`;
  return a || b;
}

/** Box an `UnboxedVector`'s current components into an object literal (without running setup). */
function boxComponentsLiteral(vec: UnboxedVector): string {
  if (vec.kind === "vec2") return `{ x: ${vec.x}, y: ${vec.y} }`;
  if (vec.kind === "vec3") return `{ x: ${vec.x}, y: ${vec.y}, z: ${vec.z} }`;
  if (vec.kind === "rotator") return `{ pitch: ${vec.pitch}, yaw: ${vec.yaw}, roll: ${vec.roll} }`;
  return `{ x: ${vec.x}, y: ${vec.y}, z: ${vec.z}, w: ${vec.w} }`;
}

/** `vec` as one boxed value: its setup, then the object literal. */
function boxedVector(vec: UnboxedVector): string {
  return vec.setup ? `(${vec.setup}, ${boxComponentsLiteral(vec)})` : `(${boxComponentsLiteral(vec)})`;
}

/**
 * Unboxed scalar representation for `dataPin` on `node` when available:
 * - Disconnected vector/quat/color pins return numeric literals directly.
 * - Wired pure producers implementing `codegenUnboxed` return scalar expressions
 *   with zero intermediate object allocations.
 * - Tracing and breakpoint probes still emit the exact boxed value lazily when
 *   `__dbg !== null` / `__bp !== null`.
 */
function inputUnboxedExpr(s: CodegenState, node: GraphNode, dataPin: GraphPin): UnboxedVector | undefined {
  const incoming = s.index.incoming(node.id, dataPin.id);
  if (!incoming) {
    return disconnectedVectorComponents(node, dataPin, s.options.registry);
  }
  const source = resolveDataSource(s.index, incoming, s.shouldStrip);
  if (source.kind === "literal") return disconnectedVectorComponents(source.node, source.pin, s.options.registry);
  // The boxed read gives the type default.
  if (source.kind === "default") return undefined;
  const { node: srcNode, pin: srcPin } = source;
  const srcDef = s.options.registry.get(srcNode.typeId);
  if (!isPureNode(srcDef, srcNode) || !srcDef?.codegenUnboxed) return undefined;

  let vec = ensurePureUnboxed(s, srcNode, srcPin.id);
  if (!vec) return undefined;

  if (s.sharedInputNodes.has(node.id) && vec.setup) {
    vec = memoUnboxedVector(s, `in:${node.id}:${dataPin.id}`, vec);
  }

  // Non-pure (statement) consumers record traced/breakpoint reads lazily only when observing.
  if ((s.traceExecution || s.checkBreakpoints) && !isPureNode(s.options.registry.get(node.typeId), node)) {
    const ids = `${JSON.stringify(node.id)}, ${JSON.stringify(dataPin.id)}`;
    const boxed = boxComponentsLiteral(vec);
    const probes: string[] = [];
    if (s.checkBreakpoints) probes.push(`(__bp !== null && __bp.read(${ids}, ${boxed}))`);
    if (s.traceExecution) probes.push(`(__dbg !== null && __dbg.read(${ids}, ${boxed}))`);
    vec = { ...vec, setup: joinSetup(vec.setup, probes.join(", ")) };
  }
  return vec;
}

function ensurePureUnboxed(s: CodegenState, node: GraphNode, pinId: string): UnboxedVector | undefined {
  const key = `${node.id}:${pinId}`;
  if (s.unboxedCache.has(key)) return s.unboxedCache.get(key) ?? undefined;
  if (s.shouldStrip(node) || s.unboxedInProgress.has(node.id)) return undefined;
  const def = s.options.registry.get(node.typeId);
  if (!def || !isPureNode(def, node) || !def.codegenUnboxed) return undefined;

  const subjects = subjectPinsOf(node, s.options.registry, s.options.className);
  s.unboxedInProgress.add(node.id);
  let result: Record<string, UnboxedVector> | undefined;
  let subjectArgs: string[];
  let guardNames: string[];
  try {
    subjectArgs = subjects.map((subject) => inputExpression(s, node, subject.pin));
    guardNames = subjects.map(() => allocGuardTemp(s));
    const bound = new Map(subjects.map((subject, i) => [subject.pin.id, guardNames[i]!] as const));
    const boundArgs = new Map(subjectArgs.map((arg, i) => [guardNames[i]!, arg] as const));
    result = def.codegenUnboxed(makeCtx(s, node, undefined, undefined, bound, undefined, boundArgs));
  } finally {
    s.unboxedInProgress.delete(node.id);
  }
  if (!result) {
    s.unboxedCache.set(key, null);
    return undefined;
  }

  for (const [name, rawVec] of Object.entries(result)) {
    const outPin = pinForCodegen(node, name, "out");
    if (!outPin) continue;
    let vec = rawVec;
    if (subjects.length > 0) {
      const location = accessLocation(s, node);
      const binds = subjectArgs.map((arg, i) => `${guardNames[i]} = (${arg})`).join(", ");
      const report = subjects
        .map((subject, i) => {
          const g = guardNames[i];
          return `(${g} == null ? ${nullAccessCall(subject, location)} : ${g}.destroyed === true && ctx.destroyedAccess(${location}, ${g}))`;
        })
        .join(", ");
      const anyDead = guardNames.map((g) => deadReference(g)).join(" || ");
      const axes = vec.kind === "vec2" ? (["x", "y"] as const)
        : vec.kind === "vec3" ? (["x", "y", "z"] as const)
          : vec.kind === "rotator" ? (["pitch", "yaw", "roll"] as const)
            : (["x", "y", "z", "w"] as const);
      const temps = axes.map(() => allocScalarTemp(s));
      const declared = def.emptySubjectOutputs?.[outPin.id] as Record<string, number> | undefined;
      const fallbacks = axes.map((axis) => declared ? String(declared[axis]) : vec.kind === "quat" && axis === "w" ? "1" : "0");
      const deadAssigns = temps.map((t, i) => `${t} = ${fallbacks[i]}`).join(", ");
      const liveAssigns = temps.map((t, i) => `${t} = ${(vec as Record<string, string>)[axes[i]!]}`).join(", ");
      const liveBranch = vec.setup ? `(${vec.setup}, ${liveAssigns})` : `(${liveAssigns})`;
      const guardedSetup = `(${binds}, ${anyDead} ? (${report}, ${deadAssigns}) : ${liveBranch})`;
      vec = vec.kind === "vec2"
        ? { kind: "vec2", x: temps[0]!, y: temps[1]!, setup: guardedSetup }
        : vec.kind === "vec3"
          ? { kind: "vec3", x: temps[0]!, y: temps[1]!, z: temps[2]!, setup: guardedSetup }
          : vec.kind === "rotator"
            ? { kind: "rotator", pitch: temps[0]!, yaw: temps[1]!, roll: temps[2]!, setup: guardedSetup }
            : { kind: vec.kind, x: temps[0]!, y: temps[1]!, z: temps[2]!, w: temps[3]!, setup: guardedSetup };
    }
    if (s.sharedOutputs.has(`${node.id}:${outPin.id}`) && !s.pureExpressions.isConstant(node, outPin)) {
      vec = memoUnboxedVector(s, `out:${node.id}:${outPin.id}`, vec);
    }
    if (s.traceExecution) {
      const trace = `(__dbg !== null && __dbg.write(${JSON.stringify(node.id)}, ${JSON.stringify(outPin.id)}, ${boxComponentsLiteral(vec)}))`;
      vec = { ...vec, setup: joinSetup(vec.setup, trace) };
    }
    s.unboxedCache.set(`${node.id}:${outPin.id}`, vec);
  }
  return s.unboxedCache.get(key) ?? undefined;
}

function referenceExpr(s: CodegenState, node: GraphNode, pinName: string): string {
  return referenceParts(s, node, pinName).reference("");
}

/**
 * The variable wired to `pinName`: `reference(owner)` reads it (`owner` names the bound Target; "" evaluates it in
 * place), and `owner` is the Target's expression, with the variable's name, when another object's variable is wired.
 */
function referenceParts(s: CodegenState, node: GraphNode, pinName: string):
  { reference: (owner: string) => string; owner?: { expression: string; variable: string } } {
  const none = { reference: () => "null" };
  const targetPin = pinForCodegen(node, pinName, "in");
  const live = targetPin && liveSource(s, node, targetPin.id);
  const source = live?.node;
  const sourcePin = live?.pin;
  // A wildcard reference input (Set By-Ref Var) takes its type from the variable wired to it.
  const typed = targetPin?.type.kind === "resolvingWildcard" || (sourcePin && targetPin && pinTypeEquals(withoutClass(sourcePin.type), withoutClass(targetPin.type)));
  if (!source || !sourcePin || !targetPin ||
      !typed || !isWritableVariableOutput(source, sourcePin)) return none;
  // A Pass-By-Reference input forwards the reference its caller passed.
  if (isByReferenceFunctionInput(source, sourcePin)) return { reference: () => byReferenceArgument(sourcePin.name) };
  const name = String(source.properties.variableName ?? "Value").trim() || "Value";
  if (source.properties.scope === "local") {
    const local = localVariableIdent(name);
    const reference = `__ref_${local}`;
    // As `ctx.$variableReference`: whoever reads an array or Map through `get` is a second owner of it.
    const read = mayBeCowContainer(sourcePin.type) ? cowShared(s, local) : local;
    s.outputDecls.set(reference, `  const ${reference} = { identity: {}, property: ${JSON.stringify(name)}, get: () => ${read}, peek: () => ${local}, set: value => { ${local} = value; } };`);
    return { reference: () => reference };
  }
  const property = storedVariableKey(source.properties);
  const ownerPin = pinForCodegen(source, "target", "in");
  const connected = ownerPin && s.index.incoming(source.id, ownerPin.id);
  const implicitSelf = !ownerPin || (!connected && source.properties.implicitSelf === true);
  if (implicitSelf) return { reference: () => `ctx.$variableReference(null, ${JSON.stringify(property)}, true)` };
  const expression = pinExpr(s, source, ownerPin!);
  return {
    reference: (owner) => `ctx.$variableReference(${owner || expression}, ${JSON.stringify(property)}, false)`,
    owner: { expression, variable: name },
  };
}

/**
 * `ctx.ownedReference(pinName)`: the reference, and for another object's variable an expression that binds its Target
 * and the reference to entry temps and, when the reference is null, reports why at this node: a None Target as a null
 * access naming the pin and the variable, a destroyed one as a destroyed access setting the variable.
 */
function ownedReferenceExpr(s: CodegenState, node: GraphNode, pinName: string): string {
  const parts = referenceParts(s, node, pinName);
  const p = pinForCodegen(node, pinName, "in");
  if (!parts.owner || !p) return parts.reference("");
  const variable = JSON.stringify(parts.owner.variable);
  const message = emptyInputMessage(node, p, s.options.registry, s.options.className,
    `is the variable ${variable} of a Target that is None, so the node did nothing. ` +
    `Connect an object that exists to the Target of ${variable}, or check it with Is Valid first.`);
  const owner = allocGuardTemp(s);
  const reference = allocGuardTemp(s);
  const destroyed = referenceAccessLocation(s, node, p.id, parts.owner.variable);
  return `(${reference} = ${parts.reference(`(${owner} = ${parts.owner.expression})`)}, ${reference} == null && ` +
    `(${owner} == null ? ctx.nullAccess(${accessLocation(s, node)}, ${JSON.stringify(message)}) : ` +
    `${owner}.destroyed === true && ctx.destroyedAccess(${destroyed}, ${owner})), ${reference})`;
}

/**
 * The Class or local variable, or the by-reference input, that `pinName`'s value was just read from: its reference, with
 * the Target that read bound, which is not evaluated again (a Random Array Item would pick another object). Undefined
 * when the value comes from elsewhere, or is a component's property, which the engine holds.
 */
function readReferenceExpr(s: CodegenState, node: GraphNode, pinName: string): string | undefined {
  const pin = pinForCodegen(node, pinName, "in"), source = pin && liveSource(s, node, pin.id)?.node;
  if (!source || source.properties.propertyKey) return undefined;
  const parts = referenceParts(s, node, pinName);
  if (!parts.owner) {
    const reference = parts.reference("");
    return reference === "null" ? undefined : reference;
  }
  const bound = s.boundTargets.get(source.id);
  return bound && parts.reference(bound);
}

/** An input's expression, memoized per statement when its pure node feeds several outputs. */
export function inputExpression(s: CodegenState, node: GraphNode, p: GraphPin): string {
  const expression = pinExpr(s, node, p);
  if (!s.sharedInputNodes.has(node.id)) return expression;
  const source = liveSource(s, node, p.id)?.node;
  const sourceDef = source && s.options.registry.get(source.typeId);
  if (!source || !isPureNode(sourceDef, source)) {
    return expression;
  }
  const key = `in:${node.id}:${p.id}`;
  // Another output of the node may read the input unboxed (`inputUnboxedExpr`): both read that one evaluation.
  if (sourceDef?.codegenUnboxed) inputUnboxedExpr(s, node, p);
  const vec = s.memoUnboxedByKey.get(key);
  return memoExpression(s, key, vec ? boxedVector(vec) : expression);
}

/**
 * A pure node's output expression, recording the value each time a consumer evaluates it. The
 * wrapper evaluates `expression` exactly where it already ran, so a pure node is never evaluated
 * an extra time and a chain of pure nodes records every link of it.
 */
function tracedPureOutput(s: CodegenState, node: GraphNode, p: GraphPin, expression: string): string {
  if (!s.traceExecution) return expression;
  const text = tracedText(s, p);
  return `__dw(__dbg, ${JSON.stringify(node.id)}, ${JSON.stringify(p.id)}, ${expression}${text ? `, ${text}` : ""})`;
}

/** The function that gives the debugger the paths of the tags in a pin's value, if it can hold any. */
export function tracedText(s: CodegenState, p: GraphPin): string | undefined {
  return tagTextFunction(p.type, (source) => { if (!s.hoisted.some((chunk) => chunk.source === source)) s.hoisted.push({ nodeId: "", source }); });
}

/**
 * A node that runs records what it read from a wired data input, and checks it against the node's
 * breakpoint. A pure node records its outputs instead (`tracedPureOutput`); what flowed into its
 * inputs is what their sources produced, and an unwired input shows its literal on the node.
 */
export function tracedRead(s: CodegenState, node: GraphNode, p: GraphPin, expression: string): string {
  if ((!s.traceExecution && !s.checkBreakpoints) || isPureNode(s.options.registry.get(node.typeId), node)) return expression;
  const edge = s.index.incoming(node.id, p.id);
  if (!edge || !s.index.node(edge.sourceNodeId)) return expression;
  const ids = `${JSON.stringify(node.id)}, ${JSON.stringify(p.id)}`;
  const checked = s.checkBreakpoints ? `__bv(__bp, ${ids}, ${expression})` : expression;
  const text = s.traceExecution ? tracedText(s, p) : undefined;
  return s.traceExecution ? `__dv(__dbg, ${ids}, ${checked}${text ? `, ${text}` : ""})` : checked;
}

/** What the chain that runs a node offers it for running its own outputs (compile-exec-chain). */
export interface NodeOutputs {
  run(expression: string, pinId: string): void;
  runOne(expression: string, truePin: string, falsePin: string): void;
  fork(expression: string, pinId: string): string;
  join(fork: string): void;
  waitBeside(expression: string, waited: string, now: string): void;
  returnValue(expression: string): void;
  select(expression: string, outputs: readonly { literal: string; pinId: string }[], otherwise: string): void;
  enteredBy: string | undefined;
}

/**
 * `bound` names the variables that already hold a node's subject inputs.
 * `boundArgs` gives a pure node's bound names their expressions: a shared
 * value is memoized outside the guard that binds them.
 */
export function makeCtx(s: CodegenState, node: GraphNode, continuation?: (expression: string) => void,
  branch?: (expression: string, truePin: string, falsePin: string) => void,
  bound?: ReadonlyMap<string, string>,
  outputs?: NodeOutputs,
  boundArgs?: ReadonlyMap<string, string>,
  usedOutputs?: Set<string>): CodegenContext {
  // Every node's code generation starts here, so whatever reaches the module is recorded.
  const definition = s.options.registry.get(node.typeId);
  const trustGate = trustGateOf(definition, node);
  if (trustGate && definition) s.trustGatedNodes.set(node.id, { nodeId: node.id, kind: trustGate, title: definition.title });
  let loopCheckedThisNode = false;
  return {
    graph: s.graph,
    node,
    indent: "  ",
    input(pinName) {
      const p = pinForCodegen(node, pinName, "in");
      if (!p) return "undefined";
      // A bound subject was recorded where it was bound; every other wired read is recorded here.
      return bound?.get(p.id) ?? tracedRead(s, node, p, inputExpression(s, node, p));
    },
    inputUnboxed(pinName) {
      const p = pinForCodegen(node, pinName, "in");
      if (!p || bound?.has(p.id)) return undefined;
      return inputUnboxedExpr(s, node, p);
    },
    isWired(pinId) { return s.index.incoming(node.id, pinId) !== undefined; },
    isOutputWired(pinId) {
      if (s.traceExecution || s.checkBreakpoints) return true;
      return s.index.outgoing(node.id).some((edge) => edge.sourcePinId === pinId);
    },
    hasOutputConsumer(pinId) {
      return s.index.outgoing(node.id).some((edge) => edge.sourcePinId === pinId);
    },
    poolConstant(literal) { return poolFrozenConstant(s, literal); },
    defaultLiteral(type) { return typeDefault(s, type); },
    fieldDefaultLiteral(guid, name) { return structFieldDefaultLiteral(guid, name, s.options.typeSchemas); },
    allocTemp() { return allocScalarTemp(s); },
    mustShareContainer: s.sharedContainerReads.has(node.id),
    onlyLooksAtContainer: s.lookingContainerReads.has(node.id),
    reference(pinName) { return referenceExpr(s, node, pinName); },
    ownedReference(pinName) { return ownedReferenceExpr(s, node, pinName); },
    readReference(pinName) { return readReferenceExpr(s, node, pinName); },
    shared(expression) {
      // With one wired output there is nothing to share.
      if (!s.sharedInputNodes.has(node.id)) return expression;
      // The memo is evaluated lazily, inside the guard, so it may read the subject again.
      const unbound = boundArgs?.size
        ? expression.replace(/\b__s\d+\b/g, (name) => boundArgs.get(name) ?? name)
        : expression;
      return memoExpression(s, `shared:${node.id}:${unbound}`, unbound);
    },
    sharedResult(expression) {
      if (!s.sharedInputNodes.has(node.id)) return () => expression;
      const unbound = boundArgs?.size
        ? expression.replace(/\b__s\d+\b/g, (name) => boundArgs.get(name) ?? name)
        : expression;
      const read = memoResultExpression(s, `result:${node.id}:${unbound}`, unbound);
      const outputs = node.pins.filter((entry) => entry.direction === "out" && entry.kind === "data").map((entry) => entry.id);
      return (outputId) => read(1 << Math.max(0, outputs.indexOf(outputId)));
    },
    continueIf(expression) { continuation?.(expression); },
    branch(expression, truePin, falsePin) { branch?.(expression, truePin, falsePin); },
    ...(outputs ? {
      runOutputIf(expression: string, pinId: string) { outputs.run(expression, pinId); },
      runOneOutput(expression: string, truePin: string, falsePin: string) { outputs.runOne(expression, truePin, falsePin); },
      forkOutputIf(expression: string, pinId: string) { return outputs.fork(expression, pinId); },
      joinOutput(fork: string) { outputs.join(fork); },
      waitBeside(expression: string, waited: string, now: string) { outputs.waitBeside(expression, waited, now); },
      returnValue(expression: string) { outputs.returnValue(expression); },
      selectOutput(expression: string, cases: readonly { literal: string; pinId: string }[], otherwise: string) { outputs.select(expression, cases, otherwise); },
      enteredBy: outputs.enteredBy,
    } : {}),
    inputType(pinName) {
      const p = pinForCodegen(node, pinName, "in");
      return p ? wiredSourceType(s.index, node, p.id, s.shouldStrip) : undefined;
    },
    reportEmpty(pinName, tail) {
      const p = pinForCodegen(node, pinName, "in");
      const message = p ? emptyInputMessage(node, p, s.options.registry, s.options.className, tail) : tail;
      return `ctx.nullAccess(${accessLocation(s, node)}, ${JSON.stringify(message)})`;
    },
    output(pinName) {
      const p = pinForCodegen(node, pinName, "out");
      const slotKey = p?.id ?? pinName;
      if (p) usedOutputs?.add(p.id);
      const name = `_n_${jsIdent(node.id)}_${jsIdent(slotKey)}`;
      if (p) s.exprCache.set(`${node.id}:${p.id}`, name);
      return name;
    },
    emit(statement, anchorNodeId) {
      const anchor = {
        column: 1,
        assetGuid: s.options.assetGuid,
        graphId: s.graph.id,
        nodeId: anchorNodeId ?? node.id,
      };
      if (s.instrumentLoops && !loopCheckedThisNode) {
        loopCheckedThisNode = true;
        emitBody(s, `  ${loopCheck(s, anchor.nodeId)}`, anchor);
      }
      emitBody(s, `  ${statement}`, anchor);
    },
    hoist(source, bodyAnchors) {
      // Only an authored body can loop without end, and only its function takes `ctx`: a guard
      // in a module-scope helper would name a `ctx` that is not in scope there.
      const next = s.instrumentLoops && (bodyAnchors?.length ?? 0) > 0
        ? instrumentJsLoops(source, loopCheck(s, node.id, false))
        : source;
      if (s.hoisted.some((chunk) => chunk.source === next)) return;
      s.hoisted.push({ source: next, nodeId: node.id, bodyAnchors });
    },
    requestAsync() {
      s.isAsync = true;
      s.waits.add(node.id);
    },
    isLatentFunction: s.options.isLatentFunction,
    isLatentInterfaceCall: s.options.isLatentInterfaceCall,
    transformScriptBody: s.options.transformScriptBody,
  };
}

export function ensurePure(s: CodegenState, node: GraphNode) {
  if (s.shouldStrip(node) || s.pureInProgress.has(node.id)) return;
  const def = s.options.registry.get(node.typeId);
  if (!def || !isPureNode(def, node)) return;
  if (
    node.pins.some(
      (p) =>
        p.direction === "out" &&
        p.kind === "data" &&
        s.exprCache.has(`${node.id}:${p.id}`),
    )
  ) {
    return;
  }
  const subjects = subjectPinsOf(node, s.options.registry, s.options.className);
  s.pureInProgress.add(node.id);
  let result: ReturnType<typeof def.codegen>;
  let subjectArgs: string[];
  let guardNames: string[];
  try {
    // Read in progress: a pure cycle through a subject input ends here.
    subjectArgs = subjects.map((subject) => inputExpression(s, node, subject.pin));
    guardNames = subjects.map(() => allocGuardTemp(s));
    const target = subjects.findIndex((subject) => subject.pin.id === "target");
    if (target >= 0) s.boundTargets.set(node.id, guardNames[target]!);
    const bound = new Map(subjects.map((subject, i) => [subject.pin.id, guardNames[i]!] as const));
    const boundArgs = new Map(subjectArgs.map((arg, i) => [guardNames[i]!, arg] as const));
    result = def.codegen(makeCtx(s, node, undefined, undefined, bound, undefined, boundArgs));
  } finally {
    s.pureInProgress.delete(node.id);
  }
  if (result && typeof result === "object") {
    for (const [name, expr] of Object.entries(result)) {
      const outPin = pinForCodegen(node, name, "out");
      if (!outPin) continue;
      const guarded = subjects.length > 0
        ? guardPureExpression(subjects, subjectArgs, expr, emptySubjectOutput(s, node, outPin), accessLocation(s, node), guardNames)
        : expr;
      // An output several wires read is evaluated once per statement, as the inputs of a node
      // with several outputs are: every reader of one exec node sees one value (a Random Float
      // wired to both inputs of an Add is one number), and a chain that fans out and joins again
      // costs one evaluation per node instead of one per path. A constant needs no memo, and
      // neither does a plain read (`ctx.deltaSeconds`, an output slot), which costs less.
      const memoized = s.sharedOutputs.has(`${node.id}:${outPin.id}`) &&
        !PLAIN_READ.test(guarded) && !s.pureExpressions.isConstant(node, outPin);
      // A reader of the unboxed components shares that evaluation, so a Random behind it draws once for both.
      if (memoized && def.codegenUnboxed) ensurePureUnboxed(s, node, outPin.id);
      const vec = memoized ? s.memoUnboxedByKey.get(`out:${node.id}:${outPin.id}`) : undefined;
      const read = vec ? boxedVector(vec) : guarded;
      const value = s.keptOutputs.has(`${node.id}:${outPin.id}`) ? cowCopied(s, outPin.type, read)
        : s.fannedOutContainers.has(`${node.id}:${outPin.id}`) ? cowShared(s, read) : read;
      const expression = memoized
        ? memoExpression(s, `out:${node.id}:${outPin.id}`, value)
        : s.pureExpressions.expression(node, outPin, value);
      s.exprCache.set(`${node.id}:${outPin.id}`, tracedPureOutput(s, node, outPin, expression));
    }
  }
}

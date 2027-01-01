import type { GraphNode, GraphPin } from "./ir";
import type { CompileAnchor } from "./compile-types";
import { isPureNode, type CodegenContext, type NodeDefinition } from "./node-registry";
import { jsIdent } from "./compile-events";
import { deadReference, reportDeadReference, subjectPinsOf } from "./compile-pin-values";
import { accessLocation, cowShared, emitBody, pooledTypeDefault, traceProbe, type CodegenState } from "./compile-codegen-state";
import { emptySubjectOutput, ensurePure, inputExpression, makeCtx, tracedRead, tracedText, type NodeOutputs } from "./compile-expressions";

/** An exec node runs: the followed instance records it, and a breakpoint on it stops the session. */
export function emitExecProbes(s: CodegenState, nodeId: string): void {
  const id = JSON.stringify(nodeId);
  if (s.traceExecution) emitBody(s, traceProbe(`__dbg.exec(${id})`));
  if (s.checkBreakpoints) {
    emitBody(s, `  if (__bp !== null && __bp.has(${id})) __bp.hit(${id}, ${JSON.stringify(s.entryNodeId)}, ctx.self);`);
  }
}

/**
 * Evaluates a statement node's subject inputs once and logs each null one. The
 * node's statements run only when none is null; otherwise its data outputs read
 * their declared `emptySubjectOutputs`, else their defaults. Returns the context for the node's codegen and, for a node
 * with subjects, the condition under which it runs.
 */
export function emitStatementNode(
  s: CodegenState,
  node: GraphNode,
  def: NodeDefinition,
  flow?: {
    continuation: (expression: string) => void;
    branch: (expression: string, truePin: string, falsePin: string) => void;
    outputs?: NodeOutputs;
  },
): { ctx: CodegenContext; condition?: string } {
  const anchor = { column: 1, assetGuid: s.options.assetGuid, graphId: s.graph.id, nodeId: node.id };
  const subjects = subjectPinsOf(node, s.options.registry, s.options.className);
  const bound = new Map<string, string>();
  for (const subject of subjects) {
    const slot = `__s_${jsIdent(node.id)}_${jsIdent(subject.pin.id)}`;
    bound.set(subject.pin.id, slot);
    s.outputDecls.set(slot, `  let ${slot};`);
    emitBody(s, `  ${slot} = ${tracedRead(s, node, subject.pin, inputExpression(s, node, subject.pin))};`, anchor);
  }
  for (const subject of subjects) {
    emitBody(s, `  ${reportDeadReference(subject, bound.get(subject.pin.id)!, accessLocation(s, node))}`, anchor);
  }
  const usedOutputs = new Set<string>();
  const condition = def.runsWithoutSubject ? "" : subjects.map((subject) => `!${deadReference(bound.get(subject.pin.id)!)}`).join(" && ");
  // A started chain waits only for live subjects, and the outputs the node runs after it go on without them.
  const outputs = flow?.outputs && condition ? {
    ...flow.outputs,
    fork: (expression: string, pinId: string) => {
      endGuard();
      return flow.outputs!.fork(`${condition} && (${expression})`, pinId);
    },
    waitBeside: (expression: string, waited: string, now: string) => {
      endGuard();
      flow.outputs!.waitBeside(`${condition} && (${expression})`, waited, now);
    },
  } : flow?.outputs;
  const ctx = makeCtx(s, node, flow?.continuation, flow?.branch, bound, outputs, undefined, usedOutputs);
  if (def.latent && (def.latentOutput === undefined ||
    s.index.outgoing(node.id).some((edge) => edge.sourcePinId === def.latentOutput))) ctx.requestAsync();
  if (!condition) {
    def.codegen(ctx);
    shareFannedOutContainers(s, node, ctx, anchor);
    declareDataOuts(s, node, ctx, usedOutputs);
    emitOutputProbe(s, node, ctx);
    return { ctx };
  }
  let guarded = true;
  const settleOutputs = () => {
    shareFannedOutContainers(s, node, ctx, anchor);
    declareDataOuts(s, node, ctx, usedOutputs);
  };
  const closeGuard = () => {
    guarded = false;
    if (s.body.length === start) {
      // The node emitted nothing of its own (its work is a continuation or a started chain): no empty block.
      s.body.pop();
      return;
    }
    const resets = node.pins
      .filter((pin) => pin.kind === "data" && pin.direction === "out" && s.outputDecls.has(ctx.output(pin.id)))
      .map((pin) => `    ${ctx.output(pin.id)} = ${emptySubjectOutput(s, node, pin)};`);
    if (resets.length > 0) {
      emitBody(s, "  } else {", anchor);
      for (const reset of resets) emitBody(s, reset, anchor);
    }
    emitBody(s, "  }", anchor);
  };
  const endGuard = () => {
    if (!guarded) return;
    settleOutputs();
    closeGuard();
  };
  emitBody(s, `  if (${condition}) {`, anchor);
  const start = s.body.length;
  def.codegen(ctx);
  if (guarded) {
    settleOutputs();
    closeGuard();
  } else {
    // An output the node first names after its fork still needs its declaration.
    declareDataOuts(s, node, ctx, usedOutputs);
  }
  emitOutputProbe(s, node, ctx);
  return { ctx, condition };
}

/**
 * An event, or a function's entry, hands its chain values that no statement of its own makes: it records each as it runs,
 * whether a wire reads it or not, and checks it against a breakpoint on it. (A node that reads one records it there too.)
 */
export function emitEntryOutputProbe(s: CodegenState, node: GraphNode): void {
  if ((!s.traceExecution && !s.checkBreakpoints) || !isPureNode(s.options.registry.get(node.typeId), node)) return;
  ensurePure(s, node);
  const id = JSON.stringify(node.id);
  const writes = node.pins.flatMap((pin) => {
    const expression = pin.kind === "data" && pin.direction === "out" ? s.exprCache.get(`${node.id}:${pin.id}`) : undefined;
    if (expression === undefined) return [];
    // The expression itself reports to a followed instance's trace.
    return [s.checkBreakpoints
      ? `{ const value = ${expression}; if (__bp !== null && __bp.has(${id})) __bp.write(${id}, ${JSON.stringify(pin.id)}, value); }`
      : `${expression};`];
  });
  if (writes.length === 0) return;
  const observed = [
    ...s.traceExecution ? ["__dbg !== null"] : [],
    ...s.checkBreakpoints ? [`(__bp !== null && __bp.has(${id}))`] : [],
  ].join(" || ");
  emitBody(s, `  if (${observed}) { ${writes.join(" ")} }`);
}

/** A container output that several wires read is marked shared once the node has written it. */
function shareFannedOutContainers(
  s: CodegenState,
  node: GraphNode,
  ctx: CodegenContext,
  anchor: Omit<CompileAnchor, "line">,
): void {
  for (const p of node.pins) {
    if (p.kind !== "data" || p.direction !== "out" || !s.fannedOutContainers.has(`${node.id}:${p.id}`)) continue;
    const slot = ctx.output(p.id);
    emitBody(s, `  ${slot} = ${cowShared(s, slot)};`, anchor);
  }
}

/** Records every data output of `node` once its statements have run, and checks it against the node's breakpoint. */
export function emitOutputProbe(s: CodegenState, node: GraphNode, ctx: CodegenContext) {
  if (!s.traceExecution && !s.checkBreakpoints) return;
  const outs = node.pins.filter((p) => p.kind === "data" && p.direction === "out");
  if (outs.length === 0) return;
  const writes = (target: string, value: (p: GraphPin) => string) => outs.map((p) =>
    `${target}.write(${JSON.stringify(node.id)}, ${JSON.stringify(p.id)}, ${value(p)});`).join(" ");
  const shown = (p: GraphPin) => {
    const text = tracedText(s, p);
    return text ? `${text}(${ctx.output(p.id)})` : ctx.output(p.id);
  };
  if (s.traceExecution) emitBody(s, `  if (__dbg !== null) { ${writes("__dbg", shown)} }`);
  if (s.checkBreakpoints) emitBody(s, `  if (__bp !== null && __bp.has(${JSON.stringify(node.id)})) { ${writes("__bp", (p) => ctx.output(p.id))} }`);
}

export function declareDataOuts(
  s: CodegenState,
  node: GraphNode,
  ctx: CodegenContext,
  usedOutputs?: ReadonlySet<string>,
) {
  const observeAll = s.traceExecution || s.checkBreakpoints;
  const wiredPins = observeAll
    ? null
    : new Set(s.index.outgoing(node.id).map((edge) => edge.sourcePinId));
  for (const p of node.pins) {
    if (p.kind !== "data" || p.direction !== "out") continue;
    if (!observeAll && usedOutputs && !usedOutputs.has(p.id) && !wiredPins!.has(p.id)) {
      continue;
    }
    const name = ctx.output(p.id);
    if (!s.outputDecls.has(name)) {
      s.outputDecls.set(
        name,
        `  let ${name} = ${pooledTypeDefault(s, p.type)};`,
      );
    }
  }
}

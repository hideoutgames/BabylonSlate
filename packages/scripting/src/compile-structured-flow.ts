import type { GraphNode } from "./ir";
import { findPin } from "./ir";
import { flowSwitchCaseValueFromPinId } from "./flow-switch-pins";
import {
  isFlowSwitchMeta,
  isLoopMeta,
  type StructuredFlowMeta,
} from "./structured-flow";
import { jsIdent } from "./compile-events";
import {
  entryPinMatches,
  execSuccessorEdges,
  type ExecTarget,
} from "./compile-graph-index";
import {
  cowShared,
  emitBody,
  emitJump,
  epochFragment,
  inChain,
  isLoopBodyReadOnlyFor,
  loopCheck,
  ownRegion,
  trackEpochFragment,
  type BodyLine,
  emitComment,
  type CodegenState,
  type ExecPath,
  type EmitAlong,
} from "./compile-codegen-state";
import { withChains } from "./compile-exec-chains";
import { mayLoseItsWait, waitsAlong } from "./compile-exec-merges";
import { makeCtx, wiredDataSource } from "./compile-expressions";
import { mayBeCowContainer } from "./cow-helpers";
import { declareDataOuts, emitOutputProbe } from "./compile-statements";

/**
 * Reads an element, key or value out of the iterated container: shared when the pin can hold an
 * array or Map, which stays reachable from the container.
 */
function elementRead(s: CodegenState, node: GraphNode, pinId: string): (expression: string) => string {
  return mayBeCowContainer(findPin(node, pinId)?.type) ? (expression) => cowShared(s, expression) : (expression) => expression;
}

/**
 * Emits a loop's body inside a frame a Break can leave. Every loop opens one; the
 * frame takes a label only when a Break in the body uses it, so a loop without
 * Break compiles to an unlabelled native loop.
 */
function loopBody(s: CodegenState, opening: BodyLine, targets: ExecTarget[], visited: ExecPath, along: EmitAlong): void {
  s.loopStack.push({ opening, fork: s.forks.length, chains: s.chains! });
  // A Break before the first output that waits has to know of it: the pass may reach both.
  const mayWait = s.hasOutputsInOrder && targets.some((edge) => waitsAlong(s, edge, visited));
  ownRegion(s, () => withChains(s, visited, along, mayWait, () => along(s, targets, visited)));
  s.loopStack.pop();
}

/**
 * Keeps what a loop has yet to visit alive while its body waits: `line` declares its copy `name`, which only the loop's
 * own block sees. Called once the body is emitted.
 */
function holdSnapshot(s: CodegenState, line: BodyLine, name: string): void {
  if (!s.isAsync) return;
  if (inChain(s)) {
    // Chains that run at once can each be in this loop, with a copy of their own.
    line.text += ` const ${name}_hold = ctx.holdFrame?.(() => [${name}]); try {`;
    emitBody(s, `    } finally { ${name}_hold?.(); }`);
    return;
  }
  s.outputDecls.set(`${name}_held`, `  let ${name}_held;`);
  line.text = line.text.replace(`${name} =`, () => `${name} = ${name}_held =`);
}

/**
 * A switch's wired cases as an `if` chain over its value, then Default. The
 * value is read once into a local, so every case tests the same one: a Random
 * Int wired to it draws a single number.
 */
export function emitSwitchCases(
  s: CodegenState,
  node: GraphNode,
  valueExpr: string,
  cases: readonly { pinId: string; literal: string }[],
  defaultTargets: ExecTarget[],
  visited: ExecPath,
  along: EmitAlong,
): void {
  const anchor = { column: 1, assetGuid: s.options.assetGuid, graphId: s.graph.id, nodeId: node.id };
  if (cases.length === 0) {
    along(s, defaultTargets, visited);
    return;
  }
  const value = `__switch_${jsIdent(node.id)}`;
  emitBody(s, `  {`, anchor);
  emitBody(s, `  const ${value} = ${valueExpr};`, anchor);
  cases.forEach((entry, index) => {
    emitBody(s, `  ${index === 0 ? "if" : "} else if"} (${value} === ${entry.literal}) {`, anchor);
    along(s, execSuccessorEdges(s.index, node.id, entry.pinId), visited);
  });
  if (defaultTargets.length > 0) {
    emitBody(s, `  } else {`, anchor);
    along(s, defaultTargets, visited);
  }
  emitBody(s, `  }`, anchor);
  emitBody(s, `  }`, anchor);
}

export function emitFlowSwitch(
  s: CodegenState,
  node: GraphNode,
  meta: StructuredFlowMeta,
  visited: ExecPath,
  along: EmitAlong,
): boolean {
  if (!isFlowSwitchMeta(meta)) return false;
  const ctx = makeCtx(s, node);
  const anchor = {
    column: 1,
    assetGuid: s.options.assetGuid,
    graphId: s.graph.id,
    nodeId: node.id,
  };
  const cases = node.pins.filter(
    (pin) =>
      pin.kind === "exec" &&
      pin.direction === "out" &&
      flowSwitchCaseValueFromPinId(pin.id) !== undefined,
  );
  const wiredCases = cases.filter(
    (pin) => execSuccessorEdges(s.index, node.id, pin.id).length > 0,
  );
  const defaultTargets = execSuccessorEdges(s.index, node.id, meta.defaultPin);
  if (wiredCases.length === 0 && defaultTargets.length === 0) {
    emitComment(s, `${node.typeId} ${node.id}: no exec outs`, anchor);
    return true;
  }
  emitSwitchCases(
    s,
    node,
    ctx.input(meta.valuePin),
    // A listed case never falls to Default, wired or not; without Default only the wired ones matter.
    (defaultTargets.length > 0 ? cases : wiredCases).map((pin) => {
      const raw = flowSwitchCaseValueFromPinId(pin.id) ?? pin.name;
      return {
        pinId: pin.id,
        literal: meta.kind === "switchOnInt" ? String(Number(raw)) : JSON.stringify(raw),
      };
    }),
    defaultTargets,
    visited,
    along,
  );
  return true;
}

export function emitStructuredFlow(
  s: CodegenState,
  node: GraphNode,
  meta: StructuredFlowMeta,
  visited: ExecPath,
  entryPinId: string | undefined,
  along: EmitAlong,
): boolean {
  const ctx = makeCtx(s, node);
  const anchor = {
    column: 1,
    assetGuid: s.options.assetGuid,
    graphId: s.graph.id,
    nodeId: node.id,
  };

  if (meta.kind === "break") {
    // Leaves the nearest enclosing loop of any kind once its pass is over; its Completed runs next.
    // Outside one the validator reports flow.break_outside_loop; a bare
    // `break;` would stop the module from parsing.
    const loop = s.loopStack.at(-1);
    if (!loop) {
      emitComment(s, `flow.break ${node.id}: not inside a loop`, anchor);
      return true;
    }
    if (loop.label === undefined) {
      loop.label = `__loop_${s.nextLabel++}`;
      loop.opening.text = `  ${loop.label}: ${loop.opening.text.trimStart()}`;
    }
    emitJump(s, { keyword: "break", label: loop.label, fork: loop.fork, chains: loop.chains }, anchor);
    return true;
  }

  if (meta.kind === "whileLoop") {
    const conditionExpr = ctx.input(meta.conditionPin);
    // Each condition check is a statement of its own.
    const epochCondition = `(__stmt++, ${conditionExpr})`;
    const opening = emitBody(s, `  while (${epochFragment(s, epochCondition, conditionExpr)}) {`, anchor);
    trackEpochFragment(s, opening, epochCondition, conditionExpr);
    const guard = emitBody(s, "", anchor), body = execSuccessorEdges(s.index, node.id, meta.loopBodyPin);
    if (s.instrumentLoops) guard.text = `    ${loopCheck(s, anchor.nodeId)}`;
    loopBody(s, opening, body, visited, along);
    // Which Calls in the body wait is known now.
    if (!s.instrumentLoops && mayLoseItsWait(s, body)) guard.text = `    ${loopCheck(s, anchor.nodeId)}`;
    emitBody(s, `  }`, anchor);
    along(s, execSuccessorEdges(s.index, node.id, meta.completedPin), visited);
    return true;
  }

  if (isLoopMeta(meta)) {
    declareDataOuts(s, node, ctx);
    const indexSlot = ctx.output(meta.indexPin);
    if (meta.kind === "forLoop") {
      const firstExpr = ctx.input(meta.firstIndexPin);
      const lastExpr = ctx.input(meta.lastIndexPin);
      const iter = `__i_${jsIdent(node.id)}`;
      const bound = "__loopBound";
      const isSafeIntLiteral = (expr: string): boolean =>
        /^-?\d+$/.test(expr) && Number.isSafeInteger(Number(expr));
      const firstIsLiteral = isSafeIntLiteral(firstExpr);
      const lastIsLiteral = isSafeIntLiteral(lastExpr);
      const lastSource = wiredDataSource(s, node, meta.lastIndexPin);
      const lastIsInvariant = lastSource?.kind !== "live" || s.pureExpressions.isConstant(lastSource.node, lastSource.pin);
      if (!firstIsLiteral || !lastIsLiteral) {
        // Like `| 0` without the int32 wrap: Int pins carry safe integers.
        // A non-finite bound (Int division by zero) is 0, not an endless loop.
        // A module helper, so running the loop builds no function.
        ctx.hoist("var __loopBound = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : 0; };");
      }
      const firstBound = firstIsLiteral ? firstExpr : `${bound}(${firstExpr})`;
      const lastBound = lastIsLiteral ? lastExpr : `${bound}(${lastExpr})`;
      emitBody(s, `  {`, anchor);
      let opening: BodyLine;
      if (lastIsInvariant) {
        if (lastIsLiteral) {
          opening = emitBody(
            s,
            `    for (let ${iter} = ${firstBound}; ${iter} <= ${lastBound}; ${iter}++) {`,
            anchor,
          );
        } else {
          const lastSlot = `__last_${jsIdent(node.id)}`;
          opening = emitBody(
            s,
            `    for (let ${iter} = ${firstBound}, ${lastSlot} = ${lastBound}; ${iter} <= ${lastSlot}; ${iter}++) {`,
            anchor,
          );
        }
      } else {
        // The first Last Index check shares the For Loop's statement with
        // First Index; each later check is a statement of its own.
        const epochUpdate = `${iter}++, __stmt++) {`;
        const plainUpdate = `${iter}++) {`;
        opening = emitBody(
          s,
          `    for (let ${iter} = ${firstBound}; ${iter} <= ${lastBound}; ${epochFragment(s, epochUpdate, plainUpdate)}`,
          anchor,
        );
        trackEpochFragment(s, opening, epochUpdate, plainUpdate);
      }
      if (s.instrumentLoops) emitBody(s, `      ${loopCheck(s, anchor.nodeId)}`, anchor);
      emitBody(s, `      ${indexSlot} = ${iter};`, anchor);
      emitOutputProbe(s, node, ctx);
      loopBody(s, opening, execSuccessorEdges(s.index, node.id, meta.loopBodyPin), visited, along);
      emitBody(s, `    }`, anchor);
      emitBody(s, `  }`, anchor);
    } else if (meta.kind === "forEach") {
      const arrayExpr = meta.items
        ? (ctx.poolConstant?.(JSON.stringify(meta.items(node.properties))) ?? JSON.stringify(meta.items(node.properties)))
        : ctx.input(meta.arrayPin);
      const elementSlot = ctx.output(meta.elementPin);
      const element = elementRead(s, node, meta.elementPin);
      const source = `__src_${jsIdent(node.id)}`;
      const iter = `__i_${jsIdent(node.id)}`;
      // A fixed list is a module constant nothing in the body can change.
      const readOnly = meta.items !== undefined || isLoopBodyReadOnlyFor(s, node, meta.loopBodyPin, meta.arrayPin);
      emitBody(s, `  {`, anchor);
      emitBody(s, `    const ${source} = ${arrayExpr};`, anchor);
      if (readOnly) {
        const len = `__len_${jsIdent(node.id)}`;
        emitBody(s, `    if (Array.isArray(${source})) {`, anchor);
        emitBody(s, `      const ${len} = ${source}.length;`, anchor);
        const opening = emitBody(
          s,
          `      for (let ${iter} = 0; ${iter} < ${len}; ${iter}++) {`,
          anchor,
        );
        if (s.instrumentLoops) emitBody(s, `        ${loopCheck(s, anchor.nodeId)}`, anchor);
        emitBody(s, `        ${indexSlot} = ${iter};`, anchor);
        emitBody(s, `        ${elementSlot} = ${element(`${source}[${iter}]`)};`, anchor);
        emitOutputProbe(s, node, ctx);
        loopBody(s, opening, execSuccessorEdges(s.index, node.id, meta.loopBodyPin), visited, along);
        emitBody(s, `      }`, anchor);
        emitBody(s, `    }`, anchor);
      } else {
        const snap = `__snap_${jsIdent(node.id)}`;
        const snapshot = emitBody(
          s,
          `    const ${snap} = Array.isArray(${source}) ? ${source}.slice() : [];`,
          anchor,
        );
        const opening = emitBody(
          s,
          `    for (let ${iter} = 0; ${iter} < ${snap}.length; ${iter}++) {`,
          anchor,
        );
        if (s.instrumentLoops) emitBody(s, `      ${loopCheck(s, anchor.nodeId)}`, anchor);
        emitBody(s, `      ${indexSlot} = ${iter};`, anchor);
        emitBody(s, `      ${elementSlot} = ${element(`${snap}[${iter}]`)};`, anchor);
        emitOutputProbe(s, node, ctx);
        loopBody(s, opening, execSuccessorEdges(s.index, node.id, meta.loopBodyPin), visited, along);
        emitBody(s, `    }`, anchor);
        holdSnapshot(s, snapshot, snap);
      }
      emitBody(s, `  }`, anchor);
    } else if (meta.kind === "forEachMap") {
      const mapExpr = ctx.input(meta.mapPin);
      const keySlot = ctx.output(meta.keyPin);
      const valueSlot = ctx.output(meta.valuePin);
      const key = elementRead(s, node, meta.keyPin);
      const value = elementRead(s, node, meta.valuePin);
      const iter = `__i_${jsIdent(node.id)}`;
      const readOnly = isLoopBodyReadOnlyFor(s, node, meta.loopBodyPin, meta.mapPin);
      emitBody(s, `  {`, anchor);
      if (readOnly) {
        const source = `__src_${jsIdent(node.id)}`;
        const keyVar = `__k_${jsIdent(node.id)}`;
        const valVar = `__v_${jsIdent(node.id)}`;
        emitBody(s, `    const ${source} = ${mapExpr};`, anchor);
        emitBody(s, `    if (${source} instanceof Map) {`, anchor);
        emitBody(s, `      let ${iter} = 0;`, anchor);
        const opening = emitBody(
          s,
          `      for (const [${keyVar}, ${valVar}] of ${source}) {`,
          anchor,
        );
        if (s.instrumentLoops) emitBody(s, `        ${loopCheck(s, anchor.nodeId)}`, anchor);
        emitBody(s, `        ${indexSlot} = ${iter}++;`, anchor);
        emitBody(s, `        ${keySlot} = ${key(keyVar)};`, anchor);
        emitBody(s, `        ${valueSlot} = ${value(valVar)};`, anchor);
        emitOutputProbe(s, node, ctx);
        loopBody(s, opening, execSuccessorEdges(s.index, node.id, meta.loopBodyPin), visited, along);
        emitBody(s, `      }`, anchor);
        emitBody(s, `    }`, anchor);
      } else {
        const snap = `__snap_${jsIdent(node.id)}`;
        // The loop walks a copy, so its body may change the Map. A Map is copied once, not twice.
        ctx.hoist("var __mapEntries = (m) => m instanceof Map ? [...m] : [...new Map(m ?? [])];");
        const snapshot = emitBody(
          s,
          `    const ${snap} = __mapEntries(${mapExpr});`,
          anchor,
        );
        const opening = emitBody(
          s,
          `    for (let ${iter} = 0; ${iter} < ${snap}.length; ${iter}++) {`,
          anchor,
        );
        if (s.instrumentLoops) emitBody(s, `      ${loopCheck(s, anchor.nodeId)}`, anchor);
        emitBody(s, `      ${indexSlot} = ${iter};`, anchor);
        emitBody(s, `      ${keySlot} = ${key(`${snap}[${iter}][0]`)};`, anchor);
        emitBody(s, `      ${valueSlot} = ${value(`${snap}[${iter}][1]`)};`, anchor);
        emitOutputProbe(s, node, ctx);
        loopBody(s, opening, execSuccessorEdges(s.index, node.id, meta.loopBodyPin), visited, along);
        emitBody(s, `    }`, anchor);
        holdSnapshot(s, snapshot, snap);
      }
      emitBody(s, `  }`, anchor);
    }
    along(s, execSuccessorEdges(s.index, node.id, meta.completedPin), visited);
    return true;
  }

  if (meta.kind === "doOnce") {
    if (entryPinMatches(node, meta.resetPin, entryPinId)) {
      emitBody(
        s,
        `  ctx.flowState(${JSON.stringify(node.id)}).done = false;`,
        anchor,
      );
      return true;
    }
    emitBody(s, `  {`, anchor);
    emitBody(
      s,
      `    const __st = ctx.flowState(${JSON.stringify(node.id)});`,
      anchor,
    );
    emitBody(s, `    if (!__st.done) {`, anchor);
    emitBody(s, `      __st.done = true;`, anchor);
    along(s, execSuccessorEdges(s.index, node.id, meta.thenPin), visited);
    emitBody(s, `    }`, anchor);
    emitBody(s, `  }`, anchor);
    return true;
  }

  if (meta.kind === "doN") {
    declareDataOuts(s, node, ctx);
    const counterSlot = ctx.output(meta.counterPin);
    if (entryPinMatches(node, meta.resetPin, entryPinId)) {
      emitBody(
        s,
        `  ctx.flowState(${JSON.stringify(node.id)}).count = 0;`,
        anchor,
      );
      return true;
    }
    const nExpr = ctx.input(meta.nPin);
    emitBody(s, `  {`, anchor);
    emitBody(
      s,
      `    const __st = ctx.flowState(${JSON.stringify(node.id)});`,
      anchor,
    );
    emitBody(s, `    if (__st.count == null) __st.count = 0;`, anchor);
    emitBody(s, `    if ((__st.count | 0) < ((${nExpr}) | 0)) {`, anchor);
    emitBody(s, `      ${counterSlot} = __st.count | 0;`, anchor);
    emitOutputProbe(s, node, ctx);
    emitBody(s, `      __st.count = (__st.count | 0) + 1;`, anchor);
    along(s, execSuccessorEdges(s.index, node.id, meta.thenPin), visited);
    emitBody(s, `    }`, anchor);
    emitBody(s, `  }`, anchor);
    return true;
  }

  if (meta.kind === "flipFlop") {
    declareDataOuts(s, node, ctx);
    const isASlot = ctx.output(meta.isAPin);
    emitBody(s, `  {`, anchor);
    emitBody(
      s,
      `    const __st = ctx.flowState(${JSON.stringify(node.id)});`,
      anchor,
    );
    emitBody(s, `    const __isA = __st.nextIsB !== true;`, anchor);
    emitBody(s, `    __st.nextIsB = __isA;`, anchor);
    emitBody(s, `    ${isASlot} = __isA;`, anchor);
    emitOutputProbe(s, node, ctx);
    emitBody(s, `    if (__isA) {`, anchor);
    along(s, execSuccessorEdges(s.index, node.id, meta.aPin), visited);
    emitBody(s, `    } else {`, anchor);
    along(s, execSuccessorEdges(s.index, node.id, meta.bPin), visited);
    emitBody(s, `    }`, anchor);
    emitBody(s, `  }`, anchor);
    return true;
  }

  if (meta.kind === "gate") {
    if (entryPinMatches(node, meta.openPin, entryPinId)) {
      emitBody(
        s,
        `  ctx.flowState(${JSON.stringify(node.id)}).open = true;`,
        anchor,
      );
      return true;
    }
    if (entryPinMatches(node, meta.closePin, entryPinId)) {
      emitBody(
        s,
        `  ctx.flowState(${JSON.stringify(node.id)}).open = false;`,
        anchor,
      );
      return true;
    }
    if (entryPinMatches(node, meta.togglePin, entryPinId)) {
      emitBody(s, `  {`, anchor);
      emitBody(
        s,
        `    const __st = ctx.flowState(${JSON.stringify(node.id)});`,
        anchor,
      );
      emitBody(s, `    __st.open = !__st.open;`, anchor);
      emitBody(s, `  }`, anchor);
      return true;
    }
    // Enter (default)
    const startOpen = meta.startClosed === true ? "false" : "true";
    emitBody(s, `  {`, anchor);
    emitBody(
      s,
      `    const __st = ctx.flowState(${JSON.stringify(node.id)});`,
      anchor,
    );
    emitBody(s, `    if (__st.open == null) __st.open = ${startOpen};`, anchor);
    emitBody(s, `    if (__st.open) {`, anchor);
    along(s, execSuccessorEdges(s.index, node.id, meta.exitPin), visited);
    emitBody(s, `    }`, anchor);
    emitBody(s, `  }`, anchor);
    return true;
  }

  return false;
}

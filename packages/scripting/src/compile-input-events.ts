import type { GraphNode } from "./ir";
import { defaultValueLiteral } from "./types";
import { ANIM_NOTIFY_EVENT_TYPE, jsIdent, TOUCH_EVENT_PHASES } from "./compile-events";
import { execSuccessorEdges } from "./compile-graph-index";
import {
  emitBody,
  loopCheck,
  ownRegion,
  type CodegenState,
  type EmitAlong,
  type ExecPath,
} from "./compile-codegen-state";
import { withChains } from "./compile-exec-chains";
import { makeCtx } from "./compile-expressions";
import {
  declareDataOuts,
  emitExecProbes,
  emitOutputProbe,
} from "./compile-statements";

/**
 * Emits one run of an event that can start several in a tick (a phase, a key, a touch, a gamepad). In an entry that
 * waits, each run waits on its own and keeps its own values (`assembleModule`), so a Delay in one neither holds back
 * nor changes the next.
 */
function emitInputRun(s: CodegenState, visited: ExecPath, along: EmitAlong, emit: () => void): void {
  const start = emitBody(s, "");
  const around = s.chains;
  s.chains = undefined;
  ownRegion(s, () => withChains(s, visited, along, true, emit));
  s.chains = around;
  s.inputRuns.push({ start, end: emitBody(s, "") });
}

/**
 * An input's Value in one phase. The tick's own value is the one it ends with: a tap between two ticks ends it at rest,
 * and a press after a release ends it active, so Started takes the last value of the tick away from rest and Released the one at rest.
 */
function phaseValue(phase: string, snapshot: string, valueType: "button" | "1d" | "2d", rest: string): string {
  if (phase === "released") return rest;
  if (phase === "started") return valueType === "button" ? "true" : `${snapshot}.activeValue ?? ${snapshot}.value ?? ${rest}`;
  return `${snapshot}.value ?? ${rest}`;
}

/**
 * Input event entries (Input Action and Axis, Any Key, the touch events and the
 * gamepad connection events) run their chain only for the input this tick
 * resolved. Returns false when `node` is not one of them.
 */
export function emitInputEventEntry(
  s: CodegenState,
  node: GraphNode,
  visited: ExecPath,
  along: EmitAlong,
): boolean {
  if (
    node.typeId === "input.actionEvent" ||
    node.typeId === "input.axisEvent"
  ) {
    const ctx = makeCtx(s, node);
    const anchor = {
      column: 1,
      assetGuid: s.options.assetGuid,
      graphId: s.graph.id,
      nodeId: node.id,
    };
    const snapshot = `__input_${jsIdent(node.id)}`;
    const candidate = `${snapshot}_candidate`;
    const valueType =
      node.typeId === "input.actionEvent"
        ? "button"
        : node.properties.valueType === "2d"
          ? "2d"
          : "1d";
    const input = `(${ctx.input("binding")})?.Input`;
    emitBody(
      s,
      `  const ${candidate} = ctx.getInputState?.(${input});`,
      anchor,
    );
    emitBody(
      s,
      `  const ${snapshot} = ${candidate}?.valueType === ${JSON.stringify(valueType)} ? ${candidate} : null;`,
      anchor,
    );
    // Function-level declarations: a pure consumer may already have hoisted these slots.
    declareDataOuts(s, node, ctx);
    const outputs = node.pins.filter((p) => p.kind === "data" && p.direction === "out");
    // A release/repress in one tick finishes the old hold before starting anew.
    const phases = `__phases_${jsIdent(node.id)}`;
    // Module constants: the entry runs every tick and must not build the order each time.
    ctx.hoist('var __inputHeldPhases = ["released", "started", "held"], __inputPhases = ["started", "released"];');
    emitBody(
      s,
      `  const ${phases} = ${snapshot}?.held ? __inputHeldPhases : __inputPhases;`,
      anchor,
    );
    emitBody(s, `  for (const __phase of ${phases}) {`, anchor);
    for (const phase of ["started", "held", "released"]) {
      const edges = execSuccessorEdges(s.index, node.id, phase);
      // Held fires every tick: with nothing wired it runs only for the debugger.
      if (edges.length === 0 && !s.traceExecution && !s.checkBreakpoints) continue;
      emitBody(
        s,
        `    if (__phase === "${phase}" && ${snapshot}?.${phase}) {`,
        anchor,
      );
      emitInputRun(s, visited, along, () => {
        for (const p of outputs) {
          const rest = defaultValueLiteral(p.type);
          emitBody(s, `  ${ctx.output(p.id)} = ${p.id === "value" ? phaseValue(phase, snapshot, valueType, rest) : `${snapshot}.${p.id} ?? ${rest}`};`, anchor);
        }
        emitExecProbes(s, node.id);
        emitOutputProbe(s, node, ctx);
        along(s, edges, new Map(visited));
      });
      emitBody(s, "    }", anchor);
    }
    emitBody(s, "  }", anchor);
    return true;
  }

  if (node.typeId === "input.onAnyKeyPressed") {
    const ctx = makeCtx(s, node);
    const anchor = {
      column: 1,
      assetGuid: s.options.assetGuid,
      graphId: s.graph.id,
      nodeId: node.id,
    };
    declareDataOuts(s, node, ctx);
    const pressedKey = `__key_${jsIdent(node.id)}`;
    emitBody(
      s,
      `  for (const ${pressedKey} of (ctx.getPressedKeys?.() ?? [])) {`,
      anchor,
    );
    if (s.instrumentLoops) emitBody(s, `    ${loopCheck(s, anchor.nodeId)}`, anchor);
    emitInputRun(s, visited, along, () => {
      emitBody(s, `    ${ctx.output("key")} = ${pressedKey};`, anchor);
      emitExecProbes(s, node.id);
      emitOutputProbe(s, node, ctx);
      along(s, execSuccessorEdges(s.index, node.id, "Then"), visited);
    });
    emitBody(s, "  }", anchor);
    return true;
  }

  const touchPhases = TOUCH_EVENT_PHASES[node.typeId];
  if (touchPhases) {
    const ctx = makeCtx(s, node);
    const anchor = {
      column: 1,
      assetGuid: s.options.assetGuid,
      graphId: s.graph.id,
      nodeId: node.id,
    };
    declareDataOuts(s, node, ctx);
    const touch = `__touch_${jsIdent(node.id)}`;
    const matches = touchPhases.map((phase) => `${touch}.Phase === ${JSON.stringify(phase)}`).join(" || ");
    emitBody(
      s,
      `  for (const ${touch} of (ctx.getTouchEvents?.() ?? [])) {`,
      anchor,
    );
    emitBody(s, `    if (!(${matches})) continue;`, anchor);
    if (s.instrumentLoops) emitBody(s, `    ${loopCheck(s, anchor.nodeId)}`, anchor);
    const outputs: Record<string, string> = {
      touch,
      finger: `${touch}.Finger`,
      position: `${touch}.Position`,
      delta: `${touch}.Delta`,
      cancelled: `${touch}.Phase === "Cancelled"`,
    };
    emitInputRun(s, visited, along, () => {
      for (const pin of node.pins) {
        const value = pin.kind === "data" && pin.direction === "out" ? outputs[pin.id] : undefined;
        if (value) emitBody(s, `    ${ctx.output(pin.id)} = ${value};`, anchor);
      }
      emitExecProbes(s, node.id);
      emitOutputProbe(s, node, ctx);
      along(s, execSuccessorEdges(s.index, node.id, "execOut"), visited);
    });
    emitBody(s, "  }", anchor);
    return true;
  }

  // Input event entries gate their then-chain on the resolved tick state.
  if (
    node.typeId === "input.onGamepadConnected" ||
    node.typeId === "input.onGamepadDisconnected"
  ) {
    const ctx = makeCtx(s, node);
    const anchor = {
      column: 1,
      assetGuid: s.options.assetGuid,
      graphId: s.graph.id,
      nodeId: node.id,
    };
    declareDataOuts(s, node, ctx);
    const connected = node.typeId === "input.onGamepadConnected";
    const padIndexSlot = ctx.output("index");
    emitBody(
      s,
      `  for (const __pad of ctx.gamepadConnections ?? []) {`,
      anchor,
    );
    emitBody(s, `    if (__pad.connected !== ${connected}) continue;`, anchor);
    if (s.instrumentLoops) emitBody(s, `    ${loopCheck(s, anchor.nodeId)}`, anchor);
    emitInputRun(s, visited, along, () => {
      emitBody(s, `    ${padIndexSlot} = __pad.gamepadIndex;`, anchor);
      emitExecProbes(s, node.id);
      emitOutputProbe(s, node, ctx);
      along(s, execSuccessorEdges(s.index, node.id, "then"), visited);
    });
    emitBody(s, `  }`, anchor);
    return true;
  }

  // An Animation Event node runs for its own event name: Then for a single event, Begin and End for a window.
  if (node.typeId === ANIM_NOTIFY_EVENT_TYPE) {
    const anchor = {
      column: 1,
      assetGuid: s.options.assetGuid,
      graphId: s.graph.id,
      nodeId: node.id,
    };
    const name = typeof node.properties.eventName === "string" ? node.properties.eventName.trim() : "";
    const window = node.properties.window === true;
    emitBody(s, `  if (ctx.args?.name === ${JSON.stringify(name)}) {`, anchor);
    const phases: Array<[string, string]> = window ? [["begin", "begin"], ["end", "end"]] : [["event", "execOut"]];
    for (const [phase, pinId] of phases) {
      emitBody(s, `    if (ctx.args.phase === ${JSON.stringify(phase)}) {`, anchor);
      emitExecProbes(s, node.id);
      along(s, execSuccessorEdges(s.index, node.id, pinId), new Map(visited));
      emitBody(s, "    }", anchor);
    }
    emitBody(s, "  }", anchor);
    return true;
  }

  return false;
}

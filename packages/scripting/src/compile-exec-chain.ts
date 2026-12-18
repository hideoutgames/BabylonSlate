import { isPureNode } from "./node-registry";
import { enumSwitchMemberIdFromPinId } from "./enum-switch-pins";
import { enumMemberId } from "./type-member-values";
import { tagCasesConstant, tagCasesOf, tagCasePinId } from "./tags";
import { GATED_EVENT_TYPE_IDS, jsIdent } from "./compile-events";
import {
  execSuccessorEdges,
  stripExecSuccessors,
  traceEdgeIds,
  type ExecTarget,
} from "./compile-graph-index";
import {
  emitBody,
  emitEpoch,
  loopCheck,
  traceProbe,
  emitComment,
  type CodegenState,
  type ExecPath,
  type ExecScope,
} from "./compile-codegen-state";
import { ensurePure, makeCtx } from "./compile-expressions";
import { deadReference } from "./compile-pin-values";
import { emitExecProbes, emitStatementNode } from "./compile-statements";
import {
  emitFlowSwitch,
  emitStructuredFlow,
  emitSwitchCases,
} from "./compile-structured-flow";
import { emitInputEventEntry } from "./compile-input-events";

/**
 * Several successor chains share one function scope, so each gets its own
 * block: a node reached on two of them must not declare a local twice.
 */
function emitAlong(s: CodegenState, edges: ExecTarget[], visited: ExecPath) {
  const scoped = edges.length > 1;
  for (const edge of edges) {
    if (scoped) emitBody(s, "  {");
    emitExecChain(s, edge.targetNodeId, new Map(visited), edge.targetPinId, traceEdgeIds(edge));
    if (scoped) emitBody(s, "  }");
  }
}

export function emitExecChain(
  s: CodegenState,
  startId: string,
  visited: ExecPath = new Map(),
  entryPinId?: string,
  /** The authored wires taken to reach `startId`: one, or each segment through Reroutes. */
  viaEdgeIds?: readonly string[],
) {
  let current: string | undefined = startId;
  let currentEntryPin = entryPinId;
  let currentVia = viaEdgeIds;
  const scopes: ExecScope[] = [];
  while (current) {
    const node = s.index.node(current);
    if (!node) break;
    // Taking a wire is reported before the node's loop wrapper opens (once per
    // arrival) and also before a back edge's `continue`, never on loop re-entry.
    if (s.traceExecution && currentVia !== undefined) {
      for (const edgeId of currentVia) emitBody(s, traceProbe(`__dbg.edge(${JSON.stringify(edgeId)})`));
    }
    // Control inputs (Gate Open/Close, Do Once Reset) are distinct states.
    const input = currentEntryPin ?? node.pins.find(
      (pin) => pin.kind === "exec" && pin.direction === "in",
    )?.id;
    const key = JSON.stringify([node.id, input]);
    const anchor = {
      column: 1,
      assetGuid: s.options.assetGuid,
      graphId: s.graph.id,
      nodeId: node.id,
    };
    const previous = visited.get(key);
    if (previous) {
      previous.repeats = true;
      previous.opening.text = `  ${previous.label}: while (true) {`;
      if (s.instrumentLoops) emitBody(s, `  ${loopCheck(s, anchor.nodeId)}`, anchor);
      emitBody(s, `  continue ${previous.label};`, anchor);
      break;
    }
    // Reserve an opening; only back-edge targets need a loop wrapper.
    // Native loops keep await, output slots and function locals in this invocation.
    const scope = {
      label: `__exec_${s.nextLabel++}`,
      opening: emitBody(s, "", anchor),
      repeats: false,
    };
    visited.set(key, scope);
    scopes.push(scope);
    if (s.shouldStrip(node)) {
      const targets = stripExecSuccessors(s.index, node);
      if (targets.length === 0) break;
      if (targets.length === 1) {
        current = targets[0]!.targetNodeId;
        currentEntryPin = targets[0]!.targetPinId;
        currentVia = traceEdgeIds(targets[0]!);
        continue;
      }
      emitAlong(s, targets, visited);
      break;
    }
    const def = s.options.registry.get(node.typeId);
    if (!def) {
      emitComment(s, `missing node type ${node.typeId}`, {
        column: 1,
        assetGuid: s.options.assetGuid,
        graphId: s.graph.id,
        nodeId: node.id,
      });
      break;
    }
    // Event entries that gate their chain on live input report inside the gate.
    if (!GATED_EVENT_TYPE_IDS.has(node.typeId)) emitExecProbes(s, node.id);
    emitEpoch(s);

    if (node.typeId === "flow.branch") {
      const ctx = makeCtx(s, node);
      const condition = ctx.input("condition");
      if (
        s.options.stripDevelopmentOnly === true &&
        !s.traceExecution &&
        !s.checkBreakpoints &&
        !s.index.incoming(node.id, "condition") &&
        (condition === "true" || condition === "false")
      ) {
        emitAlong(s, execSuccessorEdges(s.index, node.id, condition), visited);
        break;
      }
      const anchor = {
        column: 1,
        assetGuid: s.options.assetGuid,
        graphId: s.graph.id,
        nodeId: node.id,
      };
      emitBody(s, `  if (${condition}) {`, anchor);
      emitAlong(s, execSuccessorEdges(s.index, node.id, "true"), visited);
      emitBody(s, `  } else {`, anchor);
      emitAlong(s, execSuccessorEdges(s.index, node.id, "false"), visited);
      emitBody(s, `  }`, anchor);
      break;
    }

    if (node.typeId === "variables.getValidated") {
      const anchor = {
        column: 1,
        assetGuid: s.options.assetGuid,
        graphId: s.graph.id,
        nodeId: node.id,
      };
      // An empty Target leaves the value empty, so execution takes Not Valid,
      // as does a destroyed object.
      const { ctx } = emitStatementNode(s, node, def);
      const value = ctx.output("value");
      emitBody(s, `  if (!${deadReference(value)}) {`, anchor);
      emitAlong(s, execSuccessorEdges(s.index, node.id, "isValid"), visited);
      emitBody(s, `  } else {`, anchor);
      emitAlong(s, execSuccessorEdges(s.index, node.id, "notValid"), visited);
      emitBody(s, `  }`, anchor);
      break;
    }

    if (node.typeId === "enum.switch") {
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
          enumSwitchMemberIdFromPinId(pin.id) !== undefined,
      );
      const wiredCases = cases.filter((pin) => execSuccessorEdges(s.index, node.id, pin.id).length > 0);
      const defaultTargets = execSuccessorEdges(s.index, node.id, "default");
      if (wiredCases.length === 0 && defaultTargets.length === 0) {
        emitComment(s, `enum.switch ${node.id}: no exec outs`, anchor);
        break;
      }
      emitSwitchCases(
        s,
        node,
        ctx.input("value"),
        // A member never falls to Default, wired or not; without Default only the wired ones matter.
        (defaultTargets.length > 0 ? cases : wiredCases).map((pin) => ({
          pinId: pin.id,
          // Case pins are keyed by member id; the game compares member names.
          literal: JSON.stringify(enumCaseName(node.properties, enumSwitchMemberIdFromPinId(pin.id) ?? pin.name)),
        })),
        defaultTargets,
        visited,
        emitAlong,
      );
      break;
    }

    if (def.structuredFlow?.kind === "switchOnTag") {
      const ctx = makeCtx(s, node);
      const anchor = { column: 1, assetGuid: s.options.assetGuid, graphId: s.graph.id, nodeId: node.id };
      const cases = tagCasesOf(node.properties);
      emitBody(s, `  {`, anchor);
      const list = tagCasesConstant(cases);
      ctx.hoist(list.declaration);
      emitBody(s, `  const __tagCase = __tags.select(${ctx.input("value")}, ${list.name}, ${ctx.input("exact")});`, anchor);
      for (let i = 0; i < cases.length; i++) {
        const tag = cases[i]!;
        emitBody(s, `  ${i === 0 ? "if" : "} else if"} (__tagCase === ${tag}) {`, anchor);
        emitAlong(s, s.index.outgoing(node.id).filter((edge) =>
          edge.sourcePinId === tagCasePinId(tag)), visited);
      }
      if (cases.length) emitBody(s, `  } else {`, anchor);
      emitAlong(s, s.index.outgoing(node.id).filter((edge) =>
        edge.sourcePinId === "default"), visited);
      if (cases.length) emitBody(s, `  }`, anchor);
      emitBody(s, `  }`, anchor);
      break;
    }

    if (
      def.structuredFlow &&
      emitFlowSwitch(s, node, def.structuredFlow, visited, emitAlong)
    ) {
      break;
    }

    if (emitInputEventEntry(s, node, visited, emitAlong)) break;

    if (node.typeId === "flow.sequence") {
      emitAlong(s, execSuccessorEdges(s.index, node.id), visited);
      break;
    }

    if (
      def.structuredFlow &&
      emitStructuredFlow(s, node, def.structuredFlow, visited, currentEntryPin, emitAlong)
    ) {
      break;
    }

    let continuation: string | undefined;
    let runs: string | undefined;
    const flow: { branch?: { expression: string; truePin: string; falsePin: string }; ranOutputs?: boolean } = {};
    if (isPureNode(def, node)) {
      ensurePure(s, node);
    } else {
      runs = emitStatementNode(s, node, def, {
        continuation: (expression) => { continuation = expression; },
        branch: (expression, truePin, falsePin) => { flow.branch = { expression, truePin, falsePin }; },
        // An output run between the node's statements, as it reaches it (a latent node's later outputs), or
        // started as its own wait that the node's other outputs do not wait for (`forkOutputIf`).
        runOutput: (expression, pinId, fork) => {
          flow.ranOutputs = true;
          const anchor = { column: 1, assetGuid: s.options.assetGuid, graphId: s.graph.id, nodeId: node.id };
          const name = fork ? `__fork_${jsIdent(node.id)}_${jsIdent(pinId)}` : undefined;
          if (name) {
            s.outputDecls.set(name, `  let ${name};`);
            emitBody(s, `  ${name} = __latent((function* () {`, anchor);
          }
          emitBody(s, `  if (${expression}) {`, anchor);
          emitAlong(s, execSuccessorEdges(s.index, node.id, pinId), visited);
          emitBody(s, "  }", anchor);
          if (name) emitBody(s, "  })());", anchor);
          return name;
        },
      }).condition;
    }
    // The node ran its outputs itself.
    if (flow.ranOutputs) break;

    if (flow.branch) {
      const branch = flow.branch;
      const anchor = { column: 1, assetGuid: s.options.assetGuid, graphId: s.graph.id, nodeId: node.id };
      if (s.instrumentLoops) emitBody(s, `  ${loopCheck(s, anchor.nodeId)}`, anchor);
      emitBody(s, `  if (${runs ? `${runs} && (${branch.expression})` : branch.expression}) {`, anchor);
      emitAlong(s, execSuccessorEdges(s.index, node.id, branch.truePin), visited);
      emitBody(s, "  } else {", anchor);
      emitAlong(s, execSuccessorEdges(s.index, node.id, branch.falsePin), visited);
      emitBody(s, "  }", anchor);
      break;
    }

    const thenEdges = execSuccessorEdges(s.index, node.id, "then");
    const edges =
      thenEdges.length > 0 ? thenEdges : execSuccessorEdges(s.index, node.id);
    if (continuation !== undefined) {
      const anchor = { column: 1, assetGuid: s.options.assetGuid, graphId: s.graph.id, nodeId: node.id };
      if (s.instrumentLoops) emitBody(s, `  ${loopCheck(s, anchor.nodeId)}`, anchor);
      emitBody(s, `  if (${runs ? `${runs} && (${continuation})` : continuation}) {`, anchor);
      emitAlong(s, edges, visited);
      emitBody(s, "  }");
      break;
    }
    if (edges.length === 0) break;
    if (edges.length === 1) {
      current = edges[0]!.targetNodeId;
      currentEntryPin = edges[0]!.targetPinId;
      currentVia = traceEdgeIds(edges[0]!);
      continue;
    }
    emitAlong(s, edges, visited);
    break;
  }
  for (const scope of scopes.reverse()) {
    if (scope.repeats) {
      emitBody(s, `  break ${scope.label};`);
      emitBody(s, "  }");
    }
  }
}

/** The member name a Switch On Enum case pin (by member id) compares against, from the node's `members`. */
function enumCaseName(properties: Record<string, unknown>, memberId: string): string {
  const members = Array.isArray(properties.members) ? properties.members as Array<{ id?: string; name?: unknown }> : [];
  const member = members.find((entry) => typeof entry?.name === "string" && enumMemberId(entry as { id?: string; name: string }) === memberId);
  return typeof member?.name === "string" ? member.name : memberId;
}

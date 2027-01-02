import type { GraphNode } from "./ir";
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
  emitJump,
  emitLeaving,
  emitReturnValue,
  jumpBlock,
  leaveBlock,
  loopCheck,
  ownRegion,
  probeLookups,
  traceProbe,
  emitComment,
  type CodegenState,
  type ExecInput,
  type ExecPath,
  type ForkFrame,
} from "./compile-codegen-state";
import { startChain } from "./compile-exec-chains";
import { execInput, execMerges, mayLoseItsWait, waitsAlong } from "./compile-exec-merges";
import { ensurePure, makeCtx, type NodeOutputs } from "./compile-expressions";
import { deadReference } from "./compile-pin-values";
import { emitEntryOutputProbe, emitExecProbes, emitStatementNode } from "./compile-statements";
import {
  emitFlowSwitch,
  emitStructuredFlow,
  emitSwitchCases,
} from "./compile-structured-flow";
import { emitInputEventEntry } from "./compile-input-events";
import { ENTERED_INPUT_KEY, FUNCTION_INPUT_NODE_TYPE } from "./variable-references";

/**
 * Runs the chains of `edges` in order, each up to its first wait: one that waits goes on by itself while the next starts
 * (`startChain`), but the last needs no chain of its own while none does and none left. Several share one function scope,
 * so each gets its own block: a node reached on two of them must not declare a local twice. One that leaves for the code
 * around the node, by a Break or a wire back, does so once the ones after it have run up to their first wait
 * (`ForkFrame.output`). That these run is as in Unreal, which follows a wire back first though.
 */
export function emitAlong(s: CodegenState, edges: ExecTarget[], visited: ExecPath) {
  const outputs = edges.map((edge) => ({
    waits: () => waitsAlong(s, edge, visited),
    emit: () => emitExecChain(s, edge.targetNodeId, new Map(visited), edge.targetPinId, traceEdgeIds(edge)),
  }));
  if (outputs.length > 1) emitInOrder(s, outputs);
  else outputs[0]?.emit();
}

/** `emitAlong` for several outputs, each by what emits its chain and whether that waits. */
function emitInOrder(s: CodegenState, outputs: ReadonlyArray<{ waits(): boolean; emit(): void }>): void {
  s.hasOutputsInOrder = true;
  let started = false;
  const declared = emitBody(s, ""), jumps: ForkFrame["jumps"] = new Map();
  let how = "";
  for (const entry of outputs) {
    // The last needs a chain of its own only where something else goes on: an earlier chain, or one that left.
    const last = entry === outputs.at(-1), waits: boolean = (!last || started || jumps.size > 0) && entry.waits();
    const block = jumpBlock(s, "out", waits ? "" : "  {");
    // After one that leaves, the last has code after it too.
    const goesOn = !last || jumps.size > 0;
    const output = { how, declared, block };
    if (goesOn) s.forks.push({ jumps, returns: false, output });
    if (waits) startChain(s, entry.emit);
    else if (goesOn) ownRegion(s, entry.emit);
    else entry.emit();
    if (goesOn) s.forks.pop();
    how = output.how;
    started ||= waits;
    emitBody(s, waits && !block.used ? "" : "  }");
  }
  emitLeaving(s, how, { jumps, returns: false }, undefined);
}

/**
 * Opens a block for each of `inputs`, where the chains of the node emitted next meet again, the first innermost. Returns
 * what closes them, each followed by its input's chain; a chain that ends in one goes on after all of them.
 */
function openMerges(s: CodegenState, inputs: readonly ExecInput[], visited: ExecPath): () => void {
  const { merges, end } = s.region;
  const blocks = [...inputs].reverse().map((input) => ({ ...input, ...jumpBlock(s, "merge") }));
  merges.push(...blocks);
  return () => {
    for (const block of blocks.reverse()) {
      merges.pop();
      if (!block.used) continue;
      leaveBlock(s, end!);
      emitBody(s, "  }");
      emitExecChain(s, block.nodeId, new Map(visited), block.pinId);
    }
  };
}

/** Starts a region whose chains meet again where `after` says. Returns what closes it. */
function openRegion(s: CodegenState, after: NonNullable<CodegenState["region"]["after"]>): () => void {
  s.region.after = after;
  if (after.size === 0) return () => {};
  const end = s.region.end = jumpBlock(s, "end");
  return () => { if (end.used) emitBody(s, "  }"); };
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
  /** Closes the blocks this chain opened, in the order they opened. */
  const closings: Array<() => void> = [];
  const start = s.index.node(startId);
  if (start && !s.region.after) closings.push(openRegion(s, execMerges(s, execInput(start, entryPinId), visited)));
  while (current) {
    const node = s.index.node(current);
    if (!node) break;
    const lookups = visited.size === 0 ? [] : probeLookups(s).map(({ name, value }) => `${name} = ${value};`);
    if (lookups.length > 0) emitBody(s, `  ${lookups.join(" ")}`).relookup = true;
    // Taking a wire is reported before the node's loop wrapper opens (once per
    // arrival) and also before a back edge's `continue`, never on loop re-entry.
    if (s.traceExecution && currentVia !== undefined) {
      for (const edgeId of currentVia) emitBody(s, traceProbe(`__dbg.edge(${JSON.stringify(edgeId)})`));
    }
    const input = execInput(node, currentEntryPin);
    const { key } = input;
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
      if (s.instrumentLoops || mayLoseItsWait(s, [{ id: "", targetNodeId: node.id, targetPinId: input.pinId!, viaEdgeIds: [] }], node.id)) emitBody(s, `  ${loopCheck(s, anchor.nodeId)}`, anchor);
      emitJump(s, { keyword: "continue", label: previous.label, fork: previous.fork, chains: previous.chains, to: previous }, anchor);
      break;
    }
    const merge = s.region.merges.find((block) => block.key === key);
    if (merge) {
      leaveBlock(s, merge);
      break;
    }
    // Reserve an opening; only back-edge targets need a loop wrapper.
    // Native loops keep await, output slots and function locals in this invocation.
    const scope = {
      label: `__exec_${s.nextLabel++}`,
      opening: emitBody(s, "", anchor),
      repeats: false,
      fork: s.forks.length,
      input,
      chains: s.chains!,
    };
    visited.set(key, scope);
    closings.push(() => {
      if (!scope.repeats) return;
      emitBody(s, `  break ${scope.label};`);
      emitBody(s, "  }");
    });
    const merges = s.region.after?.get(key);
    if (merges) closings.push(openMerges(s, merges, visited));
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
    if (!GATED_EVENT_TYPE_IDS.has(node.typeId)) {
      emitExecProbes(s, node.id);
      emitEntryOutputProbe(s, node);
    }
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

    const starts = node.typeId === FUNCTION_INPUT_NODE_TYPE ? node.pins.filter((pin) => pin.kind === "exec" && pin.direction === "out") : [];
    if (starts.length > 1) {
      // A function with several execution inputs starts at the one its Call was entered by.
      ensurePure(s, node);
      const [first, ...others] = starts;
      emitSwitchCases(s, node, `ctx.args.${ENTERED_INPUT_KEY}`, others.map((pin) => ({ pinId: pin.id, literal: JSON.stringify(pin.name) })),
        execSuccessorEdges(s.index, node.id, first!.id), visited, emitAlong);
      break;
    }

    let continuation: string | undefined;
    let runs: string | undefined;
    const flow: { branch?: { expression: string; truePin: string; falsePin: string }; ranOutputs?: boolean; select?: Parameters<NodeOutputs["select"]> } = {};
    if (isPureNode(def, node)) {
      ensurePure(s, node);
    } else {
      runs = emitStatementNode(s, node, def, {
        continuation: (expression) => { continuation = expression; },
        branch: (expression, truePin, falsePin) => { flow.branch = { expression, truePin, falsePin }; },
        outputs: {
          ...nodeOutputs(s, node, input, visited, () => { flow.ranOutputs = true; }),
          select: (...choice) => { flow.select = choice; },
          enteredBy: input.pinId,
        },
      }).condition;
    }
    // The node ran its outputs itself.
    if (flow.ranOutputs) break;

    if (flow.select) {
      const [expression, outputs, otherwise] = flow.select;
      if (execSuccessorEdges(s.index, node.id).length === 0) break;
      emitSwitchCases(s, node, runs ? `${runs} ? ${expression} : undefined` : expression, outputs, execSuccessorEdges(s.index, node.id, otherwise), visited, emitAlong);
      break;
    }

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
  for (const close of closings.reverse()) close();
}

/** How a node runs its own output chains (`runOutputIf`, `runOneOutput`, `forkOutputIf`, `joinOutput`, `waitBeside`) and ends a function (`returnValue`). */
function nodeOutputs(s: CodegenState, node: GraphNode, input: ExecInput, visited: ExecPath, ran: () => void): Omit<NodeOutputs, "select" | "enteredBy"> {
  const anchor = { column: 1, assetGuid: s.options.assetGuid, graphId: s.graph.id, nodeId: node.id };
  const frames = new Map<string, ForkFrame>();
  // Between the node's statements, as it reaches the output (a latent node's later ones).
  const run = (expression: string, pinId: string) => {
    ran();
    emitBody(s, `  if (${expression}) {`, anchor);
    ownRegion(s, () => emitAlong(s, execSuccessorEdges(s.index, node.id, pinId), visited));
    emitBody(s, "  }", anchor);
  };
  return {
    run,
    runOne(expression, truePin, falsePin) {
      ran();
      const [yes, no] = [truePin, falsePin].map((pinId) => execSuccessorEdges(s.index, node.id, pinId)) as [ExecTarget[], ExecTarget[]];
      ownRegion(s, () => {
        const after = execMerges(s, input, visited, [...yes, ...no]), close = openRegion(s, after), merges = after.get(input.key);
        const meet = merges && openMerges(s, merges, visited);
        emitBody(s, `  if (${expression}) {`, anchor);
        emitAlong(s, yes, visited);
        emitBody(s, "  } else {", anchor);
        emitAlong(s, no, visited);
        emitBody(s, "  }", anchor);
        meet?.();
        close();
      });
    },
    returnValue: (expression) => emitReturnValue(s, expression, anchor),
    waitBeside(expression, waited, now) {
      ran();
      const after = execSuccessorEdges(s.index, node.id, now);
      emitInOrder(s, [
        { waits: () => true, emit: () => {
          emitBody(s, `  if (${expression}) {`, anchor);
          emitAlong(s, execSuccessorEdges(s.index, node.id, waited), visited);
          emitBody(s, "  }", anchor);
        } },
        { waits: () => after.some((edge) => waitsAlong(s, edge, visited)), emit: () => emitAlong(s, after, visited) },
      ]);
    },
    fork(expression, pinId) {
      // Of its block alone: a chain that runs at the same time can reach this node too, and waits for its own.
      const name = `__fork_${jsIdent(node.id)}_${jsIdent(pinId)}`;
      const frame: ForkFrame = { jumps: new Map(), returns: false };
      emitBody(s, `  const ${name} = __latent(ctx, (function* () {`, anchor);
      s.forks.push(frame);
      run(expression, pinId);
      s.forks.pop();
      emitBody(s, "  })());", anchor);
      frames.set(name, frame);
      return name;
    },
    join(name) {
      const frame = frames.get(name);
      if (!frame || (frame.jumps.size === 0 && !frame.returns)) {
        emitBody(s, `  yield ${name};`, anchor);
        return;
      }
      // How the chain left, when it did not just end: a jump by name, or a function's outputs.
      const left = `${name}_left`;
      emitBody(s, `  const ${left} = yield ${name};`, anchor);
      emitLeaving(s, left, frame, anchor);
    },
  };
}

/** The member name a Switch on Enum case pin (by member id) compares against, from the node's `members`. */
function enumCaseName(properties: Record<string, unknown>, memberId: string): string {
  const members = Array.isArray(properties.members) ? properties.members as Array<{ id?: string; name?: unknown }> : [];
  const member = members.find((entry) => typeof entry?.name === "string" && enumMemberId(entry as { id?: string; name: string }) === memberId);
  return typeof member?.name === "string" ? member.name : memberId;
}

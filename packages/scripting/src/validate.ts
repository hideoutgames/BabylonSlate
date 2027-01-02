import { isPureNode } from "./node-registry";
import { EXECUTE_SCRIPT_NODE_TYPE, executeScriptBodyText, formatEventTitle, humanizePropertyLabel } from "@haptic/core";
import type { GraphEdge, GraphNode, GraphPin, LogicGraph } from "./ir";
import { findNode, findPin } from "./ir";
import { compiledNodeIdsByEntry, entryNodes, type CompiledEntryNodes } from "./compiled-nodes";
import { diagnostic, type Diagnostic } from "./diagnostics";
import {
  listValidationRules,
  type ClassMemberSymbol,
  type TypeContext,
  type ValidateOptions,
} from "./type-context";
import { acceptsObjectReference, isAssignable, pinTypeEquals, type ClassHierarchy, type PinType } from "./types";
import { graphNodeTitle, isWritableVariableOutput } from "./variable-references";
import {
  isClassConstraintTypeId,
  isMemberTypeId,
  isStructOrEnumTypeId,
  parseDelegateSignatureSource,
  pinTypeForVariable,
  type VariableTypeSpec,
} from "./member-pin-type";
import { ANIM_NOTIFY_EVENT_TYPE, GLOBAL_EVENT_EVENT_TYPE, globalEventGuidOf, isEventEntryNodeType, jsIdent } from "./compile-events";
import {
  pinAcceptsLiteralDefault,
  pinRejectsStoredDefault,
  readPinDefaultForPin,
} from "./pin-defaults";
import {
  pinTypeKey,
  resolveWildcardPinTypes,
} from "./wildcard-resolve";
import {
  normalizeIntSwitchCases,
  normalizeStringSwitchCases,
} from "./flow-switch-pins";
import { isLoopKind } from "./structured-flow";
import { ENUM_TYPED_NODE_IDS } from "./enum-switch-pins";
import { STRUCT_TYPED_NODE_IDS } from "./struct-typed-nodes";
import {
  SORT_ARRAY_BY_FIELD_NODE_ID,
  STRUCT_FIELD_NODE_IDS,
  isComparableFieldType,
  isSortableFieldType,
  structFieldNodeArrayPinId,
  structFieldNodeFieldId,
  structFieldNodePickedField,
} from "./struct-field-nodes";
import { pinTypeDisplayName } from "./pin-type-display-name";
import { eventNameForEntry, localVariableIdent } from "./compile";
import { collapseReroutes } from "./reroute";
import { isSkippedNode, nodeEnabledState, wiredNodeIds } from "./node-enabled-state";
import { skippedPassesOn } from "./compile-graph-index";
import { missingInputReport } from "./missing-input";

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as FunctionConstructor;

function pinById(node: GraphNode, pinId: string) {
  return findPin(node, pinId);
}

/** First edge into an input pin; later duplicate wires are not reported through it. */
type IncomingEdge = (nodeId: string, pinId: string) => GraphEdge | undefined;

function indexIncomingEdges(graph: LogicGraph): IncomingEdge {
  const byNode = new Map<string, Map<string, GraphEdge>>();
  for (const edge of graph.edges) {
    let pins = byNode.get(edge.targetNodeId);
    if (!pins) byNode.set(edge.targetNodeId, (pins = new Map()));
    if (!pins.has(edge.targetPinId)) pins.set(edge.targetPinId, edge);
  }
  return (nodeId, pinId) => byNode.get(nodeId)?.get(pinId);
}

function isPureEvalSource(
  node: GraphNode,
  registry: ValidateOptions["registry"],
): boolean {
  return isPureNode(registry?.get(node.typeId), node);
}

function buildAdjacency(
  graph: LogicGraph,
  registry: ValidateOptions["registry"],
): {
  dataDeps: Map<string, string[]>;
} {
  const dataDeps = new Map<string, string[]>();
  for (const node of graph.nodes) {
    dataDeps.set(node.id, []);
  }
  for (const edge of graph.edges) {
    const source = findNode(graph, edge.sourceNodeId);
    const target = findNode(graph, edge.targetNodeId);
    if (!source || !target) continue;
    const sp = pinById(source, edge.sourcePinId);
    const tp = pinById(target, edge.targetPinId);
    if (!sp || !tp) continue;
    // A reversed wire reports pin.direction; it is not a dependency.
    if (sp.direction !== "out" || tp.direction !== "in") continue;
    if (
      sp.kind === "data" &&
      tp.kind === "data" &&
      isPureEvalSource(source, registry)
    ) {
      dataDeps.get(target.id)!.push(source.id);
    }
  }
  return { dataDeps };
}

function hasCycle(
  adj: Map<string, string[]>,
  compiled: ReadonlySet<string>,
): string | null {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];

  function dfs(id: string): string | null {
    if (visiting.has(id)) {
      const start = stack.indexOf(id);
      const cycle = start >= 0 ? stack.slice(start) : [id];
      return cycle.find((nodeId) => compiled.has(nodeId)) ?? null;
    }
    if (visited.has(id)) return null;
    visiting.add(id);
    stack.push(id);
    for (const next of adj.get(id) ?? []) {
      const hit = dfs(next);
      if (hit) return hit;
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
    return null;
  }

  for (const id of compiled) {
    const hit = dfs(id);
    if (hit) return hit;
  }
  return null;
}

/** The loop nodes a Break can leave, for graphs validated without a registry. */
const LOOP_TYPE_IDS: ReadonlySet<string> = new Set(["flow.forLoop", "flow.forEach", "flow.forEachMap", "flow.whileLoop"]);

function validateBreakContext(
  graph: LogicGraph,
  ctx: TypeContext,
  compiled: ReadonlySet<string>,
  options: ValidateOptions,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const registry = options.registry;
  const breakNodes = graph.nodes.filter((n) => {
    if (!compiled.has(n.id)) return false;
    const meta = registry?.get(n.typeId)?.structuredFlow;
    return meta?.kind === "break" || n.typeId === "flow.break";
  });
  if (breakNodes.length === 0) return out;

  const loopBodyReachable = new Set<string>();
  for (const node of graph.nodes) {
    if (!compiled.has(node.id)) continue;
    const meta = registry?.get(node.typeId)?.structuredFlow;
    const kind = meta?.kind;
    if (!isLoopKind(kind) && !LOOP_TYPE_IDS.has(node.typeId)) continue;
    const loopBodyPin =
      meta && "loopBodyPin" in meta
        ? meta.loopBodyPin
        : "loopBody";
    const queue: string[] = [];
    for (const edge of graph.edges) {
      if (edge.sourceNodeId !== node.id) continue;
      const srcPin = findPin(node, edge.sourcePinId);
      if (!srcPin || srcPin.kind !== "exec") continue;
      if (srcPin.name !== loopBodyPin && srcPin.id !== loopBodyPin) continue;
      if (!loopBodyReachable.has(edge.targetNodeId)) {
        loopBodyReachable.add(edge.targetNodeId);
        queue.push(edge.targetNodeId);
      }
    }
    while (queue.length > 0) {
      const id = queue.pop()!;
      for (const edge of graph.edges) {
        if (edge.sourceNodeId !== id) continue;
        const src = findNode(graph, id);
        const sp = src && findPin(src, edge.sourcePinId);
        if (!sp || sp.kind !== "exec") continue;
        if (loopBodyReachable.has(edge.targetNodeId)) continue;
        loopBodyReachable.add(edge.targetNodeId);
        queue.push(edge.targetNodeId);
      }
    }
  }

  for (const brk of breakNodes) {
    if (loopBodyReachable.has(brk.id)) continue;
    out.push(
      diagnostic({
        code: "flow.break_outside_loop",
        message: "Break is outside every loop body, so it has no loop to leave. Move it into a loop's Loop Body or delete it.",
        assetGuid: ctx.assetGuid,
        graphId: graph.id,
        nodeId: brk.id,
      }),
    );
  }
  return out;
}

/**
 * Which nodes each node runs next without a wait or a choice, as an execution loop without an end needs. Branches and
 * stateful flow controls may leave it, and latent actions yield to the runtime, but not through the output that runs at
 * once beside the one that waits (Out of a Tween or a Move to). A skipped node waits for nothing and passes on.
 */
function syncExecAdjacency(graph: LogicGraph, { registry, callWaits }: ValidateOptions, skipped: (node: GraphNode) => boolean): Map<string, string[]> {
  const adjacency = new Map(graph.nodes.map((node) => [node.id, [] as string[]]));
  for (const edge of graph.edges) {
    const source = findNode(graph, edge.sourceNodeId), target = findNode(graph, edge.targetNodeId);
    if (!source || !target || findPin(source, edge.sourcePinId)?.kind !== "exec" || findPin(target, edge.targetPinId)?.kind !== "exec") continue;
    if (skipped(source)) {
      if (skippedPassesOn(source, edge.sourcePinId)) adjacency.get(source.id)!.push(target.id);
      continue;
    }
    const definition = registry?.get(source.typeId), atOnce = definition?.latentOutput !== undefined && edge.sourcePinId !== definition.latentOutput;
    if ((definition?.latent && !atOnce) || definition?.structuredFlow || source.properties.async === true || callWaits?.(source) ||
      (!atOnce && source.pins.filter((pin) => pin.kind === "exec" && pin.direction === "out").length !== 1) ||
      source.pins.filter((pin) => pin.kind === "exec" && pin.direction === "in").length > 1) continue;
    adjacency.get(source.id)!.push(target.id);
  }
  return adjacency;
}

function validateStructural(
  graph: LogicGraph,
  ctx: TypeContext,
  compiled: ReadonlySet<string>,
  options: ValidateOptions,
  incoming: IncomingEdge,
  skipped: (node: GraphNode, stripDevelopmentOnly: boolean) => boolean,
): Diagnostic[] {
  const { registry } = options, out: Diagnostic[] = [];
  const { dataDeps } = buildAdjacency(graph, registry);

  const dataCycle = hasCycle(dataDeps, compiled);
  if (dataCycle) {
    out.push(
      diagnostic({
        code: "pure.cycle",
        message: `${nodeTitle(findNode(graph, dataCycle)!, registry)} is part of a loop of data wires, so its value depends on itself. Break the loop.`,
        assetGuid: ctx.assetGuid,
        graphId: graph.id,
        nodeId: dataCycle,
      }),
    );
  }

  const cycleNode = (stripDevelopmentOnly: boolean) => {
    const cycle = (callWaits: ValidateOptions["callWaits"]) => hasCycle(syncExecAdjacency(graph, { registry, callWaits }, (node) => skipped(node, stripDevelopmentOnly)), compiled);
    // Which Calls wait takes a look at other Classes, so it is asked only where there is a loop.
    return cycle(undefined) && (options.callWaits ? cycle(options.callWaits) : cycle(undefined));
  };
  const execCycle = cycleNode(false);
  // Only an export leaves Development Only nodes out: a loop that nothing else interrupts runs in Play and has no end there.
  const exportCycle = execCycle || !graph.nodes.some((node) => nodeEnabledState(node) === "developmentOnly") ? null : cycleNode(true);
  if (execCycle) {
    out.push(diagnostic({ severity: "warning", code: "exec.cycle",
      message: `${nodeTitle(findNode(graph, execCycle)!, registry)} is in an execution loop that may never end. Add a Branch that leaves the loop, or a Delay inside it.`,
      assetGuid: ctx.assetGuid, graphId: graph.id, nodeId: execCycle }));
  } else if (exportCycle) {
    out.push(diagnostic({ severity: "warning", code: "exec.cycle",
      message: `${nodeTitle(findNode(graph, exportCycle)!, registry)} is in an execution loop that only Development Only nodes interrupt. An exported game without Bundle Debugger leaves them out, and the loop then never ends. Add a Branch that leaves the loop, or a Delay that is not Development Only.`,
      assetGuid: ctx.assetGuid, graphId: graph.id, nodeId: exportCycle }));
  }
  for (const node of graph.nodes) {
    if (!compiled.has(node.id) || node.typeId !== "flow.whileLoop") continue;
    const condition = node.pins.find((pin) => pin.id === "condition");
    if (!condition || !isConstantTrue(graph, incoming, node, condition.id)) continue;
    out.push(diagnostic({ severity: "warning", code: "flow.constant_loop",
      message: "The Condition of While Loop is always True, so the loop never ends by itself. Wire a Condition that can turn False, or add a Break to the Loop Body.",
      assetGuid: ctx.assetGuid, graphId: graph.id, nodeId: node.id, pinId: condition.id }));
  }

  return out;
}

/**
 * True when an input is the literal True: its unwired default, or a wire from
 * a Make Bool whose own input is (recursively) the literal True.
 */
function isConstantTrue(
  graph: LogicGraph,
  incoming: IncomingEdge,
  node: GraphNode,
  pinId: string,
  seen = new Set<string>(),
): boolean {
  const pin = findPin(node, pinId);
  if (!pin || seen.has(node.id)) return false;
  seen.add(node.id);
  const edge = incoming(node.id, pinId);
  if (!edge) return readPinDefaultForPin(node.properties, pin) === true;
  const source = findNode(graph, edge.sourceNodeId);
  return source?.typeId === "literal.makeBool" && isConstantTrue(graph, incoming, source, "in", seen);
}

/** `type` and, for an Array or a Map, the types of its items, keys and values. */
function heldTypes(type: PinType): PinType[] {
  if (type.kind === "array") return heldTypes(type.element);
  return type.kind === "map" ? [...heldTypes(type.key), ...heldTypes(type.value)] : [type];
}

/** Kinds a Map variable cannot have as its Key Type: a node's Key input takes any type, so a wire can bring one. */
const CONTAINER_KINDS: ReadonlySet<PinType["kind"]> = new Set(["array", "map", "delegate"]);

/** Whether a wildcard input is the key of the Map its node reads, changes or makes. */
function isMapKeyPin(node: GraphNode, input: GraphPin): boolean {
  if (input.type.kind !== "resolvingWildcard") return false;
  const group = input.type.group;
  return node.pins.some(({ type }) => type.kind === "map" && type.key.kind === "resolvingWildcard" && type.key.group === group);
}

function validatePinTyping(
  graph: LogicGraph,
  ctx: TypeContext,
  registry: ValidateOptions["registry"],
  incoming: IncomingEdge,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const wildcards = resolveWildcardPinTypes(graph, ctx.hierarchy);
  for (const conflict of wildcards.conflicts) {
    out.push(
      diagnostic({
        code: "type.wildcard_group",
        message: conflict.message,
        assetGuid: ctx.assetGuid,
        graphId: graph.id,
        nodeId: conflict.nodeId,
        pinId: conflict.pinId,
        relatedNodeId: conflict.relatedNodeId,
      }),
    );
  }

  for (const edge of graph.edges) {
    const source = findNode(graph, edge.sourceNodeId);
    const target = findNode(graph, edge.targetNodeId);
    if (!source || !target) {
      out.push(
        diagnostic({
          code: "ref.missing_node",
          message: "A wire leads to a node that no longer exists. Delete the wire.",
          assetGuid: ctx.assetGuid,
          graphId: graph.id,
          nodeId: edge.sourceNodeId,
          relatedNodeId: edge.targetNodeId,
        }),
      );
      continue;
    }
    const sp = pinById(source, edge.sourcePinId);
    const tp = pinById(target, edge.targetPinId);
    if (!sp || !tp) {
      out.push(
        diagnostic({
          code: "ref.missing_pin",
          message: `A wire between ${nodeTitle(source, registry)} and ${nodeTitle(target, registry)} leads to a pin that no longer exists. Delete the wire.`,
          assetGuid: ctx.assetGuid,
          graphId: graph.id,
          nodeId: source.id,
          relatedNodeId: target.id,
        }),
      );
      continue;
    }
    if (sp.direction !== "out" || tp.direction !== "in") {
      out.push(
        diagnostic({
          code: "pin.direction",
          message: `A wire between ${nodeTitle(source, registry)} and ${nodeTitle(target, registry)} does not run from an output to an input. Delete the wire.`,
          assetGuid: ctx.assetGuid,
          graphId: graph.id,
          nodeId: source.id,
          pinId: sp.id,
          relatedNodeId: target.id,
        }),
      );
      continue;
    }
    if (sp.kind !== tp.kind) {
      out.push(
        diagnostic({
          code: "type.mismatch",
          message: sp.kind === "exec"
            ? `${pinLabel(sp, source, registry)} is an execution pin and ${pinPlace(tp, target, registry)} is a data pin; connect execution pins to execution pins and data pins to data pins.`
            : `${pinLabel(sp, source, registry)} is a data pin and ${pinPlace(tp, target, registry)} is an execution pin; connect execution pins to execution pins and data pins to data pins.`,
          assetGuid: ctx.assetGuid,
          graphId: graph.id,
          nodeId: target.id,
          pinId: tp.id,
          relatedNodeId: source.id,
        }),
      );
      continue;
    }
    if (sp.kind === "data") {
      const from =
        wildcards.resolved.get(pinTypeKey(source.id, sp.id)) ?? sp.type;
      const to = wildcards.resolved.get(pinTypeKey(target.id, tp.id)) ?? tp.type;
      const requiresReference = tp.reference === "required" ||
        registry?.get(target.typeId)?.pins(target.properties).find((pin) => pin.id === tp.id)?.reference === "required";
      if (requiresReference && (!isWritableVariableOutput(source, sp, ctx.members) || !pinTypeEquals(from, to))) {
        out.push(diagnostic({
          code: "pin.invalid_reference",
          message: `${pinPlace(tp, target, registry)} changes the variable wired to it, so it takes ${article(pinTypeDisplayName(to, typeNames(ctx)))} variable's Get node; a value or a read-only property cannot be changed.`,
          assetGuid: ctx.assetGuid, graphId: graph.id, nodeId: target.id,
          pinId: tp.id, relatedNodeId: source.id,
        }));
      }
      if (
        !isAssignable(from, to, {
          hierarchy: ctx.hierarchy,
        }) &&
        // A Target that also accepts a class (a component's default actor) takes its references as they are.
        !acceptsObjectReference(from, tp.accepts ??
          registry?.get(target.typeId)?.pins(target.properties).find((pin) => pin.id === tp.id)?.accepts, { hierarchy: ctx.hierarchy })
      ) {
        out.push(
          diagnostic({
            code: "type.mismatch",
            message: `${pinLabel(sp, source, registry)} is ${article(pinTypeDisplayName(from, typeNames(ctx)))}, which does not connect to "${humanizePropertyLabel(tp.name)}" (${pinTypeDisplayName(to, typeNames(ctx))}) on ${nodeTitle(target, registry)}.`,
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            nodeId: target.id,
            pinId: tp.id,
            relatedNodeId: source.id,
          }),
        );
      } else if (CONTAINER_KINDS.has(to.kind) && isMapKeyPin(target, tp)) {
        out.push(
          diagnostic({
            code: "type.mismatch",
            message: `${pinLabel(sp, source, registry)} is ${article(pinTypeDisplayName(from, typeNames(ctx)))}, which does not connect to ${pinPlace(tp, target, registry)}: an Array, a Map or a Delegate cannot be a Map's key.`,
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            nodeId: target.id,
            pinId: tp.id,
            relatedNodeId: source.id,
          }),
        );
      }
    }
  }

  const seenDataTargets = new Set<string>();
  for (const edge of graph.edges) {
    const target = findNode(graph, edge.targetNodeId);
    if (!target) continue;
    const tp = pinById(target, edge.targetPinId);
    if (!tp || tp.kind !== "data" || tp.direction !== "in") continue;
    const key = `${edge.targetNodeId}:${edge.targetPinId}`;
    if (seenDataTargets.has(key)) {
      out.push(
        diagnostic({
          code: "pin.duplicate_connection",
          message: `${pinPlace(tp, target, registry)} already has a wire; an input takes one. Remove one of the wires.`,
          assetGuid: ctx.assetGuid,
          graphId: graph.id,
          nodeId: target.id,
          pinId: tp.id,
          relatedNodeId: edge.sourceNodeId,
        }),
      );
    }
    seenDataTargets.add(key);
  }

  // Each exec output drives one wire (inputs may merge many). Graphs saved
  // before the editor enforced that still compile, wire after wire.
  const execFanOut = new Map<string, number>();
  for (const edge of graph.edges) {
    const source = findNode(graph, edge.sourceNodeId);
    const sp = source ? pinById(source, edge.sourcePinId) : undefined;
    if (!sp || sp.kind !== "exec" || sp.direction !== "out") continue;
    const key = `${edge.sourceNodeId}\u0000${edge.sourcePinId}`;
    execFanOut.set(key, (execFanOut.get(key) ?? 0) + 1);
  }
  for (const [key, count] of execFanOut) {
    if (count < 2) continue;
    const [nodeId, pinId] = key.split("\u0000") as [string, string];
    const pin = pinById(findNode(graph, nodeId)!, pinId)!;
    out.push(
      diagnostic({
        severity: "warning",
        code: "exec.multiple_wires",
        message: `${pinLabel(pin, findNode(graph, nodeId)!, registry)} has ${count} wires; an execution output takes one. Use a Sequence node to run several in order.`,
        assetGuid: ctx.assetGuid,
        graphId: graph.id,
        nodeId,
        pinId,
      }),
    );
  }

  for (const node of graph.nodes) {
    let catalogPins: readonly GraphPin[] | undefined;
    const catalogPinOf = (pinId: string) => {
      catalogPins ??= registry?.get(node.typeId)?.pins(node.properties) ?? [];
      return catalogPins.find((entry) => entry.id === pinId);
    };
    for (const pin of node.pins) {
      if (pin.direction === "in" && pin.kind === "data" && incoming(node.id, pin.id) === undefined) {
        // An unwired pin reading Self acts on nothing when Self is not of its class.
        const selfPin = catalogPinOf(pin.id) ?? pin;
        const selfClass = selfPin.selfWhenUnwired === true ? selfOutsidePinClass(selfPin, ctx) : null;
        if (selfClass) {
          out.push(
            diagnostic({
              code: "pin.self_not_target",
              message: `${pinPlace(pin, node, registry)} reads Self while unwired, but Self here is not ${article(selfClass)}. Wire ${article(selfClass)} into it.`,
              assetGuid: ctx.assetGuid,
              graphId: graph.id,
              nodeId: node.id,
              pinId: pin.id,
            }),
          );
        }
      }
      if (pin.direction !== "in" || pin.kind !== "data" || pin.optional) {
        continue;
      }
      const catalogPin = catalogPinOf(pin.id);
      const connected = incoming(node.id, pin.id) !== undefined;
      const stored = readPinDefaultForPin(node.properties, pin);
      // A cleared Class or Asset pick is unset, as one never chosen: both compile to "". So is the null that deleting
      // the picked asset leaves (`clearDeletedAssetRefs`). A pin that must be set also counts empty text as unset, as
      // the variable it fills reads it.
      const mustBeSet = (catalogPin ?? pin).mustBeSet === true;
      const picker = pin.type.kind === "classRef" || pin.type.kind === "assetRef";
      const unset = (value: unknown) => value === undefined || (picker && value === null) || ((mustBeSet || picker) && value === "");
      const hasStored = !unset(stored);
      const requiresReference = pin.reference === "required" ||
        catalogPin?.reference === "required";
      if (hasStored && (requiresReference || pinRejectsStoredDefault(pin.type))) {
        out.push(
          diagnostic({
            code: "pin.invalid_default",
            message: `${pinPlace(pin, node, registry)} cannot hold a typed value; wire it instead.`,
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            nodeId: node.id,
            pinId: pin.id,
          }),
        );
      }
      if (!connected && pin.type.kind !== "exec") {
        // A pin that reads Self while unwired always has an object to act on (`pin.self_not_target` above).
        const readsSelf = (catalogPin ?? pin).selfWhenUnwired === true;
        // A catalog default is as authored as a stored one: compile and the
        // editor both fall back to it before the type default.
        const authored = hasStored || !unset(pin.defaultValue) ||
          !unset(catalogPin?.defaultValue);
        // A wildcard input is judged as the type its node's wires resolve it to (Assert Equal's
        // Expected beside a String Actual is a String input); one nothing resolves stays a wildcard.
        const valueType = pin.type.kind === "resolvingWildcard"
          ? wildcards.resolved.get(pinTypeKey(node.id, pin.id)) ?? pin.type
          : pin.type;
        const defaultClearsMissing =
          !requiresReference && authored &&
          (pinAcceptsLiteralDefault(valueType) ||
            valueType.kind === "boxedWildcard");
        // A literal pin always has a value (stored, catalog or type default), unless the node needs one that was chosen.
        // Reference pins, which can really be empty, are the ones that warn.
        const literalPin =
          !requiresReference && !(catalogPin ?? pin).requiredToRun &&
          pinAcceptsLiteralDefault(valueType) &&
          valueType.kind !== "classRef" &&
          valueType.kind !== "assetRef";
        // Only a Return node needs its function: members number in the thousands, so other pins never search them.
        const interfaceOutput =
          node.typeId === "flow.function.output" &&
          (ctx.interfaceImplementation === true ||
            Boolean(ctx.members?.find(
              (member) =>
                member.kind === "function" &&
                (member.id === graph.id || member.name === graph.id),
            )?.implementsInterface));
        if (
          !defaultClearsMissing &&
          !readsSelf &&
          (!literalPin || interfaceOutput)
        ) {
          const report = missingInputReport({
            place: pinPlace(pin, node, registry),
            pin: { ...pin, ...catalogPin },
            type: valueType,
            interfaceOutput,
          });
          if (report) out.push(
            diagnostic({
              severity: report.severity,
              code: "pin.missing_input",
              message: report.message,
              assetGuid: ctx.assetGuid,
              graphId: graph.id,
              nodeId: node.id,
              pinId: pin.id,
            }),
          );
        }
      }
    }
  }

  out.push(...sortArrayDiagnostics(graph, ctx, registry, wildcards.resolved));
  out.push(...structFieldNodeDiagnostics(graph, ctx, registry, wildcards.resolved));
  out.push(...outdatedReferenceDiagnostics(graph, ctx, registry));
  return out;
}

/**
 * A node saved before its catalog gained an input that takes a variable (an Array, Map or Tag node that
 * now changes the variable wired in) keeps its old pins: it would run nothing, so it is an error until
 * Refresh Node rebuilds it.
 */
function outdatedReferenceDiagnostics(
  graph: LogicGraph,
  ctx: TypeContext,
  registry: ValidateOptions["registry"],
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const node of graph.nodes) {
    const missing = registry?.get(node.typeId)?.pins(node.properties)
      .find((pin) => pin.direction === "in" && pin.reference === "required" && !pinById(node, pin.id));
    if (!missing) continue;
    out.push(diagnostic({
      code: "node.outdated_pins",
      message: `${nodeTitle(node, registry)} has changed since this graph was saved and has no "${humanizePropertyLabel(missing.name)}" input. Right-click it, choose Refresh Node, then connect "${humanizePropertyLabel(missing.name)}" to the variable to change.`,
      assetGuid: ctx.assetGuid,
      graphId: graph.id,
      nodeId: node.id,
    }));
  }
  return out;
}

/** Item kinds Sort Array's `<` comparison orders: numbers, text, Bools, Enum member names and Tag ids. */
const SORTABLE_ITEM_KINDS: ReadonlySet<string> = new Set(["int", "float", "string", "bool", "enumRef", "tag"]);
const UNRESOLVED_ITEM_KINDS: ReadonlySet<string> = new Set(["resolvingWildcard", "wildcard", "boxedWildcard"]);

/** Sort Array returns other items (vectors, Structures, objects, containers) in their original order. */
function sortArrayDiagnostics(
  graph: LogicGraph,
  ctx: TypeContext,
  registry: ValidateOptions["registry"],
  resolved: ReadonlyMap<string, PinType>,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const node of graph.nodes) {
    if (node.typeId !== "array.sort") continue;
    const pin = pinById(node, "target");
    if (!pin) continue;
    const type = resolved.get(pinTypeKey(node.id, pin.id)) ?? pin.type;
    const item = type.kind === "array" ? type.element : undefined;
    if (!item || SORTABLE_ITEM_KINDS.has(item.kind) || UNRESOLVED_ITEM_KINDS.has(item.kind)) continue;
    out.push(diagnostic({
      severity: "warning",
      code: "array.sort_not_comparable",
      message: `${nodeTitle(node, registry)} cannot order ${pinTypeDisplayName(item, typeNames(ctx))} items, so it leaves the array in its order. Sort numbers, strings, Bools, Enums or Tags.`,
      assetGuid: ctx.assetGuid,
      graphId: graph.id,
      nodeId: node.id,
      pinId: pin.id,
    }));
  }
  return out;
}

/**
 * Sort Array by Field and Find Array Item by Field need an Array of a Structure and one of its fields they can order
 * or compare. Each problem is an error: the node has no field to work on. An unwired Array is `pin.missing_input`'s,
 * and an unresolved wildcard says nothing yet.
 */
function structFieldNodeDiagnostics(
  graph: LogicGraph,
  ctx: TypeContext,
  registry: ValidateOptions["registry"],
  resolved: ReadonlyMap<string, PinType>,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const names = typeNames(ctx);
  for (const node of graph.nodes) {
    if (!STRUCT_FIELD_NODE_IDS.has(node.typeId)) continue;
    const pin = pinById(node, structFieldNodeArrayPinId(node.typeId));
    if (!pin) continue;
    const type = resolved.get(pinTypeKey(node.id, pin.id)) ?? pin.type;
    const item = type.kind === "array" ? type.element : undefined;
    if (!item || UNRESOLVED_ITEM_KINDS.has(item.kind)) continue;
    const title = nodeTitle(node, registry);
    const report = (code: string, message: string, pinId?: string) => out.push(diagnostic({
      code, message, assetGuid: ctx.assetGuid, graphId: graph.id, nodeId: node.id, ...(pinId ? { pinId } : {}),
    }));
    if (item.kind !== "structRef") {
      report("array.field_not_structure",
        `${title} needs an Array of a Structure, but ${humanizePropertyLabel(pin.name)} holds ${pinTypeDisplayName(item, names)} items. Connect an Array of a Structure, then pick one of its fields on the node.`,
        pin.id);
      continue;
    }
    const structName = names[item.guid] ?? "the Structure";
    const fieldId = structFieldNodeFieldId(node.properties);
    if (!fieldId) {
      report("array.field_not_picked", `${title} has no field picked. Pick a field of ${structName} on the node.`);
      continue;
    }
    // Without the Structure's fields (one this editor does not know) there is nothing to check the field against.
    if (!Array.isArray(node.properties.fields)) continue;
    const field = structFieldNodePickedField(node.properties);
    if (!field) {
      report("array.field_missing", `${title}'s field is no longer in ${structName}. Pick another field on the node.`);
      continue;
    }
    const fieldType = pinTypeForVariable(field);
    const fieldLabel = `${humanizePropertyLabel(field.name)} (${pinTypeDisplayName(fieldType, names)})`;
    if (node.typeId === SORT_ARRAY_BY_FIELD_NODE_ID) {
      if (!isSortableFieldType(fieldType)) {
        report("array.field_not_sortable",
          `${title} cannot order ${structName} items by ${fieldLabel}. Pick an Int, Float, String, Bool, Enum or Tag field.`);
      }
    } else if (!isComparableFieldType(fieldType)) {
      report("array.field_not_comparable",
        `${title} cannot compare ${structName} items by ${fieldLabel}: an Array or a Map field is no single value. Pick another field.`);
    }
  }
  return out;
}

function executeScriptRowNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row: unknown) => {
    const name = row && typeof row === "object" ? (row as { name?: unknown }).name : undefined;
    return typeof name === "string" ? [name] : [];
  });
}

function validateExecuteScript(
  graph: LogicGraph,
  ctx: TypeContext,
  transformScriptBody: ValidateOptions["transformScriptBody"],
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const node of graph.nodes) {
    if (node.typeId !== EXECUTE_SCRIPT_NODE_TYPE) continue;
    const parseError = (message: string, bodyLine: number, bodyColumn: number) => diagnostic({
      code: "ts.parse",
      message: `Execute Script parse error: ${message}`,
      assetGuid: ctx.assetGuid,
      graphId: graph.id,
      nodeId: node.id,
      bodyLine,
      bodyColumn,
    });
    // The code the compiler inlines: types stripped, every line where the author wrote it, so a
    // position in it is a position in the authored body.
    const authored = executeScriptBodyText(node.properties.body);
    const stripped = transformScriptBody ? transformScriptBody(authored) : { code: authored };
    if ("error" in stripped) {
      out.push(parseError(stripped.error.message, stripped.error.line, stripped.error.column));
      continue;
    }
    const body = stripped.code;
    // Parse the body the way the compiler wraps it, without evaluating it: a
    // strict-mode module function taking ctx and the inputs, with each output
    // declared by `let`, and the body in an arrow function of its own on the
    // same line. Invalid row names are the node's own error, so they fall
    // back to a bare wrapper here.
    const isAsync = Boolean(node.properties.async);
    const ParseFunction = isAsync ? AsyncFunction : Function;
    const inputs = executeScriptRowNames(node.properties.inputs);
    const outputs = executeScriptRowNames(node.properties.outputs);
    let params = ["ctx", ...inputs];
    let namesParse = true;
    let prologue = `"use strict";${outputs.length > 0 ? ` let ${outputs.join(", ")};` : ""}`;
    try {
      new ParseFunction(...params, prologue);
    } catch {
      namesParse = false;
      params = ["ctx"];
      prologue = '"use strict";';
    }
    try {
      new ParseFunction(...params, `${prologue} ${isAsync ? "await (async " : "("}() => {\n${body}\n})();`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const match = /:(\d+):(\d+)/.exec(message);
      out.push(parseError(
        message,
        match ? Math.max(1, Number(match[1]) - 1) : 1,
        match ? Number(match[2]) : 1,
      ));
      continue;
    }
    if (!namesParse) continue;
    for (const hidden of hiddenExecuteScriptNames(body, ParseFunction, inputs, outputs)) {
      out.push(diagnostic({
        code: "execute_script.hidden_name",
        message: hidden.message,
        assetGuid: ctx.assetGuid,
        graphId: graph.id,
        nodeId: node.id,
      }));
    }
  }
  return out;
}

/**
 * The pin names and `ctx` an Execute Script body declares in its own scope
 * (`let`, `const`, `var`, a function or a class at its top level, or a `var`
 * anywhere outside an inner function): the compiled body is a function of its
 * own, so such a declaration hides the output (which keeps its default), the
 * input or the script context. The engine's own parser decides: the body
 * declares a name exactly when declaring it once more with `let` in front of
 * the body is refused while the body alone parses.
 */
function hiddenExecuteScriptNames(
  body: string,
  ParseFunction: FunctionConstructor,
  inputs: readonly string[],
  outputs: readonly string[],
): { name: string; message: string }[] {
  const parses = (code: string) => {
    try {
      new ParseFunction(code);
      return true;
    } catch {
      return false;
    }
  };
  if (!parses(`"use strict";\n${body}`)) return [];
  const names = [
    { name: "ctx", message: "Execute Script declares ctx in its body, which hides the script context. Give the new value another name." },
    ...inputs.map((name) => ({ name, message: `Execute Script declares ${name} in its body, which hides its ${name} input. Give the new value another name.` })),
    ...outputs.map((name) => ({ name, message: `Execute Script declares ${name} in its body, which hides its ${name} output, so the output keeps its default. Assign ${name} without declaring it.` })),
  ];
  return names.filter(({ name }) => !parses(`"use strict"; let ${name};\n${body}`));
}

function stringProp(
  properties: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = properties[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Strip a leading "Event " so Call bindings match member body names. */
function eventBindingName(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  return raw.replace(/^(Event\s+)+/i, "").trim() || undefined;
}

function attachedComponentIds(ctx: TypeContext): Set<string> | undefined {
  if (!ctx.attachedComponents) return undefined;
  return new Set(ctx.attachedComponents.map((component) => component.id));
}

function matchingAttachedComponents(
  ctx: TypeContext,
  typeId: string,
): ReadonlyArray<{ id: string; classId: string }> | undefined {
  const classIds = ctx.eventTypeClassIds?.[typeId];
  if (!classIds || !ctx.attachedComponents) return undefined;
  const allowed = new Set(classIds);
  return ctx.attachedComponents.filter((component) =>
    allowed.has(component.classId),
  );
}

function isInheritedEventOverride(node: GraphNode): boolean {
  return node.typeId === "flow.event.custom" && stringProp(node.properties, "eventQualifier") === "Inherited";
}

function inheritedEventName(node: GraphNode): string | undefined {
  return eventBindingName(stringProp(node.properties, "name"));
}

function validateComponentAndInheritedBindings(
  graph: LogicGraph,
  ctx: TypeContext,
  registry: ValidateOptions["registry"],
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const attachedIds = attachedComponentIds(ctx);
  for (const node of graph.nodes) {
    // An inherited override and a custom event's Call Parent Event name the parent's event by id.
    if (ctx.parentEventIds && isInheritedEventOverride(node)) {
      const eventId = stringProp(node.properties, "eventId");
      if (!eventId || !ctx.parentEventIds.has(eventId)) {
        const name = inheritedEventName(node) ?? "Custom";
        out.push(
          diagnostic({
            code: "event.missing_inherited",
            message: `No parent Class has the custom event ${name} any more. Delete this override, or add a custom event of your own`,
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            nodeId: node.id,
          }),
        );
      }
    }
    if (ctx.parentEventIds && node.typeId === "flow.event.callParent" && stringProp(node.properties, "eventType") === "flow.event.custom") {
      const eventId = stringProp(node.properties, "eventId");
      if (!eventId || !ctx.parentEventIds.has(eventId)) {
        const name = eventBindingName(stringProp(node.properties, "eventName")) ?? "Custom";
        out.push(
          diagnostic({
            code: "member.missing_event",
            message: `No parent Class has the custom event ${name} any more. Delete the node`,
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            nodeId: node.id,
          }),
        );
      }
    }

    const componentId = stringProp(node.properties, "componentId");
    if (componentId) {
      if (attachedIds && !attachedIds.has(componentId)) {
        out.push(
          diagnostic({
            code: "event.missing_component",
            message: node.typeId.startsWith("flow.event.")
              ? `${eventTitle(node, registry)} belongs to a component this Class no longer has. Add the component again, or delete the event.`
              : `${nodeTitle(node, registry)} belongs to a component this Class no longer has. Add the component again, or delete the node.`,
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            nodeId: node.id,
            componentId,
          }),
        );
      }
      continue;
    }

    if (!node.typeId.startsWith("flow.event.")) continue;
    const matches = matchingAttachedComponents(ctx, node.typeId);
    if (!matches || matches.length === 1) continue;
    out.push(
      diagnostic({
        code: "event.missing_component",
        message:
          matches.length === 0
            ? `${eventTitle(node, registry)} needs a component this Class does not have. Add a component that has this event, or delete the event.`
            : `${eventTitle(node, registry)} could belong to several components of this Class. Delete it and add it again from the component it is for.`,
        assetGuid: ctx.assetGuid,
        graphId: graph.id,
        nodeId: node.id,
      }),
    );
  }
  return out;
}

function validateMemberBindings(
  graph: LogicGraph,
  ctx: TypeContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const members = ctx.members ?? [];
  // The members are the whole project's: a declaration is reported only in the Class that makes it.
  const isOwn = (member: ClassMemberSymbol) => !ctx.classId || member.classId === ctx.classId;
  const classVars = members.filter(
    (member) => member.kind === "variable" && !member.functionId &&
      (isOwn(member) || ctx.hierarchy?.isSubclassOf(ctx.classId!, member.classId) === true),
  );
  const locals = members.filter(
    (member) => member.kind === "variable" && member.functionId && isOwn(member),
  );
  // A function's locals compile to one `let` each, so two names with the same identifier collide.
  const seenLocal = new Map<string, string>();
  for (const local of locals) {
    const key = `${local.functionId}:${localVariableIdent(local.name)}`;
    const classHit = classVars.some((entry) => entry.name === local.name);
    const previous = seenLocal.get(key);
    if (previous === undefined) seenLocal.set(key, local.name);
    if (!classHit && previous === undefined) continue;
    out.push(
      diagnostic({
        code: "member.local_name_conflict",
        message: classHit
          ? `Local variable "${local.name}" has the same name as a variable of this Class. Rename the local variable.`
          : previous === local.name
            ? `Local variable "${local.name}" is declared more than once in its function. Rename or delete one of them.`
            : `Local variables "${previous}" and "${local.name}" compile to the same name. Rename one of them.`,
        assetGuid: ctx.assetGuid,
        graphId: graph.id,
        memberId: local.id,
      }),
    );
  }

  if (ctx.knownClassIds) {
    for (const member of members) {
      const unknown = (typeId: string | undefined, classId: string | undefined) =>
        !!classId && isClassConstraintTypeId(typeId ?? "object") && !ctx.knownClassIds!.has(classId);
      if (isOwn(member) && (unknown(member.typeId, member.typeClassId) ||
        (member.container === "map" && unknown(member.keyTypeId, member.keyTypeClassId)))) {
        out.push(
          diagnostic({
            code: "member.unknown_class",
            message: `"${member.name}" uses a Class that is not in this project. Choose another Class for it.`,
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            memberId: member.id,
          }),
        );
      }
    }
    for (const node of graph.nodes) {
      const typeId = stringProp(node.properties, "typeId");
      const typeClassId = stringProp(node.properties, "typeClassId");
      if (
        typeClassId &&
        isClassConstraintTypeId(typeId ?? "object") &&
        !ctx.knownClassIds.has(typeClassId)
      ) {
        out.push(
          diagnostic({
            code: "member.unknown_class",
            message: `${nodeTitle(node, undefined)} uses a Class that is not in this project. Choose another Class on it, or delete the node.`,
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            nodeId: node.id,
          }),
        );
      }
      for (const pin of node.pins) {
        if (heldTypes(pin.type).some((type) =>
          (type.kind === "objectRef" || type.kind === "classRef") && type.classId && !ctx.knownClassIds!.has(type.classId))) {
          out.push(
            diagnostic({
              code: "member.unknown_class",
              message: `${pinPlace(pin, node, undefined)} takes a Class that is not in this project. Refresh the node, or delete it.`,
              assetGuid: ctx.assetGuid,
              graphId: graph.id,
              nodeId: node.id,
              pinId: pin.id,
            }),
          );
        }
      }
    }
  }

  // A caller that lists no members checks none; a Class whose last member was deleted still has nodes that name it.
  if (!ctx.members) return out;

  const classLabel = (classId: string | undefined) =>
    classId ? classDisplayLabel(ctx, classId) : "This Class";
  // A message names the member and its Class, never the node: its node's title only repeats the member's name, and
  // the diagnostic opens the node. The first sentence is the cause, which callers that quote a diagnostic carry.
  const missing = (node: GraphNode, code: string, noun: string, name: string, bound: string | undefined) =>
    diagnostic({
      code,
      message: `${classLabel(bound)} no longer has the ${noun} ${name}. Choose another ${noun} or delete the node`,
      assetGuid: ctx.assetGuid,
      graphId: graph.id,
      nodeId: node.id,
    });
  for (const node of graph.nodes) {
    if (node.typeId === "variables.get" || node.typeId === "variables.set" || node.typeId === "variables.getValidated") {
      if (stringProp(node.properties, "componentId")) continue;
      const variableId = stringProp(node.properties, "variableId");
      const variableName = stringProp(node.properties, "variableName");
      const local = node.properties.scope === "local";
      const found = variableId
        ? members.find((member) => member.kind === "variable" && member.id === variableId)
        : undefined;
      if (!found) {
        out.push(variableName
          ? missing(node, "member.missing_variable", "variable", variableName, stringProp(node.properties, "classId") ?? ctx.classId)
          : diagnostic({
            code: "member.missing_variable",
            message: "This node's variable no longer exists. Choose a variable or delete the node.",
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            nodeId: node.id,
          }));
      } else if (local && found.functionId && found.functionId !== graph.id) {
        out.push(
          diagnostic({
            code: "member.missing_variable",
            message: `Local variable "${found.name}" belongs to another function. Choose a variable of this function, or delete the node.`,
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            nodeId: node.id,
          }),
        );
      } else if (
        // A node without a Target uses Self's variable; one pasted from another Class names a variable Self does not have.
        !local && node.properties.implicitSelf === true && ctx.classId && ctx.hierarchy && found.classId !== ctx.classId &&
        selfOutsideClasses(
          members.flatMap((member) => member.kind === "variable" && member.id === variableId && member.classId ? [member.classId] : []),
          ctx.classId, ctx.hierarchy,
        )
      ) {
        out.push(
          diagnostic({
            code: "member.missing_variable",
            message: `${classLabel(ctx.classId)} does not have the variable ${found.name} of ${classLabel(stringProp(node.properties, "classId") ?? found.classId)}. Choose another variable or delete the node`,
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            nodeId: node.id,
          }),
        );
      } else if (node.typeId === "variables.set" && found.getOnly) {
        out.push(
          diagnostic({
            code: "member.read_only_variable",
            message: `Variable "${found.name}" is read-only; use Get ${found.name}`,
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            nodeId: node.id,
          }),
        );
      }
      continue;
    }
    if (node.typeId === "functions.call") {
      const name = stringProp(node.properties, "functionName") ?? "Function";
      const bound = stringProp(node.properties, "classId") ?? ctx.classId;
      if (!referencedMember(node, "function", name, bound, members, ctx)) {
        out.push(missing(node, "member.missing_function", "function", name, bound));
      }
      continue;
    }
    if (node.typeId === "functions.callParent") {
      // Only an override has a parent version to run: the graph's own function must override the one it names.
      const name = stringProp(node.properties, "functionName") ?? "Function";
      const owner = members.find((member) => member.kind === "function" && member.id === graph.id &&
        (!ctx.classId || member.classId === ctx.classId));
      const memberId = stringProp(node.properties, "memberId");
      if (!owner?.overrides || owner.overrides.memberId !== memberId) {
        out.push(diagnostic({
          code: "function.call_parent_invalid",
          message: owner?.overrides
            ? `Call ${name} Parent is in ${owner.name}, which does not override ${name}, so it has no parent version to run. Delete it`
            : `Call ${name} Parent is outside an override of ${name}, so it has no parent version to run. Delete it`,
          assetGuid: ctx.assetGuid,
          graphId: graph.id,
          nodeId: node.id,
        }));
      } else if (ctx.parentFunctionSignatures && !ctx.parentFunctionSignatures.some((signature) => signature.id === memberId)) {
        // The override names a declaration that is gone (`member.override_missing` reports the override itself), read
        // from the same parent signatures, which include the engine bases' overridable functions.
        out.push(missing(node, "member.missing_function", "function", name, owner.overrides.classId));
      }
      continue;
    }
    if (node.typeId === "flow.event.call") {
      const name = eventBindingName(stringProp(node.properties, "name")) ?? "Custom";
      const bound = stringProp(node.properties, "classId") ?? ctx.classId;
      if (!referencedMember(node, "event", name, bound, members, ctx)) {
        out.push(missing(node, "member.missing_event", "custom event", name, bound));
      }
      continue;
    }
    if (node.typeId.startsWith("flow.dispatcher.")) {
      const name = stringProp(node.properties, "name") ?? "Event Dispatcher";
      const bound = stringProp(node.properties, "classId") ?? ctx.classId;
      if (!referencedMember(node, "dispatcher", name, bound, members, ctx)) {
        out.push(missing(node, "member.missing_dispatcher", "Event Dispatcher", name, bound));
      }
      continue;
    }
    if (node.typeId === CREATE_EVENT_TYPE_ID) {
      out.push(...validateCreateEvent(graph, node, ctx, members));
    }
  }

  return out;
}

/**
 * The member a Call, Call Custom Event or dispatcher node names: by its `memberId`, declared on the bound Class or an
 * ancestor. A node without one names an engine-owned member (`nameKeyed`) by name. Undefined when it dangles.
 */
function referencedMember(
  node: GraphNode,
  kind: ClassMemberSymbol["kind"],
  name: string,
  bound: string | undefined,
  members: readonly ClassMemberSymbol[],
  ctx: TypeContext,
): ClassMemberSymbol | undefined {
  const inLineage = (member: ClassMemberSymbol) =>
    !bound || !ctx.hierarchy || member.classId === bound || ctx.hierarchy.isSubclassOf(bound, member.classId);
  const memberId = stringProp(node.properties, "memberId");
  if (memberId) {
    return members.find((member) => member.kind === kind && member.id === memberId && member.nameKeyed !== true && inLineage(member));
  }
  const bodyName = kind === "event" ? eventBindingName(name) : name;
  return members.find((member) =>
    member.kind === kind &&
    (kind === "event" ? eventBindingName(member.name) : member.name) === bodyName &&
    (member.nameKeyed === true || (kind === "event" && stringProp(node.properties, "componentId") !== undefined)) &&
    (!bound || member.classId === bound));
}

/**
 * Once per `validateGraphs` call: this Class's own variables, functions and custom events against its ancestors'.
 * The running game finds members by name, so one that would get an ancestor's runtime name (a variable's exact name,
 * a function's or custom event's identifier) is `member.name_shadows_parent`; overrides and interface implementations
 * have no name of their own. Two members sharing one id (a bad merge) are `member.duplicate_id`.
 */
function validateMemberDeclarations(
  graphs: readonly LogicGraph[],
  ctx: TypeContext,
): Diagnostic[] {
  const classId = ctx.classId;
  if (!classId) return [];
  const members = (ctx.members ?? []).filter((member) => member.nameKeyed !== true);
  const own = members.filter((member) => member.classId === classId);
  if (own.length === 0) return [];
  const ancestors = members.filter((member) =>
    member.classId !== classId && ctx.hierarchy?.isSubclassOf(classId, member.classId) === true);
  const graphIds = new Set(graphs.map((graph) => graph.id));
  const at = (member: ClassMemberSymbol) => ({
    assetGuid: ctx.assetGuid,
    graphId: member.kind === "function" && graphIds.has(member.id) ? member.id : (graphs[0]?.id ?? ""),
    memberId: member.id,
  });
  const label = (id: string) => classDisplayLabel(ctx, id);
  const named = (member: ClassMemberSymbol) =>
    !member.functionId && !member.overrides && !member.implementsInterface && member.kind !== "dispatcher";
  const runtimeName = (member: ClassMemberSymbol) =>
    member.kind === "variable" ? member.name : jsIdent(member.kind === "event" ? (eventBindingName(member.name) ?? member.name) : member.name);
  const out: Diagnostic[] = [];
  const seenIds = new Map<string, ClassMemberSymbol>();
  for (const member of own) {
    const twin = seenIds.get(member.id) ?? ancestors.find((entry) => entry.id === member.id);
    if (twin) {
      out.push(diagnostic({
        code: "member.duplicate_id",
        message: `${member.name} and ${twin.name} of ${label(twin.classId)} share one id. Delete one of them and add it again`,
        ...at(member),
      }));
    }
    seenIds.set(member.id, member);
    if (!named(member)) continue;
    const parent = ancestors.find((entry) => named(entry) && entry.kind === member.kind && runtimeName(entry) === runtimeName(member));
    if (!parent) continue;
    const parentName = label(parent.classId);
    const message = member.kind === "function"
      ? `${member.name} has the same name as a function of ${parentName}. Rename it, or override ${parentName}'s ${parent.name} from Add Function`
      : member.kind === "event"
        ? `${member.name} has the same name as a custom event of ${parentName}. Rename it, or override ${parentName}'s ${parent.name} from Add Event`
        : `${member.name} has the same name as a variable of ${parentName}. Rename it`;
    out.push(diagnostic({ code: "member.name_shadows_parent", message, ...at(member) }));
  }
  return out;
}

const CREATE_EVENT_TYPE_ID = "flow.delegate.create";

type SignatureRow = {
  name?: string;
  typeId?: string;
  direction?: string;
} & VariableTypeSpec;

/** Names and types of a signature's data rows, comparable as text. */
function signatureKey(rows: readonly SignatureRow[]): string {
  return JSON.stringify(
    rows
      .filter((row) => row && typeof row === "object" && row.typeId !== "exec")
      .map((row) => [row.name ?? "", pinTypeForVariable(row)]),
  );
}

/** The inputs a delegate to `member` takes: a function's inputs, a custom event's outputs. */
function delegateTargetRows(member: ClassMemberSymbol): SignatureRow[] {
  return (member.pins ?? []).filter(
    (row) => row.typeId !== "exec" && (member.kind !== "function" || row.direction === "in"),
  );
}

function validateCreateEvent(
  graph: LogicGraph,
  node: GraphNode,
  ctx: TypeContext,
  members: readonly ClassMemberSymbol[],
): Diagnostic[] {
  const memberName = stringProp(node.properties, "memberName");
  const memberId = stringProp(node.properties, "memberId");
  const classId = stringProp(node.properties, "classId") ?? ctx.classId;
  const kind = node.properties.memberKind === "function" ? "function" : "event";
  const member = memberId ? referencedMember(node, kind, memberName ?? "", classId, members, ctx) : undefined;
  const at = { assetGuid: ctx.assetGuid, graphId: graph.id, nodeId: node.id };
  if (!member) {
    return [
      diagnostic({
        code: "delegate.missing_member",
        message: memberName
          ? `${classId ? classDisplayLabel(ctx, classId) : "This Class"} no longer has the ${kind === "function" ? "function" : "custom event"} ${memberName}. Choose another one on Create Event`
          : "Create Event has no function or event chosen",
        ...at,
      }),
    ];
  }
  const rows = Array.isArray(node.properties.pins) ? (node.properties.pins as SignatureRow[]) : [];
  if (signatureKey(rows) === signatureKey(delegateTargetRows(member))) return [];
  return [
    diagnostic({
      code: "delegate.signature_mismatch",
      message: `The inputs of ${memberName} have changed since Create Event chose it. Choose ${memberName} again on Create Event.`,
      ...at,
    }),
  ];
}

/** Functions of the Class whose names give one identifier (`Do Thing`, `Do_Thing`): its module can hold only one of them. */
function validateFunctionNames(graphs: readonly LogicGraph[], ctx: TypeContext): Diagnostic[] {
  const names = new Map<string, string>();
  return (ctx.members ?? []).flatMap((member) => {
    if (member.kind !== "function" || (ctx.classId && member.classId !== ctx.classId)) return [];
    const ident = jsIdent(member.name);
    const other = names.get(ident);
    if (other === undefined) names.set(ident, member.name);
    return other === undefined ? [] : [diagnostic({
      code: "function.name_collision",
      message: other === member.name
        ? `Function "${member.name}" is declared more than once in this Class. Rename or delete one of them.`
        : `Functions "${other}" and "${member.name}" compile to the same name "${ident}". Rename one of them.`,
      assetGuid: ctx.assetGuid,
      graphId: graphs[0]?.id ?? "",
      memberId: member.id,
    })];
  });
}

/**
 * Class-level Event Dispatcher checks, once per `validateGraphs` call: two
 * dispatchers in the class lineage that compile to one runtime name, and
 * Delegate types whose copied signature no longer matches the dispatcher it
 * names.
 */
function validateDispatcherDeclarations(
  graphs: readonly LogicGraph[],
  ctx: TypeContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const graphId = graphs[0]?.id ?? "";
  const members = ctx.members ?? [];
  const own = (member: ClassMemberSymbol) => !ctx.classId || member.classId === ctx.classId;
  const inLineage = (member: ClassMemberSymbol) =>
    own(member) || (ctx.classId !== undefined && ctx.hierarchy?.isSubclassOf(ctx.classId, member.classId) === true);
  const dispatchers = members.filter((member) => member.kind === "dispatcher" && inLineage(member));
  dispatchers.forEach((member, index) => {
    if (!own(member)) return;
    const ident = jsIdent(member.name);
    const other = dispatchers.find(
      (entry, otherIndex) =>
        entry !== member &&
        jsIdent(entry.name) === ident &&
        // Report a pair of own dispatchers once.
        (!own(entry) || otherIndex < index),
    );
    if (!other) return;
    out.push(
      diagnostic({
        code: "dispatcher.name_collision",
        message:
          other.name === member.name
            ? `Event Dispatcher "${member.name}" is declared more than once in this Class and its parents. Rename or delete one of them.`
            : `Event Dispatchers "${other.name}" and "${member.name}" compile to the same name "${ident}"; rename one of them`,
        assetGuid: ctx.assetGuid,
        graphId,
        memberId: member.id,
      }),
    );
  });

  const staleDelegate = (memberId: string, label: string, row: VariableTypeSpec) => {
    if (row.typeId !== "delegate") return;
    const source = parseDelegateSignatureSource(row.typeClassId);
    if (!source) return;
    const dispatcher = members.find(
      (entry) =>
        entry.kind === "dispatcher" &&
        entry.name === source.name &&
        entry.classId === source.classId,
    );
    if (!dispatcher) return;
    const expected = JSON.stringify(delegateTargetRows(dispatcher).map((entry) => pinTypeForVariable(entry)));
    const actual = JSON.stringify((row.signature ?? []).map((entry) => pinTypeForVariable(entry)));
    if (expected === actual) return;
    out.push(
      diagnostic({
        severity: "warning",
        code: "delegate.signature_mismatch",
        message: `Delegate "${label}" copies the inputs of ${source.name} of ${classDisplayLabel(ctx, source.classId)}, which have changed. Choose its Signature again.`,
        assetGuid: ctx.assetGuid,
        graphId,
        memberId,
      }),
    );
  };
  for (const member of members) {
    if (!own(member)) continue;
    staleDelegate(member.id, member.name, member);
    for (const row of member.pins ?? []) staleDelegate(member.id, `${member.name}: ${row.name}`, row);
  }
  return out;
}

type SignaturePin = {
  name: string;
  typeId: string;
  direction: "in" | "out";
  typeClassId?: string;
  container?: "single" | "array" | "map";
  signature?: readonly VariableTypeSpec[];
};

function signaturePinKey(pin: SignaturePin): string {
  const container = pin.container === "array" || pin.container === "map" ? pin.container : "single";
  // Delegates match by signature, not by the dispatcher it was copied from.
  const parameter = pin.typeId === "delegate"
    ? JSON.stringify(pinTypeForVariable(pin))
    : pin.typeClassId ?? "";
  return `${pin.direction}:${pin.name}:${container}:${pin.typeId}:${parameter}`;
}

function pinsMatch(
  actual: readonly SignaturePin[] | undefined,
  expected: readonly SignaturePin[] | undefined,
): boolean {
  const left = [...(actual ?? [])]
    .map(signaturePinKey)
    .sort((a, b) => a.localeCompare(b));
  const right = [...(expected ?? [])]
    .map(signaturePinKey)
    .sort((a, b) => a.localeCompare(b));
  if (left.length !== right.length) return false;
  return left.every((key, index) => key === right[index]);
}

function validateInterfaceAndOverrides(
  graphs: readonly LogicGraph[],
  ctx: TypeContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const graphIds = new Set(graphs.map((graph) => graph.id));
  const eventGraphId = graphs[0]?.id ?? "";
  // A diagnostic about a function opens its graph.
  const at = (member?: ClassMemberSymbol) => ({
    assetGuid: ctx.assetGuid,
    graphId: member && graphIds.has(member.id) ? member.id : eventGraphId,
    ...(member ? { memberId: member.id } : {}),
  });
  const label = (classId: string | undefined) => (classId ? classDisplayLabel(ctx, classId) : "This Class");
  const functions = (ctx.members ?? []).filter((member) => member.kind === "function");
  const own = functions.filter((member) => !ctx.classId || member.classId === ctx.classId);
  // An implementation the Class inherits counts: a parent that implements the function implements it for its children.
  const inLineage = (member: ClassMemberSymbol) =>
    !ctx.classId || member.classId === ctx.classId || ctx.hierarchy?.isSubclassOf(ctx.classId, member.classId) === true;
  const interfaces = ctx.implementedInterfaces;
  for (const iface of interfaces ?? []) {
    for (const method of iface.methods) {
      const impl = functions.find((member) =>
        inLineage(member) &&
        member.implementsInterface?.assetGuid === iface.guid &&
        member.implementsInterface.methodId === method.id);
      if (!impl) {
        const required = method.requireImplementation !== false;
        out.push(diagnostic({
          code: "interface.unimplemented",
          severity: required ? "error" : "warning",
          message: required
            ? `${label(ctx.classId)} has no ${method.name} function for ${iface.name}. Add it from Add Function, or turn off Require Implementation on ${iface.name}'s ${method.name}`
            : `${label(ctx.classId)} has no ${method.name} function for ${iface.name}; a Call of it returns its outputs' defaults`,
          ...at(),
        }));
        continue;
      }
      if (ctx.classId && impl.classId !== ctx.classId) continue;
      const implData = (impl.pins ?? []).filter((pin) => pin.typeId !== "exec");
      const methodData = method.pins.filter((pin) => pin.typeId !== "exec");
      if (!pinsMatch(implData, methodData)) {
        out.push(diagnostic({
          code: "interface.signature_mismatch",
          message: `${impl.name} does not match ${iface.name}'s ${method.name}. Refresh its Input and Output nodes`,
          ...at(impl),
        }));
      }
    }
  }
  // An implementation of a function its interface no longer has, or of an interface the Class no longer implements.
  if (interfaces) {
    for (const member of own) {
      const implemented = member.implementsInterface;
      if (!implemented) continue;
      const iface = interfaces.find((entry) => entry.guid === implemented.assetGuid);
      if (iface?.methods.some((method) => method.id === implemented.methodId)) continue;
      out.push(diagnostic({
        code: "interface.method_missing",
        message: `${iface ? iface.name : "Its Script Interface"} no longer has the function ${member.name}. Make ${member.name} a plain function or delete it`,
        ...at(member),
      }));
    }
  }
  const parents = ctx.parentFunctionSignatures;
  for (const member of own) {
    const overrides = member.overrides;
    if (!overrides || !parents) continue;
    const parent = parents.find((entry) => entry.id === overrides.memberId);
    if (parent?.sealed === true) {
      out.push(diagnostic({
        code: "member.override_sealed",
        message: `${label(parent.classId)}'s ${parent.name} is sealed (@sealed in its code), so it cannot be overridden. Make ${member.name} a plain function or delete it, or remove @sealed from ${parent.name}`,
        ...at(member),
      }));
      continue;
    }
    if (!parent || parent.overridable === false) {
      out.push(diagnostic({
        code: "member.override_missing",
        message: `${label(overrides.classId)} no longer has an overridable function ${member.name}. Make ${member.name} a plain function or delete it`,
        ...at(member),
      }));
      continue;
    }
    if (!pinsMatch(member.pins, parent.pins) || (member.pure === true) !== (parent.pure === true)) {
      out.push(diagnostic({
        code: "member.override_signature",
        message: `${member.name} does not match ${label(parent.classId)}'s ${parent.name}. Refresh its Input and Output nodes`,
        ...at(member),
      }));
    }
  }
  return out;
}

/**
 * A function runs from its exec input to its exec output. A Pure function's
 * Calls have no exec pins, so its own graph may leave both out (it then
 * returns what its Output node reads) or keep both to run statements; one
 * without the other never reaches the Output node or never runs.
 */
function validateFunctionExecPins(
  graphs: readonly LogicGraph[],
  ctx: TypeContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const member of ctx.members ?? []) {
    if (member.kind !== "function" || (ctx.classId && member.classId !== ctx.classId)) continue;
    const pins = member.pins ?? [];
    const execIn = pins.some((pin) => pin.typeId === "exec" && pin.direction === "in");
    const execOut = pins.some((pin) => pin.typeId === "exec" && pin.direction === "out");
    if (execIn && execOut) continue;
    const pure = member.pure === true;
    if (pure && !execIn && !execOut) continue;
    const graph = graphs.find((entry) => entry.id === member.id);
    const endpoint = graph?.nodes.find((node) =>
      node.typeId === (execIn ? "flow.function.output" : "flow.function.input"));
    out.push(
      diagnostic({
        code: pure ? "function.pure_exec_pins" : "function.missing_exec_pins",
        message: pure
          ? `Pure function "${member.name}" has an exec pin on only one of its Input and Output nodes. Add the other exec pin, or remove this one.`
          : `Function "${member.name}" needs an exec input and an exec output; only a Pure function can leave them out. Add the missing exec pin, or turn on Pure.`,
        assetGuid: ctx.assetGuid,
        graphId: graph?.id ?? member.id,
        ...(endpoint ? { nodeId: endpoint.id } : { memberId: member.id }),
      }),
    );
  }
  return out;
}

/**
 * The runtime dispatches a custom event by its compiled identifier, so two
 * differently spelled names that compile to one identifier ("A/B", "A B")
 * would both run whenever either is called.
 */
function validateCustomEventNames(
  graphs: readonly LogicGraph[],
  ctx: TypeContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const firstNameByEvent = new Map<string, string>();
  for (const graph of graphs) {
    for (const node of graph.nodes) {
      if (node.typeId !== "flow.event.custom") continue;
      const event = eventNameForEntry(node);
      const name = node.properties.name;
      if (!event || typeof name !== "string") continue;
      const first = firstNameByEvent.get(event);
      if (first === undefined) {
        firstNameByEvent.set(event, name);
      } else if (first !== name) {
        out.push(
          diagnostic({
            code: "event.name_collision",
            message: `Custom events "${first}" and "${name}" compile to the same event "${event}"; rename one of them`,
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            nodeId: node.id,
          }),
        );
      }
    }
  }
  return out;
}

function reportTypeGuid(
  out: Diagnostic[],
  ctx: TypeContext,
  graphId: string,
  kind: "structRef" | "enumRef",
  guid: string | undefined,
  /** The node (and pin) that uses the type and the variable it reads or writes, or the variable declared with it. */
  at: { nodeId?: string; pinId?: string; variableName?: string; member?: ClassMemberSymbol },
): void {
  const { nodeId, pinId, member } = at;
  const variableName = member?.name ?? at.variableName;
  const unboundCode =
    kind === "structRef" ? "type.unbound_struct" : "type.unbound_enum";
  const label = kind === "structRef" ? "Structure" : "Enum";
  if (!guid) {
    out.push(
      diagnostic({
        code: unboundCode,
        message: variableName
          ? `"${variableName}" has no ${label} chosen. Choose one ${
            ctx.animationGraph && kind === "enumRef" ? "under Enum Type in Variables" : "in the Inspector"}.`
          : `No ${label} is chosen here. Choose one in the Inspector.`,
        assetGuid: ctx.assetGuid,
        graphId,
        nodeId,
        pinId,
        memberId: member?.id,
      }),
    );
    return;
  }
  if (ctx.knownGuids && !ctx.knownGuids.has(guid)) {
    out.push(
      diagnostic({
        code: "ref.unknown_guid",
        message: variableName
          ? `"${variableName}" uses ${kind === "enumRef" ? "an" : "a"} ${label} that is no longer in this project. Choose another ${label} for it, or delete it.`
          : `The ${label} used here is no longer in this project. Choose another ${label}, or delete what uses it.`,
        assetGuid: ctx.assetGuid,
        graphId,
        nodeId,
        pinId,
        memberId: member?.id,
      }),
    );
  }
}

/**
 * Member declarations belong to the class, not to one graph: `ctx.members`
 * may also list other project classes' members, so only the validated
 * class's own members are checked, once per `validateGraphs` call.
 */
function validateMemberTypes(
  graphs: readonly LogicGraph[],
  ctx: TypeContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const graphId = graphs[0]?.id ?? "";
  for (const member of ctx.members ?? []) {
    if (ctx.classId && member.classId !== ctx.classId) continue;
    const typeIds = [
      member.typeId,
      member.container === "map" ? member.keyTypeId : undefined,
      ...(member.pins ?? []).map((pin) => pin.typeId),
    ];
    for (const typeId of typeIds) {
      if (typeId === undefined || isMemberTypeId(typeId)) continue;
      out.push(
        diagnostic({
          code: "member.unknown_type",
          message: `"${member.name}" has a type this editor does not know. Choose another type for it.`,
          assetGuid: ctx.assetGuid,
          graphId,
          memberId: member.id,
        }),
      );
    }
    const checkType = (typeId: string | undefined, typeClassId: string | undefined) => {
      if (!isStructOrEnumTypeId(typeId)) return;
      reportTypeGuid(out, ctx, graphId, typeId === "struct" ? "structRef" : "enumRef", typeClassId?.trim() || undefined, { member });
    };
    checkType(member.typeId, member.typeClassId);
    if (member.container === "map") checkType(member.keyTypeId, member.keyTypeClassId);
  }
  return out;
}

function validateTypeRefs(
  graph: LogicGraph,
  ctx: TypeContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const node of graph.nodes) {
    const variableName = stringProp(node.properties, "variableName");
    const typedPins = node.pins.flatMap(({ id, type: pinType }) => heldTypes(pinType).flatMap((type) =>
      type.kind === "structRef" || type.kind === "enumRef" ? [{ pinId: id, kind: type.kind, guid: type.guid.trim() || undefined }] : []));
    // A node names one type in its settings and on several pins: one problem with it is one result, at the first of them.
    const reported = new Set<string>();
    const typeKey = (kind: "structRef" | "enumRef", guid: string | undefined) => `${kind}:${guid ?? ""}`;
    const checkSetting = (kind: "structRef" | "enumRef", guid: string | undefined) => {
      if (reported.has(typeKey(kind, guid))) return;
      reported.add(typeKey(kind, guid));
      const pinId = typedPins.find((pin) => pin.kind === kind && pin.guid === guid)?.pinId;
      reportTypeGuid(out, ctx, graph.id, kind, guid, { nodeId: node.id, pinId, variableName });
    };
    const typeId = stringProp(node.properties, "typeId");
    if (isStructOrEnumTypeId(typeId)) {
      checkSetting(typeId === "struct" ? "structRef" : "enumRef", stringProp(node.properties, "typeClassId"));
    }
    if (STRUCT_TYPED_NODE_IDS.has(node.typeId)) checkSetting("structRef", stringProp(node.properties, "structGuid"));
    if (ENUM_TYPED_NODE_IDS.has(node.typeId)) checkSetting("enumRef", stringProp(node.properties, "enumGuid"));
    for (const { pinId, kind, guid } of typedPins) {
      if (reported.has(typeKey(kind, guid))) continue;
      // Parameters without a type are set one by one, so each is a problem of its own.
      if (guid !== undefined) reported.add(typeKey(kind, guid));
      reportTypeGuid(out, ctx, graph.id, kind, guid, { nodeId: node.id, pinId, variableName });
    }
  }
  return out;
}

const EDGE_DIAGNOSTIC_CODES = new Set([
  "type.mismatch",
  "pin.direction",
  "pin.duplicate_connection",
  "ref.missing_pin",
  "ref.missing_node",
  "type.wildcard_group",
]);

function anchorsCompiledNode(
  d: Diagnostic,
  compiled: ReadonlySet<string>,
): boolean {
  if (!d.nodeId || compiled.has(d.nodeId)) return true;
  const related = d.relatedNodeId;
  return (
    !!related &&
    compiled.has(related) &&
    EDGE_DIAGNOSTIC_CODES.has(d.code)
  );
}

function keepCompiledNodeDiagnostics(
  diagnostics: readonly Diagnostic[],
  compiled: ReadonlySet<string>,
): Diagnostic[] {
  return diagnostics.filter((d) => anchorsCompiledNode(d, compiled));
}

function validateFlowSwitchCases(
  graph: LogicGraph,
  ctx: TypeContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const node of graph.nodes) {
    if (node.typeId !== "flow.switchInt" && node.typeId !== "flow.switchString") {
      continue;
    }
    const result =
      node.typeId === "flow.switchInt"
        ? normalizeIntSwitchCases(node.properties.cases)
        : normalizeStringSwitchCases(node.properties.cases);
    for (const warning of result.warnings) {
      out.push(
        diagnostic({
          severity: "warning",
          code: warning.code,
          message: warning.message,
          assetGuid: ctx.assetGuid,
          graphId: graph.id,
          nodeId: node.id,
        }),
      );
    }
  }
  return out;
}

/** Struct and Enum guids to their names, for type display names. */
/** A Class as messages name it: its display name, else its id without the `engine:` prefix. */
function classDisplayLabel(ctx: TypeContext, classId: string): string {
  return ctx.classDisplayName?.(classId) ?? classId.replace(/^engine:/, "");
}

function typeNames(ctx: TypeContext): Record<string, string> {
  const names: Record<string, string> = {};
  for (const [guid, entry] of Object.entries(ctx.enums ?? {})) names[guid] = entry.name;
  for (const [guid, entry] of Object.entries(ctx.structs ?? {})) names[guid] = entry.name;
  return names;
}

/**
 * The class display name of a Self-reading pin whose class the graph's own class is not, so that leaving it unwired
 * acts on nothing (an Actor node in an Object, Game Instance or Function Library graph); null when Self fits. Judged
 * only when the graph's class and the pin's class both reach Object in the hierarchy; Object pins always fit.
 */
function selfOutsidePinClass(pin: GraphPin, ctx: TypeContext): string | null {
  const { classId, hierarchy } = ctx;
  if (!classId || !hierarchy || pin.type.kind !== "objectRef") return null;
  const accepted = [pin.type.classId, ...(pin.accepts ?? []).flatMap((type) => type.kind === "objectRef" ? [type.classId] : [])];
  const outside = selfOutsideClasses(accepted, classId, hierarchy);
  return outside && humanizePropertyLabel(outside);
}

/** The first class of `accepted` when `classId` is none of them and extends none; null when it does, or the hierarchy does not know them. */
function selfOutsideClasses(accepted: readonly string[], classId: string, hierarchy: ClassHierarchy): string | null {
  if (accepted.includes("Object") || !hierarchy.isSubclassOf(classId, "Object")) return null;
  const known = accepted.filter((accepts) => hierarchy.isSubclassOf(accepts, "Object"));
  if (known.length === 0 || known.some((accepts) => hierarchy.isSubclassOf(classId, accepts))) return null;
  return known[0]!;
}

/** "a Vector2", "an Int". */
function article(text: string): string {
  return `${/^[AEIOU]/.test(text) ? "an" : "a"} ${text}`;
}

/** `"Out" of Make Vector2`, for an output. */
function pinLabel(pin: GraphPin, node: GraphNode, registry: ValidateOptions["registry"]): string {
  return `"${humanizePropertyLabel(pin.name)}" of ${nodeTitle(node, registry)}`;
}

/** `"Location" on Set Actor Location`, for an input. */
function pinPlace(pin: GraphPin, node: GraphNode, registry: ValidateOptions["registry"]): string {
  return `"${humanizePropertyLabel(pin.name)}" on ${nodeTitle(node, registry)}`;
}

/** Editor-facing node name: the authored title, else a variable node's title from its variable, else the catalog title. */
function nodeTitle(node: GraphNode, registry: ValidateOptions["registry"]): string {
  const title = graphNodeTitle(node, registry);
  return title === node.typeId ? humanizePropertyLabel(node.typeId.replace(/^.*\./, "")) : title;
}

function eventTitle(node: GraphNode, registry: ValidateOptions["registry"]): string {
  const authored = stringProp(node.properties, "title");
  if (authored) return authored;
  if (node.typeId === "flow.event.custom") {
    return formatEventTitle(String(node.properties.name ?? ""));
  }
  return (
    registry?.get(node.typeId)?.title ??
    formatEventTitle(
      node.typeId.replace(/^.*\./, ""),
      stringProp(node.properties, "eventQualifier"),
    )
  );
}

/**
 * What makes two entry nodes the same event, or undefined when they cannot be
 * told apart statically. Input events share one tick handler, so their
 * identity is the Input Action or Axis they read, never the handler name.
 */
export function singletonEventKey(
  node: Pick<GraphNode, "typeId" | "properties">,
  /** True when a wire feeds the Input Binding pin, so the asset is unknown until run time. */
  bindingWired: boolean,
): string | undefined {
  if (node.typeId === "flow.event.custom") {
    return eventNameForEntry(node) ? `${node.typeId}\0${String(node.properties.name)}` : undefined;
  }
  if (eventNameForEntry(node) === undefined) return undefined;
  // One event node per Global Event: two would both run on every call.
  if (node.typeId === GLOBAL_EVENT_EVENT_TYPE) return `${node.typeId}\0${globalEventGuidOf(node.properties)}`;
  if (node.typeId === "input.actionEvent" || node.typeId === "input.axisEvent") {
    if (bindingWired) return undefined;
    const input = (node.properties["default:binding"] as { Input?: { Asset?: unknown; Name?: unknown } } | undefined)?.Input;
    const asset = input?.Asset || input?.Name;
    return typeof asset === "string" && asset ? `${node.typeId}\0${asset}` : undefined;
  }
  // One event node per Animation Event: each runs for its own name.
  if (node.typeId === ANIM_NOTIFY_EVENT_TYPE) return `${node.typeId}\0${(stringProp(node.properties, "eventName") ?? "").trim()}`;
  return `${node.typeId}\0${stringProp(node.properties, "componentId") ?? ""}`;
}

/**
 * An Event Input Action or Axis runs only for the Input it names; with none chosen and nothing wired into its
 * Input Binding it never runs. Is Input Action Held and Get Input Axis Value with none read false and 0.
 */
function validateInputEventBindings(
  graph: LogicGraph,
  ctx: TypeContext,
  registry: ValidateOptions["registry"],
  incoming: IncomingEdge,
  skipped: (node: GraphNode) => boolean,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const node of graph.nodes) {
    if (node.typeId !== "input.actionEvent" && node.typeId !== "input.axisEvent") continue;
    if (skipped(node) || incoming(node.id, "binding") !== undefined) continue;
    const input = (node.properties["default:binding"] as { Input?: { Asset?: unknown; Name?: unknown } } | undefined)?.Input;
    if ((typeof input?.Asset === "string" && input.Asset) || (typeof input?.Name === "string" && input.Name)) continue;
    const kind = node.typeId === "input.actionEvent" ? "Input Action" : "Input Axis";
    out.push(diagnostic({
      severity: "warning",
      code: "event.missing_input",
      message: `${eventTitle(node, registry)} has no ${kind} chosen, so it never runs. Choose one in the Input Binding.`,
      assetGuid: ctx.assetGuid,
      graphId: graph.id,
      nodeId: node.id,
      pinId: "binding",
    }));
  }
  for (const node of graph.nodes) {
    // Is Input Action Held and Get Input Axis Value read the Input on their Input pin: with none, nothing.
    if (node.typeId !== "input.isActionHeld" && node.typeId !== "input.getAxisValue") continue;
    if (skipped(node) || incoming(node.id, "input") !== undefined) continue;
    const input = node.properties["default:input"] as { Asset?: unknown; Name?: unknown } | undefined;
    if ((typeof input?.Asset === "string" && input.Asset) || (typeof input?.Name === "string" && input.Name)) continue;
    const action = node.typeId === "input.isActionHeld";
    const kind = action ? "Input Action" : "Input Axis";
    out.push(diagnostic({
      severity: "warning",
      code: "input.missing_input",
      message: `${nodeTitle(node, registry)} has no ${kind} chosen, so it always reads ${action ? "false" : "0"}. Choose one on its ${kind} pin.`,
      assetGuid: ctx.assetGuid,
      graphId: graph.id,
      nodeId: node.id,
      pinId: "input",
    }));
  }
  return out;
}

/**
 * Every entry node runs its event once per dispatch, and the compiler exports
 * a second entry of the same event under a renamed function that the runtime
 * still dispatches, so a duplicate runs the event twice.
 */
function validateDuplicateEvents(
  graph: LogicGraph,
  ctx: TypeContext,
  compiled: ReadonlySet<string>,
  registry: ValidateOptions["registry"],
  incoming: IncomingEdge,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const firstByKey = new Map<string, GraphNode>();
  // A disabled or auto-disabled event is not compiled, so it never runs twice.
  for (const node of entryNodes(graph).filter((entry) => compiled.has(entry.id))) {
    const key = singletonEventKey(node, incoming(node.id, "binding") !== undefined);
    if (key === undefined) continue;
    const first = firstByKey.get(key);
    if (!first) {
      firstByKey.set(key, node);
      continue;
    }
    out.push(
      diagnostic({
        code: "event.duplicate",
        message: `${eventTitle(node, registry)} appears more than once in this graph. Keep one; use a Sequence to run several things.`,
        assetGuid: ctx.assetGuid,
        graphId: graph.id,
        nodeId: node.id,
        relatedNodeId: first.id,
      }),
    );
  }
  return out;
}

/** Only the Event Graph holds events; a function graph runs from its own entry node. */
function validateEventsInFunctions(
  graph: LogicGraph,
  ctx: TypeContext,
  registry: ValidateOptions["registry"],
): Diagnostic[] {
  if (graph.kind !== "function") return [];
  return graph.nodes
    .filter((node) => isEventEntryNodeType(node.typeId))
    .map((node) =>
      diagnostic({
        code: "event.in_function",
        message: `${eventTitle(node, registry)} is an event, which only the Event Graph holds. Move it to the Event Graph; a function can still call a custom event.`,
        assetGuid: ctx.assetGuid,
        graphId: graph.id,
        nodeId: node.id,
      }),
    );
}

/**
 * An impure node (one with exec pins) only fills its outputs where it runs: the compiler declares
 * each impure output slot at the top of every entry function that reads it, and only the node's
 * own run in that function fills it. So a read keeps the type default when no event reaches the
 * source, or when an event that runs the reader does not run the source. A skipped (disabled)
 * source is not reported: its outputs pass an input through by design. A registry-pure source
 * with exec pins (an event's parameters) is evaluated where it is read, not stored in a slot.
 */
function validateUnexecutedSources(
  graph: LogicGraph,
  ctx: TypeContext,
  compiled: ReadonlySet<string>,
  byEntry: readonly CompiledEntryNodes[],
  skipped: (node: GraphNode) => boolean,
  registry: ValidateOptions["registry"],
  incoming: IncomingEdge,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const edge of graph.edges) {
    const source = findNode(graph, edge.sourceNodeId);
    const target = findNode(graph, edge.targetNodeId);
    if (!source || !target || !compiled.has(target.id) || skipped(source)) continue;
    const sp = findPin(source, edge.sourcePinId);
    const tp = findPin(target, edge.targetPinId);
    if (sp?.kind !== "data" || sp.direction !== "out" || tp?.kind !== "data" || tp.direction !== "in") continue;
    if (!source.pins.some((pin) => pin.kind === "exec")) continue;
    // Only the first wire into an input is read.
    if (incoming(target.id, tp.id) !== edge) continue;
    const input = humanizePropertyLabel(tp.name);
    let message: string;
    if (!compiled.has(source.id)) {
      message = `Input "${input}" reads from ${nodeTitle(source, registry)}, which never runs because no event reaches it. Connect it into the execution chain before this node.`;
    } else {
      if (isPureEvalSource(source, registry)) continue;
      const missing = byEntry.find((group) => group.nodeIds.has(target.id) && !group.nodeIds.has(source.id));
      const running = byEntry.find((group) => group.nodeIds.has(source.id));
      if (!missing || !running) continue;
      message = `Input "${input}" reads from ${nodeTitle(source, registry)}, which runs from ${eventTitle(running.entry, registry)} but not from ${eventTitle(missing.entry, registry)}, where this node runs. A node's outputs are only set in the event that runs it; store the value in a variable to use it in another event.`;
    }
    out.push(
      diagnostic({
        severity: "warning",
        code: "pin.unexecuted_source",
        message,
        assetGuid: ctx.assetGuid,
        graphId: graph.id,
        nodeId: target.id,
        pinId: tp.id,
        relatedNodeId: source.id,
      }),
    );
  }
  return out;
}

/** Catalog ids of nodes an extension contributes: `extension.<extensionGuid>.<nodeId>`. */
export const EXTENSION_NODE_TYPE_PREFIX = "extension.";

export function extensionNodeTypeId(extensionGuid: string, nodeId: string): string {
  return `${EXTENSION_NODE_TYPE_PREFIX}${extensionGuid}.${nodeId}`;
}

/**
 * The internal node inside an extension class function's graph:
 * `extension.<extensionGuid>.<classId>.<functionId>`. It never clashes with
 * `extensionNodeTypeId`, whose node ids cannot contain a dot.
 */
export function extensionClassFunctionNodeTypeId(extensionGuid: string, classId: string, functionId: string): string {
  return `${EXTENSION_NODE_TYPE_PREFIX}${extensionGuid}.${classId}.${functionId}`;
}

/** Exec pin ids of the built-in nodes, read when neither end of a dropped wire has the pin it names. */
const EXEC_PIN_IDS = new Set(["execIn", "execOut", "exec", "then"]);

/**
 * A node of a type nothing registers (not an extension's: `node.missing_extension`) compiles to nothing, so it cannot
 * do what was authored, wherever it sits.
 */
function validateUnknownNodeTypes(
  graph: LogicGraph,
  ctx: TypeContext,
  registry: ValidateOptions["registry"],
  skipped: (node: GraphNode) => boolean,
): Diagnostic[] {
  if (!registry) return [];
  return graph.nodes
    .filter((node) => !node.typeId.startsWith(EXTENSION_NODE_TYPE_PREFIX) && !registry.get(node.typeId) && !skipped(node))
    .map((node) => diagnostic({
      code: "node.unknown_type",
      message: `${stringProp(node.properties, "title") ?? "This node"} is of a node type Haptic does not have ("${node.typeId}"), so it does nothing. Delete the node, or replace it with an existing node.`,
      assetGuid: ctx.assetGuid,
      graphId: graph.id,
      nodeId: node.id,
    }));
}

/** What each pin of a node typed by an Enum or Structure is of it: the pin's id is the member's, which a message leaves out. */
const MEMBER_PIN_OF: Readonly<Record<string, string>> = {
  "enum.switch": "a case", "enum.select": "an option", "struct.make": "a field", "struct.break": "a field", "struct.setMembers": "a field",
};

/**
 * Saved wires that name a pin their node lacks (`LogicGraph.droppedEdges`): loading leaves them out, so they carry
 * nothing and the canvas does not draw them; Refresh Node on either node removes them. An error for an execution wire (the node after it never runs from there) or a wire into a required input,
 * else a warning (the input reads its default). A wire at a node of an unknown type is reported with that node.
 */
function validateDroppedEdges(graph: LogicGraph, ctx: TypeContext, registry: ValidateOptions["registry"]): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const edge of graph.droppedEdges ?? []) {
    const source = findNode(graph, edge.sourceNodeId);
    const target = findNode(graph, edge.targetNodeId);
    if (!source || !target) continue;
    if (registry && [source, target].some((node) => !registry.get(node.typeId))) continue;
    const sp = findPin(source, edge.sourcePinId);
    const tp = findPin(target, edge.targetPinId);
    const exec = sp?.kind === "exec" || tp?.kind === "exec"
      || (!sp && !tp && (EXEC_PIN_IDS.has(edge.sourcePinId) || EXEC_PIN_IDS.has(edge.targetPinId)));
    // An input that reads Self when unwired still works without the wire.
    const required = tp?.kind === "data" && tp.selfWhenUnwired !== true
      && (tp.mustBeSet === true || tp.requiredToRun !== undefined || tp.reference === "required" || tp.subject === true);
    const from = nodeTitle(source, registry);
    const to = nodeTitle(target, registry);
    const [owner, ownerTitle, missing] = tp ? [source, from, edge.sourcePinId] : [target, to, edge.targetPinId];
    const member = MEMBER_PIN_OF[owner.typeId];
    const named = member ? `is of ${member} ${ownerTitle} no longer has` : `names pin "${missing}", which ${ownerTitle} does not have`;
    const remedy = "Choose Refresh Node on either node to remove the wire, then connect the pins you want.";
    const message = exec
      ? `The execution wire from ${from} to ${to} ${named}, so ${to} never runs from it. ${remedy}`
      : `The wire from ${from} to ${to}${tp ? ` input "${humanizePropertyLabel(tp.name)}"` : ""} ${named}, so ${to} reads ${required ? "nothing" : "its default"} there. ${remedy}`;
    out.push(diagnostic({
      severity: exec || required ? "error" : "warning",
      code: "ref.missing_pin",
      message,
      assetGuid: ctx.assetGuid,
      graphId: graph.id,
      nodeId: target.id,
      ...(tp ? { pinId: tp.id } : {}),
      relatedNodeId: source.id,
    }));
  }
  return out;
}

/** An extension node whose definition is not registered: its extension is disabled, Editor Only or gone. */
function validateExtensionNodes(graph: LogicGraph, ctx: TypeContext, registry: ValidateOptions["registry"]): Diagnostic[] {
  if (!registry) return [];
  return graph.nodes
    .filter((node) => node.typeId.startsWith(EXTENSION_NODE_TYPE_PREFIX) && !registry.get(node.typeId))
    .map((node) => diagnostic({
      code: "node.missing_extension",
      message: `${stringProp(node.properties, "title") ?? "This node"} comes from an extension that is turned off, Editor Only or no longer in the project. Turn the extension on, or delete the node.`,
      assetGuid: ctx.assetGuid,
      graphId: graph.id,
      nodeId: node.id,
    }));
}

export function validateGraphs(
  authoredGraphs: readonly LogicGraph[],
  ctx: TypeContext,
  options: ValidateOptions = {},
): Diagnostic[] {
  // Every check, registered rules included, sees wires through Reroutes as direct wires, exactly
  // as the compiler does; a Reroute itself is never reported.
  const graphs = authoredGraphs.map(collapseReroutes);
  const diagnostics: Diagnostic[] = [];
  const compiledByGraph = new Map<string, ReadonlySet<string>>();
  for (const [graphIndex, graph] of graphs.entries()) {
    // Disabled and auto-disabled nodes are never compiled, so nothing is reported on them. An
    // event's wires are judged as authored, where a wire to a Reroute counts. Development Only
    // nodes run in Play, so they are validated.
    const wired = wiredNodeIds(authoredGraphs[graphIndex]!.edges);
    const skippedIn = (node: GraphNode, stripDevelopmentOnly: boolean) => isSkippedNode(node, wired.has(node.id), stripDevelopmentOnly);
    const skipped = (node: GraphNode) => skippedIn(node, false);
    const byEntry = compiledNodeIdsByEntry(graph, skipped);
    const compiled = new Set(byEntry.flatMap((group) => [...group.nodeIds]));
    compiledByGraph.set(graph.id, compiled);
    const keep = (diags: readonly Diagnostic[]) =>
      keepCompiledNodeDiagnostics(diags, compiled);
    const incoming = indexIncomingEdges(graph);
    diagnostics.push(
      ...keep(validateStructural(graph, ctx, compiled, options, incoming, skippedIn)),
    );
    diagnostics.push(...keep(validateBreakContext(graph, ctx, compiled, options)));
    diagnostics.push(...keep(validatePinTyping(graph, ctx, options.registry, incoming)));
    diagnostics.push(...keep(validateDuplicateEvents(graph, ctx, compiled, options.registry, incoming)));
    diagnostics.push(...validateInputEventBindings(graph, ctx, options.registry, incoming, skipped));
    diagnostics.push(...validateEventsInFunctions(graph, ctx, options.registry));
    diagnostics.push(
      ...keep(validateUnexecutedSources(graph, ctx, compiled, byEntry, skipped, options.registry, incoming)),
    );
    diagnostics.push(...keep(validateExecuteScript(graph, ctx, options.transformScriptBody)));
    diagnostics.push(...keep(validateMemberBindings(graph, ctx)));
    diagnostics.push(...keep(validateComponentAndInheritedBindings(graph, ctx, options.registry)));
    diagnostics.push(...keep(validateTypeRefs(graph, ctx)));
    diagnostics.push(...keep(validateFlowSwitchCases(graph, ctx)));
    diagnostics.push(...keep(validateExtensionNodes(graph, ctx, options.registry)));
    diagnostics.push(...validateUnknownNodeTypes(graph, ctx, options.registry, skipped));
    diagnostics.push(...keep(validateDroppedEdges(graph, ctx, options.registry)));
  }
  diagnostics.push(...validateMemberTypes(graphs, ctx));
  diagnostics.push(...validateInterfaceAndOverrides(graphs, ctx));
  diagnostics.push(...validateFunctionExecPins(graphs, ctx));
  diagnostics.push(...validateCustomEventNames(graphs, ctx));
  diagnostics.push(...validateFunctionNames(graphs, ctx));
  diagnostics.push(...validateDispatcherDeclarations(graphs, ctx));
  diagnostics.push(...validateMemberDeclarations(graphs, ctx));
  // Registered rules see every graph; their node diagnostics follow the same compiled-node filter.
  for (const rule of listValidationRules()) {
    for (const d of rule.run(graphs, ctx)) {
      const compiled = compiledByGraph.get(d.graphId);
      if (!compiled || anchorsCompiledNode(d, compiled)) diagnostics.push(d);
    }
  }
  return diagnostics;
}

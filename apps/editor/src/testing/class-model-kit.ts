/**
 * Class documents authored as the editor saves them (SerializedGraph with members and function graphs, member nodes
 * naming members by id), compiled with the editor's compiler, validated with its validator and run headlessly in an
 * in-process Play session. For tests of the Class model: inheritance, member references, refactoring.
 */
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import {
  createActor,
  createDefaultSceneSettings,
  type GraphClassMember,
  type GraphClassMemberPin,
  type SerializedActor,
  type SerializedGraph,
} from "@haptic/core";
import type { Diagnostic } from "@haptic/scripting";
import { compileGraphDocuments } from "../services/script-compiler";
import { defaultNodeRegistry, validateSerializedGraph } from "../services/graph-validation";
import { classMemberSymbolsFromGraphs, classHierarchyFromParentOf, knownClassIdSet } from "../services/graph-class-symbols";
import { dispatcherNodeData } from "../lib/class-members";

export type KitNode = SerializedGraph["nodes"][number];
export type KitEdge = SerializedGraph["edges"][number];
export type ClassDoc = { name: string; parent: string; graph: SerializedGraph };

export const node = (id: string, type: string, data: Record<string, unknown> = {}): KitNode =>
  ({ id, type, position: { x: 0, y: 0 }, data });
export const wire = (source: string, sourceHandle: string, target: string, targetHandle: string): KitEdge =>
  ({ id: `${source}.${sourceHandle}-${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });

/** The id of the pin named `name` (or with that id) on a node of `type` with `data`, from the catalog. */
export function pinId(type: string, data: Record<string, unknown>, name: string, direction: "in" | "out"): string {
  const def = defaultNodeRegistry().get(type);
  if (!def) throw new Error(`Unknown node type ${type}`);
  const pins = def.pins(data);
  const found = pins.find((pin) => pin.direction === direction && pin.name === name)
    ?? pins.find((pin) => pin.direction === direction && pin.id === name);
  if (!found) throw new Error(`${type} has no ${direction} pin "${name}"`);
  return found.id;
}

/** Exec wire between two nodes (the first exec pins, or the named ones), ids from the catalog. */
export function exec(from: KitNode, to: KitNode, fromName?: string, toName?: string): KitEdge {
  const outs = defaultNodeRegistry().get(from.type)!.pins(from.data).filter((pin) => pin.direction === "out" && pin.kind === "exec");
  const ins = defaultNodeRegistry().get(to.type)!.pins(to.data).filter((pin) => pin.direction === "in" && pin.kind === "exec");
  const source = fromName ? outs.find((pin) => pin.name === fromName || pin.id === fromName) : outs[0];
  const target = toName ? ins.find((pin) => pin.name === toName || pin.id === toName) : ins[0];
  if (!source || !target) throw new Error(`no exec pins ${from.type}->${to.type}`);
  return wire(from.id, source.id, to.id, target.id);
}
export const chain = (...nodes: KitNode[]): KitEdge[] => nodes.slice(1).map((next, index) => exec(nodes[index]!, next));

/** Data wire by pin display name (or id). */
export const link = (from: KitNode, fromName: string, to: KitNode, toName: string): KitEdge =>
  wire(from.id, pinId(from.type, from.data, fromName, "out"), to.id, pinId(to.type, to.data, toName, "in"));

export const EXEC_ROWS: GraphClassMemberPin[] = [
  { name: "exec", typeId: "exec", direction: "in" },
  { name: "then", typeId: "exec", direction: "out" },
];

/** A function member with exec rows plus `rows`. */
export function fnMember(id: string, name: string, rows: GraphClassMemberPin[] = [], extra: Partial<GraphClassMember> = {}): GraphClassMember {
  return { id, kind: "function", name, pins: [...EXEC_ROWS, ...rows], ...extra };
}

/** A function graph: Input `${id}-in` and Output `${id}-out` with the member's rows, plus `nodes`/`edges`. */
export function fnGraph(member: GraphClassMember, nodes: KitNode[] = [], edges: KitEdge[] = [], wireThrough = false) {
  const input = node(`${member.id}-in`, "flow.function.input", { __protected: true, pins: member.pins });
  const output = node(`${member.id}-out`, "flow.function.output", { __protected: true, pins: member.pins });
  return { nodes: [input, output, ...nodes], edges: [...(wireThrough ? [exec(input, output)] : []), ...edges], input, output };
}

/** Call Function on Self for `member` declared on `classId`, naming it by id. */
export const callFn = (id: string, member: GraphClassMember, classId: string, extra: Record<string, unknown> = {}) =>
  node(id, "functions.call", { memberId: member.id, functionName: member.name, classId, implicitSelf: true, pins: member.pins, ...extra });

function variableData(member: GraphClassMember, classId: string | undefined, extra: Record<string, unknown>) {
  return {
    variableName: member.name, variableId: member.id, typeId: member.typeId, scope: "member", implicitSelf: true,
    ...(classId ? { classId } : {}), ...extra,
  };
}
export const getVar = (id: string, member: GraphClassMember, classId?: string, extra: Record<string, unknown> = {}) =>
  node(id, "variables.get", variableData(member, classId, extra));
export const setVar = (id: string, member: GraphClassMember, classId?: string, extra: Record<string, unknown> = {}) =>
  node(id, "variables.set", variableData(member, classId, extra));

/** Execute Script that logs `tag` and the JSON of its typed inputs under category "Kit". Input pin ids are `in_<name>`. */
export function say(id: string, tag: string, inputs: Array<[string, Record<string, unknown>]> = []): KitNode {
  return node(id, "debug.executeScript", {
    inputs: inputs.map(([name, type]) => ({ name, type })),
    outputs: [],
    body: `ctx.log("log", "Kit", ${JSON.stringify(tag)}${inputs.length ? ` + "=" + JSON.stringify([${inputs.map(([name]) => name).join(", ")}])` : ""});`,
  });
}
export const sayIn = (name: string) => `in_${name}`;
export const FLOAT = { kind: "float" } as const;

export const beginPlay = (id = "begin") => node(id, "flow.event.beginPlay");
/** A custom event the Class declares (its member's id is the node's). */
export const customEvent = (id: string, name: string, pins: GraphClassMemberPin[] = []) =>
  node(id, "flow.event.custom", { name, title: `Event ${name}`, pins });
/** An override of the parent's custom event `eventId`. */
export const inheritedEvent = (id: string, name: string, eventId: string) =>
  node(id, "flow.event.custom", { name, pins: [], eventQualifier: "Inherited", eventId });
/** Call Custom Event of `eventId` declared on `classId`. */
export const callEvent = (id: string, eventId: string, name: string, classId: string) =>
  node(id, "flow.event.call", { memberId: eventId, name, classId, implicitSelf: true, pins: [] });
/** Call Parent Event of a native event, or of the parent's custom event `eventId`. */
export const callParent = (id: string, eventType: string, custom?: { eventId: string; eventName: string }) =>
  node(id, "flow.event.callParent", { eventType, ...(custom ?? {}) });
export const dispatcherNode = (id: string, member: GraphClassMember, action: "call" | "bind", classId: string, extra: Record<string, unknown> = {}) =>
  node(id, `flow.dispatcher.${action}`, { ...dispatcherNodeData(member, action, { classId, implicitSelf: true }), ...extra });

export function compileDocs(docs: readonly ClassDoc[], extra: Parameters<typeof compileGraphDocuments>[1] = {}): ScriptBundleEntry[] {
  return compileGraphDocuments(
    docs.map((doc) => ({ path: `assets/${doc.name}.class.hasset`, content: doc.graph, parentClassId: doc.parent })),
    { throwOnError: true, ...extra },
  );
}

export const parentLookup = (docs: readonly ClassDoc[]) => {
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  return (id: string) => parents.get(id) ?? null;
};

/** Validate `doc` as Play and the project compile do: overrides and interface implementations checked from the Classes and `extra.scriptInterfaces`. */
export function validateDoc(doc: ClassDoc, docs: readonly ClassDoc[], extra: Partial<Parameters<typeof validateSerializedGraph>[1]> = {}): Diagnostic[] {
  const parentOf = parentLookup(docs);
  const graphs = Object.fromEntries(docs.map((entry) => [entry.name, entry.graph]));
  return validateSerializedGraph(doc.graph, {
    assetGuid: `assets/${doc.name}.class.hasset`,
    graphId: `graph:${doc.name}`,
    classId: doc.name,
    hierarchy: classHierarchyFromParentOf((id) => parentOf(id) ?? undefined),
    members: classMemberSymbolsFromGraphs(graphs, { parentOf }),
    knownClassIds: knownClassIdSet(parentOf, docs.map((entry) => entry.name)),
    parentOf,
    otherClassGraphs: graphs,
    ...extra,
  });
}
export const errors = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter((d) => d.severity === "error").map((d) => `${d.code}: ${d.message}`);

const settle = async (turns = 12) => { for (let turn = 0; turn < turns; turn++) await Promise.resolve(); };

/** Plays `scripts` with `actors` placed; `logs()` returns the Kit log lines. */
export async function play(scripts: readonly ScriptBundleEntry[], actors: SerializedActor[] = []) {
  const commands: CommandMessage[] = [];
  const { createInProcessRuntime } = await import("@haptic/runtime");
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 1 / 60, playSceneGuid: "class-model-scene",
    playScene: { name: "Kit", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors },
    onCommand: (command) => commands.push(command),
  });
  await runtime.loadScripts([...scripts]);
  await runtime.realizePlayWorld();
  runtime.start();
  await settle();
  return {
    async tick(count = 1) { for (let index = 0; index < count; index++) { runtime.tick(); await settle(); } },
    logs: () => commands.flatMap((command) => command.type === "log" && command.category === "Kit" ? [command.message] : []),
    /** What Print showed on the screen. */
    printed: () => commands.flatMap((command) => command.type === "print" ? [command.message] : []),
    stop: () => runtime.stop(),
  };
}

/** Plays `docs` with one instance of each Class in `placed`, returns the Kit log lines after `ticks` frames. */
export async function runLogs(
  docs: readonly ClassDoc[],
  placed: readonly string[],
  ticks = 0,
  extra: Parameters<typeof compileGraphDocuments>[1] = {},
): Promise<string[]> {
  const session = await play(compileDocs(docs, extra), placed.map((classId, index) => createActor(`a${index}`, `a${index}`, { classId })));
  try {
    await session.tick(ticks);
    return session.logs();
  } finally {
    session.stop();
  }
}

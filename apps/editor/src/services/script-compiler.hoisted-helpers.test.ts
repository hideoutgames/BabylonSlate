import { describe, expect, it } from "vitest";
import { Parser } from "acorn";
import { createExtensionSettings, normalizeExtensionContributions, type ExtensionDescriptor } from "@haptic/assets";
import type { SerializedGraph } from "@haptic/core";
import { loadCompiledModule } from "@haptic/runtime";
import { compileGraph, type GraphNode, type LogicGraph, type NodeDefinition } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { extensionNodeDefinitions } from "./extension-nodes";
import { compileGraphDocument } from "./script-compiler";

/**
 * A Class compiles its Event Graph and each Function on its own and joins the results into one module,
 * so whatever a graph declares at module scope is declared again by the next graph that needs it.
 */

type SerializedNode = SerializedGraph["nodes"][number];

const at = { x: 0, y: 0 };

const functionInput = (id: string): SerializedNode =>
  ({ id, type: "flow.function.input", position: at, data: { pins: [{ name: "exec", typeId: "exec", direction: "out" }] } });

/** `entry` runs a For Loop from 1 to the Class variable Count, and Print logs each Index. */
function loopToCount(entry: SerializedNode, execPin: string): Pick<SerializedGraph, "nodes" | "edges"> {
  return {
    nodes: [
      entry,
      { id: `${entry.id}-count`, type: "variables.get", position: at, data: { name: "Count", typeId: "int", implicitSelf: true } },
      { id: `${entry.id}-loop`, type: "flow.forLoop", position: at, data: { "default:firstIndex": 1 } },
      { id: `${entry.id}-log`, type: "debug.log", position: at, data: {} },
    ],
    edges: [
      { id: `${entry.id}-1`, source: entry.id, sourceHandle: execPin, target: `${entry.id}-loop`, targetHandle: "execIn" },
      { id: `${entry.id}-2`, source: `${entry.id}-count`, sourceHandle: "value", target: `${entry.id}-loop`, targetHandle: "lastIndex" },
      { id: `${entry.id}-3`, source: `${entry.id}-loop`, sourceHandle: "loopBody", target: `${entry.id}-log`, targetHandle: "execIn" },
      { id: `${entry.id}-4`, source: `${entry.id}-loop`, sourceHandle: "index", target: `${entry.id}-log`, targetHandle: "message" },
    ],
  };
}

const extension: ExtensionDescriptor = {
  extensionGuid: "scores", folderName: "scores", folderPath: "extensions/scores", settingsPath: "extensions/scores/extension.json",
  contentPath: "extensions/scores/assets", source: "project", readOnly: false,
  settings: {
    ...createExtensionSettings("Scores", "scores"), editorOnly: false, libraryName: "scores",
    contributes: normalizeExtensionContributions({ nodes: [{ id: "add", title: "Add", call: "add", outputs: [{ id: "sum", name: "Sum", type: "int" }] }] }),
  },
};

/** Properties that give the nodes with authored rows, members or formulas something to declare. */
const PROPERTIES: Record<string, unknown> = {
  inputs: [{ name: "a", type: { kind: "float" } }],
  outputs: [{ name: "b", type: { kind: "float" } }],
  body: "b = a;",
  formula: "y = a * 2",
  cases: [1, 2],
  name: "Member",
  memberName: "Member",
  structGuid: "struct",
  fields: [{ name: "Health", typeId: "int" }],
  enumGuid: "enum",
  members: [{ name: "Red", value: 1 }],
};

/**
 * `def` as the only authored node: run from Begin Play or as its own entry, its first exec output into a
 * dispatcher call (script code, so a loop walks a copy) that reads its data output, and each input from `source`.
 */
function graphAround(registry: ReturnType<typeof createDefaultNodeRegistry>, def: NodeDefinition, source: string | null, graphId: string): LogicGraph {
  const node = (id: string, typeId: string, properties: Record<string, unknown>): GraphNode =>
    ({ id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties });
  const begin = node("begin", "flow.event.beginPlay", {});
  const subject = node("n", def.id, PROPERTIES);
  const after = node("after", "flow.dispatcher.call", { name: "Changed", pins: [{ name: "Value", typeId: "float", direction: "in" }] });
  const nodes = [begin, subject, after];
  const edges: LogicGraph["edges"] = [];
  const wire = (from: GraphNode, sourcePinId: string, to: GraphNode, targetPinId: string) =>
    edges.push({ id: `e${edges.length}`, sourceNodeId: from.id, sourcePinId, targetNodeId: to.id, targetPinId });
  const pinOf = (owner: GraphNode, kind: string, direction: string) => owner.pins.find((pin) => pin.kind === kind && pin.direction === direction)?.id;
  const execIn = pinOf(subject, "exec", "in");
  const execOut = pinOf(subject, "exec", "out");
  if (execIn) wire(begin, "execOut", subject, execIn);
  if (execOut) wire(subject, execOut, after, "execIn");
  else if (!execIn) wire(begin, "execOut", after, "execIn");
  const dataOut = pinOf(subject, "data", "out");
  const afterValue = after.pins.find((pin) => pin.kind === "data" && pin.id !== "target");
  if (dataOut) wire(subject, dataOut, after, afterValue!.id);
  if (source) {
    const value = node("value", "variables.get", { name: "Value", typeId: source });
    nodes.push(value);
    // A wildcard takes the type wired into it; a Vector3 needs the helpers that compare by value.
    if (source === "vector3") subject.pins = subject.pins.map((pin) => pin.type.kind === "resolvingWildcard" ? { ...pin, type: { kind: "vec3" } } : pin);
    for (const pin of subject.pins) if (pin.kind === "data" && pin.direction === "in") wire(value, "value", subject, pin.id);
  }
  return { id: graphId, kind: "event", nodes, edges };
}

/** The module's own declarations (its exports are the entry points): each declared name, how, and its text. */
function moduleDeclarations(source: string): { name: string; kind: string; text: string }[] {
  return Parser.parse(source, { ecmaVersion: "latest", sourceType: "module" }).body.flatMap((statement) => {
    if (statement.type === "ExportNamedDeclaration") return [];
    if (statement.type === "FunctionDeclaration") return [{ name: statement.id.name, kind: "function", text: source.slice(statement.start, statement.end) }];
    if (statement.type !== "VariableDeclaration") return [{ name: source.slice(statement.start, statement.end), kind: statement.type, text: "" }];
    return statement.declarations.map((declared) =>
      ({ name: source.slice(declared.id.start, declared.id.end), kind: statement.kind, text: source.slice(declared.start, declared.end) }));
  });
}

async function loadClass(content: SerializedGraph) {
  const script = compileGraphDocument(content, { path: "assets/Counter.class.hasset" });
  return loadCompiledModule(script!, "Counter");
}

describe("helpers shared by the graphs of one Class", () => {
  const count = { id: "count", kind: "variable" as const, name: "Count", typeId: "int", defaultValue: 3 };

  /** Runs `entries` in order and returns what their Print nodes logged. */
  function run(module: Awaited<ReturnType<typeof loadClass>>, entries: string[]): string[] {
    const logs: string[] = [];
    const ctx = {
      self: {},
      $getVariable: () => 3,
      $getVariableFrom: () => 3,
      formatValue: String,
      log: (_severity: string, _category: string, message: string) => logs.push(message),
      checkInfiniteLoop: () => {},
    };
    for (const entry of entries) (module[entry] as (context: unknown) => void)(ctx);
    return logs;
  }

  it("runs a For Loop with a wired Last Index in the Event Graph and another in a Function", async () => {
    const module = await loadClass({
      ...loopToCount({ id: "begin", type: "flow.event.beginPlay", position: at, data: {} }, "execOut"),
      members: [count, { id: "tally", kind: "function", name: "Tally" }],
      functionGraphs: { tally: loopToCount(functionInput("input"), "exec") },
    });
    expect(run(module, ["onBeginPlay", "Tally"])).toEqual(["1", "2", "3", "1", "2", "3"]);
  });

  it("runs a For Loop with a wired Last Index in each of two Functions", async () => {
    const module = await loadClass({
      nodes: [], edges: [],
      members: [count, { id: "first", kind: "function", name: "First" }, { id: "second", kind: "function", name: "Second" }],
      functionGraphs: { first: loopToCount(functionInput("a"), "exec"), second: loopToCount(functionInput("b"), "exec") },
    });
    expect(run(module, ["First", "Second"])).toEqual(["1", "2", "3", "1", "2", "3"]);
  });

  it("binds a Custom Event of the Event Graph from a Function through Create Event", async () => {
    const pins = [{ name: "Correct", typeId: "bool", direction: "in" as const }];
    const module = await loadClass({
      nodes: [
        { id: "event", type: "flow.event.custom", position: at, data: { name: "HandleGate", pins } },
        { id: "log", type: "debug.log", position: at, data: {} },
      ],
      edges: [
        { id: "e1", source: "event", sourceHandle: "execOut", target: "log", targetHandle: "execIn" },
        { id: "e2", source: "event", sourceHandle: "Correct", target: "log", targetHandle: "message" },
      ],
      members: [{ id: "bind", kind: "function", name: "BindGate" }],
      functionGraphs: {
        bind: {
          nodes: [
            functionInput("input"),
            { id: "create", type: "flow.delegate.create", position: at, data: { memberName: "HandleGate", memberKind: "event", pins } },
            { id: "binding", type: "flow.dispatcher.bind", position: at, data: { name: "OnGate", pins, implicitSelf: true } },
          ],
          edges: [
            { id: "f1", source: "input", sourceHandle: "exec", target: "binding", targetHandle: "execIn" },
            { id: "f2", source: "create", sourceHandle: "event", target: "binding", targetHandle: "event" },
          ],
        },
      },
    });
    const self = {};
    const bound: unknown[][] = [];
    (module.BindGate as (context: unknown) => void)({
      self,
      eventDelegate: (...delegate: unknown[]) => delegate,
      bindDispatcher: (...binding: unknown[]) => bound.push(binding),
      checkInfiniteLoop: () => {},
    });
    expect(bound).toEqual([[self, "OnGate", [self, "HandleGate", "event", ["Correct"]]]]);
  });

  it("may be declared again by another graph, always with the same text for one name", () => {
    const registry = createDefaultNodeRegistry();
    registry.registerAll(extensionNodeDefinitions(extension));
    const findings = new Set<string>();
    const textOf = new Map<string, string>();
    const neverCompiled = new Set(registry.list().map((def) => def.id));
    let graphs = 0;
    for (const def of registry.list()) {
      // Inputs left at their defaults, then read from a variable: a helper may be needed only for one of them.
      for (const source of [null, "int", "map", "vector3"]) {
        let compiled: string;
        try {
          // Every graph of a Class has its own id, which names made for that graph alone carry.
          compiled = compileGraph(graphAround(registry, def, source, `graph${graphs++}`), {
            assetGuid: "class", className: "Class", registry, instrumentInfiniteLoops: true, instrumentExecutionTrace: true,
          }).source;
        } catch {
          continue;
        }
        neverCompiled.delete(def.id);
        for (const { name, kind, text } of moduleDeclarations(compiled)) {
          // `const`, `let` and `class` refuse a second declaration, which stops the whole module from loading.
          if (kind !== "var" && kind !== "function") findings.add(`${def.id}: ${kind} ${name}`);
          // The last declaration wins, so another text would change what the first graph runs.
          if ((textOf.get(name) ?? text) !== text) findings.add(`${def.id}: another ${name}`);
          textOf.set(name, text);
        }
      }
    }
    expect([...findings]).toEqual([]);
    expect([...neverCompiled]).toEqual([]);
  }, 30_000);
});

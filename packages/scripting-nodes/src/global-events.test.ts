import { describe, expect, it } from "vitest";
import {
  arrayOf,
  compileGraph,
  EXEC,
  INT,
  STRING,
  structRef,
  validateGraphs,
  type GraphNode,
  type LogicGraph,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";
import { globalEventNodeTitle } from "./global-events";

const registry = createDefaultNodeRegistry();

const FIELDS = [
  { name: "Points", typeId: "int", direction: "in" },
  { name: "Tags", typeId: "string", container: "array", direction: "in" },
  { name: "Info", typeId: "struct", typeClassId: "struct-guid", direction: "in" },
  // A field may take a fixed pin's name: its pin gets a suffix, its value keeps the name.
  { name: "execOut", typeId: "string", direction: "in" },
];

function node(id: string, typeId: string, properties: Record<string, unknown>): GraphNode {
  return { id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties };
}

const pinRows = (graphNode: GraphNode) => graphNode.pins.map((pin) => [pin.id, pin.name, pin.direction, pin.type]);

describe("Global Event nodes", () => {
  it("give the event node one output per field and the call node one input per field, in field order", () => {
    const properties = { globalEventGuid: "ge-1", globalEventName: "Score Changed", pins: FIELDS };
    expect(pinRows(node("event", "globalEvent.event", properties))).toEqual([
      ["execOut", "then", "out", EXEC],
      ["Points", "Points", "out", INT],
      ["Tags", "Tags", "out", arrayOf(STRING)],
      ["Info", "Info", "out", structRef("struct-guid")],
      ["execOut__arg", "execOut", "out", STRING],
    ]);
    expect(pinRows(node("call", "globalEvent.call", properties))).toEqual([
      ["execIn", "exec", "in", EXEC],
      ["execOut", "then", "out", EXEC],
      ["Points", "Points", "in", INT],
      ["Tags", "Tags", "in", arrayOf(STRING)],
      ["Info", "Info", "in", structRef("struct-guid")],
      ["execOut__arg", "execOut", "in", STRING],
    ]);
  });

  it("are titled Global <Name> and Call Global <Name>", () => {
    expect([globalEventNodeTitle("event", "Score Changed"), globalEventNodeTitle("call", "Score Changed")])
      .toEqual(["Global Score Changed", "Call Global Score Changed"]);
  });

  it("compile the event node to an entry named after the asset guid, and the call to one host call by name", () => {
    const properties = { globalEventGuid: "ge-1", globalEventName: "Score Changed", pins: FIELDS.slice(0, 2) };
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node("begin", "flow.event.beginPlay", {}),
        node("call", "globalEvent.call", { ...properties, "default:Points": 4 }),
        node("tags", "array.make", { count: 1, "default:item0": "red" }),
        node("event", "globalEvent.event", properties),
        node("print", "debug.print", {}),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "call", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "tags", sourcePinId: "out", targetNodeId: "call", targetPinId: "Tags" },
        { id: "e3", sourceNodeId: "event", sourcePinId: "execOut", targetNodeId: "print", targetPinId: "execIn" },
        { id: "e4", sourceNodeId: "event", sourcePinId: "Points", targetNodeId: "print", targetPinId: "value" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", className: "C", registry });
    expect(compiled.entryPoints.map((entry) => [entry.name, entry.event])).toEqual([
      ["onBeginPlay", "onBeginPlay"],
      ["onGlobalEvent_ge_1", "onGlobalEvent_ge_1"],
    ]);
    const module = new Function(`${compiled.source.replace(/^export /gm, "")}\nreturn { onBeginPlay, onGlobalEvent_ge_1 };`)() as
      Record<string, (ctx: unknown) => void>;
    const calls: unknown[][] = [];
    const printed: unknown[] = [];
    module.onBeginPlay!({ self: null, callGlobalEvent: (...args: unknown[]) => calls.push(args) });
    module.onGlobalEvent_ge_1!({ self: null, commandArgs: { Points: 9 }, print: (value: unknown) => printed.push(value), formatValue: String });
    expect(calls).toEqual([["ge-1", { Points: 4, Tags: ["red"] }]]);
    expect(printed[0]).toBe("9");
  });

  it("report a second event node of one Global Event in a graph, and any in a function", () => {
    const event = (id: string, guid: string) => node(id, "globalEvent.event", { globalEventGuid: guid, globalEventName: guid, pins: [], title: `Global ${guid}` });
    const codes = (graph: LogicGraph) =>
      validateGraphs([graph], { assetGuid: "a" }, { registry }).map((diagnostic) => [diagnostic.code, diagnostic.nodeId]);
    expect(codes({ id: "g", kind: "event", nodes: [event("a", "ping"), event("b", "pong"), event("c", "ping")], edges: [] }))
      .toEqual([["event.duplicate", "c"]]);
    expect(codes({ id: "f", kind: "function", nodes: [event("a", "ping")], edges: [] })).toEqual([["event.in_function", "a"]]);
  });
});

import { describe, expect, it } from "vitest";
import { classVariableNameOf, formatValue } from "@haptic/core";
import { compileGraph, type DefaultSchemas, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";

const registry = createDefaultNodeRegistry();

/** Documents name an Enum's members and a Structure's fields by id; the game compares and keys them by name. */
const typeSchemas: DefaultSchemas = {
  enums: { team: { name: "Team", members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Blue", value: 1 }] } },
  structs: {
    stats: {
      name: "Stats",
      fields: [
        { id: "f-health", name: "Health", typeId: "int", defaultValue: 100 },
        { id: "f-team", name: "Team", typeId: "enum", typeClassId: "team" },
        { id: "f-rival", name: "Rival", typeId: "enum", typeClassId: "team", defaultValue: "m-blue" },
        { id: "f-counts", name: "Counts", typeId: "int", container: "map", keyTypeId: "string", defaultValue: [{ key: "apple", value: 2 }] },
        { id: "f-tags", name: "Notes", typeId: "string", container: "array" },
        { id: "f-spot", name: "Spot", typeId: "struct", typeClassId: "spot" },
      ],
    },
    spot: { name: "Spot", fields: [{ id: "f-name", name: "Name", typeId: "string", defaultValue: "camp" }] },
  },
};
const STATS = { Health: 100, Team: "Red", Rival: "Blue", Counts: new Map([["apple", 2]]), Notes: [], Spot: { Name: "camp" } };

const ENUM = { typeId: "enum", typeClassId: "team" };
const STRUCT = { typeId: "struct", typeClassId: "stats" };
const TEAM_NODE = { enumGuid: "team", members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Blue", value: 1 }] };
const statsNode = { structGuid: "stats", fields: typeSchemas.structs.stats!.fields };

function node(id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode {
  return { id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties };
}
const variable = (id: string, name: string, type: Record<string, unknown>) =>
  node(id, "variables.get", { variableName: name, implicitSelf: true, ...type });
/** `from.pin > to.pin` */
function wires(...list: string[]): LogicGraph["edges"] {
  return list.map((text, index) => {
    const [source, target] = text.split(" > ").map((end) => [end.slice(0, end.indexOf(".")), end.slice(end.indexOf(".") + 1)] as const);
    return { id: `w${index}`, sourceNodeId: source![0], sourcePinId: source![1], targetNodeId: target![0], targetPinId: target![1] };
  });
}

type Run = { printed: unknown[]; variables: Record<string, unknown> };
/** Compiles and runs the graph from its Entry; Print keeps each value as it is. */
function run(nodes: GraphNode[], edges: string[], variables: Record<string, unknown> = {}, schemas: DefaultSchemas | undefined = typeSchemas,
  context: Record<string, unknown> = {}): Run {
  const { source } = compileGraph(
    { id: "g", kind: "event", nodes: [node("start", "flow.entry"), ...nodes], edges: wires(...edges) },
    { assetGuid: "a", registry, ...(schemas ? { typeSchemas: schemas } : {}) },
  );
  const module = new Function(`${source.replace(/export /g, "")}\nreturn { run };`)() as { run(ctx: unknown): void };
  const printed: unknown[] = [];
  const reference = (_target: unknown, key: string) => {
    const name = classVariableNameOf(key)!;
    return { get: () => variables[name], peek: () => variables[name], set: (value: unknown) => { variables[name] = value; } };
  };
  module.run({
    $getVariable: (key: string) => variables[classVariableNameOf(key)!], $variableReference: reference,
    formatValue: (value: unknown) => value, print: (value: unknown) => printed.push(value), ...context,
  });
  return { printed, variables };
}

describe("a value a graph finds missing", () => {
  const array = (type: Record<string, unknown>) => variable("source", "Items", { ...type, container: "array" });
  const map = (type: Record<string, unknown>) => variable("source", "Items", { ...type, container: "map", keyTypeId: "string" });
  const reads: Array<[title: string, read: GraphNode, source: typeof array, input: string, items: unknown]> = [
    ["Get Array Item outside the Array", node("read", "array.get", { "default:index": 4 }), array, "array", []],
    ["Get First Array Item of an empty Array", node("read", "array.first"), array, "array", []],
    ["Get Last Array Item of an empty Array", node("read", "array.last"), array, "array", []],
    ["Random Array Item of an empty Array", node("read", "random.arrayItem"), array, "array", []],
    ["Get Map Value with a missing key", node("read", "map.get", { "default:key": "none" }), map, "map", new Map()],
  ];

  it.each(reads)("%s gives an Enum's first member and a new Structure value", (_title, read, source, input, items) => {
    const out = read.typeId === "random.arrayItem" ? "item" : "out";
    const read1 = (type: Record<string, unknown>, schemas?: DefaultSchemas) => run(
      [source(type), read, node("print", "debug.print")],
      ["start.execOut > print.execIn", `source.value > read.${input}`, `read.${out} > print.value`],
      { Items: items }, schemas, { randomDraw: () => ({ index: -1 }) },
    ).printed;
    expect(read1(ENUM)).toEqual(["Red"]);
    expect(read1(STRUCT)).toEqual([STATS]);
    // One the project does not have keeps its empty value.
    expect(read1(ENUM, { enums: {}, structs: {} })).toEqual([""]);
    expect(read1(STRUCT, { enums: {}, structs: {} })).toEqual([{}]);
  });

  it("Find Array Item by Field gives a new Structure value when nothing matches", () => {
    const find = node("read", "array.findByField", { "default:value": 7, field: "f-health", fieldRow: typeSchemas.structs.stats!.fields[0] });
    expect(run([variable("source", "Items", { ...STRUCT, container: "array" }), find, node("print", "debug.print")],
      ["start.execOut > print.execIn", "source.value > read.array", "read.item > print.value"], { Items: [] }).printed).toEqual([STATS]);
  });

  it("Break Structure and Set Structure Members read a field the value lacks as the field's default", () => {
    const breaks = node("read", "struct.break", statsNode);
    const prints = ["f-health", "f-team", "f-rival", "f-counts", "f-spot"].map((_field, index) => node(`print${index}`, "debug.print"));
    expect(run([variable("source", "Item", STRUCT), breaks, ...prints], [
      "start.execOut > print0.execIn", "source.value > read.in",
      ...["f-health", "f-team", "f-rival", "f-counts", "f-spot"].map((field, index) => `read.${field} > print${index}.value`),
      ...[1, 2, 3, 4].map((index) => `print${index - 1}.execOut > print${index}.execIn`),
    ], { Item: {} }).printed).toEqual([100, "Red", "Blue", STATS.Counts, STATS.Spot]);
    expect(run([variable("source", "Item", STRUCT), node("read", "struct.setMembers", { ...statsNode, "default:f-health": 5 }), node("print", "debug.print")],
      ["start.execOut > print.execIn", "source.value > read.in", "read.out > print.value"], { Item: {} }).printed).toEqual([{ ...STATS, Health: 5 }]);
  });

  it.each(["constructor", "toString", "hasOwnProperty", "valueOf", "__proto__"])("a field or an output named %s that is not there reads as its default, not as what every object inherits", (name) => {
    const fields = [{ id: "f", name, typeId: "int", defaultValue: 9 }, { id: "g", name: "Other", typeId: "int", defaultValue: 1 }], schemas = { enums: {}, structs: { rec: { name: "Rec", fields } } };
    const rec = { typeId: "struct", typeClassId: "rec" }, data = { structGuid: "rec", fields }, prints = [0, 1, 2].map((index) => node(`print${index}`, "debug.print"));
    const call = (id: string, pure: boolean) => node(id, "functions.call", { functionName: "f", classId: "L", static: true, pure, pins: [{ id: "o", name, direction: "out", typeId: "int" }] });
    expect(run([variable("source", "Item", rec), node("read", "struct.break", data), call("pure", true), call("call", false), ...prints], [
      "start.execOut > call.execIn", "call.execOut > print0.execIn", "print0.execOut > print1.execIn", "print1.execOut > print2.execIn",
      "source.value > read.in", "read.f > print0.value", "pure.o > print1.value", "call.o > print2.value",
    ], { Item: { Other: 1 } }, schemas, { invokeFunction: () => ({}) }).printed).toEqual([9, 0, 0]);
    const items = { ...rec, container: "array" }, held = Object.fromEntries([["Other", 3], [name, 9]]), pick = { fieldId: "f", fields };
    const found = run([variable("source", "Items", items), node("read", "array.findByField", { "default:value": 9, ...pick }), node("print", "debug.print")],
      ["start.execOut > print.execIn", "source.value > read.array", "read.index > print.value"], { Items: [{ Other: 1 }, held] }, schemas).printed;
    expect(found).toEqual([0]);
    const sorted = run([variable("source", "Items", items), node("sort", "array.sortByField", { ...pick })], ["start.execOut > sort.execIn", "source.value > sort.target"],
      { Items: [Object.fromEntries([["Other", 3], [name, 12]]), { Other: 1 }] }, schemas).variables.Items as Array<{ Other: number }>;
    expect(sorted.map((item) => item.Other)).toEqual([1, 3]);
  });

  it("a Call reads an output its function never set, and an Output node returns a Structure nothing sets, as new values", () => {
    const pins = [{ id: "team", name: "Team", direction: "out", ...ENUM }, { id: "stats", name: "Stats", direction: "out", ...STRUCT }];
    for (const pure of [false, true]) {
      const call = node("read", "functions.call", { functionName: "f", classId: "L", static: true, pure, pins });
      expect(run([call, node("print", "debug.print"), node("print2", "debug.print")], [
        ...(pure ? ["start.execOut > print.execIn"] : ["start.execOut > read.execIn", "read.execOut > print.execIn"]),
        "print.execOut > print2.execIn", "read.team > print.value", "read.stats > print2.value",
      ], {}, typeSchemas, { invokeFunction: () => ({}) }).printed).toEqual(["Red", STATS]);
    }
    const { source } = compileGraph({
      id: "f", kind: "function",
      nodes: [node("in", "flow.function.input", { pins: [] }),
        node("out", "flow.function.output", { pins: [{ name: "then", direction: "out", typeId: "exec" }, pins[1]!] })],
      edges: wires("in.exec > out.then"),
    }, { assetGuid: "a", registry, typeSchemas, exportName: "f" });
    expect(source).toContain("return { Stats: __structDefault_stats() };");
  });

  it("Resize Array adds new members and new Structure values, each its own", () => {
    const resize = (type: Record<string, unknown>) => run(
      [variable("source", "Items", { ...type, container: "array" }), node("read", "array.resize", { "default:size": 2 })],
      ["start.execOut > read.execIn", "source.value > read.target"], { Items: [] },
    ).variables.Items as unknown[];
    expect(resize(ENUM)).toEqual(["Red", "Red"]);
    const stats = resize(STRUCT);
    expect(stats).toEqual([STATS, STATS]);
    expect(stats[0]).not.toBe(stats[1]);
  });

  it.each<[title: string, GraphNode[], string[], read: (run: Run) => unknown]>([
    ["Set Variable", [variable("source", "Item", STRUCT), node("use", "variables.set", { variableName: "Item", implicitSelf: true, ...STRUCT })], [], ({ variables }) => variables.Item],
    ["Append Array Item", [variable("source", "Items", { ...STRUCT, container: "array" }), node("use", "array.append")], ["source.value > use.target"], ({ variables }) => (variables.Items as unknown[])[0]],
    ["a Call", [node("use", "functions.call", { functionName: "f", classId: "L", static: true, pins: [{ id: "in", name: "In", direction: "in", ...STRUCT }] })], [], ({ variables }) => variables.sent],
  ])("an unconnected Structure input of %s has each field at its default", (_title, nodes, edges, read) => {
    const sent: Record<string, unknown> = { Items: [] };
    const result = run(nodes, ["start.execOut > use.execIn", ...edges], sent, typeSchemas,
      { $setVariable: (key: string, value: unknown) => { sent[classVariableNameOf(key)!] = value; }, invokeFunction: (_target: unknown, _name: string, args: { In: unknown }) => { sent.sent = args.In; } });
    expect(read(result)).toEqual(STATS);
  });

  it.each<[title: string, type: Record<string, unknown>, writes: Array<(value: never) => unknown>, expected: unknown]>([
    ["Structure", STRUCT, [(value: typeof STATS) => (value.Notes as string[]).push("x"), (value: typeof STATS) => value.Counts.set("pear", 1), (value: typeof STATS) => value.Counts.clear(),
      (value: typeof STATS) => { value.Health = 1; }, (value: typeof STATS) => { value.Spot.Name = "cave"; }], STATS],
    ["Map", { ...STRUCT, container: "map", keyTypeId: "string" }, [(value: Map<string, unknown>) => value.set("a", 1)], new Map()],
    ["Array", { ...STRUCT, container: "array" }, [(value: unknown[]) => value.push(1)], []],
    ["Transform", { typeId: "transform" }, [(value: { position: { x: number } }) => { value.position.x = 4; }],
      { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }],
  ])("a script that writes to the %s an unconnected input gave changes no other use of it", (_title, type, writes, expected) => {
    const set = node("use", "variables.set", { variableName: "Item", implicitSelf: true, ...type });
    const { source } = compileGraph({ id: "g", kind: "event", nodes: [node("start", "flow.entry"), set], edges: wires("start.execOut > use.execIn") }, { assetGuid: "a", registry, typeSchemas });
    const module = new Function(`${source.replace(/export /g, "")}\nreturn { run };`)() as { run(ctx: unknown): void };
    const use = () => { let given: unknown; module.run({ $setVariable: (_key: string, value: unknown) => { given = value; } }); return given; };
    for (const write of writes) expect(() => write(use() as never)).toThrow(TypeError);
    expect(use()).toEqual(expected);
  });

  it("an Execute Script body may change the Structure its own unconnected input gives: the next run gets a new one", () => {
    const script = node("script", "debug.executeScript", { inputs: [{ name: "item", type: { kind: "structRef", guid: "stats" } }], outputs: [], body: 'ctx.print(item.Notes.length); item.Notes.push("x"); item.Counts.clear();' });
    const { source } = compileGraph({ id: "g", kind: "event", nodes: [node("start", "flow.entry"), script], edges: wires("start.execOut > script.execIn") }, { assetGuid: "a", registry, typeSchemas });
    const module = new Function(`${source.replace(/export /g, "")}\nreturn { run };`)() as { run(ctx: unknown): void };
    const printed: unknown[] = [];
    for (let time = 0; time < 2; time++) module.run({ print: (value: unknown) => printed.push(value) });
    expect(printed).toEqual([0, 0]);
  });

  it("an unconnected Structure field of Make Structure that has no default of its own has each field at its default", () => {
    const made = run([node("make", "struct.make", statsNode), node("print", "debug.print")], ["start.execOut > print.execIn", "make.out > print.value"]).printed;
    expect((made[0] as typeof STATS).Spot).toEqual(STATS.Spot);
  });

  it("an Any output that was never set is None, which shows as null", () => {
    const call = node("read", "functions.call", { functionName: "f", classId: "L", static: true, pins: [{ id: "any", name: "Any", direction: "out", typeId: "wildcard" }] });
    expect(call.pins.find((pin) => pin.id === "any")!.type.kind).toBe("boxedWildcard");
    expect(run([node("print", "debug.print"), call], ["start.execOut > print.execIn", "read.any > print.value"], {}, typeSchemas, { formatValue }).printed).toEqual(["null"]);
    expect(run([node("print", "debug.print"), call], ["start.execOut > read.execIn", "read.execOut > print.execIn", "read.any > print.value"],
      {}, typeSchemas, { formatValue, invokeFunction: () => ({}) }).printed).toEqual(["null"]);
  });

  it("Switch on Enum takes the first member's output after a missing item, not Default", () => {
    const first = node("first", "debug.printString", { "default:inString": "first" });
    const other = node("other", "debug.printString", { "default:inString": "default" });
    const pick = node("switch", "enum.switch", TEAM_NODE);
    const firstCase = pick.pins.find((pin) => pin.name === "Red")!.id;
    expect(run([array(ENUM), node("read", "array.get", { "default:index": 4 }), pick, first, other], [
      "start.execOut > switch.execIn", "source.value > read.array", "read.out > switch.value",
      `switch.${firstCase} > first.execIn`, "switch.default > other.execIn",
    ], { Items: [] }).printed).toEqual(["first"]);
  });
});

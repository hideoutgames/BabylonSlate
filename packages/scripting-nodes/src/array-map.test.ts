import { describe, expect, it } from "vitest";
import {
  BOOL,
  INT,
  STRING,
  arrayOf,
  compileGraph,
  pinTypeKey,
  resolveWildcardPinTypes,
  validateGraphs,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import {
  createDefaultNodeRegistry,
  localVariablePreamble,
} from "./index";
import { classVariableKey } from "@haptic/core";

function node(
  registry: NodeRegistry,
  id: string,
  typeId: string,
  properties: Record<string, unknown> = {},
): GraphNode {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node ${typeId}`);
  return {
    id,
    typeId,
    position: { x: 0, y: 0 },
    pins: def.pins(properties),
    properties,
  };
}

function edge(
  id: string,
  sourceNodeId: string,
  sourcePinId: string,
  targetNodeId: string,
  targetPinId: string,
) {
  return { id, sourceNodeId, sourcePinId, targetNodeId, targetPinId };
}

function loadModule(source: string): Record<string, unknown> {
  const body = source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  return new Function(`${body}\nreturn { run };`)() as Record<string, unknown>;
}

function runLog(source: string, ctx: Record<string, unknown> = {}): string[] {
  const mod = loadModule(source);
  const logs: string[] = [];
  (mod.run as (ctx: unknown) => void)({
    formatValue: (v: unknown) => String(v),
    log: (_s: string, _c: string, message: string) => logs.push(message),
    ...ctx,
  });
  return logs;
}

/** A local Int Array variable's Get or Set node properties, named `name`. */
const localArray = (name = "Items", typeId = "int") =>
  ({ variableName: name, typeId, container: "array", scope: "local", implicitSelf: true });

/** Compiles `graph` with local variables holding `locals` (name to starting items) as a function declares them. */
function compileWithLocals(graph: LogicGraph, registry: NodeRegistry, locals: Record<string, unknown[]>, typeId = "int") {
  return compileGraph(graph, {
    assetGuid: "a", registry,
    localPreamble: localVariablePreamble(Object.entries(locals).map(([name, defaultValue]) => ({ name, typeId, container: "array", defaultValue }))),
  });
}

/** A Log node whose message is a fresh read of the local `name`, joined with commas. */
function logJoined(registry: NodeRegistry, id: string, name = "Items"): { nodes: GraphNode[]; edges: ReturnType<typeof edge>[] } {
  return {
    nodes: [node(registry, id, "debug.log"), node(registry, `${id}Get`, "variables.get", localArray(name)), node(registry, `${id}Join`, "string.join", { "default:separator": "," })],
    edges: [edge(`${id}e1`, `${id}Get`, "value", `${id}Join`, "array"), edge(`${id}e2`, `${id}Join`, "out", id, "message")],
  };
}

/** Every node that changes the array, Map or TagContainer variable wired to its Target, and that Target's name. */
const MUTATORS: ReadonlyArray<[id: string, target: string]> = [
  ["array.append", "Target Array"], ["array.appendArray", "Target Array"], ["array.set", "Target Array"],
  ["array.insert", "Target Array"], ["array.removeIndex", "Target Array"], ["array.removeItem", "Target Array"],
  ["array.clear", "Target Array"], ["array.reverse", "Target Array"], ["array.sort", "Target Array"],
  ["array.addUnique", "Target Array"], ["array.swap", "Target Array"], ["array.resize", "Target Array"],
  ["random.shuffleArray", "Target Array"], ["random.seededShuffleArray", "Target Array"],
  ["map.set", "Target Map"], ["map.remove", "Target Map"], ["map.clear", "Target Map"],
  ["tags.add", "Target Tags"], ["tags.remove", "Target Tags"], ["tags.clear", "Target Tags"],
];

describe("array-map nodes", () => {
  it("Has Array Item, Find Array Item, Add Unique and Remove Array Item all find NaN", () => {
    const registry = createDefaultNodeRegistry();
    const variable = (id: string, name: string, container?: string) =>
      node(registry, id, "variables.get", { variableName: name, typeId: "float", implicitSelf: true, ...(container ? { container } : {}) });
    const items = [1, Number.NaN];
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"), variable("items", "Items", "array"), variable("nan", "Nothing"),
        node(registry, "has", "array.contains"), node(registry, "find", "array.find"),
        node(registry, "add", "array.addUnique"), node(registry, "remove", "array.removeItem"),
        ...["has", "find", "add", "remove"].map((id) => node(registry, `${id}Log`, "debug.log")),
      ],
      edges: [
        edge("x1", "entry", "execOut", "hasLog", "execIn"), edge("x2", "hasLog", "execOut", "findLog", "execIn"),
        edge("x3", "findLog", "execOut", "add", "execIn"), edge("x4", "add", "execOut", "addLog", "execIn"),
        edge("x5", "addLog", "execOut", "remove", "execIn"), edge("x6", "remove", "execOut", "removeLog", "execIn"),
        ...["has", "find"].map((id) => edge(`${id}a`, "items", "value", id, "array")),
        ...["add", "remove"].map((id) => edge(`${id}a`, "items", "value", id, "target")),
        ...["has", "find", "add", "remove"].map((id) => edge(`${id}n`, "nan", "value", id, "item")),
        edge("r1", "has", "out", "hasLog", "message"), edge("r2", "find", "out", "findLog", "message"),
        edge("r3", "add", "index", "addLog", "message"), edge("r4", "remove", "success", "removeLog", "message"),
      ],
    };
    let stored: unknown = items;
    const logs = runLog(compileGraph(graph, { assetGuid: "a", registry }).source, {
      $getVariable: (key: string) => key === classVariableKey("Items") ? stored : Number.NaN,
      $variableReference: () => ({ get: () => stored, peek: () => stored, set: (value: unknown) => { stored = value; } }),
    });
    expect(logs).toEqual(["true", "1", "1", "true"]);
    expect(stored).toEqual([1]);
  });

  it("Make Array exposes dynamic shared-T item pins from count", () => {
    const def = createDefaultNodeRegistry().get("array.make")!;
    const pins = def.pins({ count: 3 });
    expect(pins.map((pin) => pin.id)).toEqual([
      "item0",
      "item1",
      "item2",
      "out",
    ]);
    expect(
      pins.slice(0, 3).every((pin) => pin.type.kind === "resolvingWildcard"),
    ).toBe(true);
    expect(pins[3]?.type).toEqual(arrayOf({ kind: "resolvingWildcard" }));
  });

  it.each([
    { properties: {}, items: ["item0"] },
    { properties: { count: 0 }, items: [] },
    { properties: { count: 40 }, items: Array.from({ length: 32 }, (_, i) => `item${i}`) },
  ])("Make Array with $properties has $items.length item inputs", ({ properties, items }) => {
    const def = createDefaultNodeRegistry().get("array.make")!;
    expect(def.pins(properties).map((pin) => pin.id)).toEqual([...items, "out"]);
  });

  it("types Make Array's items and Out from a stored item type instead of their wires", () => {
    const def = createDefaultNodeRegistry().get("array.make")!;
    const texture = { kind: "assetRef", assetType: "Texture" };
    const pins = def.pins({ count: 2, itemType: texture });
    expect(pins.map((pin) => [pin.id, pin.type])).toEqual([
      ["item0", texture],
      ["item1", texture],
      ["out", arrayOf(texture as never)],
    ]);
  });

  it.each([
    { itemType: "int" },
    { itemType: { kind: "exec" } },
    { itemType: { kind: "resolvingWildcard" } },
    { itemType: { kind: "array", element: INT } },
    { itemType: { kind: "map", key: INT, value: INT } },
    { itemType: { kind: "delegate", inputs: [], outputs: [] } },
    { itemType: { kind: "assetRef" } },
    { itemType: { kind: "structRef", guid: " " } },
  ])("keeps Make Array's wildcard items for an unusable stored type $itemType", ({ itemType }) => {
    const def = createDefaultNodeRegistry().get("array.make")!;
    expect(def.pins({ count: 1, itemType }).map((pin) => pin.type)).toEqual([
      { kind: "resolvingWildcard" },
      arrayOf({ kind: "resolvingWildcard" }),
    ]);
  });

  it("types each Make Map side from its own stored type, leaving the other a wildcard", () => {
    const def = createDefaultNodeRegistry().get("map.make")!;
    const V = { kind: "resolvingWildcard", group: "V" };
    const K = { kind: "resolvingWildcard", group: "K" };
    expect(def.pins({ count: 1, keyType: { kind: "string" } }).map((pin) => pin.type)).toEqual([
      { kind: "string" },
      V,
      { kind: "map", key: { kind: "string" }, value: V },
    ]);
    expect(def.pins({ count: 1, valueType: { kind: "classRef", classId: "Actor" } }).map((pin) => pin.type)).toEqual([
      K,
      { kind: "classRef", classId: "Actor" },
      { kind: "map", key: K, value: { kind: "classRef", classId: "Actor" } },
    ]);
  });

  it("compiles and runs a Make Array whose stored item type types its unwired values", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "make", "array.make", { count: 2, itemType: INT, "default:item0": 4, "default:item1": 7 }),
        node(registry, "join", "string.join", { "default:separator": "," }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "log", "execIn"),
        edge("e2", "make", "out", "join", "array"),
        edge("e4", "join", "out", "log", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).not.toMatch(/\bundefined\b/);
    expect(runLog(compiled.source)).toEqual(["4,7"]);
  });

  it.each(["array.contains", "array.find", "array.append", "array.set", "array.insert", "debug.assertEqual"])(
    "%s takes its item's stored value as the type its other input's wire gives it, with no missing input",
    (typeId) => {
      const registry = createDefaultNodeRegistry();
      const assert = typeId === "debug.assertEqual";
      const changes = registry.get(typeId)!.pins({}).some((entry) => entry.id === "target");
      const source: GraphNode = changes
        ? node(registry, "source", "variables.get", localArray("Names", "string"))
        : {
          id: "source",
          typeId: "test.source",
          position: { x: 0, y: 0 },
          pins: [{ id: "out", name: "Out", kind: "data", direction: "out", type: assert ? STRING : arrayOf(STRING) }],
          properties: {},
        };
      const literal = assert ? "expected" : "item";
      // The node runs: an exec node from the entry, a pure one through Print, which reads its Out.
      const runs = registry.get(typeId)!.pins({}).some((entry) => entry.id === "execIn");
      const graph: LogicGraph = {
        id: "g",
        kind: "event",
        nodes: [
          node(registry, "entry", "flow.entry"),
          source,
          node(registry, "use", typeId, { [`default:${literal}`]: "Scripting" }),
          node(registry, "print", "debug.print"),
        ],
        edges: [
          edge("e1", "source", changes ? "value" : "out", "use", assert ? "actual" : changes ? "target" : "array"),
          ...(runs
            ? [edge("e2", "entry", "execOut", "use", "execIn")]
            : [edge("e2", "entry", "execOut", "print", "execIn"), edge("e3", "use", "out", "print", "value")]),
        ],
      };
      const missing = validateGraphs([graph], { assetGuid: "a" }, { registry })
        .filter((entry) => entry.code === "pin.missing_input")
        .map((entry) => entry.pinId);
      expect(missing).toEqual([]);
    },
  );

  it.each([
    [{ kind: "vec3" }, ["Sort Array cannot order Vector3 items, so it leaves the array in its order. Sort numbers, strings, Bools, Enums or Tags."]],
    [{ kind: "structRef", guid: "stats" }, ["Sort Array cannot order Weapon Stats items, so it leaves the array in its order. Sort numbers, strings, Bools, Enums or Tags."]],
    [INT, []], [STRING, []], [BOOL, []], [{ kind: "float" }, []], [{ kind: "enumRef", guid: "team" }, []],
  ] as const)("warns when Sort Array's items are %o, which it cannot order", (itemType, warnings) => {
    const registry = createDefaultNodeRegistry();
    const source: GraphNode = {
      id: "source", typeId: "test.source", position: { x: 0, y: 0 },
      pins: [{ id: "out", name: "Out", kind: "data", direction: "out", type: arrayOf(itemType as never) }],
      properties: {},
    };
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [node(registry, "entry", "flow.entry"), source, node(registry, "sort", "array.sort")],
      edges: [edge("e1", "entry", "execOut", "sort", "execIn"), edge("e2", "source", "out", "sort", "target")],
    };
    const structs = { stats: { name: "Weapon Stats", fields: [{ id: "damage", name: "Damage", typeId: "int" }] } };
    const found = validateGraphs([graph], { assetGuid: "a", structs }, { registry })
      .filter((entry) => entry.code === "array.sort_not_comparable");
    expect(found.map((entry) => entry.message)).toEqual(warnings);
    expect(found.every((entry) => entry.severity === "warning" && entry.nodeId === "sort" && entry.pinId === "target")).toBe(true);
  });

  it("resolves Make Array item wildcards from a concrete item wire", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "makeInt", "literal.makeInt", { "default:in": 4 }),
        node(registry, "make", "array.make", { count: 1 }),
      ],
      edges: [edge("e1", "makeInt", "out", "make", "item0")],
    };
    const resolved = resolveWildcardPinTypes(graph);
    expect(resolved.conflicts).toEqual([]);
    expect(resolved.resolved.get(pinTypeKey("make", "item0"))).toEqual(INT);
    expect(resolved.resolved.get(pinTypeKey("make", "out"))).toEqual(
      arrayOf(INT),
    );
  });

  it("changes the wired variable in place: Append Array Item's Index, then a second read sees the item", () => {
    const registry = createDefaultNodeRegistry();
    const log = logJoined(registry, "log");
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "items", "variables.get", localArray()),
        node(registry, "append", "array.append", { "default:item": 3 }),
        node(registry, "logIndex", "debug.log"),
        ...log.nodes,
      ],
      edges: [
        edge("e1", "entry", "execOut", "append", "execIn"),
        edge("e2", "items", "value", "append", "target"),
        edge("e3", "append", "execOut", "logIndex", "execIn"),
        edge("e4", "append", "index", "logIndex", "message"),
        edge("e5", "logIndex", "execOut", "log", "execIn"),
        ...log.edges,
      ],
    };
    const compiled = compileWithLocals(graph, registry, { Items: [1, 2] });
    expect(compiled.source).not.toMatch(/\bundefined\b/);
    expect(runLog(compiled.source)).toEqual(["2", "1,2,3"]);
  });

  it("compiles a Get Array Item miss to the typed default and Success off", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "make", "array.make", { count: 1, "default:item0": 9 }),
        node(registry, "get", "array.get", { "default:index": 5 }),
        node(registry, "branch", "flow.sequence", { count: 2 }),
        node(registry, "logValue", "debug.log"),
        node(registry, "logValid", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "branch", "execIn"),
        edge("e2", "make", "out", "get", "array"),
        edge("e4", "branch", "then0", "logValue", "execIn"),
        edge("e5", "branch", "then1", "logValid", "execIn"),
        edge("e6", "get", "out", "logValue", "message"),
        edge("e7", "get", "success", "logValid", "message"),
      ],
    };
    const make = graph.nodes.find((entry) => entry.id === "make")!;
    for (const pin of make.pins) {
      if (pin.id.startsWith("item")) pin.type = INT;
      if (pin.id === "out") pin.type = arrayOf(INT);
    }
    const get = graph.nodes.find((n) => n.id === "get")!;
    for (const pin of get.pins) {
      if (pin.id === "array") pin.type = arrayOf(INT);
      if (pin.id === "out") pin.type = INT;
      if (pin.id === "success") pin.type = BOOL;
    }
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(runLog(compiled.source)).toEqual(["0", "false"]);
  });

  it("Reverse Array changes the variable that Slice and First then read", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "items", "variables.get", localArray()),
        node(registry, "rev", "array.reverse"),
        node(registry, "read", "variables.get", localArray()),
        node(registry, "slice", "array.slice", { "default:start": 0, "default:end": 2 }),
        node(registry, "first", "array.first"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "rev", "execIn"),
        edge("e2", "items", "value", "rev", "target"),
        edge("e3", "rev", "execOut", "log", "execIn"),
        edge("e4", "read", "value", "slice", "array"),
        edge("e5", "slice", "out", "first", "array"),
        edge("e6", "first", "out", "log", "message"),
      ],
    };
    expect(runLog(compileWithLocals(graph, registry, { Items: [1, 2, 3] }).source)).toEqual(["3"]);
  });

  it("matches Vector items by value in Contains, Find Index and Remove Item", () => {
    const registry = createDefaultNodeRegistry();
    const item = { x: 1, y: 2, z: 3 };
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "vec", "vector.make3", { "default:x": 1, "default:y": 2, "default:z": 3 }),
        node(registry, "make", "array.make", { count: 1 }),
        node(registry, "contains", "array.contains", { "default:item": item }),
        node(registry, "find", "array.find", { "default:item": item }),
        node(registry, "points", "variables.get", localArray("Points", "vec3")),
        node(registry, "remove", "array.removeItem", { "default:item": item }),
        node(registry, "read", "variables.get", localArray("Points", "vec3")),
        node(registry, "length", "array.length"),
        node(registry, "logContains", "debug.log"),
        node(registry, "logFind", "debug.log"),
        node(registry, "logRemoved", "debug.log"),
        node(registry, "logLength", "debug.log"),
      ],
      edges: [
        edge("e1", "vec", "out", "make", "item0"),
        edge("e2", "make", "out", "contains", "array"),
        edge("e3", "make", "out", "find", "array"),
        edge("e4", "points", "value", "remove", "target"),
        edge("e5", "read", "value", "length", "array"),
        edge("e6", "entry", "execOut", "remove", "execIn"),
        edge("e7", "remove", "execOut", "logContains", "execIn"),
        edge("e8", "logContains", "execOut", "logFind", "execIn"),
        edge("e9", "logFind", "execOut", "logRemoved", "execIn"),
        edge("e9b", "logRemoved", "execOut", "logLength", "execIn"),
        edge("e10", "contains", "out", "logContains", "message"),
        edge("e11", "find", "out", "logFind", "message"),
        edge("e11b", "remove", "success", "logRemoved", "message"),
        edge("e12", "length", "out", "logLength", "message"),
      ],
    };
    const compiled = compileWithLocals(graph, registry, { Points: [{ x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: 0 }] }, "vec3");
    expect(runLog(compiled.source)).toEqual(["true", "0", "true", "1"]);
  });

  it.each([
    ["array.set", { "default:item": 7 }, "7,2,3"],
    ["array.removeIndex", {}, "2,3"],
    ["array.insert", { "default:item": 7 }, "7,1,2,3"],
  ] as const)("%s reads an impure index once for the check and the edit", (typeId, properties, expected) => {
    const registry = createDefaultNodeRegistry();
    const log = logJoined(registry, "log");
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "items", "variables.get", localArray()),
        node(registry, "roll", "range.randomInt", { "default:min": 0, "default:max": 9 }),
        node(registry, "edit", typeId, { ...properties }),
        ...log.nodes,
      ],
      edges: [
        edge("e1", "entry", "execOut", "edit", "execIn"),
        edge("e2", "items", "value", "edit", "target"),
        edge("e3", "roll", "value", "edit", "index"),
        edge("e4", "edit", "execOut", "log", "execIn"),
        ...log.edges,
      ],
    };
    let rolls = 0;
    expect(runLog(compileWithLocals(graph, registry, { Items: [1, 2, 3] }).source, { randomInRange: () => rolls++ })).toEqual([expected]);
    expect(rolls).toBe(1);
  });

  it("runs Append Array and Set Array Item on one variable, each change seen by the next", () => {
    const registry = createDefaultNodeRegistry();
    const log = logJoined(registry, "log");
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "makeB", "array.make", { count: 1, itemType: INT, "default:item0": 9 }),
        node(registry, "items1", "variables.get", localArray()),
        node(registry, "items2", "variables.get", localArray()),
        node(registry, "appendArr", "array.appendArray"),
        node(registry, "set", "array.set", { "default:index": 2, "default:item": 7 }),
        ...log.nodes,
      ],
      edges: [
        edge("e1", "entry", "execOut", "appendArr", "execIn"),
        edge("e2", "items1", "value", "appendArr", "target"),
        edge("e3", "makeB", "out", "appendArr", "other"),
        edge("e4", "appendArr", "execOut", "set", "execIn"),
        edge("e5", "items2", "value", "set", "target"),
        edge("e6", "set", "execOut", "log", "execIn"),
        ...log.edges,
      ],
    };
    expect(runLog(compileWithLocals(graph, registry, { Items: [1, 2] }).source)).toEqual(["1,2,7"]);
  });

  it("Append Array with the variable as Other appends its items once", () => {
    const registry = createDefaultNodeRegistry();
    const log = logJoined(registry, "log");
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "target", "variables.get", localArray()),
        node(registry, "other", "variables.get", localArray()),
        node(registry, "appendArr", "array.appendArray"),
        ...log.nodes,
      ],
      edges: [
        edge("e1", "entry", "execOut", "appendArr", "execIn"),
        edge("e2", "target", "value", "appendArr", "target"),
        edge("e3", "other", "value", "appendArr", "other"),
        edge("e4", "appendArr", "execOut", "log", "execIn"),
        ...log.edges,
      ],
    };
    expect(runLog(compileWithLocals(graph, registry, { Items: [1, 2] }).source)).toEqual(["1,2,1,2"]);
  });

  it.each([
    // Index, Success, the array after
    [1, "true", "1,9,2,3"],
    [3, "true", "1,2,3,9"],
    [4, "false", "1,2,3"],
    [-1, "false", "1,2,3"],
  ])("Insert Array Item at %s reports Success %s and leaves a bad index's array unchanged", (index, success, after) => {
    const registry = createDefaultNodeRegistry();
    const log = logJoined(registry, "logItems");
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "items", "variables.get", localArray()),
        node(registry, "insert", "array.insert", { "default:index": index, "default:item": 9 }),
        node(registry, "logSuccess", "debug.log"),
        ...log.nodes,
      ],
      edges: [
        edge("e1", "entry", "execOut", "insert", "execIn"),
        edge("e2", "items", "value", "insert", "target"),
        edge("e3", "insert", "execOut", "logSuccess", "execIn"),
        edge("e4", "logSuccess", "execOut", "logItems", "execIn"),
        edge("e5", "insert", "success", "logSuccess", "message"),
        ...log.edges,
      ],
    };
    expect(runLog(compileWithLocals(graph, registry, { Items: [1, 2, 3] }).source)).toEqual([success, after]);
  });

  it.each(MUTATORS)("%s is an exec node whose %s takes a variable, with no output that returns a container", (typeId, target) => {
    const pins = createDefaultNodeRegistry().get(typeId)!.pins({});
    expect(pins.filter((pin) => pin.kind === "exec").map((pin) => pin.id)).toEqual(["execIn", "execOut"]);
    expect(pins.find((pin) => pin.id === "target")).toMatchObject({ name: target, direction: "in", reference: "required" });
    expect(pins.filter((pin) => pin.direction === "out" && ["array", "map", "structRef"].includes(pin.type.kind))).toEqual([]);
  });
});

describe("what a container node's Target accepts", () => {
  const registry = createDefaultNodeRegistry();
  /** Error diagnostics on Append Array Item's Target when `source.pinId` is wired to it (or nothing is). */
  function targetErrors(source?: { node: GraphNode; pinId: string; extra?: GraphNode[]; extraEdges?: ReturnType<typeof edge>[] }) {
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [node(registry, "entry", "flow.entry"), node(registry, "add", "array.append", { "default:item": 1 }),
        ...(source ? [source.node, ...(source.extra ?? [])] : [])],
      edges: [edge("e1", "entry", "execOut", "add", "execIn"),
        ...(source ? [edge("e2", source.node.id, source.pinId, "add", "target"), ...(source.extraEdges ?? [])] : [])],
    };
    return validateGraphs([graph], { assetGuid: "a" }, { registry })
      .filter((entry) => entry.severity === "error")
      .map((entry) => `${entry.code} ${entry.nodeId}.${entry.pinId}: ${entry.message}`);
  }

  it("takes a variable's Get node", () => {
    expect(targetErrors({ node: node(registry, "get", "variables.get", localArray()), pinId: "value" })).toEqual([]);
    expect(targetErrors({
      node: node(registry, "get", "variables.get", { variableName: "Items", typeId: "int", container: "array", implicitSelf: true }), pinId: "value",
    })).toEqual([]);
  });

  it.each([
    ["Make Array", () => ({ node: node(registry, "made", "array.make", { count: 1, itemType: INT }), pinId: "out" })],
    ["a Get-only variable", () => ({
      node: node(registry, "made", "variables.get", { variableName: "Items", typeId: "int", container: "array", implicitSelf: true, getOnly: true }),
      pinId: "value",
    })],
    ["an array another node returns, such as Slice Array", () => ({
      node: node(registry, "made", "array.slice"), pinId: "out",
      extra: [node(registry, "items", "variables.get", localArray())],
      extraEdges: [edge("e3", "items", "value", "made", "array")],
    })],
  ])("refuses %s: nothing would be changed", (_label, source) => {
    expect(targetErrors(source()).filter((entry) => entry.startsWith("pin.invalid_reference"))).toEqual([
      "pin.invalid_reference add.target: \"Target Array\" on Append Array Item changes the variable wired to it, so it takes an Int Array variable's Get node; a value or a read-only property cannot be changed.",
    ]);
  });

  it("reports an unwired Target as an error: with no variable there is nothing to change", () => {
    expect(targetErrors()).toEqual(["pin.missing_input add.target: \"Target Array\" on Append Array Item is not connected, so the node has no variable to change and cannot run. Wire the variable's Get node into it."]);
  });

  it("reports a node saved in its old pure form, without a Target, until Refresh Node rebuilds it", () => {
    const old: GraphNode = {
      id: "old", typeId: "array.append", position: { x: 0, y: 0 }, properties: { "default:item": 3 },
      pins: [
        { id: "array", name: "Array", kind: "data", direction: "in", type: arrayOf(INT) },
        { id: "item", name: "Item", kind: "data", direction: "in", type: INT },
        { id: "out", name: "Out", kind: "data", direction: "out", type: arrayOf(INT) },
      ],
    };
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [node(registry, "entry", "flow.entry"), node(registry, "items", "variables.get", localArray()), old,
        node(registry, "set", "variables.set", localArray())],
      edges: [edge("e1", "entry", "execOut", "set", "execIn"), edge("e2", "items", "value", "old", "array"), edge("e3", "old", "out", "set", "value")],
    };
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry })
      .filter((entry) => entry.code === "node.outdated_pins")
      .map((entry) => [entry.severity, entry.nodeId, entry.message])).toEqual([
      ["error", "old", "Append Array Item has changed since this graph was saved and has no \"Target Array\" input. Right-click it, choose Refresh Node, then connect \"Target Array\" to the variable to change."],
    ]);
  });
});

describe("what a Map node's Key accepts", () => {
  const registry = createDefaultNodeRegistry();
  const lookup = { variableName: "Lookup", typeId: "int", container: "map", keyTypeId: "string", scope: "local", implicitSelf: true };
  /** Errors about a Key when the `container` variable is wired to `pinId` of the node, and nothing else is. */
  function keyErrors(typeId: string, pinId: string, container: "single" | "array" | "map") {
    const pure = registry.get(typeId)!.pure === true;
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [node(registry, "entry", "flow.entry"), node(registry, "get", "variables.get", { ...lookup, container }), node(registry, "map", typeId),
        ...(pure ? [node(registry, "log", "debug.log")] : [])],
      edges: [edge("key", "get", "value", "map", pinId),
        ...(pure ? [edge("e1", "entry", "execOut", "log", "execIn"), edge("e2", "map", "out", "log", "message")] : [edge("e1", "entry", "execOut", "map", "execIn")])],
    };
    return validateGraphs([graph], { assetGuid: "a" }, { registry })
      .filter((entry) => entry.pinId === pinId)
      .map((entry) => `${entry.severity} ${entry.code}: ${entry.message}`);
  }

  it.each([
    ["map.set", "key", "Set Map Value"], ["map.remove", "key", "Remove Map Key"], ["map.has", "key", "Has Map Key"],
    ["map.get", "key", "Get Map Value"], ["map.make", "key0", "Make Map"],
  ])("refuses a whole Map or Array on %s, which no Map variable can have as its Key Type", (typeId, pinId, title) => {
    const name = pinId === "key" ? "Key" : "Key 0";
    expect(keyErrors(typeId, pinId, "map")).toEqual([
      `error type.mismatch: "Lookup" of Get Lookup is a String to Int Map, which does not connect to "${name}" on ${title}: an Array, a Map or a Delegate cannot be a Map's key.`,
    ]);
    expect(keyErrors(typeId, pinId, "array")).toHaveLength(1);
    expect(keyErrors(typeId, pinId, "single")).toEqual([]);
  });
});

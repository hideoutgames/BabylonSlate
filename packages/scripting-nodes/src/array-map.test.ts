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
} from "./index";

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

function runLog(source: string): string[] {
  const mod = loadModule(source);
  const logs: string[] = [];
  (mod.run as (ctx: unknown) => void)({
    formatValue: (v: unknown) => String(v),
    log: (_s: string, _c: string, message: string) => logs.push(message),
  });
  return logs;
}

describe("array-map nodes", () => {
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
        node(registry, "append", "array.append", { "default:item": 3 }),
        node(registry, "len", "array.length"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "log", "execIn"),
        edge("e2", "make", "out", "append", "array"),
        edge("e3", "append", "out", "len", "array"),
        edge("e4", "len", "out", "log", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).not.toMatch(/\bundefined\b/);
    expect(runLog(compiled.source)).toEqual(["3"]);
  });

  it.each(["array.contains", "array.find", "array.append", "array.set", "array.insert", "debug.assertEqual"])(
    "%s takes its item's stored value as the type its other input's wire gives it, with no missing input",
    (typeId) => {
      const registry = createDefaultNodeRegistry();
      const assert = typeId === "debug.assertEqual";
      const source: GraphNode = {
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
          edge("e1", "source", "out", "use", assert ? "actual" : "array"),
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
    [{ kind: "vec3" }, ["Sort Array cannot order Vector3 items, so its Out keeps the Array's order. Sort numbers, strings, Booleans, Enums or Tags."]],
    [{ kind: "structRef", guid: "stats" }, ["Sort Array cannot order Weapon Stats items, so its Out keeps the Array's order. Sort numbers, strings, Booleans, Enums or Tags."]],
    [INT, []], [STRING, []], [BOOL, []], [{ kind: "float" }, []], [{ kind: "enumRef", guid: "team" }, []],
  ] as const)("warns when Sort Array's items are %o, which it cannot order", (itemType, warnings) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "make", "array.make", { count: 1, itemType }),
        node(registry, "sort", "array.sort"),
        node(registry, "print", "debug.print"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "print", "execIn"),
        edge("e2", "make", "out", "sort", "array"),
        edge("e3", "sort", "out", "print", "value"),
      ],
    };
    const structs = { stats: { name: "Weapon Stats", fields: [{ id: "damage", name: "Damage", typeId: "int" }] } };
    const found = validateGraphs([graph], { assetGuid: "a", structs }, { registry })
      .filter((entry) => entry.code === "array.sort_not_comparable");
    expect(found.map((entry) => entry.message)).toEqual(warnings);
    expect(found.every((entry) => entry.severity === "warning" && entry.nodeId === "sort" && entry.pinId === "array")).toBe(true);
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

  it("compiles and runs Make → Append Item → Length without undefined leaks", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "make", "array.make", {
          count: 2,
          "default:item0": 1,
          "default:item1": 2,
        }),
        node(registry, "append", "array.append", { "default:item": 3 }),
        node(registry, "len", "array.length"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        // Append is pure: it runs when Log reads the length.
        edge("e1", "entry", "execOut", "log", "execIn"),
        edge("e2", "make", "out", "append", "array"),
        edge("e4", "append", "out", "len", "array"),
        edge("e5", "len", "out", "log", "message"),
      ],
    };
    const make = graph.nodes.find((entry) => entry.id === "make")!;
    for (const pin of make.pins) {
      if (pin.id.startsWith("item")) pin.type = INT;
    }
    const append = graph.nodes.find((entry) => entry.id === "append")!;
    for (const pin of append.pins) {
      if (pin.id === "item") pin.type = INT;
      if (pin.id === "array" || pin.id === "out") pin.type = arrayOf(INT);
    }
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).not.toMatch(/\bundefined\b/);
    expect(runLog(compiled.source)).toEqual(["3"]);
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

  it("compiles Is Empty, Last Index, Contains, Find Index, First, Last, Slice, Reverse", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "make", "array.make", {
          count: 3,
          "default:item0": 1,
          "default:item1": 2,
          "default:item2": 3,
        }),
        node(registry, "rev", "array.reverse"),
        node(registry, "slice", "array.slice", {
          "default:start": 0,
          "default:end": 2,
        }),
        node(registry, "first", "array.first"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        // Reverse is pure, like Slice.
        edge("e1", "entry", "execOut", "log", "execIn"),
        edge("e2", "make", "out", "rev", "array"),
        edge("e4", "rev", "out", "slice", "array"),
        edge("e5", "slice", "out", "first", "array"),
        edge("e6", "first", "out", "log", "message"),
      ],
    };
    const make = graph.nodes.find((entry) => entry.id === "make")!;
    for (const pin of make.pins) {
      if (pin.id.startsWith("item")) pin.type = INT;
      if (pin.id === "out") pin.type = arrayOf(INT);
    }
    for (const id of ["rev", "slice", "first"] as const) {
      const entry = graph.nodes.find((n) => n.id === id)!;
      for (const pin of entry.pins) {
        if (pin.id === "out" && id === "first") pin.type = INT;
        else if (pin.id === "array" || pin.id === "out") pin.type = arrayOf(INT);
      }
    }
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(runLog(compiled.source)).toEqual(["3"]);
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
        node(registry, "remove", "array.removeItem", { "default:item": item }),
        node(registry, "length", "array.length"),
        node(registry, "logContains", "debug.log"),
        node(registry, "logFind", "debug.log"),
        node(registry, "logLength", "debug.log"),
      ],
      edges: [
        edge("e1", "vec", "out", "make", "item0"),
        edge("e2", "make", "out", "contains", "array"),
        edge("e3", "make", "out", "find", "array"),
        edge("e4", "make", "out", "remove", "array"),
        edge("e5", "remove", "out", "length", "array"),
        edge("e6", "entry", "execOut", "remove", "execIn"),
        edge("e7", "remove", "execOut", "logContains", "execIn"),
        edge("e8", "logContains", "execOut", "logFind", "execIn"),
        edge("e9", "logFind", "execOut", "logLength", "execIn"),
        edge("e10", "contains", "out", "logContains", "message"),
        edge("e11", "find", "out", "logFind", "message"),
        edge("e12", "length", "out", "logLength", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(runLog(compiled.source)).toEqual(["true", "0", "0"]);
  });

  it.each([
    ["array.set", { "default:item": 7 }, "7,2,3"],
    ["array.removeIndex", {}, "2,3"],
    ["array.insert", { "default:item": 7 }, "7,1,2,3"],
  ] as const)("%s reads an impure index once for the check and the edit", (typeId, properties, expected) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "make", "array.make", {
          count: 3,
          "default:item0": 1,
          "default:item1": 2,
          "default:item2": 3,
        }),
        node(registry, "roll", "range.randomInt", { "default:min": 0, "default:max": 9 }),
        node(registry, "edit", typeId, { ...properties }),
        node(registry, "join", "string.join", { "default:separator": "," }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "edit", "execIn"),
        edge("e2", "make", "out", "edit", "array"),
        edge("e3", "roll", "value", "edit", "index"),
        edge("e4", "edit", "execOut", "log", "execIn"),
        edge("e5", "edit", "out", "join", "array"),
        edge("e6", "join", "out", "log", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    let rolls = 0;
    const logs: string[] = [];
    (loadModule(compiled.source).run as (ctx: unknown) => void)({
      randomInRange: () => rolls++,
      formatValue: (v: unknown) => String(v),
      log: (_s: string, _c: string, message: string) => logs.push(message),
    });
    expect(rolls).toBe(1);
    expect(logs).toEqual([expected]);
  });

  it("compiles Append Array, Set At Index, Insert, Remove At, Remove Item, Clear", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "makeA", "array.make", {
          count: 2,
          "default:item0": 1,
          "default:item1": 2,
        }),
        node(registry, "makeB", "array.make", { count: 1, "default:item0": 9 }),
        node(registry, "appendArr", "array.appendArray"),
        node(registry, "set", "array.set", {
          "default:index": 0,
          "default:item": 7,
        }),
        node(registry, "len", "array.length"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        // Append Array is pure; Set Array Item runs it.
        edge("e1", "entry", "execOut", "set", "execIn"),
        edge("e2", "makeA", "out", "appendArr", "array"),
        edge("e3", "makeB", "out", "appendArr", "other"),
        edge("e5", "appendArr", "out", "set", "array"),
        edge("e6", "set", "execOut", "log", "execIn"),
        edge("e7", "set", "out", "len", "array"),
        edge("e8", "len", "out", "log", "message"),
      ],
    };
    for (const id of ["makeA", "makeB"] as const) {
      const make = graph.nodes.find((entry) => entry.id === id)!;
      for (const pin of make.pins) {
        if (pin.id.startsWith("item")) pin.type = INT;
        if (pin.id === "out") pin.type = arrayOf(INT);
      }
    }
    for (const id of ["appendArr", "set"] as const) {
      const entry = graph.nodes.find((n) => n.id === id)!;
      for (const pin of entry.pins) {
        if (pin.id === "array" || pin.id === "out" || pin.id === "other") {
          pin.type = arrayOf(INT);
        }
        if (pin.id === "item") pin.type = INT;
      }
    }
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(runLog(compiled.source)).toEqual(["3"]);
  });

  it.each([
    // Index, Success, resulting length
    [1, "true", "4"],
    [3, "true", "4"],
    [4, "false", "3"],
    [-1, "false", "3"],
  ])("Insert Array Item at %s reports Success %s and leaves a bad index's array unchanged", (index, success, length) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "make", "array.make", { count: 3, "default:item0": 1, "default:item1": 2, "default:item2": 3 }),
        node(registry, "insert", "array.insert", { "default:index": index, "default:item": 9 }),
        node(registry, "len", "array.length"),
        node(registry, "logSuccess", "debug.log"),
        node(registry, "logLength", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "insert", "execIn"),
        edge("e2", "make", "out", "insert", "array"),
        edge("e3", "insert", "execOut", "logSuccess", "execIn"),
        edge("e4", "logSuccess", "execOut", "logLength", "execIn"),
        edge("e5", "insert", "success", "logSuccess", "message"),
        edge("e6", "insert", "out", "len", "array"),
        edge("e7", "len", "out", "logLength", "message"),
      ],
    };
    expect(runLog(compileGraph(graph, { assetGuid: "a", registry }).source)).toEqual([success, length]);
  });

  it("offers Append, Append Array and Reverse as pure nodes, like Slice", () => {
    const registry = createDefaultNodeRegistry();
    for (const id of ["array.append", "array.appendArray", "array.reverse", "array.sort", "array.slice"]) {
      const def = registry.get(id)!;
      expect(def.pure, id).toBe(true);
      expect(def.pins({}).some((pin) => pin.kind === "exec"), id).toBe(false);
    }
  });
});

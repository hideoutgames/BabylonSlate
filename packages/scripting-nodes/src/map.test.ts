import { describe, expect, it } from "vitest";
import {
  FLOAT,
  INT,
  STRING,
  arrayOf,
  compileGraph,
  mapOf,
  pinTypeKey,
  resolveWildcardPinTypes,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry, localVariablePreamble } from "./index";
import { VALUE_HELPERS } from "./map";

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

/** A local Map from `keyTypeId` to Int: its Get node's properties, and its row for the function's preamble. */
const localMap = (name = "Lookup", keyTypeId = "string") =>
  ({ variableName: name, typeId: "int", container: "map", keyTypeId, scope: "local", implicitSelf: true });
const localMapRow = (name = "Lookup", keyTypeId = "string") => ({ name, typeId: "int", container: "map", keyTypeId });

function compileWithLocalMaps(graph: LogicGraph, registry: NodeRegistry, locals: Parameters<typeof localVariablePreamble>[0]) {
  return compileGraph(graph, { assetGuid: "a", registry, localPreamble: localVariablePreamble(locals) });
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

describe("map nodes", () => {
  it.each([
    { properties: {}, pins: ["key0", "value0"] },
    { properties: { count: 0 }, pins: [] },
  ])("Make Map with $properties has $pins.length pair pins", ({ properties, pins }) => {
    const def = createDefaultNodeRegistry().get("map.make")!;
    expect(def.pins(properties).map((pin) => pin.id)).toEqual([...pins, "out"]);
  });

  it("Make Map exposes dynamic K/V pair pins from count", () => {
    const def = createDefaultNodeRegistry().get("map.make")!;
    const pins = def.pins({ count: 2 });
    expect(pins.map((pin) => pin.id)).toEqual([
      "key0",
      "value0",
      "key1",
      "value1",
      "out",
    ]);
    expect(pins[0]?.type).toEqual({ kind: "resolvingWildcard", group: "K" });
    expect(pins[1]?.type).toEqual({ kind: "resolvingWildcard", group: "V" });
    expect(pins[4]?.type).toEqual(
      mapOf(
        { kind: "resolvingWildcard", group: "K" },
        { kind: "resolvingWildcard", group: "V" },
      ),
    );
  });

  it("resolves Make Map K/V wildcards from concrete pair wires", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "makeKey", "literal.makeString", { "default:in": "hp" }),
        node(registry, "makeVal", "literal.makeFloat", { "default:in": 1.5 }),
        node(registry, "make", "map.make", { count: 1 }),
      ],
      edges: [
        edge("e1", "makeKey", "out", "make", "key0"),
        edge("e2", "makeVal", "out", "make", "value0"),
      ],
    };
    const resolved = resolveWildcardPinTypes(graph);
    expect(resolved.conflicts).toEqual([]);
    expect(resolved.resolved.get(pinTypeKey("make", "key0"))).toEqual(STRING);
    expect(resolved.resolved.get(pinTypeKey("make", "value0"))).toEqual(FLOAT);
  });

  it("Set Map Value changes the wired Map variable, which Get Map Value then reads with Found and a type default on a miss", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "lookup", "variables.get", localMap()),
        node(registry, "set", "map.set", { "default:key": "a", "default:value": 2 }),
        node(registry, "read", "variables.get", localMap()),
        node(registry, "getHit", "map.get", { "default:key": "a" }),
        node(registry, "getMiss", "map.get", { "default:key": "missing" }),
        node(registry, "seq", "flow.sequence", { count: 2 }),
        node(registry, "logHit", "debug.log"),
        node(registry, "logMiss", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "set", "execIn"),
        edge("e2", "lookup", "value", "set", "target"),
        edge("e3", "set", "execOut", "seq", "execIn"),
        edge("e4", "read", "value", "getHit", "map"),
        edge("e5", "read", "value", "getMiss", "map"),
        edge("e6", "seq", "then0", "logHit", "execIn"),
        edge("e7", "seq", "then1", "logMiss", "execIn"),
        edge("e8", "getHit", "out", "logHit", "message"),
        edge("e9", "getMiss", "out", "logMiss", "message"),
      ],
    };
    const compiled = compileWithLocalMaps(graph, registry, [localMapRow()]);
    expect(compiled.source).toContain(".has(");
    expect(runLog(compiled.source)).toEqual(["2", "0"]);
  });

  it("compiles Remove Removed, Is Empty, Clear, Keys, Values, Break Map order", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "make", "map.make", {
          count: 2,
          "default:key0": "first",
          "default:value0": 1,
          "default:key1": "second",
          "default:value1": 2,
        }),
        node(registry, "brk", "map.break"),
        node(registry, "firstKey", "array.first"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "log", "execIn"),
        edge("e2", "make", "out", "brk", "map"),
        edge("e3", "brk", "keys", "firstKey", "array"),
        edge("e4", "firstKey", "out", "log", "message"),
      ],
    };
    const make = graph.nodes.find((entry) => entry.id === "make")!;
    for (const pin of make.pins) {
      if (pin.id.startsWith("key")) pin.type = STRING;
      if (pin.id.startsWith("value")) pin.type = INT;
      if (pin.id === "out") pin.type = mapOf(STRING, INT);
    }
    const brk = graph.nodes.find((entry) => entry.id === "brk")!;
    for (const pin of brk.pins) {
      if (pin.id === "map") pin.type = mapOf(STRING, INT);
      if (pin.id === "keys") pin.type = arrayOf(STRING);
      if (pin.id === "values") pin.type = arrayOf(INT);
    }
    const first = graph.nodes.find((entry) => entry.id === "firstKey")!;
    for (const pin of first.pins) {
      if (pin.id === "array") pin.type = arrayOf(STRING);
      if (pin.id === "out") pin.type = STRING;
    }
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(runLog(compiled.source)).toEqual(["first"]);
  });

  it("matches Vector keys by value across Set, Has, Get and Remove", () => {
    const registry = createDefaultNodeRegistry();
    const key = { x: 1, y: 2, z: 3 };
    const [p1, p2, p3, p4] = ["p1", "p2", "p3", "p4"].map((id) => node(registry, id, "variables.get", localMap("Points", "vec3")));
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "vec", "vector.make3", { "default:x": 1, "default:y": 2, "default:z": 3 }),
        node(registry, "set1", "map.set", { "default:value": 1 }), p1,
        node(registry, "set2", "map.set", { "default:key": key, "default:value": 2 }), p2,
        node(registry, "has", "map.has", { "default:key": key }),
        node(registry, "get", "map.get", { "default:key": key }),
        node(registry, "size", "map.size"), p3,
        node(registry, "remove", "map.remove", { "default:key": key }), p4,
        node(registry, "logHas", "debug.log"),
        node(registry, "logGet", "debug.log"),
        node(registry, "logSize", "debug.log"),
        node(registry, "logRemoved", "debug.log"),
      ],
      edges: [
        edge("e1", "vec", "out", "set1", "key"),
        edge("e2", "entry", "execOut", "set1", "execIn"),
        edge("e3", p1.id, "value", "set1", "target"),
        edge("e3b", "set1", "execOut", "set2", "execIn"),
        edge("e3c", p2.id, "value", "set2", "target"),
        edge("e4", p3.id, "value", "has", "map"),
        edge("e5", p3.id, "value", "get", "map"),
        edge("e6", p3.id, "value", "size", "map"),
        edge("e7", p4.id, "value", "remove", "target"),
        edge("e8", "set2", "execOut", "logHas", "execIn"),
        edge("e9", "logHas", "execOut", "logGet", "execIn"),
        edge("e10", "logGet", "execOut", "logSize", "execIn"),
        edge("e11", "logSize", "execOut", "remove", "execIn"),
        edge("e12", "remove", "execOut", "logRemoved", "execIn"),
        edge("e13", "has", "out", "logHas", "message"),
        edge("e14", "get", "out", "logGet", "message"),
        edge("e15", "size", "out", "logSize", "message"),
        edge("e16", "remove", "removed", "logRemoved", "message"),
      ],
    };
    const compiled = compileWithLocalMaps(graph, registry, [localMapRow("Points", "vec3")]);
    expect(runLog(compiled.source)).toEqual(["true", "2", "1", "true"]);
  });
});

describe("value comparison helpers", () => {
  const helpers = new Function(`${VALUE_HELPERS} return { __valueEquals, __storedKey, __valueIndexOf };`)() as {
    __valueEquals(a: unknown, b: unknown): boolean;
    __storedKey(map: Map<unknown, unknown>, key: unknown): unknown;
    __valueIndexOf(list: readonly unknown[], value: unknown): number;
  };

  it("find a key another module put in a Map of the same size", () => {
    const load = () => new Function(`${VALUE_HELPERS} return { __storedKey, __mapSetVal, __mapDelVal };`)() as {
      __storedKey(map: Map<unknown, unknown>, key: unknown): unknown;
      __mapSetVal(map: Map<unknown, unknown>, key: unknown, value: unknown): void;
      __mapDelVal(map: Map<unknown, unknown>, key: unknown): boolean;
    };
    const [one, other] = [load(), load()];
    const map = new Map<unknown, unknown>();
    one.__mapSetVal(map, { x: 1, y: 0, z: 0 }, "first");

    expect(other.__mapDelVal(map, { x: 1, y: 0, z: 0 })).toBe(true);
    other.__mapSetVal(map, { x: 2, y: 0, z: 0 }, "second");

    expect(map.get(one.__storedKey(map, { x: 2, y: 0, z: 0 }))).toBe("second");
    one.__mapSetVal(map, { x: 2, y: 0, z: 0 }, "third");
    expect([...map]).toEqual([[{ x: 2, y: 0, z: 0 }, "third"]]);
  });

  it("compares Map-typed Structure fields entry by entry, with value-type keys", () => {
    const loadout = (ammo: number, slot = { x: 1, y: 0 }) => ({ Name: "Rifle", Ammo: new Map([["clip", ammo]]), Slots: new Map([[slot, "primary"]]) });

    expect(helpers.__valueEquals(loadout(30), loadout(30))).toBe(true);
    expect(helpers.__valueEquals(loadout(30), loadout(12))).toBe(false);
    expect(helpers.__valueEquals(loadout(30), loadout(30, { x: 2, y: 0 }))).toBe(false);
    expect(helpers.__valueEquals(new Map([["a", 1]]), new Map([["a", 1], ["b", 2]]))).toBe(false);
    expect(helpers.__valueEquals(new Map(), {})).toBe(false);
    expect(helpers.__valueIndexOf([loadout(12), loadout(30)], loadout(30))).toBe(1);
  });

  it("are declared once in a module, however many nodes use them", () => {
    const registry = createDefaultNodeRegistry();
    const key = { x: 1, y: 2, z: 3 };
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "vec", "vector.make3", { "default:x": 1, "default:y": 2, "default:z": 3 }),
        node(registry, "make", "map.make", { count: 1, "default:value0": 1 }),
        node(registry, "has", "map.has", { "default:key": key }),
        node(registry, "get", "map.get", { "default:key": key }),
        node(registry, "logHas", "debug.log"),
        node(registry, "logGet", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "logHas", "execIn"), edge("e2", "logHas", "execOut", "logGet", "execIn"),
        edge("e0", "vec", "out", "make", "key0"),
        edge("e3", "make", "out", "has", "map"), edge("e4", "make", "out", "get", "map"),
        edge("e5", "has", "out", "logHas", "message"), edge("e6", "get", "out", "logGet", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });

    expect(compiled.source.split("__valueEquals=").length - 1).toBe(1);
    expect(runLog(compiled.source)).toEqual(["true", "1"]);
  });
});

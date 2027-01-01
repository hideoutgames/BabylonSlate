import { describe, expect, it } from "vitest";
import {
  INT,
  arrayOf,
  compileGraph,
  mapOf,
  STRING,
  type GraphEdge,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
  type PinType,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";
import { classVariableNameOf } from "@haptic/core";

function node(
  registry: NodeRegistry,
  id: string,
  typeId: string,
  properties: Record<string, unknown> = {},
): GraphNode {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node ${typeId}`);
  return { id, typeId, position: { x: 0, y: 0 }, pins: def.pins(properties), properties };
}

function edge(id: string, source: string, sourcePin: string, target: string, targetPin: string): GraphEdge {
  return { id, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin };
}

function loadEntry(source: string, name: string): (ctx: Record<string, unknown>) => unknown {
  const body = source.replace(/export\s+function\s+/g, "function ");
  return (new Function(`${body}\nreturn ${name};`)() as (ctx: Record<string, unknown>) => unknown);
}

/**
 * A script context over `vars`: Get and Set Variable, and the references container nodes change a variable
 * through, as Play gives them (`peek` reads without taking a second owner). Each write is appended to `stored`.
 */
function variableCtx(vars: Map<string, unknown>, extra: Record<string, unknown> = {}, stored: Array<[string, unknown]> = []): Record<string, unknown> {
  const read = (key: string) => vars.get(classVariableNameOf(key)!);
  const write = (key: string, v: unknown) => { const name = classVariableNameOf(key)!; vars.set(name, v); stored.push([name, v]); };
  return {
    $getVariable: read,
    $setVariable: write,
    $variableReference: (_target: unknown, k: string) => ({ get: () => read(k), peek: () => read(k), set: (v: unknown) => write(k, v) }),
    ...extra,
  };
}

function runBeginPlay(source: string): { vars: Map<string, unknown>; stored: Array<[string, unknown]> } {
  const vars = new Map<string, unknown>();
  const stored: Array<[string, unknown]> = [];
  loadEntry(source, "onBeginPlay")(variableCtx(vars, {}, stored));
  return { vars, stored };
}

describe("zero-closure unboxing and frozen constants", () => {
  const registry = createDefaultNodeRegistry();

  it("compiles a hot onTick movement chain with zero per-tick closures and scalar setActorLocationXYZ", () => {
    const graph: LogicGraph = {
      id: "move",
      kind: "event",
      nodes: [
        node(registry, "tick", "flow.event.tick"),
        node(registry, "loc", "transform.getLocation"),
        node(registry, "fwd", "transform.forward"),
        node(registry, "scale", "math.mul", { aType: "vec3", bType: "float", "default:b": 2 }),
        node(registry, "add", "math.add", { aType: "vec3", bType: "vec3" }),
        node(registry, "setLoc", "transform.setLocation"),
        node(registry, "branch", "flow.branch", { "default:condition": false }),
        node(registry, "coldMap", "map.set", { "default:key": "k", "default:value": 1 }),
      ],
      edges: [
        edge("x1", "tick", "execOut", "setLoc", "execIn"),
        edge("x2", "setLoc", "execOut", "branch", "execIn"),
        edge("x3", "branch", "true", "coldMap", "execIn"),
        edge("d1", "fwd", "out", "scale", "a"),
        edge("d2", "loc", "out", "add", "a"),
        edge("d3", "scale", "out", "add", "b"),
        edge("d4", "add", "out", "setLoc", "location"),
      ],
    };

    const compiled = compileGraph(graph, { assetGuid: "a", registry, className: "Runner" });
    const tickBody = compiled.source.slice(compiled.source.indexOf("export function onTick("));

    // Zero closures inside onTick, zero eager `new Map()` preamble, scalar XYZ setter used.
    expect(tickBody).not.toContain("=>");
    expect(tickBody).not.toContain("new Map()");
    expect(tickBody).toContain("ctx.setActorLocationXYZ(");

    // Runtime equivalence: 90-degree yaw quaternion rotates +Z forward to +X.
    const half = Math.PI / 4;
    const actor = {
      guid: "runner-1",
      destroyed: false,
      transform: {
        position: { x: 1, y: 2, z: 3 },
        rotation: { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) },
        scale: { x: 1, y: 1, z: 1 },
      },
    };
    const calls: Array<[unknown, number, number, number]> = [];
    loadEntry(compiled.source, "onTick")({
      self: actor,
      nullAccess: () => { throw new Error("unexpected nullAccess"); },
      destroyedAccess: () => { throw new Error("unexpected destroyedAccess"); },
      setActorLocationXYZ: (target: unknown, x: number, y: number, z: number) => {
        calls.push([target, x, y, z]);
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe(actor);
    expect(calls[0]![1]).toBeCloseTo(3, 6);
    expect(calls[0]![2]).toBeCloseTo(2, 6);
    expect(calls[0]![3]).toBeCloseTo(3, 6);

    // Null/destroyed diagnostics still fire identically on the unboxed path.
    const nullLogs: string[] = [];
    const destroyedLogs: unknown[] = [];
    loadEntry(compiled.source, "onTick")({
      self: { guid: "dead", destroyed: true },
      nullAccess: (_location: unknown, m: string) => nullLogs.push(m),
      destroyedAccess: (loc: unknown, target: unknown) => destroyedLogs.push([loc, target]),
      setActorLocationXYZ: () => { throw new Error("should skip dead target"); },
    });
    expect(nullLogs).toEqual([]);
    expect(destroyedLogs.length).toBeGreaterThanOrEqual(1);
  });

  it("makes no closure per tick for a guarded location that several nodes read", () => {
    const graph: LogicGraph = {
      id: "shared", kind: "event",
      nodes: [
        node(registry, "tick", "flow.event.tick"), node(registry, "loc", "transform.getLocation"),
        node(registry, "cross", "vector.cross3", { "default:b": { x: 0, y: 1, z: 0 } }), node(registry, "add", "math.add", { aType: "vec3", bType: "vec3" }),
        node(registry, "normal", "vector.normalize3"), node(registry, "sum", "math.add", { aType: "vec3", bType: "vec3" }),
        node(registry, "setLoc", "transform.setLocation"),
      ],
      edges: [
        edge("x1", "tick", "execOut", "setLoc", "execIn"),
        edge("d1", "loc", "out", "cross", "a"), edge("d2", "loc", "out", "add", "a"), edge("d3", "cross", "out", "add", "b"),
        edge("d4", "add", "out", "normal", "in"), edge("d5", "normal", "out", "sum", "a"), edge("d6", "loc", "out", "sum", "b"),
        edge("d7", "sum", "out", "setLoc", "location"),
      ],
    };
    const { source } = compileGraph(graph, { assetGuid: "a", registry, className: "Runner" });
    expect(source.slice(source.indexOf("export function onTick("))).not.toContain("=>");
  });

  it("preserves full trace output for unboxed chains when debugging is active", () => {
    const graph: LogicGraph = {
      id: "trace",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "vector.make3", { "default:x": 3, "default:y": 4, "default:z": 5 }),
        node(registry, "setLoc", "transform.setLocation"),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setLoc", "execIn"),
        edge("d1", "make", "out", "setLoc", "location"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry, instrumentExecutionTrace: true });
    const writes: Array<[string, string, unknown]> = [];
    const reads: Array<[string, string, unknown]> = [];
    const moved: number[][] = [];
    loadEntry(compiled.source, "onBeginPlay")({
      self: { guid: "a1", destroyed: false },
      debugTrace: {
        graph: () => ({
          exec: () => {},
          edge: () => {},
          write: (nodeId: string, pinId: string, value: unknown) => writes.push([nodeId, pinId, value]),
          read: (nodeId: string, pinId: string, value: unknown) => reads.push([nodeId, pinId, value]),
        }),
      },
      breakpoints: null,
      setActorLocationXYZ: (_target: unknown, x: number, y: number, z: number) => moved.push([x, y, z]),
    });
    expect(moved).toEqual([[3, 4, 5]]);
    expect(writes).toContainEqual(["make", "out", { x: 3, y: 4, z: 5 }]);
    expect(reads).toContainEqual(["setLoc", "location", { x: 3, y: 4, z: 5 }]);
  });

  it("asks for a vector to keep only where a node keeps it, and only in a project with Code", () => {
    const vector = (id: string, typeId: string, variableName: string) => node(registry, id, typeId, { variableName, typeId: "vec3", implicitSelf: true });
    const graph: LogicGraph = {
      id: "steer",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        vector("home", "variables.get", "Home"), vector("setTarget", "variables.set", "Target"),
        vector("velocity", "variables.get", "Velocity"), vector("wind", "variables.get", "Wind"),
        node(registry, "add", "math.add", { aType: "vec3", bType: "vec3" }), vector("setVelocity", "variables.set", "Velocity"),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setTarget", "execIn"), edge("x2", "setTarget", "execOut", "setVelocity", "execIn"),
        edge("d1", "home", "value", "setTarget", "value"),
        edge("d2", "velocity", "value", "add", "a"), edge("d3", "wind", "value", "add", "b"), edge("d4", "add", "out", "setVelocity", "value"),
      ],
    };
    const readsOf = (changedByCode: boolean) => {
      const reads: string[] = [];
      const read = (how: string) => (name: string) => { reads.push(`${how} ${name}`); return { x: 1, y: 2, z: 3 }; };
      const { source } = compileGraph(graph, { assetGuid: "a", registry, changedByCode });
      loadEntry(source, "onBeginPlay")(variableCtx(new Map(), { $getVariable: read("look at"), $keepVariable: read("keep") }));
      return reads;
    };
    expect(readsOf(true)).toEqual(["keep $Home", "look at $Velocity", "look at $Wind"]);
    expect(readsOf(false)).toEqual(["look at $Home", "look at $Velocity", "look at $Wind"]);
  });
});

describe("COW containers and O(1) value-keyed Map", () => {
  const registry = createDefaultNodeRegistry();
  const arrProp = (name: string) => ({ variableName: name, typeId: "int", container: "array", implicitSelf: true });

  it("preserves value-copy isolation on aliased arrays while appending 10,000 items in linear time", () => {
    const graph: LogicGraph = {
      id: "cowArr",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 1, "default:item0": 1 }),
        node(registry, "setA0", "variables.set", arrProp("A")),
        node(registry, "getA1", "variables.get", arrProp("A")),
        node(registry, "setB", "variables.set", arrProp("B")),
        node(registry, "loop", "flow.forLoop", { "default:firstIndex": 2, "default:lastIndex": 10_000 }),
        node(registry, "getA2", "variables.get", arrProp("A")),
        node(registry, "append", "array.append"),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setA0", "execIn"),
        edge("d1", "make", "out", "setA0", "value"),
        edge("x2", "setA0", "execOut", "setB", "execIn"),
        edge("d2", "getA1", "value", "setB", "value"),
        edge("x3", "setB", "execOut", "loop", "execIn"),
        edge("x4", "loop", "loopBody", "append", "execIn"),
        edge("d3", "getA2", "value", "append", "target"),
        edge("d4", "loop", "index", "append", "item"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("__refArray(");
    expect(compiled.source).toContain("__cowShare");

    const { vars, stored } = runBeginPlay(compiled.source);
    // B kept its isolated [1] snapshot while A accumulated all 10,000 items.
    expect(vars.get("B")).toEqual([1]);
    const a = vars.get("A") as number[];
    expect(a.length).toBe(10_000);
    expect(a[0]).toBe(1);
    expect(a[9_999]).toBe(10_000);
    // A was copied once, on the first append (B shared its array); every later append changed that copy.
    const arrays = new Set(stored.filter(([k]) => k === "A").map(([, v]) => v));
    expect(arrays.size).toBe(2);
  });

  it("keeps a Set Variable's Out isolated from a later in-place change, and changes in place when Out is unwired", () => {
    const graph = (outWired: boolean): LogicGraph => ({
      id: "setOutChain",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 1, "default:item0": 1 }),
        node(registry, "setItems0", "variables.set", arrProp("Items")),
        node(registry, "setBackup", "variables.set", arrProp("Backup")),
        node(registry, "getItems", "variables.get", arrProp("Items")),
        node(registry, "append", "array.append", { "default:item": 2 }),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setItems0", "execIn"),
        edge("d1", "make", "out", "setItems0", "value"),
        ...(outWired
          ? [edge("x2", "setItems0", "execOut", "setBackup", "execIn"), edge("d2", "setItems0", "out", "setBackup", "value"),
            edge("x3", "setBackup", "execOut", "append", "execIn")]
          : [edge("x2", "setItems0", "execOut", "append", "execIn")]),
        edge("d3", "getItems", "value", "append", "target"),
      ],
    });

    const wired = compileGraph(graph(true), { assetGuid: "a", registry });
    expect(wired.source).toContain("__refArray(");
    const { vars } = runBeginPlay(wired.source);
    expect(vars.get("Backup")).toEqual([1]);
    expect(vars.get("Items")).toEqual([1, 2]);

    // Unwired Out: Append Array Item changes the array the first Set stored.
    const unwired = compileGraph(graph(false), { assetGuid: "a", registry });
    const { vars: plainVars, stored } = runBeginPlay(unwired.source);
    expect(plainVars.get("Items")).toEqual([1, 2]);
    expect(stored.map(([k]) => k)).toEqual(["Items", "Items"]);
    expect(stored[1]![1]).toBe(stored[0]![1]);
  });

  it("keeps a Validated Get's copy isolated from a later in-place change", () => {
    const graph: LogicGraph = {
      id: "validatedGet",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 1, "default:item0": 1 }),
        node(registry, "setItems0", "variables.set", arrProp("Items")),
        node(registry, "validated", "variables.getValidated", arrProp("Items")),
        node(registry, "setBackup", "variables.set", arrProp("Backup")),
        node(registry, "getItems", "variables.get", arrProp("Items")),
        node(registry, "append", "array.append", { "default:item": 2 }),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setItems0", "execIn"),
        edge("d1", "make", "out", "setItems0", "value"),
        edge("x2", "setItems0", "execOut", "validated", "execIn"),
        edge("x3", "validated", "isValid", "setBackup", "execIn"),
        edge("d2", "validated", "value", "setBackup", "value"),
        edge("x4", "setBackup", "execOut", "append", "execIn"),
        edge("d3", "getItems", "value", "append", "target"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const { vars } = runBeginPlay(compiled.source);
    expect(vars.get("Backup")).toEqual([1]);
    expect(vars.get("Items")).toEqual([1, 2]);
  });

  it("isolates two variables set from one container output when one is later changed in place", () => {
    const store = node(registry, "store", "functions.call", {
      classId: "Actor", functionName: "Store", implicitSelf: true,
      pins: [
        { name: "P", typeId: "int", container: "array", direction: "in" },
        { name: "Q", typeId: "int", container: "array", direction: "in" },
      ],
    });
    // "sets": one Make Array feeds Set A and Set B. "call": it feeds both arguments of a Call that
    // stores them in A and B. Then Append Array Item adds 9 to A.
    const graph = (source: "sets" | "call"): LogicGraph => ({
      id: `fanOut_${source}`,
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 3, "default:item0": 1, "default:item1": 2, "default:item2": 3 }),
        node(registry, "getA", "variables.get", arrProp("A")),
        node(registry, "append", "array.append", { "default:item": 9 }),
        ...(source === "sets"
          ? [node(registry, "setA0", "variables.set", arrProp("A")), node(registry, "setB", "variables.set", arrProp("B"))]
          : [store]),
      ],
      edges: [
        ...(source === "sets"
          ? [edge("x1", "begin", "execOut", "setA0", "execIn"), edge("x2", "setA0", "execOut", "setB", "execIn"),
            edge("x3", "setB", "execOut", "append", "execIn"),
            edge("d1", "make", "out", "setA0", "value"), edge("d2", "make", "out", "setB", "value")]
          : [edge("x0", "begin", "execOut", "store", "execIn"), edge("x1", "store", "execOut", "append", "execIn"),
            edge("d1", "make", "out", "store", "P"), edge("d2", "make", "out", "store", "Q")]),
        edge("d3", "getA", "value", "append", "target"),
      ],
    });

    const { vars: setVars } = runBeginPlay(compileGraph(graph("sets"), { assetGuid: "a", registry }).source);
    expect(setVars.get("B")).toEqual([1, 2, 3]);
    expect(setVars.get("A")).toEqual([1, 2, 3, 9]);

    const vars = new Map<string, unknown>();
    loadEntry(compileGraph(graph("call"), { assetGuid: "a", registry }).source, "onBeginPlay")(variableCtx(vars, {
      self: { guid: "actor", destroyed: false },
      // Stands in for a Function whose graph sets A to P and B to Q.
      invokeFunction: (_target: unknown, _name: string, args: { P: unknown; Q: unknown }) => {
        vars.set("A", args.P);
        vars.set("B", args.Q);
      },
    }));
    expect(vars.get("B")).toEqual([1, 2, 3]);
    expect(vars.get("A")).toEqual([1, 2, 3, 9]);
  });

  it("isolates Maps shared through a Set Variable's Out or one Make Map output from a later in-place Remove Map Key", () => {
    const mapProp = (name: string) => ({ variableName: name, typeId: "int", container: "map", keyTypeId: "string", implicitSelf: true });
    const graph = (shape: "setOut" | "fanOut"): LogicGraph => ({
      id: `cowMap_${shape}`,
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "makeMap", "map.make", { count: 1, "default:key0": "k", "default:value0": 1 }),
        node(registry, "setM0", "variables.set", mapProp("M")),
        node(registry, "setSnap", "variables.set", mapProp("Snap")),
        node(registry, "getM", "variables.get", mapProp("M")),
        node(registry, "remove", "map.remove", { "default:key": "k" }),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setM0", "execIn"),
        edge("d1", "makeMap", "out", "setM0", "value"),
        edge("x2", "setM0", "execOut", "setSnap", "execIn"),
        shape === "setOut" ? edge("d2", "setM0", "out", "setSnap", "value") : edge("d2", "makeMap", "out", "setSnap", "value"),
        edge("x3", "setSnap", "execOut", "remove", "execIn"),
        edge("d3", "getM", "value", "remove", "target"),
      ],
    });
    for (const shape of ["setOut", "fanOut"] as const) {
      const compiled = compileGraph(graph(shape), { assetGuid: "a", registry });
      expect(compiled.source).toContain("__refMap(");
      const { vars } = runBeginPlay(compiled.source);
      expect([shape, [...(vars.get("Snap") as Map<string, number>)]]).toEqual([shape, [["k", 1]]]);
      expect([shape, [...(vars.get("M") as Map<string, number>)]]).toEqual([shape, []]);
    }
  });

  it("appends a variable to itself with Append Array once, without looping", () => {
    const graph: LogicGraph = {
      id: "selfConcat",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 2, "default:item0": 1, "default:item1": 2 }),
        node(registry, "set0", "variables.set", arrProp("A")),
        node(registry, "get1", "variables.get", arrProp("A")),
        node(registry, "get2", "variables.get", arrProp("A")),
        node(registry, "concat", "array.appendArray"),
      ],
      edges: [
        edge("x1", "begin", "execOut", "set0", "execIn"),
        edge("d1", "make", "out", "set0", "value"),
        edge("x2", "set0", "execOut", "concat", "execIn"),
        edge("d2", "get1", "value", "concat", "target"),
        edge("d3", "get2", "value", "concat", "other"),
      ],
    };
    const { vars } = runBeginPlay(compileGraph(graph, { assetGuid: "a", registry }).source);
    expect(vars.get("A")).toEqual([1, 2, 1, 2]);
  });

  it("accumulates and looks up 4,000 Vec3 keys in Map in O(1) with -0/+0 equality and alias isolation", () => {
    const mapProp = (name: string) => ({ variableName: name, typeId: "int", container: "map", keyTypeId: "vec3", implicitSelf: true });
    const graph: LogicGraph = {
      id: "cowMap",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "makeMap", "map.make", { count: 0 }),
        node(registry, "setM0", "variables.set", mapProp("M")),
        node(registry, "loop", "flow.forLoop", { "default:firstIndex": 0, "default:lastIndex": 3999 }),
        node(registry, "getM", "variables.get", mapProp("M")),
        node(registry, "keyVec", "vector.make3", { "default:y": 0, "default:z": -0 }),
        node(registry, "mapSet", "map.set"),
        // Copy M to Snap, then change M once more and verify Snap is isolated.
        node(registry, "getM2", "variables.get", mapProp("M")),
        node(registry, "setSnap", "variables.set", mapProp("Snap")),
        node(registry, "getM3", "variables.get", mapProp("M")),
        node(registry, "extraKey", "vector.make3", { "default:x": -0, "default:y": 0, "default:z": 0 }),
        node(registry, "mapSet2", "map.set", { "default:value": 9999 }),
        // Lookup with +0 matches -0 key.
        node(registry, "getM4", "variables.get", mapProp("M")),
        node(registry, "probeKey", "vector.make3", { "default:x": 0, "default:y": 0, "default:z": 0 }),
        node(registry, "mapGet", "map.get"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setM0", "execIn"),
        edge("d1", "makeMap", "out", "setM0", "value"),
        edge("x2", "setM0", "execOut", "loop", "execIn"),
        edge("x3", "loop", "loopBody", "mapSet", "execIn"),
        edge("d2", "getM", "value", "mapSet", "target"),
        edge("d3", "loop", "index", "keyVec", "x"),
        edge("d4", "keyVec", "out", "mapSet", "key"),
        edge("d5", "loop", "index", "mapSet", "value"),
        edge("x5", "loop", "completed", "setSnap", "execIn"),
        edge("d7", "getM2", "value", "setSnap", "value"),
        edge("x6", "setSnap", "execOut", "mapSet2", "execIn"),
        edge("d8", "getM3", "value", "mapSet2", "target"),
        edge("d9", "extraKey", "out", "mapSet2", "key"),
        edge("x8", "mapSet2", "execOut", "log", "execIn"),
        edge("d11", "getM4", "value", "mapGet", "map"),
        edge("d12", "probeKey", "out", "mapGet", "key"),
        edge("d13", "mapGet", "out", "log", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const vars = new Map<string, unknown>();
    const logs: string[] = [];
    loadEntry(compiled.source, "onBeginPlay")(variableCtx(vars, {
      formatValue: (v: unknown) => String(v),
      log: (_sev: string, _cat: string, msg: string) => logs.push(msg),
    }));
    expect(logs).toEqual(["9999"]);
    const m = vars.get("M") as Map<unknown, unknown>;
    const snap = vars.get("Snap") as Map<unknown, unknown>;
    expect(m.size).toBe(4000);
    expect(snap.size).toBe(4000);
    // Snapshot retained original value 0 at key (0,0,0), while M updated it to 9999.
    const snapZero = [...snap.entries()].find(([k]) => (k as { x: number }).x === 0)?.[1];
    expect(snapZero).toBe(0);
  });

  it("marks container inputs shared when passed to debug.executeScript so aliased JS references stay isolated", () => {
    const graph: LogicGraph = {
      id: "execScriptCow",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 1, "default:item0": 10 }),
        node(registry, "setA0", "variables.set", arrProp("A")),
        node(registry, "getA1", "variables.get", arrProp("A")),
        node(registry, "js", "debug.executeScript", {
          inputs: [{ name: "arr", type: { kind: "array", element: { kind: "int" } } }],
          outputs: [],
          body: "ctx.stashed = arr;",
        }),
        node(registry, "getA2", "variables.get", arrProp("A")),
        node(registry, "append", "array.append", { "default:item": 20 }),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setA0", "execIn"),
        edge("d1", "make", "out", "setA0", "value"),
        edge("x2", "setA0", "execOut", "js", "execIn"),
        edge("d2", "getA1", "value", "js", "in_arr"),
        edge("x3", "js", "execOut", "append", "execIn"),
        edge("d3", "getA2", "value", "append", "target"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const vars = new Map<string, unknown>();
    const ctxObj: Record<string, unknown> = variableCtx(vars);
    loadEntry(compiled.source, "onBeginPlay")(ctxObj);
    expect(ctxObj.stashed).toEqual([10]);
    expect(vars.get("A")).toEqual([10, 20]);
    expect(ctxObj.stashed).not.toBe(vars.get("A"));
  });

  it("unboxes rotator chains end-to-end with zero closures and preserves debugger tracing and destroyed diagnostics", () => {
    const graph: LogicGraph = {
      id: "rotChain",
      kind: "event",
      nodes: [
        node(registry, "tick", "flow.event.tick"),
        node(registry, "getRot", "transform.getRotation"),
        node(registry, "delta", "struct.makeRotator", { "default:pitch": 0, "default:yaw": 45, "default:roll": 0 }),
        node(registry, "comb", "rotator.combine"),
        node(registry, "setRot", "transform.setRotation"),
      ],
      edges: [
        edge("x1", "tick", "execOut", "setRot", "execIn"),
        edge("d1", "getRot", "out", "comb", "a"),
        edge("d2", "delta", "out", "comb", "b"),
        edge("d3", "comb", "out", "setRot", "rotation"),
      ],
    };

    const compiled = compileGraph(graph, { assetGuid: "a", registry, className: "Turret" });
    const tickBody = compiled.source.slice(compiled.source.indexOf("export function onTick("));
    expect(tickBody).not.toContain("=>");
    expect(tickBody).toContain("ctx.quatToRotatorScalar(");
    expect(tickBody).toContain("ctx.combineRotatorsScalar(");
    expect(tickBody).toContain("ctx.setActorRotationPYR(");

    // Traced compilation still emits boxed write/read trace records.
    const traced = compileGraph(graph, { assetGuid: "a", registry, instrumentExecutionTrace: true });
    const writes: Array<[string, string, unknown]> = [];
    const reads: Array<[string, string, unknown]> = [];
    const applied: Array<[number, number, number]> = [];
    const scratch = { x: 0, y: 0, z: 0, w: 1, pitch: 0, yaw: 0, roll: 0 };
    loadEntry(traced.source, "onTick")({
      self: { guid: "t1", destroyed: false, transform: { rotation: { x: 0, y: 0, z: 0, w: 1 } } },
      eulerScratch: scratch,
      quatToRotatorScalar: () => { scratch.pitch = 10; scratch.yaw = 20; scratch.roll = 0; },
      combineRotatorsScalar: (ap: number, ay: number, ar: number, bp: number, by: number, br: number) => {
        scratch.pitch = ap + bp; scratch.yaw = ay + by; scratch.roll = ar + br;
      },
      setActorRotationPYR: (_t: unknown, p: number, y: number, r: number) => applied.push([p, y, r]),
      debugTrace: {
        graph: () => ({
          exec: () => {},
          edge: () => {},
          write: (nodeId: string, pinId: string, value: unknown) => writes.push([nodeId, pinId, value]),
          read: (nodeId: string, pinId: string, value: unknown) => reads.push([nodeId, pinId, value]),
        }),
      },
      breakpoints: null,
    });
    expect(applied).toEqual([[10, 65, 0]]);
    expect(writes).toContainEqual(["comb", "out", { pitch: 10, yaw: 65, roll: 0 }]);
    expect(reads).toContainEqual(["setRot", "rotation", { pitch: 10, yaw: 65, roll: 0 }]);

    // Destroyed target still reports destroyedAccess and skips setter.
    const destroyedLogs: unknown[] = [];
    loadEntry(compiled.source, "onTick")({
      self: { guid: "dead", destroyed: true },
      eulerScratch: scratch,
      quatToRotatorScalar: () => { throw new Error("should skip dead target"); },
      combineRotatorsScalar: (ap: number, ay: number, ar: number, bp: number, by: number, br: number) => {
        scratch.pitch = ap + bp; scratch.yaw = ay + by; scratch.roll = ar + br;
      },
      nullAccess: () => { throw new Error("unexpected nullAccess"); },
      destroyedAccess: (loc: unknown, target: unknown) => destroyedLogs.push([loc, target]),
      setActorRotationPYR: () => { throw new Error("should skip dead target"); },
    });
    expect(destroyedLogs.length).toBeGreaterThanOrEqual(1);
  });


  it("copies a shared array once for a run of changes, and reads each node's inputs before its change", () => {
    // B = A, then Append 2, Append 3 and Reverse on A: B keeps A's first items.
    const runGraph: LogicGraph = {
      id: "multiChange",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 1, "default:item0": 1 }),
        node(registry, "setA0", "variables.set", arrProp("A")),
        node(registry, "getA1", "variables.get", arrProp("A")),
        node(registry, "setB", "variables.set", arrProp("B")),
        node(registry, "app1", "array.append", { "default:item": 2 }), node(registry, "t1", "variables.get", arrProp("A")),
        node(registry, "app2", "array.append", { "default:item": 3 }), node(registry, "t2", "variables.get", arrProp("A")),
        node(registry, "rev", "array.reverse"), node(registry, "t3", "variables.get", arrProp("A")),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setA0", "execIn"),
        edge("d1", "make", "out", "setA0", "value"),
        edge("x2", "setA0", "execOut", "setB", "execIn"),
        edge("d2", "getA1", "value", "setB", "value"),
        edge("x3", "setB", "execOut", "app1", "execIn"),
        edge("x4", "app1", "execOut", "app2", "execIn"),
        edge("x5", "app2", "execOut", "rev", "execIn"),
        edge("d3", "t1", "value", "app1", "target"),
        edge("d4", "t2", "value", "app2", "target"),
        edge("d5", "t3", "value", "rev", "target"),
      ],
    };
    const { vars, stored } = runBeginPlay(compileGraph(runGraph, { assetGuid: "a", registry }).source);
    expect(vars.get("B")).toEqual([1]);
    expect(vars.get("A")).toEqual([3, 2, 1]);
    const arrays = new Set(stored.filter(([k]) => k === "A").map(([, v]) => v));
    expect(arrays.size).toBe(2);

    // Append Array Item (A, Item: Length of A) reads the length before it adds: [10, 99] gets 2.
    const sideGraph: LogicGraph = {
      id: "sideRead",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 1, "default:item0": 10 }),
        node(registry, "setA0", "variables.set", arrProp("A")),
        node(registry, "app1", "array.append", { "default:item": 99 }), node(registry, "t1", "variables.get", arrProp("A")),
        node(registry, "app2", "array.append"), node(registry, "t2", "variables.get", arrProp("A")),
        node(registry, "getA", "variables.get", arrProp("A")),
        node(registry, "len", "array.length"),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setA0", "execIn"),
        edge("d1", "make", "out", "setA0", "value"),
        edge("x2", "setA0", "execOut", "app1", "execIn"),
        edge("x3", "app1", "execOut", "app2", "execIn"),
        edge("d2", "t1", "value", "app1", "target"),
        edge("d3", "t2", "value", "app2", "target"),
        edge("d4", "getA", "value", "len", "array"),
        edge("d5", "len", "out", "app2", "item"),
      ],
    };
    const { vars: sideVars } = runBeginPlay(compileGraph(sideGraph, { assetGuid: "a", registry }).source);
    expect(sideVars.get("A")).toEqual([10, 99, 2]);
  });
});

describe("COW containers read out of another value or a store", () => {
  const registry = createDefaultNodeRegistry();
  const arrProp = (name: string) => ({ variableName: name, typeId: "int", container: "array", implicitSelf: true });
  /** A variable node whose value pins hold `type`: nested containers have no variable type of their own. */
  const nestedVariable = (id: string, typeId: "variables.get" | "variables.set", name: string, type: PinType): GraphNode => {
    const base = node(registry, id, typeId, { variableName: name, typeId: "int", implicitSelf: true });
    return { ...base, pins: base.pins.map((p) => (p.kind === "data" && p.id !== "target" ? { ...p, type } : p)) };
  };
  /** `Set Y = <read>`, then Append Array Item adds 2 to Y, after `first`'s exec chain. */
  const appendToY = (from: string, fromPin: string, readNode: string, readPin: string): { nodes: GraphNode[]; edges: GraphEdge[] } => ({
    nodes: [
      node(registry, "setY0", "variables.set", arrProp("Y")),
      node(registry, "getY", "variables.get", arrProp("Y")),
      node(registry, "appendY", "array.append", { "default:item": 2 }),
    ],
    edges: [
      edge("yx1", from, fromPin, "setY0", "execIn"),
      edge("yd1", readNode, readPin, "setY0", "value"),
      edge("yx2", "setY0", "execOut", "appendY", "execIn"),
      edge("yd2", "getY", "value", "appendY", "target"),
    ],
  });

  it("keeps a Structure's array field isolated from a variable set from Break Structure", () => {
    const structProp = { variableName: "S", typeId: "struct", typeClassId: "s1", implicitSelf: true };
    const fields = [{ name: "arr", typeId: "int", container: "array" }];
    const y = appendToY("setS", "execOut", "break", "arr");
    const graph: LogicGraph = {
      id: "nestedStruct",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 1, "default:item0": 1 }),
        node(registry, "makeS", "struct.make", { structGuid: "s1", fields }),
        node(registry, "setS", "variables.set", structProp),
        node(registry, "getS", "variables.get", structProp),
        node(registry, "break", "struct.break", { structGuid: "s1", fields }),
        ...y.nodes,
      ],
      edges: [
        edge("x1", "begin", "execOut", "setS", "execIn"),
        edge("d1", "make", "out", "makeS", "arr"),
        edge("d2", "makeS", "out", "setS", "value"),
        edge("d3", "getS", "value", "break", "in"),
        ...y.edges,
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("__refArray(");
    const { vars } = runBeginPlay(compiled.source);
    expect(vars.get("S")).toEqual({ arr: [1] });
    expect(vars.get("Y")).toEqual([1, 2]);
  });

  it("keeps an array of arrays' element isolated from a variable set from Get Array Item or For Each", () => {
    const nested = arrayOf(arrayOf(INT));
    for (const read of ["get", "forEach"] as const) {
      const y = read === "get" ? appendToY("setOuter", "execOut", "item", "out") : appendToY("loop", "loopBody", "loop", "element");
      const graph: LogicGraph = {
        id: `nestedArray_${read}`,
        kind: "event",
        nodes: [
          node(registry, "begin", "flow.event.beginPlay"),
          node(registry, "inner", "array.make", { count: 1, "default:item0": 1 }),
          node(registry, "outer", "array.make", { count: 1 }),
          nestedVariable("setOuter", "variables.set", "Outer", nested),
          nestedVariable("getOuter", "variables.get", "Outer", nested),
          read === "get" ? node(registry, "item", "array.get", { "default:index": 0 }) : node(registry, "loop", "flow.forEach"),
          ...y.nodes,
        ],
        edges: [
          edge("x1", "begin", "execOut", "setOuter", "execIn"),
          edge("d1", "inner", "out", "outer", "item0"),
          edge("d2", "outer", "out", "setOuter", "value"),
          ...(read === "get"
            ? [edge("d3", "getOuter", "value", "item", "array")]
            : [edge("x2", "setOuter", "execOut", "loop", "execIn"), edge("d3", "getOuter", "value", "loop", "array")]),
          ...y.edges,
        ],
      };
      const compiled = compileGraph(graph, { assetGuid: "a", registry });
      expect(compiled.source).toContain("__refArray(");
      const { vars } = runBeginPlay(compiled.source);
      expect([read, vars.get("Outer")]).toEqual([read, [[1]]]);
      expect([read, vars.get("Y")]).toEqual([read, [1, 2]]);
    }
  });

  it("keeps a Map's array value isolated from a variable set from Get Map Value", () => {
    const nested = mapOf(STRING, arrayOf(INT));
    const y = appendToY("setM", "execOut", "lookup", "out");
    const graph: LogicGraph = {
      id: "nestedMap",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "inner", "array.make", { count: 1, "default:item0": 1 }),
        node(registry, "makeM", "map.make", { count: 1, "default:key0": "k" }),
        nestedVariable("setM", "variables.set", "M", nested),
        nestedVariable("getM", "variables.get", "M", nested),
        node(registry, "lookup", "map.get", { "default:key": "k" }),
        ...y.nodes,
      ],
      edges: [
        edge("x1", "begin", "execOut", "setM", "execIn"),
        edge("d1", "inner", "out", "makeM", "value0"),
        edge("d2", "makeM", "out", "setM", "value"),
        edge("d3", "getM", "value", "lookup", "map"),
        ...y.edges,
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("__refArray(");
    const { vars } = runBeginPlay(compiled.source);
    expect([...(vars.get("M") as Map<string, number[]>)]).toEqual([["k", [1]]]);
    expect(vars.get("Y")).toEqual([1, 2]);
  });

  it("keeps a Blackboard value isolated from a variable set from Get Blackboard", () => {
    const y = appendToY("setBoard", "execOut", "board", "out");
    const graph: LogicGraph = {
      id: "blackboard",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 1, "default:item0": 1 }),
        node(registry, "setBoard", "bt.blackboard.set", { "default:key": "k" }),
        node(registry, "board", "bt.blackboard.get", { "default:key": "k" }),
        ...y.nodes,
      ],
      edges: [
        edge("x1", "begin", "execOut", "setBoard", "execIn"),
        edge("d1", "make", "out", "setBoard", "value"),
        ...y.edges,
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("__refArray(");
    const vars = new Map<string, unknown>();
    const board = new Map<string, unknown>();
    loadEntry(compiled.source, "onBeginPlay")(variableCtx(vars, {
      getBlackboard: (k: string) => board.get(k),
      setBlackboard: (k: string, v: unknown) => board.set(k, v),
    }));
    expect(board.get("k")).toEqual([1]);
    expect(vars.get("Y")).toEqual([1, 2]);
  });

  it("keeps an array passed to Call Event Dispatcher isolated between the events it runs", () => {
    const arrProp = (name: string) => ({ variableName: name, typeId: "int", container: "array", implicitSelf: true });
    const graph: LogicGraph = {
      id: "dispatcherArgs",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 1, "default:item0": 1 }),
        node(registry, "call", "flow.dispatcher.call", {
          name: "On Loot", classId: "Actor", implicitSelf: true,
          pins: [{ name: "Items", typeId: "int", container: "array", direction: "in" }],
        }),
        node(registry, "getA", "variables.get", arrProp("A")),
        node(registry, "append", "array.append", { "default:item": 2 }),
      ],
      edges: [
        edge("x1", "begin", "execOut", "call", "execIn"),
        edge("x2", "call", "execOut", "append", "execIn"),
        edge("d1", "make", "out", "call", "Items"),
        edge("d2", "getA", "value", "append", "target"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("__refArray(");
    const vars = new Map<string, unknown>();
    loadEntry(compiled.source, "onBeginPlay")(variableCtx(vars, {
      self: { guid: "actor", destroyed: false },
      // Stands in for two bound events: one sets A to Items, the other B.
      callDispatcher: (_target: unknown, _name: string, args: unknown[]) => {
        vars.set("A", args[0]);
        vars.set("B", args[0]);
      },
    }));
    expect(vars.get("B")).toEqual([1]);
    expect(vars.get("A")).toEqual([1, 2]);
  });
});

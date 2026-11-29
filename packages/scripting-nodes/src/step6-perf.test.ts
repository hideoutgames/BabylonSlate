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

function runBeginPlay(source: string): { vars: Map<string, unknown>; stored: Array<[string, unknown]> } {
  const vars = new Map<string, unknown>();
  const stored: Array<[string, unknown]> = [];
  loadEntry(source, "onBeginPlay")({
    getVariable: (k: string) => vars.get(k),
    setVariable: (k: string, v: unknown) => { vars.set(k, v); stored.push([k, v]); },
  });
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
      nullAccess: (m: string) => nullLogs.push(m),
      destroyedAccess: (loc: unknown, target: unknown) => destroyedLogs.push([loc, target]),
      setActorLocationXYZ: () => { throw new Error("should skip dead target"); },
    });
    expect(nullLogs).toEqual([]);
    expect(destroyedLogs.length).toBeGreaterThanOrEqual(1);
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
});

describe("COW containers and O(1) value-keyed Map", () => {
  const registry = createDefaultNodeRegistry();

  it("preserves value-copy isolation on aliased arrays while accumulating 10,000 items in linear time", () => {
    const arrProp = (name: string) => ({ variableName: name, typeId: "int", container: "array", implicitSelf: true });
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
        node(registry, "setA2", "variables.set", arrProp("A")),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setA0", "execIn"),
        edge("d1", "make", "out", "setA0", "value"),
        edge("x2", "setA0", "execOut", "setB", "execIn"),
        edge("d2", "getA1", "value", "setB", "value"),
        edge("x3", "setB", "execOut", "loop", "execIn"),
        edge("x4", "loop", "loopBody", "setA2", "execIn"),
        edge("d3", "getA2", "value", "append", "array"),
        edge("d4", "loop", "index", "append", "item"),
        edge("d5", "append", "out", "setA2", "value"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("__arr_append_cow");
    expect(compiled.source).toContain("__cowShare");

    const vars = new Map<string, unknown>();
    loadEntry(compiled.source, "onBeginPlay")({
      getVariable: (k: string) => vars.get(k),
      setVariable: (k: string, v: unknown) => vars.set(k, v),
    });
    // B kept its isolated [1] snapshot while A accumulated all 10,000 items.
    expect(vars.get("B")).toEqual([1]);
    const a = vars.get("A") as number[];
    expect(a.length).toBe(10_000);
    expect(a[0]).toBe(1);
    expect(a[9_999]).toBe(10_000);
  });

  it("keeps a Set Variable's Out isolated from a later in-place self-update, and updates in place when Out is unwired", () => {
    const arrProp = (name: string) => ({ variableName: name, typeId: "int", container: "array", implicitSelf: true });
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
        node(registry, "setItems1", "variables.set", arrProp("Items")),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setItems0", "execIn"),
        edge("d1", "make", "out", "setItems0", "value"),
        ...(outWired
          ? [edge("x2", "setItems0", "execOut", "setBackup", "execIn"), edge("d2", "setItems0", "out", "setBackup", "value"),
            edge("x3", "setBackup", "execOut", "setItems1", "execIn")]
          : [edge("x2", "setItems0", "execOut", "setItems1", "execIn")]),
        edge("d3", "getItems", "value", "append", "array"),
        edge("d4", "append", "out", "setItems1", "value"),
      ],
    });

    const wired = compileGraph(graph(true), { assetGuid: "a", registry });
    expect(wired.source).toContain("__arr_append_cow");
    const { vars } = runBeginPlay(wired.source);
    expect(vars.get("Backup")).toEqual([1]);
    expect(vars.get("Items")).toEqual([1, 2]);

    // Unwired Out: the self-update appends to the array the first Set stored.
    const unwired = compileGraph(graph(false), { assetGuid: "a", registry });
    const { vars: plainVars, stored } = runBeginPlay(unwired.source);
    expect(plainVars.get("Items")).toEqual([1, 2]);
    expect(stored.map(([k]) => k)).toEqual(["Items", "Items"]);
    expect(stored[1]![1]).toBe(stored[0]![1]);
  });

  it("keeps a Validated Get's copy isolated from a later in-place self-update", () => {
    const arrProp = (name: string) => ({ variableName: name, typeId: "int", container: "array", implicitSelf: true });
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
        node(registry, "setItems1", "variables.set", arrProp("Items")),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setItems0", "execIn"),
        edge("d1", "make", "out", "setItems0", "value"),
        edge("x2", "setItems0", "execOut", "validated", "execIn"),
        edge("x3", "validated", "isValid", "setBackup", "execIn"),
        edge("d2", "validated", "value", "setBackup", "value"),
        edge("x4", "setBackup", "execOut", "setItems1", "execIn"),
        edge("d3", "getItems", "value", "append", "array"),
        edge("d4", "append", "out", "setItems1", "value"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("__arr_append_cow");
    const { vars } = runBeginPlay(compiled.source);
    expect(vars.get("Backup")).toEqual([1]);
    expect(vars.get("Items")).toEqual([1, 2]);
  });

  it("isolates two variables set from one container output when one is later updated in place", () => {
    const arrProp = (name: string) => ({ variableName: name, typeId: "int", container: "array", implicitSelf: true });
    const store = node(registry, "store", "functions.call", {
      classId: "Actor", functionName: "Store", implicitSelf: true,
      pins: [
        { name: "P", typeId: "int", container: "array", direction: "in" },
        { name: "Q", typeId: "int", container: "array", direction: "in" },
      ],
    });
    // "exec": Remove Array Item At's Out feeds Set A and Set B. "call": one Make Array feeds both
    // arguments of a Call that stores them in A and B. Then A = Append(A, 9).
    const graph = (source: "exec" | "call"): LogicGraph => ({
      id: `fanOut_${source}`,
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 3, "default:item0": 1, "default:item1": 2, "default:item2": 3 }),
        node(registry, "getA", "variables.get", arrProp("A")),
        node(registry, "append", "array.append", { "default:item": 9 }),
        node(registry, "setA1", "variables.set", arrProp("A")),
        ...(source === "exec"
          ? [
            node(registry, "remove", "array.removeIndex", { "default:index": 0 }),
            node(registry, "setA0", "variables.set", arrProp("A")),
            node(registry, "setB", "variables.set", arrProp("B")),
          ]
          : [store]),
      ],
      edges: [
        ...(source === "exec"
          ? [edge("x0", "begin", "execOut", "remove", "execIn"), edge("x1", "remove", "execOut", "setA0", "execIn"),
            edge("x2", "setA0", "execOut", "setB", "execIn"), edge("x3", "setB", "execOut", "setA1", "execIn"),
            edge("d0", "make", "out", "remove", "array"), edge("d1", "remove", "out", "setA0", "value"),
            edge("d2", "remove", "out", "setB", "value")]
          : [edge("x0", "begin", "execOut", "store", "execIn"), edge("x1", "store", "execOut", "setA1", "execIn"),
            edge("d1", "make", "out", "store", "P"), edge("d2", "make", "out", "store", "Q")]),
        edge("d3", "getA", "value", "append", "array"),
        edge("d4", "append", "out", "setA1", "value"),
      ],
    });

    const exec = compileGraph(graph("exec"), { assetGuid: "a", registry });
    expect(exec.source).toContain("__arr_append_cow");
    const { vars: execVars } = runBeginPlay(exec.source);
    expect(execVars.get("B")).toEqual([2, 3]);
    expect(execVars.get("A")).toEqual([2, 3, 9]);

    const call = compileGraph(graph("call"), { assetGuid: "a", registry });
    expect(call.source).toContain("__arr_append_cow");
    const vars = new Map<string, unknown>();
    loadEntry(call.source, "onBeginPlay")({
      self: { guid: "actor", destroyed: false },
      getVariable: (k: string) => vars.get(k),
      setVariable: (k: string, v: unknown) => vars.set(k, v),
      // Stands in for a Function whose graph sets A to P and B to Q.
      invokeFunction: (_target: unknown, _name: string, args: { P: unknown; Q: unknown }) => {
        vars.set("A", args.P);
        vars.set("B", args.Q);
      },
    });
    expect(vars.get("B")).toEqual([1, 2, 3]);
    expect(vars.get("A")).toEqual([1, 2, 3, 9]);
  });

  it("isolates Maps shared through a Set Variable's Out or one Map Set output from a later in-place Map Remove", () => {
    const mapProp = (name: string) => ({ variableName: name, typeId: "int", container: "map", keyTypeId: "string", implicitSelf: true });
    const graph = (shape: "setOut" | "fanOut"): LogicGraph => ({
      id: `cowMap_${shape}`,
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "makeMap", "map.make", { count: 0 }),
        node(registry, "fill", "map.set", { "default:key": "k", "default:value": 1 }),
        node(registry, "setM0", "variables.set", mapProp("M")),
        node(registry, "setSnap", "variables.set", mapProp("Snap")),
        node(registry, "getM", "variables.get", mapProp("M")),
        node(registry, "remove", "map.remove", { "default:key": "k" }),
        node(registry, "setM1", "variables.set", mapProp("M")),
      ],
      edges: [
        edge("x0", "begin", "execOut", "fill", "execIn"),
        edge("d0", "makeMap", "out", "fill", "map"),
        edge("x1", "fill", "execOut", "setM0", "execIn"),
        edge("d1", "fill", "out", "setM0", "value"),
        edge("x2", "setM0", "execOut", "setSnap", "execIn"),
        shape === "setOut" ? edge("d2", "setM0", "out", "setSnap", "value") : edge("d2", "fill", "out", "setSnap", "value"),
        edge("x3", "setSnap", "execOut", "remove", "execIn"),
        edge("x4", "remove", "execOut", "setM1", "execIn"),
        edge("d3", "getM", "value", "remove", "map"),
        edge("d4", "remove", "out", "setM1", "value"),
      ],
    });
    for (const shape of ["setOut", "fanOut"] as const) {
      const compiled = compileGraph(graph(shape), { assetGuid: "a", registry });
      expect(compiled.source).toContain("__map_cow");
      const { vars } = runBeginPlay(compiled.source);
      expect([shape, [...(vars.get("Snap") as Map<string, number>)]]).toEqual([shape, [["k", 1]]]);
      expect([shape, [...(vars.get("M") as Map<string, number>)]]).toEqual([shape, []]);
    }
  });

  it("handles self-appendArray(a, a) without infinite looping", () => {
    const arrProp = { variableName: "A", typeId: "int", container: "array", implicitSelf: true };
    const graph: LogicGraph = {
      id: "selfConcat",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 2, "default:item0": 1, "default:item1": 2 }),
        node(registry, "set0", "variables.set", arrProp),
        node(registry, "get1", "variables.get", arrProp),
        node(registry, "get2", "variables.get", arrProp),
        node(registry, "concat", "array.appendArray"),
        node(registry, "set1", "variables.set", arrProp),
      ],
      edges: [
        edge("x1", "begin", "execOut", "set0", "execIn"),
        edge("d1", "make", "out", "set0", "value"),
        edge("x2", "set0", "execOut", "set1", "execIn"),
        edge("d2", "get1", "value", "concat", "array"),
        edge("d3", "get2", "value", "concat", "other"),
        edge("d4", "concat", "out", "set1", "value"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const vars = new Map<string, unknown>();
    loadEntry(compiled.source, "onBeginPlay")({
      getVariable: (k: string) => vars.get(k),
      setVariable: (k: string, v: unknown) => vars.set(k, v),
    });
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
        node(registry, "setM", "variables.set", mapProp("M")),
        // Alias M to Snapshot, then mutate M once more and verify Snapshot is isolated.
        node(registry, "getM2", "variables.get", mapProp("M")),
        node(registry, "setSnap", "variables.set", mapProp("Snap")),
        node(registry, "getM3", "variables.get", mapProp("M")),
        node(registry, "extraKey", "vector.make3", { "default:x": -0, "default:y": 0, "default:z": 0 }),
        node(registry, "mapSet2", "map.set", { "default:value": 9999 }),
        node(registry, "setM2", "variables.set", mapProp("M")),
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
        edge("x4", "mapSet", "execOut", "setM", "execIn"),
        edge("d2", "getM", "value", "mapSet", "map"),
        edge("d3", "loop", "index", "keyVec", "x"),
        edge("d4", "keyVec", "out", "mapSet", "key"),
        edge("d5", "loop", "index", "mapSet", "value"),
        edge("d6", "mapSet", "out", "setM", "value"),
        edge("x5", "loop", "completed", "setSnap", "execIn"),
        edge("d7", "getM2", "value", "setSnap", "value"),
        edge("x6", "setSnap", "execOut", "mapSet2", "execIn"),
        edge("x7", "mapSet2", "execOut", "setM2", "execIn"),
        edge("d8", "getM3", "value", "mapSet2", "map"),
        edge("d9", "extraKey", "out", "mapSet2", "key"),
        edge("d10", "mapSet2", "out", "setM2", "value"),
        edge("x8", "setM2", "execOut", "log", "execIn"),
        edge("d11", "getM4", "value", "mapGet", "map"),
        edge("d12", "probeKey", "out", "mapGet", "key"),
        edge("d13", "mapGet", "out", "log", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const vars = new Map<string, unknown>();
    const logs: string[] = [];
    loadEntry(compiled.source, "onBeginPlay")({
      getVariable: (k: string) => vars.get(k),
      setVariable: (k: string, v: unknown) => vars.set(k, v),
      formatValue: (v: unknown) => String(v),
      log: (_sev: string, _cat: string, msg: string) => logs.push(msg),
    });
    expect(logs).toEqual(["9999"]);
    const m = vars.get("M") as Map<unknown, unknown>;
    const snap = vars.get("Snap") as Map<unknown, unknown>;
    expect(m.size).toBe(4000);
    expect(snap.size).toBe(4000);
    // Snapshot retained original value 0 at key (0,0,0), while M updated it to 9999.
    const snapZero = [...snap.entries()].find(([k]) => (k as { x: number }).x === 0)?.[1];
    expect(snapZero).toBe(0);
  });

  it("marks container inputs shared when passed to debug.executeJavaScript so aliased JS references stay isolated", () => {
    const arrProp = { variableName: "A", typeId: "int", container: "array", implicitSelf: true };
    const graph: LogicGraph = {
      id: "execJsCow",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 1, "default:item0": 10 }),
        node(registry, "setA0", "variables.set", arrProp),
        node(registry, "getA1", "variables.get", arrProp),
        node(registry, "js", "debug.executeJavaScript", {
          inputs: [{ name: "arr", type: { kind: "array", element: { kind: "int" } } }],
          outputs: [],
          body: "ctx.stashed = arr;",
        }),
        node(registry, "getA2", "variables.get", arrProp),
        node(registry, "append", "array.append", { "default:item": 20 }),
        node(registry, "setA1", "variables.set", arrProp),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setA0", "execIn"),
        edge("d1", "make", "out", "setA0", "value"),
        edge("x2", "setA0", "execOut", "js", "execIn"),
        edge("d2", "getA1", "value", "js", "in_arr"),
        edge("x3", "js", "execOut", "setA1", "execIn"),
        edge("d3", "getA2", "value", "append", "array"),
        edge("d4", "append", "out", "setA1", "value"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const vars = new Map<string, unknown>();
    const ctxObj: Record<string, unknown> = {
      getVariable: (k: string) => vars.get(k),
      setVariable: (k: string, v: unknown) => vars.set(k, v),
    };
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

  it("applies multi-step COW to linear chains while keeping alias isolation and rejecting self-reading side inputs", () => {
    const arrProp = (name: string) => ({ variableName: name, typeId: "int", container: "array", implicitSelf: true });

    // Multi-step linear chain: A = Reverse(Append(Append(A, 2), 3))
    const chainGraph: LogicGraph = {
      id: "multiCow",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 1, "default:item0": 1 }),
        node(registry, "setA0", "variables.set", arrProp("A")),
        node(registry, "getA1", "variables.get", arrProp("A")),
        node(registry, "setB", "variables.set", arrProp("B")),
        node(registry, "getA2", "variables.get", arrProp("A")),
        node(registry, "app1", "array.append", { "default:item": 2 }),
        node(registry, "app2", "array.append", { "default:item": 3 }),
        node(registry, "rev", "array.reverse"),
        node(registry, "setA1", "variables.set", arrProp("A")),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setA0", "execIn"),
        edge("d1", "make", "out", "setA0", "value"),
        edge("x2", "setA0", "execOut", "setB", "execIn"),
        edge("d2", "getA1", "value", "setB", "value"),
        edge("x3", "setB", "execOut", "setA1", "execIn"),
        edge("d3", "getA2", "value", "app1", "array"),
        edge("d4", "app1", "out", "app2", "array"),
        edge("d5", "app2", "out", "rev", "array"),
        edge("d6", "rev", "out", "setA1", "value"),
      ],
    };
    const chainCompiled = compileGraph(chainGraph, { assetGuid: "a", registry });
    expect(chainCompiled.source).toContain("__arr_append_cow");
    expect(chainCompiled.source).toContain("__arr_reverse_cow");
    const vars = new Map<string, unknown>();
    loadEntry(chainCompiled.source, "onBeginPlay")({
      getVariable: (k: string) => vars.get(k),
      setVariable: (k: string, v: unknown) => vars.set(k, v),
    });
    expect(vars.get("B")).toEqual([1]);
    expect(vars.get("A")).toEqual([3, 2, 1]);

    // Self-reading side input: A = Append(Append(A, 99), Length(A)) -> Length(A) MUST see original length 1!
    const sideAliasGraph: LogicGraph = {
      id: "sideAliasCow",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "array.make", { count: 1, "default:item0": 10 }),
        node(registry, "setA0", "variables.set", arrProp("A")),
        node(registry, "getA1", "variables.get", arrProp("A")),
        node(registry, "getA2", "variables.get", arrProp("A")),
        node(registry, "len", "array.length"),
        node(registry, "app1", "array.append", { "default:item": 99 }),
        node(registry, "app2", "array.append"),
        node(registry, "setA1", "variables.set", arrProp("A")),
      ],
      edges: [
        edge("x1", "begin", "execOut", "setA0", "execIn"),
        edge("d1", "make", "out", "setA0", "value"),
        edge("x2", "setA0", "execOut", "setA1", "execIn"),
        edge("d2", "getA1", "value", "app1", "array"),
        edge("d3", "app1", "out", "app2", "array"),
        edge("d4", "getA2", "value", "len", "array"),
        edge("d5", "len", "out", "app2", "item"),
        edge("d6", "app2", "out", "setA1", "value"),
      ],
    };
    const sideCompiled = compileGraph(sideAliasGraph, { assetGuid: "a", registry });
    expect(sideCompiled.source).not.toContain("__arr_append_cow");
    const sideVars = new Map<string, unknown>();
    loadEntry(sideCompiled.source, "onBeginPlay")({
      getVariable: (k: string) => sideVars.get(k),
      setVariable: (k: string, v: unknown) => sideVars.set(k, v),
    });
    expect(sideVars.get("A")).toEqual([10, 99, 1]);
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
  /** `Set Y = <read>`, then the linear `Set Y = Append(Get Y, 2)`, after `first`'s exec chain. */
  const appendToY = (from: string, fromPin: string, readNode: string, readPin: string): { nodes: GraphNode[]; edges: GraphEdge[] } => ({
    nodes: [
      node(registry, "setY0", "variables.set", arrProp("Y")),
      node(registry, "getY", "variables.get", arrProp("Y")),
      node(registry, "appendY", "array.append", { "default:item": 2 }),
      node(registry, "setY1", "variables.set", arrProp("Y")),
    ],
    edges: [
      edge("yx1", from, fromPin, "setY0", "execIn"),
      edge("yd1", readNode, readPin, "setY0", "value"),
      edge("yx2", "setY0", "execOut", "setY1", "execIn"),
      edge("yd2", "getY", "value", "appendY", "array"),
      edge("yd3", "appendY", "out", "setY1", "value"),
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
    expect(compiled.source).toContain("__arr_append_cow");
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
      expect(compiled.source).toContain("__arr_append_cow");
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
    expect(compiled.source).toContain("__arr_append_cow");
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
    expect(compiled.source).toContain("__arr_append_cow");
    const vars = new Map<string, unknown>();
    const board = new Map<string, unknown>();
    loadEntry(compiled.source, "onBeginPlay")({
      getVariable: (k: string) => vars.get(k),
      setVariable: (k: string, v: unknown) => vars.set(k, v),
      getBlackboard: (k: string) => board.get(k),
      setBlackboard: (k: string, v: unknown) => board.set(k, v),
    });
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
        node(registry, "setA", "variables.set", arrProp("A")),
      ],
      edges: [
        edge("x1", "begin", "execOut", "call", "execIn"),
        edge("x2", "call", "execOut", "setA", "execIn"),
        edge("d1", "make", "out", "call", "Items"),
        edge("d2", "getA", "value", "append", "array"),
        edge("d3", "append", "out", "setA", "value"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("__arr_append_cow");
    const vars = new Map<string, unknown>();
    loadEntry(compiled.source, "onBeginPlay")({
      self: { guid: "actor", destroyed: false },
      getVariable: (k: string) => vars.get(k),
      setVariable: (k: string, v: unknown) => vars.set(k, v),
      // Stands in for two bound events: one sets A to Items, the other B.
      callDispatcher: (_target: unknown, _name: string, args: unknown[]) => {
        vars.set("A", args[0]);
        vars.set("B", args[0]);
      },
    });
    expect(vars.get("B")).toEqual([1]);
    expect(vars.get("A")).toEqual([1, 2]);
  });
});

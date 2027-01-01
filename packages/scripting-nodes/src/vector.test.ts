import { describe, expect, it } from "vitest";
import {
  compileGraph,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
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
  return {
    id,
    typeId,
    position: { x: 0, y: 0 },
    pins: def.pins(properties),
    properties,
  };
}

function loadModule(source: string): Record<string, unknown> {
  const body = source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  return new Function(`${body}\nreturn { onBeginPlay };`)() as Record<
    string,
    unknown
  >;
}

const edge = (id: string, source: string, sourcePin: string, target: string, targetPin: string) => ({
  id, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin,
});

describe("vector nodes", () => {
  it("Vector2 to Vector3 adds Z (0 when unwired) and Vector3 to Vector2 drops it", () => {
    const registry = createDefaultNodeRegistry();
    const log = (id: string) => node(registry, id, "debug.log");
    const graph: LogicGraph = {
      id: "convert",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "flat", "vector.make2", { "default:x": 1.5, "default:y": -2 }),
        node(registry, "lifted", "vector.vec2ToVec3"),
        node(registry, "raised", "vector.vec2ToVec3", { "default:z": 4 }),
        node(registry, "deep", "vector.make3", { "default:x": 7, "default:y": 8, "default:z": 9 }),
        node(registry, "dropped", "vector.vec3ToVec2"),
        log("logLifted"), log("logRaised"), log("logDropped"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "logLifted", "execIn"),
        edge("e2", "logLifted", "execOut", "logRaised", "execIn"),
        edge("e3", "logRaised", "execOut", "logDropped", "execIn"),
        edge("e4", "flat", "out", "lifted", "in"),
        edge("e5", "flat", "out", "raised", "in"),
        edge("e6", "deep", "out", "dropped", "in"),
        edge("e7", "lifted", "out", "logLifted", "message"),
        edge("e8", "raised", "out", "logRaised", "message"),
        edge("e9", "dropped", "out", "logDropped", "message"),
      ],
    };
    const mod = loadModule(compileGraph(graph, { assetGuid: "a", registry }).source);
    const logs: string[] = [];
    (mod.onBeginPlay as (ctx: unknown) => void)({
      formatValue: (value: unknown) => JSON.stringify(value),
      log: (_s: string, _c: string, message: string) => logs.push(message),
    });
    expect(logs).toEqual(['{"x":1.5,"y":-2,"z":0}', '{"x":1.5,"y":-2,"z":4}', '{"x":7,"y":8}']);
  });

  it("Normalize Vector3 is zero-safe and LengthSquared compiles", () => {
    const registry = createDefaultNodeRegistry();
    const normalizeGraph: LogicGraph = {
      id: "norm",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "vector.make3", {
          "default:x": 0,
          "default:y": 0,
          "default:z": 0,
        }),
        node(registry, "norm", "vector.normalize3"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "log",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "make",
          sourcePinId: "out",
          targetNodeId: "norm",
          targetPinId: "v",
        },
        {
          id: "e3",
          sourceNodeId: "norm",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const normalizeCompiled = compileGraph(normalizeGraph, {
      assetGuid: "a",
      registry,
    });
    expect(normalizeCompiled.source).toMatch(/1e-8/);

    const lengthGraph: LogicGraph = {
      id: "len",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "vector.make3", {
          "default:x": 0,
          "default:y": 0,
          "default:z": 0,
        }),
        node(registry, "len2", "vector.lengthSquared3"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "log",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "make",
          sourcePinId: "out",
          targetNodeId: "len2",
          targetPinId: "v",
        },
        {
          id: "e3",
          sourceNodeId: "len2",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const compiled = compileGraph(lengthGraph, { assetGuid: "a", registry });
    const mod = loadModule(compiled.source);
    const logs: string[] = [];
    (mod.onBeginPlay as (ctx: unknown) => void)({
      formatValue: (value: unknown) => String(value),
      log: (_s: string, _c: string, message: string) => logs.push(message),
    });
    expect(logs).toEqual(["0"]);
  });

  it.each([
    ["vector.make2", "vector.normalize2", ["x", "y"]],
    ["vector.make3", "vector.normalize3", ["x", "y", "z"]],
    ["vector.make4", "vector.normalize4", ["x", "y", "z", "w"]],
  ] as const)("%s → %s reads a changing input once for a unit result", (makeId, normalizeId, axes) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "norm",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        ...axes.map((axis) => node(registry, `r${axis}`, "math.random")),
        node(registry, "make", makeId),
        node(registry, "norm", normalizeId),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "log", targetPinId: "execIn" },
        ...axes.map((axis) => ({ id: `w${axis}`, sourceNodeId: `r${axis}`, sourcePinId: "out", targetNodeId: "make", targetPinId: axis })),
        { id: "e2", sourceNodeId: "make", sourcePinId: "out", targetNodeId: "norm", targetPinId: "v" },
        { id: "e3", sourceNodeId: "norm", sourcePinId: "out", targetNodeId: "log", targetPinId: "message" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    let sample = 0;
    const logged: Array<Record<string, number>> = [];
    (loadModule(compiled.source).onBeginPlay as (ctx: unknown) => void)({
      random: { float: () => (sample += 1) },
      formatValue: (value: Record<string, number>) => value,
      log: (_severity: string, _category: string, value: Record<string, number>) => logged.push(value),
    });
    expect(sample).toBe(axes.length);
    expect(Math.hypot(...axes.map((axis) => logged[0]![axis]!))).toBeCloseTo(1, 12);
  });

  const VEC3_PAIR = { aType: "vec3", bType: "vec3" };
  it.each([
    ["math.add", "a", VEC3_PAIR], ["math.sub", "a", VEC3_PAIR], ["math.mul", "b", VEC3_PAIR], ["math.div", "a", VEC3_PAIR],
    ["math.mul", "a", { aType: "vec3", bType: "float" }], ["math.div", "b", { aType: "float", bType: "vec3" }],
    ["math.sub", "a", { aType: "vec3", bType: "float" }], ["math.negate", "in", { inType: "vec3" }],
    ["vector.dot3", "b", {}], ["vector.cross3", "a", {}], ["vector.length3", "v", {}],
    ["vector.lengthSquared3", "v", {}], ["vector.distance3", "b", {}], ["vector.lerp3", "a", {}],
  ] as const)("%s reads a changing Vector3 on pin %s once", (typeId, pinId, properties) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "once",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        ...["x", "y", "z"].map((axis) => node(registry, `r${axis}`, "math.random")),
        node(registry, "make", "vector.make3"),
        node(registry, "op", typeId, { ...properties }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "log", targetPinId: "execIn" },
        ...["x", "y", "z"].map((axis) => ({ id: `w${axis}`, sourceNodeId: `r${axis}`, sourcePinId: "out", targetNodeId: "make", targetPinId: axis })),
        { id: "e2", sourceNodeId: "make", sourcePinId: "out", targetNodeId: "op", targetPinId: pinId },
        { id: "e3", sourceNodeId: "op", sourcePinId: "out", targetNodeId: "log", targetPinId: "message" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    let samples = 0;
    (loadModule(compiled.source).onBeginPlay as (ctx: unknown) => void)({
      random: { float: () => (samples += 1) },
      formatValue: (value: unknown) => value,
      log: () => {},
    });
    expect(samples).toBe(3);
  });

  it.each([["length", "text"], ["text", "length"]])("a random Vector3 read as components by one node and whole by another is one value (%s first)", (first, second) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "random", "math.random"),
        node(registry, "make", "vector.make3"),
        node(registry, "length", "vector.length3"),
        node(registry, "text", "literal.toStringVec3"),
        node(registry, "concat", "string.concat"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "log", "execIn"),
        edge("e2", "random", "out", "make", "x"),
        edge("e3", "make", "out", "length", "v"),
        edge("e4", "make", "out", "text", "in"),
        edge("e5", first, "out", "concat", "a"),
        edge("e6", second, "out", "concat", "b"),
        edge("e7", "concat", "out", "log", "message"),
      ],
    };
    let samples = 0;
    const seen: unknown[] = [];
    (loadModule(compileGraph(graph, { assetGuid: "a", registry }).source).onBeginPlay as (ctx: unknown) => void)({
      random: { float: () => (samples += 1) },
      formatValue: (value: unknown) => { seen.push(value); return ""; },
      log: () => {},
    });
    expect(samples).toBe(1);
    expect(seen).toContainEqual({ x: 1, y: 0, z: 0 });
  });

  it("Break Vector3 reads its input once per statement for all of its outputs", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "pos", "variables.get", { variableName: "Pos", typeId: "vec3", implicitSelf: true }),
        node(registry, "break", "vector.break3"),
        node(registry, "concat", "string.concat"),
        node(registry, "logXY", "debug.log"),
        node(registry, "logZ", "debug.log"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "logXY", "execIn"),
        edge("e2", "logXY", "execOut", "logZ", "execIn"),
        edge("e3", "pos", "value", "break", "in"),
        edge("e4", "break", "x", "concat", "a"),
        edge("e5", "break", "y", "concat", "b"),
        edge("e6", "concat", "out", "logXY", "message"),
        edge("e7", "break", "z", "logZ", "message"),
      ],
    };
    let reads = 0;
    const logs: string[] = [];
    (loadModule(compileGraph(graph, { assetGuid: "a", registry }).source).onBeginPlay as (ctx: unknown) => void)({
      $getVariable: () => {
        reads += 1;
        return { x: reads, y: reads * 10, z: reads * 100 };
      },
      formatValue: (value: unknown) => String(value),
      log: (_severity: string, _category: string, message: string) => logs.push(message),
    });
    // X and Y share one read; the next statement reads Pos again.
    expect({ reads, logs }).toEqual({ reads: 2, logs: ["110", "200"] });
  });

  it("an entry point declares only the memos it reads, and its loops still run without the statement counter", () => {
    const registry = createDefaultNodeRegistry();
    // Begin Play reads Break Vector3 through a memo. Tick reads none: building Begin Play's memo
    // and counting statements on every tick would be work for nothing.
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "pos", "variables.get", { variableName: "Pos", typeId: "vec3", implicitSelf: true }),
        node(registry, "break", "vector.break3"),
        node(registry, "concat", "string.concat"),
        node(registry, "logXY", "debug.log"),
        node(registry, "tick", "flow.event.tick"),
        node(registry, "loop", "flow.forLoop", { "default:firstIndex": 0, "default:lastIndex": 1 }),
        node(registry, "logIndex", "debug.log"),
        node(registry, "count", "variables.get", { variableName: "Count", typeId: "float", implicitSelf: true }),
        node(registry, "less", "math.less", { "default:b": 2 }),
        node(registry, "while", "flow.whileLoop"),
        node(registry, "logWhile", "debug.log", { "default:message": "while" }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "logXY", "execIn"),
        edge("e2", "pos", "value", "break", "in"),
        edge("e3", "break", "x", "concat", "a"),
        edge("e4", "break", "y", "concat", "b"),
        edge("e5", "concat", "out", "logXY", "message"),
        edge("e6", "tick", "execOut", "loop", "execIn"),
        edge("e7", "loop", "loopBody", "logIndex", "execIn"),
        edge("e8", "loop", "index", "logIndex", "message"),
        edge("e9", "loop", "completed", "while", "execIn"),
        edge("e10", "count", "value", "less", "a"),
        edge("e11", "less", "out", "while", "condition"),
        edge("e12", "while", "loopBody", "logWhile", "execIn"),
      ],
    };
    const source = compileGraph(graph, { assetGuid: "a", registry }).source;
    const tickSource = source.slice(source.indexOf("export function onTick("));
    // The generated text is the contract here: what an entry declares is what each call builds.
    expect(tickSource).toContain("for (");
    expect(tickSource).not.toMatch(/__memo_|__stmt/);
    const beginSource = source.slice(source.indexOf("export function onBeginPlay("), source.indexOf("export function onTick("));
    expect(beginSource).toContain("__memo_0_at === __stmt");
    expect(beginSource).not.toContain("=>");
    let count = 0;
    const logs: string[] = [];
    const body = source.replace(/export\s+function\s+/g, "function ");
    (new Function(`${body}\nreturn onTick;`)() as (ctx: unknown) => void)({
      $getVariable: () => count++,
      formatValue: (value: unknown) => String(value),
      log: (_severity: string, _category: string, message: string) => logs.push(message),
    });
    expect(logs).toEqual(["0", "1", "while", "while"]);
  });

  it("declares arithmetic helpers ahead of every anchor so a throw inside one maps to its calling statement", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "js", "debug.executeScript", { body: "ctx.ran = true;" }),
        node(registry, "add", "math.add", { aType: "vec3", bType: "vec3" }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "js", "execIn"),
        edge("e2", "js", "execOut", "log", "execIn"),
        edge("e3", "add", "out", "log", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const helperLine = compiled.source.split("\n").findIndex((line) => line.startsWith("var __vec_add")) + 1;
    expect(helperLine).toBeGreaterThan(0);
    // The runtime resolves a stack frame to the nearest preceding anchor, so
    // a helper line must have none: the frame falls through to its caller.
    expect(compiled.anchors.length).toBeGreaterThan(0);
    expect(compiled.anchors.every((anchor) => anchor.line > helperLine)).toBe(true);
  });

  it.each([["rotator.combine", "rotator"], ["math.add", "vec3"]])("a chain of shared %s nodes compiles to source that grows with its length", (typeId, first) => {
    const registry = createDefaultNodeRegistry();
    const compiled = (length: number) => {
      const ids = ["n0", ...Array.from({ length }, (_, index) => `n${index + 1}`)];
      return compileGraph({
        id: "g", kind: "event",
        nodes: [node(registry, "begin", "flow.event.beginPlay"), node(registry, "log", "debug.log"),
          ...ids.map((id, index) => node(registry, id, index === 0 ? "variables.get" : typeId, index === 0 ? { variableName: "Start", typeId: first, implicitSelf: true } : { aType: "vec3", bType: "vec3" }))],
        edges: [edge("run", "begin", "execOut", "log", "execIn"), edge("read", ids.at(-1)!, "out", "log", "message"),
          ...ids.slice(1).flatMap((id, index) => ["a", "b"].map((side) => edge(`${id}${side}`, ids[index]!, index === 0 ? "value" : "out", id, side)))],
      }, { assetGuid: "a", registry }).source;
    };
    const [short, long] = [compiled(12), compiled(24)];
    expect(long.length).toBeLessThan(2.5 * short.length);
    if (typeId !== "math.add") return;
    const logs: unknown[] = [];
    (loadModule(compiled(16)).onBeginPlay as (ctx: unknown) => void)({
      $getVariable: () => ({ x: 1, y: 2, z: 3 }), formatValue: (value: unknown) => value, log: (_s: string, _c: string, message: unknown) => logs.push(message),
    });
    expect(logs).toEqual([{ x: 65536, y: 131072, z: 196608 }]);
  });

  it("For Loop reads a shared Last Index again after each iteration", () => {
    const registry = createDefaultNodeRegistry();
    // Break's X bounds the loop and its Y feeds the body, so both read Limit
    // through one memo. The body lowers Limit; the next bound check sees it.
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "limit", "variables.get", { variableName: "Limit", typeId: "vec3", implicitSelf: true }),
        node(registry, "break", "vector.break3"),
        node(registry, "loop", "flow.forLoop", { "default:firstIndex": 0 }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "loop", "execIn"),
        edge("e2", "limit", "value", "break", "in"),
        edge("e3", "break", "x", "loop", "lastIndex"),
        edge("e4", "loop", "loopBody", "log", "execIn"),
        edge("e5", "break", "y", "log", "message"),
      ],
    };
    let limit = { x: 1, y: 7, z: 0 };
    const logs: string[] = [];
    (loadModule(compileGraph(graph, { assetGuid: "a", registry }).source).onBeginPlay as (ctx: unknown) => void)({
      $getVariable: () => limit,
      formatValue: (value: unknown) => String(value),
      log: (_severity: string, _category: string, message: string) => {
        logs.push(message);
        limit = { x: 0, y: 0, z: 0 };
      },
    });
    expect(logs).toEqual(["7"]);
  });
});

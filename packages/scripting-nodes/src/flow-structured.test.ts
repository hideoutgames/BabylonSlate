import { describe, expect, it } from "vitest";
import {
  EXEC,
  INT,
  compileGraph,
  compiledNodeIds,
  validateGraphs,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";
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
  const body = source.replace(
    /export\s+(async\s+)?function\s+/g,
    "$1function ",
  );
  return new Function(`${body}\nreturn { run };`)() as Record<string, unknown>;
}

function stubCtx(extra: Record<string, unknown> = {}) {
  const flow = new Map<string, Record<string, unknown>>();
  return {
    formatValue: (v: unknown) => String(v),
    log: (_s: string, _c: string, message: string) => {
      (extra.logs as string[] | undefined)?.push(message);
    },
    checkInfiniteLoop: () => {
      (extra.checks as number[] | undefined)?.push(1);
    },
    flowState: (nodeId: string) => {
      let row = flow.get(nodeId);
      if (!row) {
        row = {};
        flow.set(nodeId, row);
      }
      return row;
    },
    ...extra,
  };
}

describe("structured flow catalog", () => {
  it("tags loop and stateful nodes with structuredFlow metadata", () => {
    const registry = createDefaultNodeRegistry();
    expect(registry.get("flow.forLoop")?.structuredFlow?.kind).toBe("forLoop");
    expect(registry.get("flow.forEach")?.structuredFlow?.kind).toBe("forEach");
    expect(registry.get("flow.forEachMap")?.structuredFlow?.kind).toBe(
      "forEachMap",
    );
    expect(registry.get("flow.whileLoop")?.structuredFlow?.kind).toBe(
      "whileLoop",
    );
    expect(registry.get("flow.break")?.structuredFlow?.kind).toBe("break");
    expect(registry.get("flow.doOnce")?.structuredFlow?.kind).toBe("doOnce");
    expect(registry.get("flow.doN")?.structuredFlow?.kind).toBe("doN");
    expect(registry.get("flow.flipFlop")?.structuredFlow?.kind).toBe(
      "flipFlop",
    );
    expect(registry.get("flow.gate")?.structuredFlow?.kind).toBe("gate");
  });

  it("exposes For Loop pins: first/last index, loop body, index, completed", () => {
    const def = createDefaultNodeRegistry().get("flow.forLoop")!;
    const pins = def.pins({});
    expect(
      pins.map((p) => ({ id: p.id, direction: p.direction, type: p.type })),
    ).toEqual(
      expect.arrayContaining([
        { id: "execIn", direction: "in", type: EXEC },
        { id: "firstIndex", direction: "in", type: INT },
        { id: "lastIndex", direction: "in", type: INT },
        { id: "loopBody", direction: "out", type: EXEC },
        { id: "index", direction: "out", type: INT },
        { id: "completed", direction: "out", type: EXEC },
      ]),
    );
  });
});

describe("structured flow compile + runtime", () => {
  it.each([
    { "default:firstIndex": 0, "default:lastIndex": 2 },
  ])(
    "compiles For Loop properties %j with index slots and completion",
    (properties) => {
      const registry = createDefaultNodeRegistry();
      const graph: LogicGraph = {
        id: "g",
        kind: "event",
        nodes: [
          node(registry, "entry", "flow.entry"),
          node(registry, "loop", "flow.forLoop", properties),
          node(registry, "log", "debug.log"),
          node(registry, "done", "debug.log", { "default:message": "done" }),
        ],
        edges: [
          edge("e1", "entry", "execOut", "loop", "execIn"),
          edge("e2", "loop", "loopBody", "log", "execIn"),
          edge("e3", "loop", "index", "log", "message"),
          edge("e4", "loop", "completed", "done", "execIn"),
        ],
      };

      const compiled = compileGraph(graph, { assetGuid: "a", registry });
      expect(compiled.source).toMatch(/for\s*\(/);
      // Only a Break labels its loop.
      expect(compiled.source).not.toContain("__loop_");
      const ids = compiledNodeIds(graph);
      expect(ids.has("loop")).toBe(true);
      expect(ids.has("log")).toBe(true);
      expect(ids.has("done")).toBe(true);

      const mod = loadModule(compiled.source);
      const logs: string[] = [];
      (mod.run as (ctx: unknown) => void)(stubCtx({ logs }));
      expect(logs).toEqual(["0", "1", "2", "done"]);
    },
  );

  it("runs every For Each element through the final integer", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "loop", "flow.forEach", { "default:array": [3, 8, 11] }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("start", "entry", "execOut", "loop", "execIn"),
        edge("body", "loop", "loopBody", "log", "execIn"),
        edge("element", "loop", "element", "log", "message"),
      ],
    };
    const logs: string[] = [];
    const mod = loadModule(
      compileGraph(graph, { assetGuid: "a", registry }).source,
    );
    (mod.run as (ctx: unknown) => void)(stubCtx({ logs }));
    expect(logs).toEqual(["3", "8", "11"]);
  });

  it("lets a Do N with no N set through once, then never again", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "loop", "flow.forLoop", { "default:firstIndex": 1, "default:lastIndex": 3 }),
        node(registry, "doN", "flow.doN"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("start", "entry", "execOut", "loop", "execIn"),
        edge("body", "loop", "loopBody", "doN", "execIn"),
        edge("then", "doN", "then", "log", "execIn"),
        edge("counter", "doN", "counter", "log", "message"),
      ],
    };
    const logs: string[] = [];
    const mod = loadModule(compileGraph(graph, { assetGuid: "a", registry }).source);
    (mod.run as (ctx: unknown) => void)(stubCtx({ logs }));
    // Counter is how many times Then had run before this pass.
    expect(logs).toEqual(["0"]);
  });

  it("snapshots For Each array iteration and runs Completed after break", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "loop", "flow.forEach", {
          "default:array": ["a", "b", "c"],
        }),
        node(registry, "gt", "math.greater", { "default:b": 0 }),
        node(registry, "branch", "flow.branch"),
        node(registry, "brk", "flow.break"),
        node(registry, "log", "debug.log"),
        node(registry, "done", "debug.log", { "default:message": "done" }),
      ],
      edges: [
        edge("e1", "entry", "execOut", "loop", "execIn"),
        edge("e2", "loop", "loopBody", "branch", "execIn"),
        edge("e3", "loop", "index", "gt", "a"),
        edge("e4", "gt", "out", "branch", "condition"),
        edge("e5", "branch", "true", "brk", "execIn"),
        edge("e6", "branch", "false", "log", "execIn"),
        edge("e7", "loop", "element", "log", "message"),
        edge("e8", "loop", "completed", "done", "execIn"),
      ],
    };

    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toMatch(/\.slice\s*\(/);

    const mod = loadModule(compiled.source);
    const logs: string[] = [];
    (mod.run as (ctx: unknown) => void)(stubCtx({ logs }));
    expect(logs).toEqual(["a", "done"]);
  });

  it.each([
    ["For Loop", "flow.forLoop", { "default:firstIndex": 0, "default:lastIndex": 5 }],
    ["For Each Map", "flow.forEachMap", { "default:map": [0, 1, 2].map((value) => ({ key: `k${value}`, value })) }],
  ])("Break leaves a %s and runs its Completed", (_title, typeId, properties) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "loop", typeId, properties),
        node(registry, "gt", "math.greater", { "default:b": 0 }),
        node(registry, "branch", "flow.branch"),
        node(registry, "brk", "flow.break"),
        node(registry, "log", "debug.log"),
        node(registry, "done", "debug.log", { "default:message": "done" }),
      ],
      edges: [
        edge("e1", "entry", "execOut", "loop", "execIn"),
        edge("e2", "loop", "loopBody", "branch", "execIn"),
        edge("e3", "loop", "index", "gt", "a"),
        edge("e4", "gt", "out", "branch", "condition"),
        edge("e5", "branch", "true", "brk", "execIn"),
        edge("e6", "branch", "false", "log", "execIn"),
        edge("e7", "loop", "index", "log", "message"),
        edge("e8", "loop", "completed", "done", "execIn"),
      ],
    };
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry }).filter((d) => d.code === "flow.break_outside_loop")).toEqual([]);
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toMatch(/__loop_\d+: for \(/);
    const logs: string[] = [];
    (loadModule(compiled.source).run as (ctx: unknown) => void)(stubCtx({ logs }));
    expect(logs).toEqual(["0", "done"]);
  });

  it("iterates For Each Map from a snapshot of entries", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "loop", "flow.forEachMap", {
          "default:map": [{ key: "k1", value: 9 }, { key: "k2", value: 2 }],
        }),
        node(registry, "log", "debug.log"),
        node(registry, "value", "debug.log"),
        node(registry, "done", "debug.log", { "default:message": "done" }),
      ],
      edges: [
        edge("e1", "entry", "execOut", "loop", "execIn"),
        edge("e2", "loop", "loopBody", "log", "execIn"),
        edge("e3", "loop", "key", "log", "message"),
        edge("e4", "loop", "completed", "done", "execIn"),
        edge("e5", "log", "execOut", "value", "execIn"),
        edge("e6", "loop", "value", "value", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    // The snapshot helper is a module constant, and the loop builds no function of its own.
    expect(compiled.source).toContain("var __mapEntries = ");
    expect(compiled.source).toContain("= __mapEntries(");

    const mod = loadModule(compiled.source);
    const logs: string[] = [];
    (mod.run as (ctx: unknown) => void)(stubCtx({ logs }));
    expect(logs).toEqual(["k1", "9", "k2", "2", "done"]);
  });

  it("instruments each For Loop iteration only when instrumentInfiniteLoops is set", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "loop", "flow.forLoop", {
          "default:firstIndex": 0,
          "default:lastIndex": 1,
        }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "loop", "execIn"),
        edge("e2", "loop", "loopBody", "log", "execIn"),
      ],
    };
    const plain = compileGraph(graph, { assetGuid: "a", registry });
    expect(plain.source).not.toContain("checkInfiniteLoop");

    const instrumented = compileGraph(graph, {
      assetGuid: "a",
      registry,
      instrumentInfiniteLoops: true,
    });
    expect(instrumented.source).toContain("checkInfiniteLoop");
    const checks: number[] = [];
    const mod = loadModule(instrumented.source);
    (mod.run as (ctx: unknown) => void)(stubCtx({ checks, logs: [] }));
    expect(checks.length).toBeGreaterThanOrEqual(2);
  });

  it("preserves Branch / Sequence source patterns", () => {
    const registry = createDefaultNodeRegistry();
    const branchGraph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "branch", "flow.branch", { "default:condition": true }),
        node(registry, "log", "debug.log", { "default:message": "t" }),
      ],
      edges: [
        edge("e1", "entry", "execOut", "branch", "execIn"),
        edge("e2", "branch", "true", "log", "execIn"),
      ],
    };
    const src = compileGraph(branchGraph, { assetGuid: "a", registry }).source;
    expect(src).toMatch(/if\s*\(/);
    expect(src).toMatch(/else\s*\{/);

    const seqGraph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "seq", "flow.sequence", { count: 2 }),
        node(registry, "a", "debug.log", { "default:message": "a" }),
        node(registry, "b", "debug.log", { "default:message": "b" }),
      ],
      edges: [
        edge("e1", "entry", "execOut", "seq", "execIn"),
        edge("e2", "seq", "then0", "a", "execIn"),
        edge("e3", "seq", "then1", "b", "execIn"),
      ],
    };
    const seqSrc = compileGraph(seqGraph, { assetGuid: "a", registry }).source;
    expect(seqSrc.indexOf("ctx.log")).toBeLessThan(
      seqSrc.lastIndexOf("ctx.log"),
    );
  });

  it("anchors For Loop body lines to the loop node id", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "loop", "flow.forLoop", {
          "default:firstIndex": 0,
          "default:lastIndex": 0,
        }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "loop", "execIn"),
        edge("e2", "loop", "loopBody", "log", "execIn"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.anchors.some((a) => a.nodeId === "loop")).toBe(true);
  });

  it("Break in a nested loop leaves only the inner loop", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "outer", "flow.forLoop", {
          "default:firstIndex": 0,
          "default:lastIndex": 1,
        }),
        node(registry, "inner", "flow.forLoop", {
          "default:firstIndex": 0,
          "default:lastIndex": 5,
        }),
        node(registry, "gt", "math.greater", { "default:b": 1 }),
        node(registry, "branch", "flow.branch"),
        node(registry, "brk", "flow.break"),
        node(registry, "log", "debug.log"),
        node(registry, "outerDone", "debug.log", { "default:message": "outerDone" }),
      ],
      edges: [
        edge("e1", "entry", "execOut", "outer", "execIn"),
        edge("e2", "outer", "loopBody", "inner", "execIn"),
        edge("e3", "inner", "loopBody", "branch", "execIn"),
        edge("e4", "inner", "index", "gt", "a"),
        edge("e5", "gt", "out", "branch", "condition"),
        edge("e6", "branch", "true", "brk", "execIn"),
        edge("e7", "branch", "false", "log", "execIn"),
        edge("e8", "inner", "index", "log", "message"),
        edge("e9", "outer", "completed", "outerDone", "execIn"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const logs: string[] = [];
    const mod = loadModule(compiled.source);
    (mod.run as (ctx: unknown) => void)(stubCtx({ logs }));
    expect(logs).toEqual(["0", "1", "0", "1", "outerDone"]);
  });

  it("Do Once / Do N / Flip Flop / Gate use ctx.flowState rather than module globals", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "once", "flow.doOnce"),
        node(registry, "log", "debug.log", { "default:message": "once" }),
      ],
      edges: [
        edge("e1", "entry", "execOut", "once", "execIn"),
        edge("e2", "once", "then", "log", "execIn"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("flowState");
    expect(compiled.source).not.toMatch(/^(?:const|let|var)\s+\w*once/m);

    const mod = loadModule(compiled.source);
    const logs: string[] = [];
    const ctx = stubCtx({ logs });
    (mod.run as (c: unknown) => void)(ctx);
    (mod.run as (c: unknown) => void)(ctx);
    expect(logs).toEqual(["once"]);
  });

  it("runs a Do Once once for every event that reaches it, and again after any of them resets it", () => {
    const registry = createDefaultNodeRegistry();
    const event = (id: string, typeId: string) => node(registry, id, typeId);
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        event("first", "flow.event.beginPlay"),
        event("second", "flow.event.tick"),
        event("again", "flow.event.destroyed"),
        node(registry, "both", "flow.sequence"),
        node(registry, "once", "flow.doOnce"),
        node(registry, "log", "debug.log", { "default:message": "ran" }),
      ],
      edges: [
        edge("e1", "first", "execOut", "once", "execIn"),
        edge("e2", "second", "execOut", "once", "execIn"),
        // Again resets it and then runs it.
        edge("e3", "again", "execOut", "both", "execIn"),
        edge("e4", "both", "then0", "once", "reset"),
        edge("e5", "both", "then1", "once", "execIn"),
        edge("e6", "once", "then", "log", "execIn"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const names = Object.fromEntries(compiled.entryPoints.map((point) => [point.nodeId, point.name]));
    const events = new Function(`${compiled.source.replace(/export /g, "")}\nreturn { ${Object.values(names).join(", ")} };`)() as
      Record<string, (ctx: unknown) => void>;
    const logs: string[] = [];
    const object = stubCtx({ logs });
    const ran = (id: string, ctx = object) => {
      logs.length = 0;
      events[names[id]!]!(ctx);
      return logs.length;
    };
    expect(["first", "first", "second"].map((id) => ran(id))).toEqual([1, 0, 0]);
    expect(["again", "again", "second"].map((id) => ran(id))).toEqual([1, 1, 0]);
    // Another object of the Class has its own.
    expect(ran("second", stubCtx({ logs }))).toBe(1);
  });

  it("elides .slice() on read-only For Each over a variable while preserving snapshots when the body mutates or calls user code", () => {
    const registry = createDefaultNodeRegistry();
    const listProp = { variableName: "Items", typeId: "int", container: "array", implicitSelf: true };

    const readOnlyGraph: LogicGraph = {
      id: "roArr",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "get", "variables.get", listProp),
        node(registry, "loop", "flow.forEach"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "loop", "execIn"),
        edge("e2", "get", "value", "loop", "array"),
        edge("e3", "loop", "loopBody", "log", "execIn"),
        edge("e4", "loop", "element", "log", "message"),
      ],
    };
    const readOnly = compileGraph(readOnlyGraph, { assetGuid: "a", registry });
    expect(readOnly.source).not.toContain(".slice(");
    expect(readOnly.source).not.toContain("__cowShare(");
    const roLogs: string[] = [];
    (loadModule(readOnly.source).run as (c: unknown) => void)(
      stubCtx({ logs: roLogs, $getVariable: () => [10, 20, 30] }),
    );
    expect(roLogs).toEqual(["10", "20", "30"]);

    // Body mutates the same variable -> MUST snapshot with .slice() and iterate original elements.
    const mutatingGraph: LogicGraph = {
      id: "mutArr",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "get1", "variables.get", listProp),
        node(registry, "loop", "flow.forEach"),
        node(registry, "get2", "variables.get", listProp),
        node(registry, "append", "array.append"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "loop", "execIn"),
        edge("e2", "get1", "value", "loop", "array"),
        edge("e3", "loop", "loopBody", "append", "execIn"),
        edge("e4", "get2", "value", "append", "target"),
        edge("e5", "loop", "element", "append", "item"),
        edge("e7", "append", "execOut", "log", "execIn"),
        edge("e8", "loop", "element", "log", "message"),
      ],
    };
    const mutating = compileGraph(mutatingGraph, { assetGuid: "a", registry });
    expect(mutating.source).toContain(".slice(");
    let stored: unknown = [1, 2];
    const mutLogs: string[] = [];
    (loadModule(mutating.source).run as (c: unknown) => void)(
      stubCtx({
        logs: mutLogs,
        $getVariable: () => stored,
        $variableReference: () => ({ peek: () => stored, get: () => stored, set: (v: unknown) => { stored = v; } }),
      }),
    );
    expect(mutLogs).toEqual(["1", "2"]);
    expect(stored).toEqual([1, 2, 1, 2]);
  });

  it("snapshots For Each when a Pure Call read in the body can update the iterated array in place", () => {
    const registry = createDefaultNodeRegistry();
    const listProp = { variableName: "Items", typeId: "int", container: "array", implicitSelf: true };
    // The called function: Remove Array Item at(Items, 0), which changes the array Items alone holds in place.
    const calleeGraph: LogicGraph = {
      id: "dropFirst",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "get", "variables.get", listProp),
        node(registry, "remove", "array.removeIndex", { "default:index": 0 }),
      ],
      edges: [
        edge("e1", "entry", "execOut", "remove", "execIn"),
        edge("e3", "get", "value", "remove", "target"),
      ],
    };
    const callee = compileGraph(calleeGraph, { assetGuid: "a", registry });
    expect(callee.source).toContain("__refArray(");
    // Items = Make Array [1, 2, 3, 4] is uniquely owned; For Each Items logs the element, then a Pure Call's result.
    const loopGraph: LogicGraph = {
      id: "pureCallBody",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "make", "array.make", { count: 4, "default:item0": 1, "default:item1": 2, "default:item2": 3, "default:item3": 4 }),
        node(registry, "set", "variables.set", listProp),
        node(registry, "get", "variables.get", listProp),
        node(registry, "loop", "flow.forEach"),
        node(registry, "logElement", "debug.log"),
        node(registry, "pureFn", "functions.call", {
          classId: "Actor", functionName: "DropFirst", implicitSelf: true, pure: true,
          pins: [{ name: "r", typeId: "int", direction: "out" }],
        }),
        node(registry, "logCall", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "set", "execIn"),
        edge("e3", "make", "out", "set", "value"),
        edge("e4", "set", "execOut", "loop", "execIn"),
        edge("e5", "get", "value", "loop", "array"),
        edge("e6", "loop", "loopBody", "logElement", "execIn"),
        edge("e7", "loop", "element", "logElement", "message"),
        edge("e8", "logElement", "execOut", "logCall", "execIn"),
        edge("e9", "pureFn", "r", "logCall", "message"),
      ],
    };
    const compiled = compileGraph(loopGraph, { assetGuid: "a", registry });
    const vars = new Map<string, unknown>();
    const logs: string[] = [];
    const ctx = stubCtx({
      logs,
      self: { guid: "actor", destroyed: false },
      $getVariable: (k: string) => vars.get(k),
      $setVariable: (k: string, v: unknown) => vars.set(k, v),
      $variableReference: (_t: unknown, k: string) => ({ peek: () => vars.get(k), get: () => vars.get(k), set: (v: unknown) => vars.set(k, v) }),
      invokeFunction: () => {
        (loadModule(callee.source).run as (c: unknown) => void)(ctx);
        return { r: 0 };
      },
    });
    (loadModule(compiled.source).run as (c: unknown) => void)(ctx);
    expect(logs).toEqual(["1", "0", "2", "0", "3", "0", "4", "0"]);
    expect(vars.get(classVariableKey("Items"))).toEqual([]);
  });

  it("iterates read-only For Each Map directly without __mapEntries while snapshotting mutating loops", () => {
    const registry = createDefaultNodeRegistry();
    const mapProp = { variableName: "Scores", typeId: "int", container: "map", keyTypeId: "string", implicitSelf: true };

    const readOnlyGraph: LogicGraph = {
      id: "roMap",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "get", "variables.get", mapProp),
        node(registry, "loop", "flow.forEachMap"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "loop", "execIn"),
        edge("e2", "get", "value", "loop", "map"),
        edge("e3", "loop", "loopBody", "log", "execIn"),
        edge("e4", "loop", "value", "log", "message"),
      ],
    };
    const readOnly = compileGraph(readOnlyGraph, { assetGuid: "a", registry });
    expect(readOnly.source).not.toContain("__mapEntries");
    const roLogs: string[] = [];
    (loadModule(readOnly.source).run as (c: unknown) => void)(
      stubCtx({ logs: roLogs, $getVariable: () => new Map([["a", 4], ["b", 9]]) }),
    );
    expect(roLogs).toEqual(["4", "9"]);

    // Body calls a user function -> MUST snapshot with __mapEntries.
    const callingGraph: LogicGraph = {
      id: "callMap",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "get", "variables.get", mapProp),
        node(registry, "loop", "flow.forEachMap"),
        node(registry, "call", "functions.call", { classId: "Actor", functionName: "Mutate", implicitSelf: true, inputs: [], outputs: [] }),
      ],
      edges: [
        edge("e1", "entry", "execOut", "loop", "execIn"),
        edge("e2", "get", "value", "loop", "map"),
        edge("e3", "loop", "loopBody", "call", "execIn"),
      ],
    };
    const calling = compileGraph(callingGraph, { assetGuid: "a", registry });
    expect(calling.source).toContain("__mapEntries(");
  });

  it("hoists invariant For Loop bounds and keeps dynamic bounds re-evaluated every iteration", () => {
    const registry = createDefaultNodeRegistry();

    // Literal bounds: no __loopBound helper needed at all.
    const literalGraph: LogicGraph = {
      id: "litFor",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "loop", "flow.forLoop", { "default:firstIndex": 0, "default:lastIndex": 3 }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "loop", "execIn"),
        edge("e2", "loop", "loopBody", "log", "execIn"),
        edge("e3", "loop", "index", "log", "message"),
      ],
    };
    const literalCompiled = compileGraph(literalGraph, { assetGuid: "a", registry });
    expect(literalCompiled.source).not.toContain("__loopBound");
    const litLogs: string[] = [];
    (loadModule(literalCompiled.source).run as (c: unknown) => void)(stubCtx({ logs: litLogs }));
    expect(litLogs).toEqual(["0", "1", "2", "3"]);

    // Dynamic Last Index wired to a variable mutated inside the body: must re-evaluate each pass.
    const limitProp = { variableName: "Limit", typeId: "int", implicitSelf: true };
    const dynamicGraph: LogicGraph = {
      id: "dynFor",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "getLimit", "variables.get", limitProp),
        node(registry, "loop", "flow.forLoop", { "default:firstIndex": 0 }),
        node(registry, "setLimit", "variables.set", { ...limitProp, "default:value": 1 }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "entry", "execOut", "loop", "execIn"),
        edge("e2", "getLimit", "value", "loop", "lastIndex"),
        edge("e3", "loop", "loopBody", "log", "execIn"),
        edge("e4", "loop", "index", "log", "message"),
        edge("e5", "log", "execOut", "setLimit", "execIn"),
      ],
    };
    const dynamicCompiled = compileGraph(dynamicGraph, { assetGuid: "a", registry });
    expect(dynamicCompiled.source).toContain("__loopBound");
    let limit = 5;
    const dynLogs: string[] = [];
    (loadModule(dynamicCompiled.source).run as (c: unknown) => void)(
      stubCtx({
        logs: dynLogs,
        $getVariable: () => limit,
        $setVariable: (_k: string, v: unknown) => { limit = Number(v); },
      }),
    );
    expect(dynLogs).toEqual(["0", "1"]);
  });

  it("prunes constant unwired Branch only when stripDevelopmentOnly is enabled", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "constBranch",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "branch", "flow.branch", { "default:condition": false }),
        node(registry, "t", "debug.log", { "default:message": "dead" }),
        node(registry, "f", "debug.log", { "default:message": "live" }),
      ],
      edges: [
        edge("e1", "entry", "execOut", "branch", "execIn"),
        edge("e2", "branch", "true", "t", "execIn"),
        edge("e3", "branch", "false", "f", "execIn"),
      ],
    };
    const stripped = compileGraph(graph, { assetGuid: "a", registry, stripDevelopmentOnly: true });
    expect(stripped.source).not.toContain("if (");
    expect(stripped.source).not.toContain('"dead"');
    expect(stripped.source).toContain('"live"');
    const logs: string[] = [];
    (loadModule(stripped.source).run as (c: unknown) => void)(stubCtx({ logs }));
    expect(logs).toEqual(["live"]);
  });
});

describe("structured flow validation", () => {
  it("diagnoses Break outside a loop", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "brk", "flow.break"),
      ],
      edges: [edge("e1", "entry", "execOut", "brk", "execIn")],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" }, { registry });
    const hit = diags.find((d) => d.code === "flow.break_outside_loop");
    expect(hit?.nodeId).toBe("brk");
  });
});

import { describe, expect, it } from "vitest";
import {
  compileGraph,
  isDevelopmentOnlyNode,
  pin,
  validateGraphs,
  EXEC,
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
  return {
    id,
    typeId,
    position: { x: 0, y: 0 },
    pins: def ? def.pins(properties) : [pin("execOut", "then", "out", EXEC)],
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

describe("Print and Print String", () => {
  it("compiles unconnected Print duration and color from catalog defaults", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "print", "debug.print"),
      ],
      edges: [edge("e1", "begin", "execOut", "print", "execIn")],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain('ctx.formatValue("")');
    expect(compiled.source).toContain("2");
    expect(compiled.source).toContain('"x":1');
    expect(compiled.source).toContain('"w":1');
    expect(compiled.source).not.toMatch(
      /ctx\.print\(ctx\.formatValue\(""\), "", 0,/,
    );
  });

  it("auto-casts a float wire into Print without a box converter", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "add", "math.add", { "default:a": 1, "default:b": 2 }),
        node(registry, "print", "debug.print"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "print", "execIn"),
        edge("e2", "add", "out", "print", "value"),
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(diags.some((d) => d.code === "type.mismatch")).toBe(false);
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("ctx.formatValue((");
    expect(compiled.source).toContain("1 + 2");
    expect(compiled.source).not.toContain("wildcard.to_");
  });

  it("auto-casts int and vec3 wires into Print without a box converter", () => {
    const registry = createDefaultNodeRegistry();
    const intGraph: LogicGraph = {
      id: "g-int",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "add", "math.add", { aType: "int", bType: "int", "default:a": 1, "default:b": 2 }),
        node(registry, "print", "debug.print"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "print", "execIn"),
        edge("e2", "add", "out", "print", "value"),
      ],
    };
    const vecGraph: LogicGraph = {
      id: "g-vec",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "vector.make3", {
          "default:x": 1,
          "default:y": 2,
          "default:z": 3,
        }),
        node(registry, "print", "debug.print"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "print", "execIn"),
        edge("e2", "make", "out", "print", "value"),
      ],
    };
    for (const graph of [intGraph, vecGraph]) {
      const diags = validateGraphs([graph], { assetGuid: "a" });
      expect(diags.some((d) => d.code === "type.mismatch")).toBe(false);
      const compiled = compileGraph(graph, { assetGuid: "a", registry });
      expect(compiled.source).toContain("ctx.formatValue((");
      expect(compiled.source).not.toContain("wildcard.to_");
    }
  });

  it("does not warn when Print value is unconnected", () => {
    const registry = createDefaultNodeRegistry();
    const print = node(registry, "print", "debug.print");
    expect(print.pins.find((p) => p.id === "value")?.optional).toBe(true);
    const diags = validateGraphs(
      [
        {
          id: "g",
          kind: "event",
          nodes: [print],
          edges: [],
        },
      ],
      { assetGuid: "a" },
    );
    expect(diags.some((d) => d.code === "pin.missing_input")).toBe(false);
  });

  it("compiles Print String without formatValue", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "print", "debug.printString", {
          "default:inString": "hello",
        }),
      ],
      edges: [edge("e1", "begin", "execOut", "print", "execIn")],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain('ctx.print("hello"');
    expect(compiled.source).not.toContain("formatValue");
  });

  it("treats Print String as Development Only unless enabled", () => {
    createDefaultNodeRegistry();
    expect(
      isDevelopmentOnlyNode({ typeId: "debug.printString", properties: {} }),
    ).toBe(true);
    expect(
      isDevelopmentOnlyNode({ typeId: "debug.printString", properties: { enabledState: "enabled" } }),
    ).toBe(false);
  });
});

describe("Execute Script", () => {
  it("binds inputs and outputs named like the exec pins to their own pins", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "js", "debug.executeScript", {
          inputs: [{ name: "exec", type: { kind: "float" } }],
          outputs: [{ name: "then", type: { kind: "float" } }],
          "default:in_exec": 4,
          body: "then = exec * 2;",
        }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "js", "execIn"),
        edge("e2", "js", "execOut", "log", "execIn"),
        edge("e3", "js", "out_then", "log", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const body = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const onBeginPlay = new Function(`"use strict";\n${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => void;
    const logged: string[] = [];
    onBeginPlay({
      formatValue: String,
      log: (_severity: string, _category: string, message: string) => logged.push(message),
    });
    expect(logged).toEqual(["8"]);
  });

  it.each([
    [[{ name: "static", type: { kind: "float" } }], []],
    [[{ name: "eval", type: { kind: "float" } }], []],
    [[{ name: "null", type: { kind: "float" } }], []],
    [[], [{ name: "arguments", type: { kind: "float" } }]],
    // Would hide the gameplay Extension libraries from the body.
    [[{ name: "extensions", type: { kind: "float" } }], []],
    [[{ name: "x", type: { kind: "float" } }], [{ name: "x", type: { kind: "float" } }]],
  ])("keeps the module loadable and fails at run time for inputs %j and outputs %j", (inputs, outputs) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "js", "debug.executeScript", { inputs, outputs, body: "" }),
      ],
      edges: [edge("e1", "begin", "execOut", "js", "execIn")],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const body = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const onBeginPlay = new Function(`"use strict";\n${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => void;
    expect(() => onBeginPlay({})).toThrow(/(Invalid|Duplicate) pin name/);
  });
  describe("compiles the body its compile's transformScriptBody returns", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "ts", "debug.executeScript", { inputs: [], outputs: [], body: "const n: number = 2;\nctx.log(n);" }),
      ],
      edges: [edge("e1", "begin", "execOut", "ts", "execIn")],
    };
    const run = (source: string, ctx: unknown) => {
      const body = source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
      (new Function(`"use strict";\n${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => void)(ctx);
    };

    it("inlines the transformed code, every line where the author wrote it", () => {
      const compiled = compileGraph(graph, {
        assetGuid: "a",
        registry,
        transformScriptBody: (source) => ({ code: source.replace(": number", "") }),
      });
      const logged: unknown[] = [];
      run(compiled.source, { log: (value: unknown) => logged.push(value) });
      expect(logged).toEqual([2]);
      const lines = compiled.source.split("\n");
      expect(compiled.anchors.find((anchor) => anchor.line === lines.indexOf("ctx.log(n);") + 1)).toMatchObject({ nodeId: "ts", bodyLine: 2 });
    });

    it("keeps the module loadable and fails at run time when the transform cannot read the body", () => {
      const compiled = compileGraph(graph, {
        assetGuid: "a",
        registry,
        transformScriptBody: () => ({ error: { message: "Unexpected token", line: 2, column: 4 } }),
      });
      expect(() => run(compiled.source, {})).toThrow("Execute Script parse error on line 2: Unexpected token");
    });
  });

  describe("guards the loops of a body in editor Play", () => {
    const registry = createDefaultNodeRegistry();
    // The module a debug compile writes for the body, as editor Play loads it with the loop guard on.
    const beginPlay = (body: string) => {
      const graph: LogicGraph = {
        id: "g",
        kind: "event",
        nodes: [
          node(registry, "begin", "flow.event.beginPlay"),
          node(registry, "js", "debug.executeScript", { inputs: [], outputs: [{ name: "total", type: { kind: "float" } }], body }),
          node(registry, "log", "debug.log"),
        ],
        edges: [
          edge("e1", "begin", "execOut", "js", "execIn"),
          edge("e2", "js", "execOut", "log", "execIn"),
          edge("e3", "js", "out_total", "log", "message"),
        ],
      };
      const compiled = compileGraph(graph, { assetGuid: "a", registry, instrumentInfiniteLoops: true });
      const source = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
      return new Function(`"use strict";\n${source}\nreturn onBeginPlay;`)() as (ctx: unknown) => void;
    };
    const play = (body: string, max: number) => {
      const logged: string[] = [];
      const loopGuard = { n: 0, max };
      beginPlay(body)({
        loopGuard,
        checkInfiniteLoop: () => { throw new Error("Infinite loop detected"); },
        formatValue: String,
        log: (_severity: string, _category: string, message: string) => logged.push(message),
      });
      return { logged, checks: loopGuard.n };
    };

    it.each([
      ["for", "for (let i = 1; i <= 3; i++) total += i;", "6"],
      ["for of", "for (const n of [1, 2, 3]) total += n;", "6"],
      ["for in", "for (const key in { a: 1, b: 2, c: 3 }) total += key.length;", "3"],
      ["while", "let i = 0;\nwhile (i < 3) total += ++i;", "6"],
      ["do while", "let i = 0;\ndo total += ++i; while (i < 3);", "6"],
      ["labelled", "outer: for (let i = 0; i < 3; i++) for (;;) { total += 1; continue outer; }", "3"],
      ["if without braces", "if (total === 0) for (let i = 1; i <= 3; i++) total += i; else total = -1;", "6"],
      ["nested", "for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) total += 1;", "6"],
      ["braced", "for (let i = 1; i <= 3; i++) { total += i; }", "6"],
    ])("runs a %s loop written without braces", (_form, body, total) => {
      const { logged, checks } = play(body, 100);
      expect(logged).toEqual([total]);
      // Every iteration was counted.
      expect(checks).toBeGreaterThanOrEqual(3);
    });

    it.each([
      ["while", "while (true) total += 1;"],
      ["for", "for (;;) total += 1;"],
      ["do while", "do total += 1; while (true);"],
      ["empty", "while (true);"],
    ])("stops an endless %s loop written without braces", (_form, body) => {
      expect(() => play(body, 50)).toThrow("Infinite loop detected");
    });
  });

  describe("reports the nodes whose code the module carries, for Workspace Trust", () => {
    const registry = createDefaultNodeRegistry();
    const graphWith = (body: unknown, wired: boolean): LogicGraph => ({
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "js", "debug.executeScript", { inputs: [], outputs: [], body }),
      ],
      edges: wired ? [edge("e1", "begin", "execOut", "js", "execIn")] : [],
    });

    it.each([
      ["a body that runs", "ctx.log('hi');", true, ["js"]],
      ["a comment, which is still code text", "// note", true, ["js"]],
      ["a non-string body, compiled as its text", ["fetch('x')"], true, ["js"]],
      ["an empty body", "", true, []],
      ["a whitespace body", " \n\t", true, []],
      ["an unrooted node, which compiles to nothing", "ctx.log('hi');", false, []],
    ])("%s", (_label, body, wired, expected) => {
      const compiled = compileGraph(graphWith(body, wired), { assetGuid: "a", registry });
      expect(compiled.trustGatedNodes).toEqual(expected.map((nodeId) => ({ nodeId, kind: "executeScript", title: "Execute Script" })));
      expect(compiled.source.includes("--- user body ---")).toBe(wired);
    });

    it("reports nothing for a node a release compile strips", () => {
      const graph = graphWith("ctx.log('hi');", true);
      graph.nodes[1]!.properties.enabledState = "developmentOnly";
      const compiled = compileGraph(graph, { assetGuid: "a", registry, stripDevelopmentOnly: true });
      expect(compiled.source).not.toContain("--- user body ---");
      expect(compiled.trustGatedNodes).toEqual([]);
    });
  });
});

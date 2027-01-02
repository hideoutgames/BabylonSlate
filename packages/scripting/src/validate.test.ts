import { describe, expect, it, beforeEach } from "vitest";
import {
  clearValidationRules,
  registerValidationRule,
  listValidationRules,
} from "./type-context";
import type { ScriptBodyTransform } from "@haptic/core";
import type { ClassMemberSymbol } from "./type-context";
import { validateGraphs } from "./validate";
import {
  type GraphEdge,
  type GraphNode,
  type GraphPin,
  type LogicGraph,
} from "./ir";
import { pin, NodeRegistry, type NodeDefinition } from "./node-registry";
import {
  EXEC,
  FLOAT,
  INT,
  BOOL,
  RESOLVING_WILDCARD,
  STRING,
  VEC2,
  VEC3,
  BOXED_WILDCARD,
  arrayOf,
  assetRef,
  classRef,
  objectRef,
  enumRef,
  structRef,
} from "./types";
import { diagnostic } from "./diagnostics";

function stubRegistry(
  entries: ReadonlyArray<{ typeId: string; pure?: boolean }>,
): NodeRegistry {
  const registry = new NodeRegistry();
  for (const entry of entries) {
    const def: NodeDefinition = {
      id: entry.typeId,
      title: entry.typeId,
      category: "test",
      pins: () => [],
      codegen: () => {},
    };
    if (entry.pure === true) def.pure = true;
    registry.register(def);
  }
  return registry;
}

function flowEntry(id = "entry"): GraphNode {
  return {
    id,
    typeId: "flow.entry",
    position: { x: 0, y: 0 },
    pins: [pin("execOut", "then", "out", EXEC)],
    properties: {},
  };
}

function execThen(
  sourceNodeId: string,
  targetNodeId: string,
  id = `${sourceNodeId}->${targetNodeId}`,
): GraphEdge {
  return {
    id,
    sourceNodeId,
    sourcePinId: "execOut",
    targetNodeId,
    targetPinId: "execIn",
  };
}

function typedMismatchGraph(): LogicGraph {
  return {
    id: "g1",
    kind: "event",
    nodes: [
      {
        id: "a",
        typeId: "flow.entry",
        position: { x: 0, y: 0 },
        pins: [
          pin("execOut", "then", "out", EXEC),
          pin("out", "value", "out", INT),
        ],
        properties: {},
      },
      {
        id: "b",
        typeId: "debug.log",
        position: { x: 200, y: 0 },
        pins: [
          pin("execIn", "exec", "in", EXEC),
          pin("execOut", "then", "out", EXEC),
          pin("message", "message", "in", STRING),
        ],
        properties: {},
      },
    ],
    edges: [
      execThen("a", "b", "exec"),
      {
        id: "e1",
        sourceNodeId: "a",
        sourcePinId: "out",
        targetNodeId: "b",
        targetPinId: "message",
      },
    ],
  };
}

describe("validateGraphs", () => {
  beforeEach(() => clearValidationRules());

  it("flags type mismatches", () => {
    const diags = validateGraphs([typedMismatchGraph()], {
      assetGuid: "asset-1",
    });
    expect(diags.some((d) => d.code === "type.mismatch")).toBe(true);
  });

  it("supports rule registration hook", () => {
    registerValidationRule({
      id: "test.rule",
      run(graphs, ctx) {
        return graphs.map((g) =>
          diagnostic({
            code: "test.rule",
            message: "hook fired",
            assetGuid: ctx.assetGuid,
            graphId: g.id,
          }),
        );
      },
    });
    expect(listValidationRules()).toHaveLength(1);
    const diags = validateGraphs([{ id: "empty", kind: "event", nodes: [], edges: [] }], {
      assetGuid: "a",
    });
    expect(diags.some((d) => d.code === "test.rule")).toBe(true);
  });

  it.each([
    { async: false, body: "const result = ctx.getSaveData();", parseError: false },
    { async: false, body: "const result = await ctx.saveGame();", parseError: true },
    { async: true, body: "const result = await ctx.saveGame();", parseError: false },
    { async: true, body: "await ctx.saveGame(!!! invalid js {", parseError: true },
    { async: false, body: "this is !!! invalid js {", parseError: true },
    // The compiled wrapper is strict-mode, takes the inputs as parameters and declares the outputs.
    { async: false, body: "with (ctx) { doubled = speed; }", parseError: true },
    // An output declared again parses, as the compiled body does; it is an error of its own.
    { async: false, body: "let doubled = speed;", parseError: false },
    { async: false, body: "doubled = speed * 2;", parseError: false },
  ])("validates Execute Script with its authored async flag ($async, $body)", ({ async, body, parseError }) => {
    const graph: LogicGraph = {
      id: "g",
      kind: "function",
      nodes: [
        {
          id: "in",
          typeId: "flow.function.input",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "js",
          typeId: "debug.executeScript",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
          ],
          properties: {
            async,
            body,
            inputs: [{ name: "speed", type: FLOAT }],
            outputs: [{ name: "doubled", type: FLOAT }],
          },
        },
      ],
      edges: [execThen("in", "js")],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(diags.some((d) => d.code === "ts.parse")).toBe(parseError);
  });

  describe("refuses an Execute Script body that declares a name that hides its pins or ctx", () => {
    const hidden = (body: string, async = false) =>
      validateGraphs([{
        id: "g",
        kind: "function",
        nodes: [
          { id: "in", typeId: "flow.function.input", position: { x: 0, y: 0 }, pins: [pin("execOut", "then", "out", EXEC)], properties: {} },
          {
            id: "js",
            typeId: "debug.executeScript",
            position: { x: 200, y: 0 },
            pins: [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)],
            properties: { async, body, inputs: [{ name: "speed", type: FLOAT }], outputs: [{ name: "doubled", type: FLOAT }] },
          },
        ],
        edges: [execThen("in", "js")],
      }], { assetGuid: "a" })
        .filter((d) => d.code === "execute_script.hidden_name" || d.code === "ts.parse")
        .map(({ severity, code, message, nodeId }) => ({ severity, code, message, nodeId }));
    const OUTPUT = "Execute Script declares doubled in its body, which hides its doubled output, so the output keeps its default. Assign doubled without declaring it.";
    const INPUT = "Execute Script declares speed in its body, which hides its speed input. Give the new value another name.";
    const CONTEXT = "Execute Script declares ctx in its body, which hides the script context. Give the new value another name.";

    it.each([
      "let doubled = 2;",
      "const doubled = 2;",
      "var doubled = 2;",
      "function doubled() {}",
      "class doubled {}",
      "if (true) { var doubled = 2; }",
    ])("names an output the body declares at its top level (%s)", (body) => {
      expect(hidden(body)).toEqual([{ severity: "error", code: "execute_script.hidden_name", message: OUTPUT, nodeId: "js" }]);
    });

    it("names an output of a node without inputs", () => {
      const graph = (body: string): LogicGraph => ({
        id: "g", kind: "function",
        nodes: [
          { id: "in", typeId: "flow.function.input", position: { x: 0, y: 0 }, pins: [pin("execOut", "then", "out", EXEC)], properties: {} },
          { id: "js", typeId: "debug.executeScript", position: { x: 200, y: 0 }, pins: [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)],
            properties: { body, outputs: [{ name: "doubled", type: FLOAT }] } },
        ],
        edges: [execThen("in", "js")],
      });
      expect(validateGraphs([graph("let doubled = 2;")], { assetGuid: "a" }).map((d) => d.code)).toEqual(["execute_script.hidden_name"]);
      expect(validateGraphs([graph("doubled = 2;")], { assetGuid: "a" })).toEqual([]);
    });

    it("names an input and ctx, which a var or function declaration hides without any parse error", () => {
      expect(hidden("var speed = speed * 2;\ndoubled = speed;")).toEqual([{ severity: "error", code: "execute_script.hidden_name", message: INPUT, nodeId: "js" }]);
      expect(hidden("function ctx() {}\ndoubled = speed;")).toEqual([{ severity: "error", code: "execute_script.hidden_name", message: CONTEXT, nodeId: "js" }]);
      expect(hidden("const doubled = await speed;", true)).toEqual([{ severity: "error", code: "execute_script.hidden_name", message: OUTPUT, nodeId: "js" }]);
    });

    it("leaves declarations in nested scopes and plain assignments alone", () => {
      expect(hidden("if (speed > 0) { let doubled = speed; ctx.log(doubled); }")).toEqual([]);
      expect(hidden("function twice(speed) { const doubled = speed * 2; return doubled; }\ndoubled = twice(speed);")).toEqual([]);
      expect(hidden("doubled = speed * 2;")).toEqual([]);
    });
  });

  describe("checks an Execute Script body as its transform leaves it", () => {
    const graphWith = (body: string): LogicGraph => ({
      id: "g",
      kind: "function",
      nodes: [
        { id: "in", typeId: "flow.function.input", position: { x: 0, y: 0 }, pins: [pin("execOut", "then", "out", EXEC)], properties: {} },
        {
          id: "ts",
          typeId: "debug.executeScript",
          position: { x: 200, y: 0 },
          pins: [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)],
          properties: { body, inputs: [], outputs: [] },
        },
      ],
      edges: [execThen("in", "ts")],
    });
    const parseDiagnostics = (body: string, transformScriptBody?: ScriptBodyTransform) =>
      validateGraphs([graphWith(body)], { assetGuid: "a" }, transformScriptBody ? { transformScriptBody } : {})
        .filter((d) => d.code === "ts.parse")
        .map(({ message, bodyLine, bodyColumn }) => ({ message, bodyLine, bodyColumn }));
    // Stands in for the editor's type stripper: removes `: number` annotations in place.
    const stripNumberAnnotations = (source: string) => ({ code: source.replace(/: number/g, "") });

    it("reads TypeScript-only syntax as a parse error without a transform", () => {
      expect(parseDiagnostics("const n: number = 1;\nctx.log(n);")).toHaveLength(1);
    });

    it("parses the transformed code, so stripped TypeScript is valid", () => {
      expect(parseDiagnostics("const n: number = 1;\nctx.log(n);", stripNumberAnnotations)).toEqual([]);
    });

    it("still reports JavaScript the transform leaves invalid", () => {
      expect(parseDiagnostics("const n: number = 1;\nn +;", stripNumberAnnotations)).toHaveLength(1);
    });

    it("reports a transform error at the body line and column it names", () => {
      expect(parseDiagnostics("const a = 1;\nconst b = 2;\nconst c: = 3;", () => ({ error: { message: "Unexpected token", line: 3, column: 10 } })))
        .toEqual([{ message: "Execute Script parse error: Unexpected token", bodyLine: 3, bodyColumn: 10 }]);
    });
  });

  it("does not warn pin.missing_input when a default: property is authored", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING),
          ],
          properties: {},
        },
        {
          id: "add",
          typeId: "math.add",
          position: { x: 0, y: 80 },
          pins: [
            pin("a", "a", "in", INT),
            pin("b", "b", "in", INT),
            pin("out", "out", "out", INT),
          ],
          properties: { "default:a": 2, "default:b": 3 },
        },
      ],
      edges: [
        execThen("entry", "log"),
        {
          id: "data",
          sourceNodeId: "add",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(diags.some((d) => d.code === "pin.missing_input")).toBe(false);
  });

  it("warns pin.missing_input, by display label, only for an unconnected reference pin", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "spawn",
          typeId: "actor.spawn",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("classId", "classId", "in", classRef("Actor")),
            pin("out", "out", "out", objectRef("Actor")),
          ],
          properties: {},
        },
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 400, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING),
          ],
          properties: {},
        },
        {
          id: "add",
          typeId: "math.add",
          position: { x: 0, y: 80 },
          pins: [
            pin("a", "a", "in", INT),
            pin("b", "b", "in", INT),
            pin("out", "out", "out", INT),
          ],
          properties: {},
        },
      ],
      edges: [
        execThen("entry", "spawn"),
        execThen("spawn", "log"),
        {
          id: "data",
          sourceNodeId: "add",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const missing = validateGraphs([graph], { assetGuid: "a" }).filter(
      (d) => d.code === "pin.missing_input",
    );
    expect(missing).toEqual([
      expect.objectContaining({
        severity: "warning",
        nodeId: "spawn",
        pinId: "classId",
        message: '"Class ID" on Spawn has no Class chosen, so the node reads None. Choose a Class.',
      }),
    ]);
  });

  it.each([
    ["a stored default", { pin: pin("classId", "classId", "in", classRef("Actor")), properties: { "default:classId": "Pawn" }, catalog: undefined }],
    ["a default on the saved pin", { pin: pin("classId", "classId", "in", classRef("Actor"), "data", false, "Pawn"), properties: {}, catalog: undefined }],
    ["a default only on the catalog pin", { pin: pin("classId", "classId", "in", classRef("Actor")), properties: {}, catalog: pin("classId", "classId", "in", classRef("Actor"), "data", false, "Pawn") }],
  ])("counts %s as authored for an unconnected reference pin", (_name, { pin: spawnPin, properties, catalog }) => {
    const registry = new NodeRegistry();
    registry.register({
      id: "actor.spawn",
      title: "Spawn Actor",
      category: "test",
      pins: () => [catalog ?? spawnPin],
      codegen: () => {},
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "spawn",
          typeId: "actor.spawn",
          position: { x: 200, y: 0 },
          pins: [pin("execIn", "exec", "in", EXEC), spawnPin],
          properties,
        },
      ],
      edges: [execThen("entry", "spawn")],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" }, { registry });
    expect(diags.some((d) => d.code === "pin.missing_input")).toBe(false);
  });

  it("warns pin.missing_input for an unconnected object input the node reads as None", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "destroy",
          typeId: "actor.destroy",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("target", "target", "in", objectRef("Actor")),
          ],
          properties: {},
        },
      ],
      edges: [execThen("entry", "destroy")],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    const missing = diags.find((d) => d.code === "pin.missing_input");
    expect(missing).toMatchObject({
      severity: "warning",
      message: '"Target" on Destroy is not connected, so the node reads None. Wire an object into it.',
    });
  });

  it("errors pin.invalid_default when an objectRef stores a literal", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "destroy",
          typeId: "actor.destroy",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("target", "target", "in", objectRef("Actor")),
          ],
          properties: { "default:target": "Hero" },
        },
      ],
      edges: [execThen("entry", "destroy")],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(diags.some((d) => d.code === "pin.invalid_default")).toBe(true);
    expect(diags.some((d) => d.code === "pin.missing_input")).toBe(true);
  });

  it("does not warn pin.missing_input for a pin that reads Self, only for an argument named target", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "call",
          typeId: "interface.call",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            { ...pin("target", "Target", "in", objectRef("Hero")), selfWhenUnwired: true },
            pin("target__arg", "target", "in", objectRef("Hero")),
          ],
          properties: { implicitSelf: true, method: "Hit", interfaceGuid: "iface-1" },
        },
      ],
      edges: [execThen("entry", "call")],
    };
    const missing = validateGraphs([graph], { assetGuid: "a" }).filter((d) => d.code === "pin.missing_input");
    expect(missing.map((d) => d.pinId)).toEqual(["target__arg"]);
  });

  it("clears pin.missing_input for an unconnected classRef with a stored default", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "spawn",
          typeId: "actor.spawn",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("classId", "classId", "in", classRef("Actor")),
            pin("out", "out", "out", objectRef("Actor")),
          ],
          properties: { "default:classId": "Pawn" },
        },
      ],
      edges: [execThen("entry", "spawn")],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(diags.some((d) => d.code === "pin.missing_input")).toBe(false);
    expect(diags.some((d) => d.code === "pin.invalid_default")).toBe(false);
  });

  it("clears pin.missing_input for an unconnected assetRef with a stored guid", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "play",
          typeId: "audio.playAttached",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("asset", "asset", "in", assetRef("Audio")),
            pin("volume", "volume", "in", FLOAT),
          ],
          properties: { "default:asset": "audio-1", "default:volume": 1 },
        },
      ],
      edges: [execThen("entry", "play")],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(diags.some((d) => d.code === "pin.missing_input")).toBe(false);
    expect(diags.some((d) => d.code === "member.unknown_class")).toBe(false);
  });

  describe("a wildcard input typed by its node's wires", () => {
    const T = RESOLVING_WILDCARD;
    /** Assert Equal with Actual wired from a String output and Expected holding `stored`, as the Feature Test's `assert-zone`. */
    function assertEqualGraph(properties: Record<string, unknown>, source = STRING): LogicGraph {
      return {
        id: "g",
        kind: "event",
        nodes: [
          flowEntry(),
          { id: "zone", typeId: "variables.get", position: { x: 0, y: 200 }, pins: [pin("value", "value", "out", source)], properties: {} },
          {
            id: "assert",
            typeId: "debug.assertEqual",
            position: { x: 200, y: 0 },
            pins: [
              pin("execIn", "exec", "in", EXEC),
              pin("execOut", "then", "out", EXEC),
              pin("actual", "Actual", "in", T),
              pin("expected", "Expected", "in", T),
              pin("message", "Message", "in", STRING, "data", true, ""),
            ],
            properties,
          },
        ],
        edges: [
          execThen("entry", "assert"),
          { id: "w", sourceNodeId: "zone", sourcePinId: "value", targetNodeId: "assert", targetPinId: "actual" },
        ],
      };
    }
    const missing = (graph: LogicGraph) =>
      validateGraphs([graph], { assetGuid: "a" }).filter((d) => d.code === "pin.missing_input").map((d) => d.pinId);

    it("raises no pin.missing_input when it resolves to a literal type and holds a stored value", () => {
      expect(missing(assertEqualGraph({ "default:expected": "Scripting" }))).toEqual([]);
    });

    it("raises no pin.missing_input when it resolves to a literal type, which always has a value", () => {
      expect(missing(assertEqualGraph({}))).toEqual([]);
    });

    it("still warns for an input that resolves to a reference with nothing stored, or stays unresolved", () => {
      expect(missing(assertEqualGraph({}, assetRef("Audio")))).toEqual(["expected"]);
      const unresolved = assertEqualGraph({ "default:expected": "Scripting" });
      unresolved.edges = unresolved.edges.filter((edge) => edge.id !== "w");
      expect(missing(unresolved)).toEqual(["actual", "expected"]);
    });

    it("clears for a stored asset value once the wires make it an asset input", () => {
      expect(missing(assertEqualGraph({ "default:expected": "audio-1" }, assetRef("Audio")))).toEqual([]);
    });
  });

  it("errors pin.missing_input for an empty input that must be set, where an optional one only warns", () => {
    const create = (properties: Record<string, unknown>): LogicGraph => ({
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "create",
          typeId: "object.create",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            { ...pin("dialogue", "Dialogue", "in", assetRef("extension.guid.dialogue.graph")), mustBeSet: true },
            pin("portrait", "Portrait", "in", assetRef("Texture")),
          ],
          properties,
        },
      ],
      edges: [execThen("entry", "create")],
    });
    const missing = (properties: Record<string, unknown>) => validateGraphs([create(properties)], { assetGuid: "a" })
      .filter((d) => d.code === "pin.missing_input")
      .map((d) => [d.pinId, d.severity]);
    expect(missing({})).toEqual([["dialogue", "error"], ["portrait", "warning"]]);
    // A set input clears it.
    expect(missing({ "default:dialogue": "dialogue-1" })).toEqual([["portrait", "warning"]]);
  });

  it("does not error pin.invalid_default for a boxedWildcard Print value", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "print",
          typeId: "debug.print",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("value", "value", "in", BOXED_WILDCARD),
          ],
          properties: { "default:value": "jumped" },
        },
      ],
      edges: [execThen("entry", "print")],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(diags.some((d) => d.code === "pin.invalid_default")).toBe(false);
    expect(diags.some((d) => d.code === "pin.missing_input")).toBe(false);
  });

  it("flags incompatible wildcard resolution groups", () => {
    const T = RESOLVING_WILDCARD;
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "itemSrc",
          typeId: "const.float",
          position: { x: 0, y: 0 },
          pins: [pin("out", "out", "out", FLOAT)],
          properties: {},
        },
        {
          id: "arraySrc",
          typeId: "const.array",
          position: { x: 0, y: 80 },
          pins: [pin("out", "out", "out", arrayOf(STRING))],
          properties: {},
        },
        {
          id: "contains",
          typeId: "array.contains",
          position: { x: 200, y: 40 },
          pins: [
            pin("array", "array", "in", arrayOf(T)),
            pin("item", "item", "in", T),
            pin("out", "out", "out", BOOL),
          ],
          properties: {},
        },
        flowEntry(),
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 400, y: 40 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", BOOL),
          ],
          properties: {},
        },
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "itemSrc",
          sourcePinId: "out",
          targetNodeId: "contains",
          targetPinId: "item",
        },
        {
          id: "e2",
          sourceNodeId: "arraySrc",
          sourcePinId: "out",
          targetNodeId: "contains",
          targetPinId: "array",
        },
        execThen("entry", "log"),
        {
          id: "e3",
          sourceNodeId: "contains",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "asset-1" });
    expect(diags.some((d) => d.code === "type.wildcard_group")).toBe(true);
  });

  it("flags a mismatch after resolving a wildcard to a concrete type", () => {
    const T = RESOLVING_WILDCARD;
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "src",
          typeId: "const.array",
          position: { x: 0, y: 0 },
          pins: [pin("out", "out", "out", arrayOf(FLOAT))],
          properties: {},
        },
        {
          id: "get",
          typeId: "array.get",
          position: { x: 160, y: 0 },
          pins: [
            pin("array", "array", "in", arrayOf(T)),
            pin("out", "out", "out", T),
          ],
          properties: {},
        },
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 320, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING, "data", true),
          ],
          properties: { "default:message": "" },
        },
        flowEntry(),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "src",
          sourcePinId: "out",
          targetNodeId: "get",
          targetPinId: "array",
        },
        {
          id: "e2",
          sourceNodeId: "get",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
        execThen("entry", "log"),
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "asset-1" });
    expect(diags.some((d) => d.code === "type.mismatch")).toBe(true);
  });

  it("flags stale Get/Set and Call nodes against the class symbol table", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING),
          ],
          properties: {},
        },
        {
          id: "get",
          typeId: "variables.get",
          position: { x: 0, y: 80 },
          pins: [pin("value", "Health", "out", FLOAT)],
          properties: {
            variableId: "missing-var",
            variableName: "Health",
            classId: "Hero",
          },
        },
        {
          id: "callFn",
          typeId: "functions.call",
          position: { x: 200, y: 80 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
          ],
          properties: { functionName: "Jump", classId: "Hero", implicitSelf: true },
        },
        {
          id: "callEvt",
          typeId: "flow.event.call",
          position: { x: 200, y: 160 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
          ],
          properties: { name: "On Hit", classId: "Hero", implicitSelf: true },
        },
      ],
      edges: [
        execThen("entry", "log"),
        execThen("entry", "callFn", "entry->callFn"),
        execThen("entry", "callEvt", "entry->callEvt"),
        {
          id: "data",
          sourceNodeId: "get",
          sourcePinId: "value",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const diags = validateGraphs([graph], {
      assetGuid: "a",
      classId: "Hero",
      members: [
        { id: "var-1", name: "Armor", kind: "variable", classId: "Hero" },
      ],
    });
    expect(diags.some((d) => d.code === "member.missing_variable")).toBe(true);
    expect(diags.some((d) => d.code === "member.missing_function")).toBe(true);
    expect(diags.some((d) => d.code === "member.missing_event")).toBe(true);
  });

  it("errors member.read_only_variable for a Set of a read-only variable, never for its Get", () => {
    const variableId = "engine:2DJoystickComponent:var:movementVector2D";
    const properties = { variableId, variableName: "Movement Vector 2D", classId: "2DJoystickComponent", propertyKey: "movementVector2D" };
    const vec2 = { kind: "vec2" } as const;
    const graph: LogicGraph = {
      id: "main",
      kind: "event",
      nodes: [
        flowEntry(),
        { id: "get", typeId: "variables.get", position: { x: 0, y: 80 }, pins: [pin("value", "Movement Vector 2D", "out", vec2)], properties },
        { id: "set", typeId: "variables.set", position: { x: 200, y: 0 }, properties, pins: [
          pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC), pin("value", "Movement Vector 2D", "in", vec2),
        ] },
      ],
      edges: [
        execThen("entry", "set"),
        { id: "data", sourceNodeId: "get", sourcePinId: "value", targetNodeId: "set", targetPinId: "value" },
      ],
    };
    const diags = (getOnly: boolean) => validateGraphs([graph], {
      assetGuid: "a",
      classId: "Hero",
      members: [{ id: variableId, name: "Movement Vector 2D", kind: "variable", classId: "2DJoystickComponent", getOnly }],
    }).filter((d) => d.code === "member.read_only_variable");
    expect(diags(true).map((d) => d.nodeId)).toEqual(["set"]);
    expect(diags(false)).toEqual([]);
  });

  it("errors event.missing_component when a bound event's component is gone", () => {
    const graph: LogicGraph = {
      id: "main",
      kind: "event",
      nodes: [
        {
          id: "click",
          typeId: "flow.event.onClick",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: { componentId: "btn-1" },
        },
      ],
      edges: [],
    };
    const diags = validateGraphs([graph], {
      assetGuid: "a",
      attachedComponents: [],
      eventTypeClassIds: { "flow.event.onClick": ["2DButtonComponent"] },
    });
    expect(diags.some((d) => d.code === "event.missing_component")).toBe(true);
  });

  it("errors event.missing_component for Get of a removed component ref", () => {
    const graph: LogicGraph = {
      id: "main",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING),
          ],
          properties: {},
        },
        {
          id: "get",
          typeId: "variables.get",
          position: { x: 0, y: 80 },
          pins: [pin("value", "value", "out", objectRef("Text3DComponent"))],
          properties: {
            variableId: "component:text-1",
            variableName: "3D Text",
            componentId: "text-1",
          },
        },
      ],
      edges: [
        execThen("entry", "log"),
        {
          id: "data",
          sourceNodeId: "get",
          sourcePinId: "value",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const diags = validateGraphs([graph], {
      assetGuid: "a",
      classId: "Hero",
      members: [],
      attachedComponents: [],
    });
    expect(diags.filter((d) => d.code === "event.missing_component").map((d) => d.message)).toEqual([
      "Get 3D Text belongs to a component this Class no longer has. Add the component again, or delete the node.",
    ]);
    expect(diags.some((d) => d.code === "member.missing_variable")).toBe(false);
  });

  it("errors event.missing_component when an unbound overlap has zero or many colliders", () => {
    const node = {
      id: "overlap",
      typeId: "flow.event.beginOverlap",
      position: { x: 0, y: 0 },
      pins: [pin("execOut", "then", "out", EXEC)],
      properties: {},
    };
    const none = validateGraphs(
      [{ id: "main", kind: "event", nodes: [node], edges: [] }],
      {
        assetGuid: "a",
        attachedComponents: [],
        eventTypeClassIds: { "flow.event.beginOverlap": ["ColliderComponent"] },
      },
    );
    const many = validateGraphs(
      [{ id: "main", kind: "event", nodes: [node], edges: [] }],
      {
        assetGuid: "a",
        attachedComponents: [
          { id: "col-1", classId: "ColliderComponent" },
          { id: "col-2", classId: "ColliderComponent" },
        ],
        eventTypeClassIds: { "flow.event.beginOverlap": ["ColliderComponent"] },
      },
    );
    expect(none.some((d) => d.code === "event.missing_component")).toBe(true);
    expect(many.some((d) => d.code === "event.missing_component")).toBe(true);
  });

  it("allows an unbound overlap when exactly one collider is attached", () => {
    const diags = validateGraphs(
      [
        {
          id: "main",
          kind: "event",
          nodes: [
            {
              id: "overlap",
              typeId: "flow.event.beginOverlap",
              position: { x: 0, y: 0 },
              pins: [pin("execOut", "then", "out", EXEC)],
              properties: {},
            },
          ],
          edges: [],
        },
      ],
      {
        assetGuid: "a",
        attachedComponents: [{ id: "col-1", classId: "ColliderComponent" }],
        eventTypeClassIds: { "flow.event.beginOverlap": ["ColliderComponent"] },
      },
    );
    expect(diags.some((d) => d.code === "event.missing_component")).toBe(false);
  });

  it("errors event.missing_inherited when the parent no longer declares the event", () => {
    const graph: LogicGraph = {
      id: "main",
      kind: "event",
      nodes: [
        {
          id: "inherited",
          typeId: "flow.event.custom",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {
            name: "On Foo",
            eventQualifier: "Inherited",
            eventId: "ev-foo",
          },
        },
      ],
      edges: [],
    };
    const diags = validateGraphs([graph], {
      assetGuid: "a",
      parentEventIds: new Set(),
    });
    expect(diags.some((d) => d.code === "event.missing_inherited")).toBe(true);
  });

  it("allows an inherited event that the parent still declares", () => {
    const diags = validateGraphs(
      [
        {
          id: "main",
          kind: "event",
          nodes: [
            {
              id: "inherited",
              typeId: "flow.event.custom",
              position: { x: 0, y: 0 },
              pins: [pin("execOut", "then", "out", EXEC)],
              properties: {
                name: "On Foo",
                eventQualifier: "Inherited",
                eventId: "ev-foo",
              },
            },
          ],
          edges: [],
        },
      ],
      {
        assetGuid: "a",
        parentEventIds: new Set(["ev-foo"]),
      },
    );
    expect(diags.some((d) => d.code === "event.missing_inherited")).toBe(false);
  });

  it("errors when a local variable name collides with another local or class variable", () => {
    const graph: LogicGraph = {
      id: "Jump",
      kind: "function",
      nodes: [],
      edges: [],
    };
    const diags = validateGraphs([graph], {
      assetGuid: "a",
      classId: "Hero",
      members: [
        { id: "var-1", name: "Health", kind: "variable", classId: "Hero" },
        {
          id: "loc-1",
          name: "Health",
          kind: "variable",
          classId: "Hero",
          functionId: "fn-1",
        },
        {
          id: "loc-2",
          name: "Temp",
          kind: "variable",
          classId: "Hero",
          functionId: "fn-1",
        },
        {
          id: "loc-3",
          name: "Temp",
          kind: "variable",
          classId: "Hero",
          functionId: "fn-1",
        },
      ],
    });
    expect(
      diags.filter((d) => d.code === "member.local_name_conflict"),
    ).toHaveLength(2);
  });

  it("reports a broken variable or local in the Class that declares it, never in the project's other Classes", () => {
    const variable = (classId: string, id: string, name: string, extra: Partial<ClassMemberSymbol> = {}): ClassMemberSymbol =>
      ({ id, name, kind: "variable", classId, ...extra });
    const members = [
      variable("Hero", "ally", "Ally", { typeId: "object", typeClassId: "DeletedClass" }),
      variable("Hero", "speed", "Speed", { typeId: "float" }),
      variable("Hero", "local-1", "Temp", { functionId: "fn-hero" }),
      variable("Hero", "local-2", "Temp", { functionId: "fn-hero" }),
      variable("Door", "local-3", "Speed", { functionId: "fn-door" }),
    ];
    const validate = (classId: string, parentOfDoor: string, nodes: GraphNode[] = [], edges: GraphEdge[] = []) =>
      validateGraphs([{ id: "main", kind: "event", nodes, edges }], {
        assetGuid: classId,
        classId,
        members,
        knownClassIds: new Set(["Hero", "Door", "Actor"]),
        hierarchy: { isSubclassOf: (child, parent) => child === parent || (child === "Door" && parent === parentOfDoor) },
      });
    const codes = (classId: string, parentOfDoor: string) => validate(classId, parentOfDoor).map((d) => d.code);
    expect(codes("Hero", "Actor")).toEqual(["member.local_name_conflict", "member.unknown_class"]);
    expect(codes("Door", "Actor")).toEqual([]);
    // Door's local has the name of a variable it inherits once Hero is its parent.
    expect(codes("Door", "Hero")).toEqual(["member.local_name_conflict"]);
    // A child that sets the broken variable it inherits is still told, on the node that does.
    const uses = validate("Door", "Hero", [flowEntry(), {
      id: "set",
      typeId: "variables.set",
      position: { x: 0, y: 0 },
      pins: [pin("execIn", "exec", "in", EXEC), pin("value", "Ally", "in", objectRef("DeletedClass"))],
      properties: { variableId: "ally", variableName: "Ally", typeClassId: "DeletedClass", classId: "Hero" },
    }], [execThen("entry", "set")]).filter((d) => d.code === "member.unknown_class");
    expect(uses.length).toBeGreaterThan(0);
    expect(uses.every((d) => d.nodeId === "set")).toBe(true);
  });

  it.each(["variables.get", "variables.set", "variables.getValidated"])("reports a pasted %s of another Class's variable, and not of a parent's or a wired object's", (typeId) => {
    const members: ClassMemberSymbol[] = [{ id: "health", name: "Health", kind: "variable", classId: "Hero", typeId: "float" }];
    const parents: Record<string, string> = { Hero: "Actor", Boss: "Hero", Door: "Actor", Actor: "Object" };
    const isSubclassOf = (child: string, parent: string): boolean =>
      child === parent || (parents[child] !== undefined && isSubclassOf(parents[child], parent));
    const missing = (classId: string, implicitSelf: boolean) =>
      validateGraphs([{
        id: "main",
        kind: "event",
        nodes: [flowEntry(), {
          id: "use", typeId, position: { x: 0, y: 0 },
          pins: [pin("execIn", "exec", "in", EXEC), pin("value", "Health", typeId === "variables.set" ? "in" : "out", FLOAT)],
          properties: { variableId: "health", variableName: "Health", classId: "Hero", implicitSelf },
        }],
        edges: [execThen("entry", "use")],
      }], { assetGuid: classId, classId, members, hierarchy: { isSubclassOf } })
        .filter((entry) => entry.code === "member.missing_variable").map((entry) => entry.message);

    expect(missing("Door", true)).toEqual(["Door does not have the variable Health of Hero. Choose another variable or delete the node"]);
    expect(missing("Hero", true)).toEqual([]);
    expect(missing("Boss", true)).toEqual([]);
    expect(missing("Door", false)).toEqual([]);
  });

  it("errors when two locals of one function compile to the same identifier", () => {
    const local = (id: string, name: string, functionId: string) =>
      ({ id, name, kind: "variable" as const, classId: "Hero", functionId });
    const diags = validateGraphs([{ id: "Jump", kind: "function", nodes: [], edges: [] }], {
      assetGuid: "a",
      classId: "Hero",
      members: [
        local("loc-1", "Move Speed", "fn-1"),
        local("loc-2", "Move_Speed", "fn-1"),
        local("loc-3", "Move-Speed", "fn-2"),
      ],
    });
    expect(diags.filter((d) => d.code === "member.local_name_conflict")).toEqual([
      expect.objectContaining({ message: 'Local variables "Move Speed" and "Move_Speed" compile to the same name. Rename one of them.' }),
    ]);
  });

  it("does not search the members again for each unwired input", () => {
    const memberReads = (nodes: number) => {
      let reads = 0;
      const members = new Proxy(
        Array.from({ length: 50 }, (_, i) => ({ id: `fn-${i}`, name: `Function ${i}`, kind: "function" as const, classId: "Actor" })),
        { get: (target, key, receiver) => {
          if (typeof key === "string" && /^\d+$/.test(key)) reads += 1;
          return Reflect.get(target, key, receiver) as unknown;
        } },
      );
      const graph: LogicGraph = {
        id: "g",
        kind: "event",
        nodes: Array.from({ length: nodes }, (_, i) => ({
          id: `n${i}`, typeId: "math.add", position: { x: 0, y: 0 }, properties: {},
          pins: [pin("a", "A", "in", FLOAT), pin("b", "B", "in", FLOAT)],
        })),
        edges: [],
      };
      validateGraphs([graph], { assetGuid: "a", classId: "Hero", members });
      return reads;
    };
    expect(memberReads(40)).toBe(memberReads(1));
  });

  it("errors unknown class constraints when a known-class table is provided", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "get",
          typeId: "variables.get",
          position: { x: 0, y: 0 },
          pins: [pin("value", "Target", "out", objectRef("MissingClass"))],
          properties: {
            variableId: "var-1",
            variableName: "Target",
            typeClassId: "MissingClass",
            classId: "Hero",
          },
        },
      ],
      edges: [],
    };
    const diags = validateGraphs([graph], {
      assetGuid: "a",
      classId: "Hero",
      knownClassIds: new Set(["Hero", "Actor", "Object"]),
      members: [
        {
          id: "var-1",
          name: "Target",
          kind: "variable",
          classId: "Hero",
          typeClassId: "MissingClass",
        },
      ],
    });
    expect(diags.some((d) => d.code === "member.unknown_class")).toBe(true);
  });

  it("errors pin.duplicate_connection when two data wires share an input", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "a",
          typeId: "flow.entry",
          position: { x: 0, y: 0 },
          pins: [
            pin("execOut", "then", "out", EXEC),
            pin("out", "value", "out", STRING),
          ],
          properties: {},
        },
        {
          id: "b",
          typeId: "flow.entry",
          position: { x: 0, y: 80 },
          pins: [pin("out", "value", "out", STRING)],
          properties: {},
        },
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING),
          ],
          properties: {},
        },
      ],
      edges: [
        execThen("a", "log"),
        {
          id: "e1",
          sourceNodeId: "a",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
        {
          id: "e2",
          sourceNodeId: "b",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    const duplicate = diags.filter((d) => d.code === "pin.duplicate_connection");
    expect(duplicate).toHaveLength(1);
    expect(duplicate[0]).toMatchObject({
      severity: "error",
      nodeId: "log",
      pinId: "message",
    });
  });

  it("does not flag multiple exec wires into the same exec input", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "a",
          typeId: "flow.entry",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "b",
          typeId: "flow.entry",
          position: { x: 0, y: 80 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
          ],
          properties: {},
        },
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "a",
          sourcePinId: "execOut",
          targetNodeId: "log",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "b",
          sourcePinId: "execOut",
          targetNodeId: "log",
          targetPinId: "execIn",
        },
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(diags.some((d) => d.code === "pin.duplicate_connection")).toBe(false);
    expect(diags.some((d) => d.code === "exec.multiple_wires")).toBe(false);
  });

  it("warns when one exec output drives several wires", () => {
    const logNode = (id: string) => ({
      id,
      typeId: "debug.log",
      position: { x: 200, y: 0 },
      pins: [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)],
      properties: {},
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        { id: "a", typeId: "flow.entry", position: { x: 0, y: 0 }, pins: [pin("execOut", "then", "out", EXEC)], properties: {} },
        logNode("b"),
        logNode("c"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "a", sourcePinId: "execOut", targetNodeId: "b", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "a", sourcePinId: "execOut", targetNodeId: "c", targetPinId: "execIn" },
      ],
    };
    const fanOut = validateGraphs([graph], { assetGuid: "a" }).filter((d) => d.code === "exec.multiple_wires");
    expect(fanOut).toEqual([expect.objectContaining({ severity: "warning", nodeId: "a", pinId: "execOut" })]);
  });

  it("errors when a declared ScriptInterface method is not implemented", () => {
    const diags = validateGraphs([{ id: "g", kind: "event", nodes: [], edges: [] }], {
      assetGuid: "a",
      implementedInterfaces: [
        {
          guid: "iface-1",
          name: "Damageable",
          methods: [{ id: "m-apply", name: "Apply Damage", pins: [] }],
        },
      ],
      members: [],
    });
    expect(diags.some((d) => d.code === "interface.unimplemented")).toBe(true);
  });

  it.each([
    ["on (the default): an error", undefined, "error"],
    ["off: a warning", false as const, "warning"],
  ])("reports an interface function no Class in the lineage implements, Require Implementation %s", (_label, requireImplementation, severity) => {
    const diags = validateGraphs([{ id: "g", kind: "event", nodes: [], edges: [] }], {
      assetGuid: "a",
      classId: "Hero",
      hierarchy: { isSubclassOf: (child, parent) => child === parent || (child === "Hero" && parent === "Base") },
      implementedInterfaces: [{ guid: "iface-1", name: "Damageable", methods: [
        { id: "m-apply", name: "Apply Damage", pins: [], ...(requireImplementation === false ? { requireImplementation } : {}) },
        { id: "m-heal", name: "Heal", pins: [] },
      ] }],
      // Base implements Heal for Hero.
      members: [{ id: "fn-heal", name: "Heal", kind: "function", classId: "Base", implementsInterface: { assetGuid: "iface-1", methodId: "m-heal" } }],
    }).filter((d) => d.code === "interface.unimplemented");
    expect(diags.map((d) => [d.severity, d.message])).toEqual([[severity, severity === "error"
      ? "Hero has no Apply Damage function for Damageable. Add it from Add Function, or turn off Require Implementation on Damageable's Apply Damage"
      : "Hero has no Apply Damage function for Damageable; a Call of it returns its outputs' defaults"]]);
  });

  it("reports an implementation of a function its interface no longer has, and an override of a function its parent no longer has", () => {
    const diags = validateGraphs([{ id: "g", kind: "event", nodes: [], edges: [] }, { id: "fn-old", kind: "function", nodes: [], edges: [] }], {
      assetGuid: "a",
      classId: "Hero",
      implementedInterfaces: [{ guid: "iface-1", name: "Damageable", methods: [] }],
      parentFunctionSignatures: [{ classId: "Base", id: "base-measure", name: "Measure", overridable: false, pins: [] }],
      members: [
        { id: "fn-old", name: "Apply Damage", kind: "function", classId: "Hero", implementsInterface: { assetGuid: "iface-1", methodId: "m-gone" } },
        { id: "fn-measure", name: "Measure", kind: "function", classId: "Hero", overrides: { classId: "Base", memberId: "base-measure" } },
        { id: "fn-describe", name: "Describe", kind: "function", classId: "Hero", overrides: { classId: "Base", memberId: "base-describe" } },
      ],
    }).filter((d) => d.code === "interface.method_missing" || d.code === "member.override_missing");
    expect(diags.map((d) => [d.code, d.graphId, d.message])).toEqual([
      ["interface.method_missing", "fn-old", "Damageable no longer has the function Apply Damage. Make Apply Damage a plain function or delete it"],
      ["member.override_missing", "g", "Base no longer has an overridable function Measure. Make Measure a plain function or delete it"],
      ["member.override_missing", "g", "Base no longer has an overridable function Describe. Make Describe a plain function or delete it"],
    ]);
  });

  it("errors when an interface implementation signature differs", () => {
    const diags = validateGraphs([{ id: "g", kind: "event", nodes: [], edges: [] }], {
      assetGuid: "a",
      implementedInterfaces: [
        {
          guid: "iface-1",
          name: "Damageable",
          methods: [
            {
              id: "m-apply",
              name: "Apply Damage",
              pins: [{ name: "amount", typeId: "float", direction: "in" }],
            },
          ],
        },
      ],
      members: [
        {
          id: "fn-1",
          name: "Apply Damage",
          kind: "function",
          classId: "Hero",
          implementsInterface: {
            assetGuid: "iface-1",
            methodId: "m-apply",
          },
          pins: [{ name: "amount", typeId: "int", direction: "in" }],
        },
      ],
    });
    expect(diags.some((d) => d.code === "interface.signature_mismatch")).toBe(
      true,
    );
  });

  it("errors when two custom event names compile to the same event", () => {
    const customEvent = (id: string, name: string) => ({
      id,
      typeId: "flow.event.custom",
      position: { x: 0, y: 0 },
      pins: [pin("execOut", "then", "out", EXEC)],
      properties: { name },
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [customEvent("a", "Open/Close"), customEvent("b", "Open Close"), customEvent("c", "Reset")],
      edges: [],
    };
    const collisions = validateGraphs([graph], { assetGuid: "a" }).filter(
      (d) => d.code === "event.name_collision",
    );
    expect(collisions).toEqual([expect.objectContaining({ severity: "error", nodeId: "b" })]);
  });

  describe("event.duplicate", () => {
    const entryEvent = (
      id: string,
      typeId: string,
      properties: Record<string, unknown> = {},
    ): GraphNode => ({
      id,
      typeId,
      position: { x: 0, y: 0 },
      pins: [pin("execOut", "then", "out", EXEC)],
      properties,
    });
    const inputEvent = (id: string, asset?: string): GraphNode => ({
      id,
      typeId: "input.actionEvent",
      position: { x: 0, y: 0 },
      pins: [
        pin("started", "Started", "out", EXEC),
        pin("binding", "Input Binding", "in", structRef("engine:InputBinding")),
      ],
      properties: asset ? { "default:binding": { Input: { Name: asset, Asset: asset } } } : {},
    });
    const duplicates = (nodes: GraphNode[], edges: GraphEdge[] = []) =>
      validateGraphs([{ id: "g", kind: "event", nodes, edges }], { assetGuid: "a" }).filter(
        (d) => d.code === "event.duplicate",
      );

    it("errors on the second entry of a lifecycle event, in display-name form", () => {
      expect(
        duplicates([entryEvent("a", "flow.event.tick"), entryEvent("b", "flow.event.tick"), entryEvent("c", "flow.event.beginPlay")]),
      ).toEqual([
        expect.objectContaining({
          severity: "error",
          nodeId: "b",
          relatedNodeId: "a",
          message: "Event Tick appears more than once in this graph. Keep one; use a Sequence to run several things.",
        }),
      ]);
    });

    it("tells component events apart by component, and flags the same one twice", () => {
      expect(
        duplicates([
          entryEvent("a", "flow.event.hit", { componentId: "col-1" }),
          entryEvent("b", "flow.event.hit", { componentId: "col-2" }),
          entryEvent("c", "flow.event.hit", { componentId: "col-1", title: "Event On Hit (Collider)" }),
        ]),
      ).toEqual([
        expect.objectContaining({ nodeId: "c", relatedNodeId: "a", message: expect.stringMatching(/^Event On Hit \(Collider\) appears/) }),
      ]);
    });

    it("tells Animation Events apart by name, and flags the same one twice", () => {
      const notify = (id: string, eventName: string) => entryEvent(id, "anim.event.notify", { eventName, title: `Event ${eventName}` });
      expect(duplicates([notify("step", "Footstep"), notify("hit", "Hit"), notify("step-again", "Footstep")])).toEqual([
        expect.objectContaining({ nodeId: "step-again", relatedNodeId: "step", message: expect.stringMatching(/^Event Footstep appears/) }),
      ]);
    });

    it("tells input events apart by binding, never by the shared tick handler", () => {
      expect(
        duplicates([
          inputEvent("jump", "input-jump"),
          inputEvent("fire", "input-fire"),
          inputEvent("jump-again", "input-jump"),
          entryEvent("tick", "flow.event.tick"),
          inputEvent("unbound-1"),
          inputEvent("unbound-2"),
        ]).map((d) => d.nodeId),
      ).toEqual(["jump-again"]);
    });

    it("skips an input event whose binding is wired, since the binding is unknown", () => {
      const source: GraphNode = {
        id: "binding",
        typeId: "input.getBinding",
        position: { x: 0, y: 0 },
        pins: [pin("out", "Binding", "out", structRef("engine:InputBinding"))],
        properties: {},
      };
      const wire = (id: string, target: string): GraphEdge => ({
        id, sourceNodeId: "binding", sourcePinId: "out", targetNodeId: target, targetPinId: "binding",
      });
      expect(
        duplicates(
          [source, inputEvent("a", "input-jump"), inputEvent("b", "input-jump")],
          [wire("w1", "a"), wire("w2", "b")],
        ),
      ).toEqual([]);
    });

    it("reports two custom events with the same name, and leaves differently spelled ones to event.name_collision", () => {
      const custom = (id: string, name: string) => entryEvent(id, "flow.event.custom", { name });
      const graph: LogicGraph = {
        id: "g",
        kind: "event",
        nodes: [custom("a", "Open Door"), custom("b", "Open Door"), custom("c", "Open/Door")],
        edges: [],
      };
      const diags = validateGraphs([graph], { assetGuid: "a" });
      expect(diags.filter((d) => d.code === "event.duplicate")).toEqual([
        expect.objectContaining({ nodeId: "b", relatedNodeId: "a", message: expect.stringMatching(/^Event Open Door appears/) }),
      ]);
      expect(diags.filter((d) => d.code === "event.name_collision").map((d) => d.nodeId)).toEqual(["c"]);
    });

    it("ignores nodes with an exec input, which run where wired instead of starting a chain", () => {
      const call = (id: string): GraphNode => ({
        id,
        typeId: "flow.event.call",
        position: { x: 0, y: 0 },
        pins: [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)],
        properties: { name: "Ping" },
      });
      expect(duplicates([call("a"), call("b")])).toEqual([]);
    });
  });

  describe("event.in_function", () => {
    const node = (id: string, typeId: string, pins: GraphNode["pins"], properties: Record<string, unknown> = {}): GraphNode => ({
      id,
      typeId,
      position: { x: 0, y: 0 },
      pins,
      properties,
    });
    const execOut = [pin("execOut", "then", "out", EXEC)];
    const graphOf = (kind: "event" | "function", nodes: GraphNode[]) =>
      validateGraphs([{ id: "g", kind, nodes, edges: [] }], { assetGuid: "a" }).filter((d) => d.code === "event.in_function");

    it("errors on every event node in a function graph, custom events included", () => {
      expect(
        graphOf("function", [
          node("entry", "flow.function.input", execOut),
          node("custom", "flow.event.custom", execOut, { name: "Open Door" }),
          node("begin", "flow.event.beginPlay", execOut),
          node("input", "input.actionEvent", [pin("started", "Started", "out", EXEC)], { title: "Event Jump" }),
          node("call", "flow.event.call", [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)], { name: "Open Door" }),
        ]).map((d) => [d.severity, d.nodeId, d.message]),
      ).toEqual([
        ["error", "custom", "Event Open Door is an event, which only the Event Graph holds. Move it to the Event Graph; a function can still call a custom event."],
        ["error", "begin", "Event Begin Play is an event, which only the Event Graph holds. Move it to the Event Graph; a function can still call a custom event."],
        ["error", "input", "Event Jump is an event, which only the Event Graph holds. Move it to the Event Graph; a function can still call a custom event."],
      ]);
    });

    it("accepts the same event nodes in an Event Graph", () => {
      expect(
        graphOf("event", [
          node("custom", "flow.event.custom", execOut, { name: "Open Door" }),
          node("begin", "flow.event.beginPlay", execOut),
        ]),
      ).toEqual([]);
    });
  });

  it("errors when an interface implementation pin is a Map where the method takes an Array", () => {
    const signature = (container: "array" | "map") => [
      { name: "targets", typeId: "object", typeClassId: "Actor", direction: "in" as const, container },
    ];
    const diags = validateGraphs([{ id: "g", kind: "event", nodes: [], edges: [] }], {
      assetGuid: "a",
      implementedInterfaces: [
        { guid: "iface-1", name: "Damageable", methods: [{ id: "m-apply", name: "Apply Damage", pins: signature("array") }] },
      ],
      members: [
        {
          id: "fn-1",
          name: "Apply Damage",
          kind: "function",
          classId: "Hero",
          implementsInterface: { assetGuid: "iface-1", methodId: "m-apply" },
          pins: signature("map"),
        },
      ],
    });
    expect(diags.some((d) => d.code === "interface.signature_mismatch")).toBe(true);
  });

  it("errors missing interface implementation outputs without defaults", () => {
    const graph: LogicGraph = {
      id: "Apply Damage",
      kind: "function",
      nodes: [
        {
          id: "in",
          typeId: "flow.function.input",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "out",
          typeId: "flow.function.output",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("remaining", "remaining", "in", FLOAT),
          ],
          properties: {},
        },
      ],
      edges: [execThen("in", "out")],
    };
    const diags = validateGraphs([graph], {
      assetGuid: "a",
      interfaceImplementation: true,
    });
    const missing = diags.filter((d) => d.code === "pin.missing_input");
    expect(missing.map(({ severity, message }) => [severity, message])).toEqual([[
      "error", '"Remaining" on Output is not connected, so the Interface function has no value to return to its callers. Wire a value into it.',
    ]]);
  });

  it("accepts an authored default on an interface implementation output", () => {
    const graph: LogicGraph = {
      id: "Apply Damage",
      kind: "function",
      nodes: [
        {
          id: "in",
          typeId: "flow.function.input",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "out",
          typeId: "flow.function.output",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("remaining", "remaining", "in", FLOAT),
          ],
          properties: { "default:remaining": 0 },
        },
      ],
      edges: [execThen("in", "out")],
    };
    const diags = validateGraphs([graph], {
      assetGuid: "a",
      interfaceImplementation: true,
    });
    expect(diags.some((d) => d.code === "pin.missing_input")).toBe(false);
  });

  it("errors unbound struct and enum pins and members", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "logStruct",
          typeId: "debug.log",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING),
          ],
          properties: {},
        },
        {
          id: "logEnum",
          typeId: "debug.log",
          position: { x: 200, y: 80 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING),
          ],
          properties: {},
        },
        {
          id: "get",
          typeId: "variables.get",
          position: { x: 0, y: 80 },
          pins: [pin("value", "Stats", "out", structRef(""))],
          properties: {
            variableId: "var-1",
            variableName: "Stats",
            typeId: "struct",
            classId: "Hero",
          },
        },
        {
          id: "make",
          typeId: "enum.make",
          position: { x: 0, y: 160 },
          pins: [pin("out", "out", "out", enumRef(""))],
          properties: {},
        },
      ],
      edges: [
        execThen("entry", "logStruct"),
        execThen("entry", "logEnum", "entry->logEnum"),
        {
          id: "d1",
          sourceNodeId: "get",
          sourcePinId: "value",
          targetNodeId: "logStruct",
          targetPinId: "message",
        },
        {
          id: "d2",
          sourceNodeId: "make",
          sourcePinId: "out",
          targetNodeId: "logEnum",
          targetPinId: "message",
        },
      ],
    };
    const diags = validateGraphs([graph], {
      assetGuid: "a",
      classId: "Hero",
      members: [
        {
          id: "var-1",
          name: "Stats",
          kind: "variable",
          classId: "Hero",
          typeId: "struct",
        },
      ],
    });
    // The declaration names its variable, which the row selects; the nodes that use the type name themselves.
    expect(diags.filter((d) => d.code === "type.unbound_struct" && !d.nodeId).map(({ message, memberId }) => [message, memberId])).toEqual([
      ['"Stats" has no Structure chosen. Choose one in the Inspector.', "var-1"],
    ]);
    expect(diags.filter((d) => d.code === "type.unbound_struct" && d.nodeId === "get").map((d) => d.message)).toEqual([
      '"Stats" has no Structure chosen. Choose one in the Inspector.',
    ]);
    expect(diags.filter((d) => d.code === "type.unbound_enum").map((d) => d.message)).toEqual([
      "No Enum is chosen here. Choose one in the Inspector.",
    ]);
  });

  it("points a node of an Animation Graph's Enum variable to the Variables window, and a node's own Enum to the Inspector", () => {
    const position = { x: 0, y: 0 };
    const log = (id: string) => ({ id, typeId: "debug.log", position, properties: {},
      pins: [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC), pin("message", "message", "in", STRING)] });
    const graph: LogicGraph = {
      id: "event", kind: "event",
      nodes: [
        { id: "hit", typeId: "flow.event.beginPlay", position, pins: [pin("execOut", "then", "out", EXEC)], properties: {} },
        { id: "get", typeId: "variables.get", position, pins: [pin("value", "Stance", "out", enumRef(""))], properties: { variableName: "Stance", typeId: "enum" } },
        { id: "make", typeId: "enum.make", position, pins: [pin("out", "out", "out", enumRef(""))], properties: {} },
        log("logGet"), log("logMake"),
      ],
      edges: [
        execThen("hit", "logGet"), execThen("logGet", "logMake"),
        { id: "d1", sourceNodeId: "get", sourcePinId: "value", targetNodeId: "logGet", targetPinId: "message" },
        { id: "d2", sourceNodeId: "make", sourcePinId: "out", targetNodeId: "logMake", targetPinId: "message" },
      ],
    };
    const messages = (animationGraph: boolean) => validateGraphs([graph], { assetGuid: "a", animationGraph })
      .filter((row) => row.code === "type.unbound_enum").map((row) => row.message);
    const make = "No Enum is chosen here. Choose one in the Inspector.";
    expect(messages(true)).toEqual(['"Stance" has no Enum chosen. Choose one under Enum Type in Variables.', make]);
    expect(messages(false)).toEqual(['"Stance" has no Enum chosen. Choose one in the Inspector.', make]);
  });

  it("reports each parameter without a type, at its pin, and a type the node's setting names once, at the pin that has it", () => {
    const enumPin = (id: string, guid: string) => ({ id, name: id, kind: "data" as const, direction: "out" as const, type: { kind: "enumRef" as const, guid } });
    const node = (id: string, typeId: string, properties: Record<string, unknown>, pins: LogicGraph["nodes"][number]["pins"]) =>
      ({ id, typeId, position: { x: 0, y: 0 }, pins, properties });
    const graph: LogicGraph = {
      id: "event", kind: "event",
      // Only a node that runs is reported, so the Get feeds one.
      edges: [execThen("hit", "log"), { id: "d", sourceNodeId: "get", sourcePinId: "value", targetNodeId: "log", targetPinId: "message" }],
      nodes: [
        node("hit", "flow.event.custom", { name: "Hit" }, [pin("execOut", "then", "out", EXEC), enumPin("team", ""), enumPin("side", "")]),
        node("log", "debug.log", {}, [pin("execIn", "exec", "in", EXEC), pin("message", "message", "in", STRING)]),
        node("get", "variables.get", { variableName: "Team", typeId: "enum" }, [enumPin("value", "")]),
        node("gone", "flow.event.custom", { name: "Gone" }, [enumPin("old", "removed"), enumPin("new", "removed")]),
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "a", classId: "Hero", members: [], knownGuids: new Set(["stats"]) });
    const at = (code: string) => diags.filter((d) => d.code === code).map((d) => [d.nodeId, d.pinId]);
    expect(at("type.unbound_enum")).toEqual([["hit", "team"], ["hit", "side"], ["get", "value"]]);
    expect(at("ref.unknown_guid")).toEqual([["gone", "old"]]);
  });

  it("checks member types once, for the validated class only", () => {
    const graphs: LogicGraph[] = [
      { id: "event", kind: "event", nodes: [], edges: [] },
      { id: "fn-1", kind: "function", nodes: [], edges: [] },
    ];
    const diags = validateGraphs(graphs, {
      assetGuid: "a",
      classId: "Hero",
      members: [
        { id: "speed", name: "Speed", kind: "variable", classId: "Hero", typeId: "vector3" },
        { id: "aim", name: "Aim", kind: "variable", classId: "Villain", typeId: "vector3" },
        { id: "loot", name: "Loot", kind: "variable", classId: "Villain", typeId: "struct" },
      ],
    });
    const memberDiags = diags.filter(
      (d) => d.code === "member.unknown_type" || d.code === "type.unbound_struct",
    );
    expect(memberDiags).toEqual([
      expect.objectContaining({ code: "member.unknown_type", message: expect.stringContaining("Speed") }),
    ]);
  });

  it("errors unknown struct and enum guids when a known-guid table is provided", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "get",
          typeId: "variables.get",
          position: { x: 0, y: 0 },
          pins: [pin("value", "Stats", "out", structRef("missing-struct"))],
          properties: {
            variableId: "var-1",
            variableName: "Stats",
            typeId: "struct",
            typeClassId: "missing-struct",
            classId: "Hero",
          },
        },
      ],
      edges: [],
    };
    const diags = validateGraphs([graph], {
      assetGuid: "a",
      classId: "Hero",
      knownGuids: new Set(["struct-stats", "enum-team"]),
      members: [
        {
          id: "var-1",
          name: "Stats",
          kind: "variable",
          classId: "Hero",
          typeId: "struct",
          typeClassId: "missing-struct",
        },
      ],
    });
    expect(diags.filter((d) => d.code === "ref.unknown_guid").map((d) => [d.memberId, d.message])).toEqual([
      ["var-1", '"Stats" uses a Structure that is no longer in this project. Choose another Structure for it, or delete it.'],
    ]);
    expect(diags.some((d) => d.code === "member.unknown_class")).toBe(false);
  });

  it("flags a type mismatch between different Structure guids", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "a",
          typeId: "variables.get",
          position: { x: 0, y: 80 },
          pins: [pin("value", "Health", "out", structRef("struct-a"))],
          properties: {},
        },
        {
          id: "b",
          typeId: "variables.set",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("value", "Damage", "in", structRef("struct-b")),
          ],
          properties: { implicitSelf: true },
        },
      ],
      edges: [
        execThen("entry", "b"),
        {
          id: "e1",
          sourceNodeId: "a",
          sourcePinId: "value",
          targetNodeId: "b",
          targetPinId: "value",
        },
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(diags.some((d) => d.code === "type.mismatch")).toBe(true);
  });

  it("does not diagnose leftover nodes that the compiler would not emit", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "destroy",
          typeId: "actor.destroy",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("target", "target", "in", objectRef("Actor")),
          ],
          properties: {},
        },
        {
          id: "js",
          typeId: "debug.executeScript",
          position: { x: 200, y: 80 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
          ],
          properties: { body: "this is !!! invalid js {" },
        },
        {
          id: "add",
          typeId: "math.add",
          position: { x: 200, y: 160 },
          pins: [
            pin("a", "a", "in", INT),
            pin("b", "b", "in", INT),
            pin("out", "out", "out", INT),
          ],
          properties: {},
        },
      ],
      edges: [],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(diags.some((d) => d.nodeId === "destroy")).toBe(false);
    expect(diags.some((d) => d.nodeId === "js")).toBe(false);
    expect(diags.some((d) => d.nodeId === "add")).toBe(false);
    expect(diags.some((d) => d.code === "pin.missing_input")).toBe(false);
    expect(diags.some((d) => d.code === "ts.parse")).toBe(false);
  });

  it("still diagnoses the same leftover nodes once they sit on a compiled exec chain", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "destroy",
          typeId: "actor.destroy",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("target", "target", "in", objectRef("Actor")),
          ],
          properties: {},
        },
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "destroy",
          targetPinId: "execIn",
        },
      ],
    };
    const missing = validateGraphs([graph], { assetGuid: "a" }).find(
      (d) => d.code === "pin.missing_input",
    );
    expect(missing?.severity).toBe("warning");
    expect(missing?.nodeId).toBe("destroy");
  });

  it("does not diagnose a wired exec island with no trigger", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "print",
          typeId: "debug.print",
          position: { x: 0, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("value", "value", "in", objectRef("Actor")),
          ],
          properties: {},
        },
        {
          id: "delay",
          typeId: "flow.delay",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("duration", "duration", "in", FLOAT),
          ],
          properties: {},
        },
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "print",
          sourcePinId: "execOut",
          targetNodeId: "delay",
          targetPinId: "execIn",
        },
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(diags.some((d) => d.code === "pin.missing_input")).toBe(false);

    graph.nodes.unshift({
      id: "begin",
      typeId: "flow.event.beginPlay",
      position: { x: -200, y: 0 },
      pins: [pin("execOut", "then", "out", EXEC)],
      properties: {},
    });
    graph.edges.push({
      id: "e0",
      sourceNodeId: "begin",
      sourcePinId: "execOut",
      targetNodeId: "print",
      targetPinId: "execIn",
    });
    const live = validateGraphs([graph], { assetGuid: "a" });
    expect(
      live.some((d) => d.code === "pin.missing_input" && d.nodeId === "print"),
    ).toBe(true);
  });

  it.each([false, true])("allows execution cycles (connected to an entry: %s)", (connected) => {
    const execLog = (id: string): GraphNode => ({
      id, typeId: "debug.log", position: { x: 0, y: 0 }, properties: {},
      pins: [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)],
    });
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [execLog("a"), execLog("b")],
      edges: [
        { id: "ab", sourceNodeId: "a", sourcePinId: "execOut", targetNodeId: "b", targetPinId: "execIn" },
        { id: "ba", sourceNodeId: "b", sourcePinId: "execOut", targetNodeId: "a", targetPinId: "execIn" },
      ],
    };
    if (connected) {
      graph.nodes.unshift({ id: "begin", typeId: "flow.event.beginPlay", position: { x: 0, y: 0 }, properties: {}, pins: [pin("execOut", "then", "out", EXEC)] });
      graph.edges.push({ id: "start", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "a", targetPinId: "execIn" });
    }
    const diagnostics = validateGraphs([graph], { assetGuid: "a" });
    expect(diagnostics.filter((row) => row.severity === "error")).toEqual([]);
    expect(diagnostics.some((row) => row.code === "exec.cycle")).toBe(connected);
  });

  it("warns on a reachable While Loop with a constant True condition", () => {
    const graph: LogicGraph = {
      id: "g", kind: "event", nodes: [flowEntry(), {
        id: "while", typeId: "flow.whileLoop", position: { x: 0, y: 0 },
        properties: { "default:condition": true }, pins: [pin("execIn", "exec", "in", EXEC), pin("condition", "Condition", "in", BOOL), pin("loopBody", "Loop Body", "out", EXEC)],
      }], edges: [execThen("entry", "while")],
    };
    expect(validateGraphs([graph], { assetGuid: "a" })).toContainEqual(expect.objectContaining({ code: "flow.constant_loop", nodeId: "while", severity: "warning" }));
    graph.nodes[1]!.properties["default:condition"] = false;
    expect(validateGraphs([graph], { assetGuid: "a" })).toEqual([]);
  });

  it("warns on a While Loop whose condition is wired from a Make Bool True", () => {
    const makeBool: GraphNode = {
      id: "true", typeId: "literal.makeBool", position: { x: 0, y: 0 },
      properties: { "default:in": true }, pins: [pin("in", "In", "in", BOOL), pin("out", "Out", "out", BOOL)],
    };
    const graph: LogicGraph = {
      id: "g", kind: "event", nodes: [flowEntry(), makeBool, {
        id: "while", typeId: "flow.whileLoop", position: { x: 0, y: 0 },
        properties: { "default:condition": false }, pins: [pin("execIn", "exec", "in", EXEC), pin("condition", "Condition", "in", BOOL), pin("loopBody", "Loop Body", "out", EXEC)],
      }],
      edges: [
        execThen("entry", "while"),
        { id: "cond", sourceNodeId: "true", sourcePinId: "out", targetNodeId: "while", targetPinId: "condition" },
      ],
    };
    const constantLoop = () => validateGraphs([graph], { assetGuid: "a" }).filter((d) => d.code === "flow.constant_loop");
    expect(constantLoop()).toEqual([expect.objectContaining({ nodeId: "while", severity: "warning" })]);
    makeBool.properties["default:in"] = false;
    expect(constantLoop()).toEqual([]);
  });

  it("still diagnoses a Branch false arm reachable from Begin Play", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "branch",
          typeId: "flow.branch",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("true", "true", "out", EXEC),
            pin("false", "false", "out", EXEC),
            pin("condition", "condition", "in", BOOL),
          ],
          properties: {},
        },
        {
          id: "destroy",
          typeId: "actor.destroy",
          position: { x: 400, y: 80 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("target", "target", "in", objectRef("Actor")),
          ],
          properties: {},
        },
      ],
      edges: [
        execThen("begin", "branch"),
        {
          id: "false",
          sourceNodeId: "branch",
          sourcePinId: "false",
          targetNodeId: "destroy",
          targetPinId: "execIn",
        },
      ],
    };
    const missing = validateGraphs([graph], { assetGuid: "a" }).find(
      (d) => d.code === "pin.missing_input" && d.nodeId === "destroy",
    );
    expect(missing?.severity).toBe("warning");
  });

  it("does not treat a compiled pin as missing when it reads an untriggered impure node", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING),
          ],
          properties: {},
        },
        {
          id: "trace",
          typeId: "trace.line",
          position: { x: 0, y: 80 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("hit", "hit", "out", STRING),
            pin("target", "target", "in", objectRef("Actor")),
          ],
          properties: { title: "Line Trace" },
        },
      ],
      edges: [
        execThen("begin", "log"),
        {
          id: "data",
          sourceNodeId: "trace",
          sourcePinId: "hit",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(
      diags.some((d) => d.code === "pin.missing_input" && d.nodeId === "log"),
    ).toBe(false);
    expect(diags.some((d) => d.nodeId === "trace")).toBe(false);
    // The data is intentionally empty (an unwired impure node does not run),
    // but the consumer is told why.
    expect(diags.filter((d) => d.code === "pin.unexecuted_source")).toEqual([
      expect.objectContaining({
        severity: "warning",
        nodeId: "log",
        pinId: "message",
        relatedNodeId: "trace",
        message:
          'Input "Message" reads from Line Trace, which never runs because no event reaches it. Connect it into the execution chain before this node.',
      }),
    ]);

    // Once the impure node sits on an executed path, nothing is reported.
    graph.edges.splice(0, 1, execThen("begin", "trace"), execThen("trace", "log"));
    expect(
      validateGraphs([graph], { assetGuid: "a" }).some((d) => d.code === "pin.unexecuted_source"),
    ).toBe(false);
  });

  it("does not report pin.unexecuted_source for a pure source or a consumer that never runs", () => {
    const impure = (id: string): GraphNode => ({
      id,
      typeId: "debug.log",
      position: { x: 0, y: 0 },
      pins: [
        pin("execIn", "exec", "in", EXEC),
        pin("execOut", "then", "out", EXEC),
        pin("message", "message", "in", STRING),
        pin("text", "text", "out", STRING),
      ],
      properties: { "default:message": "x" },
    });
    const pure: GraphNode = {
      id: "pure",
      typeId: "string.make",
      position: { x: 0, y: 0 },
      pins: [pin("out", "out", "out", STRING)],
      properties: {},
    };
    const wire = (id: string, source: string, sourcePin: string, target: string): GraphEdge => ({
      id, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: "message",
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [flowEntry(), impure("run"), pure, impure("island-source"), impure("island-consumer")],
      edges: [
        execThen("entry", "run"),
        wire("a", "pure", "out", "run"),
        wire("b", "island-source", "text", "island-consumer"),
      ],
    };
    expect(
      validateGraphs([graph], { assetGuid: "a" }).some((d) => d.code === "pin.unexecuted_source"),
    ).toBe(false);
  });

  describe("pin.unexecuted_source across events", () => {
    const event = (id: string, typeId: string): GraphNode => ({
      id,
      typeId,
      position: { x: 0, y: 0 },
      pins: [pin("execOut", "then", "out", EXEC), pin("deltaSeconds", "deltaSeconds", "out", FLOAT)],
      properties: {},
    });
    const validatedGet = (properties: Record<string, unknown> = {}): GraphNode => ({
      id: "get",
      typeId: "variables.getValidated",
      position: { x: 0, y: 0 },
      pins: [
        pin("execIn", "exec", "in", EXEC),
        pin("isValid", "Is Valid", "out", EXEC),
        pin("notValid", "Not Valid", "out", EXEC),
        pin("value", "Target", "out", objectRef("Actor")),
      ],
      properties: { title: "Validated Get", ...properties },
    });
    const reader = (id: string): GraphNode => ({
      id,
      typeId: "debug.print",
      position: { x: 0, y: 0 },
      pins: [
        pin("execIn", "exec", "in", EXEC),
        pin("execOut", "then", "out", EXEC),
        pin("value", "value", "in", objectRef("Actor")),
      ],
      properties: {},
    });
    const exec = (source: string, sourcePin: string, target: string): GraphEdge => ({
      id: `${source}.${sourcePin}->${target}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: "execIn",
    });
    const data = (source: string, sourcePin: string, target: string, targetPin = "value"): GraphEdge => ({
      id: `${source}.${sourcePin}->${target}.${targetPin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin,
    });
    const warnings = (graph: LogicGraph, registry?: NodeRegistry) =>
      validateGraphs([graph], { assetGuid: "a" }, { registry }).filter((d) => d.code === "pin.unexecuted_source");
    const twoEvents = (): LogicGraph => ({
      id: "g",
      kind: "event",
      nodes: [event("begin", "flow.event.beginPlay"), event("tick", "flow.event.tick"), validatedGet(), reader("print")],
      edges: [exec("begin", "execOut", "get"), exec("tick", "execOut", "print"), data("get", "value", "print")],
    });

    it("warns when the reader runs from an event that does not run the source", () => {
      expect(warnings(twoEvents())).toEqual([
        expect.objectContaining({
          severity: "warning",
          nodeId: "print",
          pinId: "value",
          relatedNodeId: "get",
          message:
            'Input "Value" reads from Validated Get, which runs from Event Begin Play but not from Event Tick, where this node runs. A node\'s outputs are only set in the event that runs it; store the value in a variable to use it in another event.',
        }),
      ]);
    });

    it("warns on a pure node between the source and a reader in another event", () => {
      const graph = twoEvents();
      graph.nodes.push({
        id: "isValid",
        typeId: "object.isValid",
        position: { x: 0, y: 0 },
        pins: [pin("object", "object", "in", objectRef("Actor")), pin("out", "out", "out", BOOL)],
        properties: {},
      });
      graph.nodes[3]!.pins[2] = pin("value", "value", "in", BOOL);
      graph.edges.splice(2, 1, data("get", "value", "isValid", "object"), data("isValid", "out", "print"));
      expect(warnings(graph)).toEqual([
        expect.objectContaining({ nodeId: "isValid", pinId: "object", relatedNodeId: "get" }),
      ]);
    });

    it("does not warn when every event that runs the reader runs the source", () => {
      // Same event.
      const same = twoEvents();
      same.edges = [exec("begin", "execOut", "get"), exec("get", "isValid", "print"), data("get", "value", "print")];
      expect(warnings(same)).toEqual([]);

      // The reader runs from both events, and so does the source before it.
      const both = twoEvents();
      both.edges = [
        exec("begin", "execOut", "get"),
        exec("tick", "execOut", "get"),
        exec("get", "isValid", "print"),
        data("get", "value", "print"),
      ];
      expect(warnings(both)).toEqual([]);
    });

    it("does not warn for an event parameter, a disabled source or a reader that never runs", () => {
      // An event's parameters are evaluated where they are read, not stored by the event's run.
      const parameter = twoEvents();
      parameter.nodes[3]!.pins[2] = pin("value", "value", "in", FLOAT);
      parameter.edges = [exec("begin", "execOut", "print"), data("tick", "deltaSeconds", "print")];
      const registry = stubRegistry([{ typeId: "flow.event.tick", pure: true }, { typeId: "flow.event.beginPlay", pure: true }]);
      expect(warnings(parameter, registry)).toEqual([]);

      // A disabled source passes its input through by design.
      const disabled = twoEvents();
      disabled.nodes[2] = validatedGet({ enabledState: "disabled" });
      expect(warnings(disabled)).toEqual([]);

      // A reader no event reaches never runs.
      const island = twoEvents();
      island.edges = [exec("begin", "execOut", "get"), data("get", "value", "print")];
      expect(warnings(island)).toEqual([]);
    });
  });

  it("still reports a direction error when a leftover node wires into a compiled pin", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING),
          ],
          properties: {},
        },
        {
          id: "print",
          typeId: "debug.print",
          position: { x: 0, y: 80 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("value", "value", "in", STRING),
          ],
          properties: {},
        },
      ],
      edges: [
        execThen("entry", "log"),
        {
          id: "backwards",
          sourceNodeId: "print",
          sourcePinId: "value",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const dir = validateGraphs([graph], { assetGuid: "a" }).find(
      (d) => d.code === "pin.direction",
    );
    expect(dir).toBeDefined();
    expect(dir?.relatedNodeId).toBe("log");
  });

  it("does not report a pure cycle that never intersects the compiled set", () => {
    const addPins = (id: string, x: number): GraphNode => ({
      id,
      typeId: "math.add",
      position: { x, y: 80 },
      pins: [
        pin("a", "a", "in", INT),
        pin("out", "out", "out", INT),
      ],
      properties: {},
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING),
          ],
          properties: {},
        },
        {
          id: "trace",
          typeId: "trace.line",
          position: { x: 0, y: 80 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("hit", "hit", "out", STRING),
            pin("target", "target", "in", INT),
          ],
          properties: {},
        },
        addPins("addA", 200),
        addPins("addB", 400),
      ],
      edges: [
        execThen("begin", "log"),
        {
          id: "data",
          sourceNodeId: "trace",
          sourcePinId: "hit",
          targetNodeId: "log",
          targetPinId: "message",
        },
        {
          id: "intoTrace",
          sourceNodeId: "addA",
          sourcePinId: "out",
          targetNodeId: "trace",
          targetPinId: "target",
        },
        {
          id: "ab",
          sourceNodeId: "addA",
          sourcePinId: "out",
          targetNodeId: "addB",
          targetPinId: "a",
        },
        {
          id: "ba",
          sourceNodeId: "addB",
          sourcePinId: "out",
          targetNodeId: "addA",
          targetPinId: "a",
        },
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(diags.some((d) => d.code === "pure.cycle")).toBe(false);
  });

  it("still reports a pure cycle among pures a compiled node reads", () => {
    const addPins = (id: string, x: number): GraphNode => ({
      id,
      typeId: "math.add",
      position: { x, y: 80 },
      pins: [
        pin("a", "a", "in", INT),
        pin("out", "out", "out", INT),
      ],
      properties: {},
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING),
          ],
          properties: {},
        },
        addPins("addA", 0),
        addPins("addB", 80),
      ],
      edges: [
        execThen("entry", "log"),
        {
          id: "toLog",
          sourceNodeId: "addA",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
        {
          id: "ab",
          sourceNodeId: "addA",
          sourcePinId: "out",
          targetNodeId: "addB",
          targetPinId: "a",
        },
        {
          id: "ba",
          sourceNodeId: "addB",
          sourcePinId: "out",
          targetNodeId: "addA",
          targetPinId: "a",
        },
      ],
    };
    expect(
      validateGraphs([graph], { assetGuid: "a" }, {
        registry: stubRegistry([{ typeId: "math.add", pure: true }]),
      }).some(
        (d) => d.code === "pure.cycle",
      ),
    ).toBe(true);
  });

  it("reports pin.direction for a wire stored from an input to an output", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING),
          ],
          properties: {},
        },
        {
          id: "get",
          typeId: "variables.get",
          position: { x: 0, y: 80 },
          pins: [pin("value", "value", "out", STRING)],
          properties: {},
        },
      ],
      edges: [
        execThen("entry", "log"),
        {
          id: "reversed",
          sourceNodeId: "log",
          sourcePinId: "message",
          targetNodeId: "get",
          targetPinId: "value",
        },
      ],
    };
    expect(
      validateGraphs([graph], { assetGuid: "a" }).find(
        (d) => d.code === "pin.direction",
      )?.nodeId,
    ).toBe("log");
  });

  it("does not report a pure cycle through a wire stored from an input to an output", () => {
    const addPins = (id: string, x: number): GraphNode => ({
      id,
      typeId: "math.add",
      position: { x, y: 80 },
      pins: [
        pin("a", "a", "in", INT),
        pin("out", "out", "out", INT),
      ],
      properties: {},
    });
    const registry = stubRegistry([{ typeId: "math.add", pure: true }]);
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        {
          id: "log",
          typeId: "debug.log",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("message", "message", "in", STRING),
          ],
          properties: {},
        },
        addPins("addA", 0),
        addPins("addB", 100),
      ],
      edges: [
        execThen("entry", "log"),
        {
          id: "read",
          sourceNodeId: "addB",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
        {
          id: "forward",
          sourceNodeId: "addA",
          sourcePinId: "out",
          targetNodeId: "addB",
          targetPinId: "a",
        },
        {
          id: "reverse",
          sourceNodeId: "addB",
          sourcePinId: "a",
          targetNodeId: "addA",
          targetPinId: "out",
        },
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" }, { registry });
    expect(diags.some((d) => d.code === "pure.cycle")).toBe(false);
    expect(diags.some((d) => d.code === "pin.direction")).toBe(true);
  });

  it("does not report a pure cycle when impure data outputs feed back through a pure", () => {
    const registry = stubRegistry([
      { typeId: "physics.lineTrace" },
      { typeId: "math.add", pure: true },
    ]);
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "trace",
          typeId: "physics.lineTrace",
          position: { x: 200, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("end", "end", "in", INT),
            pin("hit", "hit", "out", INT),
          ],
          properties: {},
        },
        {
          id: "add",
          typeId: "math.add",
          position: { x: 200, y: 80 },
          pins: [
            pin("a", "a", "in", INT),
            pin("out", "out", "out", INT),
          ],
          properties: {},
        },
      ],
      edges: [
        execThen("begin", "trace"),
        {
          id: "hitToAdd",
          sourceNodeId: "trace",
          sourcePinId: "hit",
          targetNodeId: "add",
          targetPinId: "a",
        },
        {
          id: "addToEnd",
          sourceNodeId: "add",
          sourcePinId: "out",
          targetNodeId: "trace",
          targetPinId: "end",
        },
      ],
    };
    expect(
      validateGraphs([graph], { assetGuid: "a" }, { registry }).some(
        (d) => d.code === "pure.cycle",
      ),
    ).toBe(false);
  });
});

describe("function exec pins", () => {
  const EXEC_IN = { name: "exec", typeId: "exec", direction: "in" as const };
  const EXEC_OUT = { name: "then", typeId: "exec", direction: "out" as const };
  const VALUE = { name: "Value", typeId: "float", direction: "out" as const };
  const endpoint = (id: string, typeId: string): GraphNode => ({ id, typeId, position: { x: 0, y: 0 }, pins: [], properties: {} });
  const diagnose = (pins: Array<typeof EXEC_IN | typeof EXEC_OUT | typeof VALUE>, pure: boolean) =>
    validateGraphs(
      [
        { id: "event", kind: "event", nodes: [], edges: [] },
        { id: "fn-1", kind: "function", nodes: [endpoint("in", "flow.function.input"), endpoint("out", "flow.function.output")], edges: [] },
      ],
      {
        assetGuid: "a",
        classId: "Hero",
        members: [{ id: "fn-1", name: "Measure", kind: "function", classId: "Hero", pins, ...(pure ? { pure: true } : {}) }],
      },
    )
      .filter((d) => d.code.startsWith("function."))
      .map((d) => [d.code, d.graphId, d.nodeId]);

  it.each([
    ["a function with both", [EXEC_IN, EXEC_OUT, VALUE], false, []],
    ["a function without exec pins", [VALUE], false, [["function.missing_exec_pins", "fn-1", "in"]]],
    ["a function without an exec output", [EXEC_IN, VALUE], false, [["function.missing_exec_pins", "fn-1", "out"]]],
    ["a Pure function with both", [EXEC_IN, EXEC_OUT, VALUE], true, []],
    ["a Pure function without exec pins", [VALUE], true, []],
    ["a Pure function with only an exec input", [EXEC_IN, VALUE], true, [["function.pure_exec_pins", "fn-1", "out"]]],
    ["a Pure function with only an exec output", [EXEC_OUT, VALUE], true, [["function.pure_exec_pins", "fn-1", "in"]]],
  ])("reports %s as expected", (_label, pins, pure, expected) => {
    expect(diagnose(pins, pure)).toEqual(expected);
  });

  it("requires an override to be Pure exactly when the function it overrides is", () => {
    const pins = [EXEC_IN, EXEC_OUT, VALUE];
    const overrideOf = (pure: boolean) =>
      validateGraphs([{ id: "event", kind: "event", nodes: [], edges: [] }], {
        assetGuid: "a",
        classId: "Hero",
        parentFunctionSignatures: [{ classId: "Base", id: "base-measure", name: "Measure", overridable: true, pins, pure: true }],
        members: [{
          id: "fn-1", name: "Measure", kind: "function", classId: "Hero", pins,
          overrides: { classId: "Base", memberId: "base-measure" }, ...(pure ? { pure: true } : {}),
        }],
      }).filter((d) => d.code === "member.override_signature").length;
    expect(overrideOf(true)).toBe(0);
    expect(overrideOf(false)).toBe(1);
  });
});

describe("wire diagnostics name nodes, pins and types as the editor shows them", () => {
  const registry = new NodeRegistry();
  registry.register({ id: "test.source", title: "Make Vector2", category: "test", pure: true, pins: () => [], codegen: () => {} });
  registry.register({ id: "test.target", title: "Set Actor Location", category: "test", pins: () => [], codegen: () => {} });
  /** Event → Set Actor Location, with Make Vector2's `source` wired into its `target`. */
  function wire(source: GraphPin, target: GraphPin, extraEdges: GraphEdge[] = []): LogicGraph {
    return {
      id: "g",
      kind: "event",
      nodes: [
        flowEntry(),
        { id: "src", typeId: "test.source", position: { x: 0, y: 0 }, pins: [source], properties: {} },
        { id: "dst", typeId: "test.target", position: { x: 0, y: 0 }, pins: [pin("execIn", "exec", "in", EXEC), target], properties: {} },
      ],
      edges: [
        execThen("entry", "dst"),
        { id: "w", sourceNodeId: "src", sourcePinId: source.id, targetNodeId: "dst", targetPinId: target.id },
        ...extraEdges,
      ],
    };
  }

  it.each([
    [
      "a vector into a wider vector",
      pin("out", "Out", "out", VEC2),
      pin("location", "Location", "in", VEC3),
      "type.mismatch",
      "\"Out\" of Make Vector2 is a Vector2, which does not connect to \"Location\" (Vector3) on Set Actor Location.",
    ],
    [
      "a Sprite into a Texture input",
      pin("out", "Out", "out", assetRef("Sprite")),
      pin("location", "Location", "in", assetRef("Texture")),
      "type.mismatch",
      "\"Out\" of Make Vector2 is a Sprite, which does not connect to \"Location\" (Texture) on Set Actor Location.",
    ],
    [
      "an exec output into a data input",
      pin("then", "then", "out", EXEC),
      pin("location", "location", "in", VEC3, "data"),
      "type.mismatch",
      "\"Then\" of Make Vector2 is an execution pin and \"Location\" on Set Actor Location is a data pin; connect execution pins to execution pins and data pins to data pins.",
    ],
  ])("reports %s", (_label, source, target, code, message) => {
    const diags = validateGraphs([wire(source, target)], { assetGuid: "a" }, { registry });
    expect(diags.filter((entry) => entry.code === code).map((entry) => [entry.message, entry.nodeId, entry.pinId, entry.relatedNodeId]))
      .toEqual([[message, "dst", "location", "src"]]);
  });

  it("names a wire to a vanished pin by the nodes it joins, and a data loop by its node's title", () => {
    const graph = wire(pin("out", "Out", "out", VEC3), pin("location", "Location", "in", VEC3));
    graph.edges.push({ id: "gone", sourceNodeId: "src", sourcePinId: "removed", targetNodeId: "dst", targetPinId: "location" });
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry })
      .filter((entry) => entry.code === "ref.missing_pin").map((entry) => entry.message))
      .toEqual(["A wire between Make Vector2 and Set Actor Location leads to a pin that no longer exists. Delete the wire."]);
    const pure = new NodeRegistry();
    pure.register({ id: "test.add", title: "Add", category: "test", pure: true, pins: () => [], codegen: () => {} });
    const add = (id: string): GraphNode => ({ id, typeId: "test.add", position: { x: 0, y: 0 }, pins: [pin("a", "A", "in", FLOAT), pin("out", "Out", "out", FLOAT)], properties: {} });
    const sink: GraphNode = { id: "sink", typeId: "test.sink", position: { x: 0, y: 0 }, properties: {},
      pins: [pin("execIn", "exec", "in", EXEC), pin("value", "Value", "in", FLOAT)] };
    const loop: LogicGraph = { id: "g", kind: "event", nodes: [flowEntry(), sink, add("one"), add("two")], edges: [
      execThen("entry", "sink"),
      { id: "0", sourceNodeId: "one", sourcePinId: "out", targetNodeId: "sink", targetPinId: "value" },
      { id: "1", sourceNodeId: "one", sourcePinId: "out", targetNodeId: "two", targetPinId: "a" },
      { id: "2", sourceNodeId: "two", sourcePinId: "out", targetNodeId: "one", targetPinId: "a" },
    ] };
    expect(validateGraphs([loop], { assetGuid: "a" }, { registry: pure })
      .filter((entry) => entry.code === "pure.cycle").map((entry) => entry.message))
      .toEqual(["Add is part of a loop of data wires, so its value depends on itself. Break the loop."]);
  });

  it("reports a saved wire loading dropped for naming a missing pin, by severity", () => {
    const full = new NodeRegistry();
    for (const [id, title] of [["flow.entry", "Event Begin Play"], ["test.source", "Make Vector2"], ["test.target", "Set Actor Location"]] as const) {
      full.register({ id, title, category: "test", pins: () => [], codegen: () => {} });
    }
    const report = (graph: LogicGraph) => validateGraphs([graph], { assetGuid: "a" }, { registry: full })
      .filter((entry) => entry.code === "ref.missing_pin")
      .map((entry) => [entry.severity, entry.message, entry.nodeId, entry.pinId, entry.relatedNodeId]);
    // An execution wire to a pin the node lacks: the node never runs from it.
    const exec = wire(pin("out", "Out", "out", VEC3), pin("location", "Location", "in", VEC3));
    exec.edges = exec.edges.filter((edge) => edge.targetNodeId !== "dst" || edge.targetPinId !== "execIn");
    exec.droppedEdges = [{ id: "x", sourceNodeId: "entry", sourcePinId: "execOut", targetNodeId: "dst", targetPinId: "exec" }];
    expect(report(exec)).toEqual([["error",
      "The execution wire from Event Begin Play to Set Actor Location names pin \"exec\", which Set Actor Location does not have, so Set Actor Location never runs from it. Choose Refresh Node on either node to remove the wire, then connect the pins you want.",
      "dst", undefined, "entry"]]);
    // A data wire from a pin the source lacks into an optional input: it reads its default.
    const data = wire(pin("out", "Out", "out", VEC3), pin("location", "Location", "in", VEC3, "data", true));
    data.droppedEdges = [{ id: "d", sourceNodeId: "src", sourcePinId: "removed", targetNodeId: "dst", targetPinId: "location" }];
    expect(report(data)).toEqual([["warning",
      "The wire from Make Vector2 to Set Actor Location input \"Location\" names pin \"removed\", which Make Vector2 does not have, so Set Actor Location reads its default there. Choose Refresh Node on either node to remove the wire, then connect the pins you want.",
      "dst", "location", "src"]]);
    // Into a required input it is an error.
    const required = wire(pin("out", "Out", "out", VEC3), { ...pin("location", "Location", "in", VEC3), mustBeSet: true });
    required.droppedEdges = data.droppedEdges;
    expect(report(required).map(([severity]) => severity)).toEqual(["error"]);
  });

  it("says whose member a dropped wire's pin was, not the member's id", () => {
    const full = new NodeRegistry();
    for (const [id, title] of [["flow.entry", "Event Begin Play"], ["enum.switch", "Switch on Enum"], ["test.target", "Set Actor Location"], ["struct.make", "Make Struct"]] as const) {
      full.register({ id, title, category: "test", pins: () => [], codegen: () => {} });
    }
    const typed = (id: string, typeId: string, title: string): GraphNode =>
      ({ id, typeId, position: { x: 0, y: 0 }, properties: { title }, pins: [pin("execIn", "Exec", "in", EXEC), pin("out", "Out", "out", VEC3)] });
    const graph = wire(pin("out", "Out", "out", VEC3), pin("location", "Location", "in", VEC3, "data", true));
    graph.nodes.push(typed("switch", "enum.switch", "Switch on Forge State"), typed("make", "struct.make", "Make Stats"));
    graph.edges = [execThen("entry", "dst"), { id: "made", sourceNodeId: "make", sourcePinId: "out", targetNodeId: "dst", targetPinId: "location" }];
    graph.droppedEdges = [
      { id: "case", sourceNodeId: "switch", sourcePinId: "case:0bfbb1fe", targetNodeId: "dst", targetPinId: "execIn" },
      { id: "field", sourceNodeId: "entry", sourcePinId: "value", targetNodeId: "make", targetPinId: "0c1d" },
    ];
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry: full }).filter((entry) => entry.code === "ref.missing_pin").map((entry) => entry.message)).toEqual([
      "The execution wire from Switch on Forge State to Set Actor Location is of a case Switch on Forge State no longer has, so Set Actor Location never runs from it. Choose Refresh Node on either node to remove the wire, then connect the pins you want.",
      "The wire from Event Begin Play to Make Stats is of a field Make Stats no longer has, so Make Stats reads its default there. Choose Refresh Node on either node to remove the wire, then connect the pins you want.",
    ]);
  });

  it("reports a node of a type nothing registers, unless it is disabled", () => {
    const graph = wire(pin("out", "Out", "out", VEC3), pin("location", "Location", "in", VEC3));
    const ghost = (id: string, properties: Record<string, unknown>): GraphNode =>
      ({ id, typeId: "transform.getActorLocation", position: { x: 0, y: 0 }, pins: [], properties });
    graph.nodes.push(ghost("ghost", { title: "Get Actor Location" }), ghost("parked", { enabledState: "disabled" }));
    const registered = new NodeRegistry();
    for (const id of ["flow.entry", "test.source", "test.target"]) registered.register({ id, title: id, category: "test", pins: () => [], codegen: () => {} });
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry: registered })
      .filter((entry) => entry.code === "node.unknown_type").map((entry) => [entry.severity, entry.message, entry.nodeId]))
      .toEqual([["error", "Get Actor Location is of a node type Haptic does not have (\"transform.getActorLocation\"), so it does nothing. Delete the node, or replace it with an existing node.", "ghost"]]);
  });

  it("names the input of a second wire by its display name", () => {
    const graph = wire(pin("out", "Out", "out", VEC3), pin("location", "newLocation", "in", VEC3), [
      { id: "w2", sourceNodeId: "src", sourcePinId: "out", targetNodeId: "dst", targetPinId: "location" },
    ]);
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry })
      .filter((entry) => entry.code === "pin.duplicate_connection").map((entry) => entry.message))
      .toEqual(["\"New Location\" on Set Actor Location already has a wire; an input takes one. Remove one of the wires."]);
  });
});

describe("input events with no Input chosen", () => {
  const registry = new NodeRegistry();
  registry.register({ id: "input.actionEvent", title: "Event Input Action", category: "input", pins: () => [], codegen: () => {} });
  registry.register({ id: "input.axisEvent", title: "Event Input Axis", category: "input", pins: () => [], codegen: () => {} });
  const event = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode => ({
    id, typeId, position: { x: 0, y: 0 }, properties,
    pins: [pin("started", "Started", "out", EXEC), pin("binding", "Input Binding", "in", structRef("engine:InputBinding"))],
  });
  const source: GraphNode = { id: "src", typeId: "test.binding", position: { x: 0, y: 0 }, properties: {},
    pins: [pin("out", "Out", "out", structRef("engine:InputBinding"))] };

  it("warns for each event that has no Input Action or Axis and no wired Input Binding", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        event("action", "input.actionEvent"),
        event("axis", "input.axisEvent", { "default:binding": { Input: { Asset: "" } } }),
        event("chosen", "input.actionEvent", { "default:binding": { Input: { Asset: "assets/jump.hasset" } } }),
        event("wired", "input.actionEvent"),
        source,
      ],
      edges: [{ id: "b", sourceNodeId: "src", sourcePinId: "out", targetNodeId: "wired", targetPinId: "binding" }],
    };
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry })
      .filter((entry) => entry.code === "event.missing_input")
      .map((entry) => [entry.severity, entry.nodeId, entry.pinId, entry.message]))
      .toEqual([
        ["warning", "action", "binding", "Event Input Action has no Input Action chosen, so it never runs. Choose one in the Input Binding."],
        ["warning", "axis", "binding", "Event Input Axis has no Input Axis chosen, so it never runs. Choose one in the Input Binding."],
      ]);
  });

  it("warns for each input polling node that has no Input Action or Axis and no wired Input", () => {
    registry.register({ id: "input.isActionHeld", title: "Is Input Action Held", category: "input", pure: true, pins: () => [], codegen: () => undefined });
    registry.register({ id: "input.getAxisValue", title: "Get Input Axis Value", category: "input", pure: true, pins: () => [], codegen: () => undefined });
    const poll = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode => ({
      id, typeId, position: { x: 0, y: 0 }, properties,
      pins: [pin("input", "Input", "in", structRef("engine:InputType")), pin("out", "Out", "out", BOOL)],
    });
    const inputSource: GraphNode = { id: "src", typeId: "test.input", position: { x: 0, y: 0 }, properties: {},
      pins: [pin("out", "Out", "out", structRef("engine:InputType"))] };
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        poll("held", "input.isActionHeld"),
        poll("axis", "input.getAxisValue", { "default:input": { Name: "", Asset: "" } }),
        poll("chosen", "input.isActionHeld", { "default:input": { Name: "Jump", Asset: "jump" } }),
        poll("wired", "input.getAxisValue"),
        inputSource,
      ],
      edges: [{ id: "i", sourceNodeId: "src", sourcePinId: "out", targetNodeId: "wired", targetPinId: "input" }],
    };
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry })
      .filter((entry) => entry.code === "input.missing_input")
      .map((entry) => [entry.severity, entry.nodeId, entry.pinId, entry.message]))
      .toEqual([
        ["warning", "held", "input", "Is Input Action Held has no Input Action chosen, so it always reads false. Choose one on its Input Action pin."],
        ["warning", "axis", "input", "Get Input Axis Value has no Input Axis chosen, so it always reads 0. Choose one on its Input Axis pin."],
      ]);
  });
});

describe("rules on types, names and ids of a Class", () => {
  const EXEC_ROWS = [
    { id: "i", name: "exec", typeId: "exec", direction: "in" as const },
    { id: "o", name: "then", typeId: "exec", direction: "out" as const },
  ];
  const fn = (id: string, name: string, extra: Partial<ClassMemberSymbol> = {}): ClassMemberSymbol =>
    ({ id, kind: "function", name, classId: "Hero", pins: EXEC_ROWS, ...extra });
  const variable = (extra: Partial<ClassMemberSymbol>): ClassMemberSymbol => ({ id: "v", kind: "variable", name: "Items", classId: "Hero", ...extra });
  const base: Record<string, string> = { Hero: "Unit", Unit: "Actor", Rock: "Actor", Actor: "Object" };
  const hierarchy = {
    isSubclassOf: (child: string, parent: string) => {
      for (let current: string | undefined = child; current; current = base[current]) if (current === parent) return true;
      return false;
    },
  };
  const graph = (id: string, nodes: GraphNode[] = [], edges: GraphEdge[] = []): LogicGraph => ({ id, kind: id === "g" ? "event" : "function", nodes, edges });
  const codes = (members: ClassMemberSymbol[], graphs: LogicGraph[] = [graph("g")]) => validateGraphs(graphs, {
    assetGuid: "a", classId: "Hero", hierarchy, members, knownGuids: new Set(["known"]), knownClassIds: new Set(["Hero", "Actor", "Object"]),
  }).map((d) => d.code);

  it("reports two functions that compile to one name", () => {
    expect(codes([fn("1", "Do Thing"), fn("2", "Do_Thing")])).toEqual(["function.name_collision"]);
    expect(codes([fn("1", "Do Thing"), fn("2", "Do Other")])).toEqual([]);
  });

  it("reports a member that shares its id with one of its Class or a parent", () => {
    expect(codes([fn("1", "Jump"), fn("1", "Run")])).toEqual(["member.duplicate_id"]);
    expect(codes([fn("1", "Jump"), fn("1", "Run", { classId: "Unit" })])).toEqual(["member.duplicate_id"]);
    expect(codes([fn("1", "Jump"), fn("1", "Run", { classId: "Rock" })])).toEqual([]);
  });

  const entry = (): GraphNode => ({ id: "in", typeId: "flow.function.input", position: { x: 0, y: 0 }, pins: [pin("exec", "then", "out", EXEC)], properties: {} });
  const step = (typeId: string, properties: Record<string, unknown>, ...pins: GraphPin[]): GraphNode =>
    ({ id: "step", typeId, position: { x: 200, y: 0 }, pins: [pin("exec", "exec", "in", EXEC), ...pins], properties });
  const running = (id: string, node: GraphNode) => graph(id, [entry(), node],
    [{ id: "w", sourceNodeId: "in", sourcePinId: "exec", targetNodeId: "step", targetPinId: "exec" }]);

  it("reports a wire that leads to a node that is gone", () => {
    const wired = running("g", step("flow.function.output", {}));
    expect(codes([], [wired])).toEqual([]);
    const cut = { ...wired, edges: [...wired.edges, { id: "cut", sourceNodeId: "gone", sourcePinId: "then", targetNodeId: "step", targetPinId: "exec" }] };
    expect(codes([], [cut])).toEqual(["ref.missing_node"]);
  });

  it("reports a parent call outside an override of its function", () => {
    const parentCall = running("f", step("functions.callParent", { functionName: "Jump", memberId: "p" }));
    expect(codes([fn("f", "Jump")], [graph("g"), parentCall])).toEqual(["function.call_parent_invalid"]);
    expect(codes([fn("f", "Jump", { overrides: { classId: "Unit", memberId: "p" } })], [graph("g"), parentCall])).toEqual([]);
  });

  it("reports a Set of a variable the Class no longer has, also when it has no member left", () => {
    const set = running("g", step("variables.set", { variableName: "Items", variableId: "v", implicitSelf: true, classId: "Hero" }));
    expect(codes([], [set])).toEqual(["member.missing_variable"]);
    expect(codes([variable({ typeId: "float" })], [set])).toEqual([]);
  });

  it.each(["single", "array", "map"] as const)("reports a missing Structure or Class that a pin holds (%s)", (container) => {
    const wrap = (type: GraphPin["type"]): GraphPin["type"] =>
      container === "single" ? type : container === "array" ? arrayOf(type) : { kind: "map", key: STRING, value: type };
    const withPin = (type: GraphPin["type"]) => codes([], [running("g", step("flow.function.output", {}, pin("x", "X", "in", wrap(type), "data", true)))]);
    expect(withPin(structRef("gone"))).toEqual(["ref.unknown_guid"]);
    expect(withPin(structRef("known"))).toEqual([]);
    expect(withPin(objectRef("Gone"))).toEqual(["member.unknown_class"]);
    expect(withPin(objectRef("Actor"))).toEqual([]);
  });

  it("reports the missing Enum, or none chosen, and the missing Class of a Map variable's keys", () => {
    const map = (extra: Partial<ClassMemberSymbol>) => codes([variable({ typeId: "int", container: "map", ...extra })]);
    expect(map({ keyTypeId: "enum", keyTypeClassId: "gone" })).toEqual(["ref.unknown_guid"]);
    expect(map({ keyTypeId: "enum" })).toEqual(["type.unbound_enum"]);
    expect(map({ keyTypeId: "enum", keyTypeClassId: "known" })).toEqual([]);
    expect(map({ keyTypeId: "object", keyTypeClassId: "Gone" })).toEqual(["member.unknown_class"]);
    expect(map({ keyTypeId: "object", keyTypeClassId: "Actor" })).toEqual([]);
  });
});

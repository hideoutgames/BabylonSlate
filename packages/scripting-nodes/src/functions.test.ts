import { describe, expect, it } from "vitest";
import {
  BOOL,
  EXEC,
  FLOAT,
  INT,
  STRING,
  compileGraph,
  enumRef,
  objectRef,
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

describe("functions.call", () => {
  it("passes point arrays intact to native Painter functions", () => {
    const registry = createDefaultNodeRegistry();
    const call = node(registry, "draw", "functions.call", {
      classId: "2DPainterComponent", functionName: "Draw Polyline", runtime: "painterDrawPolyline", implicitSelf: true,
      pins: [{ name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" }, { name: "points", typeId: "vec2", container: "array", direction: "in" }],
      "default:points": [{ x: -1, y: 2 }, { x: 3, y: 4 }],
    });
    expect(call.pins.find((pin) => pin.name === "points")?.type).toEqual({ kind: "array", element: { kind: "vec2" } });
    const graph: LogicGraph = { id: "g", kind: "event", nodes: [node(registry, "begin", "flow.event.beginPlay"), call], edges: [{ id: "e", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "draw", targetPinId: "exec" }] };
    const compiled = compileGraph(graph, { assetGuid: "painter", registry });
    const run = new Function(`${compiled.source.replace(/^export /gm, "")}\nreturn onBeginPlay;`)() as (context: unknown) => void;
    const received: unknown[] = [];
    run({ self: "painter", callComponentFunction: (...args: unknown[]) => received.push(args) });
    expect(received).toEqual([["painter", "painterDrawPolyline", { points: [{ x: -1, y: 2 }, { x: 3, y: 4 }] }]]);
  });

  it("defaults to exec in/out and Target when implicitSelf is not true", () => {
    const def = createDefaultNodeRegistry().get("functions.call")!;
    expect(
      def.pins({ classId: "Guard" }).map((pin) => ({
        id: pin.id,
        direction: pin.direction,
        type: pin.type,
      })),
    ).toEqual([
      { id: "execIn", direction: "in", type: EXEC },
      { id: "target", direction: "in", type: objectRef("Guard") },
      { id: "execOut", direction: "out", type: EXEC },
    ]);
  });

  it("sends a parameter named target apart from the Target pin", () => {
    const registry = createDefaultNodeRegistry();
    const pins = [{ name: "target", typeId: "float", direction: "in" }];
    const explicit = node(registry, "explicit", "functions.call", {
      functionName: "Aim", classId: "Guard", implicitSelf: false, pins, "default:target__arg": 7,
    });
    const implicit = node(registry, "implicit", "functions.call", {
      functionName: "Aim", classId: "Guard", implicitSelf: true, pins, "default:target__arg": 9,
    });
    expect(explicit.pins.filter((pin) => pin.id === "target")).toHaveLength(1);
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [node(registry, "begin", "flow.event.beginPlay"), node(registry, "other", "actor.getSelf"), explicit, implicit],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "explicit", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "explicit", sourcePinId: "execOut", targetNodeId: "implicit", targetPinId: "execIn" },
        { id: "e3", sourceNodeId: "other", sourcePinId: "out", targetNodeId: "explicit", targetPinId: "target" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const run = new Function(`${compiled.source.replace(/^export /gm, "")}\nreturn onBeginPlay;`)() as (context: unknown) => void;
    const calls: unknown[] = [];
    run({ self: "guard", invokeFunction: (...args: unknown[]) => { calls.push(args); return {}; } });
    expect(calls).toEqual([["guard", "Aim", { target: 7 }], ["guard", "Aim", { target: 9 }]]);
  });

  it("carries an input's unit onto its pin for the literal field, never onto outputs", () => {
    const def = createDefaultNodeRegistry().get("functions.call")!;
    const pins = def.pins({
      functionName: "Turn",
      pins: [
        { name: "angle", typeId: "float", direction: "in", unit: "deg" },
        { name: "label", typeId: "string", direction: "in", unit: "px" },
        { name: "result", typeId: "float", direction: "out", unit: "deg" },
      ],
    });
    expect(pins.filter((pin) => pin.kind === "data").map((pin) => [pin.id, pin.unit])).toEqual([
      ["target", undefined],
      ["angle", "deg"],
      ["label", undefined],
      ["result", undefined],
    ]);
  });

  it("gives Target a Self default and maps signature pins when implicitSelf is true", () => {
    const def = createDefaultNodeRegistry().get("functions.call")!;
    const pins = def.pins({
      functionName: "Jump",
      classId: "Hero",
      implicitSelf: true,
      pins: [
        { name: "exec", typeId: "exec", direction: "in" },
        { name: "amount", typeId: "float", direction: "in" },
        { name: "flag", typeId: "bool", direction: "in" },
        { name: "count", typeId: "int", direction: "in" },
        { name: "label", typeId: "string", direction: "in" },
        { name: "kind", typeId: "enum", direction: "in" },
        { name: "then", typeId: "exec", direction: "out" },
        { name: "result", typeId: "float", direction: "out" },
        { name: "", typeId: "float", direction: "in" },
        null,
      ],
    });
    expect(
      pins.map((pin) => ({
        id: pin.id,
        direction: pin.direction,
        type: pin.type,
      })),
    ).toEqual([
      { id: "exec", direction: "in", type: EXEC },
      { id: "target", direction: "in", type: objectRef("Hero") },
      { id: "amount", direction: "in", type: FLOAT },
      { id: "flag", direction: "in", type: BOOL },
      { id: "count", direction: "in", type: INT },
      { id: "label", direction: "in", type: STRING },
      { id: "kind", direction: "in", type: enumRef("") },
      { id: "then", direction: "out", type: EXEC },
      { id: "result", direction: "out", type: FLOAT },
    ]);
  });

  it("follows the signature order when exec is moved below a data pin", () => {
    const def = createDefaultNodeRegistry().get("functions.call")!;
    const pins = def.pins({
      functionName: "Alert",
      classId: "Guard",
      pins: [
        { name: "amount", typeId: "float", direction: "in" },
        { name: "exec", typeId: "exec", direction: "in" },
        { name: "result", typeId: "float", direction: "out" },
        { name: "then", typeId: "exec", direction: "out" },
      ],
    });
    expect(pins.map((pin) => `${pin.direction}:${pin.id}`)).toEqual([
      "in:target",
      "in:amount",
      "in:exec",
      "out:result",
      "out:then",
    ]);
  });

  it("keeps a required Target pin when implicitSelf is false", () => {
    const def = createDefaultNodeRegistry().get("functions.call")!;
    const pins = def.pins({
      functionName: "Alert",
      classId: "Guard",
      implicitSelf: false,
      pins: [
        { name: "exec", typeId: "exec", direction: "in" },
        { name: "then", typeId: "exec", direction: "out" },
      ],
    });
    expect(pins.some((pin) => pin.id === "target")).toBe(true);
    expect(pins.find((pin) => pin.id === "target")?.type).toEqual(
      objectRef("Guard"),
    );
  });

  it("compiles implicit-self Call Function to invokeFunction with ctx.self", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "call", "functions.call", {
          functionName: "2 Jump!",
          classId: "Hero",
          implicitSelf: true,
          pins: [
            { name: "exec", typeId: "exec", direction: "in" },
            { name: "height", typeId: "float", direction: "in" },
            { name: "then", typeId: "exec", direction: "out" },
            { name: "result", typeId: "float", direction: "out" },
          ],
          "default:height": 4,
        }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "call",
          targetPinId: "exec",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("ctx.invokeFunction");
    expect(compiled.source).toContain("ctx.self");
    expect(compiled.source).toContain('"_2_Jump_"');
    expect(compiled.source).toContain("height");
    expect(compiled.source).toContain("4");
    expect(compiled.source).toMatch(/result:/);
    expect(compiled.source).not.toContain("_2_Jump_(ctx);");
  });

  it("calls the wired Call Function Target, not the running object", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "spawn", "actor.spawn", { "default:classId": "Guard" }),
        node(registry, "call", "functions.call", {
          functionName: "Alert",
          classId: "Guard",
          implicitSelf: false,
          pins: [
            { name: "exec", typeId: "exec", direction: "in" },
            { name: "then", typeId: "exec", direction: "out" },
          ],
        }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "spawn",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "spawn",
          sourcePinId: "execOut",
          targetNodeId: "call",
          targetPinId: "exec",
        },
        {
          id: "e3",
          sourceNodeId: "spawn",
          sourcePinId: "out",
          targetNodeId: "call",
          targetPinId: "target",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const run = new Function(`${compiled.source.replace(/^export /gm, "")}\nreturn onBeginPlay;`)() as (context: unknown) => Promise<void>;
    const calls: unknown[][] = [];
    await run({
      self: "hero",
      spawnActorAsync: async () => "guard",
      invokeFunction: (...args: unknown[]) => { calls.push(args); return {}; },
    });
    expect(calls).toEqual([["guard", "Alert"]]);
  });

  it("falls back to fn when functionName is missing", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "call", "functions.call", { implicitSelf: true }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "call",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const run = new Function(`${compiled.source.replace(/^export /gm, "")}\nreturn onBeginPlay;`)() as (context: unknown) => void;
    const calls: unknown[][] = [];
    run({ self: "hero", invokeFunction: (...args: unknown[]) => { calls.push(args); return {}; } });
    expect(calls).toEqual([["hero", "fn"]]);
  });

  it("compiles a static library Call Function to invokeFunction with the class id", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "call", "functions.call", {
          functionName: "Add",
          classId: "MathLib",
          implicitSelf: true,
          static: true,
          pins: [
            { name: "exec", typeId: "exec", direction: "in" },
            { name: "a", typeId: "float", direction: "in" },
            { name: "b", typeId: "float", direction: "in" },
            { name: "then", typeId: "exec", direction: "out" },
            { name: "result", typeId: "float", direction: "out" },
          ],
          "default:a": 1,
          "default:b": 2,
        }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "call",
          targetPinId: "exec",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain(
      'ctx.invokeFunction("MathLib", "Add"',
    );
    expect(compiled.source).not.toContain("ctx.self");
  });

  it("waits for invokeFunction when the target Function is latent", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "call", "functions.call", {
          functionName: "Wait",
          classId: "Hero",
          implicitSelf: true,
          pins: [
            { name: "exec", typeId: "exec", direction: "in" },
            { name: "then", typeId: "exec", direction: "out" },
          ],
        }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "call",
          targetPinId: "exec",
        },
      ],
    };
    const compiled = compileGraph(graph, {
      assetGuid: "a",
      registry,
      isLatentFunction: (classId, functionName) =>
        classId === "Hero" && functionName === "Wait",
    });
    // The generated text is the contract with the host here: the entry yields the Call's wait.
    expect(compiled.source).toMatch(/\(yield ctx\.invokeFunction\([^,]+,\s*"Wait"/);
    expect(compiled.entryPoints[0]?.isAsync).toBe(true);
  });

  it("does not await invokeFunction for a sync Function", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "call", "functions.call", {
          functionName: "Jump",
          classId: "Hero",
          implicitSelf: true,
          pins: [
            { name: "exec", typeId: "exec", direction: "in" },
            { name: "then", typeId: "exec", direction: "out" },
            { name: "result", typeId: "float", direction: "out" },
          ],
        }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "call",
          targetPinId: "exec",
        },
      ],
    };
    const compiled = compileGraph(graph, {
      assetGuid: "a",
      registry,
      isLatentFunction: () => false,
    });
    expect(compiled.source).not.toMatch(/\(yield ctx\.invokeFunction/);
    expect(compiled.entryPoints[0]?.isAsync).toBe(false);
    expect(compiled.source).toContain("export function onBeginPlay");
  });

  it("compiles engine Call Function to callComponentFunction using the runtime key", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "call", "functions.call", {
          functionName: "Set Text",
          runtime: "setText",
          classId: "Text3DComponent",
          implicitSelf: false,
          pins: [
            { name: "exec", typeId: "exec", direction: "in" },
            { name: "then", typeId: "exec", direction: "out" },
            { name: "text", typeId: "string", direction: "in" },
          ],
          "default:text": "Hi",
        }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "call",
          targetPinId: "exec",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("ctx.callComponentFunction(");
    expect(compiled.source).toContain('"setText"');
    expect(compiled.source).not.toContain("ctx.invokeFunction");
    expect(compiled.source).not.toContain("Set_Text");
  });

  it("compiles engine Call Function runtimes for component Calls", () => {
    const registry = createDefaultNodeRegistry();
    for (const runtime of [
      "possessCamera",
      "addImpulse",
      "moveTo",
      "stopMovement",
    ]) {
      const graph: LogicGraph = {
        id: "g",
        kind: "event",
        nodes: [
          node(registry, "begin", "flow.event.beginPlay"),
          node(registry, "call", "functions.call", {
            functionName: runtime,
            runtime,
            classId: "ActorComponent",
            implicitSelf: false,
            pins: [
              { name: "exec", typeId: "exec", direction: "in" },
              { name: "then", typeId: "exec", direction: "out" },
            ],
          }),
        ],
        edges: [
          {
            id: "e1",
            sourceNodeId: "begin",
            sourcePinId: "execOut",
            targetNodeId: "call",
            targetPinId: "exec",
          },
        ],
      };
      const compiled = compileGraph(graph, { assetGuid: "a", registry });
      expect(compiled.source).toContain("ctx.callComponentFunction(");
      expect(compiled.source).toContain(`"${runtime}"`);
    }
  });

  it("keeps an output's type default when the call result omits that field", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "call", "functions.call", {
          classId: "Hero",
          functionName: "Score",
          implicitSelf: true,
          pins: [
            { name: "exec", typeId: "exec", direction: "in" },
            { name: "then", typeId: "exec", direction: "out" },
            { name: "count", typeId: "int", direction: "out" },
            { name: "label", typeId: "string", direction: "out" },
          ],
        }),
        node(registry, "logCount", "debug.log"),
        node(registry, "logLabel", "debug.log"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "call", targetPinId: "exec" },
        { id: "e2", sourceNodeId: "call", sourcePinId: "then", targetNodeId: "logCount", targetPinId: "execIn" },
        { id: "e3", sourceNodeId: "logCount", sourcePinId: "execOut", targetNodeId: "logLabel", targetPinId: "execIn" },
        { id: "e4", sourceNodeId: "call", sourcePinId: "count", targetNodeId: "logCount", targetPinId: "message" },
        { id: "e5", sourceNodeId: "call", sourcePinId: "label", targetNodeId: "logLabel", targetPinId: "message" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const run = new Function(`${compiled.source.replace(/^export /gm, "")}\nreturn onBeginPlay;`)() as (context: unknown) => void;
    const logged = (result: unknown) => {
      const logs: unknown[] = [];
      run({
        self: "hero",
        invokeFunction: () => result,
        formatValue: (value: unknown) => value,
        log: (_severity: string, _category: string, value: unknown) => logs.push(value),
      });
      return logs;
    };
    expect(logged({ count: 2 })).toEqual([2, ""]);
    expect(logged(undefined)).toEqual([0, ""]);
  });
});

describe("functions.call of a default actor's wrapper", () => {
  const setTextGraph = (registry: NodeRegistry): LogicGraph => ({
    id: "g",
    kind: "event",
    nodes: [
      node(registry, "begin", "flow.event.beginPlay"),
      node(registry, "call", "functions.call", {
        functionName: "Set Text", runtime: "setText", classId: "2DTextActor", forwardComponentClassId: "2DTextComponent",
        // Called on Self in a Class extending the 2D Text Actor.
        implicitSelf: true,
        pins: [
          { name: "exec", typeId: "exec", direction: "in" },
          { name: "then", typeId: "exec", direction: "out" },
          { name: "text", typeId: "string", direction: "in" },
        ],
        "default:text": "Score: 3",
      }),
    ],
    edges: [{ id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "call", targetPinId: "exec" }],
  });

  function run(components: Record<string, unknown>) {
    const registry = createDefaultNodeRegistry();
    const compiled = compileGraph(setTextGraph(registry), { assetGuid: "a", registry });
    const onBeginPlay = new Function(`${compiled.source.replace(/^export /gm, "")}\nreturn onBeginPlay;`)() as (context: unknown) => void;
    const calls: unknown[] = [];
    const errors: string[] = [];
    onBeginPlay({
      self: "label-actor",
      getComponent: (actor: unknown, classId: string) => (actor === "label-actor" ? components[classId] ?? null : null),
      callComponentFunction: (...args: unknown[]) => { calls.push(args); return {}; },
      nullAccess: (_location: unknown, message: string) => { errors.push(message); },
    });
    return { calls, errors };
  }

  it("calls the component function on the actor's component of the forwarded class", () => {
    expect(run({ "2DTextComponent": "text-component" })).toEqual({
      calls: [["text-component", "setText", { text: "Score: 3" }]],
      errors: [],
    });
  });

  it("acts on no component and names what is missing when the actor has none of that class", () => {
    const { calls, errors } = run({});
    // No component object reaches the runtime, which then does nothing, as with an empty Target.
    expect(calls).toEqual([[undefined, "setText", { text: "Score: 3" }]]);
    expect(errors).toEqual(["\"Target\" of Set Text has no 2D Text component, so the node did nothing. Connect a 2D Text Actor that has one."]);
  });
});

describe("functions.call of a Pure function", () => {
  const SIGNATURE = [
    { name: "exec", typeId: "exec", direction: "in" },
    { name: "Amount", typeId: "int", direction: "in" },
    { name: "then", typeId: "exec", direction: "out" },
    { name: "Low", typeId: "int", direction: "out" },
    { name: "High", typeId: "int", direction: "out" },
  ];

  it("has no exec pins, though its function's signature has them", () => {
    const def = createDefaultNodeRegistry().get("functions.call")!;
    const pins = def.pins({ classId: "Guard", implicitSelf: false, pure: true, pins: SIGNATURE });
    expect(pins.map((pin) => [pin.id, pin.direction, pin.type.kind])).toEqual([
      ["target", "in", "objectRef"],
      ["Amount", "in", "int"],
      ["Low", "out", "int"],
      ["High", "out", "int"],
    ]);
  });

  it("runs once for each statement that reads it, whichever outputs the statement reads", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "range", "functions.call", {
          classId: "Hero", functionName: "Range", implicitSelf: true, pure: true, pins: SIGNATURE, "default:Amount": 4,
        }),
        node(registry, "sum", "math.add", { aType: "int", bType: "int" }),
        node(registry, "logSum", "debug.log"),
        node(registry, "logLow", "debug.log"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "logSum", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "logSum", sourcePinId: "execOut", targetNodeId: "logLow", targetPinId: "execIn" },
        { id: "e3", sourceNodeId: "range", sourcePinId: "Low", targetNodeId: "sum", targetPinId: "a" },
        { id: "e4", sourceNodeId: "range", sourcePinId: "High", targetNodeId: "sum", targetPinId: "b" },
        { id: "e5", sourceNodeId: "sum", sourcePinId: "out", targetNodeId: "logSum", targetPinId: "message" },
        { id: "e6", sourceNodeId: "range", sourcePinId: "Low", targetNodeId: "logLow", targetPinId: "message" },
      ],
    };
    // A Pure Call never waits, even for a function the host reports as latent.
    const compiled = compileGraph(graph, { assetGuid: "a", registry, isLatentFunction: () => true });
    expect(compiled.entryPoints[0]?.isAsync).toBe(false);
    const run = new Function(`${compiled.source.replace(/^export /gm, "")}\nreturn onBeginPlay;`)() as (context: unknown) => void;
    const calls: unknown[] = [];
    const logs: unknown[] = [];
    let low = 1;
    run({
      self: "hero",
      invokeFunction: (target: unknown, name: string, args: { Amount: number }) => {
        calls.push([target, name, args.Amount]);
        low += 1;
        return { Low: low, High: low + args.Amount };
      },
      formatValue: (value: unknown) => value,
      log: (_severity: string, _category: string, value: unknown) => logs.push(value),
    });
    expect(calls).toEqual([["hero", "Range", 4], ["hero", "Range", 4]]);
    expect(logs).toEqual([2 + 6, 3]);
  });
});

describe("a Pure function's graph without exec pins", () => {
  it("returns what its Output node reads", () => {
    const registry = createDefaultNodeRegistry();
    const pins = [
      { name: "Time", typeId: "float", direction: "in" },
      { name: "Value", typeId: "float", direction: "out" },
    ];
    const graph: LogicGraph = {
      id: "Double",
      kind: "function",
      nodes: [
        node(registry, "in", "flow.function.input", { pins }),
        node(registry, "twice", "math.mul", { "default:b": 2 }),
        node(registry, "out", "flow.function.output", { pins }),
      ],
      edges: [
        { id: "e1", sourceNodeId: "in", sourcePinId: "Time", targetNodeId: "twice", targetPinId: "a" },
        { id: "e2", sourceNodeId: "twice", sourcePinId: "out", targetNodeId: "out", targetPinId: "Value" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry, exportName: "Double" });
    const run = new Function(`${compiled.source.replace(/^export /gm, "")}\nreturn Double;`)() as (context: unknown) => unknown;
    expect(run({ args: { Time: 3 } })).toEqual({ Value: 6 });
  });
});

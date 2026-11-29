import { describe, expect, it } from "vitest";
import {
  BOOL,
  EXEC,
  FLOAT,
  compileGraph,
  objectRef,
  validateGraphs,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";
import { flowNodes } from "./flow";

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

function loadModule(source: string, entry = "onBeginPlay"): Record<string, unknown> {
  const body = source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  return new Function(`${body}\nreturn { ${entry} };`)() as Record<string, unknown>;
}

describe("flow nodes", () => {
  it("registers On Command Run pins from the parameter list", () => {
    const command = flowNodes.find((node) => node.id === "flow.event.commandRun");
    expect(command?.title).toBe("Event On Command Run");
    const pins = command?.pins({
      parameters: [{ name: "amount", type: "float" }],
    });
    expect(pins?.some((pin) => pin.id === "amount" && pin.direction === "out")).toBe(
      true,
    );
  });

  it("reads On Command Run parameters named like the then pin or execIn", () => {
    const registry = createDefaultNodeRegistry();
    const run = node(registry, "run", "flow.event.commandRun", {
      parameters: [{ name: "execOut", type: "string" }, { name: "execIn", type: "string" }],
    });
    const param = run.pins.find((pin) => pin.kind === "data" && pin.name === "execOut")!;
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [run, node(registry, "log", "debug.log"), node(registry, "log2", "debug.log")],
      edges: [
        { id: "e1", sourceNodeId: "run", sourcePinId: "execOut", targetNodeId: "log", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "run", sourcePinId: param.id, targetNodeId: "log", targetPinId: "message" },
        { id: "e3", sourceNodeId: "log", sourcePinId: "execOut", targetNodeId: "log2", targetPinId: "execIn" },
        // The node has no execIn pin, so a stored edge from the execIn parameter keeps its plain id.
        { id: "e4", sourceNodeId: "run", sourcePinId: "execIn", targetNodeId: "log2", targetPinId: "message" },
      ],
    };
    const edgeCodes = new Set(["ref.missing_pin", "pin.direction", "type.mismatch"]);
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry }).filter((d) => edgeCodes.has(d.code))).toEqual([]);
    const logs: unknown[] = [];
    (loadModule(compileGraph(graph, { assetGuid: "a", registry }).source, "onCommandRun").onCommandRun as (ctx: unknown) => void)({
      commandArgs: { execOut: "go", execIn: "now" },
      formatValue: (value: unknown) => value,
      log: (_severity: string, _category: string, value: unknown) => logs.push(value),
    });
    expect(logs).toEqual(["go", "now"]);
  });

  it("compiles Event Physics Tick and Event Tick into separate entry points, each reading its own Delta Seconds", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "physics", "flow.event.physicsTick"), node(registry, "tick", "flow.event.tick"),
        node(registry, "logPhysics", "debug.print"), node(registry, "logTick", "debug.print"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "physics", sourcePinId: "execOut", targetNodeId: "logPhysics", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "physics", sourcePinId: "deltaSeconds", targetNodeId: "logPhysics", targetPinId: "value" },
        { id: "e3", sourceNodeId: "tick", sourcePinId: "execOut", targetNodeId: "logTick", targetPinId: "execIn" },
        { id: "e4", sourceNodeId: "tick", sourcePinId: "deltaSeconds", targetNodeId: "logTick", targetPinId: "value" },
      ],
    };
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry }).filter((d) => d.severity === "error")).toEqual([]);
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.entryPoints.map((point) => point.event).sort()).toEqual(["onPhysicsTick", "onTick"]);
    const physicsEntry = compiled.entryPoints.find((point) => point.event === "onPhysicsTick")!.name;
    const logs: unknown[] = [];
    (loadModule(compiled.source, physicsEntry)[physicsEntry] as (ctx: unknown) => void)({
      deltaSeconds: 1 / 120,
      formatValue: (value: unknown) => value,
      print: (value: unknown) => logs.push(value),
    });
    expect(logs).toEqual([1 / 120]);
  });

  it("registers editor utility lifecycle events", () => {
    const ids = flowNodes.map((node) => node.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "flow.event.editorStartup",
        "flow.event.sceneOpen",
        "flow.event.sceneSaved",
        "flow.event.editorShutdown",
      ]),
    );
    expect(
      flowNodes.find((node) => node.id === "flow.event.editorStartup")?.title,
    ).toBe("Event On Editor Startup");
  });

  it("marks editor lifecycle events as editorOnly and leaves Begin Play and Tick runtime", () => {
    const byId = Object.fromEntries(flowNodes.map((node) => [node.id, node]));
    expect(byId["flow.event.editorStartup"]?.editorOnly).toBe(true);
    expect(byId["flow.event.sceneOpen"]?.editorOnly).toBe(true);
    expect(byId["flow.event.sceneSaved"]?.editorOnly).toBe(true);
    expect(byId["flow.event.editorShutdown"]?.editorOnly).toBe(true);
    expect(byId["flow.event.editorBeginPlay"]?.editorOnly).toBe(true);
    expect(byId["flow.event.beginPlay"]?.editorOnly).toBeFalsy();
    expect(byId["flow.event.tick"]?.editorOnly).toBeFalsy();
    expect(byId["flow.event.destroyed"]?.title).toBe("Event On Actor Destroyed");
    expect(byId["flow.event.destroyed"]?.editorOnly).toBeFalsy();
  });

  it("registers Game Instance lifecycle and scene events with a scene-name pin", () => {
    const byId = Object.fromEntries(flowNodes.map((node) => [node.id, node]));
    expect(byId["flow.event.init"]?.title).toBe("Event On Init");
    expect(byId["flow.event.end"]?.title).toBe("Event On End");
    expect(byId["flow.event.firstSceneLoaded"]?.title).toBe(
      "Event On First Scene Loaded",
    );
    expect(byId["flow.event.sceneStartLoading"]?.title).toBe(
      "Event On Scene Start Loading",
    );
    expect(byId["flow.event.sceneFinishLoading"]?.title).toBe(
      "Event On Scene Finish Loading",
    );
    expect(byId["flow.event.sceneExit"]?.title).toBe("Event On Scene Exit");
    for (const id of [
      "flow.event.firstSceneLoaded",
      "flow.event.sceneStartLoading",
      "flow.event.sceneFinishLoading",
      "flow.event.sceneExit",
    ] as const) {
      const pins = byId[id]?.pins({}) ?? [];
      expect(
        pins.some(
          (pin) =>
            pin.id === "sceneName" &&
            pin.direction === "out" &&
            pin.name === "Scene Name",
        ),
      ).toBe(true);
    }
    const registry = createDefaultNodeRegistry();
    const compiled = compileGraph(
      {
        id: "g",
        kind: "event",
        nodes: [
          node(registry, "loaded", "flow.event.sceneFinishLoading"),
          node(registry, "log", "debug.log"),
        ],
        edges: [
          {
            id: "e1",
            sourceNodeId: "loaded",
            sourcePinId: "execOut",
            targetNodeId: "log",
            targetPinId: "execIn",
          },
          {
            id: "e2",
            sourceNodeId: "loaded",
            sourcePinId: "sceneName",
            targetNodeId: "log",
            targetPinId: "message",
          },
        ],
      },
      { assetGuid: "a", registry },
    );
    expect(compiled.source).toContain("ctx.args.sceneName");
  });

  it("registers Actor collision events with Hit Result and Instigator pins", () => {
    const byId = Object.fromEntries(flowNodes.map((node) => [node.id, node]));
    expect(byId["flow.event.hit"]?.title).toBe("Event On Hit");
    expect(byId["flow.event.beginOverlap"]?.title).toBe(
      "Event On Begin Overlap",
    );
    expect(byId["flow.event.endOverlap"]?.title).toBe("Event On End Overlap");
    expect(byId["flow.event.hit"]?.editorOnly).toBeFalsy();
    const hitPins = byId["flow.event.hit"]?.pins({}) ?? [];
    expect(
      hitPins.map((pin) => ({ id: pin.id, name: pin.name, direction: pin.direction })),
    ).toEqual(
      expect.arrayContaining([
        { id: "hitResult", name: "Hit Result", direction: "out" },
        { id: "otherActor", name: "Other Actor", direction: "out" },
        { id: "location", name: "Location", direction: "out" },
        { id: "normal", name: "Normal", direction: "out" },
      ]),
    );
    const overlapPins = byId["flow.event.beginOverlap"]?.pins({}) ?? [];
    expect(
      overlapPins.map((pin) => ({ id: pin.id, name: pin.name })),
    ).toEqual(
      expect.arrayContaining([{ id: "instigator", name: "Instigator" }]),
    );
  });

  it("compiles On Hit pins from ctx.args", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "hit", "flow.event.hit"),
        node(registry, "logHit", "debug.log"),
        node(registry, "logOther", "debug.log"),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "hit",
          sourcePinId: "execOut",
          targetNodeId: "logHit",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "hit",
          sourcePinId: "hitResult",
          targetNodeId: "logHit",
          targetPinId: "message",
        },
        {
          id: "e3",
          sourceNodeId: "logHit",
          sourcePinId: "execOut",
          targetNodeId: "logOther",
          targetPinId: "execIn",
        },
        {
          id: "e4",
          sourceNodeId: "hit",
          sourcePinId: "otherActor",
          targetNodeId: "logOther",
          targetPinId: "message",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.entryPoints.some((entry) => entry.event === "onHit")).toBe(
      true,
    );
    expect(compiled.source).toContain("ctx.args.hitResult");
    expect(compiled.source).toContain("ctx.args.otherActor");
  });

  it("maps function Input pins from member inputs as outputs", () => {
    const input = flowNodes.find((node) => node.id === "flow.function.input");
    expect(input?.title).toBe("Input");
    const pins = input?.pins({
      pins: [
        { name: "exec", typeId: "exec", direction: "in" },
        { name: "amount", typeId: "float", direction: "in" },
        { name: "then", typeId: "exec", direction: "out" },
      ],
    });
    expect(pins?.map((pin) => ({ id: pin.id, direction: pin.direction }))).toEqual(
      [
        { id: "exec", direction: "out" },
        { id: "amount", direction: "out" },
      ],
    );
  });

  it("maps function Output pins from member outputs as inputs", () => {
    const output = flowNodes.find((node) => node.id === "flow.function.output");
    expect(output?.title).toBe("Output");
    const pins = output?.pins({
      pins: [
        { name: "exec", typeId: "exec", direction: "in" },
        { name: "then", typeId: "exec", direction: "out" },
        { name: "result", typeId: "float", direction: "out" },
      ],
    });
    expect(pins?.map((pin) => ({ id: pin.id, direction: pin.direction }))).toEqual(
      [
        { id: "then", direction: "in" },
        { id: "result", direction: "in" },
      ],
    );
  });

  it("types function Input and Output pins like the function's Call nodes, keeping Arrays and Signatures", () => {
    const rows = [
      { name: "Targets", typeId: "object", typeClassId: "Actor", container: "array", direction: "in" },
      { name: "On Done", typeId: "delegate", signature: [{ typeId: "float" }], direction: "in" },
      { name: "Scores", typeId: "int", container: "array", direction: "out" },
    ];
    const typesOf = (id: string) =>
      flowNodes.find((node) => node.id === id)!.pins({ pins: rows }).map((pin) => [pin.id, pin.type]);

    expect(typesOf("flow.function.input")).toEqual([
      ["Targets", { kind: "array", element: objectRef("Actor") }],
      ["On Done", { kind: "delegate", inputs: [FLOAT], outputs: [] }],
    ]);
    expect(typesOf("flow.function.output")).toEqual([["Scores", { kind: "array", element: { kind: "int" } }]]);
  });

  it("maps custom event data pins as outputs beside Then", () => {
    const custom = flowNodes.find((node) => node.id === "flow.event.custom");
    const pins = custom?.pins({
      name: "On Hit",
      pins: [
        { name: "amount", typeId: "float", direction: "out" },
        { name: "stunned", typeId: "bool", direction: "out" },
        { name: "then", typeId: "exec", direction: "out" },
      ],
    });
    expect(
      pins?.map((pin) => ({
        id: pin.id,
        direction: pin.direction,
        type: pin.type,
      })),
    ).toEqual([
      { id: "execOut", direction: "out", type: EXEC },
      // The title-bar delegate takes the event's inputs.
      { id: "OutputDelegate", direction: "out", type: { kind: "delegate", inputs: [FLOAT, BOOL], outputs: [] } },
      { id: "amount", direction: "out", type: FLOAT },
      { id: "stunned", direction: "out", type: BOOL },
    ]);
  });

  it("gives same-class Call Custom Event a Target that reads Self and needs one for other classes", () => {
    const call = flowNodes.find((node) => node.id === "flow.event.call");
    expect(call?.title).toBe("Call Custom Event");
    const selfPins = call?.pins({
      name: "On Hit",
      classId: "Hero",
      implicitSelf: true,
      pins: [
        { name: "amount", typeId: "float", direction: "out" },
        { name: "then", typeId: "exec", direction: "out" },
      ],
    });
    expect(
      selfPins?.map((pin) => ({
        id: pin.id,
        direction: pin.direction,
        type: pin.type,
      })),
    ).toEqual([
      { id: "execIn", direction: "in", type: EXEC },
      { id: "execOut", direction: "out", type: EXEC },
      { id: "target", direction: "in", type: objectRef("Hero") },
      { id: "amount", direction: "in", type: FLOAT },
    ]);
    expect(selfPins?.find((pin) => pin.id === "target")).toMatchObject({ optional: true, selfWhenUnwired: true });
    const otherPins = call?.pins({
      name: "On Alert",
      classId: "Guard",
      implicitSelf: false,
      pins: [{ name: "amount", typeId: "float", direction: "out" }],
    });
    expect(otherPins?.some((pin) => pin.id === "target")).toBe(true);
    expect(otherPins?.find((pin) => pin.id === "target")?.type).toEqual(
      objectRef("Guard"),
    );
    expect(otherPins?.find((pin) => pin.id === "target")?.selfWhenUnwired).toBeUndefined();
  });

  it("sends a custom event argument named target apart from the Target pin", () => {
    const registry = createDefaultNodeRegistry();
    const pins = [{ name: "target", typeId: "float", direction: "out" }];
    const explicit = node(registry, "explicit", "flow.event.call", {
      name: "On Alert", classId: "Guard", implicitSelf: false, pins, "default:target__arg": 7,
    });
    const implicit = node(registry, "implicit", "flow.event.call", {
      name: "On Alert", classId: "Guard", implicitSelf: true, pins, "default:target__arg": 9,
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
    const calls: unknown[] = [];
    (loadModule(compiled.source).onBeginPlay as (ctx: unknown) => void)({
      self: "guard",
      invokeCustomEvent: (...args: unknown[]) => calls.push(args),
    });
    expect(calls).toEqual([["guard", "On_Alert", { target: 7 }], ["guard", "On_Alert", { target: 9 }]]);
  });

  it.each([
    [undefined, 2],
    [Number.POSITIVE_INFINITY, 2],
    ["many", 2],
    [2.7, 2],
    [0, 1],
    [1000, 32],
  ])("gives Sequence with count %s a bounded whole number of outputs", (count, outputs) => {
    const sequence = flowNodes.find((node) => node.id === "flow.sequence")!;
    const pins = sequence.pins(count === undefined ? {} : { count });
    expect(pins.filter((pin) => pin.direction === "out")).toHaveLength(outputs);
  });

  it("registers Call Parent Event with passthrough data pins", () => {
    const callParent = flowNodes.find(
      (node) => node.id === "flow.event.callParent",
    );
    expect(callParent?.title).toBe("Call Parent Event");
    const pins = callParent?.pins({
      eventType: "flow.event.custom",
      eventName: "On Hit",
      parentClassId: "HeroBase",
      pins: [{ name: "amount", typeId: "float", direction: "out" }],
    });
    expect(
      pins?.map((pin) => ({
        id: pin.id,
        name: pin.name,
        direction: pin.direction,
        type: pin.type,
      })),
    ).toEqual([
      { id: "execIn", name: "exec", direction: "in", type: EXEC },
      { id: "execOut", name: "then", direction: "out", type: EXEC },
      { id: "amount", name: "amount", direction: "in", type: FLOAT },
      { id: "amount__out", name: "amount", direction: "out", type: FLOAT },
    ]);
  });

  it("forwards a catalog event's arguments to the parent unless an input is wired", () => {
    const registry = createDefaultNodeRegistry();
    const callParent = node(registry, "cp", "flow.event.callParent", {
      eventType: "flow.event.hit",
      eventName: "On Hit",
      parentClassId: "HeroBase",
    });
    expect(
      callParent.pins.filter((pin) => pin.kind === "data" && pin.direction === "in").map((pin) => pin.id),
    ).toEqual(["hitResult", "otherActor", "location", "normal"]);
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "hit", "flow.event.hit"),
        node(registry, "origin", "vector.make3"),
        callParent,
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "hit",
          sourcePinId: "execOut",
          targetNodeId: "cp",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "origin",
          sourcePinId: "out",
          targetNodeId: "cp",
          targetPinId: "location",
        },
      ],
    };
    const compiled = compileGraph(graph, {
      assetGuid: "a",
      registry,
    });
    const args = { otherActor: "rock", location: { x: 1, y: 2, z: 3 } };
    const calls: unknown[] = [];
    (loadModule(compiled.source, "onHit").onHit as (ctx: unknown) => void)({
      args,
      invokeEvent: (...call: unknown[]) => calls.push(call),
    });
    expect(calls).toEqual([
      ["HeroBase", "onHit", { otherActor: "rock", location: { x: 0, y: 0, z: 0 } }],
    ]);
  });

  it("Call Parent reaches events other catalog modules define, with their pins", () => {
    const registry = createDefaultNodeRegistry();
    // On Game Loaded and Scalability Changed are not defined beside Call Parent.
    const settings = registry.get("flow.event.scalabilityChanged")!.pins({})
      .filter((pin) => pin.kind === "data").map((pin) => pin.id);
    expect(settings.length).toBeGreaterThan(0);
    expect(
      node(registry, "cp", "flow.event.callParent", { eventType: "flow.event.scalabilityChanged", parentClassId: "Base" })
        .pins.filter((pin) => pin.kind === "data" && pin.direction === "in").map((pin) => pin.id),
    ).toEqual(settings);
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "loaded", "flow.event.gameLoaded"),
        node(registry, "cp", "flow.event.callParent", { eventType: "flow.event.gameLoaded", eventName: "On Game Loaded", parentClassId: "Base" }),
      ],
      edges: [{ id: "e1", sourceNodeId: "loaded", sourcePinId: "execOut", targetNodeId: "cp", targetPinId: "execIn" }],
    };
    const calls: unknown[][] = [];
    (loadModule(compileGraph(graph, { assetGuid: "a", registry }).source, "onGameLoaded").onGameLoaded as (ctx: unknown) => void)({
      args: {},
      invokeEvent: (...call: unknown[]) => calls.push(call),
    });
    // The parent's handler is dispatched by this event name; a name made from the title matches nothing.
    expect(calls.map((call) => call.slice(0, 2))).toEqual([["Base", "onGameLoaded"]]);
  });

  it("types Call Parent pins from the whole signature row and keeps a __proto__ argument a field", () => {
    const registry = createDefaultNodeRegistry();
    const rows = [
      { name: "scores", typeId: "float", container: "array", direction: "out" },
      { name: "done", typeId: "delegate", signature: [{ typeId: "int" }], direction: "out" },
    ];
    const callParent = node(registry, "cp", "flow.event.callParent", { eventType: "flow.event.custom", eventName: "Tally", parentClassId: "Base", pins: rows });
    const event = node(registry, "event", "flow.event.custom", { name: "Tally", pins: rows });
    // Call Parent is wired from the event's own outputs, so the two must agree.
    for (const row of rows) {
      expect(callParent.pins.find((pin) => pin.id === row.name)?.type)
        .toEqual(event.pins.find((pin) => pin.id === row.name)?.type);
    }
    expect(callParent.pins.find((pin) => pin.id === "scores")?.type).toEqual({ kind: "array", element: FLOAT });

    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "call", "flow.event.call", { name: "Tally", implicitSelf: true, pins: [{ name: "__proto__", typeId: "float", direction: "in" }], "default:__proto__": 7 }),
      ],
      edges: [{ id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "call", targetPinId: "execIn" }],
    };
    const sent: Record<string, unknown>[] = [];
    (loadModule(compileGraph(graph, { assetGuid: "a", registry }).source).onBeginPlay as (ctx: unknown) => void)({
      self: {},
      invokeCustomEvent: (_target: unknown, _name: string, args: Record<string, unknown>) => sent.push(args),
    });
    expect(Object.hasOwn(sent[0]!, "__proto__")).toBe(true);
    expect(Object.entries(sent[0]!)).toEqual([["__proto__", 7]]);
  });

  it("compiles function Output data pins as a return object", () => {
    const registry = createDefaultNodeRegistry();
    const pins = [
      { name: "exec", typeId: "exec", direction: "in" },
      { name: "height", typeId: "float", direction: "in" },
      { name: "then", typeId: "exec", direction: "out" },
      { name: "result", typeId: "float", direction: "out" },
    ];
    const graph: LogicGraph = {
      id: "Jump",
      kind: "function",
      nodes: [
        node(registry, "in", "flow.function.input", { pins }),
        node(registry, "out", "flow.function.output", { pins }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "in",
          sourcePinId: "exec",
          targetNodeId: "out",
          targetPinId: "then",
        },
        {
          id: "e2",
          sourceNodeId: "in",
          sourcePinId: "height",
          targetNodeId: "out",
          targetPinId: "result",
        },
      ],
    };
    const compiled = compileGraph(graph, {
      assetGuid: "a",
      registry,
      exportName: "Jump",
    });
    expect(compiled.source).toMatch(/return\s*\{/);
    expect(compiled.source).toContain("result");
    expect(compiled.source).toContain("ctx.args");
  });
});

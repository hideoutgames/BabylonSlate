import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  COLLISION_CHANNEL_MEMBERS,
  clearValidationRules,
  compileGraph,
  validateGraphs,
  type CodegenContext,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";
import { physicsNodes, registerPhysicsValidationRules } from "./physics";

function emitCtx(
  overrides: Partial<CodegenContext> = {},
): { ctx: CodegenContext; emits: string[] } {
  const emits: string[] = [];
  return {
    emits,
    ctx: {
      graph: { id: "g", kind: "event", nodes: [], edges: [] },
      node: {
        id: "n1",
        typeId: "physics.moveCharacter",
        position: { x: 0, y: 0 },
        pins: [],
        properties: {},
      },
      indent: "  ",
      input: (name) =>
        name === "target"
          ? "actor"
          : name === "translation"
            ? "delta"
            : "0.01",
      isWired: () => false,
      output: (name) => `_out_${name}`,
      emit: (s) => {
        emits.push(s);
      },
      hoist: () => {},
      requestAsync: () => {},
      ...overrides,
    },
  };
}

describe("physics nodes", () => {
  beforeEach(() => {
    clearValidationRules();
    registerPhysicsValidationRules();
  });
  afterEach(() => {
    clearValidationRules();
  });

  it("moveCharacter takes an Actor and emits ctx.moveCharacter", () => {
    const def = physicsNodes.find((n) => n.id === "physics.moveCharacter");
    expect(def).toBeDefined();
    const pins = def!.pins({});
    expect(pins.map((p) => p.id)).toEqual(
      expect.arrayContaining(["target", "translation", "offset"]),
    );
    expect(pins.find((p) => p.id === "target")?.type).toEqual({
      kind: "objectRef",
      classId: "Actor",
    });
    const { ctx, emits } = emitCtx();
    def!.codegen(ctx);
    expect(emits.join("\n")).toContain(
      "ctx.moveCharacter(actor, delta, 0.01)",
    );
    expect(emits.join("\n")).not.toContain("ctx.log");
  });

  it("Line Trace exposes Hit Result, Channel, and Hit/Location/Normal/Distance/Actor", () => {
    const registry = createDefaultNodeRegistry();
    const line = registry.get("physics.lineTrace")!;
    const pins = line.pins({});
    expect(pins.find((pin) => pin.id === "hitResult")?.type).toEqual({
      kind: "structRef",
      guid: "engine:HitResult",
    });
    expect(pins.find((pin) => pin.id === "channel")?.type).toEqual({
      kind: "enumRef",
      guid: "engine:CollisionChannel",
    });
    expect(pins.map((pin) => pin.id)).toEqual(
      expect.arrayContaining([
        "hit",
        "location",
        "normal",
        "distance",
        "actor",
      ]),
    );
    expect(pins.find((pin) => pin.id === "normal")?.type.kind).toBe("vec3");
    expect(pins.find((pin) => pin.id === "distance")?.type.kind).toBe("float");
    const { ctx, emits } = emitCtx({
      input: (name) =>
        name === "start" ? "s" : name === "end" ? "e" : "channel",
    });
    line.codegen(ctx);
    expect(emits.join("\n")).toContain("_out_normal");
    expect(emits.join("\n")).toContain("_out_distance");
  });

  it("Sphere Overlap Actors keeps physics.sphereOverlap id with Actors array and Count INT", () => {
    const overlap = physicsNodes.find((n) => n.id === "physics.sphereOverlap")!;
    expect(overlap.title).toBe("Sphere Overlap Actors");
    const pins = overlap.pins({});
    expect(pins.map((pin) => pin.id)).toEqual(
      expect.arrayContaining(["center", "radius", "channel", "actors", "count"]),
    );
    expect(pins.find((pin) => pin.id === "actors")?.type).toEqual({
      kind: "array",
      element: { kind: "objectRef", classId: "Actor" },
    });
    expect(pins.find((pin) => pin.id === "count")?.type.kind).toBe("int");
    // An unwired Radius is a usable sphere, as on the other shape queries.
    // 50 cm.
    expect(pins.find((pin) => pin.id === "radius")?.defaultValue).toBe(50);
    const { ctx, emits } = emitCtx({
      input: (name) =>
        name === "center" ? "c" : name === "radius" ? "r" : "channel",
    });
    overlap.codegen(ctx);
    const source = emits.join("\n");
    expect(source).toContain("ctx.sphereOverlap");
    expect(source).toContain("__overlap.actors");
    expect(source).toContain("_out_count");
  });

  it("Sphere Shape Sweep exposes authored Radius and Hit/Location/Normal/Distance/Actor", () => {
    const sweep = physicsNodes.find((n) => n.id === "physics.shapeSweep")!;
    expect(sweep.title).toBe("Sphere Shape Sweep");
    const pins = sweep.pins({});
    expect(pins.map((pin) => pin.id)).toEqual(
      expect.arrayContaining([
        "radius",
        "hit",
        "location",
        "normal",
        "distance",
        "actor",
        "hitResult",
      ]),
    );
    expect(pins.find((pin) => pin.id === "radius")?.type.kind).toBe("float");
    // 50 cm.
    expect(pins.find((pin) => pin.id === "radius")?.defaultValue).toBe(50);
    const { ctx, emits } = emitCtx({
      input: (name) =>
        name === "start"
          ? "s"
          : name === "end"
            ? "e"
            : name === "radius"
              ? "0.5"
              : "channel",
    });
    sweep.codegen(ctx);
    const source = emits.join("\n");
    expect(source).toContain("radius: 0.5");
    expect(source).not.toContain("radius: 0.25");
    expect(source).toContain("_out_actor");
    expect(source).toContain("_out_normal");
    expect(source).toContain("_out_distance");
  });

  it("rejects non-positive authored Radius defaults via validation extension", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: registry.get("flow.event.beginPlay")!.pins({}),
          properties: {},
        },
        {
          id: "overlap",
          typeId: "physics.sphereOverlap",
          position: { x: 100, y: 0 },
          pins: registry.get("physics.sphereOverlap")!.pins({}),
          properties: { "default:radius": 0 },
        },
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "overlap",
          targetPinId: "execIn",
        },
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" });
    expect(diags.some((d) => d.code === "physics.radius")).toBe(true);
  });

  it("ignores a stored Radius of 0 when the pin is wired or the node never runs", () => {
    const registry = createDefaultNodeRegistry();
    const node = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode => ({
      id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties,
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("wired", "physics.sphereOverlap", { "default:radius": 0 }),
        node("abs", "math.abs", { "default:in": 2 }),
        node("unreached", "physics.sphereOverlap", { "default:radius": 0 }),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "wired", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "abs", sourcePinId: "out", targetNodeId: "wired", targetPinId: "radius" },
      ],
    };
    expect(validateGraphs([graph], { assetGuid: "a" }).filter((d) => d.code === "physics.radius")).toEqual([]);
  });

  describe("collision channel literals", () => {
    const registry = createDefaultNodeRegistry();
    const node = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode => ({
      id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties,
    });
    // Begin Play runs every node that has an exec input, in order, so each of them is compiled.
    const channelDiagnostics = (nodes: GraphNode[], edges: LogicGraph["edges"] = []) => {
      const chain = [node("begin", "flow.event.beginPlay"), ...nodes.filter((n) => n.pins.some((p) => p.id === "execIn"))];
      const exec = chain.slice(1).map((next, index) => ({
        id: `exec-${index}`, sourceNodeId: chain[index]!.id, sourcePinId: "execOut", targetNodeId: next.id, targetPinId: "execIn",
      }));
      return validateGraphs([{ id: "g", kind: "event", nodes: [chain[0]!, ...nodes], edges: [...edges, ...exec] }], { assetGuid: "a" })
        .filter((d) => d.code === "physics.channel");
    };

    it.each(["physics.lineTrace", "physics.sphereOverlap", "physics.shapeSweep", "input.projectCursorToScene"])(
      "warns that an unknown %s Channel default would behave as All", (typeId) => {
        const found = channelDiagnostics([node("query", typeId, { "default:channel": "WorldStatic", "default:radius": 1 })]);
        expect(found).toEqual([expect.objectContaining({
          severity: "warning", nodeId: "query", pinId: "channel", message: expect.stringContaining('"WorldStatic"'),
        })]);
        expect(found[0]!.message).toContain("All");
      });

    it("accepts every member, an unset default and a wired pin whose stale default no longer applies", () => {
      expect(channelDiagnostics([
        ...COLLISION_CHANNEL_MEMBERS.map((channel, index) =>
          node(`member-${index}`, "physics.lineTrace", { "default:channel": channel })),
        node("unset", "physics.lineTrace"),
        node("empty", "physics.lineTrace", { "default:channel": "" }),
        node("wired", "physics.lineTrace", { "default:channel": "Pawn" }),
        node("source", "enum.make", { enumGuid: "engine:CollisionChannel", "default:value": "Solid" }),
      ], [{ id: "e", sourceNodeId: "source", sourcePinId: "out", targetNodeId: "wired", targetPinId: "channel" }])).toEqual([]);
    });

    it("warns about a Make Enum that names a channel that does not exist, and ignores other enums", () => {
      const found = channelDiagnostics([
        node("stale", "enum.make", { enumGuid: "engine:CollisionChannel", "default:value": "Visibility" }),
        node("other", "enum.make", { enumGuid: "engine:Key", "default:value": "Visibility" }),
        node("log-stale", "debug.log"),
        node("log-other", "debug.log"),
      ], [
        { id: "read-stale", sourceNodeId: "stale", sourcePinId: "out", targetNodeId: "log-stale", targetPinId: "message" },
        { id: "read-other", sourceNodeId: "other", sourcePinId: "out", targetNodeId: "log-other", targetPinId: "message" },
      ]);
      expect(found).toEqual([expect.objectContaining({ nodeId: "stale", severity: "warning" })]);
    });
  });

  it.each([undefined, false, true])("compiled LineTrace returns on the same tick with Draw Debug %s", (drawDebug) => {
    const registry: NodeRegistry = createDefaultNodeRegistry();
    const def = registry.get("physics.lineTrace");
    expect(def).toBeDefined();
    const node = (
      id: string,
      typeId: string,
      properties: Record<string, unknown> = {},
    ): GraphNode => ({
      id,
      typeId,
      position: { x: 0, y: 0 },
      pins: registry.get(typeId)!.pins(properties),
      properties,
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("trace", "physics.lineTrace", {
          "default:start": { x: 0, y: 10, z: 0 },
          "default:end": { x: 0, y: -1, z: 0 },
          ...(drawDebug === undefined ? {} : { "default:drawDebug": drawDebug }),
        }),
        node("log", "debug.log"),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "trace",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "trace",
          sourcePinId: "execOut",
          targetNodeId: "log",
          targetPinId: "execIn",
        },
        {
          id: "e3",
          sourceNodeId: "trace",
          sourcePinId: "hit",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("ctx.lineTrace");
    const body = compiled.source.replace(
      /export\s+(async\s+)?function\s+/g,
      "$1function ",
    );
    const mod = new Function(`${body}\nreturn { onBeginPlay };`)() as {
      onBeginPlay: (ctx: unknown) => void;
    };
    const logs: string[] = [];
    const traceArgs: unknown[][] = [];
    const ground = { guid: "ground" };
    mod.onBeginPlay({
      formatValue: (v: unknown) => String(v),
      log: (_s: string, _c: string, message: string) => logs.push(message),
      lineTrace: (...args: unknown[]) => {
        traceArgs.push(args);
        return {
        hit: true,
        location: { x: 0, y: 0.5, z: 0 },
        normal: { x: 0, y: 1, z: 0 },
        distance: 9.5,
        actor: ground,
        };
      },
    });
    expect(logs).toEqual(["true"]);
    expect(traceArgs).toEqual([[
      { x: 0, y: 10, z: 0 },
      { x: 0, y: -1, z: 0 },
      expect.anything(),
      // Draw Debug is off by default, Ignore Self on.
      { drawDebug: drawDebug ?? false, actorsToIgnore: [], ignoreSelf: true },
    ]]);
  });

  function runBeginPlay(
    nodes: Array<[string, string, Record<string, unknown>?]>,
    edges: Array<[string, string, string, string]>,
    ctx: Record<string, unknown>,
  ): unknown[] {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [["begin", "flow.event.beginPlay"] as [string, string], ...nodes].map(([id, typeId, properties = {}]) => ({
        id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties,
      })),
      edges: edges.map(([sourceNodeId, sourcePinId, targetNodeId, targetPinId], index) => ({
        id: `e${index}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId,
      })),
    };
    const body = compileGraph(graph, { assetGuid: "a", registry }).source
      .replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const logs: unknown[] = [];
    (new Function(`${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => void)({
      formatValue: (value: unknown) => value,
      log: (_severity: string, _category: string, value: unknown) => logs.push(value),
      ...ctx,
    });
    return logs;
  }

  it("reports a Line Trace miss as zero Location and Normal on the pins and in Hit Result", () => {
    const logs = runBeginPlay(
      [["trace", "physics.lineTrace"], ["logLocation", "debug.log"],
        ["logNormal", "debug.log"], ["logResult", "debug.log"]],
      [["begin", "execOut", "trace", "execIn"], ["trace", "execOut", "logLocation", "execIn"],
        ["logLocation", "execOut", "logNormal", "execIn"], ["logNormal", "execOut", "logResult", "execIn"],
        ["trace", "location", "logLocation", "message"], ["trace", "normal", "logNormal", "message"],
        ["trace", "hitResult", "logResult", "message"]],
      { lineTrace: () => ({ hit: false }) },
    );
    const zero = { x: 0, y: 0, z: 0 };
    expect(logs).toEqual([zero, zero, { Hit: false, Location: zero, Normal: zero, Actor: null, Distance: 0 }]);
  });

  it("Box Trace sweeps its box at one turned pose and Multi Line Trace reports Hit for any hit", () => {
    const calls: unknown[][] = [];
    const quat = { x: 0, y: 0.7, z: 0, w: 0.7 };
    const logs = runBeginPlay(
      [["box", "physics.boxTrace", { "default:end": { x: 5, y: 0, z: 0 }, "default:orientation": { pitch: 0, yaw: 90, roll: 0 } }],
        ["multi", "physics.multiLineTrace", { "default:end": { x: 9, y: 0, z: 0 }, "default:channel": "Static" }],
        ["logHit", "debug.log"]],
      [["begin", "execOut", "box", "execIn"], ["box", "execOut", "multi", "execIn"], ["multi", "execOut", "logHit", "execIn"],
        ["multi", "hit", "logHit", "message"]],
      {
        rotatorToQuat: (rotator: unknown) => (calls.push(["rotatorToQuat", rotator]), quat),
        shapeSweep: (...args: unknown[]) => (calls.push(["shapeSweep", ...args]), { hit: false }),
        multiTrace: (...args: unknown[]) => (calls.push(["multiTrace", ...args]), [{ Hit: true }]),
      },
    );
    const zero = { x: 0, y: 0, z: 0 };
    expect(calls.filter(([name]) => name !== "rotatorToQuat")).toEqual([
      ["shapeSweep", { kind: "box", halfExtents: { x: 50, y: 50, z: 50 } }, { position: zero, rotation: quat },
        { position: { x: 5, y: 0, z: 0 }, rotation: quat }, "", [], true],
      ["multiTrace", null, { position: zero, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        { position: { x: 9, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }, "Static", [], true],
    ]);
    // Orientation is read once for both ends of the sweep.
    expect(calls.filter(([name]) => name === "rotatorToQuat")).toEqual([["rotatorToQuat", { pitch: 0, yaw: 90, roll: 0 }]]);
    expect(logs).toEqual([true]);
  });

  it("Add Force and Add Torque act for the frame's Delta Seconds and Set Motion Type defaults to Dynamic", () => {
    const calls: unknown[][] = [];
    runBeginPlay(
      [["self", "actor.getSelf"], ["force", "physics.addForce", { "default:force": { x: 0, y: 9, z: 0 } }],
        ["torque", "physics.addTorque", { "default:torque": { x: 0, y: 0, z: 2 } }], ["motion", "physics.setMotionType"]],
      [["begin", "execOut", "force", "execIn"], ["force", "execOut", "torque", "execIn"], ["torque", "execOut", "motion", "execIn"],
        ["self", "out", "force", "target"]],
      {
        self: "body",
        getDeltaSeconds: () => 0.25,
        addForce: (...args: unknown[]) => calls.push(["addForce", ...args]),
        addTorque: (...args: unknown[]) => calls.push(["addTorque", ...args]),
        setMotionType: (...args: unknown[]) => calls.push(["setMotionType", ...args]),
      },
    );
    expect(calls).toEqual([
      ["addForce", "body", { x: 0, y: 9, z: 0 }, 0.25],
      ["addTorque", "body", { x: 0, y: 0, z: 2 }, 0.25],
      ["setMotionType", "body", "Dynamic"],
    ]);
  });

  it("Add Impulse applies Strength 1 when the pin is unwired", () => {
    const impulses: unknown[][] = [];
    runBeginPlay(
      [["self", "actor.getSelf"], ["impulse", "physics.addImpulse", { "default:impulse": { x: 0, y: 5, z: 0 } }]],
      [["begin", "execOut", "impulse", "execIn"], ["self", "out", "impulse", "target"]],
      { self: "body", addImpulse: (...args: unknown[]) => impulses.push(args) },
    );
    expect(impulses).toEqual([["body", { x: 0, y: 5, z: 0 }, 1]]);
  });
});

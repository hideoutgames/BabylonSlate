import { describe, expect, it } from "vitest";
import {
  compileGraph,
  classRef,
  COLOR,
  objectRef,
  QUAT,
  wildcardConverterNodeId,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { castingNodes, createDefaultNodeRegistry } from "./index";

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

function loadBeginPlay(source: string): (ctx: unknown) => void {
  const body = source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  return new Function(`${body}\nreturn { onBeginPlay };`)().onBeginPlay as (
    ctx: unknown,
  ) => void;
}

describe("casting nodes", () => {
  it("declares In, Success, Failed, Object, Class and Result pins, with no Bool output", () => {
    const def = castingNodes.find((entry) => entry.id === "casting.cast");
    const pins = def?.pins({}) ?? [];
    expect(pins.map((pin) => [pin.id, pin.name, pin.direction, pin.type])).toEqual([
      ["execIn", "exec", "in", { kind: "exec" }],
      ["success", "success", "out", { kind: "exec" }],
      ["failed", "failed", "out", { kind: "exec" }],
      ["object", "object", "in", objectRef("Object")],
      ["class", "class", "in", classRef("Object")],
      ["result", "result", "out", objectRef("Object")],
    ]);
    expect(def?.pure).not.toBe(true);
  });

  it("types Result as an object reference to the default class", () => {
    const def = castingNodes.find((entry) => entry.id === "casting.cast")!;
    for (const classId of ["Actor", "GameInstance"]) {
      const pins = def.pins({ "default:class": classId });
      expect(pins.find((pin) => pin.id === "result")?.type).toEqual(objectRef(classId));
    }
  });

  it("always types Result as the cast Class: a Scene or Timeline asset's class too, and Object with none picked", () => {
    const def = castingNodes.find((entry) => entry.id === "casting.cast")!;
    const result = (properties: Record<string, unknown>) =>
      def.pins(properties).find((pin) => pin.id === "result")?.type;
    expect(result({ "default:class": "Scene:guid-level" })).toEqual({ kind: "objectRef", classId: "Scene:guid-level" });
    expect(result({ "default:class": "Timeline:guid-intro" })).toEqual({ kind: "objectRef", classId: "Timeline:guid-intro" });
    expect(result({ "default:class": " Hero " })).toEqual({ kind: "objectRef", classId: "Hero" });
    expect(result({})).toEqual({ kind: "objectRef", classId: "Object" });
    expect(result({ "default:class": "  " })).toEqual({ kind: "objectRef", classId: "Object" });
  });

  it("compiles Cast through ctx.isA, reads Object once, and runs Success with the instance or Failed with null", () => {
    const registry = createDefaultNodeRegistry();
    const wire = (id: string, sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
      ({ id, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "self", "actor.getSelf"),
        node(registry, "cast", "casting.cast", { "default:class": "Hero" }),
        node(registry, "succeeded", "debug.log", { category: "Success" }),
        node(registry, "failed", "debug.log", { category: "Failed" }),
      ],
      edges: [
        wire("e1", "begin", "execOut", "cast", "execIn"),
        wire("e2", "self", "out", "cast", "object"),
        wire("e3", "cast", "success", "succeeded", "execIn"),
        wire("e4", "cast", "failed", "failed", "execIn"),
        wire("e5", "cast", "result", "succeeded", "message"),
        wire("e6", "cast", "result", "failed", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    // A stand-in for the host's class test: Boss derives from Hero; an empty or destroyed object is no instance.
    const parents: Record<string, string> = { Boss: "Hero", Hero: "Actor", Rock: "Actor" };
    const run = (instance: { classId: string; destroyed?: boolean } | null) => {
      let reads = 0;
      const checks: unknown[][] = [];
      const logs: unknown[][] = [];
      loadBeginPlay(compiled.source)({
        get self() {
          reads += 1;
          return instance;
        },
        formatValue: (value: unknown) => value,
        isA: (target: unknown, classId: unknown) => {
          checks.push([target, classId]);
          const object = target as { classId: string; destroyed?: boolean } | null;
          if (!object || object.destroyed) return false;
          for (let id: string | undefined = object.classId; id; id = parents[id]) if (id === classId) return true;
          return false;
        },
        log: (_severity: string, category: string, value: unknown) => logs.push([category, value]),
      });
      return { reads, checks, logs };
    };
    const hero = { classId: "Hero" };
    expect(run(hero)).toEqual({ reads: 1, checks: [[hero, "Hero"]], logs: [["Success", hero]] });
    const boss = { classId: "Boss" };
    expect(run(boss)).toEqual({ reads: 1, checks: [[boss, "Hero"]], logs: [["Success", boss]] });
    const rock = { classId: "Rock" };
    expect(run(rock)).toEqual({ reads: 1, checks: [[rock, "Hero"]], logs: [["Failed", null]] });
    expect(run(null)).toEqual({ reads: 1, checks: [[null, "Hero"]], logs: [["Failed", null]] });
    const destroyed = { classId: "Hero", destroyed: true };
    expect(run(destroyed)).toEqual({ reads: 1, checks: [[destroyed, "Hero"]], logs: [["Failed", null]] });
  });
});

describe("wildcard conversions", () => {
  const registry = createDefaultNodeRegistry();
  const TO_INT = "wildcard.to_int";
  const TO_FLOAT = "wildcard.to_float";

  type Probe = {
    fallback?: unknown;
    isTag?: string;
    blackboard?: Record<string, unknown>;
    actorClassIds?: readonly string[];
  };

  /**
   * Wire `source.out` into a converter, Wildcard Type of and Wildcard Is,
   * compile the graph, run Begin Play, and return what Set Blackboard saw.
   */
  function convert(source: GraphNode, converter: string, probe: Probe = {}) {
    const set = (id: string, key: string) =>
      node(registry, id, "bt.blackboard.set", { "default:key": key });
    const wire = (id: string, from: string, fromPin: string, to: string, toPin: string) => ({
      id,
      sourceNodeId: from,
      sourcePinId: fromPin,
      targetNodeId: to,
      targetPinId: toPin,
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        source,
        node(
          registry,
          "to",
          converter,
          probe.fallback === undefined ? {} : { "default:fallback": probe.fallback },
        ),
        node(registry, "typeOf", "wildcard.typeOf"),
        node(registry, "is", "wildcard.is", { "default:tag": probe.isTag ?? "" }),
        set("setSuccess", "success"),
        set("setValue", "value"),
        set("setTypeOf", "typeOf"),
        set("setIs", "is"),
      ],
      edges: [
        wire("x1", "begin", "execOut", "to", "execIn"),
        wire("x2", "to", "execOut", "setSuccess", "execIn"),
        wire("x3", "setSuccess", "execOut", "setValue", "execIn"),
        wire("x4", "setValue", "execOut", "setTypeOf", "execIn"),
        wire("x5", "setTypeOf", "execOut", "setIs", "execIn"),
        wire("d1", source.id, "out", "to", "in"),
        wire("d2", source.id, "out", "typeOf", "in"),
        wire("d3", source.id, "out", "is", "in"),
        wire("d4", "to", "success", "setSuccess", "value"),
        wire("d5", "to", "value", "setValue", "value"),
        wire("d6", "typeOf", "out", "setTypeOf", "value"),
        wire("d7", "is", "out", "setIs", "value"),
      ],
    };
    const writes: Record<string, unknown> = {};
    loadBeginPlay(compileGraph(graph, { assetGuid: "a", registry }).source)({
      getBlackboard: (key: string) => probe.blackboard?.[key],
      setBlackboard: (key: string, value: unknown) => {
        writes[key] = value;
      },
      isA: (instance: unknown, classId: string) =>
        classId === "Actor" &&
        (probe.actorClassIds ?? []).includes(
          (instance as { classId?: string }).classId ?? "",
        ),
      formatValue: String,
    });
    return writes;
  }

  const literal = (typeId: string, value: unknown) =>
    node(registry, "src", typeId, { "default:in": value });
  const blackboard = () => node(registry, "src", "bt.blackboard.get", { "default:key": "slot" });

  it("converts a typed source whose tag matches, including Int into Float", () => {
    expect(convert(literal("literal.makeInt", 5), TO_INT)).toMatchObject({
      success: true,
      value: 5,
    });
    expect(convert(literal("literal.makeInt", 5), TO_FLOAT)).toMatchObject({
      success: true,
      value: 5,
    });
  });

  it("returns the fallback when a typed source has another tag", () => {
    expect(convert(literal("literal.makeFloat", 2.5), TO_INT, { fallback: -1 })).toMatchObject({
      success: false,
      value: -1,
    });
  });

  it("fails an empty object reference, whatever type its source has", () => {
    const toObject = wildcardConverterNodeId(objectRef("Object"));
    expect(convert(node(registry, "src", "select.object"), toObject)).toMatchObject({
      success: false,
      value: null,
      typeOf: "objectRef:Object",
    });
    expect(convert(blackboard(), toObject, { blackboard: { slot: null } })).toMatchObject({ success: false, value: null });
    expect(
      convert(blackboard(), toObject, { blackboard: { slot: { tag: "objectRef:Actor", value: null } } }),
    ).toMatchObject({ success: false, value: null });
  });

  it("reports a typed source's static tag from Type Of and Is", () => {
    // A whole Float stays `float`: the static type wins over the runtime value.
    expect(
      convert(literal("literal.makeFloat", 2), TO_INT, { fallback: -1, isTag: "float" }),
    ).toMatchObject({ success: false, value: -1, typeOf: "float", is: true });
  });

  it("tags an untyped runtime value by shape and unwraps a tagged box", () => {
    expect(
      convert(blackboard(), TO_INT, { blackboard: { slot: 7 }, isTag: "int" }),
    ).toEqual({ success: true, value: 7, typeOf: "int", is: true });
    expect(
      convert(blackboard(), TO_INT, { blackboard: { slot: 2.5 }, fallback: -1, isTag: "int" }),
    ).toEqual({ success: false, value: -1, typeOf: "float", is: false });
    expect(
      convert(blackboard(), TO_FLOAT, { blackboard: { slot: { tag: "float", value: 3 } } }),
    ).toMatchObject({ success: true, value: 3, typeOf: "float" });
    const hero = { classId: "Hero" };
    expect(
      convert(blackboard(), wildcardConverterNodeId(objectRef("Object")), {
        blackboard: { slot: hero },
      }),
    ).toMatchObject({ success: true, value: hero, typeOf: "objectRef:Hero" });
  });

  it("converts an untyped { x, y, z, w } value to Quat and Color, but not a boxed Vec4", () => {
    const xyzw = { x: 0, y: 0, z: 0, w: 1 };
    for (const target of [QUAT, COLOR]) {
      expect(
        convert(blackboard(), wildcardConverterNodeId(target), { blackboard: { slot: xyzw } }),
      ).toMatchObject({ success: true, value: xyzw });
      expect(
        convert(blackboard(), wildcardConverterNodeId(target), {
          blackboard: { slot: { tag: "vec4", value: xyzw } },
          fallback: { x: 9, y: 9, z: 9, w: 9 },
        }),
      ).toMatchObject({ success: false, value: { x: 9, y: 9, z: 9, w: 9 } });
    }
  });
});

describe("Float to Int", () => {
  it.each([
    [-2.7, "-2"],
    [3e9, "3000000000"],
    [Number.NaN, "0"],
    [Number.POSITIVE_INFINITY, "0"],
  ])("truncates %s toward zero without int32 wrapping", (value, expected) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "speed", "variables.get", { variableName: "Speed", typeId: "float", implicitSelf: true }),
        node(registry, "toInt", "casting.floatToInt"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "log", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "speed", sourcePinId: "value", targetNodeId: "toInt", targetPinId: "in" },
        { id: "e3", sourceNodeId: "toInt", sourcePinId: "out", targetNodeId: "log", targetPinId: "message" },
      ],
    };
    const logged: string[] = [];
    loadBeginPlay(compileGraph(graph, { assetGuid: "a", registry }).source)({
      getVariable: () => value,
      formatValue: String,
      log: (_severity: string, _category: string, message: string) => logged.push(message),
    });
    expect(logged).toEqual([expected]);
  });
});

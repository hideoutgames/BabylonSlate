import { describe, expect, it } from "vitest";
import {
  clampToRange,
  curveTimeRange,
  evaluateCurveAnyOrder,
  floatCurveValueRange,
  isInRange,
  lerpFloatRange,
  mapFloatRange,
  randomInRange,
  type CurveKind,
  type RangeKind,
  type Rng,
} from "@haptic/core";
import {
  compileGraph,
  ENGINE_STRUCTS,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
  type PinType,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";

const registry = createDefaultNodeRegistry();

function node(reg: NodeRegistry, id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode {
  const def = reg.get(typeId);
  if (!def) throw new Error(`missing node ${typeId}`);
  return { id, typeId, position: { x: 0, y: 0 }, pins: def.pins(properties), properties };
}

function loadModule(source: string): Record<string, unknown> {
  const body = source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  return new Function(`${body}\nreturn { run };`)() as Record<string, unknown>;
}

/** A generator that returns `values` in turn from both `next` and `nextFloat`. */
function sequence(values: number[]): Rng {
  let index = 0;
  const next = () => values[index++ % values.length]!;
  return { next, nextFloat: next };
}

/** The host members these nodes compile to, bound to core and a generator as ScriptHost binds them. */
function hostMembers(rng: Rng) {
  return {
    randomInRange: (kind: RangeKind, min: unknown, max: unknown) => randomInRange(kind, min, max, rng),
    clampToRange,
    isInRange,
    lerpFloatRange,
    mapFloatRange,
    evaluateCurve: (kind: CurveKind, curve: unknown, time: unknown) => evaluateCurveAnyOrder(kind, curve, Number(time)),
    curveTimeRange,
    floatCurveValueRange,
  };
}

/** Runs `source` (optionally fed by extra nodes) into a JavaScript sink and returns what the sink received. */
function run(
  nodes: GraphNode[],
  from: { node: string; pin: string; type: PinType },
  edges: LogicGraph["edges"] = [],
  rng: Rng = sequence([0]),
): unknown {
  const graph: LogicGraph = {
    id: "g",
    kind: "event",
    nodes: [
      node(registry, "entry", "flow.entry"),
      ...nodes,
      node(registry, "sink", "debug.executeScript", {
        inputs: [{ name: "value", type: from.type }],
        body: "ctx.received.push(value);",
      }),
    ],
    edges: [
      { id: "start", sourceNodeId: "entry", sourcePinId: "execOut", targetNodeId: "sink", targetPinId: "execIn" },
      { id: "value", sourceNodeId: from.node, sourcePinId: from.pin, targetNodeId: "sink", targetPinId: "in_value" },
      ...edges,
    ],
  };
  const compiled = compileGraph(graph, { assetGuid: "a", registry });
  const ctx = { ...hostMembers(rng), received: [] as unknown[] };
  (loadModule(compiled.source).run as (ctx: unknown) => unknown)(ctx);
  return ctx.received[0];
}

const key = (Time: number, Value: unknown, Interpolation = "linear") =>
  ({ Time, Value, Interpolation, ArriveTangent: 0, LeaveTangent: 0 });

describe("range and curve nodes", () => {
  it("evaluates an unwired Float Curve literal at the given time", () => {
    const curve = { Keys: [key(0, 0), key(2, 10)], Before: "constant", After: "linear" };
    const evaluate = node(registry, "eval", "curve.evaluateFloat", { "default:curve": curve, "default:time": 3 });
    expect(run([evaluate], { node: "eval", pin: "value", type: { kind: "float" } })).toBe(15);
  });

  it("evaluates every channel of a Vector Curve", () => {
    const curve = { Keys: [key(0, { x: 0, y: 0, z: 0 }), key(1, { x: 2, y: 4, z: 6 })], Before: "constant", After: "constant" };
    const evaluate = node(registry, "eval", "curve.evaluateVector", { "default:curve": curve, "default:time": 0.5 });
    expect(run([evaluate], { node: "eval", pin: "value", type: { kind: "vec3" } })).toEqual({ x: 1, y: 2, z: 3 });
  });

  it("feeds a Range value through Break Structure into Lerp Float Range's Min and Max", () => {
    const fields = ENGINE_STRUCTS.find((entry) => entry.id === "engine:FloatRange")!.fields;
    const make = node(registry, "make", "struct.make", {
      structGuid: "engine:FloatRange", fields, "default:Min": 10, "default:Max": 20,
    });
    const split = node(registry, "split", "struct.break", { structGuid: "engine:FloatRange", fields });
    const lerp = node(registry, "lerp", "range.lerpFloat", { "default:alpha": 0.25 });
    const result = run(
      [make, split, lerp],
      { node: "lerp", pin: "value", type: { kind: "float" } },
      [
        { id: "range", sourceNodeId: "make", sourcePinId: "out", targetNodeId: "split", targetPinId: "in" },
        { id: "min", sourceNodeId: "split", sourcePinId: "Min", targetNodeId: "lerp", targetPinId: "min" },
        { id: "max", sourceNodeId: "split", sourcePinId: "Max", targetNodeId: "lerp", targetPinId: "max" },
      ],
    );
    expect(result).toBe(12.5);
  });

  it("lerps from Min at Alpha 0 to Max at Alpha 1 when Min is above Max", () => {
    const lerp = node(registry, "lerp", "range.lerpFloat", { "default:min": 20, "default:max": 10, "default:alpha": 0.25 });
    expect(run([lerp], { node: "lerp", pin: "value", type: { kind: "float" } })).toBe(17.5);
  });

  it.each([
    // Health 0..100 onto opacity 1..0: full health is see-through.
    [75, 0, 100, 1, 0, false, 0.25],
    [150, 0, 100, 1, 0, true, 0],
    [-50, 0, 100, 1, 0, true, 1],
    // A crossed In range runs backwards too: In Min still maps onto Out Min.
    [25, 100, 0, 0, 1, false, 0.75],
    [25, 100, 0, 1, 0, false, 0.25],
  ])("maps %s from In %s – %s onto Out %s – %s (Clamp %s) to %s, honouring either direction", (value, inMin, inMax, outMin, outMax, clamp, expected) => {
    const map = node(registry, "map", "range.mapFloat", {
      "default:value": value, "default:inMin": inMin, "default:inMax": inMax, "default:outMin": outMin, "default:outMax": outMax, "default:clamp": clamp,
    });
    expect(run([map], { node: "map", pin: "result", type: { kind: "float" } })).toBe(expected);
  });

  it.each([
    [false, 250],
    [true, 200],
  ])("maps In Min – In Max onto Out Min – Out Max through Map Float Range (Clamp %s)", (clamp, expected) => {
    const map = node(registry, "map", "range.mapFloat", {
      "default:value": 15, "default:inMin": 0, "default:inMax": 10, "default:outMin": 100, "default:outMax": 200, "default:clamp": clamp,
    });
    expect(run([map], { node: "map", pin: "result", type: { kind: "float" } })).toBe(expected);
  });

  it("maps from 0 – 1 onto 0 – 1 when nothing is set", () => {
    const map = node(registry, "map", "range.mapFloat", { "default:value": 0.4 });
    expect(run([map], { node: "map", pin: "result", type: { kind: "float" } })).toBe(0.4);
  });

  it.each([
    [5, 2, 5, true],
    [6, 2, 5, false],
    [3, 5, 2, true],
  ])("tests Is Int in Range for %i between Min %i and Max %i, both ends included", (value, min, max, expected) => {
    const inRange = node(registry, "in", "range.isIntInRange", { "default:value": value, "default:min": min, "default:max": max });
    expect(run([inRange], { node: "in", pin: "result", type: { kind: "bool" } })).toBe(expected);
  });

  it("tests Is Float in Range with both ends included", () => {
    const inRange = node(registry, "in", "range.isFloatInRange", { "default:value": 5.0001, "default:min": 2, "default:max": 5 });
    expect(run([inRange], { node: "in", pin: "result", type: { kind: "bool" } })).toBe(false);
  });

  it("clamps an Int and each axis of a Vector3 between Min and Max", () => {
    const clampInt = node(registry, "clamp", "range.clampInt", { "default:value": 9, "default:min": 4, "default:max": 1 });
    expect(run([clampInt], { node: "clamp", pin: "result", type: { kind: "int" } })).toBe(4);
    const clampVector = node(registry, "clamp", "range.clampVector", {
      "default:value": { x: -3, y: 5, z: 9 }, "default:min": { x: 0, y: 9, z: 0 }, "default:max": { x: 1, y: 7, z: 1 },
    });
    expect(run([clampVector], { node: "clamp", pin: "result", type: { kind: "vec3" } })).toEqual({ x: 0, y: 7, z: 1 });
  });

  it.each([
    ["range.randomInt", { "default:min": 6, "default:max": 1 }, [4], "int", 5],
    ["range.randomFloat", { "default:min": 20, "default:max": 10 }, [0.25], "float", 12.5],
    ["range.randomVector2", { "default:min": { x: 0, y: 10 }, "default:max": { x: 1, y: 20 } }, [0.25, 0.75], "vec2", { x: 0.25, y: 17.5 }],
    ["range.randomVector", { "default:min": { x: 0, y: 0, z: 4 }, "default:max": { x: 2, y: 2, z: 0 } }, [0.5, 0.25, 0.5], "vec3", { x: 1, y: 0.5, z: 2 }],
    ["range.randomRotator", { "default:min": { pitch: -10, yaw: 0, roll: 0 }, "default:max": { pitch: 10, yaw: 90, roll: 0 } }, [0.5, 0.5, 0.5], "rotator", { pitch: 0, yaw: 45, roll: 0 }],
  ])("draws %s from its Min and Max, swapping crossed bounds", (typeId, properties, draws, kind, expected) => {
    const random = node(registry, "random", typeId, properties);
    expect(run([random], { node: "random", pin: "value", type: { kind } as PinType }, [], sequence(draws))).toEqual(expected);
  });

  it("draws Random Int in Range from 0 to 1 when nothing is set", () => {
    const random = node(registry, "random", "range.randomInt");
    expect(run([random], { node: "random", pin: "value", type: { kind: "int" } }, [], sequence([3]))).toBe(1);
  });

  it("offers Get Time Range for every curve type and Get Value Range for Float Curves", () => {
    const ids = registry.list().filter((entry) => entry.category === "curve").map((entry) => entry.id);
    expect(ids).toEqual(expect.arrayContaining([
      "curve.floatTimeRange", "curve.vectorTimeRange", "curve.colorTimeRange", "curve.floatValueRange",
    ]));
    const curve = { Keys: [key(-1, 4), key(3, -2)], Before: "constant", After: "constant" };
    const values = node(registry, "values", "curve.floatValueRange", { "default:curve": curve });
    expect(run([values], { node: "values", pin: "valueRange", type: { kind: "structRef", guid: "engine:FloatRange" } }))
      .toEqual({ Min: -2, Max: 4 });
  });
});

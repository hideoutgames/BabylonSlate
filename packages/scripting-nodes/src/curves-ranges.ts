import {
  assetRef,
  objectRef,
  pin,
  structRef,
  type NodeDefinition,
  type PinType,
  BOOL,
  COLOR,
  FLOAT,
  INT,
  ROTATOR,
  VEC2,
  VEC3,
  ENGINE_COLOR_CURVE_STRUCT_ID,
  ENGINE_FLOAT_CURVE_STRUCT_ID,
  ENGINE_FLOAT_RANGE_STRUCT_ID,
  ENGINE_VECTOR_CURVE_STRUCT_ID,
} from "@haptic/scripting";

/**
 * Range and curve reads. Range and Curve values are ordinary built-in Structures (Make and Break work as
 * for any Structure); these nodes add the common reads through `ctx` members backed by `@haptic/core`
 * curves. The range nodes take Min and Max as separate inputs, so a Range value is broken into them. The
 * Random … In Range nodes, in the Random group, draw from the global seed.
 */

const FLOAT_RANGE = structRef(ENGINE_FLOAT_RANGE_STRUCT_ID);
const FLOAT_CURVE = structRef(ENGINE_FLOAT_CURVE_STRUCT_ID);
const VECTOR_CURVE = structRef(ENGINE_VECTOR_CURVE_STRUCT_ID);
const COLOR_CURVE = structRef(ENGINE_COLOR_CURVE_STRUCT_ID);

const ZERO_VECTOR2 = { x: 0, y: 0 };
const ZERO_VECTOR = { x: 0, y: 0, z: 0 };
const ZERO_ROTATOR = { pitch: 0, yaw: 0, roll: 0 };
const EMPTY_CURVE = { Keys: [], Before: "constant", After: "constant" };

/** A value kind the range nodes work on: the `RangeKind` the host reads, its pin type and the Min and Max defaults. */
export type RangeSpec = { kind: string; type: PinType; min: unknown; max: unknown };

const INT_SPEC: RangeSpec = { kind: "int", type: INT, min: 0, max: 1 };
const FLOAT_SPEC: RangeSpec = { kind: "float", type: FLOAT, min: 0, max: 1 };
const VECTOR2_SPEC: RangeSpec = { kind: "vec2", type: VEC2, min: ZERO_VECTOR2, max: ZERO_VECTOR2 };
const VECTOR_SPEC: RangeSpec = { kind: "vec3", type: VEC3, min: ZERO_VECTOR, max: ZERO_VECTOR };
const ROTATOR_SPEC: RangeSpec = { kind: "rotator", type: ROTATOR, min: ZERO_ROTATOR, max: ZERO_ROTATOR };

/** The Min and Max inputs of a range node, with the kind's defaults. */
export function minMaxPins(spec: RangeSpec, ids: readonly [string, string] = ["min", "max"], names: readonly [string, string] = ["Min", "Max"]) {
  return [
    pin(ids[0], names[0], "in", spec.type, "data", false, spec.min),
    pin(ids[1], names[1], "in", spec.type, "data", false, spec.max),
  ];
}

/** The Random … In Range nodes, by id suffix and title; Seeded Random has one of each. */
export const RANDOM_RANGE_NODES: ReadonlyArray<{ id: string; title: string; spec: RangeSpec }> = [
  { id: "Int", title: "Int", spec: INT_SPEC },
  { id: "Float", title: "Float", spec: FLOAT_SPEC },
  { id: "Vector2", title: "Vector2", spec: VECTOR2_SPEC },
  { id: "Vector", title: "Vector3", spec: VECTOR_SPEC },
  { id: "Rotator", title: "Rotator", spec: ROTATOR_SPEC },
];

function randomNode(id: string, title: string, spec: RangeSpec): NodeDefinition {
  return {
    id: `range.random${id}`,
    title: `Random ${title} In Range`,
    category: "random",
    pure: true,
    pins: () => [...minMaxPins(spec), pin("value", "Value", "out", spec.type)],
    codegen: (ctx) => ({ value: `ctx.randomInRange(${JSON.stringify(spec.kind)}, ${ctx.input("min")}, ${ctx.input("max")})` }),
  };
}

function clampNode(id: string, title: string, spec: RangeSpec): NodeDefinition {
  return {
    id: `range.clamp${id}`,
    title: `Clamp ${title} To Range`,
    category: "range",
    pure: true,
    referentiallyTransparent: true,
    pins: () => [
      pin("value", "Value", "in", spec.type),
      ...minMaxPins(spec),
      pin("result", "Out", "out", spec.type),
    ],
    codegen: (ctx) => ({
      result: `ctx.clampToRange(${JSON.stringify(spec.kind)}, ${ctx.input("value")}, ${ctx.input("min")}, ${ctx.input("max")})`,
    }),
  };
}

function inRangeNode(id: string, title: string, spec: RangeSpec): NodeDefinition {
  return {
    id: `range.is${id}InRange`,
    title: `Is ${title} In Range`,
    category: "range",
    pure: true,
    referentiallyTransparent: true,
    pins: () => [
      pin("value", "Value", "in", spec.type),
      ...minMaxPins(spec),
      pin("result", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      result: `ctx.isInRange(${JSON.stringify(spec.kind)}, ${ctx.input("value")}, ${ctx.input("min")}, ${ctx.input("max")})`,
    }),
  };
}

type CurveSpec = { id: string; title: string; kind: string; curve: PinType; value: PinType; asset: PinType; object: PinType };

const CURVES: readonly CurveSpec[] = [
  { id: "Float", title: "Float", kind: "float", curve: FLOAT_CURVE, value: FLOAT, asset: assetRef("FloatCurve"), object: objectRef("FloatCurveObject") },
  { id: "Vector", title: "Vector", kind: "vec3", curve: VECTOR_CURVE, value: VEC3, asset: assetRef("VectorCurve"), object: objectRef("VectorCurveObject") },
  { id: "Color", title: "Color", kind: "color", curve: COLOR_CURVE, value: COLOR, asset: assetRef("ColorCurve"), object: objectRef("ColorCurveObject") },
];

function curveObjectNodes(spec: CurveSpec): NodeDefinition[] {
  const kind = JSON.stringify(spec.kind);
  const target = () => pin("target", "Target", "in", spec.object);
  const read = (id: string, title: string, pins: NodeDefinition["pins"], codegen: NodeDefinition["codegen"]): NodeDefinition => ({
    id: `curveObject.${id}${spec.id}`, title, category: "curve", pure: true, pins, codegen,
  });
  return [
    {
      id: `curveObject.get${spec.id}`,
      title: `Get ${spec.title} Curve Object`,
      category: "curve",
      pure: true,
      pins: () => [{ ...pin("curveAsset", "Curve Asset", "in", spec.asset), whenEmpty: "outputs None" }, pin("object", "Object", "out", spec.object)],
      codegen: (ctx) => ({ object: `ctx.getCurveObject(${kind}, ${ctx.input("curveAsset")})` }),
    },
    read("valueAtTime", `Get Value At Time (${spec.title} Curve)`, () => [target(), pin("time", "Time", "in", FLOAT), pin("value", "Value", "out", spec.value)],
      (ctx) => ({ value: `ctx.curveObjectValue(${kind}, ${ctx.input("target")}, ${ctx.input("time")})` })),
    read("timeRange", `Get Time Range (${spec.title} Curve)`, () => [target(), pin("timeRange", "Time Range", "out", FLOAT_RANGE)],
      (ctx) => ({ timeRange: `ctx.curveObjectTimeRange(${ctx.input("target")})` })),
    read("keyCount", `Get Key Count (${spec.title} Curve)`, () => [target(), pin("count", "Count", "out", INT)],
      (ctx) => ({ count: `ctx.curveObjectKeyCount(${ctx.input("target")})` })),
    read("curve", `Get ${spec.title} Curve`, () => [target(), pin("curve", "Curve", "out", spec.curve)],
      (ctx) => ({ curve: `ctx.curveObjectCurve(${kind}, ${ctx.input("target")})` })),
    ...(spec.kind === "float" ? [read("valueRange", `Get Value Range (${spec.title} Curve)`, () => [target(), pin("valueRange", "Value Range", "out", FLOAT_RANGE)],
      (ctx) => ({ valueRange: `ctx.curveObjectValueRange(${ctx.input("target")})` }))] : []),
  ];
}

function curvePin(spec: CurveSpec) {
  return pin("curve", "Curve", "in", spec.curve, "data", true, EMPTY_CURVE);
}

function evaluateNode(spec: CurveSpec): NodeDefinition {
  return {
    id: `curve.evaluate${spec.id}`,
    title: `Evaluate ${spec.title} Curve`,
    category: "curve",
    pure: true,
    referentiallyTransparent: true,
    pins: () => [
      curvePin(spec),
      pin("time", "Time", "in", FLOAT),
      pin("value", "Value", "out", spec.value),
    ],
    codegen: (ctx) => ({
      value: `ctx.evaluateCurve(${JSON.stringify(spec.kind)}, ${ctx.input("curve")}, ${ctx.input("time")})`,
    }),
  };
}

function timeRangeNode(spec: CurveSpec): NodeDefinition {
  return {
    id: `curve.${spec.id.toLowerCase()}TimeRange`,
    title: `Get ${spec.title} Curve Time Range`,
    category: "curve",
    pure: true,
    referentiallyTransparent: true,
    pins: () => [curvePin(spec), pin("timeRange", "Time Range", "out", FLOAT_RANGE)],
    codegen: (ctx) => ({ timeRange: `ctx.curveTimeRange(${ctx.input("curve")})` }),
  };
}

export const curveRangeNodes: NodeDefinition[] = [
  ...RANDOM_RANGE_NODES.map((entry) => randomNode(entry.id, entry.title, entry.spec)),
  clampNode("Int", "Int", INT_SPEC),
  clampNode("Vector", "Vector3", VECTOR_SPEC),
  inRangeNode("Int", "Int", INT_SPEC),
  inRangeNode("Float", "Float", FLOAT_SPEC),
  {
    id: "range.lerpFloat",
    title: "Lerp Float Range",
    category: "range",
    pure: true,
    referentiallyTransparent: true,
    pins: () => [
      ...minMaxPins(FLOAT_SPEC),
      pin("alpha", "Alpha", "in", FLOAT),
      pin("value", "Value", "out", FLOAT),
    ],
    codegen: (ctx) => ({ value: `ctx.lerpFloatRange(${ctx.input("min")}, ${ctx.input("max")}, ${ctx.input("alpha")})` }),
  },
  {
    id: "range.mapFloat",
    title: "Map Float Range",
    category: "range",
    pure: true,
    referentiallyTransparent: true,
    pins: () => [
      pin("value", "Value", "in", FLOAT),
      ...minMaxPins(FLOAT_SPEC, ["inMin", "inMax"], ["In Min", "In Max"]),
      ...minMaxPins(FLOAT_SPEC, ["outMin", "outMax"], ["Out Min", "Out Max"]),
      pin("clamp", "Clamp", "in", BOOL),
      pin("result", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => ({
      result: `ctx.mapFloatRange(${[ctx.input("value"), ctx.input("inMin"), ctx.input("inMax"), ctx.input("outMin"), ctx.input("outMax"), ctx.input("clamp")].join(", ")})`,
    }),
  },
  ...CURVES.map(evaluateNode),
  ...CURVES.map(timeRangeNode),
  {
    id: "curve.floatValueRange",
    title: "Get Float Curve Value Range",
    category: "curve",
    pure: true,
    referentiallyTransparent: true,
    pins: () => [curvePin(CURVES[0]!), pin("valueRange", "Value Range", "out", FLOAT_RANGE)],
    codegen: (ctx) => ({ valueRange: `ctx.floatCurveValueRange(${ctx.input("curve")})` }),
  },
  ...CURVES.flatMap(curveObjectNodes),
];

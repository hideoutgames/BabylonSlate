import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultParticleGraphSettings, lowerParticleGraphDocument, newParticleNodeProperties, type ParticleGraphNode, type ParticleNumericType } from "@haptic/particle-graph";
import { createTestEngine } from "./test-support/test-engine";
import { realizeParticleGraph } from "./particle-graph-realize";

/** What each value node gives a running emitter, against the function its page states. */

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()?.(); });

type Spec = readonly [id: string, type: string, properties?: Record<string, unknown>];
type Wire = readonly [source: string, sourcePin: string, target: string, targetPin: string];
const WIDTH: Record<ParticleNumericType, number> = { float: 1, vec2: 2, vec3: 3, color: 4 };
/** The Update node that shows a value of each type, and its pin. */
const SHOWS: Record<ParticleNumericType, readonly [string, string]> = {
  float: ["update.size", "size"], vec2: ["update.scale", "scale"], vec3: ["update.position", "position"], color: ["update.color", "color"],
};

/** The value the first particle takes from `source`. */
function value(type: ParticleNumericType, nodes: readonly Spec[], wires: readonly Wire[], source: readonly [string, string] = ["node", "out"]): number[] {
  const { scene, engine } = createTestEngine();
  cleanups.push(() => { scene.dispose(); engine.dispose(); });
  const [update, pin] = SHOWS[type];
  const all: Spec[] = [["create", "particle.create"], ["shape", "shape.point"], ["show", update], ["output", "particle.output"], ...nodes];
  const edges: Wire[] = [["create", "out", "shape", "particle"], ["shape", "out", "show", "particle"], ["show", "out", "output", "particle"], [...source, "show", pin], ...wires];
  const lowered = lowerParticleGraphDocument({
    name: "Values", materialGuid: null, parameters: [], settings: createDefaultParticleGraphSettings(),
    nodes: all.map(([id, nodeType, properties]): ParticleGraphNode => ({ id, type: nodeType, position: { x: 0, y: 0 }, properties: { ...newParticleNodeProperties(nodeType), ...properties } })),
    edges: edges.map(([sourceNodeId, sourcePinId, targetNodeId, targetPinId], index) => ({ id: `e${index}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId })),
  });
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const result = realizeParticleGraph(lowered.plan, { scene, name: "values", emitter: MeshBuilder.CreateBox("emitter", {}, scene), space: "world" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  cleanups.push(() => result.set.dispose());
  result.system.start(0);
  for (let frame = 0; frame < 4; frame += 1) result.system.animate(true);
  const particle = result.system.particles[0]!;
  return type === "float" ? [particle.size] : type === "vec2" ? [particle.scale.x, particle.scale.y] : type === "vec3" ? particle.position.asArray() : particle.color.asArray();
}

const A = [0.3, -0.7, 0.25, 0.9], B = [2, 0.5, -3, 0.1];
const TYPES = ["float", "vec2", "vec3", "color"] as const;
const constant = (id: string, type: ParticleNumericType, from: readonly number[]): Spec => [id, `const.${type}`, { value: from.slice(0, WIDTH[type]) }];
/** NaN (an invalid result, as the pages say) equals NaN. */
const expectValues = (actual: number[], expected: number[]) => {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((entry, index) => (Number.isNaN(entry) ? expect(actual[index]).toBeNaN() : expect(actual[index]).toBeCloseTo(entry, 5)));
};
const RADIAN = Math.PI / 180;

const UNARY: Record<string, (x: number) => number> = {
  cos: Math.cos, sin: Math.sin, tan: Math.tan, acos: Math.acos, asin: Math.asin, atan: Math.atan,
  cosDegrees: (x) => Math.cos(x * RADIAN), sinDegrees: (x) => Math.sin(x * RADIAN), tanDegrees: (x) => Math.tan(x * RADIAN),
  acosDegrees: (x) => Math.acos(x) / RADIAN, asinDegrees: (x) => Math.asin(x) / RADIAN, atanDegrees: (x) => Math.atan(x) / RADIAN,
  abs: Math.abs, exp: Math.exp, exp2: (x) => 2 ** x, round: Math.round, floor: Math.floor, ceil: Math.ceil, sqrt: Math.sqrt, log: Math.log,
  sign: Math.sign, negate: (x) => -x, oneMinus: (x) => 1 - x, reciprocal: (x) => 1 / x, degrees: (x) => x / RADIAN, radians: (x) => x * RADIAN, fract: (x) => x - Math.trunc(x),
};
const BINARY: Record<string, (a: number, b: number) => number> = {
  add: (a, b) => a + b, subtract: (a, b) => a - b, multiply: (a, b) => a * b, divide: (a, b) => a / b, min: Math.min, max: Math.max,
};

describe("Particle Graph value nodes", () => {
  it.each(Object.entries(UNARY))("math.%s works on each component", (name, expected) => {
    for (const type of TYPES) {
      expectValues(value(type, [constant("in", type, A), ["node", `math.${name}`]], [["in", "out", "node", "value"]]), A.slice(0, WIDTH[type]).map(expected));
    }
  });

  it.each(Object.entries(BINARY))("math.%s works on each component, with a Float on either side applied to all", (name, expected) => {
    for (const type of TYPES) {
      if (type === "color" && (name === "divide" || name === "max")) continue;
      const a = A.slice(0, WIDTH[type]), b = B.slice(0, WIDTH[type]);
      expectValues(value(type, [constant("a", type, A), constant("b", type, B), ["node", `math.${name}`]], [["a", "out", "node", "a"], ["b", "out", "node", "b"]]), a.map((x, index) => expected(x, b[index]!)));
      expectValues(value(type, [constant("f", "float", [0.4]), constant("b", type, B), ["node", `math.${name}`]], [["f", "out", "node", "a"], ["b", "out", "node", "b"]]), b.map((x) => expected(0.4, x)));
      expectValues(value(type, [constant("b", type, B), ["node", `math.${name}`, { "default:b": [0.4] }]], [["b", "out", "node", "a"]]), b.map((x) => expected(x, 0.4)));
    }
  });

  it.each(TYPES)("blends, picks, keeps and samples a %s", (type) => {
    const width = WIDTH[type], a = A.slice(0, width), b = B.slice(0, width), first = constant("in", type, A);
    expectValues(value(type, [first, ["node", "math.lerp", { "default:b": [2], "default:alpha": [0.25] }]], [["in", "out", "node", "a"]]), a.map((x) => x * 0.75 + 0.5));
    expectValues(value(type, [first, ["node", "logic.condition", { test: "equal", "default:b": [1] }]], [["in", "out", "node", "whenFalse"]]), a);
    expectValues(value(type, [first, ["node", "utility.localVariable"]], [["in", "out", "node", "value"]]), a);
    // Two stops at one Position: the later one from there on. Below the first stop, the first.
    const stops = [{ position: 0.2, value: a }, { position: 0.6, value: b }, { position: 0.6, value: b.map((x) => x * 2) }];
    const at = (ratio: number) => value(type, [["ratio", "const.float", { value: [ratio] }], ["node", "gradient.sample", { valueType: type, stops }]], [["ratio", "out", "node", "ratio"]]);
    expectValues(at(0.4), a.map((x, index) => (x + b[index]!) / 2));
    expectValues(at(0.6), b.map((x) => x * 2));
    expectValues(at(-3), a);
    expectValues(at(7), b.map((x) => x * 2));
  });

  it.each(["float", "vec2", "vec3"] as const)("limits, steps and eases each component of a %s", (type) => {
    const a = A.slice(0, WIDTH[type]);
    const of = (name: string, properties: Record<string, unknown>) => value(type, [constant("in", type, A), ["node", `math.${name}`, properties]], [["in", "out", "node", "value"]]);
    expectValues(of("clamp", { "default:min": [-0.5], "default:max": [0.28] }), a.map((x) => Math.max(-0.5, Math.min(x, 0.28))));
    expectValues(of("step", { "default:edge": [0.3] }), a.map((x) => (x < 0.3 ? 0 : 1)));
    expectValues(of("smoothstep", { "default:edgeA": [-1], "default:edgeB": [1] }), a.map((x) => { const t = (x + 1) / 2; return t * t * (3 - 2 * t); }));
  });

  it.each([["equal", 0, 1], ["notEqual", 1, 0], ["lessThan", 1, 0], ["greaterThan", 0, 0], ["lessOrEqual", 1, 1], ["greaterOrEqual", 0, 1], ["and", 1, 1], ["or", 1, 1], ["xor", 0, 0]] as const)(
    "Condition's %s test gives %i for 1 and 2, and %i for 2 and 2", (test, different, same) => {
      expectValues(value("float", [["node", "logic.condition", { test, "default:a": [1], "default:b": [2] }]], []), [different]);
      expectValues(value("float", [["node", "logic.condition", { test, "default:a": [2], "default:b": [2] }]], []), [same]);
    });

  it("computes Modulo, Power, Length, Dot Product, Distance and Normalized Lerp", () => {
    const float = (type: string, properties: Record<string, unknown>) => value("float", [["node", type, properties]], []);
    expectValues(float("math.mod", { "default:a": [-7], "default:b": [3] }), [-1]);
    expectValues(float("math.pow", { "default:base": [3], "default:exponent": [2] }), [9]);
    expectValues(float("vector.length", { "default:value": [3, 4, 12] }), [13]);
    expectValues(float("vector.dot", { "default:a": [1, 2, 3], "default:b": [4, 5, 6] }), [32]);
    expectValues(float("vector.distance", { "default:a": [1, 2, 3], "default:b": [4, 6, 3] }), [5]);
    expectValues(value("vec3", [["node", "math.nlerp", { "default:a": [3, 0, 0], "default:b": [0, 3, 0] }]], []), [Math.SQRT1_2, Math.SQRT1_2, 0]);
  });

  it("splits every width with 0 for what it lacks, and combines three", () => {
    for (const type of ["vec2", "vec3", "color"] as const) {
      ["x", "y", "z", "w"].forEach((pin, index) =>
        expectValues(value("float", [constant("in", type, A), ["node", "vector.split"]], [["in", "out", "node", "value"]], ["node", pin]), [index < WIDTH[type] ? A[index]! : 0]));
    }
    const parts = Object.fromEntries(["x", "y", "z", "w"].map((pin, index) => [`default:${pin}`, [A[index]!]]));
    for (const [pin, type] of [["xy", "vec2"], ["xyz", "vec3"], ["color", "color"]] as const) {
      expectValues(value(type, [["node", "vector.combine", parts]], [], ["node", pin]), A.slice(0, WIDTH[type]));
    }
  });
});

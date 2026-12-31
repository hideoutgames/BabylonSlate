import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, type MaterialDomain } from "@haptic/shader-graph";
import { CHANNEL_FORMULAS, FormulaBlock, ifFormula, type Formula } from "./formula-block";
import { compileMaterialPlan } from "./material-compiler";

const dispose: Array<() => void> = [];
afterEach(() => { while (dispose.length) dispose.pop()!(); });

/** A formula's GLSL over Floats, which reads the same in JavaScript given the functions it calls. */
function evaluate(formula: Formula, ...values: number[]): number {
  const names = values.map((_, index) => `v${index}`);
  const step = (edge: number, value: number) => (value < edge ? 0 : 1), mix = (a: number, b: number, t: number) => a * (1 - t) + b * t;
  return new Function(...names, "step", "mix", "log", "abs", "min", "max", `return ${formula(...names)};`)(...values, step, mix, Math.log, Math.abs, Math.min, Math.max) as number;
}

describe("channel formulas", () => {
  it.each([
    ["math.log10", [1000], 3],
    ["math.log10", [0.01], -2],
    ["math.biasScale", [-1, 1, 0.5], 0],
    ["math.biasScale", [3, -1, 0.25], 0.5],
  ] as const)("%s of %j is %d", (type, values, expected) => {
    expect(evaluate(CHANNEL_FORMULAS[type].formula, ...values)).toBeCloseTo(expected, 6);
  });
});

describe("If", () => {
  it("takes A = B within 0.00001, and gives A > B there when nothing sets A = B", () => {
    const pick = (a: number, b: number) => evaluate(ifFormula(true), a, b, 1, 2, 3);
    expect([pick(2, 1), pick(1, 1), pick(1.000005, 1), pick(0.999995, 1), pick(1, 2)]).toEqual([1, 2, 2, 2, 3]);
    const without = (a: number, b: number) => evaluate(ifFormula(false), a, b, 1, 3);
    expect([without(2, 1), without(1, 1), without(1, 2)]).toEqual([1, 1, 3]);
  });
});

/** Compiles `type` with its first generic or vector pin wired to a constant `width` wide and its output on Emissive or Color. */
async function compile(type: string, domain: MaterialDomain, output: string, wired?: string, twice = false) {
  const engine = new NullEngine(), scene = new Scene(engine);
  dispose.push(() => { scene.dispose(); engine.dispose(); });
  const doc = createDefaultMaterialDocument("Node", domain);
  doc.edges = [];
  const add = (id: string, nodeType: string, properties = {}) => doc.nodes.push({ id, type: nodeType, position: { x: 0, y: 0 }, properties });
  const wire = (source: string, pin: string, target: string, targetPin: string) =>
    doc.edges.push({ id: `${source}-${target}`, sourceNodeId: source, sourcePinId: pin, targetNodeId: target, targetPinId: targetPin });
  add("node", type);
  if (wired) { add("wide", "param.vec3", { name: "Wide", value: [0.2, 0.4, 0.6] }); wire("wide", "out", "node", wired); }
  if (twice) { add("again", type); wire("node", output, "again", wired!); }
  wire(twice ? "again" : "node", output, "output", domain === "postProcess" ? "color" : "emissive");
  const plan = lowerMaterialDocument(doc);
  if (!plan.ok) throw new Error(JSON.stringify(plan.diagnostics));
  const result = compileMaterialPlan(plan.plan, { scene, name: "node" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  dispose.push(result.dispose);
  expect(await result.ready).toEqual([]);
  return result.material;
}

describe("nodes of one formula", () => {
  it.each([...Object.entries(CHANNEL_FORMULAS).map(([type, { pins }]) => [type, pins[0]!] as const), ["logic.if", "less"] as const])(
    "builds %s at the width wired into it, in a Post-Process pass", async (type, pin) => {
      const material = await compile(type, "postProcess", "out", pin);
      const [block] = material.attachedBlocks.filter((entry) => entry instanceof FormulaBlock);
      const variable = block!.outputs[0]!.associatedVariableName;
      expect(material.compiledShaders).toMatch(new RegExp(`vec3 ${variable} = `));
      // GLSL keeps these words, which this engine's compiler does not check.
      expect(variable).not.toMatch(/^(in|out|inout|sample|input|output|filter|common|partition|active)$/);
    });
});

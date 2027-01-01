import { afterEach, describe, expect, it, vi } from "vitest";
import { Effect } from "@babylonjs/core/Materials/effect";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialNodeDefinition, materialPinDefaultPropertyKey, type MaterialDomain } from "@haptic/shader-graph";
import { CHANNEL_FORMULAS, DIVIDE_FORMULA, FormulaBlock, ifFormula, type Formula } from "./formula-block";
import { compileMaterialPlan } from "./material-compiler";
import { setMeshFileMatrix } from "./mesh-file-axes";
import { MeshAxesBlock, TwoSidedSignBlock } from "./mesh-frame-blocks";
import { createBumpOffset, createSpaceTransform } from "./space-transform-blocks";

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
    ["color.blendColorBurn", [0.8, 0.25], 0.2],
    ["color.blendColorBurn", [1, 0], 1],
    ["color.blendColorDodge", [0.2, 0.75], 0.8],
    ["color.blendColorDodge", [0, 1], 0],
    ["color.blendDifference", [0.2, 0.75], 0.55],
    ["color.blendExclusion", [0.2, 0.75], 0.65],
    ["color.blendHardLight", [0.2, 0.25], 0.1],
    ["color.blendHardLight", [0.2, 0.75], 0.6],
    ["color.blendSoftLight", [0.2, 0.25], 0.15],
    ["color.blendSoftLight", [0.2, 0.75], 0.4],
    ["color.blendLinearBurn", [0.8, 0.75], 0.55],
    ["color.blendLinearLight", [0.2, 0.75], 0.7],
    ["color.blendPinLight", [0.8, 0.25], 0.5],
    ["color.blendPinLight", [0.2, 0.75], 0.5],
  ] as const)("%s of %j is %d", (type, values, expected) => {
    expect(evaluate(CHANNEL_FORMULAS[type].formula, ...values)).toBeCloseTo(expected, 6);
  });

  it("leaves Base as it is at the Blend each mode starts with", () => {
    for (const [type, { pins, formula }] of Object.entries(CHANNEL_FORMULAS)) {
      if (!type.startsWith("color.")) continue;
      expect(pins).toEqual(["base", "blend"]);
      const start = materialNodeDefinition(type)!.inputs.find((pin) => pin.id === "blend")!.defaultValue![0]!;
      for (const base of [0, 0.3, 0.7, 1]) expect(evaluate(formula, base, start), `${type} of ${base}`).toBeCloseTo(base, 6);
    }
  });
});

describe("Divide", () => {
  it("holds a divisor at 0.00001 or more, with its sign", () => {
    const divide = (a: number, b: number) => evaluate(DIVIDE_FORMULA, a, b);
    expect([divide(1, 4), divide(1, -4), divide(0, 0)]).toEqual([0.25, -0.25, 0]);
    expect([divide(1, 0), divide(1, 0.000001), divide(1, -0.000001)].map(Math.round)).toEqual([100_000, 100_000, -100_000]);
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
async function compile(type: string, domain: MaterialDomain, output: string, wired?: string, twice = false, pins: Record<string, number[]> = {}, properties: Record<string, unknown> = {}) {
  const engine = new NullEngine(), scene = new Scene(engine);
  dispose.push(() => { scene.dispose(); engine.dispose(); });
  const doc = createDefaultMaterialDocument("Node", domain);
  doc.edges = [];
  const add = (id: string, nodeType: string, properties = {}) => doc.nodes.push({ id, type: nodeType, position: { x: 0, y: 0 }, properties });
  const wire = (source: string, pin: string, target: string, targetPin: string) =>
    doc.edges.push({ id: `${source}-${target}`, sourceNodeId: source, sourcePinId: pin, targetNodeId: target, targetPinId: targetPin });
  add("node", type, { ...properties, ...Object.fromEntries(Object.entries(pins).map(([pin, value]) => [materialPinDefaultPropertyKey(pin), value])) });
  if (wired) { add("wide", "param.vec3", { name: "Wide", value: [0.2, 0.4, 0.6] }); wire("wide", "out", "node", wired); }
  if (twice) { add("again", type); wire("node", output, "again", wired!); }
  wire(twice ? "again" : "node", output, "output", domain === "postProcess" ? "color" : "emissive");
  const plan = lowerMaterialDocument(doc);
  if (!plan.ok) throw new Error(JSON.stringify(plan.diagnostics));
  const result = compileMaterialPlan(plan.plan, { scene, name: "node" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  dispose.push(result.dispose);
  expect(await result.ready).toEqual([]);
  return Object.assign(result.material, { programHash: plan.plan.programHash });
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

  it("gives Materials that differ in a literal divisor one program, 0 included", async () => {
    const [half, none] = [await compile("math.divide", "surface", "out", "a", false, { b: [2] }), await compile("math.divide", "surface", "out", "a", false, { b: [0] })];
    expect(none.programHash).toBe(half.programHash);
    expect(none.compiledShaders).toBe(half.compiledShaders);
  });

  it("declares the turn once for a Material that shifts two hues", async () => {
    const material = await compile("color.hueShift", "postProcess", "out", "color", true);
    expect(material.compiledShaders.split("vec3 hapticRotateAboutAxis(").length - 1).toBe(1);
  });

  it("works an object's axes out per vertex, where an instance has its own matrix, and its side per pixel", async () => {
    for (const [type, output] of [["input.objectOrientation", "up"], ["input.objectScale", "scale"], ["input.objectBounds", "extent"], ["input.objectRadius", "radius"]] as const) {
      const material = await compile(type, "surface", output);
      const block = material.attachedBlocks.find((entry): entry is MeshAxesBlock => entry instanceof MeshAxesBlock)!;
      const [vertex, fragment] = material.compiledShaders.split("// Fragment shader") as [string, string];
      const assigned = `${block[output].associatedVariableName} = `;
      expect([vertex.includes(assigned), fragment.includes(`world[`)], type).toEqual([true, false]);
    }
    const material = await compile("input.twoSidedSign", "surface", "sign");
    expect(material.attachedBlocks.some((entry) => entry instanceof TwoSidedSignBlock)).toBe(true);
  });

  it.each([["surface", ["tangent", "local", "world", "view"]], ["landscape", ["tangent", "local", "world", "view"]], ["decal", ["tangent", "local", "world", "view"]], ["postProcess", ["world", "view"]]] as const)(
    "builds a Vector Transform between any two spaces of a %s Material", async (domain, spaces) => {
      for (const source of spaces) for (const destination of spaces) {
        const material = await compile("space.transformVector", domain, "out", undefined, false, {}, { source, destination });
        const [vertex, fragment] = material.compiledShaders.split("// Fragment shader") as [string, string];
        // What a component is in the world is its instance's to say, in the vertex stage; a Decal says it per pixel.
        const local = (source === "local" || destination === "local") && source !== destination && domain !== "decal";
        expect([vertex.includes("componentAxes"), fragment.includes("componentAxes")], `${source} to ${destination}`).toEqual([local, false]);
      }
    });

  it("says which of the surface and the camera a Material lacks for a change of space", () => {
    const build = (source: string, destination: string) => () => createSpaceTransform("turn", { type: "space.transformVector", properties: { source, destination } }, {}, () => ({ rows: [], blocks: [] }));
    expect(build("world", "view")).toThrow("no camera");
    expect(build("tangent", "world")).toThrow("no surface");
    expect(() => createBumpOffset("bump", {}, () => ({ rows: [] }))).toThrow("no surface");
  });

  it("reads the drawn mesh once, however many nodes of a Material ask for its own space", async () => {
    const material = await compile("space.transformPosition", "surface", "out", "value", true, {}, { source: "world", destination: "local" });
    expect(material.attachedBlocks.filter((block) => block instanceof MeshAxesBlock)).toHaveLength(1);
  });

  it.each([["input.objectScale", "scale", "hapticFileAxes", ["0.010", "0.020"]], ["input.vertexPosition", "position", "hapticFileMatrix", ["100.000", "50.000"]]])("gives each mesh of a frozen Material its own file's matrix (%s)", async (type, output, uniform, expected) => {
    const material = await compile(type, "surface", output), scene = material.getScene();
    const meshes = ["one", "two"].map((name) => {
      const mesh = MeshBuilder.CreateBox(name, {}, scene);
      mesh.material = material;
      setMeshFileMatrix(mesh, Matrix.Scaling(name === "one" ? 100 : 50, 1, 1));
      return mesh;
    });
    for (const mesh of meshes) {
      await material.forceCompilationAsync(mesh);
      expect(material.isReadyForSubMesh(mesh, mesh.subMeshes![0]!)).toBe(true);
    }
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    material.freeze();
    const bound = new Map<string, Matrix>(), setMatrix = vi.spyOn(Effect.prototype, "setMatrix").mockImplementation(function (this: Effect, name, matrix) { bound.set(name, matrix as Matrix); return this; });
    const axes = meshes.map((mesh) => {
      material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes![0]!);
      return [...bound].find(([name]) => name.startsWith(uniform))?.[1].m[0]?.toFixed(3);
    });
    setMatrix.mockRestore();
    expect(axes).toEqual(expected);
  });
});

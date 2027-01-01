import { setSceneGameTimePaused, setSceneGameTimeRate } from "./scene-game-time";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { AddBlock } from "@babylonjs/core/Materials/Node/Blocks/addBlock";
import { ArcTan2Block } from "@babylonjs/core/Materials/Node/Blocks/arcTan2Block";
import { ClampBlock } from "@babylonjs/core/Materials/Node/Blocks/clampBlock";
import { Constants } from "@babylonjs/core/Engines/constants";
import { FragmentOutputBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/fragmentOutputBlock";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { MultiplyBlock } from "@babylonjs/core/Materials/Node/Blocks/multiplyBlock";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PrecisionDate } from "@babylonjs/core/Misc/precisionDate";
import { Scene } from "@babylonjs/core/scene";
import {
  TrigonometryBlock,
  TrigonometryBlockOperations,
} from "@babylonjs/core/Materials/Node/Blocks/trigonometryBlock";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VectorMergerBlock } from "@babylonjs/core/Materials/Node/Blocks/vectorMergerBlock";
import type { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import { CoverageClipBlock } from "./alpha-to-coverage";
import { createDefaultMaterialDocument, lowerMaterialDocument, newCustomGlslProperties, type MaterialDocument } from "@haptic/shader-graph";
import { compileMaterialPlan } from "./material-compiler";
import { nodeBlockName } from "./test-support/material-node-blocks";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { ImageSourceBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/imageSourceBlock";

const dispose: Array<() => void> = [];
afterEach(() => { while (dispose.length) dispose.pop()!(); vi.restoreAllMocks(); });

async function compile(doc: MaterialDocument, particlePreview = false, floatingOrigin = false) {
  const engine = new NullEngine();
  const scene = new Scene(engine, { useFloatingOrigin: floatingOrigin });
  dispose.push(() => { scene.dispose(); engine.dispose(); });
  const plan = lowerMaterialDocument(doc);
  if (!plan.ok) throw new Error(JSON.stringify(plan.diagnostics));
  const result = compileMaterialPlan(plan.plan, { scene, name: "contract", particlePreview });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  dispose.push(result.dispose);
  expect(await result.ready).toEqual([]);
  return result;
}

function node(doc: MaterialDocument, id: string, type: string, properties = {}) {
  doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
}
function wire(doc: MaterialDocument, source: string, sourcePin: string, target: string, targetPin: string) {
  doc.edges.push({ id: `${source}-${sourcePin}-${target}-${targetPin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin });
}

describe("material node contracts", () => {
  /** The operations of `start` and the Trigonometry blocks feeding it, nearest first, down to the first non-trig block. */
  function trigChain(start: NodeMaterialBlock | null): { operations: TrigonometryBlockOperations[]; source: NodeMaterialBlock | null } {
    const operations: TrigonometryBlockOperations[] = [];
    let block = start;
    while (block instanceof TrigonometryBlock) {
      operations.push(block.operation);
      block = block.input.connectedPoint?.ownerBlock ?? null;
    }
    return { operations, source: block };
  }
  const T = TrigonometryBlockOperations;
  it("rounds halves up, which GLSL's round leaves to the device", async () => {
    const doc = createDefaultMaterialDocument();
    node(doc, "round", "math.round", { "default:value": [2.5] });
    wire(doc, "round", "out", "output", "roughness");
    const result = await compile(doc);
    const { operations, source } = trigChain(result.material.getBlockByName(nodeBlockName(doc, "round")));
    expect(operations).toEqual([T.Floor]);
    expect(source).toBeInstanceOf(AddBlock);
    expect(((source as AddBlock).right.connectedPoint!.ownerBlock as InputBlock).value).toBe(0.5);
  });

  it.each([
    ["math.sinDegrees", [T.Sin, T.Radians]],
    ["math.cosDegrees", [T.Cos, T.Radians]],
    ["math.tanDegrees", [T.Tan, T.Radians]],
    ["math.asinDegrees", [T.Degrees, T.ArcSin]],
    ["math.acosDegrees", [T.Degrees, T.ArcCos]],
    ["math.atanDegrees", [T.Degrees, T.ArcTan]],
  ] as const)("compiles %s as the radian operation behind a unit conversion", async (type, expected) => {
    const doc = createDefaultMaterialDocument();
    node(doc, "trig", type, { "default:value": [0.5] });
    wire(doc, "trig", "out", "output", "roughness");
    const result = await compile(doc);
    const chain = trigChain(result.material.getBlockByName(nodeBlockName(doc, "trig")));
    expect(chain.operations).toEqual(expected);
    expect(chain.source).toBeInstanceOf(InputBlock);
  });
  it("compiles Arctangent 2 (Degrees) per component as Atan2 then Radians to Degrees", async () => {
    const doc = createDefaultMaterialDocument();
    node(doc, "direction", "input.worldNormal");
    node(doc, "angle", "math.atan2Degrees");
    wire(doc, "direction", "normal", "angle", "y");
    wire(doc, "angle", "out", "output", "emissive");
    const result = await compile(doc);
    const conversions = result.material.attachedBlocks.filter((block): block is TrigonometryBlock =>
      block instanceof TrigonometryBlock && block.input.connectedPoint?.ownerBlock instanceof ArcTan2Block);
    expect(conversions.map((block) => block.operation)).toEqual([T.Degrees, T.Degrees, T.Degrees]);
  });
  /**
   * The value at `point`, evaluated over the compiled blocks feeding it with each block's GLSL (componentwise, a Float
   * operand filling every component). Covers the blocks Truncate, Modulo and Sphere Mask compose.
   */
  function evaluate(point: NodeMaterialConnectionPoint): number[] {
    const block = point.ownerBlock;
    const input = (index: number) => evaluate(block.inputs[index]!.connectedPoint!);
    const each = (combine: (a: number, b: number) => number) => {
      const [a, b] = [input(0), input(1)];
      return Array.from({ length: Math.max(a.length, b.length) }, (_, index) => combine(a[index] ?? a[0]!, b[index] ?? b[0]!));
    };
    if (block instanceof InputBlock) {
      const held = block.value as number | { asArray(): number[] };
      return typeof held === "number" ? [held] : held.asArray();
    }
    if (block instanceof TrigonometryBlock) {
      const operation = { [T.Abs]: Math.abs, [T.Floor]: Math.floor, [T.Sign]: Math.sign }[block.operation as number];
      if (!operation) throw new Error(`No evaluation for Trigonometry operation ${block.operation}`);
      return input(0).map(operation);
    }
    if (block instanceof ClampBlock) return input(0).map((value) => Math.min(Math.max(value, block.minimum), block.maximum));
    switch (block.getClassName()) {
      case "SubtractBlock": return each((a, b) => a - b);
      case "MultiplyBlock": return each((a, b) => a * b);
      case "DivideBlock": return each((a, b) => a / b);
      case "MaxBlock": return each(Math.max);
      case "AddBlock": return each((a, b) => a + b);
      case "ModBlock": return each((a, b) => a - b * Math.floor(a / b));
      case "OneMinusBlock": return input(0).map((value) => 1 - value);
      case "DistanceBlock": return [Math.hypot(...each((a, b) => a - b))];
    }
    throw new Error(`No evaluation for ${block.getClassName()}`);
  }

  it.each([
    [[2.7], [2]],
    [[-2.7], [-2]],
    [[-0.5], [0]],
    [[3], [3]],
    [[-3], [-3]],
    [[2.7, -2.7, -0.5], [2, -2, 0]],
  ])("truncates %j toward zero to %j", async (value, expected) => {
    const doc = createDefaultMaterialDocument();
    node(doc, "value", value.length === 1 ? "const.float" : "const.vec3", { value });
    node(doc, "truncate", "math.truncate");
    wire(doc, "value", "out", "truncate", "value");
    wire(doc, "truncate", "out", "output", "emissive");
    const result = await compile(doc);
    const block = result.material.getBlockByName(nodeBlockName(doc, "truncate"))!;
    const actual = evaluate(block.outputs[0]!);
    expect(actual).toHaveLength(expected.length);
    actual.forEach((component, index) => expect(component).toBeCloseTo(expected[index]!, 12));
  });

  // As the Class graph's Modulo: the sign of A, and 0 for a B of 0.
  it.each([
    [[5], [3], [2]],
    [[-5], [3], [-2]],
    [[5], [-3], [2]],
    [[-5], [-3], [-2]],
    [[5.5], [2], [1.5]],
    [[1], [0], [0]],
    [[0], [0], [0]],
    [[-5, 5, 5], [3, 0, -3], [-2, 0, 2]],
  ])("takes %j modulo %j as %j", async (a, b, expected) => {
    const doc = createDefaultMaterialDocument();
    for (const [id, value] of [["a", a], ["b", b]] as const) {
      node(doc, id, value.length === 1 ? "const.float" : "const.vec3", { value });
      wire(doc, id, "out", "mod", id);
    }
    node(doc, "mod", "math.mod");
    wire(doc, "mod", "out", "output", "emissive");
    const result = await compile(doc);
    const actual = evaluate(result.material.getBlockByName(nodeBlockName(doc, "mod"))!.outputs[0]!);
    expect(actual).toHaveLength(expected.length);
    actual.forEach((component, index) => expect(component).toBeCloseTo(expected[index]!, 12));
  });

  it("compiles Truncate as the sign of the value times the floor of its absolute value", async () => {
    const doc = createDefaultMaterialDocument();
    node(doc, "time", "input.time");
    node(doc, "truncate", "math.truncate");
    wire(doc, "time", "time", "truncate", "value");
    wire(doc, "truncate", "out", "output", "emissive");
    const result = await compile(doc);
    const product = result.material.getBlockByName(nodeBlockName(doc, "truncate")) as MultiplyBlock;
    const sign = trigChain(product.left.connectedPoint!.ownerBlock);
    const floor = trigChain(product.right.connectedPoint!.ownerBlock);
    expect([sign.operations, floor.operations]).toEqual([[T.Sign], [T.Floor, T.Abs]]);
    // The one input reaches Sign and Abs directly, not through a pass-through block.
    expect([sign.source?.name, floor.source?.name]).toEqual([nodeBlockName(doc, "time"), nodeBlockName(doc, "time")]);
  });

  it.each([
    // [A, Radius, Hardness, Mask] with B at the origin: saturate((1 - |A| / Radius) / (1 - Hardness)).
    [[0, 0], 0.5, 0.5, 1],
    [[0.15, 0.2], 0.5, 0.5, 1],
    [[0.3, 0], 0.5, 0.5, 0.8],
    [[0.3, 0.4], 0.5, 0.5, 0],
    [[0.6, 0.8], 0.5, 0.5, 0],
    [[0.15, 0.2], 0.5, 0, 0.5],
    [[0.3, 0.399], 0.5, 1, 1],
    [[0.36, 0.48], 0.5, 1, 0],
    [[0, 0], 0, 0.5, 1],
    [[0.1, 0], 0, 0.5, 0],
    [[-0.4], 0.5, 0, 0.2],
    [[0.2, 0, 0, 0], 1, 0, 0.8],
  ])("masks A = %j with Radius %d and Hardness %d to %d", async (a, radius, hardness, expected) => {
    const doc = createDefaultMaterialDocument();
    node(doc, "a", a.length === 1 ? "const.float" : a.length === 2 ? "const.vec2" : "const.vec4", { value: a });
    node(doc, "mask", "math.sphereMask", { "default:radius": [radius], "default:hardness": [hardness] });
    wire(doc, "a", "out", "mask", "a");
    wire(doc, "mask", "out", "output", "roughness");
    const result = await compile(doc);
    const [mask] = evaluate(result.material.getBlockByName(nodeBlockName(doc, "mask"))!.outputs[0]!);
    expect(mask).toBeCloseTo(expected, 9);
  });

  it("compiles Sphere Mask over the distance between A and B, measuring a Float pair by its absolute difference", async () => {
    for (const [source, pin] of [["input.uv", "uv"], ["input.time", "time"]] as const) {
      const doc = createDefaultMaterialDocument();
      node(doc, "source", source);
      node(doc, "mask", "math.sphereMask");
      wire(doc, "source", pin, "mask", "a");
      wire(doc, "mask", "out", "output", "roughness");
      const result = await compile(doc);
      const clamp = result.material.getBlockByName(nodeBlockName(doc, "mask")) as ClampBlock;
      expect([clamp.minimum, clamp.maximum]).toEqual([0, 1]);
      const scaled = clamp.value.connectedPoint!.ownerBlock;
      const inside = scaled.inputs[0]!.connectedPoint!.ownerBlock;
      const ratio = inside.inputs[0]!.connectedPoint!.ownerBlock;
      const distance = ratio.inputs[0]!.connectedPoint!.ownerBlock;
      expect([scaled.getClassName(), inside.getClassName(), ratio.getClassName()]).toEqual(["DivideBlock", "OneMinusBlock", "DivideBlock"]);
      expect(distance.getClassName()).toBe(source === "input.uv" ? "DistanceBlock" : "TrigonometryBlock");
    }
  });
  it.each([["color.desaturate", "out"], ["shading.normalMap", "normal"]])("builds a %s whose inputs are all unwired", async (type, output) => {
    const doc = createDefaultMaterialDocument();
    node(doc, "lone", type);
    wire(doc, "lone", output, "output", "emissive");
    // Babylon refuses to build a block whose required input has neither a wire nor a default.
    expect((await compile(doc)).ok).toBe(true);
  });
  it("compiles One Minus as Babylon's block on the wired value", async () => {
    const doc = createDefaultMaterialDocument();
    node(doc, "time", "input.time");
    node(doc, "invert", "math.oneMinus");
    wire(doc, "time", "time", "invert", "value");
    wire(doc, "invert", "out", "output", "emissive");
    const result = await compile(doc);
    const block = result.material.attachedBlocks.find((entry) => entry.getClassName() === "OneMinusBlock")!;
    expect(block.inputs[0]!.connectedPoint?.ownerBlock.name).toBe(nodeBlockName(doc, "time"));
  });
  it("writes Gradient stop colours in linear space, as a Color node of the same picked colour is", async () => {
    const doc = createDefaultMaterialDocument();
    node(doc, "ramp", "color.gradient", { stops: [{ position: 0, color: [0.5, 0.5, 0.5] }, { position: 1, color: [1, 0, 0] }] });
    wire(doc, "ramp", "out", "output", "emissive");
    const result = await compile(doc);
    const block = result.material.getBlockByName(nodeBlockName(doc, "ramp")) as unknown as { colorSteps: Array<{ step: number; color: { r: number; g: number; b: number } }> };

    // sRGB 0.5 is about 0.214 linear; the ends of the range are unchanged.
    expect(block.colorSteps.map((stop) => stop.step)).toEqual([0, 1]);
    expect(block.colorSteps[0]!.color.r).toBeCloseTo(0.214, 3);
    expect(block.colorSteps[1]!.color.r).toBeCloseTo(1, 6);
    expect(block.colorSteps[1]!.color.g).toBe(0);
  });
  it.each([["noise.perlin", "out", "seed"], ["noise.worley", "f1", "seed"], ["noise.levels", "out", "position"], ["noise.vector", "xyz", "position"]])("feeds an unwired %s the mesh UV, so it shows a pattern instead of one flat value", async (type, output, pin) => {
    const doc = createDefaultMaterialDocument();
    node(doc, "noise", type);
    wire(doc, "noise", output, "output", "emissive");
    const result = await compile(doc);
    const noise = result.material.getBlockByName(nodeBlockName(doc, "noise"))!;
    const seed = noise.getInputByName(pin)!.connectedPoint!.ownerBlock as VectorMergerBlock;
    expect(seed).toBeInstanceOf(VectorMergerBlock);
    // The compiler wired its UV into the pair of channels the noise reads.
    expect(seed.xyIn.isConnected).toBe(true);
  });
  it.each(["uv", "height"])("keeps Landscape %s anchored to absolute scene coordinates when the render origin moves", async (kind) => {
    const doc = createDefaultMaterialDocument("Terrain", "landscape");
    doc.edges = [];
    node(doc, "coordinate", `landscape.${kind}`);
    wire(doc, "coordinate", kind, "output", "emissive");
    const result = await compile(doc, false, true);
    const origin = result.material.getBlockByName("hapticFloatingOrigin") as InputBlock;
    expect(origin).toBeDefined();
    expect(origin.output.endpoints.length).toBeGreaterThan(0);
    expect(result.material.compiledShaders).toContain(origin.associatedVariableName);
    const scene = result.material.getScene();
    scene.floatingOriginOffset.copyFromFloats(1000, 20, -300);
    expect(origin.valueCallback?.()).toEqual(new Vector3(1000, 20, -300));
    scene.floatingOriginOffset.copyFromFloats(1001, 22, -301);
    expect(origin.valueCallback?.()).toEqual(new Vector3(1001, 22, -301));
  });

  it.each(["layer1", "layer2", "layer3", "layer4"])("compiles Landscape coordinates, height, slope and painted %s into a surface", async (layer) => {
    const doc = createDefaultMaterialDocument("Terrain", "landscape");
    doc.edges = [];
    for (const type of ["uv", "height", "slope", "layers"]) node(doc, type, `landscape.${type}`);
    node(doc, "blend", "math.mix");
    node(doc, "noise", "noise.perlin");
    wire(doc, "uv", "uv", "noise", "coordinates");
    wire(doc, "noise", "out", "blend", "b");
    wire(doc, "baseColor", "out", "blend", "a");
    wire(doc, "layers", layer, "blend", "alpha");
    wire(doc, "blend", "out", "output", "baseColor");
    wire(doc, "height", "height", "output", "worldPositionOffset");
    wire(doc, "slope", "slope", "output", "roughness");
    const result = await compile(doc);
    expect(result.material.compiledShaders).toContain("color");
  });

  for (const domain of ["surface", "postProcess", "particle", "portal"] as const) {
    it.each(["perlin", "voronoi", "worley"])(`compiles every %s noise output in ${domain}`, async (kind) => {
      const doc = createDefaultMaterialDocument("Noise", domain);
      doc.edges = [];
      node(doc, "noise", `noise.${kind}`);
      node(doc, "channels", "vector.combine");
      if (kind === "worley") {
        node(doc, "distanceLength", "vector.length");
        wire(doc, "noise", "out", "distanceLength", "value");
        wire(doc, "distanceLength", "out", "channels", "x");
        wire(doc, "noise", "f1", "channels", "y");
        wire(doc, "noise", "f2", "channels", "z");
      } else {
        wire(doc, "noise", "out", "channels", "x");
        if (kind === "voronoi") wire(doc, "noise", "cells", "channels", "y");
        else {
          node(doc, "secondNoise", "noise.perlin", { "default:coordinates": [1, 2, 3] });
          wire(doc, "secondNoise", "out", "channels", "y");
        }
      }
      const lit = domain === "surface" || domain === "portal";
      wire(doc, "channels", lit ? "xyz" : "xyzw", "output", lit ? "emissive" : "color");
      // Noise is legal in the vertex stage too; sharing one operation between
      // displacement and color must not break Babylon's stage realization.
      if (domain === "surface") wire(doc, "channels", "xyz", "output", "worldPositionOffset");
      const result = await compile(doc);
      const block = result.material.getBlockByName(nodeBlockName(doc, "noise"))!;
      expect(block.getInputByName("seed")?.isConnected).toBe(true);
      if (kind === "voronoi") {
        expect(block.getInputByName("density")?.connectedPoint?.ownerBlock).toHaveProperty("value", 5);
        expect(block.getInputByName("offset")?.connectedPoint?.ownerBlock).toHaveProperty("value", 0);
      } else if (kind === "worley") {
        expect(block.getInputByName("jitter")?.connectedPoint?.ownerBlock).toHaveProperty("value", 1);
      }
    });
  }

  it.each(["masked", "translucent"] as const)("builds a node all three Portal Output pins read once, in the pixel stage, under %s", async (blendMode) => {
    const doc = { ...createDefaultMaterialDocument("Rift", "portal"), blendMode };
    doc.edges = [];
    node(doc, "uv", "input.uv");
    node(doc, "ripple", "noise.perlin");
    node(doc, "shift", "vector.combine");
    wire(doc, "uv", "uv", "ripple", "coordinates");
    for (const axis of ["x", "y", "z"]) wire(doc, "ripple", "out", "shift", axis);
    wire(doc, "ripple", "out", "output", "mask");
    wire(doc, "shift", "xyz", "output", "emissive");
    wire(doc, "shift", "xy", "output", "offset");
    const { material } = await compile(doc);
    const [vertex, fragment] = material.compiledShaders.split("// Fragment shader");
    const calls = (source: string) => source.slice(source.indexOf("void main")).match(/perlin\w*\(/gi) ?? [];
    expect([calls(vertex!).length, calls(fragment!).length]).toEqual([0, 1]);
  });

  it.each([
    ["math.atan2", ["y", "x"]],
    ["math.step", ["edge", "value"]],
    ["math.smoothstep", ["edgeA", "edgeB", "value"]],
    ["math.remap", ["value", "fromMin", "fromMax", "toMin", "toMax"]],
    ["vector.reflect", ["incident", "normal"]],
  ] as const)("compiles mixed widths through every generic input of %s", async (type, pins) => {
    const doc = createDefaultMaterialDocument("Generic Numeric", "postProcess");
    node(doc, "wide", "const.vec4", { value: [0.2, 0.4, 0.6, 0.8] });
    node(doc, "scalar", "param.float", { name: "Value", value: [0.5] });
    node(doc, "operation", type);
    doc.edges = [];
    pins.forEach((pin, index) => wire(doc, index === 0 ? "wide" : "scalar", "out", "operation", pin));
    wire(doc, "operation", "out", "output", "color");
    const result = await compile(doc);
    expect(result.setParameter("Value", { kind: "float", value: 0.75 })).toBe(true);
  });

  it.each([
    ["vector.dot", ["a", "b"]],
    ["vector.distance", ["a", "b"]],
    ["vector.length", ["value"]],
    ["vector.normalize", ["value"]],
    ["vector.reflect", ["incident", "normal"]],
  ] as const)("compiles Float inputs through %s", async (type, pins) => {
    const doc = createDefaultMaterialDocument("Scalar Vector", "postProcess");
    node(doc, "scalar", "const.float", { value: [0.5] });
    node(doc, "operation", type);
    doc.edges = [];
    pins.forEach((pin) => wire(doc, "scalar", "out", "operation", pin));
    wire(doc, "operation", "out", "output", "color");
    await compile(doc);
  });

  it("keeps a widened Float parameter live and broadcasts it into every channel", async () => {
    const doc = createDefaultMaterialDocument("Numeric", "postProcess");
    node(doc, "source", "param.float", { name: "Value", value: [0.25] });
    doc.edges = [];
    wire(doc, "source", "out", "output", "color");
    const result = await compile(doc);
    const fragment = result.material.attachedBlocks.find((block): block is FragmentOutputBlock => block instanceof FragmentOutputBlock)!;
    const merge = fragment.rgba.connectedPoint!.ownerBlock as VectorMergerBlock;
    expect(merge).toBeInstanceOf(VectorMergerBlock);
    const source = merge.x.connectedPoint!.ownerBlock as InputBlock;
    for (const channel of [merge.y, merge.z, merge.w]) {
      expect(channel.connectedPoint!.ownerBlock).toBe(source);
    }
    expect(source.value).toBe(0.25);
    expect(result.setParameter("Value", { kind: "float", value: 0.75 })).toBe(true);
    expect(source.value).toBe(0.75);
  });
  it("keeps different Custom GLSL bodies distinct when numeric node IDs sanitize alike", async () => {
    const doc = createDefaultMaterialDocument();
    doc.shadingModel = "unlit";
    doc.edges = [];
    for (const [index, id] of ["custom.glsl-123", "custom.glsl-456"].entries()) {
      node(doc, id, "custom.glsl", { ...newCustomGlslProperties(), body: index === 0 ? "return A + B;" : "return A - B;" });
      wire(doc, "baseColor", "out", id, "a");
      wire(doc, id, "out", "output", index === 0 ? "baseColor" : "emissive");
    }
    const result = await compile(doc);
    expect(result.material.compiledShaders).toContain("return A + B;");
    expect(result.material.compiledShaders).toContain("return A - B;");
  });

  it("builds distinct legal texture samplers from editor-generated numeric node IDs", async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    dispose.push(() => { scene.dispose(); engine.dispose(); });
    const textures = [new Texture(null, scene), new Texture(null, scene)];
    for (const texture of textures) vi.spyOn(texture, "isReady").mockReturnValue(true);
    const doc = createDefaultMaterialDocument();
    doc.shadingModel = "unlit";
    // Translucent, so the Opacity parameter is in the program (an Opaque surface leaves Opacity out).
    doc.blendMode = "translucent";
    doc.edges = [];
    for (const [index, id] of ["texture.sample-123", "texture.sample-456"].entries()) {
      node(doc, id, "texture.sample", { textureGuid: `image-${index}` });
      wire(doc, id, "rgb", "output", index === 0 ? "baseColor" : "emissive");
    }
    node(doc, "param.float-123_456", "param.float", { name: "Opacity", value: 0.5 });
    wire(doc, "param.float-123_456", "out", "output", "opacity");
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const result = compileMaterialPlan(lowered.plan, {
      scene, name: "generated-ids", resolveTexture: (guid) => textures[Number(guid.slice(-1))]!,
    });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    dispose.push(result.dispose);
    expect(await result.ready).toEqual([]);
    const sources = result.material.attachedBlocks.filter((block): block is ImageSourceBlock => block instanceof ImageSourceBlock);
    expect(sources).toHaveLength(2);
    expect(new Set(sources.map((block) => block.samplerName)).size).toBe(2);
    expect(new Set(sources.map((block) => block.texture))).toEqual(new Set(textures));
    for (const block of sources) {
      expect(block.samplerName).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/);
      expect(block.samplerName).not.toContain("__");
      expect(result.material.compiledShaders).toContain(`sampler2D ${block.samplerName}`);
    }
    const uniforms = result.material.compiledShaders.match(/\buniform\s+\w+\s+(\w+)/g) ?? [];
    expect(uniforms.length).toBeGreaterThan(0);
    expect(uniforms.every((uniform) => !uniform.includes("__"))).toBe(true);
    expect(result.setParameter("Opacity", { kind: "float", value: 0.75 })).toBe(true);
    expect(result.material.attachedBlocks.some((block) => (block as { value?: unknown }).value === 0.75)).toBe(true);
  });

  it.each(["parameter", "inline", "forwarded"])("compiles and binds a %s texture sampler for custom UV sampling", async (source) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    dispose.push(() => { scene.dispose(); engine.dispose(); });
    const texture = new Texture(null, scene);
    vi.spyOn(texture, "isReady").mockReturnValue(true);
    const doc = createDefaultMaterialDocument();
    node(doc, "custom", "custom.glsl", {
      inputs: [{ id: "image", name: "Albedo", type: "texture" }, { id: "uv", name: "UV", type: "vec2" }],
      outputs: [{ id: "out", name: "Result", type: "vec3" }],
      body: "return texture2D(Albedo, UV * 2.0).rgb;",
    });
    if (source !== "inline") node(doc, "image", "param.texture", { name: "Image", textureGuid: "image" });
    if (source !== "parameter") {
      node(doc, "sample", "texture.sample", source === "inline" ? { textureGuid: "image" } : {});
      if (source === "forwarded") wire(doc, "image", "out", "sample", "texture");
    }
    wire(doc, source === "parameter" ? "image" : "sample", source === "parameter" ? "out" : "textureOut", "custom", "image");
    wire(doc, "custom", "out", "output", "emissive");
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const result = compileMaterialPlan(lowered.plan, { scene, name: "sampler", resolveTexture: () => texture });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    dispose.push(result.dispose);
    expect(await result.ready).toEqual([]);
    expect(result.material.compiledShaders).toContain("sampler2D Albedo");
    const sampler = result.material.getBlockByName(nodeBlockName(doc, "custom"))!.inputs[0]!.connectedPoint!.ownerBlock as ImageSourceBlock;
    expect(sampler.texture).toBe(texture);
    if (source !== "inline") {
      expect(result.setParameter("Image", { kind: "texture", textureAssetGuid: null })).toBe(true);
      expect(sampler.texture).not.toBe(texture);
      expect(sampler.texture?.getSize()).toMatchObject({ width: 1, height: 1 });
    }
  });
  it("advances Time when previews render without fresh engine frame deltas", async () => {
    const doc = createDefaultMaterialDocument();
    node(doc, "time", "input.time");
    node(doc, "sine", "math.sin");
    wire(doc, "time", "time", "sine", "value");
    wire(doc, "sine", "out", "output", "roughness");
    const result = await compile(doc);
    const scene = result.material.getScene();
    const engine = scene.getEngine();
    vi.spyOn(engine, "getDeltaTime").mockReturnValue(0);
    const clock = vi.spyOn(PrecisionDate, "Now", "get");
    new ArcRotateCamera("camera", 0, Math.PI / 4, 5, Vector3.Zero(), scene);
    const mesh = MeshBuilder.CreateSphere("preview", {}, scene);
    mesh.material = result.material;
    // Read the numeric shader input, including the previous seconds conversion.
    function scalar(point: NodeMaterialConnectionPoint): number {
      const block = point.ownerBlock;
      if (block instanceof InputBlock) return block.value as number;
      if (block instanceof MultiplyBlock) return scalar(block.left.connectedPoint!) * scalar(block.right.connectedPoint!);
      throw new Error(`Unexpected Time producer: ${block.getClassName()}`);
    }
    const time = result.material.getBlockByName(nodeBlockName(doc, "sine"))!.getInputByName("input")!.connectedPoint!;
    clock.mockReturnValue(engine.startTime + 250);
    scene.render();
    const before = scalar(time);
    clock.mockReturnValue(engine.startTime + 1250);
    scene.render();
    expect(scalar(time) - before).toBeCloseTo(1);
    const frozen = scalar(time);
    setSceneGameTimePaused(scene, true);
    clock.mockReturnValue(engine.startTime + 11250);
    scene.render(true, true);
    expect(scalar(time)).toBe(frozen);
    setSceneGameTimePaused(scene, false);
    clock.mockReturnValue(engine.startTime + 11500);
    scene.render();
    expect(scalar(time) - frozen).toBeCloseTo(0.25);
    // The game's speed: at a quarter for 2 s, held for 5 s, then twice as fast for 1 s, each from where Time stood.
    let last = scalar(time), real = 11500;
    for (const [rate, milliseconds, gone] of [[0.25, 2000, 0.5], [0, 5000, 0], [2, 1000, 2], [1, 500, 0.5]] as const) {
      setSceneGameTimeRate(scene, rate);
      clock.mockReturnValue(engine.startTime + (real += milliseconds));
      scene.render();
      expect(scalar(time) - last, `at ${rate}`).toBeCloseTo(gone);
      last = scalar(time);
    }
  });
  it.each(["a", "b"])("compiles animated normal displacement with Time on Multiply %s", async (timePin) => {
    const doc = createDefaultMaterialDocument();
    node(doc, "time", "input.time");
    node(doc, "sine", "math.sin");
    node(doc, "normal", "input.worldNormal");
    node(doc, "multiply", "math.multiply");
    wire(doc, "time", "time", "sine", "value");
    wire(doc, "sine", "out", "multiply", timePin);
    wire(doc, "normal", "normal", "multiply", timePin === "a" ? "b" : "a");
    wire(doc, "multiply", "out", "output", "worldPositionOffset");
    wire(doc, "multiply", "out", "output", "emissive");
    const result = await compile(doc);
    expect(result.material.compiledShaders).toContain("sin(");
    const scene = result.material.getScene();
    new ArcRotateCamera("camera", 0, Math.PI / 4, 5, Vector3.Zero(), scene);
    const mesh = MeshBuilder.CreateSphere("preview", {}, scene);
    mesh.material = result.material;
    scene.render();
    scene.render();
  });
  it("compiles World Normal in vertex displacement and fragment color", async () => {
    const doc = createDefaultMaterialDocument();
    node(doc, "normal", "input.worldNormal");
    wire(doc, "normal", "normal", "output", "worldPositionOffset");
    wire(doc, "normal", "normal", "output", "emissive");
    await compile(doc);
  });
  it.each(["input.vertexPosition", "input.vertexNormal"])("compiles local geometry %s", async (type) => {
    const doc = createDefaultMaterialDocument();
    node(doc, "geometry", type);
    wire(doc, "geometry", type.endsWith("Position") ? "position" : "normal", "output", "emissive");
    await compile(doc);
  });
  it("compiles particle preview as a mesh shader while preserving live Particle mode", async () => {
    const doc = createDefaultMaterialDocument("Particle", "particle");
    const preview = await compile(doc, true);
    const live = await compile(doc);
    expect(preview.material.mode).toBe(0);
    expect(live.material.mode).toBe(2);
    expect(preview.material.compiledShaders).not.toContain("particle_color");
  });
  it("compiles Camera Position for Post-Processing", async () => {
    const doc = createDefaultMaterialDocument("PP", "postProcess");
    node(doc, "camera", "input.cameraPosition");
    node(doc, "split", "vector.split");
    wire(doc, "camera", "position", "split", "value");
    // Camera information can drive any scalar effect parameter.
    node(doc, "color", "vector.combine");
    wire(doc, "split", "x", "color", "x");
    doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
    wire(doc, "color", "xyzw", "output", "color");
    await compile(doc);
  });
  it("compiles nonadjacent Component Mask channels in RGBA order", async () => {
    const doc = createDefaultMaterialDocument();
    node(doc, "value", "const.vec3", { value: [0.2, 0.5, 0.8] });
    node(doc, "mask", "vector.mask", { b: true });
    node(doc, "split-mask", "vector.split");
    wire(doc, "value", "out", "mask", "value");
    wire(doc, "mask", "out", "split-mask", "value");
    wire(doc, "split-mask", "y", "output", "roughness");
    const result = await compile(doc);
    const merge = result.material.getBlockByName(`${nodeBlockName(doc, "mask")}_merge`);
    expect(merge?.getInputByName("x")?.connectedPoint?.name).toBe("x");
    expect(merge?.getInputByName("y")?.connectedPoint?.name).toBe("z");
  });
  it("compiles a typed Custom GLSL return and an independently typed additional output", async () => {
    const doc = createDefaultMaterialDocument();
    node(doc, "custom", "custom.glsl", {
      inputs: [{ id: "uv", name: "UV", type: "vec2" }],
      outputs: [{ id: "out", name: "Result", type: "vec3" }, { id: "mask", name: "Mask", type: "float" }],
      body: "Mask = step(0.5, UV.x);\nreturn vec3(UV, Mask);",
    });
    wire(doc, "custom", "out", "output", "emissive");
    wire(doc, "custom", "mask", "output", "roughness");
    const result = await compile(doc);
    const source = result.material.compiledShaders;
    expect(source).toContain("out float Mask");
  });
  it("keeps dynamic Clamp bounds in the shader and exposes them to runtime setters", async () => {
    const doc = createDefaultMaterialDocument();
    node(doc, "minimum", "param.float", { name: "Minimum", value: [0.3] });
    node(doc, "maximum", "param.float", { name: "Maximum", value: [0.7] });
    node(doc, "clamp", "math.clamp", { "default:value": [0.5] });
    wire(doc, "minimum", "out", "clamp", "min");
    wire(doc, "maximum", "out", "clamp", "max");
    wire(doc, "clamp", "out", "output", "roughness");
    const result = await compile(doc);
    for (const id of ["minimum", "maximum"]) {
      const input = result.material.getBlockByName(nodeBlockName(doc, id)) as { output?: { hasEndpoints: boolean } } | null;
      expect(input?.output?.hasEndpoints).toBe(true);
    }
    expect(result.setParameter("Minimum", { kind: "float", value: 0.2 })).toBe(true);
  });

  it.each(["vector.refract", "logic.lessThan", "logic.equal"])("compiles ordinary Vector3 inputs for %s", async (type) => {
    const doc = createDefaultMaterialDocument();
    node(doc, "a", "const.vec3", { value: [0, 0, -1] });
    node(doc, "b", "const.vec3", { value: [0, 0, 1] });
    node(doc, "operation", type);
    wire(doc, "a", "out", "operation", type === "vector.refract" ? "incident" : "a");
    wire(doc, "b", "out", "operation", type === "vector.refract" ? "normal" : "b");
    wire(doc, "operation", "out", "output", "emissive");
    await compile(doc);
  });

  it.each(["pbr", "unlit"] as const)("uses an authored clip mask and additive blend on %s surfaces", async (shadingModel) => {
    const doc = createDefaultMaterialDocument();
    doc.shadingModel = shadingModel;
    doc.blendMode = "masked";
    doc.alphaCutoff = 0.23;
    node(doc, "mask", "const.float", { value: [0.1] });
    wire(doc, "mask", "out", "output", "alphaClip");
    const result = await compile(doc);
    const discard = result.material.getBlockByPredicate((block) => block instanceof CoverageClipBlock) as CoverageClipBlock;
    expect(discard?.value.connectedPoint?.ownerBlock.name).toBe(nodeBlockName(doc, "mask"));
    expect(result.material.getInputBlockByPredicate((block) => block.name.endsWith("_alphaCutoff"))?.value).toBe(0.23);
    // Masked clips and then draws solid: Opacity never reaches its alpha (the clip writes coverage itself).
    const fragment = result.material.getBlockByPredicate((block) => block instanceof FragmentOutputBlock) as FragmentOutputBlock;
    expect(fragment.a.isConnected).toBe(false);
    doc.blendMode = "additive";
    expect((await compile(doc)).material.alphaMode).toBe(Constants.ALPHA_ADD);
  });

  describe("User Interface nodes", () => {
    const uiDocument = () => createDefaultMaterialDocument("Widget", "ui");
    const replaceInto = (doc: MaterialDocument, source: string, sourcePin: string, targetPin: string) => {
      doc.edges = doc.edges.filter((edge) => !(edge.targetNodeId === "output" && edge.targetPinId === targetPin));
      wire(doc, source, sourcePin, "output", targetPin);
    };
    it.each(["elementUv", "elementSize", "elementPosition", "screenUv", "screenSize", "screenPosition"])(
      "compiles User Interface Input with only %s wired, building nothing for the others",
      async (pin) => {
        const doc = uiDocument();
        node(doc, "element", "input.ui");
        replaceInto(doc, "element", pin, "color");
        const shaders = (await compile(doc)).material.compiledShaders;
        // Element Size and Position derive from the UV's screen derivatives; the screen's size is a bound uniform, which
        // Screen Position reads too, to count its rows from the top.
        expect(shaders.includes("dFdx(")).toBe(pin === "elementSize" || pin === "elementPosition");
        expect(/uniform vec2 \w*screenSize/.test(shaders)).toBe(pin === "screenSize" || pin === "screenUv" || pin === "screenPosition");
        // A draw batch's clip reads the pixel too, under the batch's define alone (`DrawBatchClipBlock`).
        const own = shaders.replace(/#ifdef HAPTIC_BATCH\n[^#]*#endif/g, "");
        expect(own.includes("gl_FragCoord")).toBe(pin === "screenUv" || pin === "screenPosition");
      },
    );
    it.each([
      ["ui.roundedRectangle", "hapticUiRoundedRectangleDistance(", { radius: ["const.vec4", [4, 8, 12, 16]] }],
      ["ui.ellipse", "hapticUiEllipseDistance(", {}],
      ["ui.polygon", "hapticUiPolygonDistance(", { sides: ["param.float", [5]], radius: ["const.float", [6]], rotation: ["const.float", [15]] }],
      ["ui.star", "hapticUiStarDistance(", { points: ["param.float", [6]], innerRadius: ["const.float", [0.4]], rotation: ["const.float", [15]] }],
      ["ui.line", "hapticUiLineDistance(", { start: ["const.vec2", [10, 10]], end: ["param.vec2", [90, 30]], thickness: ["const.float", [6]] }],
    ] as const)("compiles %s unwired on the element's position and size, and wired, for each output", async (type, call, pins) => {
      for (const output of ["fill", "borderMask", "distance"]) {
        const unwired = uiDocument();
        node(unwired, "shape", type);
        replaceInto(unwired, "shape", output, "opacity");
        const shaders = (await compile(unwired)).material.compiledShaders;
        expect(shaders).toContain(call);
        expect(shaders).toContain("dFdx(");
        const wired = uiDocument();
        node(wired, "element", "input.ui");
        node(wired, "shape", type);
        node(wired, "width", "param.float", { name: "Border", value: [2] });
        wire(wired, "element", "elementPosition", "shape", "position");
        wire(wired, "width", "out", "shape", "border");
        if (type !== "ui.line") {
          node(wired, "size", "const.vec2", { value: [120, 40] });
          wire(wired, "size", "out", "shape", "size");
        }
        for (const [pin, [source, value]] of Object.entries(pins)) {
          node(wired, pin, source, { value, ...(source.startsWith("param.") ? { name: pin } : {}) });
          wire(wired, pin, "out", "shape", pin);
        }
        replaceInto(wired, "shape", output, "opacity");
        expect((await compile(wired)).material.compiledShaders).toContain(call);
      }
    });
    it.each([
      ["ui.linearProgress", "direction", "const.vec2", [0, 1], "hapticUiLinearProgress("],
      ["ui.radialProgress", "startAngle", "const.float", [90], "hapticUiRadialProgress("],
    ] as const)("compiles %s unwired on the element's UV, and wired", async (type, shaping, constant, value, call) => {
      const unwired = uiDocument();
      node(unwired, "progress", type);
      replaceInto(unwired, "progress", "mask", "opacity");
      expect((await compile(unwired)).material.compiledShaders).toContain(call);
      const wired = uiDocument();
      node(wired, "element", "input.ui");
      node(wired, "progress", type);
      node(wired, "amount", "param.float", { name: "Progress", value: [0.25] });
      node(wired, "shaping", constant, { value });
      wire(wired, "element", "screenUv", "progress", "uv");
      wire(wired, "amount", "out", "progress", "progress");
      wire(wired, "shaping", "out", "progress", shaping);
      replaceInto(wired, "progress", "mask", "opacity");
      expect((await compile(wired)).material.compiledShaders).toContain(call);
    });
  });
});

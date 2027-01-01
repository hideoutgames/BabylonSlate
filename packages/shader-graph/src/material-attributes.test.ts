import { describe, expect, it } from "vitest";
import type { QualityLevel } from "@haptic/core";
import { createDefaultMaterialDocument, createDefaultMaterialFunctionDocument, normalizeMaterialDocument, normalizeMaterialFunctionDocument, setMaterialDomain, type MaterialDocument, type MaterialFunctionDocument } from "./document";
import { lowerMaterialDocument } from "./lower";
import { MATERIAL_ATTRIBUTES, usesMaterialAttributes } from "./material-attributes";
import { setUseMaterialAttributes } from "./use-material-attributes";
import { buildMaterialParameterCatalog } from "./material-parameter-catalog";
import { isMaterialGenericInput, listUnconnectedMaterialPinDefaults } from "./pin-defaults";
import { materialNodePreviewDocument, materialNodePreviewOutputs } from "./node-preview";
import { hydrateMaterialGraphForEditor, materialGraphToSerialized, materialPinsAreCompatible } from "./serialize-material";
import { validateMaterialDocument, validateMaterialFunctionDocument } from "./validate";

type Graph = Pick<MaterialDocument, "nodes" | "edges">;
type Functions = Record<string, MaterialFunctionDocument>;
const node = (graph: Graph, id: string, type: string, properties: Record<string, unknown> = {}) => void graph.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
const wire = (graph: Graph, source: string, sourcePin: string, target: string, targetPin: string) =>
  void graph.edges.push({ id: `${source}.${sourcePin}-${target}.${targetPin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin });
/** A Material without a wire, whose output takes Material Attributes unless `direct`. */
function empty(direct = false): MaterialDocument {
  const doc = createDefaultMaterialDocument("Rock");
  doc.nodes = doc.nodes.filter(({ id }) => id === "output");
  doc.edges = [];
  if (!direct) doc.nodes[0]!.properties.useMaterialAttributes = true;
  return doc;
}
function planOf(doc: MaterialDocument, functions: Functions = {}, quality?: QualityLevel) {
  const lowered = lowerMaterialDocument(doc, { functions, quality });
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  return lowered.plan;
}
/** What the renderer and every cache know a plan by. */
const known = (plan: ReturnType<typeof planOf>) => [plan.hash, plan.programHash, plan.valueHash, plan.cost, plan.dependencies, plan.textures, plan.outputs, plan.outputFlags];
const errors = (doc: MaterialDocument, functions: Functions = {}) => validateMaterialDocument(doc, { functions }).filter(({ severity }) => severity === "error").map(({ code, nodeId, pinId }) => [code, nodeId, pinId]);

/** The parts of a surface: a picked color, a texture's red, a normal map, a parameter and a wave of the clock. */
function parts(graph: Graph, target: string): void {
  node(graph, "rust", "texture.sample", { textureGuid: "rust" });
  node(graph, "bumps", "texture.sample", { textureGuid: "bumps", colorSpace: "data" });
  node(graph, "map", "shading.normalMap");
  node(graph, "shine", "param.float", { name: "Shine", value: [0.2] });
  node(graph, "time", "input.time");
  node(graph, "wave", "math.sin");
  for (const [from, pin, to, into] of [["bumps", "rgb", "map", "packed"], ["time", "time", "wave", "value"], ["rust", "r", target, "metallic"], ["map", "normal", target, "normal"], ["shine", "out", target, "roughness"], ["wave", "out", target, "worldPositionOffset"]] as const)
    wire(graph, from, pin, to, into);
}
function direct(): MaterialDocument {
  const doc = empty(true);
  parts(doc, "output");
  doc.nodes[0]!.properties["default:baseColor"] = [0.5, 0.25, 0.1];
  return doc;
}
function made(): MaterialDocument {
  const doc = empty();
  node(doc, "make", "attributes.make", { "default:baseColor": [0.5, 0.25, 0.1] });
  parts(doc, "make");
  wire(doc, "make", "out", "output", "attributes");
  return doc;
}

describe("Material Attributes", () => {
  it("has the channels of Material Output, and a Material Output that takes them has that one input", () => {
    const pins = (doc: MaterialDocument) => hydrateMaterialGraphForEditor(materialGraphToSerialized(doc)).nodes.find(({ id }) => id === "output")!.data.__pins as { id: string; typeLabel: string }[];
    expect(pins(empty(true)).map(({ id }) => id)).toEqual(MATERIAL_ATTRIBUTES.map(({ id }) => id));
    expect(pins(empty())).toMatchObject([{ id: "attributes", typeLabel: "Attributes", type: { kind: "attributes" } }]);
  });

  it("compiles to what the Material is with every channel wired to its output by hand", () => {
    expect(known(planOf(made()))).toEqual(known(planOf(direct())));
    expect(errors(made())).toEqual([]);
    // Nothing wired: the Material's own defaults.
    expect(known(planOf(empty()))).toEqual(known(planOf(empty(true))));
    expect(buildMaterialParameterCatalog(new Map([["rock", made()]])).rock!.parameters).toEqual({ Shine: { kind: "float", value: 0.2 } });
  });

  it("is taken apart into the same channels again", () => {
    const doc = made();
    doc.nodes[0]!.properties = {};
    doc.edges.pop();
    node(doc, "break", "attributes.break");
    wire(doc, "make", "out", "break", "in");
    for (const pin of ["metallic", "normal", "roughness", "worldPositionOffset"]) wire(doc, "break", pin, "output", pin);
    const plan = planOf(doc), by = planOf(direct());
    for (const pin of ["metallic", "normal", "roughness", "worldPositionOffset"]) expect(plan.outputs[pin]).toEqual(by.outputs[pin]);
    // A channel nobody set is the default of the Material; a picked color is one still, and no longer the output's own.
    wire(doc, "break", "specular", "output", "specular");
    wire(doc, "break", "baseColor", "output", "baseColor");
    const more = planOf(doc);
    expect(more.outputs.specular).toMatchObject({ kind: "constant", value: [0.5], wired: true });
    expect(more.operations.find(({ id }) => id === (more.outputs.baseColor as { operationId: string }).operationId)).toMatchObject({ nodeType: "const.color", properties: { value: [0.5, 0.25, 0.1] }, source: { nodeId: "break" } });
  });

  it("is set in the channels that are wired or typed in, and passes on the others", () => {
    const doc = made();
    doc.edges.pop();
    node(doc, "wet", "attributes.set", { "default:roughness": [0.05] });
    node(doc, "glow", "const.vec3", { value: [0, 2, 0] });
    wire(doc, "make", "out", "wet", "in");
    wire(doc, "glow", "out", "wet", "emissive");
    wire(doc, "wet", "out", "output", "attributes");
    const by = direct();
    by.edges = by.edges.filter(({ targetPinId }) => targetPinId !== "roughness");
    by.nodes[0]!.properties["default:roughness"] = [0.05];
    node(by, "glow", "const.vec3", { value: [0, 2, 0] });
    wire(by, "glow", "out", "output", "emissive");
    const plan = planOf(doc);
    expect(plan.outputs).toEqual(planOf(by).outputs);
    // What it replaces is not in the Material.
    expect(plan.operations.some(({ id }) => id === "shine")).toBe(false);
  });

  it("is blended channel by channel, with the default of the Material where one side sets nothing", () => {
    const doc = made();
    doc.edges.pop();
    node(doc, "moss", "attributes.make", { "default:baseColor": [0, 0.4, 0], "default:roughness": [0.9], "default:ambientOcclusion": [0.4] });
    node(doc, "much", "param.float", { name: "Moss", value: [0.3] });
    node(doc, "blend", "attributes.blend");
    wire(doc, "make", "out", "blend", "a"); wire(doc, "moss", "out", "blend", "b"); wire(doc, "much", "out", "blend", "alpha"); wire(doc, "blend", "out", "output", "attributes");
    expect(errors(doc)).toEqual([]);
    const plan = planOf(doc), alpha = { kind: "operation", operationId: "much" };
    const of = (pin: string) => plan.operations.find(({ id }) => id === (plan.outputs[pin] as { operationId: string }).operationId)!;
    expect(of("roughness")).toMatchObject({ nodeType: "math.mix", resolvedType: "float", inputs: { a: { operationId: "shine" }, b: { kind: "constant", value: [0.9], wired: true }, alpha }, source: { nodeId: "blend" } });
    expect(of("metallic").inputs).toMatchObject({ a: { operationId: "rust", pinId: "r" }, b: { kind: "constant", value: [0] } });
    // No occlusion is open to all light.
    expect(of("ambientOcclusion").inputs).toMatchObject({ a: { kind: "constant", value: [1] }, b: { kind: "constant", value: [0.4] } });
    const colors = Object.values(of("baseColor").inputs).slice(0, 2).map((operand) => plan.operations.find(({ id }) => id === (operand as { operationId: string }).operationId)!);
    expect(colors.map(({ nodeType, properties }) => [nodeType, properties.value])).toEqual([["const.color", [0.5, 0.25, 0.1]], ["const.color", [0, 0.4, 0]]]);
    // Normals are made length 1 again, and who sets none has the mesh's.
    const normal = of("normal"), mixed = plan.operations.find(({ id }) => id === (normal.inputs.value as { operationId: string }).operationId)!;
    expect([normal.nodeType, mixed.nodeType, plan.operations.find(({ id }) => id === (mixed.inputs.b as { operationId: string }).operationId)!.nodeType]).toEqual(["vector.normalize", "math.mix", "input.worldNormal"]);
    // What neither sets stays the Material's own, which costs nothing.
    expect([plan.outputs.specular, plan.outputs.emissive, plan.outputs.alphaClip]).toEqual([planOf(direct()).outputs.specular, planOf(direct()).outputs.emissive, null]);
  });

  it("blends a side without a Normal by the Material's Default Normals, and one without an Alpha Clip by its Opacity", () => {
    const doc = { ...empty(), blendMode: "masked" as const, defaultNormals: "flat" as const };
    node(doc, "rock", "attributes.make", { "default:alphaClip": [0.8] });
    node(doc, "moss", "attributes.make", { "default:normal": [0, 1, 0] });
    node(doc, "holes", "param.float", { name: "Holes", value: [0.3] });
    node(doc, "blend", "attributes.blend");
    node(doc, "parts", "attributes.break");
    node(doc, "shown", "math.saturate");
    wire(doc, "holes", "out", "moss", "opacity");
    wire(doc, "rock", "out", "blend", "a"); wire(doc, "moss", "out", "blend", "b"); wire(doc, "blend", "out", "output", "attributes");
    wire(doc, "moss", "out", "parts", "in");
    expect(errors(doc)).toEqual([]);
    const plan = planOf(doc), at = (operand: unknown) => plan.operations.find(({ id }) => id === (operand as { operationId: string }).operationId)!;
    expect(at(at(plan.outputs.normal).inputs.value).inputs).toMatchObject({ b: { kind: "constant", value: [0, 1, 0] } });
    expect(at(at(at(plan.outputs.normal).inputs.value).inputs.a)).toMatchObject({ nodeType: "input.worldNormal", properties: { flat: true } });
    expect(at(plan.outputs.alphaClip).inputs).toMatchObject({ a: { kind: "constant", value: [0.8] }, b: { operationId: "holes" } });
    // Model normals are the mesh's own, and a side with neither is whole.
    const other = planOf({ ...doc, defaultNormals: "model", edges: doc.edges.filter(({ sourceNodeId }) => sourceNodeId !== "holes") }), of = (operand: unknown) => other.operations.find(({ id }) => id === (operand as { operationId: string }).operationId)!;
    expect(of(of(of(other.outputs.normal).inputs.value).inputs.a).properties).toEqual({});
    expect(of(other.outputs.alphaClip).inputs.b).toMatchObject({ kind: "constant", value: [1] });
  });

  it.each([["useA", "shine"], ["useB", undefined]] as const)("takes one side alone where a blend is set to %s", (pixelBlend, operationId) => {
    const doc = made();
    doc.edges.pop();
    node(doc, "moss", "attributes.make", { "default:roughness": [0.9] });
    node(doc, "blend", "attributes.blend", { pixelBlend, vertexBlend: pixelBlend });
    wire(doc, "make", "out", "blend", "a"); wire(doc, "moss", "out", "blend", "b"); wire(doc, "blend", "out", "output", "attributes");
    const plan = planOf(doc);
    expect(plan.outputs.roughness).toMatchObject(operationId ? { operationId } : { kind: "constant", value: [0.9] });
    expect(plan.outputFlags.identityWorldPositionOffset).toBe(!operationId);
    expect(plan.operations.some(({ nodeType }) => nodeType === "math.mix")).toBe(false);
  });

  it("goes through both switches, which keep nothing of the side they leave", () => {
    const doc = made();
    doc.edges.pop();
    node(doc, "plain", "attributes.make", { "default:roughness": [1] });
    node(doc, "wet", "param.staticSwitch", { name: "Wet", value: true });
    wire(doc, "make", "out", "wet", "whenTrue"); wire(doc, "plain", "out", "wet", "whenFalse"); wire(doc, "wet", "out", "output", "attributes");
    expect(errors(doc)).toEqual([]);
    const plan = planOf(doc);
    expect(plan.outputs).toEqual(planOf(direct()).outputs);
    expect(plan.staticSwitches).toEqual([{ name: "Wet", value: true }]);
    doc.nodes.find(({ id }) => id === "wet")!.properties.value = false;
    expect(planOf(doc).dependencies.textures).toEqual([]);
    expect(planOf(doc).outputs.roughness).toMatchObject({ value: [1] });

    const level = made();
    level.edges.pop();
    node(level, "plain", "attributes.make", { "default:roughness": [1] });
    node(level, "quality", "logic.qualitySwitch");
    wire(level, "make", "out", "quality", "default"); wire(level, "plain", "out", "quality", "low"); wire(level, "quality", "out", "output", "attributes");
    expect([planOf(level, {}, "low"), planOf(level, {}, "high")].map(({ dependencies, followsQuality }) => [dependencies.textures, followsQuality])).toEqual([[[], true], [["bumps", "rust"], true]]);
  });

  /** Takes a surface and its wetness, and returns it darker and smoother. */
  const wetness = (): MaterialFunctionDocument => {
    const fn = { ...createDefaultMaterialFunctionDocument("Wet"), inputs: [{ id: "surface", name: "Surface", type: "attributes" as const }, { id: "amount", name: "Amount", type: "float" as const, defaultValue: [1] }], outputs: [{ id: "result", name: "Result", type: "attributes" as const }], nodes: [], edges: [] } as MaterialFunctionDocument;
    node(fn, "in", "function.input");
    node(fn, "out", "function.output");
    node(fn, "own", "attributes.break");
    node(fn, "smooth", "math.mix", { "default:b": [0.1] });
    node(fn, "set", "attributes.set");
    wire(fn, "in", "surface", "own", "in"); wire(fn, "own", "roughness", "smooth", "a"); wire(fn, "in", "amount", "smooth", "alpha");
    wire(fn, "in", "surface", "set", "in"); wire(fn, "smooth", "out", "set", "roughness"); wire(fn, "set", "out", "out", "result");
    return fn;
  };
  it("counts only a wired level of a Quality Switch, not a number typed on it while it switched numbers", () => {
    const doc = made();
    doc.edges.pop();
    node(doc, "levels", "logic.qualitySwitch", { "default:low": [0.5], "pinType:low": "float" });
    wire(doc, "make", "out", "levels", "default"); wire(doc, "levels", "out", "output", "attributes");
    expect(errors(doc)).toEqual([]);
    for (const quality of ["low", "medium"] as const) expect(planOf(doc, {}, quality).outputs.roughness, quality).toMatchObject({ operationId: "shine" });
    // As soon as it is wired it counts, also with a surface that sets nothing.
    node(doc, "plain", "attributes.make");
    wire(doc, "plain", "out", "levels", "low");
    expect(planOf(doc, {}, "low").outputs.roughness).toMatchObject({ kind: "constant", value: [0.5] });
  });

  it("goes into a Material Function and comes out of it, each call with its own", () => {
    const doc = made(), functions = { wet: wetness() };
    doc.edges.pop();
    node(doc, "plain", "attributes.make");
    for (const call of ["rocks", "sand"]) node(doc, call, "function.call", { functionGuid: "wet" });
    node(doc, "blend", "attributes.blend");
    wire(doc, "make", "out", "rocks", "surface"); wire(doc, "plain", "out", "sand", "surface");
    wire(doc, "rocks", "result", "blend", "a"); wire(doc, "sand", "result", "blend", "b"); wire(doc, "blend", "out", "output", "attributes");
    expect(validateMaterialFunctionDocument(functions.wet)).toEqual([]);
    expect(errors(doc, functions)).toEqual([]);
    const plan = planOf(doc, functions);
    expect(plan.operations.find(({ id }) => id === "rocks/smooth")!.inputs.a).toMatchObject({ operationId: "shine" });
    expect(plan.operations.find(({ id }) => id === "sand/smooth")!.inputs.a).toMatchObject({ kind: "constant", value: [0.5] });
    // Neither call sets it, so it is the Material's own.
    expect(plan.outputs.emissive).toEqual(planOf(direct()).outputs.emissive);
    expect(normalizeMaterialFunctionDocument(JSON.parse(JSON.stringify(functions.wet)))).toEqual(functions.wet);
  });

  it("is carried by a Named Reroute", () => {
    const doc = made();
    doc.edges.pop();
    node(doc, "named", "reroute.declaration", { name: "Rock" });
    node(doc, "use", "reroute.usage", { declarationId: "named" });
    wire(doc, "make", "out", "named", "in"); wire(doc, "use", "out", "output", "attributes");
    expect(errors(doc)).toEqual([]);
    expect(planOf(doc).outputs).toEqual(planOf(direct()).outputs);
  });

  it("holds only World Position Offset to the vertex stage, however it gets there", () => {
    // Its other channels read textures as they like, and so may what blends them while neither side moves the surface.
    const doc = made();
    doc.edges = doc.edges.filter(({ targetPinId, targetNodeId }) => targetPinId !== "worldPositionOffset" && targetNodeId !== "output");
    node(doc, "moss", "attributes.make");
    node(doc, "blend", "attributes.blend");
    node(doc, "mask", "texture.sample", { textureGuid: "mask" });
    wire(doc, "make", "out", "blend", "a"); wire(doc, "moss", "out", "blend", "b"); wire(doc, "mask", "r", "blend", "alpha"); wire(doc, "blend", "out", "output", "attributes");
    node(doc, "edge", "derivative.ddx", { "default:value": [1] });
    const pixel = (target: string, pin: string) => { const changed = structuredClone(doc); wire(changed, "edge", "out", target, pin); return changed; };
    expect(errors(doc)).toEqual([]);
    expect(errors(pixel("moss", "roughness"))).toEqual([]);
    const moved = pixel("moss", "worldPositionOffset");
    expect(errors(moved)).toEqual([["material.stageMismatch", "edge", undefined]]);
    // With an offset on one side what blends runs there too, unless that side is taken alone.
    const waving = structuredClone(doc);
    waving.edges = waving.edges.filter(({ targetPinId }) => targetPinId !== "alpha");
    wire(waving, "edge", "out", "blend", "alpha");
    expect(errors(waving)).toEqual([]);
    wire(waving, "wave", "out", "make", "worldPositionOffset");
    expect(errors(waving)).toEqual([["material.stageMismatch", "edge", undefined]]);
    waving.nodes.find(({ id }) => id === "blend")!.properties.vertexBlend = "useA";
    expect(errors(waving)).toEqual([]);
    // Another channel that is broken out of the attributes and moves the surface.
    const roughness = pixel("moss", "roughness");
    roughness.nodes[0]!.properties = {};
    roughness.edges = roughness.edges.filter(({ targetNodeId }) => targetNodeId !== "output");
    node(roughness, "break", "attributes.break");
    wire(roughness, "moss", "out", "break", "in"); wire(roughness, "break", "roughness", "output", "worldPositionOffset");
    expect(errors(roughness)).toEqual([["material.stageMismatch", "edge", undefined]]);
  });

  it("fits attributes alone: no number, no texture, and not the numbers of a switch", () => {
    const doc = made();
    node(doc, "sum", "math.add");
    wire(doc, "make", "out", "sum", "a");
    expect(errors(doc)).toContainEqual(["material.genericConflict", "sum", undefined]);
    const mixed = made();
    node(mixed, "wet", "logic.staticSwitch");
    wire(mixed, "make", "out", "wet", "whenTrue"); wire(mixed, "shine", "out", "wet", "whenFalse");
    expect(errors(mixed)).toContainEqual(["material.genericConflict", "wet", undefined]);
    const lone = made();
    node(lone, "break", "attributes.break"); node(lone, "blend", "attributes.blend");
    expect(errors(lone)).toEqual([["material.missingInput", "break", "in"], ["material.missingInput", "blend", "a"], ["material.missingInput", "blend", "b"]]);
    const pin = (direction: "in" | "out", type: Record<string, unknown>) => ({ direction, type: type as { kind: string } });
    const out = pin("out", { kind: "attributes" });
    expect([{ kind: "attributes" }, { kind: "generic" }, { kind: "float" }, { kind: "texture" }, { kind: "generic", attributes: true }, { kind: "float", attributes: true }, { kind: "attributes", wildcard: true }].map((type) => materialPinsAreCompatible(out, pin("in", type))))
      .toEqual([true, false, false, false, true, true, true]);
    expect([materialPinsAreCompatible(pin("out", { kind: "vec3" }), pin("in", { kind: "attributes" })), materialPinsAreCompatible(pin("out", { kind: "float", attributes: true }), pin("in", { kind: "attributes" }))]).toEqual([false, true]);
  });

  it("has no numbers on the other inputs of its switch, whatever one was converted to before", () => {
    const doc = made();
    doc.edges.pop();
    node(doc, "wet", "param.staticSwitch", { name: "Wet", value: false, "pinType:whenFalse": "vec3", "default:whenFalse": [1, 2, 3] });
    wire(doc, "wet", "out", "output", "attributes");
    expect(isMaterialGenericInput(doc, "wet", "whenFalse")).toBe(true);
    wire(doc, "make", "out", "wet", "whenTrue");
    expect(errors(doc)).toEqual([]);
    expect([isMaterialGenericInput(doc, "wet", "whenFalse"), listUnconnectedMaterialPinDefaults(doc, "wet")]).toEqual([false, []]);
    // The side with nothing on it is the Material's own defaults.
    expect(known(planOf(doc))).toEqual(known(planOf(empty(true))));
  });

  it("is no picture of its own to preview, but every channel that is broken out of it is", () => {
    const doc = made();
    node(doc, "break", "attributes.break");
    wire(doc, "make", "out", "break", "in");
    expect(materialNodePreviewOutputs(doc, "make")).toEqual([]);
    expect(materialNodePreviewOutputs(doc, "break").map(({ pinId }) => pinId)).toEqual(MATERIAL_ATTRIBUTES.map(({ id }) => id));
    const shown = materialNodePreviewDocument(doc, { nodeId: "break", pinId: "roughness" })!;
    expect(errors(shown)).toEqual([]);
    expect(planOf(shown).outputs.baseColor).toMatchObject({ kind: "operation" });
  });

  it("is turned on with the wires of Material Output moved to a Make Material Attributes, and off with them back", () => {
    const before = normalizeMaterialDocument(direct()), on = setUseMaterialAttributes(before, true);
    expect(usesMaterialAttributes(on)).toBe(true);
    expect(errors(on)).toEqual([]);
    expect(known(planOf(on))).toEqual(known(planOf(before)));
    expect(on.nodes.filter(({ type }) => type === "attributes.make")).toHaveLength(1);
    expect(normalizeMaterialDocument(JSON.parse(JSON.stringify(on)))).toEqual(on);
    const off = setUseMaterialAttributes(on, false);
    expect(off).toEqual(before);
    // Nothing to move: no node is added.
    expect(setUseMaterialAttributes(empty(true), true).nodes).toHaveLength(1);
  });

  /** What sets each channel of the output, whether by attributes or by wires of its own: an operation, or the value. */
  const look = (doc: MaterialDocument, functions: Functions = {}) => {
    const plan = planOf(doc, functions);
    return Object.fromEntries(Object.entries(plan.outputs).map(([pin, operand]) => {
      const made = operand?.kind === "operation" ? plan.operations.find(({ id }) => id === operand.operationId)! : null;
      // A color that was picked is a value on the output and a Color constant behind a Break.
      return [pin, operand === null ? null : operand.kind === "constant" ? [...operand.value] : made!.nodeType === "const.color" ? made!.properties.value : [made!.id.replace(/#.*/, ""), operand.kind === "operation" && operand.pinId]];
    }));
  };
  const body = (): MaterialFunctionDocument => {
    const fn = createDefaultMaterialFunctionDocument("Wet");
    fn.nodes = []; fn.edges = [];
    fn.inputs = [{ id: "in", name: "Surface", type: "attributes" }]; fn.outputs = [{ id: "out", name: "Result", type: "attributes" }];
    node(fn, "inputs", "function.input"); node(fn, "outputs", "function.output"); node(fn, "gloss", "attributes.set", { "default:specular": [0.9] });
    wire(fn, "inputs", "in", "gloss", "in"); wire(fn, "gloss", "out", "outputs", "out");
    return normalizeMaterialFunctionDocument(fn);
  };
  it.each<[string, (doc: MaterialDocument) => [node: string, pin: string], string[]]>([
    ["a Set Material Attributes", (doc) => { node(doc, "last", "attributes.set", { "default:emissive": [0.1, 0.2, 0.3] }); wire(doc, "make", "out", "last", "in"); return ["last", "out"]; }, ["emissive"]],
    ["a blend", (doc) => { node(doc, "moss", "attributes.make", { "default:opacity": [0.5] }); node(doc, "last", "attributes.blend"); wire(doc, "make", "out", "last", "a"); wire(doc, "moss", "out", "last", "b"); return ["last", "out"]; }, ["opacity"]],
    ["a Material Function", (doc) => { node(doc, "last", "function.call", { functionGuid: "wet" }); wire(doc, "make", "out", "last", "in"); return ["last", "out"]; }, ["specular"]],
    ["a switch", (doc) => { node(doc, "last", "param.staticSwitch", { name: "Wet", value: true }); wire(doc, "make", "out", "last", "whenTrue"); return ["last", "out"]; }, []],
    ["a Named Reroute", (doc) => { node(doc, "declared", "reroute.declaration", { name: "Rock" }); node(doc, "last", "reroute.usage", { declarationId: "declared" }); wire(doc, "make", "out", "declared", "in"); return ["last", "out"]; }, []],
    ["a Make that feeds something else too", (doc) => { node(doc, "parts", "attributes.break"); node(doc, "shown", "math.saturate"); wire(doc, "make", "out", "parts", "in"); return ["make", "out"]; }, []],
  ])("gives every channel back when it is turned off behind %s, and wires none that nobody set", (_, last, more) => {
    const doc = made(), functions = { wet: body() };
    doc.edges.pop();
    const [from, pin] = last(doc);
    wire(doc, from, pin, "output", "attributes");
    const before = normalizeMaterialDocument(doc);
    expect(errors(before, functions)).toEqual([]);
    const off = setUseMaterialAttributes(before, false, functions);
    expect(usesMaterialAttributes(off)).toBe(false);
    expect(errors(off, functions)).toEqual([]);
    expect(look(off, functions)).toEqual(look(before, functions));
    const given = [...new Set([...off.edges.filter(({ targetNodeId }) => targetNodeId === "output").map(({ targetPinId }) => targetPinId),
      ...Object.keys(off.nodes.find(({ id }) => id === "output")!.properties).filter((key) => key.startsWith("default:")).map((key) => key.slice(8))])].sort();
    expect(given).toEqual(["baseColor", "metallic", "normal", "roughness", "worldPositionOffset", ...more].sort());
    // What stood there is as it was, and it can be turned on again.
    for (const kept of before.nodes) if (kept.id !== "output") expect(off.nodes).toContainEqual(kept);
    expect(look(setUseMaterialAttributes(off, true), functions)).toEqual(look(before, functions));
  });

  it.each(["make", "set"])("keeps the color and the Opacity of a Material that becomes a User Interface one, and the nodes of any other, behind a %s", (source) => {
    const doc = made();
    node(doc, "fade", "param.float", { name: "Fade", value: [0.5] });
    wire(doc, "fade", "out", "make", "opacity");
    wire(doc, "rust", "rgb", "make", "baseColor");
    if (source === "set") {
      node(doc, "set", "attributes.set");
      wire(doc, "make", "out", "set", "in");
      doc.edges.find(({ targetPinId }) => targetPinId === "attributes")!.sourceNodeId = "set";
    }
    const ui = setMaterialDomain(doc, "ui"), plan = planOf(ui);
    expect(errors(ui)).toEqual([]);
    expect([plan.outputs.color, plan.outputs.opacity]).toMatchObject([{ operationId: "rust", pinId: "rgb" }, { operationId: "fade" }]);
    for (const domain of ["particle", "text", "portal", "postProcess"] as const) {
      const other = setMaterialDomain(doc, domain);
      expect(errors(other), domain).toEqual([]);
      // Its output starts anew, as without the setting, and what feeds no surface stays.
      expect([usesMaterialAttributes(other), other.nodes.filter(({ type }) => type.startsWith("attributes.")), other.nodes.some(({ id }) => id === "fade")], domain).toEqual([false, [], true]);
    }
  });

  it("stays with a Material that becomes a Decal, which reads the channels it has, and goes with any other domain", () => {
    const decal = setMaterialDomain(made(), "decal");
    expect(usesMaterialAttributes(decal)).toBe(true);
    expect(errors(decal)).toEqual([]);
    expect(Object.keys(planOf(decal).outputs).sort()).toEqual(["ambientOcclusion", "baseColor", "emissive", "metallic", "normal", "opacity", "roughness"]);
    expect(planOf(decal).outputs.roughness).toMatchObject({ operationId: "shine" });
    const ui = setMaterialDomain(made(), "ui");
    expect(usesMaterialAttributes(ui)).toBe(false);
    expect(errors(ui)).toEqual([]);
  });
});

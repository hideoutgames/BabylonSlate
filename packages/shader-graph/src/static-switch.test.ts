import { describe, expect, it } from "vitest";
import type { QualityLevel } from "@haptic/core";
import { createDefaultMaterialDocument, createDefaultMaterialFunctionDocument, type MaterialDocument, type MaterialFunctionDocument } from "./document";
import { lowerMaterialDocument } from "./lower";
import { lowerMaterialDocumentCached } from "./lower-cache";
import { materializeMaterialInstance, materialInstanceDependencies, normalizeMaterialInstanceDocument, resolveMaterialInstance } from "./material-instance";
import { buildMaterialParameterCatalog } from "./material-parameter-catalog";

type Graph = Pick<MaterialDocument, "nodes" | "edges">;
const node = (graph: Graph, id: string, type: string, properties: Record<string, unknown> = {}) => void graph.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
const wire = (graph: Graph, source: string, sourcePin: string, target: string, targetPin: string) =>
  void graph.edges.push({ id: `${source}.${sourcePin}-${target}.${targetPin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin });

/** Roughness through `type`, whose branches each sample a texture of their own, or read a parameter in the other. */
function switched(type: string, pins: readonly string[], properties: Record<string, unknown> = {}): MaterialDocument {
  const doc = createDefaultMaterialDocument("Switched");
  node(doc, "switch", type, properties);
  for (const pin of pins) {
    node(doc, `${pin}Sample`, "texture.sample", { textureGuid: `${pin}-texture`, colorSpace: "data" });
    node(doc, `${pin}Value`, "param.float", { name: `${pin} Strength`, value: [1] });
    node(doc, `${pin}Product`, "math.multiply");
    wire(doc, `${pin}Sample`, "r", `${pin}Product`, "a");
    wire(doc, `${pin}Value`, "out", `${pin}Product`, "b");
    wire(doc, `${pin}Product`, "out", "switch", pin);
  }
  wire(doc, "switch", "out", "output", "roughness");
  return doc;
}
function planOf(doc: MaterialDocument, functions: Record<string, MaterialFunctionDocument> = {}, quality?: QualityLevel) {
  const lowered = lowerMaterialDocument(doc, { functions, quality });
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  return lowered.plan;
}
const sampled = (doc: MaterialDocument, functions?: Record<string, MaterialFunctionDocument>, quality?: QualityLevel) => planOf(doc, functions, quality).textures.map(({ textureGuid }) => textureGuid);

describe("Static Switch", () => {
  it.each([[true, "whenTrue"], [false, "whenFalse"]] as const)("compiles the one branch it takes, and nothing of the other (%s)", (value, pin) => {
    for (const [type, properties] of [["param.staticSwitch", { name: "Wet", value }], ["logic.staticSwitch", { "default:value": [value ? 1 : 0] }]] as const) {
      const doc = switched(type, ["whenTrue", "whenFalse"], properties), plan = planOf(doc);
      // Exactly what the Material is with the branch wired in by hand.
      const direct = structuredClone(doc);
      direct.nodes = direct.nodes.filter(({ id }) => id !== "switch");
      direct.edges = direct.edges.filter(({ sourceNodeId, targetNodeId }) => sourceNodeId !== "switch" && targetNodeId !== "switch");
      wire(direct, `${pin}Product`, "out", "output", "roughness");
      const by = planOf(direct);
      expect([plan.hash, plan.programHash, plan.cost, plan.dependencies]).toEqual([by.hash, by.programHash, by.cost, by.dependencies]);
      expect(plan.dependencies.textures).toEqual([`${pin}-texture`]);
      expect(plan.staticSwitches).toEqual(type === "param.staticSwitch" ? [{ name: "Wet", value }] : []);
    }
  });

  it("keeps the widest of its inputs' types whichever it takes, so a wire behind it always carries the same", () => {
    const doc = createDefaultMaterialDocument("Wide");
    node(doc, "switch", "param.staticSwitch", { name: "Wide", value: false, "default:whenFalse": [0.25] });
    node(doc, "vector", "const.vec3", { value: [1, 2, 3] });
    wire(doc, "vector", "out", "switch", "whenTrue");
    wire(doc, "switch", "out", "output", "emissive");
    expect(planOf(doc).outputs.emissive).toMatchObject({ kind: "constant", type: "vec3", value: [0.25, 0.25, 0.25] });
  });

  it("gives a number typed on it as a wire would, so Base Color does not take it for a picked color", () => {
    const doc = createDefaultMaterialDocument("Grey");
    doc.edges = doc.edges.filter(({ targetNodeId }) => targetNodeId !== "output");
    node(doc, "switch", "param.staticSwitch", { name: "Wet", value: true, "default:whenTrue": [0.5] });
    wire(doc, "switch", "out", "output", "baseColor");
    const picked = structuredClone(doc);
    picked.edges = [];
    picked.nodes.find(({ id }) => id === "output")!.properties["default:baseColor"] = [0.5, 0.5, 0.5];
    const [wired, own] = [planOf(doc), planOf(picked)];
    expect([wired.outputs.baseColor, own.outputs.baseColor]).toMatchObject([{ value: [0.5, 0.5, 0.5], wired: true }, { value: [0.5, 0.5, 0.5] }]);
    expect(own.outputs.baseColor).not.toHaveProperty("wired");
    // Nothing that is kept by these takes one for the other.
    expect([wired.hash === own.hash, wired.valueHash === own.valueHash]).toEqual([false, false]);
  });

  /** A function whose input `On` chooses, called with what `feed` wires into it. */
  function called(feed: (doc: MaterialDocument) => void) {
    const fn = createDefaultMaterialFunctionDocument("Chooser");
    fn.inputs = [{ id: "on", name: "On", type: "float", defaultValue: [1] }];
    fn.outputs = [{ id: "out", name: "Out", type: "float" }];
    fn.edges = [];
    node(fn, "switch", "logic.staticSwitch", { "default:whenTrue": [0.75], "default:whenFalse": [0.25] });
    wire(fn, "inputs", "on", "switch", "value");
    wire(fn, "switch", "out", "outputs", "out");
    const doc = createDefaultMaterialDocument("Caller");
    node(doc, "call", "function.call", { functionGuid: "chooser" });
    wire(doc, "call", "out", "output", "roughness");
    feed(doc);
    return lowerMaterialDocument(doc, { functions: { chooser: fn } });
  }

  it("chooses by a number a Material Function is given, through Named Reroutes and other switches", () => {
    const roughness = (feed: (doc: MaterialDocument) => void) => {
      const lowered = called(feed);
      if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
      const { roughness } = lowered.plan.outputs;
      return roughness?.kind === "constant" ? roughness.value : roughness;
    };
    expect(roughness(() => {})).toEqual([0.75]);
    expect(roughness((doc) => { node(doc, "off", "const.float", { value: [0] }); wire(doc, "off", "out", "call", "on"); })).toEqual([0.25]);
    expect(roughness((doc) => {
      node(doc, "off", "const.float", { value: [0] });
      node(doc, "named", "reroute.declaration", { name: "Off" });
      node(doc, "usage", "reroute.usage", { declarationId: "named" });
      node(doc, "choice", "param.staticSwitch", { name: "Wet", value: true });
      wire(doc, "off", "out", "named", "in");
      wire(doc, "usage", "out", "choice", "whenTrue");
      wire(doc, "choice", "out", "call", "on");
    })).toEqual([0.25]);
  });

  it("says so where its Value is only known to the running shader, in a branch nothing takes too", () => {
    const lowered = called((doc) => { node(doc, "time", "input.time"); wire(doc, "time", "time", "call", "on"); });
    expect(lowered).toMatchObject({ ok: false, diagnostics: [{ code: "material.staticSwitch.value", severity: "error", nodeId: "call" }] });
    const doc = createDefaultMaterialDocument("Nested");
    node(doc, "outer", "param.staticSwitch", { name: "Outer", value: false });
    node(doc, "inner", "logic.staticSwitch");
    node(doc, "strength", "param.float", { name: "Strength", value: [1] });
    wire(doc, "strength", "out", "inner", "value");
    wire(doc, "inner", "out", "outer", "whenTrue");
    wire(doc, "outer", "out", "output", "roughness");
    expect(lowerMaterialDocument(doc)).toMatchObject({ ok: false, diagnostics: [{ code: "material.staticSwitch.value", nodeId: "inner", pinId: "value" }] });
  });
});

describe("a Material Instance and Static Switch Parameter", () => {
  const root = switched("param.staticSwitch", ["whenTrue", "whenFalse"], { name: "Wet", value: false });
  const instance = (overrides: Record<string, unknown>) => normalizeMaterialInstanceDocument({ kind: "materialInstance", name: "Instance", parentGuid: "root", overrides });
  const graphOf = (overrides: Record<string, unknown>) => {
    const own = instance(overrides), resolved = resolveMaterialInstance("own", (guid) => guid === "root" ? { kind: "material", document: root } : { kind: "instance", document: own });
    if (!resolved.ok) throw new Error(resolved.message);
    return materializeMaterialInstance(resolved.root, resolved.rootGuid, resolved.overrides, own);
  };

  it("compiles the branch the Instance sets, and shares the program of every Instance with the same choice", () => {
    const [wet, wetter, dry] = [{ Wet: { kind: "staticSwitch", value: true } },
      { Wet: { kind: "staticSwitch", value: true }, "whenTrue Strength": { kind: "float", value: 4 } },
      { Wet: { kind: "staticSwitch", value: false } }].map((overrides) => planOf(graphOf(overrides)));
    expect(wet!.dependencies.textures).toEqual(["whenTrue-texture"]);
    expect(wetter!.programHash).toBe(wet!.programHash);
    expect(wetter!.valueHash).not.toBe(wet!.valueHash);
    expect(dry!.programHash).toBe(planOf(root).programHash);
  });

  it("keeps the saved choice and drops a value of another kind", () => {
    const { overrides } = instance({ Wet: { kind: "staticSwitch", value: true, extra: 1 }, Dry: { kind: "staticSwitch", value: 1 }, Strength: { kind: "float", value: 2 } });
    expect(overrides).toEqual({ Wet: { kind: "staticSwitch", value: true }, Strength: { kind: "float", value: 2 } });
    expect(materialInstanceDependencies(instance({ Wet: { kind: "staticSwitch", value: true } }))).toMatchObject({ textures: [], all: ["root"] });
    // A number of that name leaves the choice as it is.
    expect(planOf(graphOf({ Wet: { kind: "float", value: 1 } })).hash).toBe(planOf(root).hash);
  });
});

describe("Quality Switch", () => {
  const doc = switched("logic.qualitySwitch", ["default", "low", "high"]);

  it("compiles the input of its level, and Default's for a level without one", () => {
    const at = (quality?: QualityLevel) => sampled(doc, {}, quality);
    expect([at(), at("low"), at("medium"), at("high"), at("ultra")]).toEqual(["default", "low", "default", "high", "default"].map((pin) => [`${pin}-texture`]));
    // A number typed into a level counts as well as a wire.
    const typed = structuredClone(doc);
    typed.nodes.find(({ id }) => id === "switch")!.properties["default:ultra"] = [0.5];
    expect(planOf(typed, {}, "ultra").outputs.roughness).toMatchObject({ kind: "constant", value: [0.5] });
  });

  it("lowers a Material once for all levels unless a Quality Switch is in the way of what it shows", () => {
    const plain = switched("param.staticSwitch", ["whenTrue"], { name: "Wet", value: true });
    expect(lowerMaterialDocumentCached(plain, {}, false, "low")).toBe(lowerMaterialDocumentCached(plain, {}, false, "ultra"));
    const unwired = structuredClone(doc);
    unwired.edges = unwired.edges.filter(({ targetNodeId }) => targetNodeId !== "output");
    expect(lowerMaterialDocumentCached(unwired, {}, false, "low")).toBe(lowerMaterialDocumentCached(unwired, {}, false, "high"));
    const low = lowerMaterialDocumentCached(doc, {}, false, "low"), high = lowerMaterialDocumentCached(doc, {}, false, "high");
    expect([low.ok && low.plan.followsQuality, low.ok && high.ok && low.plan.hash !== high.plan.hash]).toEqual([true, true]);
    expect(lowerMaterialDocumentCached(doc, {}, false, "low")).toBe(low);
  });

  it("lets a script set what any level shows, as the level can change while the game runs", () => {
    const { parameters } = buildMaterialParameterCatalog(new Map([["material", doc]])).material!;
    expect(Object.keys(parameters).sort()).toEqual(["default Strength", "high Strength", "low Strength"]);
  });
});

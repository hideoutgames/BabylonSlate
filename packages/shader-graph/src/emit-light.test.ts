import { describe, expect, it } from "vitest";
import type { MaterialParameterValue } from "@haptic/core";
import { createDefaultMaterialDocument, DEFAULT_MATERIAL_EMIT_LIGHT, normalizeMaterialDocument, setMaterialDomain, type MaterialDocument } from "./document";
import { emittedLightColor } from "./emit-light";
import { lowerMaterialDocument } from "./lower";
import { materializeMaterialInstance } from "./material-instance";

const on = { ...DEFAULT_MATERIAL_EMIT_LIGHT, enabled: true };

function graph(nodes: Record<string, [type: string, properties?: Record<string, unknown>]>, wires: [from: string, to: string][], shadingModel: "pbr" | "unlit" = "pbr"): MaterialDocument {
  const document = createDefaultMaterialDocument();
  document.shadingModel = shadingModel;
  document.emitLight = { ...on };
  const output = document.nodes.find(({ type }) => type === "output.surface")!.id;
  for (const [id, [type, properties]] of Object.entries(nodes)) document.nodes.push({ id, type, position: { x: 0, y: 0 }, properties: properties ?? {} });
  wires.forEach(([from, to], index) => {
    const [source, sourcePin] = from.split("."), [target, targetPin] = to.split(".");
    document.edges.push({ id: `w${index}`, sourceNodeId: source!, sourcePinId: sourcePin!, targetNodeId: target === "output" ? output : target!, targetPinId: targetPin! });
  });
  return document;
}
function plan(document: MaterialDocument) {
  const lowered = lowerMaterialDocument(document);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  return lowered.plan;
}
const lamp = () => graph(
  { glow: ["param.color", { name: "Glow", value: [1, 0.5, 0, 1] }], strength: ["param.float", { name: "Strength", value: [4] }], lit: ["math.multiply"] },
  [["glow.rgb", "lit.a"], ["strength.out", "lit.b"], ["lit.out", "output.emissive"]]);

describe("Emit Light on a Material", () => {
  it("is off and leaves no trace in a new or an untouched Material", () => {
    const document = createDefaultMaterialDocument();
    expect(document.emitLight).toBeUndefined();
    expect(normalizeMaterialDocument({ ...document, emitLight: DEFAULT_MATERIAL_EMIT_LIGHT })).toEqual(normalizeMaterialDocument(document));
    expect(plan(document)).not.toHaveProperty("emitLight");
  });

  it("keeps the rows while it is off, and takes none of them in a domain that emits no light", () => {
    const rows = { enabled: false, source: "custom", color: [0.2, 2, -1], intensity: -3, range: 800 };
    const document = normalizeMaterialDocument({ ...createDefaultMaterialDocument(), emitLight: rows });
    expect(document.emitLight).toEqual({ enabled: false, source: "custom", color: [0.2, 1, 0], intensity: 0, range: 800 });
    expect(plan(document)).not.toHaveProperty("emitLight");
    expect(setMaterialDomain({ ...document, emitLight: { ...on } }, "landscape").emitLight).toBeUndefined();
  });

  it("is a bound value: turning it on changes the plan and not its program", () => {
    const document = createDefaultMaterialDocument();
    const off = plan(document), lit = plan({ ...document, emitLight: { ...on } }), far = plan({ ...document, emitLight: { ...on, range: 900 } });
    expect(lit.emitLight).toEqual({ source: "emissive", color: [1, 1, 1], intensity: 1, range: 500 });
    expect(lit.programHash).toBe(off.programHash);
    expect(new Set([off.valueHash, lit.valueHash, far.valueHash]).size).toBe(3);
    expect(new Set([off.hash, lit.hash, far.hash]).size).toBe(3);
  });

  it("reads the color from fixed values and parameters, in linear light, as they stand", () => {
    const lowered = plan(lamp());
    const [red, green, blue] = emittedLightColor(lowered)!;
    expect(red).toBeCloseTo(4);
    expect(green).toBeCloseTo(4 * 0.2140, 3);
    expect(blue).toBe(0);
    const values: Record<string, MaterialParameterValue> = { Strength: { kind: "float", value: 0.5 } };
    expect(emittedLightColor(lowered, (name) => values[name] ?? null)![0]).toBeCloseTo(0.5);
  });

  it("follows the parameters an Instance sets", () => {
    const instance = materializeMaterialInstance(lamp(), "root", { Glow: { kind: "color", value: [0, 0, 1, 1] } });
    expect(plan(instance).emitLight).toBeDefined();
    expect(emittedLightColor(plan(instance))).toEqual([0, 0, 4]);
  });

  it("reads a color picked on the Emissive pin, and an Unlit Material's Base Color with it", () => {
    const document = createDefaultMaterialDocument();
    document.nodes.find(({ type }) => type === "output.surface")!.properties["default:emissive"] = [0.5, 0, 1];
    expect(emittedLightColor(plan(document))![0]).toBeCloseTo(0.2140, 3);
    const unlit = graph({ base: ["const.vec3", { value: [0.25, 0.5, 0] }] }, [], "unlit");
    unlit.edges = unlit.edges.filter(({ targetPinId }) => targetPinId !== "baseColor");
    unlit.edges.push({ id: "base", sourceNodeId: "base", sourcePinId: "out", targetNodeId: unlit.nodes.find(({ type }) => type === "output.surface")!.id, targetPinId: "baseColor" });
    expect(emittedLightColor(plan(unlit))).toEqual([0.25, 0.5, 0]);
  });

  it.each([
    ["Time", graph({ time: ["input.time"] }, [["time.time", "output.emissive"]])],
    ["a mesh's UV", graph({ uv: ["input.uv"] }, [["uv.uv", "output.emissive"]])],
    ["a parameter each instance sets", graph({ own: ["param.float", { name: "Own", value: [1], perInstance: true }] }, [["own.out", "output.emissive"]])],
  ])("does not guess where %s decides the color", (_what, document) => {
    expect(emittedLightColor(plan(document))).toBeNull();
  });
});

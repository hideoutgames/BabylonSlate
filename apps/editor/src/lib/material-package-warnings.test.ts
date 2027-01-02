import { afterEach, describe, expect, it } from "vitest";
import { forgetMaterialProgramFailure, noteMaterialProgramFailure } from "@haptic/render/material-failures";
import { createDefaultMaterialDocument, createDefaultMaterialInstanceDocument, lowerMaterialDocument, materializeMaterialInstance, type MaterialBuildPlan, type MaterialDocument, type MaterialInstanceOverride } from "@haptic/shader-graph";
import { materialPackageWarnings } from "./material-package-warnings";

const noted: MaterialBuildPlan[] = [];
afterEach(() => { while (noted.length) forgetMaterialProgramFailure(noted.pop()!); });

/** Roughness by `type`, from graphs that compile programs of their own. */
function switched(type: string, pins: readonly string[]): MaterialDocument {
  const doc = createDefaultMaterialDocument("Rock"), position = { x: 0, y: 0 };
  doc.nodes.push({ id: "switch", type, position, properties: { name: "Wet", value: false } });
  doc.edges.push({ id: "out", sourceNodeId: "switch", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" });
  pins.forEach((pin, index) => {
    doc.nodes.push({ id: pin, type: index ? "math.saturate" : "math.oneMinus", position, properties: {} }, { id: `${pin}Value`, type: "param.float", position, properties: { name: pin, value: [0.5] } });
    doc.edges.push({ id: `e-${pin}`, sourceNodeId: pin, sourcePinId: "out", targetNodeId: "switch", targetPinId: pin },
      { id: `v-${pin}`, sourceNodeId: `${pin}Value`, sourcePinId: "out", targetNodeId: pin, targetPinId: "value" });
  });
  return doc;
}
function fails(doc: MaterialDocument, quality?: "low") {
  const lowered = lowerMaterialDocument(doc, { quality });
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  noteMaterialProgramFailure(lowered.plan, [{ code: "material.compile.failed", message: "It does not link.", severity: "error" }]);
  noted.push(lowered.plan);
}
const named = (documents: Record<string, MaterialDocument | ReturnType<typeof createDefaultMaterialInstanceDocument>>) => materialPackageWarnings(
  Object.entries(documents).map(([guid, document]) => ({ guid, name: guid, type: "kind" in document ? "MaterialInstance" : "Material" })), (guid) => documents[guid],
).map((warning) => warning.slice(0, warning.indexOf('"', warning.indexOf('"') + 1) + 1));

describe("materialPackageWarnings", () => {
  const instance = (overrides: Record<string, MaterialInstanceOverride>) => ({ ...createDefaultMaterialInstanceDocument("Instance", "rock"), overrides });

  it("names an Instance whose own choice of a Static Switch does not compile, and leaves one out that fails with its Material", () => {
    const rock = switched("param.staticSwitch", ["whenTrue", "whenFalse"]), wet = { Wet: { kind: "staticSwitch", value: true } } as const;
    const documents = { rock, wet: instance(wet), dry: instance({ whenFalse: { kind: "float", value: 1 } }) };
    expect(named(documents)).toEqual([]);
    fails(materializeMaterialInstance(rock, "rock", wet));
    expect(named(documents)).toEqual(['Material Instance "wet"']);
    fails(rock);
    expect(named({ rock, dry: documents.dry })).toEqual(['Material "rock"']);
  });

  it("names a Material whose program fails at one quality level only", () => {
    const rock = switched("logic.qualitySwitch", ["default", "low"]);
    expect(named({ rock })).toEqual([]);
    fails(rock, "low");
    expect(named({ rock })).toEqual(['Material "rock"']);
  });

  it("names a Material that reads too many textures to take light, in a game with Emit Light alone", () => {
    const rock = createDefaultMaterialDocument("Rock"), position = { x: 0, y: 0 };
    let last = "";
    for (let index = 0; index < 10; index++) {
      const sample = `s${index}`, sum = `a${index}`;
      rock.nodes.push({ id: sample, type: "texture.sample", position, properties: { textureGuid: `t${index}` } }, { id: sum, type: "math.add", position, properties: {} });
      rock.edges.push({ id: `b${index}`, sourceNodeId: sample, sourcePinId: "rgb", targetNodeId: sum, targetPinId: "b" });
      if (last) rock.edges.push({ id: `l${index}`, sourceNodeId: last, sourcePinId: "out", targetNodeId: sum, targetPinId: "a" });
      last = sum;
    }
    rock.edges = rock.edges.filter(({ targetPinId }) => targetPinId !== "baseColor");
    rock.edges.push({ id: "out", sourceNodeId: last, sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" });
    const lamp = { ...createDefaultMaterialDocument("Lamp"), emitLight: { enabled: true, source: "custom", color: [1, 1, 1], intensity: 1, range: 500 } } satisfies MaterialDocument;
    expect(named({ rock, lamp: { ...lamp, emitLight: { ...lamp.emitLight, enabled: false } } })).toEqual([]);
    expect(named({ rock, lamp })).toEqual(['Material "rock"']);
    // Contact Hardening shadows leave room for one fewer.
    const nine = { ...rock, nodes: rock.nodes.filter(({ id }) => id !== "s0"), edges: rock.edges.filter(({ sourceNodeId }) => sourceNodeId !== "s0") };
    const documents: Record<string, MaterialDocument> = { nine, lamp }, assets = Object.keys(documents).map((guid) => ({ guid, name: guid, type: "Material" }));
    expect(materialPackageWarnings(assets, (guid) => documents[guid])).toEqual([]);
    expect(materialPackageWarnings(assets, (guid) => documents[guid], true)).toEqual([expect.stringMatching(/^Material "nine" reads 9 textures.* 8 or fewer\.$/)]);
  });
});

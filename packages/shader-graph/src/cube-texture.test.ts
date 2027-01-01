import { describe, expect, it } from "vitest";
import { createDefaultMaterialDocument, materialDependencies, normalizeMaterialFunctionDocument, type MaterialDocument } from "./document";
import { lowerMaterialDocument } from "./lower";
import { materializeMaterialInstance, normalizeMaterialInstanceDocument } from "./material-instance";
import { buildMaterialParameterCatalog } from "./material-parameter-catalog";
import { nameNewMaterialParameters, retypeMaterialParameter } from "./parameter-authoring";
import { materialPinsAreCompatible } from "./serialize-material";
import { validateMaterialDocument } from "./validate";

/** A Material whose Emissive is a Cube Texture Sample, read along World Normal unless `wired` is false. */
function sky(properties: Record<string, unknown> = { textureGuid: "sky" }, wired = true): MaterialDocument {
  const doc = createDefaultMaterialDocument("Sky");
  const position = { x: 0, y: 0 };
  doc.nodes.push({ id: "cube", type: "texture.sampleCube", position, properties }, { id: "normal", type: "input.worldNormal", position, properties: {} });
  if (wired) doc.edges.push({ id: "along", sourceNodeId: "normal", sourcePinId: "normal", targetNodeId: "cube", targetPinId: "direction" });
  doc.edges.push({ id: "shown", sourceNodeId: "cube", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "emissive" });
  return doc;
}
const problems = (doc: MaterialDocument, options?: Parameters<typeof validateMaterialDocument>[1]) =>
  validateMaterialDocument(doc, options).filter((entry) => entry.severity === "error").map(({ code, nodeId, pinId }) => [code, nodeId, pinId]);

describe("Cube Texture Sample", () => {
  it("has its Texture read as a cube, and packed with the Material", () => {
    const doc = sky(), lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    expect(lowered.plan.textures).toEqual([{ operationId: "cube", textureGuid: "sky", filter: "cube" }]);
    expect(lowered.plan.dependencies.textures).toEqual(["sky"]);
    expect(materialDependencies(doc).textures).toEqual(["sky"]);
    // The mip level is the GPU's choice until one is given.
    expect(Object.keys(lowered.plan.operations.find((operation) => operation.id === "cube")!.inputs)).toEqual(["direction"]);
  });

  it("is an error without a Texture or without a direction, and takes a direction that is typed in", () => {
    expect(problems(sky())).toEqual([]);
    expect(problems(sky({}))).toEqual([["material.missingInput", "cube", "texture"]]);
    expect(problems(sky({ textureGuid: "sky" }, false))).toEqual([["material.missingInput", "cube", "direction"]]);
    expect(problems(sky({ textureGuid: "sky", "default:direction": [0, 1, 0] }, false))).toEqual([]);
  });

  it("asks for a cube where the other texture nodes ask for a picture", () => {
    const asked: [string, boolean][] = [], doc = sky();
    doc.nodes.push({ id: "albedo", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Albedo", textureGuid: "bricks" } });
    const textureExists = (guid: string, cube: boolean) => { asked.push([guid, cube]); return !cube; };
    expect(problems(doc, { textureExists })).toEqual([["material.missingTexture", "cube", undefined]]);
    expect(asked).toEqual([["sky", true], ["bricks", false]]);
  });
});

describe("Cube Texture Parameter", () => {
  /** `sky` with its cube from a Cube Texture Parameter, and no cube of its own. */
  function parameter(textureGuid: string | null = "sky"): MaterialDocument {
    const doc = sky({});
    doc.nodes.push({ id: "parameter", type: "param.textureCube", position: { x: 0, y: 0 }, properties: { name: "Sky", textureGuid } });
    doc.edges.push({ id: "wired", sourceNodeId: "parameter", sourcePinId: "out", targetNodeId: "cube", targetPinId: "texture" });
    return doc;
  }
  const planOf = (doc: MaterialDocument, functions = {}) => {
    const lowered = lowerMaterialDocument(doc, { functions });
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    return lowered.plan;
  };

  it("gives a Cube Texture Sample its cube over a wire, in place of one picked on the sample", () => {
    const doc = parameter();
    doc.nodes.find(({ id }) => id === "cube")!.properties.textureGuid = "left over";
    expect(problems(doc)).toEqual([]);
    expect(planOf(doc).textures).toEqual([{ operationId: "parameter", textureGuid: "sky", filter: "cube" }]);
    // As a Texture Parameter without a Texture: the Material compiles, and an Instance or script gives one.
    expect(problems(parameter(null))).toEqual([]);
    expect(planOf(parameter(null)).programHash).toBe(planOf(parameter()).programHash);
  });

  it("is asked for as a cube, and has one wire type with nothing but cubes", () => {
    const asked: [string, boolean][] = [];
    expect(problems(parameter(), { textureExists: (guid, cube) => { asked.push([guid, cube]); return true; } })).toEqual([]);
    expect(asked).toEqual([["sky", true]]);
    const pin = (direction: "in" | "out", kind: string) => ({ direction, type: { kind } });
    expect(["texture", "textureCube", "vec3", "generic"].map((kind) => materialPinsAreCompatible(pin("out", "textureCube"), pin("in", kind)))).toEqual([false, true, false, false]);
    expect(["texture", "vec3"].map((kind) => materialPinsAreCompatible(pin("out", kind), pin("in", "textureCube")))).toEqual([false, false]);
    const crossed = parameter();
    crossed.nodes.find(({ id }) => id === "parameter")!.type = "param.texture";
    expect(problems(crossed)).toContainEqual(["material.typeMismatch", "cube", "texture"]);
  });

  it("is a Texture to an Instance and to scripts, who set it by its name", () => {
    const doc = parameter();
    expect(buildMaterialParameterCatalog(new Map([["m", doc]])).m!.parameters).toEqual({ Sky: { kind: "texture", textureAssetGuid: "sky" } });
    const instance = normalizeMaterialInstanceDocument({ parentGuid: "m", overrides: { Sky: { kind: "texture", textureAssetGuid: "night" } } });
    const given = materializeMaterialInstance(doc, "m", instance.overrides);
    expect(planOf(given).dependencies.textures).toEqual(["night"]);
    expect(planOf(given).programHash).toBe(planOf(doc).programHash);
  });

  it("goes into a Material Function through an input of its type, and out of a Cube Texture Sample", () => {
    const position = { x: 0, y: 0 };
    const fn = normalizeMaterialFunctionDocument({
      kind: "materialFunction", name: "Reflection", inputs: [{ id: "picture", name: "Cube", type: "textureCube" }], outputs: [{ id: "color", name: "Color", type: "vec3" }],
      nodes: [{ id: "in", type: "function.input", position, properties: {} }, { id: "sample", type: "texture.sampleCube", position, properties: { "default:direction": [0, 1, 0] } }, { id: "out", type: "function.output", position, properties: {} }],
      edges: [{ id: "a", sourceNodeId: "in", sourcePinId: "picture", targetNodeId: "sample", targetPinId: "texture" }, { id: "b", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "out", targetPinId: "color" }],
    });
    expect(fn.inputs[0]!.type).toBe("textureCube");
    const doc = sky();
    doc.nodes.push({ id: "call", type: "function.call", position, properties: { functionGuid: "fn" } });
    // The sample hands its own cube on.
    doc.edges = doc.edges.filter(({ id }) => id !== "shown");
    doc.edges.push({ id: "on", sourceNodeId: "cube", sourcePinId: "textureOut", targetNodeId: "call", targetPinId: "picture" }, { id: "seen", sourceNodeId: "call", sourcePinId: "color", targetNodeId: "output", targetPinId: "emissive" });
    expect(problems(doc, { functions: { fn } })).toEqual([]);
    expect(planOf(doc, { fn }).textures).toEqual([{ operationId: "cube", textureGuid: "sky", filter: "cube" }]);
  });

  it("is named and changed to another type as every parameter is", () => {
    const doc = parameter(), before = doc.nodes;
    const [, added] = nameNewMaterialParameters([before.at(-1)!], [before.at(-1)!, { ...before.at(-1)!, id: "second" }]);
    expect(added!.properties.name).toBe("Sky_1");
    const picture = retypeMaterialParameter(doc, "parameter", "texture");
    expect(picture.nodes.at(-1)).toMatchObject({ type: "param.texture", properties: { name: "Sky", textureGuid: null } });
    // A picture is no cube: the wire goes.
    expect(picture.edges.some(({ id }) => id === "wired")).toBe(false);
    expect(retypeMaterialParameter(picture, "parameter", "textureCube").nodes.at(-1)).toMatchObject({ type: "param.textureCube", properties: { name: "Sky", textureGuid: null } });
  });
});

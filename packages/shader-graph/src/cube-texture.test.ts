import { describe, expect, it } from "vitest";
import { createDefaultMaterialDocument, materialDependencies, type MaterialDocument } from "./document";
import { lowerMaterialDocument } from "./lower";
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
    expect(problems(sky({}))).toEqual([["material.missingInput", "cube", undefined]]);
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

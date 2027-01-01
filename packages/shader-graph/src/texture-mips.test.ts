import { describe, expect, it } from "vitest";
import { materialNodeDefinition, materialNodeSamplesTexture, MATERIAL_CATALOG } from "./catalog";
import { createDefaultMaterialDocument, materialDependencies, type MaterialDocument } from "./document";
import { lowerMaterialDocument } from "./lower";
import { validateMaterialDocument } from "./validate";

/** A Material whose `to` is a texture node of `type` with a Texture of its own. */
function sampling(type: string, properties: Record<string, unknown> = {}, to = "emissive"): MaterialDocument {
  const doc = createDefaultMaterialDocument("Bricks");
  doc.nodes.push({ id: "bricks", type, position: { x: 0, y: 0 }, properties: { textureGuid: "bricks", ...properties } });
  doc.edges.push({ id: "shown", sourceNodeId: "bricks", sourcePinId: "rgb", targetNodeId: "output", targetPinId: to });
  return doc;
}
const errors = (doc: MaterialDocument) => validateMaterialDocument(doc).filter(({ severity }) => severity === "error").map(({ code, nodeId, pinId }) => [code, nodeId, pinId]);

describe("Texture Sample Bias and Texture Sample Derivatives", () => {
  it("are Texture Samples in all but how they pick a mip level", () => {
    for (const type of ["texture.sampleBias", "texture.sampleDerivatives"]) {
      expect(materialNodeDefinition(type)!.outputs, type).toEqual(materialNodeDefinition("texture.sample")!.outputs);
      const doc = sampling(type, { "default:ddx": [0.1, 0], "default:ddy": [0, 0.1] }), lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
      expect(lowered.plan.textures, type).toMatchObject([{ operationId: "bricks", textureGuid: "bricks" }]);
      expect(materialDependencies(doc).textures, type).toEqual(["bricks"]);
    }
    // Every node that hands on the texture it samples is one of them.
    expect(MATERIAL_CATALOG.filter(({ type }) => materialNodeSamplesTexture(type)).map(({ type }) => type))
      .toEqual(MATERIAL_CATALOG.filter(({ outputs }) => outputs.some(({ id }) => id === "textureOut")).map(({ type }) => type));
  });

  it("need their steps, and pixels to have a level that a bias can change", () => {
    expect(errors(sampling("texture.sampleDerivatives"))).toEqual([["material.missingInput", "bricks", "ddx"], ["material.missingInput", "bricks", "ddy"]]);
    expect(errors(sampling("texture.sampleDerivatives", { "default:ddx": [0.1, 0], "default:ddy": [0, 0.1] }, "worldPositionOffset"))).toEqual([]);
    expect(errors(sampling("texture.sampleBias"))).toEqual([]);
    expect(errors(sampling("texture.sampleBias", {}, "worldPositionOffset")).map(([code, node]) => [code, node])).toEqual([["material.stageMismatch", "bricks"]]);
  });
});

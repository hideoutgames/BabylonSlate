import { describe, expect, it } from "vitest";
import { nodeIsLegalInDomain } from "./catalog";
import { createDefaultMaterialDocument, createDefaultMaterialFunctionDocument, type MaterialBlendMode, type MaterialFunctionDocument } from "./document";
import { lowerMaterialDocument } from "./lower";
import { validateMaterialDocument } from "./validate";

function pane(blendMode: MaterialBlendMode, inFunction = false) {
  const doc = createDefaultMaterialDocument("Pane");
  doc.blendMode = blendMode;
  const functions: Record<string, MaterialFunctionDocument> = {};
  const scene = { id: "scene", type: "input.sceneColor", position: { x: 0, y: 0 }, properties: {} };
  if (inFunction) {
    const fn = functions["behind"] = createDefaultMaterialFunctionDocument("Behind");
    fn.inputs = [];
    fn.outputs = [{ id: "color", name: "Color", type: "vec3" }];
    fn.nodes = [scene, { id: "outputs", type: "function.output", position: { x: 0, y: 0 }, properties: {} }];
    fn.edges = [{ id: "out", sourceNodeId: "scene", sourcePinId: "rgb", targetNodeId: "outputs", targetPinId: "color" }];
    doc.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "behind" } });
  } else doc.nodes.push(scene);
  doc.edges.push({ id: "shown", sourceNodeId: inFunction ? "call" : "scene", sourcePinId: inFunction ? "color" : "rgb", targetNodeId: "output", targetPinId: "emissive" });
  return { doc, functions };
}

describe("Scene Color in a Surface Material", () => {
  it.each(["translucent", "additive", "multiply"] as const)("reads the scene behind a %s one", (blendMode) => {
    const { doc, functions } = pane(blendMode);
    expect(validateMaterialDocument(doc, { functions })).toEqual([]);
    const lowered = lowerMaterialDocument(doc, { functions });
    expect(lowered.ok && lowered.plan.bufferRequirements.sceneColor).toBe(true);
  });

  it.each([["opaque", false], ["masked", false], ["opaque", true]] as const)("has an error in a surface nothing shows through: %s, in a Material Function %s", (blendMode, inFunction) => {
    const { doc, functions } = pane(blendMode, inFunction);
    expect(validateMaterialDocument(doc, { functions })).toContainEqual({
      code: "material.sceneColorBlend", severity: "error", nodeId: inFunction ? "call" : "scene",
      message: expect.stringMatching(/^"Scene Color" .*Blend Mode to Translucent, Additive or Multiply\.$/),
    });
    expect(lowerMaterialDocument(doc, { functions }).ok).toBe(false);
  });

  it("is not for a Landscape, and reads the picture in a Post-Process Material as before", () => {
    expect(nodeIsLegalInDomain("input.sceneColor", "landscape")).toBe(false);
    expect(["surface", "postProcess"].every((domain) => nodeIsLegalInDomain("input.sceneColor", domain as "surface"))).toBe(true);
    expect(validateMaterialDocument(createDefaultMaterialDocument("Grade", "postProcess"))).toEqual([]);
  });
});

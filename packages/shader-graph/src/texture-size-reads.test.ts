import { expect, it } from "vitest";
import { createDefaultMaterialDocument } from "./document";
import { lowerMaterialDocument, materialTextureReads } from "./lower";

it("uploads a texture once where a Texture Sample reads it as Color and Texture Size its size", () => {
  const doc = createDefaultMaterialDocument("Sized");
  const node = (id: string, type: string, properties: Record<string, unknown> = {}) => void doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
  const wire = (from: string, pin: string, to: string, target: string) => void doc.edges.push({ id: `${from}-${to}-${target}`, sourceNodeId: from, sourcePinId: pin, targetNodeId: to, targetPinId: target });
  doc.edges = [];
  node("map", "param.texture", { name: "Map", textureGuid: "wall" });
  node("size", "texture.size");
  node("sample", "texture.sample");
  wire("map", "out", "size", "texture");
  wire("map", "out", "sample", "texture");
  wire("size", "texelSize", "sample", "uv");
  wire("sample", "rgb", "output", "baseColor");
  const lowered = lowerMaterialDocument(doc, {});
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  expect(lowered.plan.textures).toEqual([{ operationId: "map", textureGuid: "wall", read: "linearColor" }]);
  expect(materialTextureReads(lowered.plan.operations.find(({ id }) => id === "map")!)).toEqual(["linearColor"]);
});

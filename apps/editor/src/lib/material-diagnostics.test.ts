import { expect, it } from "vitest";
import { createDefaultMaterialDocument, DEFAULT_MATERIAL_EMIT_LIGHT, type MaterialDocument } from "@haptic/shader-graph";
import { materialDocumentDiagnostics } from "./material-diagnostics";

const codes = (material: MaterialDocument) =>
  materialDocumentDiagnostics({ material, materialFunction: null, instance: null }, {}).map(({ code }) => code).filter((code) => code.startsWith("material.emitLight"));

it("says that Emit Light finds no color in an Emissive each pixel decides, until the color is Custom", () => {
  const document = createDefaultMaterialDocument();
  document.nodes.push({ id: "time", type: "input.time", position: { x: 0, y: 0 }, properties: {} });
  document.edges.push({ id: "glow", sourceNodeId: "time", sourcePinId: "time", targetNodeId: "output", targetPinId: "emissive" });
  expect(codes(document)).toEqual([]);
  const light = { ...DEFAULT_MATERIAL_EMIT_LIGHT, enabled: true };
  expect(codes({ ...document, emitLight: light })).toEqual(["material.emitLight.color"]);
  expect(codes({ ...document, emitLight: { ...light, source: "custom" } })).toEqual([]);
});

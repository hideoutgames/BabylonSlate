import { expect, it } from "vitest";
import { createDefaultMaterialDocument, type MaterialFunctionDocument } from "@haptic/shader-graph";
import { materialFailureMessage } from "./material-failures";

it("names the Material, then each failing node once, through the Material Function that holds it", () => {
  const position = { x: 0, y: 0 };
  const document = createDefaultMaterialDocument("Rock");
  document.nodes.push(
    { id: "glsl", type: "custom.glsl", position, properties: {} },
    { id: "call", type: "function.call", position, properties: { functionGuid: "blur" } },
  );
  const functions = { blur: { name: "Blur", nodes: [{ id: "inner", type: "custom.glsl", position, properties: {} }], edges: [] } as unknown as MaterialFunctionDocument };
  expect(materialFailureMessage('Material "Rock"', [
    { nodeId: "glsl", message: "line 1" }, { nodeId: "glsl", message: "line 2" }, { nodeId: "call/inner", message: "line 3" },
  ], document, functions)).toBe('Material "Rock", node "Custom GLSL": line 1; line 2; node "Blur › Custom GLSL": line 3');
  // A failure no node is known for, or a node the document no longer has, still names the Material.
  expect(materialFailureMessage('Material "Rock"', [{ message: "Too many varyings" }], document, functions)).toBe('Material "Rock": Too many varyings');
  expect(materialFailureMessage('Material "Rock"', [{ nodeId: "gone", message: "line 1" }], document, functions)).toBe('Material "Rock": line 1');
});

import { expect, it } from "vitest";
import { createDefaultMaterialDocument, type MaterialFunctionDocument } from "@haptic/shader-graph";
import { forgetMaterialProgramFailure, materialFailureMessage, materialProgramFailure, noteMaterialProgramFailure } from "./material-failures";

it("names the Material, then each failing node once, through the Material Function that holds it", () => {
  const position = { x: 0, y: 0 };
  const document = createDefaultMaterialDocument("Rock");
  document.nodes.push(
    { id: "glsl", type: "custom.glsl", position, properties: {} },
    { id: "call", type: "function.call", position, properties: { functionGuid: "blur" } },
  );
  const functions = { blur: { name: "Blur", inputs: [], outputs: [], nodes: [{ id: "inner", type: "custom.glsl", position, properties: {} }], edges: [] } as unknown as MaterialFunctionDocument };
  expect(materialFailureMessage('Material "Rock"', [
    { nodeId: "glsl", message: "line 1" }, { nodeId: "glsl", message: "line 2" }, { nodeId: "call/inner", message: "line 3" },
  ], document, functions)).toBe('Material "Rock", node "Custom GLSL": line 1; line 2; node "Blur › Custom GLSL": line 3');
  // A failure no node is known for, or a node the document no longer has, still names the Material.
  expect(materialFailureMessage('Material "Rock"', [{ message: "Too many varyings" }], document, functions)).toBe('Material "Rock": Too many varyings');
  expect(materialFailureMessage('Material "Rock"', [{ nodeId: "gone", message: "line 1" }], document, functions)).toBe('Material "Rock": line 1');
});

it("forgets a program that built after all, and keeps a bounded number of failed programs", () => {
  const failure = [{ code: "material.compile.failed", severity: "error" as const, message: "Too many varyings" }];
  noteMaterialProgramFailure({ programHash: "transient" }, failure);
  expect(materialProgramFailure({ programHash: "transient" })).toBe(failure);
  forgetMaterialProgramFailure({ programHash: "transient" });
  expect(materialProgramFailure({ programHash: "transient" })).toBeUndefined();
  for (let edit = 0; edit <= 256; edit += 1) noteMaterialProgramFailure({ programHash: `edit-${edit}` }, failure);
  expect(materialProgramFailure({ programHash: "edit-0" })).toBeUndefined();
  expect(materialProgramFailure({ programHash: "edit-256" })).toBe(failure);
});

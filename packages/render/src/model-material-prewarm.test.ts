import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { expect, it, vi } from "vitest";
import { compileMaterialPlan } from "./material-compiler";
import { prewarmModelMaterial } from "./model-material-prewarm";
import { createTestEngine } from "./test-support/test-engine";

it("compiles the Material for each part the Model draws, one after another, and not for its hidden placeholder", async () => {
  const { engine, scene } = createTestEngine();
  const lowered = lowerMaterialDocument(createDefaultMaterialDocument());
  if (!lowered.ok) throw new Error("The default Material does not lower");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "slot" });
  if (!compiled.ok) throw new Error("The default Material does not compile");
  const { material } = compiled;
  const model = MeshBuilder.CreateBox("placeholder", {}, scene);
  model.isVisible = false;
  for (const name of ["body", "head"]) MeshBuilder.CreateBox(name, {}, scene).parent = model;
  new Mesh("__root__", scene).parent = model;

  const events: string[] = [];
  const force = material.forceCompilationAsync.bind(material);
  vi.spyOn(material, "forceCompilationAsync").mockImplementation(async (mesh) => {
    events.push(`start ${mesh.name}`);
    await force(mesh);
    events.push(`end ${mesh.name}`);
  });
  await prewarmModelMaterial(material, model);

  expect(events).toEqual(["start body", "end body", "start head", "end head"]);
  engine.dispose();
});

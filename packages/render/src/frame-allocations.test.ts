import { afterEach, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { hasRevisionTrackedDynamicMesh } from "./dynamic-runtime-mesh";
import { memberLevel } from "./model-lod";
import { mayReflectNow } from "./reflective-materials";
import { journalFollows } from "./render-change-journal";
import { screenShadowsPlaceholder } from "./screen-shadows";
import { hasStockVertexStage } from "./shadow-material-policy";
import { allocatedBytesPerCall } from "./test-support/allocated-bytes";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

function drawn() {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine), mesh = MeshBuilder.CreateBox("box", {}, scene);
  mesh.material = new StandardMaterial("material", scene);
  return { scene, mesh, instance: mesh.createInstance("instance") };
}

/** Asked of every mesh, caster or lit draw of a pass. An object is 16 bytes at least; the bound leaves room for the process's own work. */
it.each([
  ["whether a mesh reflects", ({ mesh }) => { mayReflectNow(mesh); }],
  ["whether the change log follows a node", ({ mesh }) => { journalFollows(mesh); }],
  ["a pool member's level", ({ instance }) => { memberLevel(instance); }],
  ["whether a mesh's data is its runtime's", ({ mesh }) => { hasRevisionTrackedDynamicMesh(mesh); }],
  ["whether a Material moves vertices", ({ mesh }) => { hasStockVertexStage(mesh.material!); }],
  ["the texture a pass without screen shadows binds", ({ scene }) => { screenShadowsPlaceholder(scene); }],
] satisfies [string, (from: ReturnType<typeof drawn>) => void][])("answers %s without allocating", (_name, ask) => {
  const from = drawn();
  expect(allocatedBytesPerCall(() => ask(from))).toBeLessThan(4);
});

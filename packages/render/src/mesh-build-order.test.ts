import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { renewBuildOrder, sortBuiltSince } from "./mesh-build-order";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });
const createScene = () => {
  const engine = new NullEngine();
  engines.push(engine);
  return new Scene(engine, { useMaterialMeshMap: true });
};

describe("mesh build order", () => {
  it("places renewed meshes among the ones built between them, after every other mesh", () => {
    const scene = createScene();
    const [a, b, guide, c] = ["a", "b", "guide", "c"].map((name) => new Mesh(name, scene)) as [Mesh, Mesh, Mesh, Mesh];
    const since = scene.getUniqueId();
    renewBuildOrder([c, b]);
    new Mesh("new", scene);
    renewBuildOrder([a]);
    sortBuiltSince(scene, since);
    expect(scene.meshes.map(({ name }) => name)).toEqual(["guide", "b", "c", "new", "a"]);
    expect(new Set(scene.meshes.map(({ uniqueId }) => uniqueId)).size).toBe(5);
    expect(guide.uniqueId).toBeLessThan(since);
  });

  it("leaves a Material's record of its meshes able to forget a renewed one", () => {
    const scene = createScene();
    const material = new StandardMaterial("material", scene);
    const mesh = new Mesh("mesh", scene);
    mesh.material = material;
    renewBuildOrder([mesh]);
    expect(material.getBindedMeshes()).toEqual([mesh]);
    mesh.material = null;
    expect(material.getBindedMeshes()).toEqual([]);
  });
});

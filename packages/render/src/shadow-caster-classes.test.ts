import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { ShadowCasterClasses } from "./shadow-caster-classes";

const engines: NullEngine[] = [];
afterEach(() => { while (engines.length) engines.pop()!.dispose(); });

/** Four instances of a box, a root without geometry and a box of its own, classified as the shadow controller does. */
function world() {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  const material = new StandardMaterial("shared", scene);
  const source = MeshBuilder.CreateBox("source", {}, scene);
  source.material = material;
  const instances = ["a", "b", "c", "d"].map((name) => source.createInstance(name));
  const root = new Mesh("root", scene);
  const own = MeshBuilder.CreateBox("own", {}, scene);
  own.material = new StandardMaterial("own", scene);
  const moved: string[] = [];
  const classes = new ShadowCasterClasses(scene, (mesh) => moved.push(mesh.name));
  const drawing = new Set<string>();
  for (const mesh of [...instances, root, own]) classes.add(mesh);
  const classify = (blended = false) => {
    moved.length = 0;
    classes.classify(blended, (mesh: AbstractMesh, noDepth) => { if (noDepth) drawing.delete(mesh.name); else drawing.add(mesh.name); });
    return [...drawing].sort().join(" ");
  };
  return { scene, material, source, instances, root, own, classes, classify, moved };
}

describe("which casters may draw into a shadow map", () => {
  it("follows geometry, a shared Material's blending, and an instance's own visibility, in the call after each", () => {
    const { scene, material, source, instances, root, own, classes, classify } = world();
    expect(classify()).toBe("a b c d own");
    MeshBuilder.CreateSphere("ball", {}, scene).geometry!.applyToMesh(root);
    expect(classify()).toBe("a b c d own root");
    root.geometry!.releaseForMesh(root);
    expect(classify()).toBe("a b c d own");
    // Nothing notes a Material's alpha.
    material.alpha = 0.5;
    expect(classify()).toBe("own");
    // A map that draws blended parts draws them all.
    expect(classify(true)).toBe("a b c d own");
    expect(classify()).toBe("own");
    material.alpha = 1;
    expect(classify()).toBe("a b c d own");
    own.visibility = 0.5;
    expect(classify()).toBe("a b c d");
    own.visibility = 1;
    expect(classify()).toBe("a b c d own");
    const parts = new MultiMaterial("parts", scene);
    parts.subMaterials = [new StandardMaterial("part", scene)];
    source.material = parts;
    expect(classify()).toBe("a b c d own");
    parts.subMaterials[0]!.alpha = 0.5;
    expect(classify()).toBe("own");
    source.material = material;
    classes.remove(instances[0]!);
    instances[0]!.dispose();
    material.alpha = 0.5;
    classify();
    material.alpha = 1;
    expect(classify()).toBe("b c d own");
    expect(classes.misses).toBe(0);
  });

  it("asks one member of a still batch, and no root", () => {
    const { material, root, classify } = world();
    classify();
    classify();
    const asked = vi.spyOn(material, "needAlphaBlendingForMesh");
    // The replaced method answers each mesh for itself, so every member is asked.
    classify();
    expect(asked.mock.calls.length).toBeGreaterThanOrEqual(4);
    asked.mockRestore();
    delete (material as unknown as Record<string, unknown>).needAlphaBlendingForMesh;
    const transparency = vi.spyOn(material, "needAlphaBlending");
    const levels = vi.spyOn(root, "getLODLevels");
    transparency.mockClear();
    for (let call = 0; call < 32; call++) classify();
    // One member a call, and the rotating check's one caster.
    expect(transparency.mock.calls.length).toBeLessThanOrEqual(2 * (32 + 32));
    expect(levels.mock.calls.length).toBeLessThanOrEqual(8);
  });

  it("names the casters whose world box may have changed", () => {
    const { root, instances, classify, moved } = world();
    classify();
    classify();
    expect(moved).toEqual([]);
    root.position.x = 5;
    root.computeWorldMatrix(true);
    instances[1]!.position.x = 5;
    instances[1]!.computeWorldMatrix(true);
    classify();
    expect(moved).toEqual(["root", "b"]);
  });

  it("finds an answer changed with nothing noted within its rotating check, and counts it", () => {
    const { root, classes, classify, scene } = world();
    classify();
    // Babylon's own field, past every write the journal hears.
    (root as unknown as { _geometry: unknown })._geometry = MeshBuilder.CreateBox("donor", {}, scene).geometry;
    let calls = 0;
    while (!classify().includes("root") && calls < 64) calls++;
    expect(calls).toBeLessThanOrEqual(32);
    expect(classes.misses).toBe(1);
  });

  it("asks everyone again after a pause, in which it holds the journal open for no one", () => {
    const { material, classes, classify, scene } = world();
    classify();
    classes.pause();
    expect((scene as unknown as { _hapticRenderChanges?: unknown })._hapticRenderChanges).toBeUndefined();
    material.alpha = 0.5;
    expect(classify()).toBe("own");
  });
});

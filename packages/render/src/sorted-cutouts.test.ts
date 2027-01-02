import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { applyComponentSorting } from "./sorting";

it("has an opaque Material draw a Sprite among the cut-out visuals and any other mesh in the opaque list, and leaves the Materials no Sprite uses alone", () => {
  const engine = new NullEngine(), scene = new Scene(engine);
  try {
    const [first, later, other] = ["first", "later", "other"].map((name) => new StandardMaterial(name, scene)) as [StandardMaterial, StandardMaterial, StandardMaterial];
    const sprite = MeshBuilder.CreatePlane("sprite", { size: 1 }, scene), box = MeshBuilder.CreateBox("box", { size: 1 }, scene);
    sprite.material = first;
    applyComponentSorting(sprite, ["Default"]);
    expect([first.needAlphaTestingForMesh(sprite), first.needAlphaTestingForMesh(box)]).toEqual([true, false]);
    expect(later.needAlphaTestingForMesh(sprite)).toBe(false);
    sprite.material = later;
    expect([later.needAlphaTestingForMesh(sprite), later.needAlphaTestingForMesh(box)]).toEqual([true, false]);
    box.material = other;
    applyComponentSorting(sprite, ["Default"], "Default", 2);
    // A pass keeps the answers of a Material with the stock function instead of asking for each mesh.
    expect(other.needAlphaTestingForMesh).toBe(Material.prototype.needAlphaTestingForMesh);
  } finally { scene.dispose(); engine.dispose(); }
});

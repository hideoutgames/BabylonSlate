import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import { rigBoneNode, rigExtent } from "./rig-preview-nodes";

const engines: NullEngine[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
});

function rigRoot(): { scene: Scene; root: TransformNode; child(name: string): TransformNode } {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine), root = new TransformNode("root", scene);
  return { scene, root, child: (name) => { const node = new TransformNode(name, scene); node.parent = root; return node; } };
}

describe("a previewed rig's nodes", () => {
  it("finds a skinned bone's linked node before a joint of that name, and no wrapper, overlay or camera", () => {
    const { scene, root, child } = rigRoot();
    const joint = child("hip"), linked = child("linked");
    child("__root__");
    child("hip_overlay");
    new FreeCamera("eye", Vector3.Zero(), scene).parent = root;
    // Both previews look a joint up by its name while the Model has no bone of it.
    expect(rigBoneNode(root, "hip")).toBe(joint);
    const mesh = MeshBuilder.CreateBox("body", {}, scene);
    mesh.parent = root;
    mesh.skeleton = new Skeleton("skeleton", "skeleton", scene);
    new Bone("hip", mesh.skeleton, null, Matrix.Identity()).linkTransformNode(linked);
    new Bone("loose", mesh.skeleton, null, Matrix.Identity());
    expect(rigBoneNode(root, "hip")).toBe(linked);
    for (const name of ["loose", "__root__", "hip_overlay", "eye", "missing"]) expect(rigBoneNode(root, name)).toBeNull();
  });

  it("measures the rig's longest side, and 1 for a rig without a size", () => {
    const { scene, root } = rigRoot();
    expect(rigExtent(root)).toBe(1);
    MeshBuilder.CreateBox("body", { width: 2, height: 30, depth: 4 }, scene).parent = root;
    expect(rigExtent(root)).toBe(30);
    root.scaling.setAll(0.5);
    expect(rigExtent(root)).toBe(15);
  });
});

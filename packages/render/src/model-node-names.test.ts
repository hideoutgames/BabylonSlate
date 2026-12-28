import { expect, it } from "vitest";
import { parseGlbForBrowse } from "@haptic/assets";
import { gltfByNumbers } from "@haptic/assets/test-support/gltf-by-numbers";
import { createTestEngine } from "./test-support/test-engine";
import { loadModelContainer } from "./model-container";

it("calls the joints of a skin that has no names what the import calls the Skeleton's bones", async () => {
  // Attach to Bone, sockets and retargeting find a bone by the name its Skeleton lists.
  const bytes = gltfByNumbers({
    nodes: [{ mesh: 0, skin: 0 }, { children: [2] }, { name: "Tip" }],
    skins: [{ joints: [1, 2] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] }],
  }, [
    { values: [0, 0, 0, 1, 0, 0, 0, 1, 0], size: 3 },
    { values: new Uint8Array(12), size: 4 },
    { values: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], size: 4 },
  ]);
  const { scene, engine } = createTestEngine();
  try {
    const container = await loadModelContainer(scene, bytes, "rig.glb");
    const bones = container.skeletons[0]!.bones;
    expect(bones.map((bone) => bone.name)).toEqual(["Node_1", "Tip"]);
    expect(bones.map((bone) => bone.getTransformNode()?.name)).toEqual(["Node_1", "Tip"]);
    expect(parseGlbForBrowse(bytes)!.bones.map((bone) => bone.name)).toEqual(["Node_1", "Tip"]);
    container.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

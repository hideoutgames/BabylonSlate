import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { SkeletonSocket } from "@haptic/assets";
import { expect, it } from "vitest";
import { attachSkeletonSocketPreview } from "./skeleton-socket-preview";
import { createTestEngine } from "./test-support/test-engine";

// An FBX file in centimetres keeps a 1/100 node above its bones; the Import Scale of 100 undoes it.
it.each([
  ["a glTF file in metres", [1, 1, 1], 100],
  ["an FBX file's 1/100 node", [0.01, 0.01, 0.01], 100],
  ["a bone stretched on one axis, at another Import Scale", [4, 0.5, 1], 20],
] as const)("places a socket at its centimetres and reads a moved one back in them: %s", (_name, rig, importScale) => {
  const { scene, engine } = createTestEngine();
  const root = new TransformNode("root", scene);
  root.scaling.setAll(importScale);
  const armature = new TransformNode("Armature", scene);
  armature.parent = root;
  armature.scaling = Vector3.FromArray([...rig]);
  const hand = new TransformNode("Hand", scene);
  hand.parent = armature;
  const socket: SkeletonSocket = { name: "Grip", bone: "Hand", position: [10, 20, 30], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  const preview = attachSkeletonSocketPreview(root, scene, [socket]);
  const marker = preview.marker("Grip")!;
  const close = (actual: readonly number[], expected: readonly number[]) =>
    actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, 5));
  close(marker.getAbsolutePosition().asArray(), [10, 20, 30]);
  close(preview.offsetOf("Grip")!.position, [10, 20, 30]);
  marker.setAbsolutePosition(marker.getAbsolutePosition().add(new Vector3(5, 0, 0)));
  close(preview.offsetOf("Grip")!.position, [15, 20, 30]);
  preview.dispose();
  scene.dispose();
  engine.dispose();
});

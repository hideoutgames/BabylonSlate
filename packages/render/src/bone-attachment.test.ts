import { Bone } from "@babylonjs/core/Bones/bone";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { afterEach, describe, expect, it } from "vitest";
import { isPlayEngineCommandType, readSnapshotHeader, snapshotFloatCount, SNAPSHOT_FLAG_VISIBLE, type ActorSlot } from "@haptic/bridge";
import { readActorSlot } from "@haptic/bridge/read-actor-slot";
import { createInProcessRuntime } from "@haptic/runtime";
import { identityTransform } from "@haptic/core";
import { encodeGlbJsonBin, installAssetBytes, normalizeModelPayload, splitGlbJsonBin } from "@haptic/assets";
import { beginSlotModelAnimLoad } from "./glb-anim";
import { encodeTriangleGlb } from "./glb-test-fixtures";
import { createTestEngine } from "./test-support/test-engine";
import * as snapshot from "./snapshot-apply";
import * as attachments from "./bone-attachment";
import { writeSampledAudioPoses, type SampledAudioPose } from "./snapshot-sync";

const handles: ReturnType<typeof createTestEngine>[] = [];
afterEach(() => { for (const { scene, engine } of handles.splice(0)) { scene.dispose(); engine.dispose(); } });

function fixture() {
  const handle = createTestEngine();
  handles.push(handle);
  const binding = snapshot.createSnapshotSceneBinding();
  const child = new Mesh("actor-1", handle.scene);
  const target = new Mesh("actor-2", handle.scene);
  binding.meshes.set(1, child);
  binding.meshes.set(2, target);
  const actor = (slotId: number): ActorSlot => ({ slotId, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE });
  const childSlot = actor(1);
  const targetSlot = actor(2);
  const apply = () => snapshot.applySnapshotToScene(handle.scene, binding, { actors: [childSlot, targetSlot], actorCount: 2, frameId: 1, tickIndex: 1 });
  const attach = (name: string) => {
    expect(snapshot.applyAttachToBone).toBeTypeOf("function");
    snapshot.applyAttachToBone(binding, { type: "attachToBone", slotId: 1, targetSlotId: 2, boneName: name });
  };
  return { ...handle, binding, child, target, childSlot, targetSlot, apply, attach };
}

describe("render bone attachment", () => {
  it("retains singleton component motion on a bone without shifting the actor audio pose", () => {
    const { scene, binding, target, childSlot, targetSlot, attach, apply } = fixture();
    snapshot.applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, primaryComponentId: "visual", meshKind: "box", meshAssetGuid: null });
    const child = binding.meshes.get(1)!;
    const hand = new TransformNode("Hand", scene);
    hand.parent = target;
    hand.position.y = 2;
    hand.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2);
    targetSlot.position.x = childSlot.position.x = 10;
    attach("Hand");
    for (const x of [1, 3]) {
      snapshot.applyComponentTransformsCommand(binding, { type: "setComponentTransforms", slotId: 1, parts: [{ componentId: "visual", transform: {
        ...identityTransform(), position: { x, y: 0, z: 0 },
      } }] });
      apply();
      expect(binding.meshes.get(1)).toBe(child);
      expect(child.getAbsolutePosition().x).toBeCloseTo(10);
      expect(child.getAbsolutePosition().y).toBeCloseTo(2);
      expect(child.getAbsolutePosition().z).toBeCloseTo(-x);
      const poses: SampledAudioPose[] = [];
      writeSampledAudioPoses({ actors: [childSlot, targetSlot], actorCount: 2 }, poses, new Set([1, 2]));
      attachments.applyBoneAttachmentAudioPoses(binding, poses);
      expect(poses[0]!.position.x).toBeCloseTo(10);
      expect(poses[0]!.position.y).toBeCloseTo(2);
      expect(poses[0]!.position.z).toBeCloseTo(0);
    }
  });

  it("leaves an actor let go in place where it was last drawn, through later snapshots and its bone's actor going", () => {
    const { scene, binding, child, target, childSlot, targetSlot, attach, apply } = fixture();
    const hand = new TransformNode("Hand", scene);
    hand.parent = target;
    hand.position.y = 2;
    targetSlot.position.x = childSlot.position.x = 10;
    attach("Hand");
    apply();
    expect(child.getAbsolutePosition().asArray()).toEqual([10, 2, 0]);
    snapshot.applyAttachToBone(binding, { type: "attachToBone", slotId: 1, targetSlotId: null, boneName: "", keepPlace: true });
    snapshot.retirePlaySlot(binding, 2);
    childSlot.position.x = 10.5;
    snapshot.applySnapshotToScene(scene, binding, { actors: [childSlot], actorCount: 1, frameId: 2, tickIndex: 2 });
    expect(child.computeWorldMatrix(true).getTranslation().asArray()).toEqual([10, 2, 0]);
    // Let go the plain way, it goes where its snapshot has it.
    snapshot.applyAttachToBone(binding, { type: "attachToBone", slotId: 1, targetSlotId: null, boneName: "" });
    snapshot.applySnapshotToScene(scene, binding, { actors: [childSlot], actorCount: 1, frameId: 3, tickIndex: 3 });
    expect(child.computeWorldMatrix(true).getTranslation().asArray()).toEqual([10.5, 0, 0]);
  });

  it("updates spatial audio poses from animated attachments while keeping other emitters unchanged", () => {
    const { scene, binding, target, childSlot, targetSlot, attach, apply } = fixture();
    const hand = new TransformNode("Hand", scene);
    hand.parent = target;
    hand.position.y = 3;
    hand.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2);
    targetSlot.position.x = 10;
    childSlot.position.x = 10;
    attach("Hand");
    apply();
    const poses: SampledAudioPose[] = [];
    writeSampledAudioPoses({ actors: [childSlot, targetSlot], actorCount: 2 }, poses, new Set([1, 2]));
    expect(attachments.applyBoneAttachmentAudioPoses).toBeTypeOf("function");
    attachments.applyBoneAttachmentAudioPoses(binding, poses);
    expect(poses[0]!.position.y).toBeCloseTo(3);
    expect(poses[0]!.position.qy).toBeCloseTo(Math.SQRT1_2);
    expect(poses[1]!.position).toEqual({ x: 10, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 });
    hand.position.y = 5;
    apply();
    attachments.applyBoneAttachmentAudioPoses(binding, poses);
    expect(poses[0]!.position.y).toBeCloseTo(5);
  });

  it.each(["light:spot", "camera"])("moves attached %s components with the bone and their component offset", (meshKind) => {
    const { scene, binding, target, targetSlot, childSlot, attach, apply } = fixture();
    snapshot.applyAssignMesh(scene, binding, {
      type: "assignMesh", slotId: 1, meshAssetGuid: null, meshKind,
      parts: [{ componentId: "component", meshKind, meshAssetGuid: null, position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }],
    });
    const hand = new TransformNode("Hand", scene);
    hand.parent = target;
    hand.position.y = 2;
    hand.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2);
    targetSlot.position.x = 10;
    childSlot.position.x = 10;
    attach("Hand");
    apply();
    const entity = meshKind === "camera" ? binding.cameras.get(1) as UniversalCamera : binding.lights.get(1) as SpotLight;
    expect(entity.position.x).toBeCloseTo(10);
    expect(entity.position.y).toBeCloseTo(2);
    expect(entity.position.z).toBeCloseTo(-1);
    if (entity instanceof SpotLight) expect(entity.direction.x).toBeCloseTo(1);
    else expect(entity.rotationQuaternion!.y).toBeCloseTo(Math.SQRT1_2);
    hand.position.y = 4;
    apply();
    expect(entity.position.y).toBeCloseTo(4);
  });

  it("routes a runtime attachment and composes its published world snapshot exactly once", async () => {
    const { scene, binding, target, child } = fixture();
    binding.meshes.clear();
    binding.meshes.set(0, target);
    binding.meshes.set(1, child);
    const hand = new TransformNode("Hand", scene);
    hand.parent = target;
    hand.position.y = 2;
    const runtime = createInProcessRuntime({ seed: 1, onCommand: (command) => {
      if (isPlayEngineCommandType(command.type) && command.type === "attachToBone") snapshot.applyAttachToBone(binding, command);
    } });
    try {
      await runtime.loadScripts([
        { assetGuid: "hero", classId: "Hero", parentClassId: "Actor", source: "", anchors: [], entryPoints: [] },
        { assetGuid: "item", classId: "Item", parentClassId: "Actor", source: 'export function onBeginPlay(ctx) { ctx.attachToBone(ctx.self, ctx.getActorOfClass("Hero"), "Hand"); }', anchors: [], entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }] },
      ]);
      const actor = runtime.spawnScriptedActor({ classId: "Hero", transform: { position: { x: 10, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }, scale: { x: 2, y: 2, z: 2 } } })!;
      runtime.spawnScriptedActor({ classId: "Item" });
      runtime.start();
      const renderTick = () => {
        runtime.tick();
        const buffer = new Float32Array(snapshotFloatCount(runtime.snapshotCapacity));
        expect(runtime.copySnapshot(buffer)).toBe(true);
        const header = readSnapshotHeader(buffer);
        const actors = Array.from({ length: header.actorCount }, (_, index) => readActorSlot(buffer, index));
        snapshot.applySnapshotToScene(scene, binding, { actors, actorCount: actors.length, frameId: header.frameId, tickIndex: header.tickIndex });
      };
      renderTick();
      expect(child.getAbsolutePosition().x).toBeCloseTo(6);
      actor.transform.position.x = 20;
      hand.position.y = 3;
      renderTick();
      expect(child.getAbsolutePosition().x).toBeCloseTo(14);
    } finally { runtime.stop(); }
  });

  it("follows a hidden skin on a later model component through bone animation and target transforms", () => {
    const { scene, target, child, childSlot, targetSlot, attach, apply } = fixture();
    const unrelated = new Mesh("body", scene);
    unrelated.parent = target;
    unrelated.skeleton = new Skeleton("unrelated", "unrelated", scene);
    new Bone("Head", unrelated.skeleton);
    const skin = new Mesh("hands", scene);
    skin.parent = target;
    skin.position.x = 1;
    skin.isVisible = false;
    const skeleton = new Skeleton("hands", "hands", scene);
    skin.skeleton = skeleton;
    const hand = new Bone("Hand.R", skeleton, null, Matrix.Translation(0, 2, 0));
    targetSlot.position.x = 10;
    targetSlot.rotation = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
    targetSlot.scale = { x: 2, y: 2, z: 2 };
    // Runtime snapshots already compose the actor's ordinary parent transform.
    childSlot.position = { ...targetSlot.position };
    childSlot.rotation = { ...targetSlot.rotation };
    childSlot.scale = { x: 6, y: 6, z: 6 };
    attach("Hand.R");
    apply();
    // 64-bit matrices: equal to the last few places, not to the bit.
    const close = (values: number[], expected: number[]) => values.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, 9));
    close(child.getAbsolutePosition().asArray(), [6, 2, 0]);
    const scale = new Vector3();
    child.getWorldMatrix().decompose(scale);
    close(scale.asArray(), [6, 6, 6]);
    hand.setPosition(new Vector3(0, 4, 0));
    apply();
    expect(child.getAbsolutePosition().x).toBeCloseTo(2);
    expect(child.parent).toBeNull();
  });

  it("keeps attachments sharing one unlinked skeleton in step with its bones on every pass", () => {
    const { scene, binding, target, child, childSlot, targetSlot, attach } = fixture();
    const second = new Mesh("actor-3", scene);
    binding.meshes.set(3, second);
    const skin = new Mesh("hands", scene);
    skin.parent = target;
    const skeleton = skin.skeleton = new Skeleton("hands", "hands", scene);
    const left = new Bone("Hand.L", skeleton, null, Matrix.Translation(0, 2, 0));
    const right = new Bone("Hand.R", skeleton, null, Matrix.Translation(0, 5, 0));
    targetSlot.position.x = childSlot.position.x = 10;
    const secondSlot: ActorSlot = { ...childSlot, slotId: 3 };
    attach("Hand.L");
    snapshot.applyAttachToBone(binding, { type: "attachToBone", slotId: 3, targetSlotId: 2, boneName: "Hand.R" });
    const apply = () => snapshot.applySnapshotToScene(scene, binding, { actors: [childSlot, targetSlot, secondSlot], actorCount: 3, frameId: 1, tickIndex: 1 });
    apply();
    expect(child.getAbsolutePosition().asArray()).toEqual([10, 2, 0]);
    expect(second.getAbsolutePosition().asArray()).toEqual([10, 5, 0]);
    left.setPosition(new Vector3(0, 3, 0));
    right.setPosition(new Vector3(0, 7, 0));
    apply();
    expect(child.getAbsolutePosition().asArray()).toEqual([10, 3, 0]);
    expect(second.getAbsolutePosition().asArray()).toEqual([10, 7, 0]);
  });

  it("attaches to linked and hierarchy bones using their world transforms and keeps snapshot offsets local", () => {
    const { scene, target, child, childSlot, targetSlot, attach, apply } = fixture();
    const hand = new TransformNode("Hand", scene);
    hand.parent = target;
    hand.position.set(1, 2, 0);
    hand.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2);
    targetSlot.position.x = 10;
    childSlot.position.x = 10;
    childSlot.position.z = 2;
    attach("Hand");
    apply();
    expect(child.getAbsolutePosition().x).toBeCloseTo(13);
    expect(child.getAbsolutePosition().y).toBeCloseTo(2);
    const skeleton = new Skeleton("skin", "skin", scene);
    target.skeleton = skeleton;
    const bone = new Bone("LinkedHand", skeleton);
    bone.linkTransformNode(hand);
    attach("LinkedHand");
    hand.position.x = 3;
    apply();
    expect(child.getAbsolutePosition().x).toBeCloseTo(15);
  });

  it("attaches to a socket on the target's Model: its bone, offset in the bone's space", () => {
    const { scene, binding, target, child, targetSlot, childSlot, attach, apply } = fixture();
    const hand = new TransformNode("Hand", scene);
    hand.parent = target;
    hand.position.set(1, 2, 0);
    hand.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2);
    targetSlot.position.x = 10;
    childSlot.position.x = 10;
    binding.meshAssetGuids.set(2, "hero");
    binding.modelPayloads = new Map([["hero", {
      ...normalizeModelPayload({}),
      sockets: [{ name: "Grip", bone: "Hand", position: [0, 0, 1], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }],
    }]]);
    attach("Grip");
    apply();
    // The hand turns a quarter about Y, so the socket's +Z offset points along world +X.
    expect(child.getAbsolutePosition().x).toBeCloseTo(12);
    expect(child.getAbsolutePosition().y).toBeCloseTo(2);
    expect(child.getAbsolutePosition().z).toBeCloseTo(0);
    // A voice on the socket finds the same place, and nowhere on a name the model has not.
    const bones = attachments.createBonePoses(binding);
    expect(bones(2, "Grip")).toEqual({ x: expect.closeTo(12, 5), y: expect.closeTo(2, 5), z: expect.closeTo(0, 5), qx: 0, qy: expect.closeTo(Math.SQRT1_2, 5), qz: 0, qw: expect.closeTo(Math.SQRT1_2, 5) });
    hand.position.y = 5;
    expect(bones(2, "Grip")!.y).toBeCloseTo(5);
    expect([bones(2, "Foot"), bones(9, "Grip")]).toEqual([undefined, undefined]);
    hand.position.y = 2;
    // A bone name still attaches to the bone itself.
    attach("Hand");
    apply();
    expect(child.getAbsolutePosition().x).toBeCloseTo(11);
  });

  it("waits for the first snapshot of an actor spawned and attached before one held it", () => {
    const { scene, binding, child, target, childSlot, targetSlot, attach, apply } = fixture();
    const hand = new TransformNode("Hand", scene);
    hand.parent = target;
    hand.position.set(1, 2, 0);
    attach("Hand");
    // The snapshot from before the spawn: the spawned actor's visual has no transform of its own yet.
    snapshot.applySnapshotToScene(scene, binding, { actors: [targetSlot], actorCount: 1, frameId: 0, tickIndex: 0 });
    expect(child.rotationQuaternion).toBeNull();
    targetSlot.position.x = 10;
    childSlot.position.x = 10;
    apply();
    expect(child.getAbsolutePosition().asArray()).toEqual([11, 2, 0]);
  });

  it("keeps an attached actor's size and centimetre offsets whatever units its target's Model is in", async () => {
    // The break: a Model's Import Scale (100 by default) and its file's node scales reached the attached actor, so a prop
    // in a hand drew a hundred times its size, far from the hand once offset.
    const { scene, binding, target, child, targetSlot, childSlot, attach, apply } = fixture();
    const split = splitGlbJsonBin(encodeTriangleGlb())!;
    split.json.nodes = [{ name: "Rig", scale: [0.5, 0.5, 0.5], children: [1] }, { name: "Hand", mesh: 0, translation: [0, 2, 0], scale: [4, 1, 1] }];
    split.json.scenes = [{ nodes: [0] }];
    binding.meshAssetGuids.set(2, "hero");
    binding.modelPayloads = new Map([["hero", {
      ...normalizeModelPayload({}),
      sockets: [{ name: "Grip", bone: "Hand", position: [6, 5, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] }],
    }]]);
    await beginSlotModelAnimLoad(scene, binding, 2, "hero", installAssetBytes(encodeGlbJsonBin(split.json, split.bin)), target);
    const round = (value: number) => Math.round(value * 1e4) / 1e4 + 0;
    /** Its size on each axis, negative where it is mirrored, and its place. */
    const world = () => {
      const scale = new Vector3();
      const matrix = child.getWorldMatrix();
      matrix.decompose(scale);
      return { scale: scale.asArray().map((value) => round(Math.abs(value) * Math.sign(matrix.determinant()))), at: child.getAbsolutePosition().asArray().map(round) };
    };
    targetSlot.scale = { x: 2, y: 2, z: 2 };
    // Snapshots compose the target's transform: half its size, 3 cm above the hand.
    childSlot.scale = { x: 1, y: 1, z: 1 };
    childSlot.position = { x: 0, y: 6, z: 0 };
    attach("Hand");
    apply();
    // The hand stands 2 m up in a file whose rig is at half scale, on an actor at twice its size: 2 * 0.5 * 100 * 2 cm.
    expect(world()).toEqual({ scale: [1, 1, 1], at: [0, 206, 0] });
    // glTF is right-handed: the actor stands with the bone's up and forward, not mirrored into it.
    expect(child.getWorldMatrix().asArray().slice(0, 11).map(round)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    // A socket is placed in centimetres along the bone's axes (its X is four times as long, and mirrored), on an actor
    // at twice its size, and its own scale applies.
    attach("Grip");
    apply();
    expect(world()).toEqual({ scale: [2, 2, 2], at: [-12, 222, 0] });
    // A clip that scales the bone scales what it carries.
    const hand = target.getChildTransformNodes(false).find((node) => node.name === "Hand")!;
    hand.scaling.scaleInPlace(3);
    childSlot.position = { x: 0, y: 0, z: 0 };
    attach("Hand");
    apply();
    expect(world()).toEqual({ scale: [3, 3, 3], at: [0, 200, 0] });
    attach("Grip");
    apply();
    expect(world()).toEqual({ scale: [6, 6, 6], at: [-36, 230, 0] });
  });

  it("waits for model loading, survives replacement, and clears stale bindings on detach and target retirement", () => {
    const { scene, binding, target, child, attach, apply } = fixture();
    attach("Hand");
    apply();
    expect(child.getAbsolutePosition().asArray()).toEqual([0, 0, 0]);
    const hand = new TransformNode("Hand", scene);
    hand.parent = target;
    hand.position.x = 4;
    apply();
    expect(child.getAbsolutePosition().x).toBe(4);
    hand.dispose();
    const replacement = new TransformNode("Hand", scene);
    replacement.parent = target;
    replacement.position.x = 8;
    apply();
    expect(child.getAbsolutePosition().x).toBe(8);
    attach("Not Loaded Yet");
    apply();
    expect(child.getAbsolutePosition().x).toBe(0);
    attach("Hand");
    apply();
    expect(child.getAbsolutePosition().x).toBe(8);
    snapshot.applyAttachToBone(binding, { type: "attachToBone", slotId: 1, targetSlotId: null, boneName: "" });
    apply();
    expect(child.getAbsolutePosition().x).toBe(0);
    attach("Hand");
    apply();
    snapshot.retirePlaySlot(binding, 2);
    expect(child.isDisposed()).toBe(false);
    expect(child.getAbsolutePosition().x).toBe(0);
    expect(binding.boneAttachments.size).toBe(0);
    snapshot.disposeSnapshotBinding(binding);
    expect(binding.boneAttachments.size).toBe(0);
  });
});

import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestEngine } from "./test-support/test-engine";
import { applySnapshotToScene, createSnapshotSceneBinding, retirePlaySlot } from "./snapshot-apply";
import { RagdollPoseController, type RagdollCaptureResult } from "./ragdoll-pose";
import { applyAnimStateToScene, sceneAnimHostFromBinding } from "./anim-apply";
import { bindGameplayAnimationGroup } from "./glb-anim";
import type { RagdollBonePose } from "@haptic/core";

/** The `setRagdollPose` payload for `bones`: seven numbers per bone, in their order. */
function posesOf(bones: readonly RagdollBonePose[]): Float64Array {
  return Float64Array.from(bones.flatMap(({ position: p, rotation: r }) => [p.x, p.y, p.z, r.x, r.y, r.z, r.w]));
}

const handles: ReturnType<typeof createTestEngine>[] = [];
afterEach(() => { for (const { scene, engine } of handles.splice(0)) { scene.dispose(); engine.dispose(); } });

function fixture() {
  const handle = createTestEngine();
  handles.push(handle);
  const binding = createSnapshotSceneBinding();
  const root = new Mesh("actor", handle.scene);
  root.rotationQuaternion = Quaternion.Identity();
  binding.meshes.set(1, root);
  binding.snapshotMeshes = [root];
  const replies: RagdollCaptureResult[] = [];
  const controller = new RagdollPoseController(binding, (reply) => replies.push(reply));
  binding.ragdoll = controller;
  const capture = (requestId = "first", boneNames: string[] = []) => {
    controller.capture({ type: "captureRagdollPose", slotId: 1, requestId, boneNames });
    controller.update();
    return replies.at(-1)!;
  };
  return { ...handle, binding, root, controller, replies, capture };
}

describe("skeletal ragdoll pose handoff", () => {
  it("says where the actor was drawn when it captured the bones", () => {
    const { scene, root, capture } = fixture();
    root.skeleton = new Skeleton("one", "one", scene);
    new Bone("hips", root.skeleton, null, Matrix.Translation(0, 1, 0));
    root.position.set(3, 2, 1);
    const captured = capture();
    expect(captured.bones![0]!.position).toEqual({ x: 3, y: 3, z: 1 });
    expect(captured.actorPosition).toEqual({ x: 3, y: 2, z: 1 });
  });

  it.each([[16, false], [64, false], [64, true]] as const)("applies a %i-bone chain (linked=%s) with linear hierarchy work and stable bind matrices", (count, linked) => {
    const { scene, root, controller, capture } = fixture();
    const skeleton = new Skeleton("chain", "chain", scene);
    root.skeleton = skeleton;
    const nodes: TransformNode[] = [];
    for (let index = 0; index < count; index++) {
      const bone = new Bone(`bone-${index}`, skeleton, skeleton.bones[index - 1] ?? null, Matrix.Translation(0, 1, 0));
      if (linked) {
        const node = new TransformNode(bone.name, scene);
        node.parent = nodes[index - 1] ?? root;
        node.position.y = 1;
        bone.linkTransformNode(node);
        nodes.push(node);
      }
    }
    // Include an unselected descendant: batched pose application must update its
    // skinning matrix too, without modifying the inverse bind pose.
    const tip = new Bone("tip", skeleton, skeleton.bones.at(-1)!, Matrix.Translation(1, 0, 0));
    const tipNode = linked ? new TransformNode("tip", scene) : undefined;
    if (tipNode) {
      tipNode.parent = nodes.at(-1)!;
      tipNode.position.x = 1;
      tip.linkTransformNode(tipNode);
    }
    const inverseBind = tip.getAbsoluteInverseBindMatrix().clone();
    const captured = capture("first", skeleton.bones.slice(0, count).map((bone) => bone.name));
    expect(captured.error).toBeUndefined();
    const bones = captured.bones!.map((bone) => ({ ...bone, position: { ...bone.position, z: 5 } }));
    const apply = () => {
      controller.setPose({ type: "setRagdollPose", slotId: 1, requestId: "first", poses: posesOf(bones) });
      root.position.x += 0.1;
      controller.update();
    };
    for (let warm = 0; warm < 20; warm++) apply();
    const samples: number[] = [];
    for (let frame = 0; frame < 100; frame++) {
      const start = performance.now();
      apply();
      samples.push(performance.now() - start);
    }
    const visits = vi.spyOn(Bone.prototype, "computeAbsoluteMatrices");
    const nodeVisits = vi.spyOn(TransformNode.prototype, "computeWorldMatrix");
    try {
      apply();
      const hierarchyVisits = visits.mock.calls.length;
      const nodeHierarchyVisits = nodeVisits.mock.calls.length;
      samples.sort((a, b) => a - b);
      console.info("ragdoll presentation (ms)", { count, linked, p50: samples[50], p95: samples[95], hierarchyVisits, nodeHierarchyVisits });
      const position = tipNode ? tipNode.computeWorldMatrix(true).getTranslation() : tip.getAbsoluteMatrix().multiply(root.computeWorldMatrix(true)).getTranslation();
      expect(position.x).toBeCloseTo(1, 4);
      expect(position.y).toBeCloseTo(count, 4);
      expect(position.z).toBeCloseTo(5, 4);
      expect(tip.getAbsoluteInverseBindMatrix().equals(inverseBind)).toBe(true);
      controller.clear({ type: "clearRagdollPose", slotId: 1, requestId: "first" });
      skeleton.prepare(true);
      expect(tip.getAbsoluteMatrix().getTranslation().asArray()).toEqual([1, count, 0]);
      expect(hierarchyVisits).toBeLessThanOrEqual(2 * (count + 1));
      expect(nodeHierarchyVisits).toBeLessThanOrEqual(3 * (count + 1));
    } finally { visits.mockRestore(); nodeVisits.mockRestore(); }
  });

  it("captures the animated linked pose and preserves world-space physics under a moving actor root", () => {
    const { scene, root, controller, capture } = fixture();
    root.position.x = 10;
    const hips = new TransformNode("Hips", scene);
    hips.parent = root;
    hips.position.y = 2;
    const arm = new TransformNode("Arm", scene);
    arm.parent = hips;
    arm.position.x = 1;
    const skeleton = new Skeleton("skin", "skin", scene);
    root.skeleton = skeleton;
    const hipBone = new Bone("Hips", skeleton);
    hipBone.linkTransformNode(hips);
    const armBone = new Bone("Arm", skeleton, hipBone);
    armBone.linkTransformNode(arm);
    const captured = capture();
    expect(captured.error).toBeUndefined();
    expect(captured.bones!.map((bone) => bone.position)).toEqual([{ x: 10, y: 2, z: 0 }, { x: 11, y: 2, z: 0 }]);
    controller.setPose({ type: "setRagdollPose", slotId: 1, requestId: "first", poses: posesOf(captured.bones!.map((bone) => ({ ...bone, position: { ...bone.position, y: 1 } }))) });
    root.position.x = 20;
    root.computeWorldMatrix(true);
    controller.update();
    expect(hips.getAbsolutePosition().asArray()).toEqual([10, 1, 0]);
    expect(arm.getAbsolutePosition().asArray()).toEqual([11, 1, 0]);
    controller.clear({ type: "clearRagdollPose", slotId: 1, requestId: "first" });
    expect(hips.position.asArray()).toEqual([0, 2, 0]);
    expect(arm.position.asArray()).toEqual([1, 0, 0]);
  });

  it("drives unlinked skin bones without changing inverse bind matrices", () => {
    const { scene, root, controller, capture } = fixture();
    root.position.x = 3;
    const skeleton = new Skeleton("skin", "skin", scene);
    root.skeleton = skeleton;
    const hips = new Bone("Hips", skeleton, null, Matrix.Translation(0, 2, 0));
    const hand = new Bone("Hand", skeleton, hips, Matrix.Translation(1, 0, 0));
    const inverseBind = hand.getAbsoluteInverseBindMatrix().clone();
    const captured = capture();
    expect(captured.bones![1]!.position).toEqual({ x: 4, y: 2, z: 0 });
    controller.setPose({ type: "setRagdollPose", slotId: 1, requestId: "first", poses: posesOf(captured.bones!.map((bone) => ({ ...bone, position: { ...bone.position, z: 5 } }))) });
    controller.update();
    expect(hand.getAbsoluteMatrix().getTranslation().asArray()).toEqual([1, 2, 5]);
    expect(hand.getAbsoluteInverseBindMatrix().equals(inverseBind)).toBe(true);
  });

  it("supports reflected GLB coordinate conversion and rejects nonuniform scaled rigs", () => {
    const { scene, root, controller, capture } = fixture();
    root.scaling.set(2, 2, -2);
    const bone = new TransformNode("Root", scene);
    bone.parent = root;
    bone.position.z = 1;
    const captured = capture();
    expect(captured.error).toBeUndefined();
    expect(captured.bones![0]!.position.z).toBe(-2);
    controller.setPose({ type: "setRagdollPose", slotId: 1, requestId: "first", poses: posesOf([{ ...captured.bones![0]!, position: { x: 1, y: 2, z: -3 } }]) });
    controller.update();
    expect(bone.getAbsolutePosition().asArray()).toEqual([1, 2, -3]);
    controller.clear({ type: "clearRagdollPose", slotId: 1, requestId: "first" });
    root.scaling.y = 3;
    expect(capture("second").error).toMatch(/uniform/);
  });

  it("rejects world shear even when all decomposed scale lengths match", () => {
    const { scene, root, capture } = fixture();
    root.scaling.set(2, 1, Math.sqrt(2.5));
    const bone = new TransformNode("Root", scene);
    bone.parent = root;
    bone.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), Math.PI / 4);
    expect(capture().error).toMatch(/shear/);
  });

  it("ignores stale replies and clears ownership on slot retirement", () => {
    const { scene, root, binding, controller, capture } = fixture();
    const bone = new TransformNode("Root", scene);
    bone.parent = root;
    const old = capture();
    capture("second");
    controller.setPose({ type: "setRagdollPose", slotId: 1, requestId: "first", poses: posesOf([{ ...old.bones![0]!, position: { x: 99, y: 0, z: 0 } }]) });
    controller.clear({ type: "clearRagdollPose", slotId: 1, requestId: "first" });
    controller.update();
    expect(bone.getAbsolutePosition().x).toBe(0);
    expect(controller.isDriven(1)).toBe(true);
    retirePlaySlot(binding, 1);
    expect(controller.isDriven(1)).toBe(false);
  });

  it.each(["degenerate", "nonfinite", "missing"])("rejects a %s pose without applying a partial cached update", (invalid) => {
    const { scene, root, controller, capture, replies } = fixture();
    const hip = new TransformNode("Hip", scene);
    hip.parent = root;
    const hand = new TransformNode("Hand", scene);
    hand.parent = hip;
    hand.position.x = 1;
    const captured = capture();
    const bones = captured.bones!.map((bone) => ({ ...bone, position: { ...bone.position, y: 20 } }));
    if (invalid === "degenerate") bones[1]!.rotation = { x: 0, y: 0, z: 0, w: 0 };
    if (invalid === "nonfinite") bones[1]!.position.y = Number.NaN;
    if (invalid === "missing") bones.pop();
    controller.setPose({ type: "setRagdollPose", slotId: 1, requestId: "first", poses: posesOf(bones) });
    controller.update();
    expect(replies.at(-1)?.error).toMatch(/invalid ragdoll bone pose/);
    expect(hip.getAbsolutePosition().asArray()).toEqual([0, 0, 0]);
    expect(hand.getAbsolutePosition().asArray()).toEqual([1, 0, 0]);
    controller.clear({ type: "clearRagdollPose", slotId: 1, requestId: "first" });
    expect(controller.isDriven(1)).toBe(false);
  });

  it("copies the pose buffer on receipt, so the worker may reuse it for the next frame", () => {
    const { scene, root, controller, capture } = fixture();
    const hip = new TransformNode("Hip", scene);
    hip.parent = root;
    const captured = capture();
    const poses = posesOf(captured.bones!.map((bone) => ({ ...bone, position: { x: 1, y: 2, z: 3 } })));
    controller.setPose({ type: "setRagdollPose", slotId: 1, requestId: "first", poses });
    // The sender writes its next frame into the same buffer before this frame draws.
    poses[0] = 50;
    controller.update();
    expect(hip.getAbsolutePosition().asArray()).toEqual([1, 2, 3]);
  });

  it("holds physics poses while animation commands arrive and resumes posing after disable", () => {
    const { scene, root, binding, controller, capture } = fixture();
    const bone = new TransformNode("Root", scene);
    bone.parent = root;
    const animation = new Animation("move", "position", 30, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: 30, value: new Vector3(10, 0, 0) }]);
    const group = new AnimationGroup("Walk", scene);
    group.addTargetedAnimation(animation, bone);
    binding.slotPoseClips = new Map([[1, [bindGameplayAnimationGroup(group, "")]]]);
    const host = sceneAnimHostFromBinding(binding);
    const command = { type: "animState" as const, slotId: 1, stateId: "walk", clipName: "Walk", normalisedTime: 0.5, blendWeights: { walk: 1 } };
    applyAnimStateToScene(host, command);
    expect(bone.position.x).toBe(5);
    expect(capture().bones![0]!.position.x).toBe(5);
    applyAnimStateToScene(host, { ...command, normalisedTime: 1 });
    controller.update();
    expect(bone.position.x).toBe(5);
    controller.clear({ type: "clearRagdollPose", slotId: 1, requestId: "first" });
    applyAnimStateToScene(host, { ...command, normalisedTime: 1 });
    expect(bone.position.x).toBe(10);
  });

  it("waits for model preparation and captures a settled load whose promise remains registered", async () => {
    const { scene, root, binding, controller, replies, capture } = fixture();
    let resolve!: () => void;
    const load = new Promise<void>((done) => { resolve = done; });
    binding.slotAnimLoads!.set(1, load);
    capture();
    controller.update();
    expect(replies).toHaveLength(0);
    const wrapper = new TransformNode("__importScale", scene);
    wrapper.parent = root;
    const conversion = new TransformNode("__root__", scene);
    conversion.parent = wrapper;
    const bone = new TransformNode("Hips", scene);
    bone.parent = conversion;
    bone.position.y = 2;
    resolve();
    await load;
    controller.update();
    expect(replies).toHaveLength(1);
    expect(replies[0]!.bones).toMatchObject([{ name: "Hips", parentName: null, position: { x: 0, y: 2, z: 0 } }]);
    controller.update();
    expect(replies).toHaveLength(1);
  });

  it("waits for the snapshot that places an actor spawned with its model already loaded", () => {
    const { scene, root, binding, controller, replies, capture } = fixture();
    binding.snapshotMeshes = [];
    const bone = new TransformNode("Hips", scene);
    bone.parent = root;
    bone.position.y = 2;
    capture();
    expect(replies).toHaveLength(0);
    applySnapshotToScene(scene, binding, { frameId: 1, tickIndex: 1, actorCount: 1, actors: [{
      slotId: 1, position: { x: 100, y: 0, z: -50 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: 1,
    }] });
    controller.update();
    expect(replies).toHaveLength(1);
    expect(replies[0]!.bones).toMatchObject([{ name: "Hips", position: { x: 100, y: 2, z: -50 } }]);
  });

  it("reports failed or missing models and ignores obsolete load results after a new capture", async () => {
    const { scene, root, binding, controller, replies, capture } = fixture();
    let reject!: (error: Error) => void;
    const obsolete = new Promise<void>((_resolve, fail) => { reject = fail; });
    binding.slotAnimLoads!.set(1, obsolete);
    capture("obsolete");
    const current = Promise.resolve();
    binding.slotAnimLoads!.set(1, current);
    const bone = new TransformNode("Hips", scene);
    bone.parent = root;
    capture("current");
    reject(new Error("obsolete model"));
    await current;
    controller.update();
    expect(replies).toHaveLength(1);
    expect(replies[0]!.requestId).toBe("current");
    expect(replies[0]!.error).toBeUndefined();
    const failed = Promise.reject(new Error("source unavailable"));
    binding.slotAnimLoads!.set(1, failed);
    capture("failed");
    await failed.catch(() => {});
    expect(replies.at(-1)).toMatchObject({ requestId: "failed", error: expect.stringContaining("source unavailable") });
    binding.slotAnimLoads!.delete(1);
    binding.meshes.delete(1);
    capture("missing");
    expect(replies.at(-1)).toMatchObject({ requestId: "missing", error: expect.stringContaining("loaded Model") });
  });

  it("rejects replacement generations even when the actor placeholder is reused", () => {
    const { scene, root, binding, controller, replies, capture } = fixture();
    const bone = new TransformNode("Hips", scene);
    bone.parent = root;
    capture();
    binding.slotAnimLoads!.set(1, new Promise<void>(() => {}));
    controller.update();
    expect(replies.at(-1)?.error).toMatch(/model changed/);
    controller.update();
    expect(replies).toHaveLength(2);
    binding.slotAnimLoads!.delete(1);
    capture("second");
    bone.dispose();
    controller.update();
    expect(replies.at(-1)?.error).toMatch(/bones were replaced/);
  });

  it("accepts a connected selected subtree and rejects skipped ancestors", () => {
    const { scene, root, capture } = fixture();
    const hip = new TransformNode("Hip", scene);
    hip.parent = root;
    const knee = new TransformNode("Knee", scene);
    knee.parent = hip;
    const foot = new TransformNode("Foot", scene);
    foot.parent = knee;
    expect(capture("gap", ["Hip", "Foot"]).error).toMatch(/skipped parents/);
    const subtree = capture("subtree", ["Knee", "Foot"]);
    expect(subtree.error).toBeUndefined();
    expect(subtree.bones!.map((bone) => [bone.name, bone.parentName])).toEqual([["Knee", null], ["Foot", "Knee"]]);
  });

  it("preserves animated bones outside a selected ragdoll subtree", () => {
    const { scene, root, binding, capture } = fixture();
    const hip = new TransformNode("Hip", scene);
    hip.parent = root;
    const arm = new TransformNode("Arm", scene);
    arm.parent = hip;
    arm.position.x = 1;
    const animation = new Animation("move", "position", 30, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: 30, value: new Vector3(10, 0, 0) }]);
    const group = new AnimationGroup("Walk", scene);
    group.addTargetedAnimation(animation, hip);
    binding.slotPoseClips = new Map([[1, [bindGameplayAnimationGroup(group, "")]]]);
    applyAnimStateToScene(sceneAnimHostFromBinding(binding), {
      type: "animState", slotId: 1, stateId: "walk", clipName: "Walk", normalisedTime: 0.5, blendWeights: { walk: 1 },
    });
    expect(capture("partial", ["Arm"]).bones![0]!.position.x).toBe(6);
    expect(hip.position.x).toBe(5);
  });

  it("skips redundant bone writes on idle frames and re-applies when pose or parent transform changes", () => {
    const { scene, root, controller, capture } = fixture();
    const hip = new TransformNode("Hip", scene);
    hip.parent = root;
    hip.position.y = 2;
    const arm = new TransformNode("Arm", scene);
    arm.parent = hip;
    arm.position.x = 1;
    const captured = capture();
    const bones = captured.bones!.map((bone) => ({ ...bone, position: { ...bone.position, y: 1 } }));
    controller.setPose({ type: "setRagdollPose", slotId: 1, requestId: "first", poses: posesOf(bones) });
    controller.update();
    expect(hip.getAbsolutePosition().asArray()).toEqual([0, 1, 0]);

    // Idle update with unchanged poseVersion and unchanged parent world matrix skips writing bone transforms.
    const hipCompute = vi.spyOn(hip, "computeWorldMatrix");
    const armCompute = vi.spyOn(arm, "computeWorldMatrix");
    controller.update();
    expect(hipCompute).not.toHaveBeenCalled();
    expect(armCompute).not.toHaveBeenCalled();

    // Moving the actor root invalidates the external parent cache and re-applies world-space bones immediately.
    root.position.x = 5;
    controller.update();
    expect(hipCompute).toHaveBeenCalled();
    expect(hip.getAbsolutePosition().asArray()).toEqual([0, 1, 0]);
    expect(arm.getAbsolutePosition().asArray()).toEqual([1, 1, 0]);

    // Subsequent idle update skips again, and a new setPose re-applies immediately.
    hipCompute.mockClear();
    controller.update();
    expect(hipCompute).not.toHaveBeenCalled();
    controller.setPose({
      type: "setRagdollPose",
      slotId: 1,
      requestId: "first",
      poses: posesOf(captured.bones!.map((bone) => ({ ...bone, position: { ...bone.position, y: 3 } }))),
    });
    controller.update();
    expect(hipCompute).toHaveBeenCalled();
    expect(hip.getAbsolutePosition().asArray()).toEqual([0, 3, 0]);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { encodeGlbJsonBin, installAssetBytes } from "@haptic/assets";
import { applyPoseClip, poseRigFor } from "./anim-pose";
import { beginSlotModelAnimLoad, createModelActorRoot } from "./glb-anim";
import { createSnapshotSceneBinding } from "./snapshot-apply";
import { createTestEngine } from "./test-support/test-engine";
import { isUnlitMaterial } from "./unlit-material";
import {
  attachSkeletonPreview,
  bindAnimationGroupByName,
  createLinkedSkeletonFromNodeRig,
  createRetargetTarget,
  ensureNodeRotationQuaternion,
  retargetAnimationGroupWithMeshProxy,
  withTransformNodeAnimationTargets,
} from "./node-rig";

function makeScene(): { engine: NullEngine; scene: Scene } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { engine, scene };
}

function makeHierarchy(scene: Scene) {
  const root = new TransformNode("character-d", scene);
  const torso = MeshBuilder.CreateBox("torso", { size: 0.4 }, scene);
  torso.parent = root;
  const arm = MeshBuilder.CreateBox("arm-left", { size: 0.2 }, scene);
  arm.parent = torso;
  return { root, torso, arm };
}

function rotationClip(scene: Scene, target: TransformNode, name: string) {
  const animation = new Animation(
    `${name}-rot`,
    "rotationQuaternion",
    30,
    Animation.ANIMATIONTYPE_QUATERNION,
    Animation.ANIMATIONLOOPMODE_CYCLE,
  );
  animation.setKeys([
    { frame: 0, value: Quaternion.Identity() },
    { frame: 30, value: Quaternion.FromEulerAngles(0, Math.PI / 2, 0) },
  ]);
  const group = new AnimationGroup(name, scene);
  group.addTargetedAnimation(animation, target);
  return group;
}

describe("node-rig helpers", () => {
  it("keeps a retargeted preview playable after disposing its source scene", () => {
    const source = makeScene();
    const target = makeScene();
    try {
      const sourceRig = makeHierarchy(source.scene);
      const targetRig = makeHierarchy(target.scene);
      ensureNodeRotationQuaternion(sourceRig.arm);
      ensureNodeRotationQuaternion(targetRig.arm);
      const original = rotationClip(source.scene, sourceRig.arm, "Wave");
      const retargeted = retargetAnimationGroupWithMeshProxy(original, targetRig.root)!;
      expect(retargeted).not.toBeNull();
      source.scene.dispose();
      retargeted.start(true);
      retargeted.pause();
      retargeted.goToFrame(15);
      expect(Math.abs(targetRig.arm.rotationQuaternion!.y)).toBeGreaterThan(0.1);
      expect(target.scene.animationGroups).toContain(retargeted);
    } finally { source.engine.dispose(); target.scene.dispose(); target.engine.dispose(); }
  });

  const engines: NullEngine[] = [];
  afterEach(() => {
    while (engines.length > 0) engines.pop()?.dispose();
  });

  it("includes Mesh nodes in a linked skeleton and leaves character meshes unskinned", () => {
    const { engine, scene } = makeScene();
    engines.push(engine);
    const { root, torso, arm } = makeHierarchy(scene);
    const { skeleton, overlay } = createLinkedSkeletonFromNodeRig(root, {
      createMesh: true,
    });
    expect(skeleton.bones.map((bone) => bone.name)).toEqual(
      expect.arrayContaining(["character-d", "torso", "arm-left"]),
    );
    expect(torso.skeleton).toBeNull();
    expect(arm.skeleton).toBeNull();
    expect(overlay?.skeleton).toBe(skeleton);
    expect(overlay?.getVerticesData("matricesIndices")).not.toBeNull();
    expect(skeleton.bones.map((bone) => bone.name)).not.toContain("__root__");
  });

  it("parents bones by node identity when a descendant repeats an ancestor name", () => {
    const { engine, scene } = makeScene();
    engines.push(engine);
    const root = new TransformNode("rig", scene);
    const outer = new TransformNode("Joint", scene);
    outer.parent = root;
    const inner = new TransformNode("Inner", scene);
    inner.parent = outer;
    // Visited between `outer` and `tip`, so a name lookup would find this node.
    const nested = new TransformNode("Joint", scene);
    nested.parent = inner;
    const tip = new TransformNode("Tip", scene);
    tip.parent = outer;
    const { skeleton } = createLinkedSkeletonFromNodeRig(root);
    const boneFor = (node: TransformNode) => skeleton.bones.find((bone) => bone.getTransformNode() === node)!;
    expect(boneFor(tip).getParent()).toBe(boneFor(outer));
    expect(boneFor(nested).getParent()).toBe(boneFor(inner));
  });

  it("walks descendants of __root__ without creating a __root__ bone", () => {
    const { engine, scene } = makeScene();
    engines.push(engine);
    const loaderRoot = new TransformNode("__root__", scene);
    const { torso } = makeHierarchy(scene);
    torso.parent!.parent = loaderRoot;
    const { skeleton } = createLinkedSkeletonFromNodeRig(loaderRoot, {
      createMesh: true,
    });
    expect(skeleton.bones.map((bone) => bone.name)).toEqual(
      expect.arrayContaining(["character-d", "torso", "arm-left"]),
    );
    expect(skeleton.bones.map((bone) => bone.name)).not.toContain("__root__");
  });

  it("shows the hierarchy alone, follows hidden animated nodes, and restores visibility", () => {
    const { engine, scene } = makeScene();
    engines.push(engine);
    const { root, torso, arm } = makeHierarchy(scene);
    root.position.set(10, 0, 0);
    root.scaling.setAll(2);
    torso.position.y = 1;
    torso.visibility = 0.35;
    arm.position.y = 1;
    arm.isVisible = false;
    void scene.defaultMaterial;
    const originalMeshCount = scene.meshes.length;
    const originalMaterialCount = scene.materials.length;
    const handle = attachSkeletonPreview(root, scene, "hierarchy");
    expect(torso.isVisible).toBe(false);
    expect(arm.isVisible).toBe(false);
    expect(torso.isEnabled()).toBe(true);
    expect(torso.rotationQuaternion).toBeNull();
    expect(handle.boneCount).toBe(3);
    const overlay = root
      .getChildMeshes(false)
      .find((mesh) => mesh.name.endsWith("_overlay"))!;
    const firstBounds = overlay.getHierarchyBoundingVectors(true);
    expect(firstBounds.min.x).toBeGreaterThan(9);
    expect(firstBounds.max.x).toBeLessThan(11);
    expect(firstBounds.max.y).toBeGreaterThan(4);
    expect(firstBounds.max.y).toBeLessThan(5);

    arm.position.y = 3;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    const movedBounds = overlay.getHierarchyBoundingVectors(true);
    expect(movedBounds.max.y).toBeGreaterThan(8);
    expect(movedBounds.max.y).toBeLessThan(9);

    handle.dispose();
    expect(torso.isVisible).toBe(true);
    expect(torso.visibility).toBe(0.35);
    expect(arm.isVisible).toBe(false);
    expect(scene.meshes).toHaveLength(originalMeshCount);
    // The Scene's unlit Material outlives the preview; nothing else stays.
    expect(scene.materials.filter((material) => !isUnlitMaterial(material))).toHaveLength(originalMaterialCount);
    expect(scene.onBeforeRenderObservable.hasObservers()).toBe(false);
    torso.isVisible = false;
    handle.dispose();
    expect(torso.isVisible).toBe(false);
  });

  it("draws all skins at their mesh transforms while the source meshes stay hidden", () => {
    const { engine, scene } = makeScene();
    engines.push(engine);
    const root = MeshBuilder.CreateBox("root", { size: 0.2 }, scene);
    root.position.x = 10;
    root.scaling.setAll(2);
    const skeleton = new Skeleton("skin-a", "skin-a", scene);
    new Bone("hips", skeleton, null, Matrix.Identity());
    const hand = new Bone(
      "hand",
      skeleton,
      skeleton.bones[0],
      Matrix.Translation(0, 2, 0),
    );
    root.skeleton = skeleton;
    const part = MeshBuilder.CreateBox("part", { size: 0.2 }, scene);
    part.parent = root;
    part.position.x = 3;
    const otherSkeleton = new Skeleton("skin-b", "skin-b", scene);
    new Bone("head", otherSkeleton, null, Matrix.Translation(0, 3, 0));
    part.skeleton = otherSkeleton;
    const handle = attachSkeletonPreview(root, scene, "skin");
    expect(root.isVisible).toBe(false);
    expect(part.isVisible).toBe(false);
    expect(handle.boneCount).toBe(3);
    const overlay = root
      .getChildMeshes(false)
      .find((mesh) => mesh.name.endsWith("_overlay"))!;
    const bounds = overlay.getHierarchyBoundingVectors(true);
    expect(bounds.min.x).toBeGreaterThan(9);
    expect(bounds.max.x).toBeGreaterThan(16);
    expect(bounds.max.x).toBeLessThan(17);
    expect(bounds.max.y).toBeGreaterThan(6);
    expect(bounds.max.y).toBeLessThan(7);

    hand.setPosition(new Vector3(0, 5, 0));
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(overlay.getHierarchyBoundingVectors(true).max.y).toBeGreaterThan(10);
    handle.dispose();
    expect(root.isVisible).toBe(true);
    expect(part.isVisible).toBe(true);
    expect(root.skeleton).toBe(skeleton);
    expect(scene.skeletons).toContain(otherSkeleton);
  });

  it("keeps the source visible when the requested skin has no bones", () => {
    const { engine, scene } = makeScene();
    engines.push(engine);
    const { root, torso } = makeHierarchy(scene);
    const handle = attachSkeletonPreview(root, scene, "skin");
    expect(handle.boneCount).toBe(0);
    expect(torso.isVisible).toBe(true);
    handle.dispose();
  });

  it("draws an animation library's nodes for a skin Skeleton, since it has nothing else to draw", () => {
    const { engine, scene } = makeScene();
    engines.push(engine);
    const root = new TransformNode("library", scene);
    const hips = new TransformNode("hips", scene);
    hips.parent = root;
    const spine = new TransformNode("spine", scene);
    spine.parent = hips;
    spine.position.y = 0.3;
    const handle = attachSkeletonPreview(root, scene, "skin");
    expect(handle.boneCount).toBe(3);
    handle.dispose();
  });

  it("follows glTF-linked joints independently of the hidden skin mesh transform", () => {
    const { engine, scene } = makeScene();
    engines.push(engine);
    const root = new TransformNode("__importScale", scene);
    root.position.x = 10;
    root.scaling.setAll(2);
    const mesh = MeshBuilder.CreateBox("skin", {}, scene);
    mesh.parent = root;
    mesh.position.x = 3;
    const joint = new TransformNode("hand", scene);
    joint.parent = root;
    joint.position.y = 2;
    const skeleton = new Skeleton("skin", "skin", scene);
    const bone = new Bone("hand", skeleton, null, Matrix.Identity());
    bone.linkTransformNode(joint);
    mesh.skeleton = skeleton;

    const preview = attachSkeletonPreview(root, scene, "skin");
    const overlay = root
      .getChildMeshes(false)
      .find((part) => part.name.endsWith("_overlay"))!;
    expect(overlay.getHierarchyBoundingVectors(true).max.x).toBeLessThan(11);
    joint.position.y = 4;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    const bounds = overlay.getHierarchyBoundingVectors(true);
    expect(bounds.max.y).toBeGreaterThan(8);
    expect(bounds.max.y).toBeLessThan(9);
    expect(mesh.isVisible).toBe(false);
    preview.dispose();
  });

  it("ensures rotationQuaternion so Mesh parts can become bones", () => {
    const { engine, scene } = makeScene();
    engines.push(engine);
    const mesh = MeshBuilder.CreateBox("head", { size: 0.2 }, scene);
    expect(mesh.rotationQuaternion).toBeNull();
    ensureNodeRotationQuaternion(mesh);
    expect(mesh.rotationQuaternion).not.toBeNull();
  });

  it("proxies Mesh animation targets to TransformNodes", () => {
    const { engine, scene } = makeScene();
    engines.push(engine);
    const { torso } = makeHierarchy(scene);
    const group = rotationClip(scene, torso, "idle");
    expect(group.targetedAnimations[0]!.target.getClassName()).toBe("Mesh");
    const { group: proxied, dispose } =
      withTransformNodeAnimationTargets(group);
    expect(proxied.targetedAnimations[0]!.target.getClassName()).toBe(
      "TransformNode",
    );
    expect(proxied.targetedAnimations[0]!.target.name).toBe("torso");
    dispose();
  });

  it("keeps matching channels when retargeting Mesh-targeted clips", () => {
    const { engine, scene } = makeScene();
    engines.push(engine);
    const source = makeHierarchy(scene);
    const target = makeHierarchy(scene);
    target.root.name = "target-root";
    target.torso.name = "torso";
    target.arm.name = "arm-left";
    createLinkedSkeletonFromNodeRig(target.root, { createMesh: true });
    const group = rotationClip(scene, source.torso, "idle");
    const retargeted = retargetAnimationGroupWithMeshProxy(group, target.root);
    expect(retargeted).not.toBeNull();
    expect(retargeted!.name).toBe("idle");
    expect(retargeted!.targetedAnimations.length).toBeGreaterThan(0);
    expect(retargeted!.targetedAnimations[0]!.target.name).toBe("torso");
    retargeted!.dispose();
  });

  it("returns null when no channel names match", () => {
    const { engine, scene } = makeScene();
    engines.push(engine);
    const source = MeshBuilder.CreateBox("foreign", { size: 0.3 }, scene);
    const target = makeHierarchy(scene);
    createLinkedSkeletonFromNodeRig(target.root, { createMesh: true });
    const group = rotationClip(scene, source, "spin");
    expect(retargetAnimationGroupWithMeshProxy(group, target.root)).toBeNull();
  });

  it("skips cloning AnimationGroup when all targets are already exact TransformNodes", () => {
    const { engine, scene } = makeScene();
    engines.push(engine);
    const joint = new TransformNode("joint", scene);
    const group = rotationClip(scene, joint, "walk");
    const cloneSpy = vi.spyOn(group, "clone");
    try {
      const result = withTransformNodeAnimationTargets(group);
      expect(result.group).toBe(group);
      expect(cloneSpy).not.toHaveBeenCalled();
      result.dispose();
      // Disposing the no-op handle must not dispose the caller's original group.
      expect(group.targetedAnimations).toHaveLength(1);
    } finally {
      cloneSpy.mockRestore();
    }
  });

  it("retargets multiple clips cleanly through a shared createRetargetTarget batch", () => {
    const source = makeScene();
    const target = makeScene();
    try {
      const sourceRig = makeHierarchy(source.scene);
      const targetRig = makeHierarchy(target.scene);
      ensureNodeRotationQuaternion(sourceRig.torso);
      ensureNodeRotationQuaternion(sourceRig.arm);
      ensureNodeRotationQuaternion(targetRig.torso);
      ensureNodeRotationQuaternion(targetRig.arm);
      const clipA = rotationClip(source.scene, sourceRig.torso, "TurnTorso");
      const clipB = rotationClip(source.scene, sourceRig.arm, "WaveArm");
      const batch = createRetargetTarget(targetRig.root);
      const skeletonCountBefore = target.scene.skeletons.length;
      try {
        const retargetedA = batch.retarget(clipA);
        const retargetedB = batch.retarget(clipB);
        expect(retargetedA).not.toBeNull();
        expect(retargetedB).not.toBeNull();
        expect(retargetedA!.name).toBe("TurnTorso");
        expect(retargetedB!.name).toBe("WaveArm");
        expect(retargetedA!.targetedAnimations[0]!.target.name).toBe("torso");
        expect(retargetedB!.targetedAnimations[0]!.target.name).toBe("arm-left");
        // No extra synthetic skeletons created per clip inside the batch.
        expect(target.scene.skeletons.length).toBe(skeletonCountBefore);
        retargetedA!.dispose();
        retargetedB!.dispose();
      } finally {
        batch.dispose();
      }
      // Synthetic skeleton and overlay are cleaned up on dispose.
      expect(target.scene.skeletons.length).toBe(0);
    } finally {
      source.scene.dispose();
      source.engine.dispose();
      target.scene.dispose();
      target.engine.dispose();
    }
  });
});

describe("bindAnimationGroupByName", () => {
  it("drives the same-named nodes of another Model with the clip's own keys and range, dropping unmatched channels", () => {
    const { engine, scene } = makeScene();
    try {
      const sourceRoot = new TransformNode("library", scene);
      const sourceHips = new TransformNode("hips", scene);
      sourceHips.parent = sourceRoot;
      const sourceTail = new TransformNode("tail", scene);
      sourceTail.parent = sourceHips;
      const source = new AnimationGroup("Walk", scene);
      const hipsKeys = new Animation("hips-pos", "position", 30, Animation.ANIMATIONTYPE_VECTOR3);
      hipsKeys.setKeys([{ frame: 0, value: new Vector3(0, 1, 0) }, { frame: 30, value: new Vector3(0, 1.2, 0) }]);
      const tailKeys = new Animation("tail-pos", "position", 30, Animation.ANIMATIONTYPE_VECTOR3);
      tailKeys.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: 30, value: Vector3.One() }]);
      source.addTargetedAnimation(hipsKeys, sourceHips);
      source.addTargetedAnimation(tailKeys, sourceTail);
      source.from = 5;
      source.to = 25;

      const knight = new TransformNode("knight", scene);
      const hips = new TransformNode("hips", scene);
      hips.parent = knight;
      const bound = bindAnimationGroupByName(source, knight, [])!;
      expect(bound.targetedAnimations.map(({ target }) => target)).toEqual([hips]);
      expect(bound.targetedAnimations[0]!.animation).toBe(hipsKeys);
      expect([bound.from, bound.to]).toEqual([5, 25]);

      const empty = new TransformNode("crate", scene);
      expect(bindAnimationGroupByName(source, empty, [])).toBeNull();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});

describe("a blend shape Animation another Model plays by name", () => {
  /** A mesh node of triangles, one per primitive, with blend shapes by name and their authored weights. */
  interface Face { name: string; primitives?: number; shapes: Record<string, number>; to?: number[] }
  /** Meshes under one root; `to` animates a mesh's weights from 0 to those values over the clip "Talk". */
  function faceGlb(faces: readonly Face[]) {
    const animated = faces.filter((face) => face.to);
    const floats = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1];
    const outputs = animated.map((face) => {
      const at = floats.length;
      floats.push(...face.to!.map(() => 0), ...face.to!);
      return { at, count: face.to!.length * 2 };
    });
    const bin = new Uint8Array(new Float32Array(floats).buffer);
    const scalar = (count: number, bufferView: number) => ({ bufferView, componentType: 5126, count, type: "SCALAR", min: [0], max: [1] });
    return encodeGlbJsonBin({
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name: "head", children: faces.map((_, i) => i + 1) }, ...faces.map(({ name }, mesh) => ({ name, mesh }))],
      materials: [{ name: "a" }, { name: "b" }],
      meshes: faces.map(({ primitives = 1, shapes }) => ({
        extras: { targetNames: Object.keys(shapes) },
        weights: Object.values(shapes),
        primitives: Array.from({ length: primitives }, (_, material) => ({
          attributes: { POSITION: 0 }, material, targets: Object.keys(shapes).map(() => ({ POSITION: 0 })),
        })),
      })),
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
        scalar(2, 1),
        ...outputs.map(({ count }, i) => scalar(count, i + 2)),
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: 36 },
        { buffer: 0, byteOffset: 36, byteLength: 8 },
        ...outputs.map(({ at, count }) => ({ buffer: 0, byteOffset: at * 4, byteLength: count * 4 })),
      ],
      buffers: [{ byteLength: bin.byteLength }],
      ...(animated.length ? {
        animations: [{
          name: "Talk",
          channels: animated.map((face, sampler) => ({ sampler, target: { node: faces.indexOf(face) + 1, path: "weights" } })),
          samplers: animated.map((_, i) => ({ input: 1, output: i + 2, interpolation: "LINEAR" })),
        }],
      } : {}),
    }, bin);
  }

  /** Every mesh's blend shape weights with the clip at its end, on the Model that owns it or one that plays it by name. */
  async function weightsPlaying(source: readonly Face[], played?: readonly Face[]): Promise<Record<string, Record<string, number>>> {
    const handle = createTestEngine();
    const binding = createSnapshotSceneBinding();
    try {
      const sourceBytes = installAssetBytes(faceGlb(source));
      binding.modelSources = new Map([["source", sourceBytes]]);
      binding.modelClipAnimationGuids = new Map([["source", new Map([["Talk", "talk"]])]]);
      binding.retargetAnimationLoads = new Map([
        ["played", [{ animationGuid: "talk", sourceModelGuid: "source", clipName: "Talk", bindByName: true }]],
      ]);
      const root = createModelActorRoot(handle.scene, "actor");
      await beginSlotModelAnimLoad(handle.scene, binding, 1, played ? "played" : "source",
        played ? installAssetBytes(faceGlb(played)) : sourceBytes, root);
      const clips = binding.slotPoseClips!.get(1)!;
      const talk = clips.find((clip) => clip.clipAssetGuid === "talk")!;
      applyPoseClip(poseRigFor(clips), talk, talk.to);
      return Object.fromEntries(root.getChildMeshes(false).flatMap((mesh) => {
        const manager = mesh.morphTargetManager;
        return manager ? [[mesh.name, Object.fromEntries(Array.from({ length: manager.numTargets }, (_, i) =>
          [manager.getTarget(i).name, Number(manager.getTarget(i).influence.toFixed(4))]))]] : [];
      }));
    } finally {
      handle.scene.dispose();
      handle.engine.dispose();
    }
  }

  const source: Face[] = [
    { name: "Face", shapes: { Smile: 0, Blink: 0 }, to: [1, 0.5] },
    { name: "Brows", shapes: { Smile: 0 }, to: [0.25] },
    { name: "Teeth", shapes: { Smile: 0.3 } },
  ];

  it("moves every primitive of a mesh with several Materials, as on the Model that owns the clip", async () => {
    expect(await weightsPlaying(source.map((face) => (face.name === "Face" ? { ...face, primitives: 2 } : face)))).toEqual({
      Face_primitive0: { Smile: 1, Blink: 0.5 }, Face_primitive1: { Smile: 1, Blink: 0.5 }, Brows: { Smile: 0.25 }, Teeth: { Smile: 0.3 },
    });
    expect(await weightsPlaying(source, [{ name: "Face", primitives: 2, shapes: { Blink: 0, Smile: 0 } }])).toEqual({
      Face_primitive0: { Smile: 1, Blink: 0.5 }, Face_primitive1: { Smile: 1, Blink: 0.5 },
    });
  });

  it("matches a blend shape on the mesh of the same name first, then on any other mesh", async () => {
    // Brows before Face; Teeth, which the clip leaves alone on its own Model, keeps this Model's authored weight.
    expect(await weightsPlaying(source, [
      { name: "Jaw", shapes: { Smile: 0.2, Wide: 0.6 } },
      { name: "Brows", shapes: { Smile: 0.1 } },
      { name: "Teeth", shapes: { Smile: 0.7 } },
      { name: "Face", shapes: { Smile: 0.4 } },
    ])).toEqual({ Jaw: { Smile: 1, Wide: 0.6 }, Brows: { Smile: 0.25 }, Teeth: { Smile: 0.7 }, Face: { Smile: 1 } });
  });

  it("moves one mesh from a clip whose mesh had several Materials", async () => {
    expect(await weightsPlaying(
      [{ name: "Face", primitives: 2, shapes: { Smile: 0 }, to: [0.5] }],
      [{ name: "Head", shapes: { Smile: 0 } }],
    )).toEqual({ Head: { Smile: 0.5 } });
  });
});

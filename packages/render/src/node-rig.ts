import { AnimatorAvatar } from "@babylonjs/core/Animations/animatorAvatar";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Matrix, Quaternion } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { MorphTarget } from "@babylonjs/core/Morph/morphTarget";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { isRigJointNode } from "./skeleton-preview";

export { attachSkeletonPreview, type SkeletonPreviewHandle } from "./skeleton-preview";
export { attachSkeletonSocketPreview, type SkeletonSocketPreviewHandle } from "./skeleton-socket-preview";
export { attachSkeletalControlPreview, type SkeletalControlPreviewHandle } from "./skeletal-control-preview";

export function ensureNodeRotationQuaternion(node: TransformNode): void {
  if (!node.rotationQuaternion) {
    node.rotationQuaternion = Quaternion.FromEulerVector(node.rotation);
  }
}

export interface LinkedSkeletonFromNodeRigOptions {
  name?: string;
  createMesh?: boolean;
}

export interface LinkedSkeletonFromNodeRigResult {
  skeleton: Skeleton;
  overlay: Mesh | null;
}

/**
 * Linked skeleton for hierarchy rigs. Includes Mesh nodes (Mannequin parts).
 * Dummy overlay is only for SkeletonViewer — character meshes stay unskinned.
 */
export function createLinkedSkeletonFromNodeRig(
  root: TransformNode,
  options: LinkedSkeletonFromNodeRigOptions = {},
): LinkedSkeletonFromNodeRigResult {
  const scene = root.getScene();
  const name = options.name || `${root.name}_skeleton`;
  const skeleton = new Skeleton(name, name, scene);
  const nodes = [root, ...root.getChildTransformNodes(false)].filter(
    isRigJointNode,
  );

  let overlay: Mesh | null = null;
  if (options.createMesh) {
    overlay = new Mesh(`${name}_overlay`, scene);
    overlay.parent = root;
    overlay.isPickable = false;
    overlay.skeleton = skeleton;
  }

  const positions: number[] = [];
  const indices: number[] = [];
  const normals: number[] = [];
  const boneIndices: number[] = [];
  const boneWeights: number[] = [];
  const boneMesh = options.createMesh
    ? MeshBuilder.CreateSphere(
        "dummy",
        { diameter: 0.08, segments: 8 },
        scene,
      )
    : null;
  const boneMeshNumVertices = boneMesh?.getTotalVertices() || 0;
  const boneMeshPositions = boneMesh?.getVerticesData(
    VertexBuffer.PositionKind,
  );
  const boneMeshIndices = boneMesh?.getIndices();
  const boneMeshNormals = boneMesh?.getVerticesData(VertexBuffer.NormalKind);
  // Parent by node identity: imported rigs may repeat names under different parents.
  const boneByNode = new Map<TransformNode, Bone>();

  for (const node of nodes) {
    ensureNodeRotationQuaternion(node);
    if (!node.rotationQuaternion) continue;
    const currentVertexIndex = positions.length / 3;
    if (boneMeshPositions) {
      for (let i = 0; i < boneMeshPositions.length; i++) {
        positions.push(boneMeshPositions[i]!);
      }
    }
    if (boneMeshNormals) {
      for (let i = 0; i < boneMeshNormals.length; i++) {
        normals.push(boneMeshNormals[i]!);
      }
    }
    const boneIndex = skeleton.bones.length;
    if (boneMesh) {
      for (let i = 0; i < boneMeshNumVertices; i++) {
        boneIndices.push(boneIndex, -1, -1, -1);
        boneWeights.push(1, 0, 0, 0);
      }
    }
    if (boneMeshIndices) {
      for (let i = 0; i < boneMeshIndices.length; i++) {
        indices.push(currentVertexIndex + boneMeshIndices[i]!);
      }
    }
    const parentBone =
      node.parent instanceof TransformNode ? (boneByNode.get(node.parent) ?? null) : null;
    const bone = new Bone(
      node.name,
      skeleton,
      parentBone,
      Matrix.Compose(node.scaling, node.rotationQuaternion, node.position),
      undefined,
      Matrix.Identity(),
    );
    bone.linkTransformNode(node);
    boneByNode.set(node, bone);
  }

  overlay?.setVerticesData(VertexBuffer.PositionKind, positions);
  overlay?.setVerticesData(VertexBuffer.NormalKind, normals);
  overlay?.setVerticesData(VertexBuffer.MatricesIndicesKind, boneIndices);
  overlay?.setVerticesData(VertexBuffer.MatricesWeightsKind, boneWeights);
  overlay?.setIndices(indices);
  overlay?.refreshBoundingInfo(true, false);
  boneMesh?.dispose();
  return { skeleton, overlay };
}

function isExactTransformNode(target: {
  getClassName?: () => string;
}): boolean {
  return target.getClassName?.() === "TransformNode";
}

const NOOP_DISPOSE = () => {};

/** Clone a group so Mesh (and InstancedMesh) targets become same-name TransformNode proxies; zero-clone when none need proxying. */
export function withTransformNodeAnimationTargets(group: AnimationGroup): {
  group: AnimationGroup;
  dispose: () => void;
} {
  let needsProxy = false;
  for (let i = 0; i < group.targetedAnimations.length; i++) {
    const target = group.targetedAnimations[i]!.target;
    if (target && !isExactTransformNode(target) && target instanceof TransformNode) {
      needsProxy = true;
      break;
    }
  }
  if (!needsProxy) return { group, dispose: NOOP_DISPOSE };
  const proxies: TransformNode[] = [];
  const cloned = group.clone(
    `${group.name}__tn`,
    (oldTarget) => {
      if (!oldTarget || isExactTransformNode(oldTarget)) return oldTarget;
      if (!(oldTarget instanceof TransformNode)) return oldTarget;
      const proxy = new TransformNode(oldTarget.name, oldTarget.getScene());
      proxy.parent = oldTarget.parent;
      proxy.position.copyFrom(oldTarget.position);
      proxy.scaling.copyFrom(oldTarget.scaling);
      ensureNodeRotationQuaternion(oldTarget);
      proxy.rotationQuaternion = oldTarget.rotationQuaternion!.clone();
      proxies.push(proxy);
      return proxy;
    },
    true,
    true,
  );
  return {
    group: cloned,
    dispose: () => {
      cloned.dispose();
      for (const proxy of proxies) proxy.dispose();
    },
  };
}

/** Name-match retarget that first proxies Mesh clip targets for AnimatorAvatar. */
export interface AnimationTargetLookup {
  readonly nodes: ReadonlyMap<string, TransformNode>;
  readonly morphTargets: ReadonlyMap<string, MorphTarget>;
}

/** Pre-indexes `targetRoot`'s transform nodes and morph targets once when binding multiple clips by name. */
export function buildAnimationTargetLookup(targetRoot: TransformNode): AnimationTargetLookup {
  const nodes = new Map<string, TransformNode>();
  nodes.set(targetRoot.name, targetRoot);
  for (const node of targetRoot.getChildTransformNodes(false)) {
    if (!nodes.has(node.name)) nodes.set(node.name, node);
  }
  const morphTargets = new Map<string, MorphTarget>();
  for (const mesh of targetRoot.getChildMeshes(false)) {
    const manager = mesh.morphTargetManager;
    for (let index = 0; manager && index < manager.numTargets; index++) {
      const target = manager.getTarget(index);
      if (!morphTargets.has(target.name)) morphTargets.set(target.name, target);
    }
  }
  return { nodes, morphTargets };
}

/**
 * Binds another file's clip to a Model on the same Skeleton: each channel drives the node (or morph target) of
 * the same name under `targetRoot`, with its keys unchanged. Channels with no such node are dropped; null when none bind.
 */
export function bindAnimationGroupByName(
  source: AnimationGroup,
  targetRoot: TransformNode,
  lookup?: AnimationTargetLookup,
): AnimationGroup | null {
  const { nodes, morphTargets } = lookup ?? buildAnimationTargetLookup(targetRoot);
  const group = new AnimationGroup(source.name, targetRoot.getScene());
  for (const { animation, target } of source.targetedAnimations) {
    const name = (target as { name?: unknown } | null)?.name;
    if (typeof name !== "string") continue;
    const bound = target instanceof MorphTarget ? morphTargets.get(name) : nodes.get(name);
    if (bound) group.addTargetedAnimation(animation, bound);
  }
  if (group.targetedAnimations.length === 0) {
    group.dispose();
    return null;
  }
  group.from = source.from;
  group.to = source.to;
  return group;
}

/** Reusable retargeting target holding one `AnimatorAvatar` (and synthetic linked skeleton if unskinned) across a batch of clips. */
export interface RetargetTarget {
  retarget(
    source: AnimationGroup,
    options?: Parameters<AnimatorAvatar["retargetAnimationGroup"]>[1],
  ): AnimationGroup | null;
  dispose(): void;
}

/** Builds a reusable retargeting avatar for `targetRoot` once so multi-clip retargeting avoids rebuilding skeletons and avatars per clip. */
export function createRetargetTarget(targetRoot: TransformNode): RetargetTarget {
  const synthesized = findSkinnedMesh(targetRoot)
    ? null
    : createLinkedSkeletonFromNodeRig(targetRoot, { createMesh: true });
  const avatar = new AnimatorAvatar(
    "retarget-avatar",
    targetRoot,
    false,
    false,
  );
  avatar.showWarnings = false;
  let disposed = false;
  return {
    retarget(source, options) {
      const { group: proxied, dispose } = withTransformNodeAnimationTargets(source);
      try {
        const retargeted = avatar.retargetAnimationGroup(proxied, {
          fixRootPosition: false,
          fixGroundReference: false,
          ...options,
        });
        if (retargeted.targetedAnimations.length === 0) {
          retargeted.dispose();
          return null;
        }
        retargeted.name = source.name;
        retargeted.from = source.from;
        retargeted.to = source.to;
        if (retargeted.getScene() === targetRoot.getScene()) return retargeted;
        // Babylon clones into the source Scene. Own the result in the target Scene
        // so releasing temporary source previews cannot dispose the playable clip.
        const targetGroup = new AnimationGroup(source.name, targetRoot.getScene());
        for (const channel of retargeted.targetedAnimations) {
          targetGroup.addTargetedAnimation(channel.animation.clone(), channel.target);
        }
        targetGroup.from = source.from;
        targetGroup.to = source.to;
        retargeted.dispose();
        return targetGroup;
      } finally {
        dispose();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      avatar.dispose();
      synthesized?.overlay?.dispose();
      synthesized?.skeleton.dispose();
    },
  };
}

export function retargetAnimationGroupWithMeshProxy(
  source: AnimationGroup,
  targetRoot: TransformNode,
  options?: Parameters<AnimatorAvatar["retargetAnimationGroup"]>[1],
): AnimationGroup | null {
  const target = createRetargetTarget(targetRoot);
  try {
    return target.retarget(source, options);
  } finally {
    target.dispose();
  }
}

export function findSkinnedMesh(root: TransformNode): AbstractMesh | null {
  if ("skeleton" in root && (root as AbstractMesh).skeleton) {
    return root as AbstractMesh;
  }
  return root.getChildMeshes(false).find((mesh) => mesh.skeleton) ?? null;
}

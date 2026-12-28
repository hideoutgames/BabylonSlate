import type { Animation } from "@babylonjs/core/Animations/animation";
import { AnimatorAvatar } from "@babylonjs/core/Animations/animatorAvatar";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Matrix, Quaternion, type Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { MorphTarget } from "@babylonjs/core/Morph/morphTarget";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { retargetTravelRatio, type RigRestNode } from "@haptic/assets";
import { LOADER_ROOTS } from "./anim-root-lock";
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
    ? CreateSphere(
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
  readonly morphTargets: readonly OwnedMorphTarget[];
}

interface OwnedMorphTarget {
  readonly target: MorphTarget;
  /** The glTF node of the mesh: a node with several Materials loads as one `<node>_primitive<n>` mesh for each. */
  readonly node: string;
}

function morphTargetsOf(meshes: readonly AbstractMesh[]): OwnedMorphTarget[] {
  return meshes.flatMap(({ name, morphTargetManager: manager }) =>
    Array.from({ length: manager?.numTargets ?? 0 }, (_, index) => ({
      target: manager!.getTarget(index), node: name.replace(/_primitive\d+$/, ""),
    })));
}

/** Pre-indexes `targetRoot`'s transform nodes and morph targets once when binding multiple clips by name. */
export function buildAnimationTargetLookup(targetRoot: TransformNode): AnimationTargetLookup {
  const nodes = new Map<string, TransformNode>();
  nodes.set(targetRoot.name, targetRoot);
  for (const node of targetRoot.getChildTransformNodes(false)) {
    if (!nodes.has(node.name)) nodes.set(node.name, node);
  }
  return { nodes, morphTargets: morphTargetsOf(targetRoot.getChildMeshes(false)) };
}

/**
 * Binds another file's clip to a Model on the same Skeleton: each channel drives the node of the same name under
 * `targetRoot`, with its keys unchanged. A morph target follows the channel of the same name on its own mesh, else on
 * any mesh, unless its mesh is also in the clip's file (`sourceMeshes`), where the clip leaves it alone. Channels with
 * nothing to drive are dropped; null when none bind.
 */
export function bindAnimationGroupByName(
  source: AnimationGroup,
  targetRoot: TransformNode,
  sourceMeshes: readonly AbstractMesh[],
  lookup?: AnimationTargetLookup,
): AnimationGroup | null {
  const { nodes, morphTargets } = lookup ?? buildAnimationTargetLookup(targetRoot);
  const group = new AnimationGroup(source.name, targetRoot.getScene());
  const morphChannels = new Map<unknown, Animation>();
  for (const { animation, target } of source.targetedAnimations) {
    if (target instanceof MorphTarget) {
      morphChannels.set(target, animation);
      continue;
    }
    const bound = nodes.get((target as TransformNode | null)?.name as string);
    if (bound) group.addTargetedAnimation(animation, bound);
  }
  if (morphChannels.size > 0) {
    const sources = new Map<string, OwnedMorphTarget[]>();
    for (const entry of morphTargetsOf(sourceMeshes)) {
      const named = sources.get(entry.target.name);
      if (named) named.push(entry);
      else sources.set(entry.target.name, [entry]);
    }
    for (const { target, node } of morphTargets) {
      const named = sources.get(target.name) ?? [];
      const from = named.find((other) => other.node === node) ?? named.find((other) => morphChannels.has(other.target));
      const animation = morphChannels.get(from?.target);
      if (animation) group.addTargetedAnimation(animation, target);
    }
  }
  if (group.targetedAnimations.length === 0) {
    group.dispose();
    return null;
  }
  group.from = source.from;
  group.to = source.to;
  return group;
}

type RetargetOptions = Parameters<AnimatorAvatar["retargetAnimationGroup"]>[1];

/** The rig under `root` as it stands now, from the Model's origin (the root the loader adds, else `root`). */
function rigRestNodes(root: TransformNode): RigRestNode[] {
  const nodes = [root, ...root.getChildTransformNodes(false)];
  const origin = nodes.find((node) => LOADER_ROOTS.has(node.name)) ?? root;
  root.computeWorldMatrix(true);
  const indices = new Map<unknown, number>(nodes.map((node, index) => [node, index]));
  for (const node of nodes) node.computeWorldMatrix(true);
  const [x, y, z] = origin.getAbsolutePosition().asArray() as [number, number, number];
  return nodes.map((node) => {
    const at = node.getAbsolutePosition();
    // The roots differ in name between a loaded file and an instance of one, and stand at the origin.
    return { name: node === root || node === origin ? "" : node.name, parent: indices.get(node.parent) ?? -1, position: [at.x - x, at.y - y, at.z - z] };
  });
}

/** The topmost node over a clip's targets. */
function rigRootOf(group: AnimationGroup): TransformNode | null {
  const first = group.targetedAnimations.find(({ target }) => target instanceof TransformNode)?.target as TransformNode | undefined;
  let root = first ?? null;
  while (root?.parent instanceof TransformNode) root = root.parent;
  return root;
}

/** Scales how far a retargeted group's position keys take each node from where it rests. */
function scaleTravel(group: AnimationGroup, scale: number): void {
  for (const { animation, target } of group.targetedAnimations) {
    if (animation.targetProperty !== "position") continue;
    const rest = (target as { position: Vector3 }).position;
    for (const key of animation.getKeys()) (key.value as Vector3).subtractInPlace(rest).scaleInPlace(scale).addInPlace(rest);
  }
}

/** Reusable retargeting target holding one `AnimatorAvatar` (and synthetic linked skeleton if unskinned) across a batch of clips. */
export interface RetargetTarget {
  retarget(source: AnimationGroup, options?: RetargetOptions): AnimationGroup | null;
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
        // Retargeting carries each bone's travel over in world units; a rig of another size, or a source that stands in
        // its file's units beside a target at its Import Scale, travels as far for its own size.
        const sourceRoot = rigRootOf(source);
        if (sourceRoot) scaleTravel(retargeted, retargetTravelRatio(rigRestNodes(sourceRoot), rigRestNodes(targetRoot)));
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
  options?: RetargetOptions,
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

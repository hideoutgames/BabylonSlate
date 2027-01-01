import type { Bone } from "@babylonjs/core/Bones/bone";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { CommandMessage } from "@haptic/bridge";
import type { ModelPayload, SkeletonSocket } from "@haptic/assets";
import { modelRestMatrix } from "./glb-anim";
import { isRigJointNode } from "./skeleton-preview";
import type { AudioPose } from "./audio-playback-backend";
import type { SampledAudioPose } from "./snapshot-sync";

type BoneAttachmentCommand = Extract<CommandMessage, { type: "attachToBone" }>;
export interface BoneAttachment {
  /** Null once let go in place: the slot stays where it was last drawn. */
  targetSlotId: number | null;
  boneName: string;
  world: Matrix;
  visualWorld: Matrix;
  local: Matrix;
  boneWorld: Matrix;
  position: Vector3;
  scale: Vector3;
  rotation: Quaternion;
  inverseRotation: Quaternion;
  frame: number;
  applied: boolean;
  root?: Mesh;
  resolved?: AttachedBone;
  /** When `boneName` names a socket: its position in its bone's space, converted from its centimetres. */
  socketPosition?: Vector3;
  /**
   * What the bone's axes are turned and scaled by before the attached actor's transform applies (`attachmentBasis`);
   * absent when nothing changes them.
   */
  basis?: Matrix;
}

type AttachedBone = { node: TransformNode } | { bone: Bone; mesh: AbstractMesh };

interface BoneAttachmentBinding {
  meshes: Map<number, Mesh>;
  boneAttachments: Map<number, BoneAttachment>;
  /** With the Model payloads, where a target's sockets come from (its Model's `sockets`). */
  meshAssetGuids?: ReadonlyMap<number, string | null>;
  modelPayloads?: ReadonlyMap<string, ModelPayload>;
}

/** The socket `name` on the target slot's Model, if it is one. */
function targetSocket(binding: BoneAttachmentBinding, slotId: number, name: string) {
  const guid = binding.meshAssetGuids?.get(slotId);
  const sockets = guid ? binding.modelPayloads?.get(guid)?.sockets : undefined;
  return sockets?.find((socket) => socket.name === name);
}

function restoreSnapshotPose(binding: BoneAttachmentBinding, slotId: number): void {
  if (!binding.boneAttachments.get(slotId)?.applied) return;
  // Attachment matrices override world space without changing snapshot TRS.
  // Restore that TRS even when the next snapshot is numerically unchanged.
  binding.meshes.get(slotId)?.unfreezeWorldMatrix();
}

/** Store intent before the model exists; resolving each frame also handles replacements. */
export function applyAttachToBone(binding: BoneAttachmentBinding, command: BoneAttachmentCommand): void {
  if (command.targetSlotId === null) {
    const attachment = command.keepPlace && binding.boneAttachments.get(command.slotId);
    if (attachment && attachment.applied) {
      attachment.targetSlotId = null;
      return;
    }
    restoreSnapshotPose(binding, command.slotId);
    binding.boneAttachments.delete(command.slotId);
    return;
  }
  if (!command.boneName.trim()) return;
  const visited = new Set<number>([command.slotId]);
  let target: number | null | undefined = command.targetSlotId;
  while (target != null) {
    if (visited.has(target)) return;
    visited.add(target);
    target = binding.boneAttachments.get(target)?.targetSlotId;
  }
  restoreSnapshotPose(binding, command.slotId);
  binding.boneAttachments.set(command.slotId, {
    targetSlotId: command.targetSlotId, boneName: command.boneName,
    world: Matrix.Identity(), visualWorld: Matrix.Identity(), local: Matrix.Identity(), boneWorld: Matrix.Identity(),
    position: Vector3.Zero(), scale: Vector3.One(), rotation: Quaternion.Identity(), inverseRotation: Quaternion.Identity(), frame: -1, applied: false,
  });
}

export function retireBoneAttachments(binding: BoneAttachmentBinding, slotId: number): void {
  restoreSnapshotPose(binding, slotId);
  binding.boneAttachments.delete(slotId);
  for (const [childId, attachment] of binding.boneAttachments) {
    if (attachment.targetSlotId === slotId) {
      restoreSnapshotPose(binding, childId);
      binding.boneAttachments.delete(childId);
    }
  }
}

function resolveBone(root: Mesh, name: string): BoneAttachment["resolved"] {
  // Linked glTF nodes already include the model root transform.
  for (const mesh of [root, ...root.getChildMeshes(false)]) {
    const skeleton = mesh.skeleton;
    const bone = skeleton?.bones.find((entry) => entry.name === name);
    if (!bone || !skeleton) continue;
    return { bone, mesh };
  }
  // Rigid animated model parts form hierarchy rigs without a skin.
  const node = root.getChildTransformNodes(false).find((child) =>
    child.name === name && isRigJointNode(child),
  );
  return node ? { node } : undefined;
}

/** Where a bone stands within its actor's visual with its model at rest; null for one outside an installed Model. */
function boneRestMatrix(source: AttachedBone): Matrix | null {
  if ("node" in source) return modelRestMatrix(source.node);
  const linked = source.bone.getTransformNode();
  if (linked) return modelRestMatrix(linked);
  let rest = source.bone.getRestMatrix();
  for (let parent = source.bone.getParent(); parent; parent = parent.getParent()) rest = rest.multiply(parent.getRestMatrix());
  const mesh = modelRestMatrix(source.mesh);
  return mesh ? rest.multiply(mesh) : rest;
}

/** The length of each axis of `matrix`, 1 for one that has none: the scale a bone has where it stands. */
export function axisScale(matrix: Matrix | null): [number, number, number] {
  return [0, 4, 8].map((row) => (matrix && Math.hypot(matrix.m[row]!, matrix.m[row + 1]!, matrix.m[row + 2]!)) || 1) as [number, number, number];
}

/** A socket's position in the space of a bone whose rest scale is `rest`: the socket stores centimetres along its axes. */
export function socketPositionInBone(position: readonly [number, number, number], rest: readonly [number, number, number]): Vector3 {
  return new Vector3(position[0] / rest[0], position[1] / rest[1], position[2] / rest[2]);
}

/**
 * What stands between a bone's axes and an attached actor's: a socket's own rotation and scale, and what is the model's
 * rather than the actor's. The scale the bone has at rest is its Import Scale and its file's units and node scales: the
 * actor keeps its own scale and takes an offset in its own units, and a clip that scales the bone from there scales what
 * it carries. A right-handed file (glTF) is mirrored into the engine's space: the actor follows the bone's Y and Z axes
 * and is not mirrored.
 */
function attachmentBasis(rest: Matrix | null, socket: SkeletonSocket | undefined): Matrix | undefined {
  const [x, y, z] = axisScale(rest);
  const mirrored = rest !== null && rest.determinant() < 0;
  if (!socket && !mirrored && Math.abs(x - 1) + Math.abs(y - 1) + Math.abs(z - 1) < 1e-6) return undefined;
  const own = socket
    ? Matrix.Compose(new Vector3(...socket.scale), new Quaternion(...socket.rotation), Vector3.ZeroReadOnly)
    : Matrix.IdentityReadOnly;
  return Matrix.Scaling(mirrored ? -1 : 1, 1, 1).multiply(own).multiply(Matrix.Scaling(1 / x, 1 / y, 1 / z));
}

/** A bone or socket by name on the model a slot draws, as it was found there, and where it is (`boneWorld`). */
type BonePoint = Pick<BoneAttachment, "boneName" | "boneWorld" | "root" | "resolved" | "socketPosition" | "basis">;

/** Finds `attachment`'s bone on `target`, slot `slotId`'s visual, and where it is now; false while that has none of its name. */
function updateBoneWorld(binding: BoneAttachmentBinding, attachment: BonePoint, slotId: number, target: Mesh): boolean {
  let source = attachment.resolved;
  if (attachment.root !== target || !source ||
    ("node" in source ? source.node.isDisposed() : source.mesh.isDisposed() || source.mesh.skeleton !== source.bone.getSkeleton())) {
    attachment.root = target;
    // A socket attaches to its bone, offset along the bone's axes in centimetres of the Model at rest.
    const socket = targetSocket(binding, slotId, attachment.boneName);
    source = attachment.resolved = resolveBone(target, socket ? socket.bone : attachment.boneName);
    const rest = source ? boneRestMatrix(source) : null;
    attachment.socketPosition = socket && socketPositionInBone(socket.position, axisScale(rest));
    attachment.basis = source && attachmentBasis(rest, socket);
  }
  if (!source) return false;
  if ("node" in source) {
    attachment.boneWorld.copyFrom(source.node.computeWorldMatrix(true));
  } else {
    const linked = source.bone.getTransformNode();
    if (linked && !linked.isDisposed()) {
      attachment.boneWorld.copyFrom(linked.computeWorldMatrix(true));
    } else {
      const skeleton = source.bone.getSkeleton();
      // Nothing in a pass moves bones, so attachments sharing a skeleton reuse its matrices.
      if (!preparedSkeletons.has(skeleton)) {
        skeleton.prepare(true);
        for (const top of skeleton.bones) if (!top.getParent()) top.computeAbsoluteMatrices();
        preparedSkeletons.add(skeleton);
      }
      source.bone.getAbsoluteMatrix().multiplyToRef(source.mesh.computeWorldMatrix(true), attachment.boneWorld);
    }
  }
  if (attachment.basis) {
    Vector3.TransformCoordinatesToRef(attachment.socketPosition ?? Vector3.ZeroReadOnly, attachment.boneWorld, attachPoint);
    attachment.basis.multiplyToRef(attachment.boneWorld, attachBasis);
    attachment.boneWorld.copyFrom(attachBasis).setTranslation(attachPoint);
  }
  return true;
}

function updateAttachedSlot(binding: BoneAttachmentBinding, slotId: number, frame: number): void {
  const attachment = binding.boneAttachments.get(slotId);
  if (!attachment || attachment.frame === frame) return;
  attachment.frame = frame;
  if (attachment.targetSlotId === null) {
    // The snapshot's TRS writes made the visual compute its own matrix again, into `visualWorld`.
    const child = binding.meshes.get(slotId);
    if (child) drawAt(child, attachment);
    return;
  }
  restoreSnapshotPose(binding, slotId);
  attachment.applied = false;
  updateAttachedSlot(binding, attachment.targetSlotId, frame);
  const child = binding.meshes.get(slotId);
  const target = binding.meshes.get(attachment.targetSlotId);
  if (!child || !target || child.isDisposed() || target.isDisposed()) return;
  // An actor spawned and attached in Begin Play has its visual before the first snapshot that holds its transform.
  const targetRotation = target.rotationQuaternion, childRotation = child.rotationQuaternion;
  if (!targetRotation || !childRotation) return;
  if (!updateBoneWorld(binding, attachment, attachment.targetSlotId, target)) return;
  // Snapshot TRS is already parent-composed. Undo the runtime's TRS composition
  // before applying the bone, including nonuniform scale without introducing shear.
  if (!target.scaling.x || !target.scaling.y || !target.scaling.z) return;
  targetRotation.conjugateToRef(attachment.inverseRotation);
  child.position.subtractToRef(target.position, attachment.position);
  attachment.position.applyRotationQuaternionInPlace(attachment.inverseRotation);
  attachment.position.divideInPlace(target.scaling);
  child.scaling.divideToRef(target.scaling, attachment.scale);
  attachment.inverseRotation.multiplyToRef(childRotation, attachment.rotation);
  Matrix.ComposeToRef(attachment.scale, attachment.rotation, attachment.position, attachment.local);
  attachment.local.multiplyToRef(attachment.boneWorld, attachment.world);
  drawAt(child, attachment);
  attachment.applied = true;
}

/**
 * Draw `child` at the attachment's world pose. Avoid Babylon parenting: disposing a character must not dispose another
 * actor. Each attachment owns its frozen matrix; snapshot TRS stays unchanged. A singleton's component pretransform
 * affects only its visual, while the actor attachment pose remains the source for spatial audio and helpers.
 */
function drawAt(child: Mesh, attachment: BoneAttachment): void {
  child.getPivotMatrix().multiplyToRef(attachment.world, attachment.visualWorld);
  child.freezeWorldMatrix(attachment.visualWorld);
}

const attachPoint = new Vector3();
const attachBasis = new Matrix();
let attachmentFrame = 0;
const preparedSkeletons = new Set<Skeleton>();
/** Run after all snapshot TRS writes, so slot ordering cannot lag moving parents. */
export function updateBoneAttachments(binding: BoneAttachmentBinding): void {
  const frame = ++attachmentFrame;
  try {
    for (const slotId of binding.boneAttachments.keys()) updateAttachedSlot(binding, slotId, frame);
  } finally {
    preparedSkeletons.clear();
  }
}

/** Spatial voices share the rendered actor pose, while gameplay snapshots stay unchanged. */
export function applyBoneAttachmentAudioPoses(binding: BoneAttachmentBinding, poses: readonly SampledAudioPose[]): void {
  if (binding.boneAttachments.size === 0) return;
  for (const row of poses) {
    const attachment = binding.boneAttachments.get(row.slotId);
    if (!attachment?.applied) continue;
    attachment.world.decompose(attachment.scale, attachment.rotation, attachment.position);
    const pose = row.position;
    pose.x = attachment.position.x;
    pose.y = attachment.position.y;
    pose.z = attachment.position.z;
    pose.qx = attachment.rotation.x;
    pose.qy = attachment.rotation.y;
    pose.qz = attachment.rotation.z;
    pose.qw = attachment.rotation.w;
  }
}

/**
 * Where a voice on a bone (Play Sound Attached's Bone) finds it: the bone or socket `name` of the model slot `slotId`
 * draws, undefined while that has none. The pose returned is reused by the next call.
 */
export function createBonePoses(binding: BoneAttachmentBinding): (slotId: number, name: string) => AudioPose | undefined {
  const models = new WeakMap<Mesh, Map<string, BonePoint>>();
  const position = new Vector3(), scale = new Vector3(), rotation = new Quaternion(), pose: AudioPose = { x: 0, y: 0, z: 0 };
  return (slotId, name) => {
    const target = binding.meshes.get(slotId);
    if (!target || target.isDisposed()) return undefined;
    let points = models.get(target);
    if (!points) models.set(target, points = new Map());
    let point = points.get(name);
    if (!point) points.set(name, point = { boneName: name, boneWorld: Matrix.Identity() });
    try {
      if (!updateBoneWorld(binding, point, slotId, target)) return undefined;
    } finally {
      preparedSkeletons.clear();
    }
    point.boneWorld.decompose(scale, rotation, position);
    return Object.assign(pose, { x: position.x, y: position.y, z: position.z, qx: rotation.x, qy: rotation.y, qz: rotation.z, qw: rotation.w });
  };
}

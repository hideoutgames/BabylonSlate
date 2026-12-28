import type { Bone } from "@babylonjs/core/Bones/bone";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node } from "@babylonjs/core/node";
import type { CommandMessage, ControlMessage } from "@haptic/bridge";
import type { RagdollBonePose } from "@haptic/core";
import type { SnapshotSceneBinding } from "./snapshot-apply";
import { MODEL_IMPORT_SCALE_NODE_NAME } from "./skeleton-preview";
import { invalidatePoseRig } from "./anim-pose";

type Capture = Extract<CommandMessage, { type: "captureRagdollPose" }>;
export type RagdollCaptureResult = Extract<ControlMessage, { type: "ragdollPoseCaptured" }>;
type Target = { name: string; parentName: string | null; node?: TransformNode; bone?: Bone; mesh?: AbstractMesh };
type CapturedTarget = Target & { scale: Vector3; original: Matrix; world: Matrix; pose: RagdollBonePose };
type PoseScratch = { scale: Vector3; rotation: Quaternion; position: Vector3; parent: Matrix; inverse: Matrix; local: Matrix };
type Session = {
  request: Capture;
  root?: Mesh;
  targets?: CapturedTarget[];
  byBone?: Map<Bone, CapturedTarget>;
  hasUnlinkedBones?: boolean;
  /** Targets whose immediate parent is outside the ragdoll subset, so their parent world matrix can move independently. */
  externalRoots?: CapturedTarget[];
  /** Flattened 16-float parent world matrices last applied for each entry in `externalRoots`. */
  externalParentMatrices?: Float64Array;
  poseVersion: number;
  appliedPoseVersion: number;
  failed?: boolean;
  observedLoad?: Promise<void>;
  loadReady?: boolean;
};

function targetsFor(root: Mesh, names: readonly string[]): Target[] {
  const skins = new Map<NonNullable<AbstractMesh["skeleton"]>, AbstractMesh>();
  for (const mesh of [root, ...root.getChildMeshes(false)]) {
    if (mesh.skeleton && !skins.has(mesh.skeleton)) skins.set(mesh.skeleton, mesh);
  }
  if (skins.size > 1) throw new Error("Ragdoll requires a model with one skeleton.");
  let targets: Target[];
  const skin = [...skins][0];
  if (skin) {
    const [skeleton, mesh] = skin;
    skeleton.prepare(true);
    for (const bone of skeleton.bones) if (!bone.getParent()) bone.computeAbsoluteMatrices();
    targets = skeleton.bones.map((bone) => ({
      name: bone.name, parentName: bone.getParent()?.name ?? null,
      node: bone.getTransformNode() ?? undefined, bone, mesh,
    }));
  } else {
    const nodes = root.getChildTransformNodes(false).filter((node) =>
      node.name !== "__root__" && node.name !== MODEL_IMPORT_SCALE_NODE_NAME && !node.name.endsWith("_overlay") &&
      !node.getClassName().includes("Camera") && !node.getClassName().includes("Light"));
    const members = new Set(nodes);
    targets = nodes.map((node) => ({ name: node.name, parentName: members.has(node.parent as TransformNode) ? node.parent!.name : null, node }));
  }
  if (!targets.length) throw new Error("Ragdoll requires a skinned or hierarchy Model with bones.");
  if (new Set(targets.map((target) => target.name)).size !== targets.length) throw new Error("Ragdoll bone names must be unique.");
  const all = new Map(targets.map((target) => [target.name, target]));
  if (names.length) {
    for (const name of names) if (!all.has(name)) throw new Error(`Ragdoll bone '${name}' was not found.`);
    const chosen = new Set(names);
    targets = targets.filter((target) => chosen.has(target.name));
    for (const target of targets) {
      let parent = target.parentName;
      let skippedParent = false;
      while (parent && !chosen.has(parent)) {
        skippedParent = true;
        parent = all.get(parent)?.parentName ?? null;
      }
      if (parent && skippedParent) throw new Error("Selected ragdoll bones must form one connected subtree without skipped parents.");
      target.parentName = parent;
    }
  }
  if (targets.filter((target) => target.parentName === null).length !== 1)
    throw new Error("Ragdoll bones must form one connected hierarchy with a single root.");
  if (targets.length > 128) throw new Error("Select at most 128 Ragdoll Bone Names.");
  // Imported bone arrays need not be ordered parent-first.
  const selected = new Map(targets.map((target) => [target.name, target]));
  const ordered: Target[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const visit = (target: Target) => {
    if (visited.has(target.name)) return;
    if (visiting.has(target.name)) throw new Error("Ragdoll bone hierarchy contains a cycle.");
    visiting.add(target.name);
    const parent = target.parentName ? selected.get(target.parentName) : undefined;
    if (parent) visit(parent);
    visiting.delete(target.name);
    visited.add(target.name);
    ordered.push(target);
  };
  for (const target of targets) visit(target);
  return ordered;
}

function worldMatrix(target: Target): Matrix {
  if (target.node) return target.node.computeWorldMatrix(true);
  return target.bone!.getAbsoluteMatrix().multiply(target.mesh!.computeWorldMatrix(true));
}

function localMatrix(target: Target): Matrix {
  if (!target.node) return target.bone!.getLocalMatrix().clone();
  const node = target.node;
  return Matrix.Compose(node.scaling, node.rotationQuaternion ?? Quaternion.FromEulerVector(node.rotation), node.position);
}

function writeLocal(target: Target, local: Matrix, scratch: PoseScratch, forceParents = true): void {
  const { scale, rotation, position } = scratch;
  if (!local.decompose(scale, rotation, position)) throw new Error(`Cannot apply ragdoll bone '${target.name}'.`);
  if (target.node) {
    if (target.node.isWorldMatrixFrozen) target.node.unfreezeWorldMatrix();
    target.node.position.copyFrom(position);
    target.node.scaling.copyFrom(scale);
    const nodeRotation = target.node.rotationQuaternion ?? new Quaternion();
    nodeRotation.copyFrom(rotation);
    // The public setter dirties this node without recursively dirtying its rig.
    target.node.rotationQuaternion = nodeRotation;
    target.node.computeWorldMatrix(forceParents);
  } else {
    target.bone!.setPosition(position);
    target.bone!.setRotationQuaternion(rotation);
    target.bone!.setScale(scale);
  }
}

function refreshBones(session: Session): void {
  const target = session.targets?.find((entry) => entry.bone && !entry.node && !entry.mesh?.isDisposed() && entry.mesh?.skeleton === entry.bone.getSkeleton());
  if (!target) return;
  const skeleton = target.bone!.getSkeleton();
  // Refresh descendants after all locals are written, including unselected bones.
  // The skeleton API refreshes its first root and clears the dirty flag.
  skeleton.computeAbsoluteMatrices(true);
  for (const bone of skeleton.bones) {
    if (!bone.getParent() && bone !== skeleton.bones[0]) bone.computeAbsoluteMatrices();
  }
}

/** Pose capture and presentation only. All bodies and simulation remain in the worker. */
export class RagdollPoseController {
  private readonly sessions = new Map<number, Session>();
  private readonly binding: SnapshotSceneBinding;
  private readonly reply: (result: RagdollCaptureResult) => void;
  private readonly invalidate: () => void;
  private readonly scratch: PoseScratch = { scale: new Vector3(), rotation: new Quaternion(), position: new Vector3(),
    parent: Matrix.Identity(), inverse: Matrix.Identity(), local: Matrix.Identity() };
  private readonly nodeWorlds = new Map<Node, Matrix>();

  constructor(
    binding: SnapshotSceneBinding,
    reply: (result: RagdollCaptureResult) => void,
    invalidate: () => void = () => {},
  ) {
    this.binding = binding;
    this.reply = reply;
    this.invalidate = invalidate;
  }

  isDriven(slotId: number): boolean { return !!this.sessions.get(slotId)?.targets; }

  capture(request: Capture): void {
    this.retire(request.slotId);
    this.sessions.set(request.slotId, { request, poseVersion: 0, appliedPoseVersion: -1 });
  }

  setPose(command: Extract<CommandMessage, { type: "setRagdollPose" }>): void {
    const session = this.sessions.get(command.slotId);
    if (session?.request.requestId !== command.requestId || !session.targets || session.failed) return;
    const poses = command.poses;
    const targets = session.targets;
    // Seven numbers per bone in the captured order; the worker reuses the buffer, so it is copied here.
    let valid = poses.length === targets.length * 7;
    for (let at = 0; valid && at < poses.length; at += 7) {
      for (let k = 0; k < 7; k++) if (!Number.isFinite(poses[at + k]!)) valid = false;
      if (valid && Math.hypot(poses[at + 3]!, poses[at + 4]!, poses[at + 5]!, poses[at + 6]!) < 1e-6) valid = false;
    }
    if (!valid) {
      this.fail(session, "Received an invalid ragdoll bone pose.");
      return;
    }
    session.poseVersion++;
    for (let index = 0; index < targets.length; index++) {
      const { position: p, rotation: r } = targets[index]!.pose;
      const at = index * 7;
      p.x = poses[at]!; p.y = poses[at + 1]!; p.z = poses[at + 2]!;
      r.x = poses[at + 3]!; r.y = poses[at + 4]!; r.z = poses[at + 5]!; r.w = poses[at + 6]!;
    }
  }

  clear(command: Extract<CommandMessage, { type: "clearRagdollPose" }>): void {
    if (this.sessions.get(command.slotId)?.request.requestId === command.requestId) this.retire(command.slotId);
  }

  retire(slotId: number): void {
    const session = this.sessions.get(slotId);
    if (!session) return;
    this.sessions.delete(slotId);
    if (session.root && !session.root.isDisposed() && this.binding.meshes.get(slotId) === session.root) {
      for (const target of session.targets ?? []) {
        if (!target.node?.isDisposed() && !target.mesh?.isDisposed()) writeLocal(target, target.original, this.scratch);
      }
      refreshBones(session);
    }
    // The ragdoll wrote the nodes; the slot's next pose writes all of them again.
    invalidatePoseRig(this.binding.slotPoseClips?.get(slotId));
  }

  dispose(): void { for (const slotId of this.sessions.keys()) this.retire(slotId); }

  private fail(session: Session, error: string): void {
    if (session.failed) return;
    session.failed = true;
    this.reply({ type: "ragdollPoseCaptured", slotId: session.request.slotId, requestId: session.request.requestId, error });
  }

  /** Called after Babylon's animation pass, before attachments and skeleton preparation. */
  update(): void {
    for (const session of this.sessions.values()) {
      if (session.failed) continue;
      const { slotId } = session.request;
      const root = this.binding.meshes.get(slotId);
      const load = this.binding.slotAnimLoads?.get(slotId);
      if (session.targets && load && load !== session.observedLoad) {
        this.fail(session, "Ragdoll model changed during simulation. Enable the ragdoll again after the new model loads.");
        continue;
      }
      if (load && load !== session.observedLoad) {
        session.observedLoad = load;
        session.loadReady = false;
        // This map retains settled promises for scene readiness/error reporting.
        // Observe each generation once rather than mistaking membership for work.
        void load.then(() => {
          if (this.sessions.get(slotId) === session && session.observedLoad === load) {
            session.loadReady = true;
            this.invalidate();
          }
        }, (error: unknown) => {
          if (this.sessions.get(slotId) !== session || session.observedLoad !== load || this.binding.slotAnimLoads?.get(slotId) !== load) return;
          this.fail(session, `Ragdoll model failed to load: ${error instanceof Error ? error.message : String(error)}`);
        });
      }
      if (load && !session.loadReady) continue;
      if (!root || root.isDisposed()) {
        this.fail(session, "Ragdoll requires a loaded Model with bones.");
        continue;
      }
      if (session.root && session.root !== root) {
        this.fail(session, "Ragdoll model changed during simulation. Enable the ragdoll again after the new model loads.");
        continue;
      }
      if (session.targets) {
        let invalidTarget = false;
        for (let i = 0; i < session.targets.length; i++) {
          const target = session.targets[i]!;
          if (target.node?.isDisposed() || target.mesh?.isDisposed() ||
            (target.bone && target.mesh?.skeleton !== target.bone.getSkeleton())) {
            invalidTarget = true;
            break;
          }
        }
        if (invalidTarget) {
          this.fail(session, "Ragdoll model bones were replaced during simulation. Enable the ragdoll again after the new model loads.");
          continue;
        }
      }
      // A visual stands at the origin until a snapshot places it, which an actor spawned with its Model already loaded
      // can still wait for: a pose captured now would drop the ragdoll there.
      if (!session.targets && !this.binding.snapshotMeshes.includes(root)) continue;
      try {
        if (!session.targets) {
          const bones: RagdollBonePose[] = [];
          const targets = targetsFor(root, session.request.boneNames).map((target): CapturedTarget => {
            const scale = new Vector3();
            const rotation = new Quaternion();
            const position = new Vector3();
            const matrix = worldMatrix(target);
            if (!Array.from(matrix.m).every(Number.isFinite) || !matrix.decompose(scale, rotation, position) || Math.abs(scale.x) < 1e-8 ||
              Math.abs(Math.abs(scale.x) - Math.abs(scale.y)) > 1e-4 * Math.abs(scale.x) ||
              Math.abs(Math.abs(scale.x) - Math.abs(scale.z)) > 1e-4 * Math.abs(scale.x)) {
              throw new Error(`Ragdoll bone '${target.name}' requires nonzero uniform world scale.`);
            }
            const reconstructed = Matrix.Compose(scale, rotation, position);
            if (Array.from(matrix.m).some((value, index) => Math.abs(value - reconstructed.m[index]!) > 1e-4 * Math.max(1, Math.abs(value)))) {
              throw new Error(`Ragdoll bone '${target.name}' has unsupported world shear.`);
            }
            const pose = { name: target.name, parentName: target.parentName,
              position: { x: position.x, y: position.y, z: position.z },
              rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w } };
            bones.push(pose);
            // The shown pose is the controller's own, rewritten in place by every `setPose`; the reply keeps its copy.
            const shown = { name: pose.name, parentName: pose.parentName, position: { ...pose.position }, rotation: { ...pose.rotation } };
            return { ...target, scale, original: localMatrix(target), world: Matrix.Identity(), pose: shown };
          });
          const byBone = new Map(targets.filter((target) => target.bone).map((target) => [target.bone!, target]));
          const nodeSet = new Set<Node>();
          let hasUnlinkedBones = false;
          for (const target of targets) {
            if (target.node) nodeSet.add(target.node);
            else if (target.bone) hasUnlinkedBones = true;
          }
          const externalRoots: CapturedTarget[] = [];
          for (const target of targets) {
            if (target.node) {
              if (target.node.parent && !nodeSet.has(target.node.parent)) externalRoots.push(target);
            } else {
              const parentBone = target.bone!.getParent();
              const selectedParent = parentBone && byBone.get(parentBone);
              if (!selectedParent || selectedParent.node) externalRoots.push(target);
            }
          }
          session.root = root;
          session.targets = targets;
          session.byBone = byBone;
          session.hasUnlinkedBones = hasUnlinkedBones;
          session.externalRoots = externalRoots;
          session.externalParentMatrices = new Float64Array(externalRoots.length * 16);
          this.reply({ type: "ragdollPoseCaptured", slotId, requestId: session.request.requestId, bones,
            actorPosition: { x: root.position.x, y: root.position.y, z: root.position.z } });
        }
        // An in-process reply may synchronously disable or destroy this actor.
        if (this.sessions.get(slotId) !== session) continue;
        if (!session.targets) continue;
        const scratch = this.scratch;
        this.nodeWorlds.clear();
        const externalRoots = session.externalRoots!;
        const parentCache = session.externalParentMatrices!;
        let needsApply = session.appliedPoseVersion !== session.poseVersion;
        for (let r = 0; r < externalRoots.length; r++) {
          const target = externalRoots[r]!;
          const parent = target.node
            ? (target.node.parent ? this.nodeWorld(target.node.parent) : Matrix.IdentityReadOnly)
            : this.unlinkedExternalParent(target, scratch.parent);
          const m = parent.m;
          const base = r * 16;
          if (!needsApply) {
            for (let k = 0; k < 16; k++) {
              if (parentCache[base + k] !== m[k]) {
                needsApply = true;
                break;
              }
            }
          }
          if (needsApply) {
            for (let k = 0; k < 16; k++) parentCache[base + k] = m[k]!;
          }
        }
        if (!needsApply) continue;
        // Keep desired parent worlds independent of partially updated skeleton
        // matrices. Reuse owned matrices/vectors; command payloads stay untouched.
        for (const target of session.targets) {
          const { position: p, rotation: r } = target.pose;
          scratch.rotation.set(r.x, r.y, r.z, r.w).normalize();
          scratch.position.set(p.x, p.y, p.z);
          Matrix.ComposeToRef(target.scale, scratch.rotation, scratch.position, target.world);
        }
        for (const target of session.targets) {
          let parent: typeof Matrix.IdentityReadOnly;
          if (target.node) {
            const nodeParent = target.node.parent;
            parent = nodeParent ? this.nodeWorld(nodeParent) : Matrix.IdentityReadOnly;
          }
          else {
            const parentBone = target.bone!.getParent();
            const selectedParent = parentBone && session.byBone!.get(parentBone);
            if (selectedParent && !selectedParent.node) parent = selectedParent.world;
            else parent = this.unlinkedExternalParent(target, scratch.parent);
          }
          parent.invertToRef(scratch.inverse);
          target.world.multiplyToRef(scratch.inverse, scratch.local);
          writeLocal(target, scratch.local, scratch, false);
          if (target.node) this.nodeWorlds.set(target.node, target.node.getWorldMatrix());
        }
        if (session.hasUnlinkedBones) refreshBones(session);
        session.appliedPoseVersion = session.poseVersion;
      } catch (error) { this.fail(session, error instanceof Error ? error.message : String(error)); }
    }
    // Do not retain retired models through a controller-owned scratch cache.
    this.nodeWorlds.clear();
  }

  private unlinkedExternalParent(target: CapturedTarget, out: Matrix): Matrix {
    const parentBone = target.bone!.getParent();
    const meshWorld = this.nodeWorld(target.mesh!);
    return parentBone ? parentBone.getAbsoluteMatrix().multiplyToRef(meshWorld, out) : meshWorld;
  }

  private nodeWorld(node: Node): Matrix {
    const cached = this.nodeWorlds.get(node);
    if (cached) return cached;
    const world = node.computeWorldMatrix(true);
    this.nodeWorlds.set(node, world);
    return world;
  }
}

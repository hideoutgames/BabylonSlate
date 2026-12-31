import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  animBoneAxisVector,
  animChainCurveAt,
  animWindGust,
  type AnimSpringBoneSettings,
  type AnimSpringBonesChange,
} from "@haptic/core";
import {
  actorRootOf,
  composeTrs,
  localMatrixOf,
  parentActorMatrix,
  readNodeTrs,
  removeScale,
  storeRotation,
  turnAbout,
  TRS_LENGTH,
  type BoneNode,
} from "./anim-bone-modifiers";
import { isRigJointNode } from "./skeleton-preview";

/**
 * Spring Bones, Kawaii-style, on posed nodes after the clips blend. Every bone below the Root Bone is a particle that
 * follows its animated position (relative to its parent's simulated one) through a damped spring: Verlet integration
 * at a fixed 1/120 s step, stepped by each pose's tick time, in actor space (relative to the actor's root node).
 * Each step adds gravity and wind, pulls toward the pose (Stiffness), pushes out of the colliders, holds a Planar
 * Constraint, keeps each bone's length and limits its angle from the pose. The particles then become rotations, root
 * first. The actor's own movement reaches the chain as inertia, less its World Damping; a teleport resets it.
 *
 * A chain's state belongs to the posed rig and its Root Bone, so it keeps simulating across the states that name it.
 */

/** The fixed simulation step. */
export const SPRING_STEP_SECONDS = 1 / 120;
/** Ticks longer than this simulate only this long, so a stall never runs away. */
const MAX_TICK_SECONDS = 0.25;
const EPSILON = 1e-6;

interface Particle {
  /** Null for the tip past a last bone (Tip Length). */
  node: BoneNode | null;
  parent: number;
  children: number[];
  /** 0 at the root to 1 at the furthest tip, by length along the chain: where the curves are read. */
  t: number;
  pos: Vector3;
  prev: Vector3;
  anim: Vector3;
  /** Animated offset from parent (`anim - parent.anim`), refreshed once per pose in `readPose`. */
  animOffset: Vector3;
  length: number;
  reach: number;
  /** Per-pose curve-evaluated simulation parameters, shared across all 120 Hz substeps of the tick. */
  stiffness: number;
  damping: number;
  radius: number;
  maxAngle: number;
  /** A tip's place in its bone's own axes, from the pose. */
  tipLocal: Vector3;
}

interface SpringChain {
  excludeBones: readonly string[];
  hasTip: boolean;
  particles: Particle[];
  accumulator: number;
  time: number;
  /** The actor root's matrix at the last pose, for its movement since. */
  actor: Matrix | null;
  generation: number;
}

const chainsByRig = new WeakMap<object, Map<string, SpringChain>>();

function sameChainConfig(chain: SpringChain, settings: AnimSpringBoneSettings): boolean {
  if (chain.hasTip !== (settings.tipLength > 0)) return false;
  if (chain.excludeBones.length !== settings.excludeBones.length) return false;
  for (let i = 0; i < chain.excludeBones.length; i++) {
    if (chain.excludeBones[i] !== settings.excludeBones[i]) return false;
  }
  return true;
}

function jointChildren(node: BoneNode): BoneNode[] {
  const children = (node as unknown as { getChildren?: () => unknown[] }).getChildren?.() ?? [];
  return children.filter((child): child is BoneNode =>
    !!child && typeof child === "object" && "position" in child && isRigJointNode(child as TransformNode));
}

function buildChain(root: BoneNode, settings: AnimSpringBoneSettings): SpringChain {
  const excluded = new Set(settings.excludeBones);
  const particles: Particle[] = [];
  const add = (node: BoneNode | null, parent: number): number => {
    const index = particles.length;
    particles.push({
      node, parent, children: [], t: 0,
      pos: new Vector3(), prev: new Vector3(), anim: new Vector3(), animOffset: new Vector3(),
      length: 0, reach: 0, stiffness: 0, damping: 0, radius: 0, maxAngle: 0, tipLocal: new Vector3(),
    });
    if (parent >= 0) particles[parent]!.children.push(index);
    return index;
  };
  const visit = (node: BoneNode, parent: number) => {
    const index = add(node, parent);
    const children = jointChildren(node).filter((child) => !excluded.has(child.name));
    for (const child of children) visit(child, index);
    if (children.length === 0 && settings.tipLength > 0) add(null, index);
  };
  visit(root, -1);
  return {
    excludeBones: settings.excludeBones.slice(),
    hasTip: settings.tipLength > 0,
    particles,
    accumulator: 0,
    time: 0,
    actor: null,
    generation: 0,
  };
}

const animated: Matrix[] = [];
const current: Matrix[] = [];
const rootParent = new Matrix();
const inverse = new Matrix();
const local = new Matrix();
const childLocal = new Matrix();
const childWorld = new Matrix();
const actorNow = new Matrix();
const actorDelta = new Matrix();
const worldToActor = new Matrix();
const colliderParent = new Matrix();
const colliderMatrix = new Matrix();
const deltaScale = new Vector3();
const deltaRotation = new Quaternion();
const deltaTranslation = new Vector3();
const partial = new Quaternion();
const turn = new Quaternion();
const gravity = new Vector3();
const wind = new Vector3();
const scratch = new Vector3();
const tipAlong = new Vector3();
const shiftVec = new Vector3();
const windDirVec = new Vector3();
const colliderVec = new Vector3();
const colliderNearest = new Vector3();
const colliderToPos = new Vector3();
const stepForce = new Vector3();
const stepTarget = new Vector3();
const stepNext = new Vector3();
const stepOffset = new Vector3();
const stepUnitA = new Vector3();
const stepUnitB = new Vector3();
const rotOrigin = new Vector3();
const rotFrom = new Vector3();
const rotTo = new Vector3();
const rotAt = new Vector3();
const rotPosed = new Vector3();
const rotWanted = new Vector3();
const trs = new Float64Array(TRS_LENGTH);
const childTrs = new Float64Array(TRS_LENGTH);
const solved = new Float64Array(TRS_LENGTH);
const IDENTITY = Quaternion.Identity();

function matrixAt(list: Matrix[], index: number): Matrix {
  while (list.length <= index) list.push(new Matrix());
  return list[index]!;
}

/** The animated actor-space matrices and positions of the chain's bones and tips, and each bone's length. */
function readPose(chain: SpringChain, root: BoneNode, tipLength: number): void {
  const { particles } = chain;
  parentActorMatrix(root, rootParent);
  let longest = 0;
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i]!;
    const m = matrixAt(animated, i);
    if (p.node) {
      readNodeTrs(p.node, trs);
      composeTrs(trs, local).multiplyToRef(p.parent < 0 ? rootParent : animated[p.parent]!, m);
      m.getTranslationToRef(p.anim);
    } else {
      // A tip continues its bone's direction (from its parent), or its Y axis for a lone bone.
      const bone = particles[p.parent]!;
      const boneMatrix = animated[p.parent]!;
      if (bone.parent >= 0) bone.anim.subtractToRef(particles[bone.parent]!.anim, tipAlong);
      else Vector3.TransformNormalToRef(Vector3.UpReadOnly, boneMatrix, tipAlong);
      if (tipAlong.lengthSquared() < EPSILON) tipAlong.copyFrom(Vector3.UpReadOnly);
      tipAlong.normalize().scaleInPlace(tipLength);
      p.anim.copyFrom(bone.anim).addInPlace(tipAlong);
      boneMatrix.invertToRef(inverse);
      Vector3.TransformCoordinatesToRef(p.anim, inverse, p.tipLocal);
    }
    if (p.parent < 0) {
      p.animOffset.set(0, 0, 0);
      p.length = 0;
      p.reach = 0;
    } else {
      const parent = particles[p.parent]!;
      p.anim.subtractToRef(parent.anim, p.animOffset);
      const length = p.animOffset.length();
      if (p.length < EPSILON && length >= EPSILON) {
        // A bone that had no length sat on its parent: it starts from its pose, or it could balance folded back.
        parent.pos.addToRef(p.animOffset, p.pos);
        p.prev.copyFrom(p.pos);
      }
      p.length = length;
      p.reach = parent.reach + p.length;
      if (p.reach > longest) longest = p.reach;
    }
  }
  const invLongest = longest > EPSILON ? 1 / longest : 0;
  for (let i = 0; i < particles.length; i++) particles[i]!.t = particles[i]!.reach * invLongest;
}

function resetToPose(chain: SpringChain): void {
  for (let i = 0; i < chain.particles.length; i++) {
    const p = chain.particles[i]!;
    p.pos.copyFrom(p.anim);
    p.prev.copyFrom(p.anim);
  }
  chain.accumulator = 0;
}

/** A collider in actor space this pose. */
interface PlacedCollider {
  kind: "sphere" | "capsule" | "plane";
  center: Vector3;
  a: Vector3;
  b: Vector3;
  ab: Vector3;
  invSpan: number;
  axis: Vector3;
  radius: number;
}

const placedColliders: PlacedCollider[] = [];

function placeColliders(settings: AnimSpringBoneSettings, boneOf: (name: string) => BoneNode | null): number {
  let count = 0;
  const list = settings.colliders;
  for (let i = 0; i < list.length; i++) {
    const collider = list[i]!;
    const node = boneOf(collider.bone);
    if (!node) continue;
    parentActorMatrix(node, colliderParent);
    localMatrixOf(node, colliderMatrix);
    colliderMatrix.multiplyToRef(colliderParent, colliderMatrix);
    // The offset is in actor units along the bone's axes, as the sizes are: the Model's Import Scale is not in it.
    removeScale(colliderMatrix);
    let slot = placedColliders[count];
    if (!slot) {
      slot = {
        kind: "sphere",
        center: new Vector3(),
        a: new Vector3(),
        b: new Vector3(),
        ab: new Vector3(),
        invSpan: 0,
        axis: new Vector3(),
        radius: 0,
      };
      placedColliders[count] = slot;
    }
    slot.kind = collider.kind;
    slot.radius = collider.radius;
    Vector3.FromArrayToRef(collider.offset, 0, colliderVec);
    Vector3.TransformCoordinatesToRef(colliderVec, colliderMatrix, slot.center);
    Vector3.FromArrayToRef(animBoneAxisVector(collider.axis, "y"), 0, colliderVec);
    Vector3.TransformNormalToRef(colliderVec, colliderMatrix, slot.axis);
    if (slot.axis.lengthSquared() < EPSILON) slot.axis.copyFrom(Vector3.UpReadOnly);
    slot.axis.normalize();
    if (collider.kind === "capsule") {
      const half = collider.length * 0.5;
      const hx = slot.axis.x * half, hy = slot.axis.y * half, hz = slot.axis.z * half;
      slot.a.set(slot.center.x - hx, slot.center.y - hy, slot.center.z - hz);
      slot.b.set(slot.center.x + hx, slot.center.y + hy, slot.center.z + hz);
      slot.b.subtractToRef(slot.a, slot.ab);
      const span = slot.ab.lengthSquared();
      slot.invSpan = span > EPSILON ? 1 / span : 0;
    } else {
      slot.invSpan = 0;
    }
    count++;
  }
  return count;
}

/** Moves `pos` out of a collider it is within `radius` of. */
function pushOut(pos: Vector3, collider: PlacedCollider, radius: number): void {
  if (collider.kind === "plane") {
    const depth = Vector3.Dot(pos.subtractToRef(collider.center, scratch), collider.axis);
    if (depth < radius) {
      const push = radius - depth;
      pos.x += collider.axis.x * push;
      pos.y += collider.axis.y * push;
      pos.z += collider.axis.z * push;
    }
    return;
  }
  let nearest: Vector3;
  if (collider.kind === "capsule") {
    let at = 0;
    if (collider.invSpan > 0) {
      pos.subtractToRef(collider.a, colliderToPos);
      at = Math.min(1, Math.max(0, Vector3.Dot(colliderToPos, collider.ab) * collider.invSpan));
    }
    colliderNearest.set(
      collider.a.x + collider.ab.x * at,
      collider.a.y + collider.ab.y * at,
      collider.a.z + collider.ab.z * at,
    );
    nearest = colliderNearest;
  } else {
    nearest = collider.center;
  }
  const away = pos.subtractToRef(nearest, scratch);
  const reach = collider.radius + radius;
  const distSq = away.lengthSquared();
  if (distSq >= reach * reach) return;
  const distance = Math.sqrt(distSq);
  if (distance < EPSILON) away.copyFrom(Vector3.UpReadOnly);
  else away.scaleInPlace(1 / distance);
  pos.set(nearest.x + away.x * reach, nearest.y + away.y * reach, nearest.z + away.z * reach);
}

const PLANAR_AXIS = { x: "x", y: "y", z: "z" } as const;

function stepChain(chain: SpringChain, settings: AnimSpringBoneSettings, colliderCount: number, h: number): void {
  const { particles } = chain;
  const root = particles[0]!;
  root.prev.copyFrom(root.anim);
  root.pos.copyFrom(root.anim);
  const gust = settings.windStrength > 0 ? animWindGust(settings.windSeed, chain.time) : 0;
  const h2 = h * h;
  stepForce.set((gravity.x + wind.x * gust) * h2, (gravity.y + wind.y * gust) * h2, (gravity.z + wind.z * gust) * h2);
  const hasLimit = settings.limitDegrees > 0;
  const planar = settings.planarConstraint === "none" ? null : PLANAR_AXIS[settings.planarConstraint];
  for (let i = 1; i < particles.length; i++) {
    const p = particles[i]!;
    const parent = particles[p.parent]!;
    // The pose, hung from where the parent is now.
    stepTarget.set(parent.pos.x + p.animOffset.x, parent.pos.y + p.animOffset.y, parent.pos.z + p.animOffset.z);
    const keepVel = 1 - p.damping;
    let nx = p.pos.x + (p.pos.x - p.prev.x) * keepVel + stepForce.x;
    let ny = p.pos.y + (p.pos.y - p.prev.y) * keepVel + stepForce.y;
    let nz = p.pos.z + (p.pos.z - p.prev.z) * keepVel + stepForce.z;
    nx += (stepTarget.x - nx) * p.stiffness;
    ny += (stepTarget.y - ny) * p.stiffness;
    nz += (stepTarget.z - nz) * p.stiffness;
    stepNext.set(nx, ny, nz);
    p.prev.copyFrom(p.pos);
    p.pos.copyFrom(stepNext);
    for (let c = 0; c < colliderCount; c++) pushOut(p.pos, placedColliders[c]!, p.radius);
    if (planar) p.pos[planar] = stepTarget[planar];
    p.pos.subtractToRef(parent.pos, stepOffset);
    const length = stepOffset.length();
    if (length < EPSILON) {
      p.pos.copyFrom(stepTarget);
      continue;
    }
    stepOffset.scaleInPlace(p.length / length);
    if (hasLimit && p.length > EPSILON) {
      const posed = p.animOffset;
      const denom = p.length * p.length || 1;
      const angle = Math.acos(Math.min(1, Math.max(-1, Vector3.Dot(stepOffset, posed) / denom)));
      if (angle > p.maxAngle && angle > EPSILON) {
        // Turned back toward the pose's direction until within the limit.
        const invLen = 1 / p.length;
        stepUnitA.set(stepOffset.x * invLen, stepOffset.y * invLen, stepOffset.z * invLen);
        stepUnitB.set(posed.x * invLen, posed.y * invLen, posed.z * invLen);
        Quaternion.FromUnitVectorsToRef(stepUnitA, stepUnitB, turn);
        Quaternion.SlerpToRef(IDENTITY, turn, 1 - Math.max(0, p.maxAngle) / angle, turn);
        stepOffset.applyRotationQuaternionInPlace(turn);
      }
    }
    p.pos.set(parent.pos.x + stepOffset.x, parent.pos.y + stepOffset.y, parent.pos.z + stepOffset.z);
  }
}

/**
 * Steps the chain under `root` by the change's tick time and writes each bone's new local rotation through `write`
 * (the bone, its pose's local transform and the solved one). Called once per pose; a chain the rig did not simulate
 * last pose starts from its pose.
 */
export function applySpringBones(
  rig: object,
  root: BoneNode,
  change: AnimSpringBonesChange,
  generation: number,
  boneOf: (name: string) => BoneNode | null,
  write: (node: BoneNode, base: Float64Array, solved: Float64Array) => void,
): void {
  const settings = change.settings;
  let chains = chainsByRig.get(rig);
  if (!chains) {
    chains = new Map();
    chainsByRig.set(rig, chains);
  }
  let chain = chains.get(change.bone);
  let disposed = false;
  if (chain) {
    for (let i = 0; i < chain.particles.length; i++) {
      if (chain.particles[i]!.node?.isDisposed?.()) {
        disposed = true;
        break;
      }
    }
  }
  if (!chain || !sameChainConfig(chain, settings) || disposed) {
    chain = buildChain(root, settings);
    chains.set(change.bone, chain);
  }
  readPose(chain, root, settings.tipLength);
  // The actor's movement since the last pose: what a world-fixed point does in actor space.
  localMatrixOf(actorRootOf(root), actorNow);
  const fresh = !chain.actor || (chain.generation !== generation && chain.generation !== generation - 1);
  if (chain.generation !== generation) {
    actorNow.invertToRef(worldToActor);
    if (fresh) {
      resetToPose(chain);
    } else {
      chain.actor!.multiplyToRef(worldToActor, actorDelta);
      actorDelta.decompose(deltaScale, deltaRotation, deltaTranslation);
      const moved = deltaTranslation.length();
      const turned = 2 * Math.acos(Math.min(1, Math.abs(deltaRotation.w)));
      const teleported = (settings.teleportDistance > 0 && moved > settings.teleportDistance) ||
        (settings.teleportDegrees > 0 && turned > (settings.teleportDegrees * Math.PI) / 180);
      if (teleported) {
        resetToPose(chain);
      } else {
        // Inertia: the chain keeps its place in the world, less its World Damping.
        Quaternion.SlerpToRef(IDENTITY, deltaRotation, 1 - settings.worldDampingRotation, partial);
        deltaTranslation.scaleToRef(1 - settings.worldDampingLocation, shiftVec);
        for (let i = 1; i < chain.particles.length; i++) {
          const p = chain.particles[i]!;
          p.pos.applyRotationQuaternionInPlace(partial).addInPlace(shiftVec);
          p.prev.applyRotationQuaternionInPlace(partial).addInPlace(shiftVec);
        }
      }
    }
    chain.actor = (chain.actor ?? new Matrix()).copyFrom(actorNow);
    Vector3.TransformNormalToRef(Vector3.FromArrayToRef(settings.gravity, 0, scratch), worldToActor, gravity);
    Vector3.FromArrayToRef(settings.windDirection, 0, windDirVec);
    if (windDirVec.lengthSquared() > EPSILON) windDirVec.normalize();
    Vector3.TransformNormalToRef(windDirVec.scaleInPlace(settings.windStrength), worldToActor, wind);
    const colliderCount = placeColliders(settings, boneOf);
    // Precompute per-particle curve values once per pose outside the 120 Hz substep loop.
    const { curves } = settings;
    const limit = (settings.limitDegrees * Math.PI) / 180;
    const { particles } = chain;
    for (let i = 1; i < particles.length; i++) {
      const p = particles[i]!;
      p.stiffness = Math.min(1, Math.max(0, settings.stiffness * animChainCurveAt(curves.stiffness, p.t)));
      p.damping = Math.min(1, Math.max(0, settings.damping * animChainCurveAt(curves.damping, p.t)));
      p.radius = Math.max(0, settings.radius * animChainCurveAt(curves.radius, p.t));
      p.maxAngle = limit * animChainCurveAt(curves.limitAngle, p.t);
    }
    chain.accumulator += Math.min(MAX_TICK_SECONDS, Math.max(0, Number.isFinite(change.dtSeconds) ? change.dtSeconds : 0));
    while (chain.accumulator >= SPRING_STEP_SECONDS) {
      chain.accumulator -= SPRING_STEP_SECONDS;
      chain.time = change.timeSeconds === undefined ? chain.time + SPRING_STEP_SECONDS : change.timeSeconds - chain.accumulator;
      stepChain(chain, settings, colliderCount, SPRING_STEP_SECONDS);
    }
    chain.generation = generation;
  }
  writeRotations(chain, write);
}

/** Turns each bone, root first, so its children sit where the simulation put them. */
function writeRotations(chain: SpringChain, write: (node: BoneNode, base: Float64Array, solved: Float64Array) => void): void {
  const { particles } = chain;
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i]!;
    if (!p.node) continue;
    readNodeTrs(p.node, trs);
    const parentMatrix = p.parent < 0 ? rootParent : current[p.parent]!;
    const m = matrixAt(current, i);
    composeTrs(trs, local).multiplyToRef(parentMatrix, m);
    if (p.children.length === 0) continue;
    m.getTranslationToRef(rotOrigin);
    rotFrom.set(0, 0, 0);
    rotTo.set(0, 0, 0);
    for (let j = 0; j < p.children.length; j++) {
      const child = particles[p.children[j]!]!;
      if (child.node) {
        readNodeTrs(child.node, childTrs);
        composeTrs(childTrs, childLocal).multiplyToRef(m, childWorld);
        childWorld.getTranslationToRef(rotAt);
      } else {
        Vector3.TransformCoordinatesToRef(child.tipLocal, m, rotAt);
      }
      rotAt.subtractToRef(rotOrigin, rotPosed);
      child.pos.subtractToRef(rotOrigin, rotWanted);
      if (rotPosed.lengthSquared() < EPSILON || rotWanted.lengthSquared() < EPSILON) continue;
      rotFrom.addInPlace(rotPosed.normalize());
      rotTo.addInPlace(rotWanted.normalize());
    }
    if (rotFrom.lengthSquared() < EPSILON || rotTo.lengthSquared() < EPSILON) continue;
    Quaternion.FromUnitVectorsToRef(rotFrom.normalize(), rotTo.normalize(), turn);
    turnAbout(m, turn, rotOrigin, m);
    parentMatrix.invertToRef(inverse);
    m.multiplyToRef(inverse, local);
    storeRotation(local, trs, solved);
    write(p.node, trs, solved);
  }
}

/** The simulated positions of a rig's chain under `rootBone`, in actor space; for tests and the Preview. */
export function springChainPositions(rig: object, rootBone: string): Vector3[] {
  return chainsByRig.get(rig)?.get(rootBone)?.particles.map((p) => p.pos.clone()) ?? [];
}

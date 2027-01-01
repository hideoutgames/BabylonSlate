import {
  AFFINE_SHEAR_TOLERANCE, composeAffineTransform, createAffineTransform, invertAffineTransform, multiplyAffineTransforms,
  type AffineTransform, type Transform,
} from "@haptic/core";
import { writeObservedPosition, writeObservedRotation, writeObservedScale, type Actor, type World } from "@haptic/object-model";
import { actorParentGuid, composeTransformChain, copyTransform } from "./actor-world-transform";
import type { PhysicsInterpolation } from "./physics-interpolation";

type ShownPoses = Pick<PhysicsInterpolation, "copyTruePose">;

/** An actor attached to a slanted one, its local transform then, its exact matrix in the world, and what is attached to it. */
interface Attached { child: Actor; local: Transform; world: AffineTransform; attached: Attached[] }
/** A child of the destroyed actor: where it stood in the world, as the location, rotation and scale it keeps. */
interface Held { child: Actor; local: Transform; pose: Transform; attached: Attached[] }

/** The actor's own transform and those above it, each as physics has it where the actor has a body. */
function chainOf(world: World, actor: Actor, shown: ShownPoses): Transform[] {
  const chain: Transform[] = [], visited = new Set<Actor>(), own = copyTransform(actor.transform);
  const body = shown.copyTruePose(actor, own) || actor.components.some(({ classId }) => classId === "RigidBodyComponent");
  for (let current: Actor | undefined = actor; current && !visited.has(current);) {
    visited.add(current);
    const pose = current === actor ? own : copyTransform(current.transform);
    if (body && current !== actor) shown.copyTruePose(current, pose);
    chain.push(pose);
    const above = actorParentGuid(current);
    current = above === null ? undefined : world.findActor(above);
  }
  return chain;
}

/** `local` under `parent`, exactly. */
const under = (local: Transform, parent: AffineTransform) =>
  multiplyAffineTransforms(composeAffineTransform(local, createAffineTransform()), parent, createAffineTransform());

const matrixOf = (chain: readonly Transform[]) =>
  chain.slice(0, -1).reduceRight((parent, local) => under(local, parent), composeAffineTransform(chain[chain.length - 1]!, createAffineTransform()));

/** Whether both turn and scale alike. A place is never lost: every location can be said. */
function sameBasis(a: AffineTransform, b: AffineTransform): boolean {
  for (let row = 0; row < 9; row += 3) {
    const length = Math.hypot(a[row]!, a[row + 1]!, a[row + 2]!);
    for (let index = row; index < row + 3; index++) if (Math.abs(a[index]! - b[index]!) > AFFINE_SHEAR_TOLERANCE * length) return false;
  }
  return true;
}

function holdAttached(world: World, parent: Actor, shown: ShownPoses, visited: Set<Actor>): Attached[] {
  const attached: Attached[] = [];
  for (const child of world.getChildren(parent.guid) ?? []) {
    if (visited.has(child)) continue;
    visited.add(child);
    attached.push({ child, local: copyTransform(child.transform), world: matrixOf(chainOf(world, child, shown)), attached: holdAttached(world, child, shown, visited) });
  }
  return attached;
}

/**
 * Where `child` stands. An uneven scale above it can slant it once it is turned, which a location, rotation and scale
 * cannot say: then what is attached to it is held too, and put back once the slant is gone. All else keeps its own
 * transform under it, which stays exact.
 */
function hold(world: World, child: Actor, shown: ShownPoses): Held {
  const chain = chainOf(world, child, shown), pose = copyTransform(composeTransformChain(chain));
  const slanted = !sameBasis(matrixOf(chain), composeAffineTransform(pose, createAffineTransform()));
  return { child, local: copyTransform(child.transform), pose, attached: slanted ? holdAttached(world, child, shown, new Set([child])) : [] };
}

/** Writes `pose` into the actor but for the parts a script wrote since; whether it wrote them all. */
function place({ transform }: Actor, local: Transform, pose: Transform): boolean {
  const { position, rotation, scale } = transform;
  const moved = position.x !== local.position.x || position.y !== local.position.y || position.z !== local.position.z;
  const turned = rotation.x !== local.rotation.x || rotation.y !== local.rotation.y || rotation.z !== local.rotation.z || rotation.w !== local.rotation.w;
  const scaled = scale.x !== local.scale.x || scale.y !== local.scale.y || scale.z !== local.scale.z;
  if (!moved) writeObservedPosition(transform, pose.position.x, pose.position.y, pose.position.z);
  if (!turned) writeObservedRotation(transform, pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w);
  if (!scaled) writeObservedScale(transform, pose.scale.x, pose.scale.y, pose.scale.z);
  return !moved && !turned && !scaled;
}

/**
 * Puts what was attached to a slanted actor back at its location, under the matrix that actor has now. Its rotation and
 * scale stay as they are: the slant they lost is not theirs, though others could come nearer to how it stood in the
 * world. So on for what is attached to it, unless a script moved it meanwhile, which takes that along.
 */
function settle(world: World, parent: Actor, matrix: AffineTransform, attached: readonly Attached[]): void {
  const inverse = createAffineTransform();
  if (attached.length === 0 || !invertAffineTransform(matrix, inverse)) return;
  for (const { child, local, world: stood, attached: below } of attached) {
    if (!stillAttached(world, child, parent)) continue;
    const [x, y, z] = multiplyAffineTransforms(stood, inverse, createAffineTransform()).subarray(9);
    const pose = { ...local, position: { x: x!, y: y!, z: z! } };
    if (!place(child, local, pose)) continue;
    const now = under(pose, matrix);
    if (!sameBasis(stood, now)) settle(world, child, now, below);
  }
}

const stillAttached = (world: World, child: Actor, parent: Actor) => !child.destroyed && child.world === world && actorParentGuid(child) === parent.guid;

/**
 * Called as `parent` leaves the world, before its Event Destroyed: where its children stand in the world. The function
 * it returns, run once the parent is destroyed, leaves each there without a parent, as Unreal Engine does; what a script
 * moved, attached elsewhere or destroyed meanwhile stays as the script left it. Not in a Scene Layer, where the parent
 * lays its children out, and not for a spawned particle effect, which `leavesItself` (`RuntimeParticleEffects`).
 *
 * A child that goes in the same tick, or with its whole Scene, is let go too: its own Event Destroyed comes after its
 * parent's and reads the place it had.
 *
 * A child with a body is let go at the body's true place, not at the blend shown of it or its parent: the body goes on
 * from where it is.
 */
export function releaseChildren(world: World, parent: Actor, shown: ShownPoses, leavesItself: (child: Actor) => boolean): (() => void) | undefined {
  const held: Held[] = [];
  for (const child of world.getChildren(parent.guid) ?? []) if (!child.sceneLayerId && !leavesItself(child)) held.push(hold(world, child, shown));
  if (held.length === 0) return undefined;
  return () => {
    for (const entry of held) {
      if (!stillAttached(world, entry.child, parent)) continue;
      entry.child.setVariable("parentId", null);
      if (place(entry.child, entry.local, entry.pose)) settle(world, entry.child, composeAffineTransform(entry.pose, createAffineTransform()), entry.attached);
    }
  };
}

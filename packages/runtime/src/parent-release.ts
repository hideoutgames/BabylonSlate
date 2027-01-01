import type { Transform } from "@haptic/core";
import { writeObservedPosition, writeObservedRotation, writeObservedScale, type Actor, type World } from "@haptic/object-model";
import { actorLocalPoseForWorld, actorParentGuid, composeTransformChain, copyTransform } from "./actor-world-transform";
import type { PhysicsInterpolation } from "./physics-interpolation";

type ShownPoses = Pick<PhysicsInterpolation, "copyTruePose">;

/** An attached actor, its local transform then, where it stood in the world, and what is held under it (`hold`). */
interface Held { child: Actor; local: Transform; pose: Transform; attached: Held[] }

const isEven = ({ x, y, z }: Transform["scale"]) => x === y && y === z;

/**
 * Where `child` stands. Above it an uneven scale can slant it, and with it all that is attached to it, which a location,
 * rotation and scale of its own cannot say: what is attached is held too then, to be put where it stood.
 */
function hold(world: World, child: Actor, shown: ShownPoses): Held {
  const chain: Transform[] = [], visited = new Set<Actor>(), own = copyTransform(child.transform);
  const body = shown.copyTruePose(child, own) || child.components.some(({ classId }) => classId === "RigidBodyComponent");
  for (let current: Actor | undefined = child; current && !visited.has(current);) {
    visited.add(current);
    const pose = current === child ? own : copyTransform(current.transform);
    if (body && current !== child) shown.copyTruePose(current, pose);
    chain.push(pose);
    const above = actorParentGuid(current);
    current = above === null ? undefined : world.findActor(above);
  }
  const attached: Held[] = [];
  if (chain.some(({ scale }, index) => index > 0 && !isEven(scale))) {
    for (const actor of world.getChildren(child.guid) ?? []) if (!visited.has(actor)) attached.push(hold(world, actor, shown));
  }
  return { child, local: copyTransform(child.transform), pose: copyTransform(composeTransformChain(chain)), attached };
}

/** Puts `held` where it stood, under the parent it has now or none; a part that a script wrote since stays. */
function settle(world: World, { child, local, pose, attached }: Held): void {
  const place = actorLocalPoseForWorld(child, pose, (guid) => world.findActor(guid));
  if (!place) return;
  const { position, rotation, scale } = child.transform;
  const moved = position.x !== local.position.x || position.y !== local.position.y || position.z !== local.position.z;
  const turned = rotation.x !== local.rotation.x || rotation.y !== local.rotation.y || rotation.z !== local.rotation.z || rotation.w !== local.rotation.w;
  const scaled = scale.x !== local.scale.x || scale.y !== local.scale.y || scale.z !== local.scale.z;
  if (!moved) writeObservedPosition(child.transform, place.position.x, place.position.y, place.position.z);
  if (!turned) writeObservedRotation(child.transform, place.rotation.x, place.rotation.y, place.rotation.z, place.rotation.w);
  if (!scaled) writeObservedScale(child.transform, place.scale.x, place.scale.y, place.scale.z);
  // What a script moved takes along what is attached to it.
  if (moved || turned || scaled) return;
  for (const under of attached) if (stillAttached(world, under.child, child)) settle(world, under);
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
      settle(world, entry);
    }
  };
}

import type { Transform } from "@haptic/core";
import { writeObservedPosition, writeObservedRotation, writeObservedScale, type Actor, type World } from "@haptic/object-model";
import { actorParentGuid, composeTransformChain, copyTransform } from "./actor-world-transform";
import type { PhysicsInterpolation } from "./physics-interpolation";

/** Whether the actor, or one attached to it, is still there once the destroys queued so far have run. */
function outlives(world: World, actor: Actor, visited = new Set<Actor>()): boolean {
  if (!actor.destroyQueued) return true;
  if (visited.has(actor)) return false;
  visited.add(actor);
  for (const child of world.getChildren(actor.guid) ?? []) if (outlives(world, child, visited)) return true;
  return false;
}

/**
 * Called as `parent` leaves the world, before its Event Destroyed: where its children stand in the world. The function
 * it returns, run once the parent is destroyed, leaves each there without a parent, as Unreal Engine does; what a script
 * moved, attached elsewhere or destroyed meanwhile stays as the script left it. Not in a Scene Layer, where the parent
 * lays its children out, and not for a spawned particle effect, which `leavesItself` (`RuntimeParticleEffects`). A Scene that ends with all its actors works nothing out.
 *
 * A child with a body is let go at the body's true place, not at the blend shown of it or its parent: the body goes on
 * from where it is.
 */
export function releaseChildren(world: World, parent: Actor, shown: Pick<PhysicsInterpolation, "copyTruePose">, leavesItself: (child: Actor) => boolean): (() => void) | undefined {
  const held: { child: Actor; local: Transform; pose: Transform }[] = [];
  for (const child of world.getChildren(parent.guid) ?? []) {
    if (child.sceneLayerId || leavesItself(child) || !outlives(world, child)) continue;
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
    held.push({ child, local: copyTransform(child.transform), pose: copyTransform(composeTransformChain(chain)) });
  }
  if (held.length === 0) return undefined;
  return () => {
    for (const { child, local, pose } of held) {
      if (child.destroyed || child.world !== world || actorParentGuid(child) !== parent.guid) continue;
      const { position, rotation, scale } = child.transform;
      const moved = position.x !== local.position.x || position.y !== local.position.y || position.z !== local.position.z;
      const turned = rotation.x !== local.rotation.x || rotation.y !== local.rotation.y || rotation.z !== local.rotation.z || rotation.w !== local.rotation.w;
      const scaled = scale.x !== local.scale.x || scale.y !== local.scale.y || scale.z !== local.scale.z;
      child.setVariable("parentId", null);
      if (!moved) writeObservedPosition(child.transform, pose.position.x, pose.position.y, pose.position.z);
      if (!turned) writeObservedRotation(child.transform, pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w);
      if (!scaled) writeObservedScale(child.transform, pose.scale.x, pose.scale.y, pose.scale.z);
    }
  };
}

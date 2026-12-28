import {
  cloneTweenValue, identityTransform, normalizeQuat, rotatorToQuat,
  type Transform, type TweenTransformSpace,
} from "@haptic/core";
import { Actor, ActorComponent, writeObservedTransform } from "@haptic/object-model";
import {
  actorChainWorldTransform, actorParentGuid, composeParentChildTransform, copyTransform,
  inverseQuaternion, multiplyQuaternion, relativeTransform, rotateVector, scriptPose, type LocalPose,
} from "./actor-world-transform";
import { componentChildFrame } from "./spring-arm-socket";

export type TweenTransformTarget = Actor | ActorComponent;
export type TweenTransformChannel = "position" | "rotation" | "scale" | "transform";

type ActorLookup = (guid: string) => Actor | undefined;

function liveSpatialOwner(target: TweenTransformTarget, findActor: ActorLookup): Actor | null {
  const owner = target instanceof Actor ? target : target.owner;
  if (!owner || owner.destroyed || target.destroyed) return null;
  // An actor running its destruction hooks has left the World's index, and still reads as it was.
  if (!owner.destroying && findActor(owner.guid) !== owner) return null;
  if (target instanceof Actor) return target;
  if (!owner.components.includes(target) || target.classId === "MovementComponent") return null;
  return owner;
}

function componentParents(target: ActorComponent): ActorComponent[] | null {
  const owner = target.owner;
  if (!owner) return null;
  const chain: ActorComponent[] = [];
  const visited = new Set([target.guid]);
  let parentId = target.parentId;
  while (parentId) {
    const parent = owner.components.find(component => component.guid === parentId || component.sourceId === parentId);
    if (!parent) break;
    if (parent.destroyed || visited.has(parent.guid)) return null;
    visited.add(parent.guid);
    chain.push(parent);
    parentId = parent.parentId;
  }
  return chain;
}

/** Live attachment depth for ancestor-before-descendant World tween writes. */
export function tweenWorldTransformDepth(target: TweenTransformTarget, findActor: ActorLookup): number | null {
  const owner = liveSpatialOwner(target, findActor);
  if (!owner) return null;
  let depth = actorChainDepth(owner, findActor);
  if (depth === null) return null;
  if (target instanceof ActorComponent) {
    const parents = componentParents(target);
    if (!parents) return null;
    depth += parents.length + 1;
  }
  return depth;
}

/** Ancestors above `actor` through `findActor`, or null on a destroyed link or a parent cycle. */
function actorChainDepth(actor: Actor, findActor: ActorLookup): number | null {
  let depth = 0;
  const visited = new Set<string>();
  for (let current = actor; ;) {
    if (current.destroyed || visited.has(current.guid)) return null;
    visited.add(current.guid);
    const parentId = actorParentGuid(current);
    const parent = parentId ? findActor(parentId) : undefined;
    if (!parent) return depth;
    depth++;
    current = parent;
  }
}

function parentFrame(target: TweenTransformTarget, findActor: ActorLookup, pose?: LocalPose): Transform | null {
  if (target instanceof Actor) {
    // Validate the entire chain, including cycles that return to the target,
    // without composing it: only the parent's pose is needed.
    if (actorChainDepth(target, findActor) === null) return null;
    const parentId = actorParentGuid(target);
    const parent = parentId ? findActor(parentId) : undefined;
    return parent ? actorChainWorldTransform(parent, findActor, pose) : identityTransform();
  }
  let frame = actorChainWorldTransform(target.owner!, findActor, pose);
  const chain = componentParents(target);
  if (!frame || !chain) return null;
  for (let index = chain.length - 1; index >= 0; index--) frame = componentChildFrame(frame, chain[index]!);
  return frame;
}

/**
 * A live component's world transform, or null when its owner or attachment chain is not live. With `scriptPose`, in the
 * space scripts place actors in, which is where a script's own reads need it; what draws or simulates needs it as placed.
 */
export function componentWorldTransform(component: ActorComponent, findActor: ActorLookup, pose?: LocalPose): Transform | null {
  if (!liveSpatialOwner(component, findActor)) return null;
  const parent = parentFrame(component, findActor, pose);
  return parent ? composeParentChildTransform(parent, component.transform) : null;
}

/**
 * Apply one authored tween sample. World values are converted through the live
 * parent pose (as scripts place it, `scriptPose`) on every call. The caller owns physics and component publication.
 * Returns false without writing when the target or inverse pose is invalid.
 */
export function applyTweenTransform(
  target: TweenTransformTarget,
  channel: TweenTransformChannel,
  value: unknown,
  space: TweenTransformSpace,
  findActor: ActorLookup,
): boolean {
  if (!liveSpatialOwner(target, findActor)) return false;
  // A top-level Scene Layer actor tweens in design space, as Set Actor Location writes it.
  if (target instanceof Actor) target.restoreLayoutDesign();
  let sample: Partial<Transform>;
  if (channel === "transform") {
    const transform = cloneTweenValue("transform", value);
    if (!transform) return false;
    sample = transform;
  } else if (channel === "rotation") {
    const rotation = cloneTweenValue("rotator", value);
    if (!rotation) return false;
    sample = { rotation: rotatorToQuat(rotation) };
  } else {
    const vector = cloneTweenValue("vec3", value);
    if (!vector) return false;
    sample = { [channel]: vector };
  }
  const next = copyTransform(target.transform);
  if (space === "world") {
    const rawParent = parentFrame(target, findActor, scriptPose);
    const parent = rawParent && cloneTweenValue("transform", rawParent);
    if (!parent) return false;
    // Inverting position or scale through a collapsed parent has no unique result.
    if ((sample.position || sample.scale) && [parent.scale.x, parent.scale.y, parent.scale.z].some(axis => axis === 0)) return false;
    const { x: sx, y: sy, z: sz } = parent.scale;
    if ((sx === sy && sy === sz) || sx === 0 || sy === 0 || sz === 0) {
      const inverseRotation = inverseQuaternion(parent.rotation);
      if (sample.position) {
        const relative = rotateVector(inverseRotation, {
          x: sample.position.x - parent.position.x,
          y: sample.position.y - parent.position.y,
          z: sample.position.z - parent.position.z,
        });
        next.position = { x: relative.x / sx, y: relative.y / sy, z: relative.z / sz };
      }
      if (sample.rotation) next.rotation = normalizeQuat(multiplyQuaternion(inverseRotation, sample.rotation));
      if (sample.scale) next.scale = { x: sample.scale.x / sx, y: sample.scale.y / sy, z: sample.scale.z / sz };
    } else {
      // Nonuniform or mirrored parents invert through the authored matrices;
      // untouched channels keep their current world values.
      const current = composeParentChildTransform(parent, target.transform);
      const local = relativeTransform(parent, {
        position: sample.position ?? current.position,
        rotation: sample.rotation ?? current.rotation,
        scale: sample.scale ?? current.scale,
      }, target.transform);
      if (!local) return false;
      if (sample.position) next.position = local.position;
      if (sample.rotation) next.rotation = normalizeQuat(local.rotation);
      if (sample.scale) next.scale = local.scale;
    }
  } else {
    if (sample.position) next.position = sample.position;
    if (sample.rotation) next.rotation = sample.rotation;
    if (sample.scale) next.scale = sample.scale;
  }
  if (!cloneTweenValue("transform", next)) return false;
  // In place, with one notification for the whole sample; readers keep the transform and its channels.
  writeObservedTransform(target.transform, next);
  return true;
}

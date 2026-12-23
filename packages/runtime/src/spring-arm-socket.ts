import { SPRING_ARM_COMPONENT_CLASS_ID, identityTransform, springArmChildOffset, type Transform } from "@haptic/core";
import type { ActorComponent } from "@haptic/object-model";
import { composeParentChildTransform } from "./actor-world-transform";

/** Socket lengths the Camera Probe shortened this tick, by spring arm component. */
const probedLengths = new WeakMap<ActorComponent, number>();

/** The Camera Probe's current length for `arm`, or null when its probe is off. */
export function setProbedSpringArmLength(arm: ActorComponent, length: number | null): void {
  if (length === null) probedLengths.delete(arm);
  else probedLengths.set(arm, length);
}

/**
 * Where a component's children attach relative to it: a spring arm's socket
 * (shortened by its Camera Probe while one is on), or null for any other
 * component. Worker-side poses (script world transforms, capture lenses,
 * cable ends) use it so they agree with what Play draws.
 */
export function springArmSocketOffset(parent: ActorComponent): [number, number, number] | null {
  if (parent.classId !== SPRING_ARM_COMPONENT_CLASS_ID) return null;
  const probed = probedLengths.get(parent);
  if (probed !== undefined) return [0, 0, -probed];
  return springArmChildOffset({ classId: parent.classId, properties: { armLength: parent.getVariable("armLength") } });
}

/** The world frame `parent`'s children attach to: its own pose under `world`, moved to its socket when it is a spring arm. */
export function componentChildFrame(world: Transform, parent: ActorComponent): Transform {
  const frame = composeParentChildTransform(world, parent.transform);
  const socket = springArmSocketOffset(parent);
  return socket
    ? composeParentChildTransform(frame, { ...identityTransform(), position: { x: socket[0], y: socket[1], z: socket[2] } })
    : frame;
}

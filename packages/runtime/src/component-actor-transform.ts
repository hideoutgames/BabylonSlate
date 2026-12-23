import { identityTransform, springArmChildOffset, type Transform } from "@haptic/core";
import type { ActorComponent } from "@haptic/object-model";
import { composeTransformChain } from "./actor-world-transform";

/** `component` and its live parent components, itself first; a destroyed or missing parent, or a cycle, ends the chain. */
export function componentChain(component: ActorComponent): ActorComponent[] {
  const chain: ActorComponent[] = [];
  let current: ActorComponent | undefined = component;
  while (current && chain.length < 128 && !chain.includes(current)) {
    chain.push(current);
    const parentId: string | null = current.parentId;
    current = parentId ? component.owner?.components.find((entry) => !entry.destroyed && (entry.guid === parentId || entry.sourceId === parentId)) : undefined;
  }
  return chain;
}

/**
 * A component's transform relative to its actor, as it is drawn: its parent components compose in, and a Spring Arm
 * parent adds its socket at the authored Arm Length, since the length its Camera Probe finds changes every frame. A
 * component without a parent answers its own live transform, so treat every answer as read only. A chain that shears
 * answers the nearest pose (`composeParentChildTransform`).
 */
export function componentActorTransform(component: ActorComponent): Transform {
  if (!component.parentId) return component.transform;
  const chain = componentChain(component);
  const transforms: Transform[] = [component.transform];
  for (let index = 1; index < chain.length; index++) {
    const parent = chain[index]!;
    const socket = springArmChildOffset({ classId: parent.classId, properties: { armLength: parent.getVariable("armLength") } });
    if (socket) transforms.push({ ...identityTransform(), position: { x: socket[0], y: socket[1], z: socket[2] } });
    transforms.push(parent.transform);
  }
  return composeTransformChain(transforms);
}

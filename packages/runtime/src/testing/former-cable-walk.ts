import type { Transform } from "@haptic/core";
import type { Actor, ActorComponent, World } from "@haptic/object-model";
import { springArmSocketOffset } from "../spring-arm-socket";

type Point = [number, number, number];

/** The Cable's own walk before it shared `transformPointInPlace`: each step written into the tuple it was given. */
export function formerWorldPoint(world: World, actor: Actor, component: ActorComponent | null, point: readonly number[], out: Point, local: Point): boolean {
  out[0] = point[0]!; out[1] = point[1]!; out[2] = point[2]!;
  let current = component;
  let depth = 0;
  while (current) {
    if (++depth > 128) return false;
    formerTransformPoint(current.transform, out);
    const parentId = current.parentId;
    current = parentId ? formerFindComponent(actor, parentId) : null;
    const socket = current ? springArmSocketOffset(current) : null;
    if (socket) out[2] += socket[2];
  }
  local[0] = out[0]; local[1] = out[1]; local[2] = out[2];
  let owner: Actor | undefined = actor;
  while (owner) {
    if (++depth > 256 || owner.destroyed) return false;
    formerTransformPoint(owner.transform, out);
    const parentId = owner.getVariable("parentId");
    owner = typeof parentId === "string" ? world.findActor(parentId) : undefined;
  }
  return Number.isFinite(out[0]) && Number.isFinite(out[1]) && Number.isFinite(out[2]);
}
function formerFindComponent(actor: Actor, id: string): ActorComponent | null {
  for (const component of actor.components) {
    if (!component.destroyed && (component.guid === id || component.sourceId === id)) return component;
  }
  return null;
}
function formerTransformPoint(transform: Transform, point: Point): void {
  const x = point[0] * transform.scale.x, y = point[1] * transform.scale.y, z = point[2] * transform.scale.z;
  const q = transform.rotation;
  const ix = q.w * x + q.y * z - q.z * y;
  const iy = q.w * y + q.z * x - q.x * z;
  const iz = q.w * z + q.x * y - q.y * x;
  const iw = -q.x * x - q.y * y - q.z * z;
  point[0] = transform.position.x + ix * q.w - iw * q.x - iy * q.z + iz * q.y;
  point[1] = transform.position.y + iy * q.w - iw * q.y - iz * q.x + ix * q.z;
  point[2] = transform.position.z + iz * q.w - iw * q.z - ix * q.y + iy * q.x;
}

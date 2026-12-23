import type { MovementProperties } from "@haptic/core";
import { colliderHasVolume, scaleColliderShape } from "./collider-bake";
import type { AuthoredColliderShape, Vec3 } from "./types";

/** Movement's upright capsule: its size in world units and its centre in the body's frame. */
export interface MovementCapsule {
  radius: number;
  /** Total height, both rounded ends included. */
  height: number;
  center: Vec3;
}

/**
 * The capsule Movement moves. With no `collider` it is Movement's own Radius and Height, centred on the actor and
 * untouched by the actor's scale. With the capsule Collider that Movement names it is that Collider's capsule as the
 * body would hold it: sized by the Collider's and the actor's scale and centred on the Collider's position. It always
 * stands upright, so the Collider's rotation is not read. A Collider that is no capsule, or one scaled flat, gives
 * Movement's own.
 */
export function movementCapsule(
  props: Pick<MovementProperties, "radius" | "height">,
  collider: { shape: AuthoredColliderShape; position: Vec3; scale: Vec3 } | null | undefined,
  actorScale: Vec3,
): MovementCapsule {
  if (collider && (collider.shape.kind === "capsule" || collider.shape.kind === "capsule2d")) {
    const scale = { x: collider.scale.x * actorScale.x, y: collider.scale.y * actorScale.y, z: collider.scale.z * actorScale.z };
    const shape = scaleColliderShape(collider.shape, scale) as { radius: number; halfHeight: number };
    if (colliderHasVolume(collider.shape.kind, scale) && shape.radius > 0 && Number.isFinite(shape.radius + shape.halfHeight)) {
      return {
        radius: shape.radius,
        height: 2 * (shape.radius + Math.max(0, shape.halfHeight)),
        center: {
          x: collider.position.x * actorScale.x,
          y: collider.position.y * actorScale.y,
          z: collider.shape.kind === "capsule2d" ? 0 : collider.position.z * actorScale.z,
        },
      };
    }
  }
  return { radius: props.radius, height: props.height, center: { x: 0, y: 0, z: 0 } };
}

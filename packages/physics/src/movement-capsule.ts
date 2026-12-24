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

/** A Collider as Movement reads it: its shape, and where and how large its actor has it. */
type PlacedCollider = { shape: AuthoredColliderShape; position: Vec3; scale: Vec3 };

/**
 * The capsule of a Collider as the body would hold it: sized by the Collider's and the actor's scale and centred on
 * the Collider's position. It always stands upright, so the Collider's rotation is not read. Null for a Collider that
 * is no capsule, or one scaled flat.
 */
export function colliderCapsule({ shape: authored, position, scale: own }: PlacedCollider, actorScale: Vec3): MovementCapsule | null {
  if (authored.kind !== "capsule" && authored.kind !== "capsule2d") return null;
  const scale = { x: own.x * actorScale.x, y: own.y * actorScale.y, z: own.z * actorScale.z };
  const shape = scaleColliderShape(authored, scale) as { radius: number; halfHeight: number };
  if (!colliderHasVolume(authored.kind, scale) || !(shape.radius > 0) || !Number.isFinite(shape.radius + shape.halfHeight)) return null;
  return {
    radius: shape.radius,
    height: 2 * (shape.radius + Math.max(0, shape.halfHeight)),
    center: { x: position.x * actorScale.x, y: position.y * actorScale.y, z: authored.kind === "capsule2d" ? 0 : position.z * actorScale.z },
  };
}

/**
 * The capsule Movement moves: that of the capsule Collider it names (`colliderCapsule`), else its own Radius and
 * Height, centred on the actor and untouched by the actor's scale.
 */
export function movementCapsule(
  props: Pick<MovementProperties, "radius" | "height">,
  collider: PlacedCollider | null | undefined,
  actorScale: Vec3,
): MovementCapsule {
  return (collider && colliderCapsule(collider, actorScale)) ?? { radius: props.radius, height: props.height, center: { x: 0, y: 0, z: 0 } };
}

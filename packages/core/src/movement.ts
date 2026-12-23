/** Authoring settings shared by the editor, runtime and exported player. */
export interface MovementProperties {
  enabled: boolean;
  inputSpace: "world" | "actor";
  /** Additional input heading around world +Y, in degrees. */
  inputYaw: number;
  inputScale: number;
  deadZone: number;
  maxSpeed: number;
  acceleration: number;
  braking: number;
  airControl: number;
  gravityScale: number;
  jumpSpeed: number;
  maxFallSpeed: number;
  radius: number;
  height: number;
  /**
   * The capsule Collider of the same actor (its component id, or the id of the Class component it comes from) that
   * gives Movement's capsule its size and position; null uses `radius` and `height`, centred on the actor.
   */
  colliderComponentId: string | null;
  maxSlopeAngle: number;
  groundSnapDistance: number;
  coyoteTime: number;
  jumpBufferTime: number;
}

import { UNITS_PER_METRE } from "./world-units";

export const DEFAULT_MOVEMENT_PROPERTIES: Readonly<MovementProperties> = {
  enabled: true,
  inputSpace: "world",
  inputYaw: 0,
  inputScale: 1,
  deadZone: 0.1,
  maxSpeed: 5 * UNITS_PER_METRE,
  acceleration: 30 * UNITS_PER_METRE,
  braking: 40 * UNITS_PER_METRE,
  airControl: 0.35,
  gravityScale: 1,
  jumpSpeed: 6 * UNITS_PER_METRE,
  maxFallSpeed: 40 * UNITS_PER_METRE,
  radius: 0.4 * UNITS_PER_METRE,
  height: 1.8 * UNITS_PER_METRE,
  colliderComponentId: null,
  maxSlopeAngle: 50,
  groundSnapDistance: 0.1 * UNITS_PER_METRE,
  coyoteTime: 0.1,
  jumpBufferTime: 0.1,
};

/** Bound authored magnitudes before squared dimensions and velocity calculations. */
const MAX_MOVEMENT_MAGNITUDE = 1_000_000 * UNITS_PER_METRE;

function finiteNumber(value: unknown, fallback: number, min = 0, max = MAX_MOVEMENT_MAGNITUDE): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

/** Normalize saved values and script edits before they reach the movement solver. */
export function parseMovementProperties(value?: unknown): MovementProperties {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const defaults = DEFAULT_MOVEMENT_PROPERTIES;
  const radius = finiteNumber(source.radius, defaults.radius, 0.001 * UNITS_PER_METRE, MAX_MOVEMENT_MAGNITUDE / 2);
  return {
    enabled: source.enabled !== false,
    inputSpace: typeof source.inputSpace === "string" && source.inputSpace.trim().toLowerCase() === "actor" ? "actor" : "world",
    inputYaw: finiteNumber(source.inputYaw, defaults.inputYaw, -MAX_MOVEMENT_MAGNITUDE),
    inputScale: finiteNumber(source.inputScale, defaults.inputScale),
    deadZone: finiteNumber(source.deadZone, defaults.deadZone, 0, 0.999),
    maxSpeed: finiteNumber(source.maxSpeed, defaults.maxSpeed),
    acceleration: finiteNumber(source.acceleration, defaults.acceleration),
    braking: finiteNumber(source.braking, defaults.braking),
    airControl: finiteNumber(source.airControl, defaults.airControl, 0, 1),
    gravityScale: finiteNumber(source.gravityScale, defaults.gravityScale),
    jumpSpeed: finiteNumber(source.jumpSpeed, defaults.jumpSpeed),
    maxFallSpeed: finiteNumber(source.maxFallSpeed, defaults.maxFallSpeed),
    radius,
    height: Math.max(radius * 2, finiteNumber(source.height, defaults.height)),
    colliderComponentId: typeof source.colliderComponentId === "string" && source.colliderComponentId ? source.colliderComponentId : null,
    maxSlopeAngle: finiteNumber(source.maxSlopeAngle, defaults.maxSlopeAngle, 0, 89.9),
    groundSnapDistance: finiteNumber(source.groundSnapDistance, defaults.groundSnapDistance),
    coyoteTime: finiteNumber(source.coyoteTime, defaults.coyoteTime),
    jumpBufferTime: finiteNumber(source.jumpBufferTime, defaults.jumpBufferTime),
  };
}

/** A component that can give Movement its capsule: a Collider whose shape is a capsule. */
function isCapsuleCollider(component: { classId: string; properties: Record<string, unknown> }): boolean {
  const kind = (component.properties.shape as { kind?: unknown } | null | undefined)?.kind;
  return component.classId === "ColliderComponent" && (kind === "capsule" || kind === "capsule2d");
}

/** The capsule Colliders among an actor's `components`: the ones Movement's Collider row offers. */
export function movementColliderCandidates<T extends { classId: string; properties: Record<string, unknown> }>(components: readonly T[]): T[] {
  return components.filter(isCapsuleCollider);
}

/**
 * The capsule Collider that `colliderComponentId` names among an actor's `components`, by its own id first and then by
 * the id of the Class component it comes from; undefined when it names none (deleted, or no longer a capsule).
 */
export function movementColliderComponent<T extends { id: string; sourceId?: string; classId: string; properties: Record<string, unknown> }>(
  components: readonly T[],
  colliderComponentId: string | null,
): T | undefined {
  if (!colliderComponentId) return undefined;
  const capsules = movementColliderCandidates(components);
  return capsules.find((component) => component.id === colliderComponentId)
    ?? capsules.find((component) => component.sourceId === colliderComponentId);
}

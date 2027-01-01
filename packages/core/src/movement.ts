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
  /** Leaving moving ground, by a jump or off its edge, keeps its velocity. */
  keepBaseVelocity: boolean;
  /** Ground that turns under the actor turns it too. */
  turnWithBase: boolean;
}

import { numberInRange, type ValueRange } from "./value-range";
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
  keepBaseVelocity: true,
  turnWithBase: true,
};

/** Bound authored magnitudes before squared dimensions and velocity calculations. */
const MAX_MOVEMENT_MAGNITUDE = 1_000_000 * UNITS_PER_METRE;

/** What a Movement's numbers are held to by the Inspector and by a write while the game runs; Height is also at least twice the Radius. */
export const MOVEMENT_RANGES = {
  inputYaw: { min: -MAX_MOVEMENT_MAGNITUDE, max: MAX_MOVEMENT_MAGNITUDE },
  inputScale: { min: 0, max: MAX_MOVEMENT_MAGNITUDE },
  deadZone: { min: 0, max: 0.999 },
  maxSpeed: { min: 0, max: MAX_MOVEMENT_MAGNITUDE },
  acceleration: { min: 0, max: MAX_MOVEMENT_MAGNITUDE },
  braking: { min: 0, max: MAX_MOVEMENT_MAGNITUDE },
  airControl: { min: 0, max: 1 },
  gravityScale: { min: 0, max: MAX_MOVEMENT_MAGNITUDE },
  jumpSpeed: { min: 0, max: MAX_MOVEMENT_MAGNITUDE },
  maxFallSpeed: { min: 0, max: MAX_MOVEMENT_MAGNITUDE },
  radius: { min: 0.001 * UNITS_PER_METRE, max: MAX_MOVEMENT_MAGNITUDE / 2 },
  height: { min: 0.002 * UNITS_PER_METRE, max: MAX_MOVEMENT_MAGNITUDE },
  maxSlopeAngle: { min: 0, max: 89.9 },
  groundSnapDistance: { min: 0, max: MAX_MOVEMENT_MAGNITUDE },
  coyoteTime: { min: 0, max: MAX_MOVEMENT_MAGNITUDE },
  jumpBufferTime: { min: 0, max: MAX_MOVEMENT_MAGNITUDE },
} as const satisfies Record<string, ValueRange>;

/** Normalize saved values and script edits before they reach the movement solver. */
export function parseMovementProperties(value?: unknown): MovementProperties {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const defaults = DEFAULT_MOVEMENT_PROPERTIES;
  const radius = numberInRange(source.radius, defaults.radius, MOVEMENT_RANGES.radius);
  return {
    enabled: source.enabled !== false,
    inputSpace: typeof source.inputSpace === "string" && source.inputSpace.trim().toLowerCase() === "actor" ? "actor" : "world",
    inputYaw: numberInRange(source.inputYaw, defaults.inputYaw, MOVEMENT_RANGES.inputYaw),
    inputScale: numberInRange(source.inputScale, defaults.inputScale, MOVEMENT_RANGES.inputScale),
    deadZone: numberInRange(source.deadZone, defaults.deadZone, MOVEMENT_RANGES.deadZone),
    maxSpeed: numberInRange(source.maxSpeed, defaults.maxSpeed, MOVEMENT_RANGES.maxSpeed),
    acceleration: numberInRange(source.acceleration, defaults.acceleration, MOVEMENT_RANGES.acceleration),
    braking: numberInRange(source.braking, defaults.braking, MOVEMENT_RANGES.braking),
    airControl: numberInRange(source.airControl, defaults.airControl, MOVEMENT_RANGES.airControl),
    gravityScale: numberInRange(source.gravityScale, defaults.gravityScale, MOVEMENT_RANGES.gravityScale),
    jumpSpeed: numberInRange(source.jumpSpeed, defaults.jumpSpeed, MOVEMENT_RANGES.jumpSpeed),
    maxFallSpeed: numberInRange(source.maxFallSpeed, defaults.maxFallSpeed, MOVEMENT_RANGES.maxFallSpeed),
    radius,
    height: Math.max(radius * 2, numberInRange(source.height, defaults.height, MOVEMENT_RANGES.height)),
    colliderComponentId: typeof source.colliderComponentId === "string" && source.colliderComponentId ? source.colliderComponentId : null,
    maxSlopeAngle: numberInRange(source.maxSlopeAngle, defaults.maxSlopeAngle, MOVEMENT_RANGES.maxSlopeAngle),
    groundSnapDistance: numberInRange(source.groundSnapDistance, defaults.groundSnapDistance, MOVEMENT_RANGES.groundSnapDistance),
    coyoteTime: numberInRange(source.coyoteTime, defaults.coyoteTime, MOVEMENT_RANGES.coyoteTime),
    jumpBufferTime: numberInRange(source.jumpBufferTime, defaults.jumpBufferTime, MOVEMENT_RANGES.jumpBufferTime),
    keepBaseVelocity: source.keepBaseVelocity !== false,
    turnWithBase: source.turnWithBase !== false,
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

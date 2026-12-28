import { AREA_RECT_LIGHT_CLASS_ID, AREA_RECT_LIGHT_RANGES } from "./area-rect-light";
import { MIRROR_CLASS_ID, MIRROR_RANGES } from "./mirror";
import { PORTAL_CLASS_ID, PORTAL_RANGES } from "./portal";
import { CAMERA_FIELD_OF_VIEW_RANGE } from "./project";
import { MOVEMENT_RANGES } from "./movement";
import { RAGDOLL_RANGES } from "./ragdoll";
import type { ValueRange } from "./value-range";

/** The numbers of the components another package simulates. Physics draws a Friction or Restitution above 1, any Gravity Scale and any damping from 0 up. */
export const RIGID_BODY_RANGES = {
  mass: { min: 0.001 },
  linearDamping: { min: 0 },
  angularDamping: { min: 0 },
} as const satisfies Record<string, ValueRange>;
export const COLLIDER_RANGES = {
  friction: { min: 0 },
  restitution: { min: 0 },
} as const satisfies Record<string, ValueRange>;
export const PHYSICS_CONSTRAINT_RANGES = {
  minAngle: { min: -180, max: 180 },
  maxAngle: { min: -180, max: 180 },
  distance: { min: 0 },
} as const satisfies Record<string, ValueRange>;

const COMPONENT_VALUE_RANGES: ReadonlyMap<string, Readonly<Record<string, ValueRange>>> = new Map<string, Readonly<Record<string, ValueRange>>>([
  ["CameraComponent", { fieldOfView: CAMERA_FIELD_OF_VIEW_RANGE }],
  [PORTAL_CLASS_ID, PORTAL_RANGES],
  [MIRROR_CLASS_ID, MIRROR_RANGES],
  [AREA_RECT_LIGHT_CLASS_ID, AREA_RECT_LIGHT_RANGES],
  ["RigidBodyComponent", RIGID_BODY_RANGES],
  ["ColliderComponent", COLLIDER_RANGES],
  ["PhysicsConstraintComponent", PHYSICS_CONSTRAINT_RANGES],
  ["RagdollComponent", RAGDOLL_RANGES],
  ["MovementComponent", MOVEMENT_RANGES],
]);

/** The range a write to a component's property is held to while the game runs, if it has one. */
export function componentValueRange(classId: string, propertyKey: string): ValueRange | undefined {
  const ranges = COMPONENT_VALUE_RANGES.get(classId);
  return ranges && Object.hasOwn(ranges, propertyKey) ? ranges[propertyKey] : undefined;
}

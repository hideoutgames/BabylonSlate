import { multiplyQuatsRaw, type Transform } from "@haptic/core";
import { quatToPlanarAngle, rotateQuatVec, type BodyVelocity, type PhysicsTransform, type Vec3 } from "@haptic/physics";

/**
 * The body a Movement actor stands on, as of its last step: where that had it, so that the next step knows how far it
 * has gone since. Held only while the actor is grounded.
 */
export type MovementBase = {
  bodyId: string;
  /** The actor whose body it is. */
  actorId: string;
  /** What physics last placed a static body by (a new one each time a script moves it); null for any other body. */
  placed: readonly unknown[] | null;
  pose: PhysicsTransform;
  /** Where the step before had it, if the actor stood on it then. */
  before: PhysicsTransform | null;
  /** For an actor under a parent: where its last step put it, in the parent and in the world. A parent that moves takes it along by itself. */
  put: { local: Vec3; world: PhysicsTransform } | null;
};

/** How a base carries an actor in one step: what stands at its feet goes by `way`, and turns by `yaw` radians about the vertical. */
export type BaseMotion = {
  way: Vec3;
  yaw: number;
  /** For a body that physics moves: how far the step is about to take it, where `way` only makes up for what it did not foresee. */
  ahead: Vec3 | null;
};

/** Turns below this (a hundredth of a degree a second at 60 steps) are rounding. */
const LEAST_TURN = 3e-6;

/** How a body that went from `from` to `to` carries the point `at`; null for one that stayed. */
export function baseMotion(from: PhysicsTransform, to: PhysicsTransform, at: Vec3, flat: boolean): BaseMotion | null {
  const { position: p, rotation: r } = from, { position: q, rotation: t } = to;
  if (p.x === q.x && p.y === q.y && p.z === q.z && r.x === t.x && r.y === t.y && r.z === t.z && r.w === t.w) return null;
  const arm = { x: at.x - p.x, y: at.y - p.y, z: flat ? 0 : at.z - p.z };
  if (flat) {
    const turn = quatToPlanarAngle(t) - quatToPlanarAngle(r), c = Math.cos(turn), s = Math.sin(turn);
    return { way: { x: q.x - p.x + c * arm.x - s * arm.y - arm.x, y: q.y - p.y + s * arm.x + c * arm.y - arm.y, z: 0 }, yaw: 0, ahead: null };
  }
  const turn = multiplyQuatsRaw(t, { x: -r.x, y: -r.y, z: -r.z, w: r.w });
  const turned = rotateQuatVec(turn, arm);
  const yaw = 2 * Math.atan2(turn.y, turn.w);
  const short = yaw > Math.PI ? yaw - 2 * Math.PI : yaw < -Math.PI ? yaw + 2 * Math.PI : yaw;
  return {
    way: { x: q.x - p.x + turned.x - arm.x, y: q.y - p.y + turned.y - arm.y, z: q.z - p.z + turned.z - arm.z },
    yaw: Math.abs(short) < LEAST_TURN ? 0 : short,
    ahead: null,
  };
}

/** Moves `pose` on by `dt` seconds of a body's velocity, which is at its centre of mass. */
export function goOn(pose: PhysicsTransform, { linear, angular, centerOfMass: c }: BodyVelocity, dt: number): void {
  const { position: p } = pose, speed = Math.hypot(angular.x, angular.y, angular.z), half = (speed * dt) / 2;
  const s = speed > 0 ? Math.sin(half) / speed : 0;
  const turn = { x: angular.x * s, y: angular.y * s, z: angular.z * s, w: Math.cos(half) };
  const arm = rotateQuatVec(turn, { x: p.x - c.x, y: p.y - c.y, z: p.z - c.z });
  p.x = c.x + linear.x * dt + arm.x;
  p.y = c.y + linear.y * dt + arm.y;
  p.z = c.z + linear.z * dt + arm.z;
  pose.rotation = multiplyQuatsRaw(turn, pose.rotation);
}

/** `rotation` turned by `yaw` radians about the world's vertical. */
export function turnedAbout(rotation: Transform["rotation"], yaw: number): Transform["rotation"] {
  return multiplyQuatsRaw({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, rotation);
}

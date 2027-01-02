import { KeptRotation, KeptVector, multiplyQuatsRawInto, rotateVectorRawInto, type Transform } from "@haptic/core";
import type { Actor, ActorComponent } from "@haptic/object-model";
import { quatToPlanarAngle, type BodyVelocity, type PhysicsTransform, type Vec3 } from "@haptic/physics";
import { KeptPose } from "./kept-poses";

/** How a base carries an actor in one step: what stands at its feet goes by `way`, and turns by `yaw` radians about the vertical. Written over and over. */
export class BaseMotion {
  readonly way = new KeptVector();
  yaw = 0;
  /** For a body that physics moves: how far the step is about to take it, where `way` only makes up for what it did not foresee. */
  readonly ahead = new KeptVector();
  goesAhead = false;

  clear(): this {
    const { way } = this;
    way.x = way.y = way.z = this.yaw = 0;
    this.goesAhead = false;
    return this;
  }
}

/** Turns below this (a hundredth of a degree a second at 60 steps) are rounding. */
const LEAST_TURN = 3e-6;
/** How far a pose that physics wrote back may be from the one it was given: single precision. */
const ROUNDING = 1e-2, ROUNDING_SHARE = 1e-6, TURN_ROUNDING = 2e-6;

const turnScratch = new KeptRotation(), backScratch = new KeptRotation(), armScratch = new KeptVector(), turnedScratch = new KeptVector();

/** Whether two poses are the same, coordinate for coordinate. */
export function atRest({ position: p, rotation: r }: PhysicsTransform, { position: q, rotation: t }: PhysicsTransform): boolean {
  return p.x === q.x && p.y === q.y && p.z === q.z && r.x === t.x && r.y === t.y && r.z === t.z && r.w === t.w;
}

function near({ position: p, rotation: r }: PhysicsTransform, { position: q, rotation: t }: PhysicsTransform): boolean {
  const slop = ROUNDING + ROUNDING_SHARE * (Math.abs(p.x) + Math.abs(p.y) + Math.abs(p.z));
  return Math.abs(p.x - q.x) <= slop && Math.abs(p.y - q.y) <= slop && Math.abs(p.z - q.z) <= slop &&
    (sameTurn(r, t, 1) || sameTurn(r, t, -1));
}

/** `sign` -1: a quaternion and its opposite are the same turn. */
function sameTurn(r: PhysicsTransform["rotation"], t: PhysicsTransform["rotation"], sign: number): boolean {
  return Math.abs(r.x - sign * t.x) <= TURN_ROUNDING && Math.abs(r.y - sign * t.y) <= TURN_ROUNDING &&
    Math.abs(r.z - sign * t.z) <= TURN_ROUNDING && Math.abs(r.w - sign * t.w) <= TURN_ROUNDING;
}

/** Adds to `way` how a body that went from `from` to `to` carries the point `at`; returns its turn about the vertical. */
export function addWay(from: PhysicsTransform, to: PhysicsTransform, at: Vec3, flat: boolean, way: Vec3): number {
  const { position: p, rotation: r } = from, { position: q, rotation: t } = to;
  const x = at.x - p.x, y = at.y - p.y, z = flat ? 0 : at.z - p.z;
  if (flat) {
    const turn = quatToPlanarAngle(t) - quatToPlanarAngle(r), c = Math.cos(turn), s = Math.sin(turn);
    way.x += q.x - p.x + c * x - s * y - x;
    way.y += q.y - p.y + s * x + c * y - y;
    return 0;
  }
  backScratch.x = -r.x; backScratch.y = -r.y; backScratch.z = -r.z; backScratch.w = r.w;
  multiplyQuatsRawInto(t, backScratch, turnScratch);
  const turned = rotateVectorRawInto(turnScratch, x, y, z, turnedScratch);
  way.x += q.x - p.x + turned.x - x; way.y += q.y - p.y + turned.y - y; way.z += q.z - p.z + turned.z - z;
  const yaw = 2 * Math.atan2(turnScratch.y, turnScratch.w);
  const short = yaw > Math.PI ? yaw - 2 * Math.PI : yaw < -Math.PI ? yaw + 2 * Math.PI : yaw;
  return Math.abs(short) < LEAST_TURN ? 0 : short;
}

/** Moves `pose` on by `dt` seconds of a body's velocity, which is at its centre of mass. */
export function goOn(pose: PhysicsTransform, { linear, angular, centerOfMass: c }: BodyVelocity, dt: number): void {
  const { position: p } = pose, speed = Math.hypot(angular.x, angular.y, angular.z), half = (speed * dt) / 2;
  const s = speed > 0 ? Math.sin(half) / speed : 0;
  turnScratch.x = angular.x * s; turnScratch.y = angular.y * s; turnScratch.z = angular.z * s; turnScratch.w = Math.cos(half);
  const arm = rotateVectorRawInto(turnScratch, p.x - c.x, p.y - c.y, p.z - c.z, armScratch);
  p.x = c.x + linear.x * dt + arm.x;
  p.y = c.y + linear.y * dt + arm.y;
  p.z = c.z + linear.z * dt + arm.z;
  const { rotation: r } = pose;
  multiplyQuatsRawInto(turnScratch, r, r);
}

/** Turns `rotation` by `yaw` radians about the world's vertical. */
export function turnAbout(rotation: Transform["rotation"], yaw: number): void {
  turnScratch.x = turnScratch.z = 0; turnScratch.y = Math.sin(yaw / 2); turnScratch.w = Math.cos(yaw / 2);
  multiplyQuatsRawInto(turnScratch, rotation, rotation);
}

/**
 * How fast a base goes that something moves once a frame: a script, a Tween, a Timeline. A step takes one frame's way of
 * it or two or none, as frames and steps fall together, so what one step says is no speed. This is the way of a frame
 * over the game time of that frame.
 */
class BaseSweep {
  private readonly last = new KeptPose();
  private readonly from = new KeptPose();
  private readonly to = new KeptPose();
  /** The game time the way from `from` to `to` took; 0 for a base that stands. */
  private seconds = 0;
  /** Since it last moved, and how long it stood before that. */
  private since = 0;
  private stood = 0;
  private noted = false;
  /** Event Physics Tick moves it: the step tells its speed until a frame moves it again. */
  private stepped = false;
  /** It moves after the physics of its frames. */
  private late = false;
  /** It tells the base's speed: a frame has begun since the actor came onto it, and nothing moves it in the steps. */
  known = false;

  /** The base is on its way, by what the frames say. */
  get moves(): boolean {
    return this.known && this.seconds > 0;
  }

  start(pose: PhysicsTransform): void {
    this.last.copy(pose);
    this.seconds = this.since = this.stood = 0;
    this.known = this.stepped = this.late = false;
    this.noted = true;
  }

  /** In a frame that has begun, the actor came onto a base that it took from `from` to `to`, in `seconds` of game time. */
  cameAlong(from: PhysicsTransform, to: PhysicsTransform, seconds: number): void {
    if (!(seconds > 0) || near(from, to)) return;
    this.from.copy(from);
    this.to.copy(to);
    this.last.copy(to);
    this.seconds = this.stood = seconds;
    this.known = true;
  }

  /** A frame of `dt` seconds of game time begins with the base at `pose`, or where it was. */
  frame(pose: PhysicsTransform | null, dt: number): void {
    if (!this.noted) return;
    this.since += dt;
    if (pose === null || near(pose, this.last)) {
      this.known = !this.stepped;
      // What moves late in its frames may still do so in this one.
      if (!this.late) this.stays(dt);
      return;
    }
    this.late = false;
    this.go(pose, dt);
  }

  /** The frame of `dt` seconds is over, and every script of it has run: what has moved since its physics began moved in its time. */
  frameEnd(pose: PhysicsTransform | null, dt: number): void {
    if (!this.noted) return;
    if (pose === null || near(pose, this.last)) {
      if (this.late) this.stays(dt);
      return;
    }
    this.late = true;
    this.go(pose, dt);
  }

  /** One that moves every few frames, as with a Tick Interval, is on its way in those between. */
  private stays(dt: number): void {
    if (this.seconds <= dt * 1.5 || this.since > this.seconds * 1.5) { this.seconds = 0; this.late = false; }
  }

  private go(pose: PhysicsTransform, dt: number): void {
    this.from.copy(this.last);
    this.to.copy(pose);
    this.seconds = this.since <= this.stood * 1.5 && this.stood <= this.since * 1.5 ? this.since : dt;
    this.stood = this.since;
    this.since = 0;
    this.last.copy(pose);
    this.known = true;
    this.stepped = false;
  }

  /** The frame's last step is about to run, with the base at `pose`: elsewhere than the frame began with, it is moved in the steps. */
  step(pose: PhysicsTransform): void {
    if (!this.noted || near(pose, this.last)) return;
    this.last.copy(pose);
    this.known = false;
    this.stepped = true;
  }

  /** The speed of the point `at` of the base. */
  speedAt(at: Vec3, flat: boolean, out: Vec3): void {
    out.x = out.y = out.z = 0;
    if (!(this.seconds > 0)) return;
    addWay(this.from, this.to, at, flat, out);
    out.x /= this.seconds; out.y /= this.seconds; out.z /= this.seconds;
  }
}

/** The ground that a character is drawn on: where its actor is, not between two steps. */
export interface Rider {
  base: Actor | null;
  /** The ground as the last two steps had it. */
  readonly from: PhysicsTransform;
  readonly to: PhysicsTransform;
  /** The character's feet, from its origin. */
  readonly feet: Vec3;
  /** The ground turns it. */
  turns: boolean;
  flat: boolean;
}

/**
 * The body a Movement actor stands on, as of its last step: where that had it, so that the next step knows how far it
 * has gone since. One per motor, written over as it goes from one base to another.
 */
export class MovementBase {
  /** The motor whose base it is. */
  readonly motor: ActorComponent;
  bodyId = "";
  /** The actor whose body it is. */
  actorId = "";
  /** What physics last placed a static body by (a new one each time a script moves it); null for any other body. */
  placed: readonly unknown[] | null = null;
  readonly pose = new KeptPose();
  /** Where the step before had it, if the actor stood on it then. */
  readonly before = new KeptPose();
  hasBefore = false;
  /** For an actor under a parent: where its last step put it, in the parent and in the world. A parent that moves takes it along by itself. */
  readonly putLocal = new KeptVector();
  readonly putWorld = new KeptPose();
  hasPut = false;
  /** Where the actor's feet were as it was last asked how the base carries them. */
  readonly feet = new KeptVector();
  /** The actor that is moved once a frame and its body with it; null for a body that physics or a motor moves. */
  mover: Actor | null = null;
  /** `mover.transformRevision` as `sweep` last saw it. */
  seen = -1;
  readonly sweep = new BaseSweep();
  readonly rider: Rider = { base: null, from: this.before, to: this.pose, feet: new KeptVector(), turns: false, flat: false };

  constructor(motor: ActorComponent) { this.motor = motor; }

  reset(bodyId: string, actorId: string): void {
    this.bodyId = bodyId;
    this.actorId = actorId;
    this.placed = null;
    this.hasBefore = this.hasPut = false;
    this.mover = null;
    this.seen = -1;
  }
}

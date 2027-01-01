import { mapPortalVector, UNITS_PER_METRE, type MovementProperties, type PortalMap } from "@haptic/core";
import type { Actor, ActorComponent, World } from "@haptic/object-model";
import type { Vec3 } from "@haptic/physics";
import { actorChainWorldTransform, rotateVector } from "./actor-world-transform";
import { parsedMovementProperties } from "./movement-settings";
import type { BaseMotion, MovementBase } from "./movement-base";
import type { MovementDrive } from "./physics-body-classification";
import type { PhysicsWorldSync } from "./physics-sync";

type MovementState = {
  input: Vec3;
  /** Add Movement Input since the last latch. */
  addedInput: Vec3;
  /** `input` + `addedInput` as the frame's physics phase latched them: every physics step of that frame steers by it. */
  frameInput: Vec3;
  velocity: Vec3;
  grounded: boolean;
  /** How fast its own way takes it up a slope, and how fast ground that rises raises it, while grounded. */
  climb: number;
  lift: number;
  moving: boolean;
  /** The last step was in free movement (its gravity was zero): it steered every axis, and its speed includes Y. */
  free: boolean;
  sinceGround: number;
  /** A Teleport put the actor elsewhere since the last step: `grounded` is of the ground it had there. */
  arrived: boolean;
  jumpRemaining: number;
  jumpRequested: boolean;
  /** A script wrote `velocity` since the last step; a steered Rigid Body takes it instead of its own. */
  velocityWritten: boolean;
  /** Root motion's horizontal velocity since the last latch. */
  rootMotion: { x: number; z: number } | null;
  /** The latched root motion, which stands in for steering in every physics step of the frame. */
  frameRootMotion: { x: number; z: number } | null;
  unavailable: boolean;
  placement: Placement;
  /** What it stands on; null in the air and in free movement. */
  base: MovementBase | null;
  /** The base's velocity at the actor's feet in the last step; null for one that stayed. */
  baseVelocity: Vec3 | null;
  /** The horizontal velocity it left its last base with, which its steering in the air comes on top of; null without. */
  drift: { x: number; z: number } | null;
};

/** The Movement components listed ahead of one in its actor's component list, as of one structural revision. */
type Placement = { actor: Actor | null; revision: number; listed: boolean; ahead: readonly ActorComponent[] };

const NO_MOTORS: readonly ActorComponent[] = [];

/** `MovementWorldSync.latchFrameInput` for one motor; in place, so the per-frame latch allocates nothing. */
function latchState(state: MovementState): void {
  const latched = state.frameInput, input = state.input, added = state.addedInput;
  latched.x = input.x + added.x; latched.y = input.y + added.y; latched.z = input.z + added.z;
  added.x = 0; added.y = 0; added.z = 0;
  state.frameRootMotion = state.rootMotion;
  state.rootMotion = null;
}

interface MovementHost {
  world: World;
  /** Null for a Scene Layer without physics (Movement is world-only). */
  physics(actor: Actor): PhysicsWorldSync | null;
  eligible(actor: Actor): boolean;
  gravity(actor: Actor): number;
  event(component: ActorComponent, name: string, args: Record<string, unknown>): void;
  /**
   * Whether any script would hear the event; it is always sent without this. A step that sent none ran no scripts, so
   * physics need not place the whole World again after it (`PhysicsWorldSync.step`).
   */
  hears?(component: ActorComponent, name: string): boolean;
  warn(component: ActorComponent): void;
}

/** Speed along the ground normal above which a steered body is leaving the ground, not resting on it. */
const LEAVING_GROUND_SPEED = 0.5 * UNITS_PER_METRE;

const zero = (): Vec3 => ({ x: 0, y: 0, z: 0 });
/** The speed on the axes Movement steers: horizontal when walking, every axis in free movement. */
const speedOf = (v: Vec3, free: boolean): number => free ? Math.hypot(v.x, v.y, v.z) : Math.hypot(v.x, v.z);
const finite = (value: unknown): number => typeof value === "number" && Number.isFinite(value) ? Math.max(-1e6 * UNITS_PER_METRE, Math.min(1e6 * UNITS_PER_METRE, value)) : 0;
function vector(value: unknown): Vec3 {
  const v = value as Partial<Vec3> | null;
  return { x: finite(v?.x), y: finite(v?.y), z: finite(v?.z) };
}

/** Whether one of `entries` still counts as a motor of `actor`: not destroyed, and still owned by it. */
function anyLive(entries: readonly ActorComponent[], actor: Actor): boolean {
  for (const entry of entries) if (!entry.destroyed && entry.owner === actor) return true;
  return false;
}

/** Forgets what the actor stands on and what its last base gave it. */
function leaveBase(state: MovementState): void {
  state.base = state.baseVelocity = state.drift = null;
}

/** The part of `a` that `b` has too: as far as both go the same way. */
const common = (a: number, b: number): number => a * b <= 0 ? 0 : Math.sign(a) * Math.min(Math.abs(a), Math.abs(b));

function publishValue(component: ActorComponent, name: string, value: number | boolean): void {
  if (!Object.is(component.getVariable(name), value)) component.setVariable(name, value);
}

/**
 * An actor faster than this (1 cm a second) is moving. Less is what rounding leaves of the push against a wall: positions
 * are single precision, so the further from the origin, the more.
 */
const MOVING_SPEED = 0.01 * UNITS_PER_METRE;

/**
 * The upward speed of an actor in a step that starts on the ground, and of every jump: the one place for the jump rule.
 * Ground that rises adds its speed, but no more than Jump Speed: faster ground outruns the jump, so it is a piston
 * and not a lift, and what is left of its push would hurl the actor away. The actor's own climb up a slope adds to a
 * jump as energy, not as speed, so a ramp helps a jump a little without being a launch ramp. A velocity that a script
 * added upwards adds to the climb as it is, and a jump never takes from it: the faster of the two counts. Ground that
 * goes down never takes anything away.
 */
function takeOff({ velocity, climb, lift }: MovementState, { jumpSpeed }: MovementProperties, jumped: boolean): number {
  const raised = Math.min(lift, jumpSpeed), launched = velocity.y > 0 ? velocity.y + climb + raised : 0;
  return jumped ? Math.max(launched, Math.hypot(jumpSpeed, climb) + raised) : launched;
}

/**
 * Intent, velocity and transitions; physics owns collision resolution. Scripts give input once per frame and the
 * frame's physics phase latches it (`latchFrameInput`); the fixed physics steps then each steer by the latched value,
 * so a character covers the same distance at any frame rate.
 */
export class MovementWorldSync {
  private readonly states = new Map<ActorComponent, MovementState>();
  /** Each motor's settings, re-parsed only when one of its variables is written; physics collider sync reads the same parse. */
  private readonly settings = parsedMovementProperties;
  private readonly host: MovementHost;
  private scripted = false;
  /** Scratch of `step`: the motors whose own capsule walks. */
  private readonly walkers: ActorComponent[] = [];

  constructor(host: MovementHost) { this.host = host; }

  /**
   * Once per frame, before its physics steps: each motor's set input plus the input added since the last latch
   * becomes the input every step of this frame steers by, and the added input starts again from zero. A frame that
   * runs no step still latches, so the next step steers by the newest frame's intent, never a sum over frames. Root
   * motion latches the same way. A jump stays a request until a step takes it.
   */
  latchFrameInput(): void {
    this.states.forEach(latchState);
  }

  initialize(component: ActorComponent): void {
    if (component.classId === "MovementComponent") this.state(component);
  }

  dispose(): void { this.states.clear(); }

  private state(component: ActorComponent): MovementState {
    let state = this.states.get(component);
    if (!state) {
      state = { input: zero(), addedInput: zero(), frameInput: zero(), velocity: zero(), grounded: false,
        climb: 0, lift: 0, moving: false, free: false, sinceGround: Infinity, arrived: false, jumpRemaining: 0, jumpRequested: false, velocityWritten: false, rootMotion: null,
        frameRootMotion: null, unavailable: false,
        placement: { actor: null, revision: -1, listed: false, ahead: NO_MOTORS }, base: null, baseVelocity: null, drift: null };
      this.states.set(component, state);
      this.publish(component, state);
    }
    return state;
  }

  invoke(component: ActorComponent, name: string, args: Record<string, unknown>): Record<string, unknown> {
    const actor = component.owner;
    if (!actor || component.destroyed || actor.destroyed || !actor.components.includes(component) || !this.host.eligible(actor)) return {};
    if (name === "convertMovementInput") {
      const props = this.settings.get(component);
      return { direction: this.convert(actor, props, args.input, finite(args.yaw)) };
    }
    if (component.getVariable("enabled") === false || this.host.physics(actor)?.isActorBodySuppressed(actor)) return {};
    const state = this.state(component);
    switch (name) {
      case "setMovementInput": state.input = vector(args.direction); break;
      case "addMovementInput": {
        const v = vector(args.direction);
        state.addedInput.x += v.x; state.addedInput.y += v.y; state.addedInput.z += v.z;
        break;
      }
      case "setMovementVelocity":
        state.velocity = vector(args.velocity);
        state.velocityWritten = true;
        break;
      case "addMovementVelocity": {
        const v = vector(args.velocity);
        state.velocity.x += v.x; state.velocity.y += v.y; state.velocity.z += v.z;
        state.velocityWritten = true;
        break;
      }
      case "jumpMovement":
        state.jumpRequested = true;
        state.jumpRemaining = this.settings.get(component).jumpBufferTime;
        break;
      case "stopMovementImmediately":
        state.input = zero(); state.addedInput = zero(); state.frameInput = zero(); state.velocity = zero();
        state.rootMotion = null; state.frameRootMotion = null;
        state.jumpRequested = false; state.jumpRemaining = 0;
        state.velocityWritten = true;
        break;
    }
    this.publish(component, state);
    return {};
  }

  /**
   * A loaded save placed the actor: its motors lose their speed, a jump they still owed and the ground they left, as if
   * the actor had just been created there. The input scripts set stays theirs, and a steered Rigid Body's own velocity
   * is physics's to reset.
   */
  rest(actor: Actor): void {
    for (const component of actor.components) {
      const state = this.states.get(component);
      if (!state) continue;
      state.velocity = zero(); state.velocityWritten = false;
      state.rootMotion = null; state.frameRootMotion = null;
      state.jumpRequested = false; state.jumpRemaining = 0;
      state.climb = 0; state.lift = 0; state.sinceGround = Infinity;
      leaveBase(state);
      this.publish(component, state);
    }
  }

  /**
   * A Teleport put the actor elsewhere, with Reset Velocity at rest. The ground it stood on or has just left (Coyote
   * Time) is gone, so it jumps only if it stands on some there, as Unreal's TeleportTo looks for the floor anew. One
   * that only turned it, or put it where it was, is not `elsewhere`. Input and a jump it still owes stay.
   */
  arrive(actor: Actor, atRest: boolean, elsewhere: boolean): void {
    for (const component of actor.components) {
      const state = this.states.get(component);
      if (!state) continue;
      if (elsewhere) { state.sinceGround = Infinity; state.arrived = true; state.base = state.baseVelocity = null; }
      if (!atRest) continue;
      state.velocity = zero(); state.velocityWritten = false; state.drift = null;
      state.climb = 0; state.lift = 0;
      this.publish(component, state);
    }
  }

  /**
   * The actor went through a Portal: what moves it turns with it. Its velocity takes the whole turn, so a fall into a
   * floor becomes a leap out of a wall; its input, which steers over the ground, turns by `yaw` degrees, as Input Yaw does.
   */
  carry(actor: Actor, map: PortalMap, yaw: number): void {
    const turn = yaw * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
    const steer = (v: { x: number; z: number }): void => { [v.x, v.z] = [v.x * cos + v.z * sin, v.z * cos - v.x * sin]; };
    for (const component of actor.components) {
      if (component.classId !== "MovementComponent" || component.destroyed) continue;
      const props = this.settings.get(component);
      if (props.inputSpace === "world" && yaw !== 0) component.setVariable("inputYaw", (props.inputYaw + yaw) % 360);
      const state = this.states.get(component);
      if (!state) continue;
      state.velocity = mapPortalVector(map, state.velocity);
      // The next latch replaces what this frame's steps steered by.
      for (const v of [state.input, state.addedInput, state.frameInput, state.rootMotion, state.frameRootMotion, state.drift]) if (v) steer(v);
      // What it stood on may have stayed on the other side: the next step finds what it stands on here.
      state.base = state.baseVelocity = null;
      this.publish(component, state);
    }
  }

  /** What `actor` stood on as its last step ended; null in the air. */
  baseOf(actor: Actor): { actor: Actor; component: ActorComponent | null } | null {
    for (const component of actor.components) {
      const base = component.classId === "MovementComponent" && !component.destroyed ? this.states.get(component)?.base : null;
      if (base) return this.host.physics(actor)?.baseOwner(actor, base.bodyId) ?? null;
    }
    return null;
  }

  /**
   * Root motion for the actor's next Movement step: its horizontal velocity is `velocity` instead of what its input
   * steers, so the character controller still collides and falls. False when the actor has no Movement motor.
   */
  applyRootMotion(actor: Actor, velocity: { x: number; z: number }): boolean {
    const drive = this.host.physics(actor)?.movementDrive(actor);
    if (!drive || drive.component.getVariable("enabled") === false || !this.host.eligible(actor)) return false;
    this.state(drive.component).rootMotion = { x: finite(velocity.x), z: finite(velocity.z) };
    return true;
  }

  /**
   * Add Impulse on an actor whose Movement is moved by its character controller:
   * the velocity changes by impulse / mass (1, or the kinematic Rigid Body's
   * Mass), and the controller then carries it with collision and its own
   * gravity. False when a physics body takes the impulse instead.
   */
  addImpulse(actor: Actor, impulse: Vec3, strength = 1): boolean {
    const drive = this.host.physics(actor)?.movementDrive(actor);
    if (!drive || drive.dynamic) return false;
    const scale = finite(strength) / drive.mass;
    const v = vector(impulse);
    this.invoke(drive.component, "addMovementVelocity", { velocity: { x: v.x * scale, y: v.y * scale, z: v.z * scale } });
    return true;
  }

  /**
   * Free movement: the gravity Movement would use this step is zero, so it steers every axis and never walks or
   * jumps. A dynamic Rigid Body falls by its own Gravity Scale; Movement's own capsule falls by Movement's.
   */
  private free(actor: Actor, props: MovementProperties, drive: MovementDrive | undefined): boolean {
    return Math.max(0, this.host.gravity(actor)) * (drive?.dynamic ? drive.gravityScale : props.gravityScale) === 0;
  }

  private convert(actor: Actor, props: MovementProperties, value: unknown, yaw: number): Vec3 {
    const v = typeof value === "number" ? { x: finite(value), y: 0 } : vector(value);
    const physics = this.host.physics(actor);
    // A 2D scene walks along X; a 2D axis steers X and Y only without gravity (top-down).
    if (physics?.getBackend().kind === "2d" && (typeof value === "number" || !this.free(actor, props, physics.movementDrive(actor)))) {
      const magnitude = Math.abs(v.x);
      return { x: magnitude <= props.deadZone ? 0 : Math.sign(v.x) * Math.min(1, (magnitude - props.deadZone) / (1 - props.deadZone) * props.inputScale), y: 0, z: 0 };
    }
    const magnitude = Math.hypot(v.x, v.y);
    if (magnitude <= props.deadZone) return zero();
    const strength = Math.min(1, (magnitude - props.deadZone) / (1 - props.deadZone) * props.inputScale);
    if (physics?.getBackend().kind === "2d") return { x: v.x / magnitude * strength, y: v.y / magnitude * strength, z: 0 };
    let heading = (props.inputYaw + yaw) % 360 * Math.PI / 180;
    if (props.inputSpace === "actor") {
      // Resolve only this ancestry, using the world's existing ID index.
      const pose = actorChainWorldTransform(actor, (guid) => this.host.world.findActor(guid));
      if (pose) {
        const forward = rotateVector(pose.rotation, { x: 0, y: 0, z: 1 });
        heading += Math.atan2(forward.x, forward.z);
      }
    }
    const x = v.x / magnitude * strength, z = v.y / magnitude * strength;
    return { x: x * Math.cos(heading) + z * Math.sin(heading), y: 0, z: z * Math.cos(heading) - x * Math.sin(heading) };
  }

  /**
   * Returns true when a component event ran scripts during this step. Without
   * one, motors changed only their own actors' poses through `moveMovement`.
   */
  step(dt: number, physics: PhysicsWorldSync): boolean {
    this.scripted = false;
    if (!(dt > 0) || !Number.isFinite(dt)) return false;
    const { walkers } = this;
    walkers.length = 0;
    // Creation hooks register motors, so scenes without Movement pay no actor scan.
    for (const [component, state] of this.states) {
      const actor = this.moved(component, state, physics);
      if (!actor) continue;
      if (physics.movementDrive(actor)?.dynamic === true) this.run(actor, component, state, dt, physics);
      else walkers.push(component);
    }
    if (walkers.length === 0) return this.scripted;
    // The step carries a steered Rigid Body along with the lift it stands on. The others go where the lift will be.
    for (const component of walkers) this.expect(component, dt, physics);
    physics.lookAhead();
    for (const component of walkers) {
      const state = this.states.get(component), actor = state && this.moved(component, state, physics);
      if (actor) this.run(actor, component, state, dt, physics);
    }
    walkers.length = 0;
    return this.scripted;
  }

  /** Tells physics how far a motor that is about to walk may take its actor in this step, so what it may meet looks ahead. */
  private expect(component: ActorComponent, dt: number, physics: PhysicsWorldSync): void {
    const state = this.states.get(component), actor = component.owner, props = this.settings.get(component);
    if (!state || !actor || actor.destroyed || !props.enabled || physics.isActorBodySuppressed(actor)) return;
    const { velocity: v, frameRootMotion: root } = state;
    const speed = Math.hypot(v.x, v.y, v.z) + props.maxSpeed + props.jumpSpeed + (root ? Math.hypot(root.x, root.z) : 0);
    physics.expectWalker(actor, component, speed * dt + props.groundSnapDistance);
  }

  /** The actor `component` moves in this step of `physics`, or null; a motor whose component or actor is gone is forgotten. */
  private moved(component: ActorComponent, state: MovementState, physics: PhysicsWorldSync): Actor | null {
    const actor = component.owner;
    if (component.destroyed || !actor || actor.destroyed || actor.world !== this.host.world || !this.place(actor, component, state.placement).listed) {
      this.states.delete(component);
      return null;
    }
    if (this.host.physics(actor) !== physics || !this.host.eligible(actor)) return null;
    // Keep later registrations available if the first motor is removed.
    // Physics rejects duplicates; only one motor may attempt to move the actor.
    return component.classId !== "MovementComponent" || anyLive(state.placement.ahead, actor) ? null : actor;
  }

  private run(actor: Actor, component: ActorComponent, state: MovementState, dt: number, physics: PhysicsWorldSync): void {
    const props = this.settings.get(component);
    // An active ragdoll has the actor: Movement rests as with Enabled off, and goes on from there when it is let go.
    if (!props.enabled || physics.isActorBodySuppressed(actor)) {
      state.input = zero(); state.addedInput = zero(); state.frameInput = zero(); state.velocity = zero();
      state.velocityWritten = false; state.rootMotion = null; state.frameRootMotion = null;
      state.climb = 0; state.lift = 0;
      leaveBase(state);
      state.jumpRequested = false; state.jumpRemaining = 0;
      // Turned off, Movement steers a Dynamic body no more, but that goes on with the speed it has.
      const body = props.enabled ? null : this.unsteeredVelocity(actor, state, props, physics);
      if (body) state.velocity = body;
      this.transitions(component, state, state.grounded, body !== null && speedOf(body, state.free) > MOVING_SPEED);
      return;
    }
    this.advance(actor, component, state, props, dt);
  }

  /**
   * Where `component` sits in `actor`'s component list. Which components the list
   * holds, and in what order, changes only with the world structure (attach,
   * destroy; code that edits `actor.components` in place must call
   * `world.markStructureChanged()`), so one scan serves every tick until the next
   * structural change. Entries after the component cannot outrank it. Whether an
   * entry is live is no part of the cache: `destroyed` and `owner` change without
   * a structural change, so each tick reads them.
   */
  private place(actor: Actor, component: ActorComponent, placement: Placement): Placement {
    const revision = this.host.world.structuralRevision;
    if (placement.actor === actor && placement.revision === revision) return placement;
    let ahead: ActorComponent[] | undefined;
    let listed = false;
    for (const entry of actor.components) {
      if (entry === component) { listed = true; break; }
      if (entry.classId === "MovementComponent") (ahead ??= []).push(entry);
    }
    placement.actor = actor;
    placement.revision = revision;
    placement.listed = listed;
    placement.ahead = ahead ?? NO_MOTORS;
    return placement;
  }

  private advance(actor: Actor, component: ActorComponent, state: MovementState, props: MovementProperties, dt: number): void {
    const physics = this.host.physics(actor);
    if (!physics) return;
    const drive = physics.movementDrive(actor);
    const free = this.free(actor, props, drive);
    state.free = free;
    if (drive?.dynamic) { this.advanceBody(actor, component, state, props, dt, physics, free); return; }
    const is2D = physics.getBackend().kind === "2d";
    state.velocityWritten = false;
    const onGround = state.grounded && (!state.arrived || physics.standsOnGround(actor, props));
    state.arrived = false;
    if (!onGround || free) state.base = null;
    // For ground that stays this one look is all that its moving costs.
    const motion = state.base === null ? null : physics.baseMotion(actor, state.base, dt);
    const riding = this.ride(state, motion, onGround, dt), { base } = state;
    if (free) state.drift = null;
    this.steerFrom(state, state.velocity, props, is2D, onGround, free, dt);
    if (state.frameRootMotion) {
      state.velocity.x = state.frameRootMotion.x;
      state.velocity.z = is2D ? 0 : state.frameRootMotion.z;
    }

    let jumped = false;
    if (free) { state.jumpRequested = false; state.jumpRemaining = 0; }
    else if (state.jumpRequested && (onGround || state.sinceGround <= props.coyoteTime) && props.jumpSpeed > 0) {
      state.jumpRequested = false; state.jumpRemaining = 0; state.sinceGround = Infinity;
      jumped = true;
    }
    // A jump leaves the base in this step, with its velocity. How its rise adds to the jump is `takeOff`'s.
    if (jumped) this.impart(state, props, false);
    if (!free) {
      if (jumped || onGround) state.velocity.y = takeOff(state, props, jumped);
      state.velocity.y = Math.max(-props.maxFallSpeed, state.velocity.y - Math.max(0, this.host.gravity(actor)) * props.gravityScale * dt);
    }
    const translation = { x: state.velocity.x * dt, y: state.velocity.y * dt, z: state.velocity.z * dt };
    const moved = physics.moveMovement(actor, translation, dt, props, free, jumped || !riding || !base ? null : { ...riding, bodyId: base.bodyId });
    if (!moved) { this.unavailable(component, state); return; }
    state.unavailable = false;
    const { drift } = state;
    if (drift !== null && !onGround) {
      // What stops it in the air stops what its base gave it too.
      if (Math.abs(moved.velocity.x) < Math.abs(state.velocity.x) - MOVING_SPEED) drift.x = common(drift.x, moved.velocity.x);
      if (Math.abs(moved.velocity.z) < Math.abs(state.velocity.z) - MOVING_SPEED) drift.z = common(drift.z, moved.velocity.z);
    }
    state.velocity = { ...moved.velocity };
    const grounded = !free && moved.grounded && !jumped;
    // Off the edge of its base, or with that gone from under it, it goes on as fast as it was taken along.
    if (!grounded && onGround && !jumped) this.impart(state, props, true);
    state.base = grounded && moved.supportBody !== null ? physics.movementBase(actor, moved.supportBody, state.base, riding, props.turnWithBase, moved.rideHeld, dt) : null;
    if (!grounded) state.baseVelocity = null;
    state.climb = grounded ? moved.climb : 0;
    state.lift = grounded ? moved.lift : 0;
    if (grounded) { state.velocity.y = 0; state.sinceGround = 0; }
    else state.sinceGround += dt;
    if (state.jumpRequested) {
      state.jumpRemaining -= dt;
      if (state.jumpRemaining < 0) state.jumpRequested = false;
    }
    const moving = speedOf(state.velocity, free) > MOVING_SPEED;
    this.transitions(component, state, grounded, moving, jumped);
  }

  /**
   * A dynamic Rigid Body: steers its horizontal velocity toward the input and
   * adds the jump, and leaves gravity, damping, collisions and impulses to
   * physics. In free movement it steers every axis and never stands or jumps.
   * The published velocity and ground are what the last step left.
   */
  private advanceBody(actor: Actor, component: ActorComponent, state: MovementState, props: MovementProperties, dt: number, physics: PhysicsWorldSync, free: boolean): void {
    const body = physics.movementBody(actor, props, !free);
    if (!body) { this.unavailable(component, state); return; }
    state.unavailable = false;
    const is2D = physics.getBackend().kind === "2d";
    // A velocity a script wrote since the last step stands in for the body's.
    const written = state.velocityWritten;
    state.velocityWritten = false;
    if (!written) state.velocity = body.velocity;
    if (is2D) state.velocity.z = 0;
    const read = { ...state.velocity };
    const { ground } = body, last = state.baseVelocity, wasOn = state.grounded;
    const under = !free && ground !== null && ground.bodyId !== null ? physics.groundMotion(ground.bodyId, ground.at, state.base, dt) : null;
    const way = under?.motion && (under.motion.ahead ?? under.motion.way), carried = way ? { x: way.x / dt, y: way.y / dt, z: way.z / dt } : null;
    const rising = ground === null ? 0 : read.x * ground.x + read.y * ground.y + read.z * ground.z -
      (carried && !written ? carried.x * ground.x + carried.y * ground.y + carried.z * ground.z : 0);
    let supported = !free && ground !== null && rising <= LEAVING_GROUND_SPEED;
    const on = supported ? carried : null;
    if (supported && !written) {
      // On ground that moves its own velocity is what it has on top of what that took it along with, however that changes
      // now; one that lands had it from its last base. A velocity that a script wrote is all its own.
      const { drift } = state;
      state.velocity.x -= wasOn ? last?.x ?? 0 : drift && on ? common(drift.x, on.x) : 0;
      state.velocity.z -= wasOn ? last?.z ?? 0 : drift && on ? common(drift.z, on.z) : 0;
      if (on) state.velocity.y -= on.y;
    }
    state.base = supported ? under?.base ?? null : null;
    state.baseVelocity = on;
    if (supported || free) state.drift = null;
    else if (wasOn && last) {
      // It went off its edge as fast as that took it along.
      if (props.keepBaseVelocity) state.drift = { x: last.x, z: last.z };
      else { state.velocity.x -= last.x; state.velocity.z -= last.z; }
    }
    const target = { ...state.velocity };
    this.steerFrom(state, target, props, is2D, supported, free, dt);
    if (state.frameRootMotion) {
      target.x = state.frameRootMotion.x;
      target.z = is2D ? 0 : state.frameRootMotion.z;
    }
    if (on) { target.x += on.x; target.y += on.y; target.z += on.z; }

    // In free movement Y is steered like the other axes.
    let jumped = false, vertical = written || (free && target.y !== read.y);
    if (free) { state.jumpRequested = false; state.jumpRemaining = 0; }
    else if (state.jumpRequested && ((supported && state.grounded) || state.sinceGround <= props.coyoteTime) && props.jumpSpeed > 0) {
      target.y = Math.max(target.y, 0) + props.jumpSpeed;
      state.jumpRequested = false; state.jumpRemaining = 0; state.sinceGround = Infinity;
      jumped = vertical = true; supported = false;
      state.velocity.y = target.y;
      if (on) {
        if (props.keepBaseVelocity) { state.drift = { x: on.x, z: on.z }; state.velocity.x += on.x; state.velocity.z += on.z; }
        else { target.x -= on.x; target.z -= on.z; }
      }
      state.base = state.baseVelocity = null;
    }
    if (!free && target.y < -props.maxFallSpeed) { target.y = -props.maxFallSpeed; vertical = true; }
    // Unchanged velocity is not written, so a resting body can sleep.
    if (vertical || target.x !== read.x || target.z !== read.z)
      physics.setActorLinearVelocity(actor.guid, vertical || free ? target : { x: target.x, z: target.z });
    if (supported && props.turnWithBase && under?.motion && under.motion.yaw !== 0) physics.turnBody(actor, under.motion.yaw);
    if (supported) state.sinceGround = 0;
    else state.sinceGround += dt;
    // A jump pressed for the step that lands waits for the next one: the actor lands first, then jumps from the ground.
    if (state.jumpRequested && (!supported || state.grounded)) {
      state.jumpRemaining -= dt;
      if (state.jumpRemaining < 0) state.jumpRequested = false;
    }
    const moving = speedOf(state.velocity, free) > MOVING_SPEED;
    this.transitions(component, state, supported, moving, jumped);
  }

  /**
   * Notes how the base takes the actor along in this step. An actor that lands on a base with what one gave it is as
   * fast as the base already, so only the rest stays its own: it lands on the spot it jumped from.
   */
  private ride(state: MovementState, motion: BaseMotion | "left" | null, onGround: boolean, dt: number): BaseMotion | null {
    const { drift } = state;
    if (motion === "left") {
      state.base = null;
      return null;
    }
    const way = motion && (motion.ahead ?? motion.way);
    const velocity = state.baseVelocity = way && { x: way.x / dt, y: way.y / dt, z: way.z / dt };
    if (drift !== null && onGround) {
      if (velocity) { state.velocity.x -= common(drift.x, velocity.x); state.velocity.z -= common(drift.z, velocity.z); }
      state.drift = null;
    }
    return motion;
  }

  /** The actor leaves its base: with Keep Base Velocity it is as fast as that took it along, which it then steers from. */
  private impart(state: MovementState, props: MovementProperties, vertical: boolean): void {
    const { baseVelocity: v } = state;
    if (!v || !props.keepBaseVelocity) return;
    state.velocity.x += v.x; state.velocity.z += v.z;
    if (vertical) state.velocity.y += Math.min(v.y, props.jumpSpeed);
    state.drift = { x: v.x, z: v.z };
  }

  /** `steer`, which in the air works from the velocity that the actor left its base with. */
  private steerFrom(state: MovementState, velocity: Vec3, props: MovementProperties, is2D: boolean, grounded: boolean, free: boolean, dt: number): void {
    const { drift } = state;
    if (drift === null || grounded) { this.steer(state, velocity, props, is2D, grounded, free, dt); return; }
    velocity.x -= drift.x; velocity.z -= drift.z;
    this.steer(state, velocity, props, is2D, grounded, free, dt);
    velocity.x += drift.x; velocity.z += drift.z;
  }

  /**
   * Moves the horizontal part of `velocity` toward the frame's latched input: Acceleration with input, Braking
   * without, scaled by Air Control off the ground. In free movement every axis of the scene (X and Y in 2D) steers,
   * at full strength.
   */
  private steer(state: MovementState, velocity: Vec3, props: MovementProperties, is2D: boolean, grounded: boolean, free: boolean, dt: number): void {
    if (free) {
      let x = state.frameInput.x, y = state.frameInput.y;
      let z = is2D ? 0 : state.frameInput.z;
      const strength = Math.hypot(x, y, z);
      if (strength > 1) { x /= strength; y /= strength; z /= strength; }
      const deltaX = x * props.maxSpeed - velocity.x;
      const deltaY = y * props.maxSpeed - velocity.y;
      const deltaZ = z * props.maxSpeed - velocity.z;
      const distance = Math.hypot(deltaX, deltaY, deltaZ);
      const rate = strength > 1e-6 ? props.acceleration : props.braking;
      const factor = distance > 0 ? Math.min(1, rate * dt / distance) : 0;
      velocity.x += deltaX * factor;
      velocity.y += deltaY * factor;
      velocity.z = is2D ? 0 : velocity.z + deltaZ * factor;
      return;
    }
    let x = state.frameInput.x;
    let z = is2D ? 0 : state.frameInput.z;
    const strength = Math.hypot(x, z);
    if (strength > 1) { x /= strength; z /= strength; }
    const hasInput = strength > 1e-6;
    const deltaX = x * props.maxSpeed - velocity.x;
    const deltaZ = z * props.maxSpeed - velocity.z;
    const distance = Math.hypot(deltaX, deltaZ);
    const rate = (hasInput ? props.acceleration : props.braking) * (grounded ? 1 : props.airControl);
    const factor = distance > 0 ? Math.min(1, rate * dt / distance) : 0;
    velocity.x += deltaX * factor;
    velocity.z = is2D ? 0 : velocity.z + deltaZ * factor;
  }

  /** The speed of the Dynamic body Movement would steer; null where its own capsule stands still instead. */
  private unsteeredVelocity(actor: Actor, state: MovementState, props: MovementProperties, physics: PhysicsWorldSync): Vec3 | null {
    const drive = physics.movementDrive(actor), body = drive?.dynamic ? physics.movementBody(actor, props, false) : null;
    if (!body) return null;
    state.free = this.free(actor, props, drive);
    return physics.getBackend().kind === "2d" ? { ...body.velocity, z: 0 } : body.velocity;
  }

  /** Movement cannot move this actor (another motion owner, or no body): warns once and stands still. */
  private unavailable(component: ActorComponent, state: MovementState): void {
    if (!state.unavailable) this.host.warn(component);
    state.unavailable = true;
    state.velocity = zero(); state.sinceGround = Infinity;
    state.jumpRequested = false; state.jumpRemaining = 0;
    this.transitions(component, state, false, false);
  }

  /**
   * Writes only values that differ from the live variable: other writers may have
   * changed it since, and readers retain the published velocity object, so it is
   * replaced rather than mutated. None of these names is a movement setting, so
   * publishing keeps the parsed settings current.
   */
  private publish(component: ActorComponent, state: MovementState): void {
    this.settings.writeUnparsed(component, () => {
      const live = component.getVariable("velocity") as Partial<Vec3> | null | undefined;
      const v = state.velocity;
      if (typeof live !== "object" || live === null || !Object.is(live.x, v.x) || !Object.is(live.y, v.y) || !Object.is(live.z, v.z)) {
        component.setVariable("velocity", { ...v });
      }
      publishValue(component, "speed", speedOf(v, state.free));
      publishValue(component, "isGrounded", state.grounded);
      publishValue(component, "isInAir", !state.grounded);
      publishValue(component, "isMoving", state.moving);
    });
  }

  private transitions(component: ActorComponent, state: MovementState, grounded: boolean, moving: boolean, jumped = false): void {
    const wasGrounded = state.grounded, wasMoving = state.moving;
    state.grounded = grounded; state.moving = moving;
    this.publish(component, state);
    const events: string[] = [];
    if (jumped) events.push("onMovementJumped");
    if (wasGrounded !== grounded) events.push(grounded ? "onMovementLanded" : "onMovementLeftGround");
    if (wasMoving !== moving) events.push(moving ? "onMovementStarted" : "onMovementStopped");
    for (const event of events) {
      if (component.destroyed || !component.owner || component.owner.destroyed || !this.host.eligible(component.owner)) break;
      if (this.host.hears?.(component, event) === false) continue;
      this.scripted = true;
      this.host.event(component, event, { velocity: { ...state.velocity }, speed: speedOf(state.velocity, state.free) });
    }
  }
}

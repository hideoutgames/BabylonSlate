import type { PhysicsTransform } from "@haptic/physics";
import { KeptRotation, KeptVector, type PortalMap, type Transform } from "@haptic/core";
import type { Actor, World, WorldChangeObserver } from "@haptic/object-model";
import { addWay, turnAbout, type Rider } from "./movement-base";
import { KeptPose } from "./kept-poses";
import { actorChainWorldTransform, actorParentGuid } from "./actor-world-transform";
import { carriedLocalPose } from "./physics-readback";
import type { RuntimeSubsystem } from "./runtime-subsystems";

/**
 * Doubles per tracked actor: the previous step's local position (3) and rotation (4), the latest step's, then the
 * pose this store last read from or wrote to the actor.
 */
const STRIDE = 21;
const CURR = 7;
const SHOWN = 14;
/** More parents than this above an actor are a cycle. */
const MAX_CHAIN = 256;
const INITIAL_CAPACITY = 16;

/** A local position and rotation; `copyTruePose` fills one in place. */
export interface PhysicsPose {
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
}

/**
 * Display interpolation of physics poses inside the game worker. Game logic runs once per frame while physics steps
 * at a fixed rate, so a frame falls between two steps; every actor whose pose the latest step wrote (a dynamic body,
 * a Movement character, a ragdoll root, in the main world or a Scene Layer world) shows the blend of its last two
 * step poses at the accumulator's share of a step, and scripts read that displayed pose.
 *
 * Per frame with steps: `beginSteps` puts each tracked actor's true pose back (source `"physics"`, so the body is not
 * re-dirtied and nothing feeds the blend back into physics); physics writers call `track` before each pose write;
 * `afterStep` shifts the history (`prev = curr`, `curr` = the pose the step wrote) and drops actors the step did not
 * write. `present(alpha)` then writes `lerp(prev, curr, alpha)` (normalized lerp on the shorter arc for rotation);
 * a frame without a step re-blends the same pair. An actor whose two poses are equal writes nothing.
 *
 * A script-sourced transform write to a shown blend (a transform node, a tween, a Timeline track, Save Game load, an
 * Inspector edit) replaces only what it changed. A changed position and rotation (Teleport, Move Character) drop the
 * actor: it shows what was written until physics writes it again, and the history restarts from that pose. A changed
 * position alone (Set Actor Location) or rotation alone (Set Actor Rotation) becomes both step poses of that part,
 * and the other part keeps its history, unless its two poses are equal too (then the actor is dropped, at its true
 * pose); a scale write changes nothing here. So the body's unwritten part is never put back to its blend:
 * `copyTruePose` still answers the latest step's, which is what [`PhysicsWorldSync`](./physics-sync.ts) moves the
 * body to. A write while true poses are shown (inside the frame's steps), a parent or Scene Layer change and
 * destruction drop the actor. A Scene change needs nothing more: departing actors are destroyed. Poses are
 * actor-local, indexed by a dense slot per tracked actor; nothing allocates per frame unless the tracked set outgrows
 * its arrays.
 */
export class PhysicsInterpolation implements RuntimeSubsystem {
  private readonly actors: Actor[] = [];
  private readonly slots = new Map<Actor, number>();
  private poses = new Float64Array(INITIAL_CAPACITY * STRIDE);
  /** The current step wrote this slot's actor. */
  private touched = new Uint8Array(INITIAL_CAPACITY);
  /** After `settle`: the actor may hold a blend that is no longer `curr`; the next `present` writes `curr`. */
  private stale = new Uint8Array(INITIAL_CAPACITY);
  /** Between `present` and the next `beginSteps`: tracked actors hold their blends, not their true poses. */
  private presented = false;
  private unsubscribe: (() => void) | null = null;
  private world: World | null = null;
  /** Who rides on what, as of the last step. */
  private readonly riders = new Map<Actor, Rider>();
  /** The ground under a rider as the last two steps had it. */
  private readonly groundPoses = new Float64Array(2 * CURR);
  private readonly groundThen = new KeptPose();
  private readonly feetThen = new KeptVector();
  private readonly way = new KeptVector();
  private readonly turned = new KeptRotation();
  private readonly findActor = (guid: string): Actor | undefined => this.world?.findActor(guid);
  private readonly position = new KeptVector();
  private readonly rotation = new KeptRotation();
  private readonly observer: WorldChangeObserver = {
    onActorTransformChanged: (actor, source) => {
      // `"physics"` is readback, a motor, a ragdoll or this store itself; anything else is a script's pose.
      if (source === "script" && this.actors.length > 0) this.scriptWrote(actor);
    },
    onActorDestroyed: (actor) => this.drop(actor),
    onActorParentChanged: (actor) => this.drop(actor),
    onActorLayerChanged: (actor) => this.drop(actor),
  };

  /** Follow the World's transform writes; the store starts empty. */
  observe(world: World): void {
    this.unsubscribe?.();
    this.clear();
    this.world = world;
    this.unsubscribe = world.addChangeObserver(this.observer);
  }

  /** Actors shown at a blend of their last two step poses. */
  get size(): number { return this.actors.length; }

  /**
   * A physics writer is about to write `actor`'s pose in this step. An actor not yet tracked starts its history at
   * the pose it holds before the write, so its first step blends from where it was shown. `snap` starts the history
   * at the written pose instead (both step poses equal it), for a writer whose other shown poses jump with it: a
   * ragdoll's root snaps with its bones ([`RagdollWorldSync`](./ragdoll-sync.ts)).
   */
  track(actor: Actor, snap = false): void {
    let slot = this.slots.get(actor);
    if (slot === undefined) {
      slot = this.actors.length;
      this.reserve(slot + 1);
      this.actors.push(actor);
      this.slots.set(actor, slot);
      const base = slot * STRIDE;
      this.readPose(actor, base);
      this.poses.copyWithin(base, base + CURR, base + SHOWN);
      this.stale[slot] = 0;
    }
    // 2 wins over 1 for the rest of the step.
    if (snap) this.touched[slot] = 2;
    else if (this.touched[slot] === 0) this.touched[slot] = 1;
  }

  /** In the step that wrote `actor`: until the next one it is shown where it stands on `rider.base` as that is drawn. */
  ride(actor: Actor, rider: Rider | null): void {
    if (rider) this.riders.set(actor, rider);
    else if (this.riders.size > 0) this.riders.delete(actor);
  }

  /** Before the frame's first physics step: every tracked actor holds its true pose again. */
  beginSteps(): void {
    this.presented = false;
    const actors = this.actors;
    for (let slot = 0; slot < actors.length; slot++) {
      this.touched[slot] = 0;
      this.stale[slot] = 0;
      this.writeSlot(actors[slot]!, slot * STRIDE + CURR);
    }
  }

  /** After a step's readback: written actors shift their history; the rest are at rest and leave the store. */
  afterStep(): void {
    const actors = this.actors;
    for (let slot = actors.length - 1; slot >= 0; slot--) {
      const touched = this.touched[slot];
      if (touched === 0) { this.removeSlot(slot); continue; }
      this.touched[slot] = 0;
      const base = slot * STRIDE;
      if (touched === 2) {
        // Snapped: both step poses are the written one, so nothing blends from before the write.
        this.readPose(actors[slot]!, base);
        this.poses.copyWithin(base, base + CURR, base + SHOWN);
      } else {
        this.poses.copyWithin(base, base + CURR, base + SHOWN);
        this.readPose(actors[slot]!, base);
      }
    }
  }

  /** End of the physics phase: show each tracked actor at `alpha` (0 = the previous step, 1 = the latest). */
  present(alpha: number): void {
    this.presented = true;
    const actors = this.actors;
    const t = alpha > 0 ? (alpha < 1 ? alpha : 1) : 0;
    this.touched.fill(0, 0, actors.length);
    for (let slot = 0; slot < actors.length; slot++) this.presentSlot(slot, t);
    this.touched.fill(0, 0, actors.length);
  }

  /** `touched` says who of this frame is shown already. */
  private presentSlot(slot: number, t: number): void {
    if (this.touched[slot] === 1) return;
    this.touched[slot] = 1;
    const { poses } = this, actor = this.actors[slot]!, base = slot * STRIDE;
    const stale = this.stale[slot] === 1;
    this.stale[slot] = 0;
    const rider = this.riders.size > 0 ? this.riders.get(actor) : undefined;
    if (rider && this.presentRider(actor, base, rider, t)) return;
    if (samePose(poses, base)) {
      if (stale) this.writeSlot(actor, base + CURR);
      return;
    }
    if (t === 1) { this.writeSlot(actor, base + CURR); return; }
    if (t === 0) { this.writeSlot(actor, base); return; }
    blendPhysicsPose(poses, base, poses, base + CURR, t, poses, base + SHOWN);
    this.writeShown(actor, base);
  }

  /** The blend of `actor`'s last two steps, and from there the way from where its ground was then to where that is drawn. False for ground that is gone. */
  private presentRider(actor: Actor, base: number, { base: ground, from, to, feet, turns, flat }: Rider, t: number): boolean {
    if (!ground || ground.destroyed) return false;
    // First what the ground is, or hangs from, if that is blended too: whoever was made first.
    for (let under: Actor | undefined = ground, depth = 0; under && depth < MAX_CHAIN; depth++) {
      const slot = this.slots.get(under), parent = actorParentGuid(under);
      if (slot !== undefined) this.presentSlot(slot, t);
      under = parent === null ? undefined : this.findActor(parent);
    }
    const drawn: PhysicsTransform | null = actorParentGuid(ground) === null ? ground.transform : actorChainWorldTransform(ground, this.findActor);
    if (!drawn) return false;
    const { poses, groundPoses: g, groundThen: then, feetThen: at, way, turned } = this, shown = base + SHOWN;
    blendPhysicsPose(poses, base, poses, base + CURR, t, poses, shown);
    storePose(from, g, 0);
    storePose(to, g, CURR);
    blendPhysicsPose(g, 0, g, CURR, t, g, 0);
    then.position.x = g[0]!; then.position.y = g[1]!; then.position.z = g[2]!;
    then.rotation.x = g[3]!; then.rotation.y = g[4]!; then.rotation.z = g[5]!; then.rotation.w = g[6]!;
    at.x = poses[shown]! + feet.x; at.y = poses[shown + 1]! + feet.y; at.z = poses[shown + 2]! + feet.z;
    way.x = way.y = way.z = 0;
    const yaw = addWay(then, drawn, at, flat, way);
    poses[shown] += way.x; poses[shown + 1] += way.y; poses[shown + 2] += way.z;
    if (turns && yaw !== 0) {
      turned.x = poses[shown + 3]!; turned.y = poses[shown + 4]!; turned.z = poses[shown + 5]!; turned.w = poses[shown + 6]!;
      turnAbout(turned, yaw);
      poses[shown + 3] = turned.x; poses[shown + 4] = turned.y; poses[shown + 5] = turned.z; poses[shown + 6] = turned.w;
    }
    this.writeShown(actor, base);
    return true;
  }

  /**
   * Physics time was dropped (a pause change, a settled blocking load): the next blend could start behind what is
   * shown. Each actor's history collapses to its true pose, which the next `present` shows.
   */
  settle(): void {
    for (let slot = 0; slot < this.actors.length; slot++) {
      const base = slot * STRIDE;
      this.poses.copyWithin(base, base + CURR, base + SHOWN);
      this.stale[slot] = 1;
    }
  }

  /**
   * The actor's true local pose (the latest physics step's) while it is shown at a blend: what Save Game stores and
   * what replication will send, and where a script's write of one part leaves the body's other part. False, leaving
   * `out` alone, when the actor shows its true pose (`actor.transform`): untracked, or inside the frame's steps.
   */
  copyTruePose(actor: Actor, out: PhysicsPose): boolean {
    const slot = this.presented ? this.slots.get(actor) : undefined;
    if (slot === undefined) return false;
    const poses = this.poses;
    const base = slot * STRIDE + CURR;
    out.position.x = poses[base]!; out.position.y = poses[base + 1]!; out.position.z = poses[base + 2]!;
    out.rotation.x = poses[base + 3]!; out.rotation.y = poses[base + 4]!; out.rotation.z = poses[base + 5]!; out.rotation.w = poses[base + 6]!;
    return true;
  }

  /**
   * Moves an actor, its step history and what it shows by one rigid motion of the world, as going through a Portal
   * does: it goes on blending as if it had always been there. `parent` is the world pose its transform is relative to,
   * null without one. The caller puts its body at its new true pose.
   */
  carry(actor: Actor, map: PortalMap, parent: Transform | null): void {
    const { scale } = actor.transform;
    const slot = this.slots.get(actor);
    if (slot === undefined) {
      const { position, rotation } = carriedLocalPose(map, actor.transform, parent);
      actor.writeTransformPoseFromPhysics(position, rotation);
      return;
    }
    const base = slot * STRIDE;
    const poses = this.poses;
    for (let at = base; at < base + STRIDE; at += CURR) {
      const { position, rotation } = carriedLocalPose(map, {
        position: { x: poses[at]!, y: poses[at + 1]!, z: poses[at + 2]! },
        rotation: { x: poses[at + 3]!, y: poses[at + 4]!, z: poses[at + 5]!, w: poses[at + 6]! }, scale,
      }, parent);
      poses[at] = position.x; poses[at + 1] = position.y; poses[at + 2] = position.z;
      poses[at + 3] = rotation.x; poses[at + 4] = rotation.y; poses[at + 5] = rotation.z; poses[at + 6] = rotation.w;
    }
    this.writeShown(actor, base);
  }

  /**
   * Something other than physics is about to move `actor` to `to` and its body by as much (a Scene Layer's layout, when
   * the view changes): its step history moves too, so it goes on blending there and never shows a place in between.
   */
  shift(actor: Actor, to: readonly [number, number, number]): void {
    const slot = this.presented ? this.slots.get(actor) : undefined;
    if (slot === undefined) return;
    const { poses } = this, base = slot * STRIDE;
    for (let axis = 0; axis < 3; axis++) {
      const by = to[axis]! - poses[base + SHOWN + axis]!;
      poses[base + axis] += by;
      poses[base + CURR + axis] += by;
      poses[base + SHOWN + axis] = to[axis]!;
    }
  }

  /** Stop tracking `actor`; it keeps the pose it holds. */
  drop(actor: Actor): void {
    const slot = this.slots.get(actor);
    if (slot !== undefined) this.removeSlot(slot);
  }

  retireActor(actor: Actor): void { this.drop(actor); }

  dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.clear();
  }

  private clear(): void {
    this.actors.length = 0;
    this.slots.clear();
    this.riders.clear();
    this.presented = false;
  }

  /** A script wrote `actor`'s transform: the parts that no longer match what was shown are the script's. */
  private scriptWrote(actor: Actor): void {
    const slot = this.slots.get(actor);
    if (slot === undefined) return;
    const base = slot * STRIDE;
    const poses = this.poses;
    const { position, rotation } = actor.transform;
    const moved = !Object.is(position.x, poses[base + SHOWN]) || !Object.is(position.y, poses[base + SHOWN + 1]) ||
      !Object.is(position.z, poses[base + SHOWN + 2]);
    const turned = !Object.is(rotation.x, poses[base + SHOWN + 3]) || !Object.is(rotation.y, poses[base + SHOWN + 4]) ||
      !Object.is(rotation.z, poses[base + SHOWN + 5]) || !Object.is(rotation.w, poses[base + SHOWN + 6]);
    // Inside the steps the actor holds a true pose that a physics writer may have replaced since the last read.
    if (!this.presented || (moved && turned)) { this.removeSlot(slot); return; }
    if (!moved && !turned) return;
    // Turned alone it still stands there, and faces where the script has it until the next step.
    const rider = moved ? undefined : this.riders.get(actor);
    if (rider) rider.turns = false;
    else this.riders.delete(actor);
    for (let part = 0; part < STRIDE; part += CURR) {
      if (moved) { poses[base + part] = position.x; poses[base + part + 1] = position.y; poses[base + part + 2] = position.z; }
      if (turned) {
        poses[base + part + 3] = rotation.x; poses[base + part + 4] = rotation.y;
        poses[base + part + 5] = rotation.z; poses[base + part + 6] = rotation.w;
      }
    }
    // Nothing left to blend, and it shows its true pose (after `settle` it may not yet).
    if (!rider && samePose(poses, base) && samePose(poses, base + CURR)) this.removeSlot(slot);
  }

  private removeSlot(slot: number): void {
    const actors = this.actors;
    const last = actors.length - 1;
    this.slots.delete(actors[slot]!);
    this.riders.delete(actors[slot]!);
    if (slot !== last) {
      const moved = actors[last]!;
      actors[slot] = moved;
      this.slots.set(moved, slot);
      this.poses.copyWithin(slot * STRIDE, last * STRIDE, (last + 1) * STRIDE);
      this.touched[slot] = this.touched[last]!;
      this.stale[slot] = this.stale[last]!;
    }
    actors.length = last;
  }

  private reserve(count: number): void {
    if (count <= this.touched.length) return;
    let capacity = this.touched.length * 2;
    while (capacity < count) capacity *= 2;
    const poses = new Float64Array(capacity * STRIDE);
    poses.set(this.poses);
    this.poses = poses;
    const touched = new Uint8Array(capacity);
    touched.set(this.touched);
    this.touched = touched;
    const stale = new Uint8Array(capacity);
    stale.set(this.stale);
    this.stale = stale;
  }

  /** The pose the actor holds becomes the slot's latest step pose, and is what it shows. */
  private readPose(actor: Actor, base: number): void {
    const { position, rotation } = actor.transform;
    const poses = this.poses;
    const offset = base + CURR;
    poses[offset] = position.x; poses[offset + 1] = position.y; poses[offset + 2] = position.z;
    poses[offset + 3] = rotation.x; poses[offset + 4] = rotation.y; poses[offset + 5] = rotation.z; poses[offset + 6] = rotation.w;
    poses.copyWithin(base + SHOWN, offset, base + SHOWN);
  }

  /** Show the pose at `offset` (a slot's previous or latest step pose). */
  private writeSlot(actor: Actor, offset: number): void {
    const base = offset - (offset % STRIDE);
    this.poses.copyWithin(base + SHOWN, offset, offset + CURR);
    this.writeShown(actor, base);
  }

  private writeShown(actor: Actor, base: number): void {
    const poses = this.poses;
    const offset = base + SHOWN;
    const p = this.position;
    const r = this.rotation;
    p.x = poses[offset]!; p.y = poses[offset + 1]!; p.z = poses[offset + 2]!;
    r.x = poses[offset + 3]!; r.y = poses[offset + 4]!; r.z = poses[offset + 5]!; r.w = poses[offset + 6]!;
    actor.writeTransformPoseFromPhysics(p, r);
  }
}

/**
 * The display blend of two poses stored as seven doubles (position x, y, z, rotation x, y, z, w) at `fromAt` and
 * `toAt`: positions lerp, rotations nlerp on the shorter arc, at `t` in (0, 1); written to `out` at `outAt`.
 * Physics bodies and ragdoll bones share it, so a ragdoll's root and limbs blend alike in a frame.
 */
export function blendPhysicsPose(
  from: Float64Array, fromAt: number, to: Float64Array, toAt: number, t: number, out: Float64Array, outAt: number,
): void {
  out[outAt] = from[fromAt]! + (to[toAt]! - from[fromAt]!) * t;
  out[outAt + 1] = from[fromAt + 1]! + (to[toAt + 1]! - from[fromAt + 1]!) * t;
  out[outAt + 2] = from[fromAt + 2]! + (to[toAt + 2]! - from[fromAt + 2]!) * t;
  const ax = from[fromAt + 3]!, ay = from[fromAt + 4]!, az = from[fromAt + 5]!, aw = from[fromAt + 6]!;
  let bx = to[toAt + 3]!, by = to[toAt + 4]!, bz = to[toAt + 5]!, bw = to[toAt + 6]!;
  // The shorter arc: q and -q are the same rotation.
  if (ax * bx + ay * by + az * bz + aw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
  const x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t, w = aw + (bw - aw) * t;
  const length = Math.hypot(x, y, z, w);
  if (length > 0) { out[outAt + 3] = x / length; out[outAt + 4] = y / length; out[outAt + 5] = z / length; out[outAt + 6] = w / length; }
  else { out[outAt + 3] = ax; out[outAt + 4] = ay; out[outAt + 5] = az; out[outAt + 6] = aw; }
}

function storePose({ position: p, rotation: r }: PhysicsTransform, out: Float64Array, at: number): void {
  out[at] = p.x; out[at + 1] = p.y; out[at + 2] = p.z;
  out[at + 3] = r.x; out[at + 4] = r.y; out[at + 5] = r.z; out[at + 6] = r.w;
}

/** Whether the pose at `base` and the next one in its slot (previous and latest, or latest and shown) are the same, coordinate for coordinate. */
function samePose(poses: Float64Array, base: number): boolean {
  for (let index = 0; index < CURR; index++) if (!Object.is(poses[base + index], poses[base + CURR + index])) return false;
  return true;
}

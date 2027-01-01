import type { CommandMessage } from "@haptic/bridge";
import {
  mapPortalPoint, mapPortalRotation, mapPortalVector, multiplyQuats, normalizeQuat, PORTAL_CLASS_ID, portalEntry, portalLocalPoint, portalMap, portalPath,
  quatRotateVector, UNITS_PER_METRE,
  type PortalMap, type Quat, type Transform, type Vec3,
} from "@haptic/core";
import type { Actor, ActorComponent, World, WorldChangeObserver } from "@haptic/object-model";
import type { CharacterOpening } from "@haptic/physics";
import { actorParentGuid, composeTransformChain, copyTransform } from "./actor-world-transform";
import { livePortals, nearOpening, PORTAL_NEAR, portalLinks, takingPart, type LivePortal, type PortalRooms } from "./portal-links";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import type { ProbeLeg } from "./spring-arm-probe";
import { componentOwners } from "./world-component-index";

/** Portals one actor goes through in one frame at most: a fall between two that face each other goes on for ever. */
const MAX_PASSAGES = 4;
/** Backing out this soon after arriving (1 cm) is the solver settling, not a step back: it undoes the passage. */
const ARRIVAL_SLOP = 1;
/** How far from an opening something that came out of it may still reach back into it (2 m). */
const LEAVING_REACH = 2 * UNITS_PER_METRE;
/** Tilts below this (radians, about a tenth of a degree) count as upright. */
const UPRIGHT = 2e-3;
/** How fast an actor with Movement rights itself: a share of what is left each second, and at least this many radians. */
const RIGHTING_RATE = 9;
const RIGHTING_SPEED = Math.PI / 2;

interface PortalTravelHost {
  world: World;
  /** The frame under way, or the next one between frames. */
  frame(): number;
  eligible(actor: Actor): boolean;
  /** Whether the actor's Scene is there, running or not. */
  present(actor: Actor): boolean;
  /** What streamed Scenes have to do with where portals lead, for one frame. */
  rooms(): PortalRooms;
  /** The render slot this actor's commands target. */
  slot(actor: Actor): number | undefined;
  /** The Scene Streaming actor whose copy the actor belongs to. */
  streamedBy(actor: Actor): Actor | undefined;
  /**
   * Moves the actor, its step history and its body by `map`; the body's velocity too when `turnsVelocity`. `parent` is
   * the world pose its transform is relative to, null for one without a parent.
   */
  carry(actor: Actor, map: PortalMap, parent: Transform | null, turnsVelocity: boolean): void;
  /** What characters may walk into from now on (`PhysicsBackend.setCharacterOpenings`). */
  open(openings: readonly CharacterOpening[]): void;
  /** Whether something else moves the actor by poses of its own (a ragdoll's bones). */
  heldElsewhere(actor: Actor): boolean;
  /** The middle of the actor's collision in its own axes at a world scale: what goes through first counts, whatever its origin is. */
  middle(actor: Actor, scale: Vec3): Vec3;
  /** Turns what steers the actor (Movement's velocity and input, its Nav Agent, its tweens) by the passage. */
  steer(actor: Actor, map: PortalMap, parent: Transform | null, yaw: number): void;
  /** The actor whose camera the game looks through. */
  viewActor(): Actor | null;
  traveled(actor: Actor, into: ActorComponent, out: ActorComponent, yaw: number): void;
  emit(command: CommandMessage): void;
}

type Traveler = {
  /** Where its middle was as the last frame showed it. */
  at: Vec3;
  /** The portal it last came out of, and whether it is still within `ARRIVAL_SLOP` of it. */
  arrival: { into: ActorComponent; out: ActorComponent; map: PortalMap; settling: boolean } | null;
  /** For each portal it came out of, the one it went into last to do so. */
  trail: Map<ActorComponent, ActorComponent>;
  /** What is left to turn until it stands upright, about a world axis. */
  righting: { axis: Vec3; angle: number } | null;
};

/** An actor's own pose as the last frame ended, and the frame that placed it: what scripts write in that one is no path. */
type Stood = { position: Vec3; rotation: Quat; placedIn: number };

type SentTravelers = Extract<CommandMessage, { type: "portalTravelers" }>["travelers"];

/**
 * Actors going through Portals in Play. Once per frame, after physics shows its poses, every actor that nothing carries
 * (without a parent, or right below the Scene Streaming actor that holds its copy) and that moved is followed from where
 * its middle was to where it is in the world, relative to portals that move too: where that path enters an opening from
 * its front, the actor continues out of the portal it links to. Whatever moved it (Movement, a Rigid Body, a Nav Agent,
 * a script, a tween) goes on: its pose, step history, velocity and steering turn with it in the same frame, and what is
 * attached to it follows. Teleport puts an actor elsewhere, so it is no path, and neither is what scripts write in the
 * frame that spawned an actor or changed its parent; what physics moves it by in that frame is.
 *
 * A streamed actor keeps its parent: its transform is as before relative to the Scene Streaming actor, of whose copy it
 * stays a part. A Scene Streaming actor itself never goes through, nor does what carries one: a streamed Scene stands
 * where it was put, and where a script moves it, its copy goes along and takes no path.
 *
 * An actor with Movement stands upright: out of a portal that turned it over, it rights itself about its middle.
 *
 * The renderer hears where each portal leads (`portalLinks`), which actors are close enough to an opening to reach
 * through it (`portalTravelers`), and every passage (`portalTravel`).
 */
export class PortalTravel implements RuntimeSubsystem {
  private readonly host: PortalTravelHost;
  private readonly travelers = new Map<Actor, Traveler>();
  private readonly moved = new Set<Actor>();
  /** Where every actor stood as the last frame ended, while the world has portals: its first movement starts there. */
  private readonly stood = new Map<Actor, Stood>();
  private readonly jumped = new Set<Actor>();
  /** This frame's Scene Streaming actors and what carries them. */
  private readonly holdsScene = new Set<Actor>();
  /** Portals as the last frame saw them, by component: a moving one is crossed by a path relative to it. */
  private last = new Map<ActorComponent, LivePortal["frame"]>();
  /** This frame's portals. */
  private portals: readonly LivePortal[] = [];
  /** Every portal as this frame found it, until its end: placed and measured once. */
  private surveyed: { portals: readonly LivePortal[]; rooms: PortalRooms } | null = null;
  private watching = false;
  private opened = false;
  private sentLinks = "[]";
  private sentTravelers = "[null,[]]";
  private readonly unsubscribe: () => void;
  private readonly observer: WorldChangeObserver = {
    onActorSpawned: (actor) => this.place(actor),
    onActorTransformChanged: (actor, source) => {
      if (!this.watching) return;
      this.moved.add(actor);
      if (source === "script" && this.stood.get(actor)?.placedIn === this.host.frame()) this.place(actor);
    },
    onActorDestroyed: (actor) => this.retireActor(actor),
    onActorParentChanged: (actor) => { this.travelers.delete(actor); this.place(actor); },
  };

  constructor(host: PortalTravelHost) {
    this.host = host;
    this.unsubscribe = host.world.addChangeObserver(this.observer);
  }

  /** A script put the actor somewhere (Teleport): the way there leads through no portal. */
  placed(actor: Actor): void {
    if (this.watching) this.jumped.add(actor);
  }

  /**
   * Tells the renderer where every portal leads, when that changed: with a loaded Scene, and with each frame it
   * publishes. Closed ones too, so one that opens shows what it leads to at once, whenever a script linked it.
   */
  announce(): void {
    const { portals, rooms } = this.surveyed ??= this.survey();
    this.surveyed = null;
    const { links, streamed } = portalLinks(this.host.world, rooms, portals);
    const sent = streamed.length ? JSON.stringify([links, streamed]) : JSON.stringify(links);
    this.watch(links.length > 0);
    if (sent === this.sentLinks) return;
    this.sentLinks = sent;
    this.host.emit({ type: "portalLinks", links, ...(streamed.length ? { streamed } : {}) });
  }

  step(dt: number, frameId: number): void {
    this.surveyed = this.survey();
    const portals = this.portals = takingPart(this.surveyed.portals);
    if (!portals.length) {
      if (this.opened) this.host.open([]);
      this.opened = false;
      if (this.travelers.size) this.travelers.clear();
      this.settle();
      this.jumped.clear();
      this.last.clear();
      this.sendTravelers([], frameId);
      return;
    }
    this.watch(true);
    this.holdsScene.clear();
    for (const streaming of componentOwners(this.host.world, "SceneStreamingComponent"))
      for (let actor: Actor | undefined = streaming; actor && !this.holdsScene.has(actor); actor = this.parentOf(actor)) this.holdsScene.add(actor);
    for (const actor of this.moved) if (!this.travelers.has(actor) && this.follows(actor)) {
      this.travelers.set(actor, { at: this.middleOf(actor, this.worldOf(actor, this.stoodPose)), arrival: null, trail: new Map(), righting: null });
    }
    const portalMoved = portals.some(({ component, frame }) => !sameFrame(this.last.get(component), frame));
    for (const [actor, traveler] of this.travelers) {
      if (!this.follows(actor)) { this.travelers.delete(actor); continue; }
      const put = this.jumped.has(actor);
      if (put || this.isUnder(actor, this.jumped)) {
        traveler.at = this.middleOf(actor);
        traveler.arrival = null;
        if (put) traveler.righting = null;
        continue;
      }
      if (traveler.righting) this.right(actor, traveler, dt);
      const moved = this.moved.has(actor);
      // Its streamed Scene took it along: no way of its own, also past a portal that moved.
      if (!moved && this.isUnder(actor, this.moved)) traveler.at = this.middleOf(actor);
      else if (moved || portalMoved) this.follow(actor, traveler, portals, frameId);
    }
    this.open(portals);
    this.settle();
    this.jumped.clear();
    this.last = new Map(portals.map(({ component, frame }) => [component, frame]));
    this.sendTravelers(portals, frameId);
  }

  private survey(): { portals: readonly LivePortal[]; rooms: PortalRooms } {
    const rooms = this.host.rooms();
    return { rooms, portals: livePortals(this.host.world, this.host.present, this.host.eligible, rooms) };
  }

  /** Every portal as this frame found it; `fresh` looks anew, between frames. */
  placedPortals(fresh: boolean): readonly LivePortal[] {
    return (fresh ? this.survey() : this.surveyed ??= this.survey()).portals;
  }

  /** Follows every actor from here on, or none while the world has no portal. */
  private watch(on: boolean): void {
    if (on === this.watching) return;
    this.watching = on;
    if (on) for (const actor of this.host.world.getActors()) this.place(actor);
    else this.stood.clear();
  }

  /** The actor stands where it is: how it came there is no path, nor what scripts write in the rest of this frame. */
  private place(actor: Actor): void {
    if (this.watching) this.keep(actor).placedIn = this.host.frame();
  }

  private keep(actor: Actor): Stood {
    const { position: p, rotation: r } = actor.transform;
    let stood = this.stood.get(actor);
    if (!stood) this.stood.set(actor, stood = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, placedIn: -1 });
    const { position, rotation } = stood;
    position.x = p.x; position.y = p.y; position.z = p.z;
    rotation.x = r.x; rotation.y = r.y; rotation.z = r.z; rotation.w = r.w;
    return stood;
  }

  /** The frame's movement is done: where it left each actor is where the next one starts. */
  private settle(): void {
    for (const actor of this.moved) if (!actor.destroyed) this.keep(actor);
    this.moved.clear();
  }

  /**
   * The straight parts of the way from `start` to a camera at `end` behind it, through the portals it leads through as
   * the renderer has it (`PlayPortals`): by the portal the actor came from, where it came out of one. What a portal
   * hangs on is no obstacle: an end in an opening is moved out of it, to where a probe keeps `clear` of its plane, so
   * nothing changes at once as the actor walks in and out. Null without portals.
   */
  legsTo(start: Vec3, end: Vec3, actor: Actor, clear: number): ProbeLeg[] | null {
    if (!this.portals.length) return null;
    const root = this.rootOf(actor), arrivals = this.travelers.get(root)?.trail;
    const middle = this.middleOf(root);
    const back = { x: start.x - end.x, y: start.y - end.y, z: start.z - end.z };
    const path = portalPath(start, end, back, this.portals, (into) => {
      const from = arrivals?.get(this.portals[into]!.component);
      return from ? this.portals.findIndex(({ component }) => component === from) : -1;
    });
    const legs: ProbeLeg[] = [];
    const add = (from: Vec3, to: Vec3) => {
      legs.push({ from, to, start: this.clearOf(from, clear, legs.length ? undefined : middle), end: this.clearOf(to, clear) });
    };
    let from = start, to = end;
    path?.passages.forEach(({ into, out }, index) => {
      const share = path.lengths[index]! / Math.max(1e-9, Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z));
      const crossing = { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share, z: from.z + (to.z - from.z) * share };
      add(from, crossing);
      const map = portalMap(this.portals[into]!.frame, this.portals[out]!.frame);
      from = mapPortalPoint(map, crossing);
      to = mapPortalPoint(map, to);
    });
    add(from, to);
    return legs;
  }

  /**
   * `point` at least `clear` before the plane of an opening it is in, or up to that far behind; also farther behind one
   * that its actor's `middle` is still before (an arm that starts ahead of its actor).
   */
  private clearOf(point: Vec3, clear: number, middle?: Vec3): Vec3 {
    for (const { frame } of this.portals) {
      const { x, y, z } = portalLocalPoint(frame, point);
      if (z <= -clear || Math.abs(x) > frame.halfWidth || Math.abs(y) > frame.halfHeight) continue;
      if (z > clear && !(middle && z < LEAVING_REACH && portalLocalPoint(frame, middle).z <= 0)) continue;
      const out = quatRotateVector(frame.rotation, { x: 0, y: 0, z: -clear - z });
      return { x: point.x + out.x, y: point.y + out.y, z: point.z + out.z };
    }
    return point;
  }

  /** What carries the actor, or the actor itself: the topmost one below the Scene Streaming actor that holds its copy. */
  rootOf(actor: Actor): Actor {
    let root = actor;
    while (!this.isStreamRoot(root)) {
      const parent = this.parentOf(root);
      if (!parent || parent === actor) break;
      root = parent;
    }
    return root;
  }

  private parentOf(actor: Actor): Actor | undefined {
    const guid = actorParentGuid(actor);
    return guid ? this.host.world.findActor(guid) : undefined;
  }

  /** Whether only the Scene Streaming actor that holds its copy is above the actor: that one does not carry it. */
  private isStreamRoot(actor: Actor): boolean {
    const guid = actorParentGuid(actor);
    return !!guid && this.host.streamedBy(actor)?.guid === guid;
  }

  /** Whether an actor above this one is in `actors`. */
  private isUnder(actor: Actor, actors: ReadonlySet<Actor>): boolean {
    for (let parent = this.parentOf(actor); parent && parent !== actor; parent = this.parentOf(parent)) if (actors.has(parent)) return true;
    return false;
  }

  /** The actor's pose in the world, from each pose `poseOf` gives it and those above it. */
  private worldOf(actor: Actor, poseOf: (actor: Actor) => Transform = ownPose): Transform {
    if (!actorParentGuid(actor)) return poseOf(actor);
    const chain = new Set<Actor>();
    for (let next: Actor | undefined = actor; next && !chain.has(next); next = this.parentOf(next)) chain.add(next);
    return composeTransformChain(Array.from(chain, poseOf));
  }

  /** The actor's own pose as the last frame ended. */
  private readonly stoodPose = (actor: Actor): Transform => {
    const stood = this.stood.get(actor);
    return stood ? { position: stood.position, rotation: stood.rotation, scale: actor.transform.scale } : actor.transform;
  };

  /** The world pose the actor's transform is relative to, null without a parent. A copy: passages are kept with it. */
  private frameOf(actor: Actor): Transform | null {
    const parent = this.parentOf(actor);
    return parent ? copyTransform(this.worldOf(parent)) : null;
  }

  /** Portals on solid walls: who may go through one walks into it, and who came out of one walks out of it. */
  private open(portals: readonly LivePortal[]): void {
    const openings: CharacterOpening[] = [];
    for (const { component, frame, link, properties } of portals) {
      if (link >= 0 && properties.teleportEnabled) { openings.push(frame); continue; }
      const only = new Set<string>();
      for (const [actor, { arrival, at }] of this.travelers)
        if (arrival?.out === component && -portalLocalPoint(frame, at).z < LEAVING_REACH) only.add(actor.guid);
      if (only.size) openings.push({ ...frame, only });
    }
    this.opened = true;
    this.host.open(openings);
  }

  retireActor(actor: Actor): void {
    this.travelers.delete(actor);
    this.stood.delete(actor);
    this.moved.delete(actor);
    this.jumped.delete(actor);
  }

  resetForSceneLoad(): void {
    this.travelers.clear();
    this.moved.clear();
    this.jumped.clear();
    this.last.clear();
    this.holdsScene.clear();
    this.portals = [];
    this.surveyed = null;
    // The next Scene says where its portals lead, also where they lead as before: the view answers with what it sees.
    if (this.sentLinks !== "[]") this.sentLinks = "";
    this.watch(false);
  }

  dispose(): void {
    this.unsubscribe();
    this.resetForSceneLoad();
  }

  /** Whether an actor goes through portals by itself: what is attached goes with what carries it, and neither a portal nor a streamed Scene enters one. */
  private follows(actor: Actor): boolean {
    return !actor.destroyed && !actor.sceneLayerId && (!actorParentGuid(actor) || this.isStreamRoot(actor)) &&
      !this.holdsScene.has(actor) && this.host.eligible(actor) && !this.host.heldElsewhere(actor) &&
      !actor.components.some((component) => component.classId === PORTAL_CLASS_ID && !component.destroyed);
  }

  /** The middle of the actor's collision in the world, where it is or at the world pose `world`. */
  private middleOf(actor: Actor, { position, rotation, scale }: Transform = this.worldOf(actor)): Vec3 {
    const middle = this.host.middle(actor, scale);
    const turned = quatRotateVector(rotation, middle);
    return { x: position.x + turned.x, y: position.y + turned.y, z: position.z + turned.z };
  }

  private follow(actor: Actor, traveler: Traveler, portals: readonly LivePortal[], frameId: number): void {
    let from = traveler.at, to = this.middleOf(actor);
    for (let passage = 0; passage < MAX_PASSAGES; passage++) {
      const entered = this.entered(portals, from, to, passage > 0);
      if (!entered) break;
      const { portal, share } = entered;
      const back = traveler.arrival?.settling && traveler.arrival.out === portal.component
        ? portals.find(({ component }) => component === traveler.arrival!.into) : undefined;
      const exit = back ?? portals[portal.link];
      if (!exit) break;
      const map = portalMap(portal.frame, exit.frame);
      const crossing = { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share, z: from.z + (to.z - from.z) * share };
      this.pass(actor, traveler, portal, exit, map, frameId);
      traveler.trail.set(exit.component, portal.component);
      traveler.arrival = back ? null : { into: portal.component, out: exit.component, map, settling: true };
      from = mapPortalPoint(map, crossing);
      to = this.middleOf(actor);
      // A script that hears of the passage may have put it elsewhere.
      if (this.jumped.has(actor) || actor.destroyed) break;
    }
    traveler.at = this.middleOf(actor);
    const arrival = traveler.arrival;
    if (!arrival?.settling) return;
    const out = portals.find(({ component }) => component === arrival.out);
    if (!out || -portalLocalPoint(out.frame, traveler.at).z > ARRIVAL_SLOP) arrival.settling = false;
  }

  /** The first portal the path goes into, and how far along it. Later passages of a frame see portals as they stand. */
  private entered(portals: readonly LivePortal[], from: Vec3, to: Vec3, still: boolean): { portal: LivePortal; share: number } | null {
    let found: { portal: LivePortal; share: number } | null = null;
    for (const portal of portals) {
      if (portal.link < 0 || !portal.properties.teleportEnabled) continue;
      const before = still ? portal.frame : this.last.get(portal.component) ?? portal.frame;
      const share = portalEntry(portal.frame, portalLocalPoint(before, from), portalLocalPoint(portal.frame, to));
      if (share !== null && (!found || share < found.share)) found = { portal, share };
    }
    return found;
  }

  private pass(actor: Actor, traveler: Traveler, into: LivePortal, out: LivePortal, map: PortalMap, frameId: number): void {
    const before = this.worldOf(actor).rotation, parent = this.frameOf(actor);
    const upright = actor.components.some((component) => component.classId === "MovementComponent" && !component.destroyed);
    const after = mapPortalRotation(map, before);
    const heading = headingOf(after);
    const yaw = wrapDegrees((heading - headingOf(before)) * 180 / Math.PI);
    this.host.carry(actor, map, parent, true);
    this.host.steer(actor, map, parent, yaw);
    traveler.righting = upright ? rightingFrom(after, heading) : null;
    const slotId = this.host.slot(actor);
    if (slotId !== undefined) {
      this.host.emit({
        type: "portalTravel", frameId, slotId, slots: this.slotsOf(actor), into: into.key, out: out.key,
        rotation: [map.rotation.x, map.rotation.y, map.rotation.z, map.rotation.w], translation: [map.translation.x, map.translation.y, map.translation.z],
      });
    }
    this.host.traveled(actor, into.component, out.component, yaw);
  }

  /** Turns an actor a little further upright about its middle. */
  private right(actor: Actor, traveler: Traveler, dt: number): void {
    const righting = traveler.righting!;
    const step = Math.min(righting.angle, righting.angle * (1 - Math.exp(-RIGHTING_RATE * dt)) + RIGHTING_SPEED * dt);
    righting.angle -= step;
    const turn = axisAngle(righting.axis, step);
    this.turnAbout(actor, turn);
    if (righting.angle > UPRIGHT) return;
    // A script that turned it meanwhile may have left it a little off.
    const up = quatRotateVector(this.worldOf(actor).rotation, { x: 0, y: 1, z: 0 });
    const tilt = Math.acos(Math.min(1, Math.max(-1, up.y))), across = Math.hypot(up.x, up.z);
    if (tilt > 1e-6 && across > 1e-9) this.turnAbout(actor, axisAngle({ x: -up.z / across, y: 0, z: up.x / across }, tilt));
    traveler.righting = null;
  }

  private turnAbout(actor: Actor, rotation: Quat): void {
    const middle = this.middleOf(actor), carried = quatRotateVector(rotation, middle);
    this.host.carry(actor, { rotation, translation: { x: middle.x - carried.x, y: middle.y - carried.y, z: middle.z - carried.z } }, this.frameOf(actor), false);
  }

  /** The actor's own render slot, then those of everything attached to it. */
  private slotsOf(actor: Actor): number[] {
    const slots: number[] = [];
    const seen = new Set<Actor>();
    const visit = (next: Actor): void => {
      if (seen.has(next) || next.destroyed) return;
      seen.add(next);
      const slot = this.host.slot(next);
      if (slot !== undefined) slots.push(slot);
      for (const child of this.host.world.getChildren(next.guid) ?? []) visit(child);
    };
    visit(actor);
    return slots;
  }

  /** Tells the renderer of the actors near an opening, and always of the one the game's camera belongs to. */
  private sendTravelers(portals: readonly LivePortal[], frameId: number): void {
    const travelers: SentTravelers = [];
    let view: number | null = null;
    if (portals.length) {
      const camera = this.host.viewActor(), viewer = camera && this.rootOf(camera);
      for (const actor of new Set([...(viewer ? [viewer] : []), ...this.travelers.keys()])) {
        const slotId = this.host.slot(actor);
        if (slotId === undefined) continue;
        const at = this.middleOf(actor);
        const near = this.follows(actor) && portals.some(({ frame, link }) => link >= 0 && nearOpening(frame, at, PORTAL_NEAR));
        if (actor === viewer) view = slotId;
        else if (!near) continue;
        const { x, y, z } = this.host.middle(actor, this.worldOf(actor).scale);
        travelers.push({ slotId, middle: [x, y, z], slots: near ? this.slotsOf(actor) : [slotId], near });
      }
    }
    const sent = JSON.stringify([view, travelers]);
    if (sent === this.sentTravelers) return;
    this.sentTravelers = sent;
    this.host.emit({ type: "portalTravelers", frameId, view, travelers });
  }
}

const ownPose = (actor: Actor): Transform => actor.transform;

function sameFrame(a: LivePortal["frame"] | undefined, b: LivePortal["frame"]): boolean {
  if (!a) return true;
  const p = a.position, q = b.position, r = a.rotation, s = b.rotation;
  return p.x === q.x && p.y === q.y && p.z === q.z && r.x === s.x && r.y === s.y && r.z === s.z && r.w === s.w;
}

/**
 * The way an actor faces over the ground (radians about world Y), tipped over or not: its forward, or where that points
 * up or down, the way its top leans.
 */
function headingOf(rotation: Quat): number {
  const forward = quatRotateVector(rotation, { x: 0, y: 0, z: 1 });
  if (Math.hypot(forward.x, forward.z) > 0.5) return Math.atan2(forward.x, forward.z);
  const up = quatRotateVector(rotation, { x: 0, y: 1, z: 0 }), sign = forward.y > 0 ? -1 : 1;
  return Math.atan2(up.x * sign, up.z * sign);
}

function rightingFrom(rotation: Quat, heading: number): Traveler["righting"] {
  const upright: Quat = { x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) };
  const turn = normalizeQuat(multiplyQuats(upright, { x: -rotation.x, y: -rotation.y, z: -rotation.z, w: rotation.w }));
  const sign = turn.w < 0 ? -1 : 1, across = Math.hypot(turn.x, turn.y, turn.z);
  const angle = 2 * Math.atan2(across, Math.abs(turn.w));
  return angle <= UPRIGHT ? null : { axis: { x: turn.x * sign / across, y: turn.y * sign / across, z: turn.z * sign / across }, angle };
}

function axisAngle(axis: Vec3, angle: number): Quat {
  const sin = Math.sin(angle / 2);
  return { x: axis.x * sin, y: axis.y * sin, z: axis.z * sin, w: Math.cos(angle / 2) };
}

function wrapDegrees(degrees: number): number {
  const wrapped = ((degrees + 180) % 360 + 360) % 360 - 180;
  // A straight way through turns nothing: rounding must not turn a heading a little each time.
  return Math.abs(wrapped) < 1e-6 ? 0 : wrapped;
}

/** The velocity a body carries through: both parts turn with it. */
export function carriedVelocity(map: PortalMap, velocity: { linear: Vec3; angular: Vec3 }): { linear: Vec3; angular: Vec3 } {
  return { linear: mapPortalVector(map, velocity.linear), angular: mapPortalVector(map, velocity.angular) };
}
